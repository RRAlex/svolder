// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Raw-mode terminal setup and teardown, undone on every exit path including a panic.

use std::io::{BufWriter, IsTerminal, Write as _};
use std::mem::ManuallyDrop;
use std::time::{Duration, Instant};

use ratatui::backend::CrosstermBackend;
use svolder_ipc::Config;

use super::decoration::title::{self, TitleSink};
use crate::backend::Failure;
use crate::recovery::Kind;

/// Turns mouse capture on and off.
///
/// The event loop names what it wants through this rather than through the terminal it holds,
/// so a loop under test can be given something that records the calls instead of writing
/// escape sequences to a real terminal.
pub trait MouseCapture {
    /// Turn mouse capture on or off.
    fn set_mouse(&mut self, on: bool) -> std::io::Result<()>;
}

/// Whether the terminal is closed: its window is gone, or the ssh session it came over dropped.
///
/// Nothing drawn to it arrives and nothing more is typed on it. It must not be read either: the
/// input reader never comes back from a closed terminal, and turns on it for as long as the
/// process lives.
pub(super) fn closed() -> bool {
    let mut asked = libc::pollfd {
        fd: libc::STDOUT_FILENO,
        events: 0,
        revents: 0,
    };
    // SAFETY: `poll` is given one `pollfd` that outlives the call, its count, and no time to wait.
    let answered = unsafe { libc::poll(&raw mut asked, 1, 0) };
    answered == 1 && asked.revents & libc::POLLHUP != 0
}

/// Discards the input the terminal has sent but nobody has read.
///
/// A mouse report that was in flight when capture went off would otherwise be read by the shell
/// as typed text.
pub trait InputFlush {
    /// Drop the pending input, and what arrives while the terminal catches up, best-effort.
    fn flush_input(&mut self);
}

/// How long stdin has to be quiet before the drain is done.
const QUIET: Duration = Duration::from_millis(30);

/// The longest the drain runs in all, whatever keeps arriving.
const DRAIN_CAP: Duration = Duration::from_millis(150);

/// The input queue [`drain_then_flush`] works on, which a test replaces with a clock and a
/// script of its own.
trait InputQueue {
    /// Time since some fixed start.
    fn now(&mut self) -> Duration;
    /// Wait up to `within` for input to read, and say whether there is some.
    fn readable(&mut self, within: Duration) -> bool;
    /// Read what is there and drop it, without ever blocking. `false` once stdin is closed or
    /// failed; `true` otherwise, including a read that found nothing to take (would-block), so
    /// the drain polls again until its quiet window or its cap.
    fn discard(&mut self) -> bool;
    /// Drop whatever is still queued.
    fn flush(&mut self);
}

/// Read and drop stdin until it has been quiet for [`QUIET`], for at most [`DRAIN_CAP`] in
/// all, then flush what is left.
///
/// Turning mouse capture off is read by the terminal emulator some milliseconds after it is
/// written, and until then the emulator goes on sending reports. They arrive while raw mode
/// is still on, where they are read and dropped here, rather than after it is off, where the
/// line discipline would echo them to the screen as `^[[<35;81;59M`.
fn drain_then_flush(queue: &mut dyn InputQueue) {
    let started = queue.now();
    loop {
        let spent = queue.now().saturating_sub(started);
        if spent >= DRAIN_CAP {
            break;
        }
        if !queue.readable(QUIET.min(DRAIN_CAP - spent)) || !queue.discard() {
            break;
        }
    }
    queue.flush();
}

/// The process's stdin, drained and flushed with `poll`, `read` and `tcflush`.
pub struct StdinFlush;

impl InputFlush for StdinFlush {
    /// Drain and flush stdin when it is a terminal; any failure along the way is ignored.
    fn flush_input(&mut self) {
        // SAFETY: isatty only takes a descriptor number.
        if unsafe { libc::isatty(libc::STDIN_FILENO) } != 1 {
            return;
        }
        drain_then_flush(&mut Stdin::new());
    }
}

/// Stdin as an [`InputQueue`], timed from the instant it was made, and non-blocking until it is
/// dropped: crossterm's input thread may have taken the last report already, and a blocking
/// read would then wait for a key.
struct Stdin {
    began: Instant,
    /// The descriptor's status flags before this made it non-blocking, when it did.
    flags: Option<libc::c_int>,
}

impl Stdin {
    fn new() -> Stdin {
        // SAFETY: fcntl on a descriptor number with a command and flags.
        let flags = unsafe { libc::fcntl(libc::STDIN_FILENO, libc::F_GETFL) };
        let flags = (flags >= 0).then_some(flags).filter(|&was| unsafe {
            libc::fcntl(libc::STDIN_FILENO, libc::F_SETFL, was | libc::O_NONBLOCK) == 0
        });
        Stdin {
            began: Instant::now(),
            flags,
        }
    }
}

impl Drop for Stdin {
    fn drop(&mut self) {
        if let Some(was) = self.flags {
            // SAFETY: restores the flags read in `new`.
            let _ = unsafe { libc::fcntl(libc::STDIN_FILENO, libc::F_SETFL, was) };
        }
    }
}

impl InputQueue for Stdin {
    fn now(&mut self) -> Duration {
        self.began.elapsed()
    }

    fn readable(&mut self, within: Duration) -> bool {
        let mut watched = libc::pollfd {
            fd: libc::STDIN_FILENO,
            events: libc::POLLIN,
            revents: 0,
        };
        let millis = i32::try_from(within.as_millis()).unwrap_or(i32::MAX);
        // SAFETY: one valid pollfd for the one descriptor counted.
        let ready = unsafe { libc::poll(&raw mut watched, 1, millis) };
        ready > 0 && watched.revents & libc::POLLIN != 0
    }

    fn discard(&mut self) -> bool {
        let mut scratch = [0u8; 256];
        // SAFETY: the buffer is valid for the length given.
        let read = unsafe {
            libc::read(
                libc::STDIN_FILENO,
                scratch.as_mut_ptr().cast(),
                scratch.len(),
            )
        };
        read > 0
            || (read < 0
                && std::io::Error::last_os_error().kind() == std::io::ErrorKind::WouldBlock)
    }

    fn flush(&mut self) {
        // SAFETY: tcflush only takes a descriptor number and a queue selector.
        let _ = unsafe { libc::tcflush(libc::STDIN_FILENO, libc::TCIFLUSH) };
    }
}

/// Turn mouse capture off and then discard the input already queued and still arriving, in that
/// order, so a report sent before the terminal handled the end of capture never reaches the
/// shell. This runs with raw mode still on.
fn mouse_off_then_flush(mouse: &mut dyn MouseCapture, flush: &mut dyn InputFlush) {
    let _ = mouse.set_mouse(false);
    flush.flush_input();
}

/// The terminal's mouse capture, and which way it is set now.
#[derive(Default)]
pub struct Mouse {
    on: bool,
}

impl MouseCapture for Mouse {
    /// Turn mouse capture on or off, a no-op when it is already there.
    fn set_mouse(&mut self, on: bool) -> std::io::Result<()> {
        use crossterm::{
            event::{DisableMouseCapture, EnableMouseCapture},
            execute,
        };
        if on == self.on {
            return Ok(());
        }
        if on {
            execute!(std::io::stdout(), EnableMouseCapture)?;
        } else {
            execute!(std::io::stdout(), DisableMouseCapture)?;
        }
        self.on = on;
        Ok(())
    }
}

/// How many bytes a frame is gathered in before it goes out: a frame of a large terminal in true
/// colour with a few thousand cells changed (a moving Spectrum row, breathing borders) fits. A
/// larger one, a whole screen redrawn cell by cell in changing colours, goes out in several
/// writes, in order.
const FRAME_BUFFER: usize = 256 * 1024;

/// What a frame is written through on its way to `out`: a buffer the frame's escape sequences
/// and cells gather in, sent with the frame's flush in one write, rather than a write (and a
/// lock of the standard output) for each of them.
fn frame_writer<W: std::io::Write>(out: W) -> BufWriter<W> {
    BufWriter::with_capacity(FRAME_BUFFER, out)
}

/// The terminal a run draws on: raw mode, the alternate screen, and frames written through
/// [`frame_writer`] to the standard output.
pub type FrameTerminal = ratatui::Terminal<FrameBackend<BufWriter<std::io::Stdout>>>;

/// Enter raw mode and the alternate screen, and answer with the terminal frames are drawn on.
fn open_terminal() -> std::io::Result<FrameTerminal> {
    crossterm::terminal::enable_raw_mode()?;
    // Bracketed paste, so a paste arrives as one event and is never read as keys. A terminal
    // that does not know the mode ignores the request.
    let opened = crossterm::execute!(
        std::io::stdout(),
        crossterm::terminal::EnterAlternateScreen,
        crossterm::event::EnableBracketedPaste
    )
    .and_then(|()| ratatui::Terminal::new(FrameBackend::new(frame_writer(std::io::stdout()))));
    if opened.is_err() {
        paste_marks_off();
        let _ = crossterm::execute!(std::io::stdout(), crossterm::terminal::LeaveAlternateScreen);
        let _ = crossterm::terminal::disable_raw_mode();
    }
    opened
}

/// The backend frames are drawn through: crossterm's, except that a scroll of a band of rows
/// is written into the frame's buffer rather than sent on its own, so the rows it moves and the
/// rows the frame then draws reach the terminal in one write, which it reads together rather
/// than showing the band moved before its new rows are drawn.
pub struct FrameBackend<W: std::io::Write> {
    inner: CrosstermBackend<W>,
}

impl<W: std::io::Write> FrameBackend<W> {
    /// The backend writing to `out`.
    pub fn new(out: W) -> Self {
        Self {
            inner: CrosstermBackend::new(out),
        }
    }

    /// Scroll rows `region` (a band of the whole width) by `count`, `verb` being `M` (delete
    /// lines, up) or `L` (insert lines, down): the band set as the scrolling region, the cursor
    /// put on its first row, the lines inserted or deleted there, and the region put back to the
    /// whole screen. Insert and delete line are used rather than scroll up and down, which the
    /// Linux console does not have. Putting the region back homes the cursor to the top left;
    /// every draw starts with a move, so nothing relies on where it is left.
    fn scroll(
        &mut self,
        region: std::ops::Range<u16>,
        count: u16,
        verb: char,
    ) -> std::io::Result<()> {
        if count == 0 || region.is_empty() {
            return Ok(());
        }
        write!(
            self.inner,
            "\x1b[{top};{}r\x1b[{top};1H\x1b[{count}{verb}\x1b[r",
            region.end,
            top = region.start.saturating_add(1),
        )
    }
}

impl<W: std::io::Write> std::io::Write for FrameBackend<W> {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.inner.write(buf)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        std::io::Write::flush(&mut self.inner)
    }
}

impl<W: std::io::Write> ratatui::backend::Backend for FrameBackend<W> {
    type Error = std::io::Error;

    fn draw<'a, I>(&mut self, content: I) -> std::io::Result<()>
    where
        I: Iterator<Item = (u16, u16, &'a ratatui::buffer::Cell)>,
    {
        self.inner.draw(content)
    }

    fn append_lines(&mut self, n: u16) -> std::io::Result<()> {
        self.inner.append_lines(n)
    }

    fn hide_cursor(&mut self) -> std::io::Result<()> {
        self.inner.hide_cursor()
    }

    fn show_cursor(&mut self) -> std::io::Result<()> {
        self.inner.show_cursor()
    }

    fn get_cursor_position(&mut self) -> std::io::Result<ratatui::layout::Position> {
        self.inner.get_cursor_position()
    }

    fn set_cursor_position<P: Into<ratatui::layout::Position>>(
        &mut self,
        position: P,
    ) -> std::io::Result<()> {
        self.inner.set_cursor_position(position)
    }

    fn clear(&mut self) -> std::io::Result<()> {
        self.inner.clear()
    }

    fn clear_region(&mut self, clear_type: ratatui::backend::ClearType) -> std::io::Result<()> {
        self.inner.clear_region(clear_type)
    }

    fn size(&self) -> std::io::Result<ratatui::layout::Size> {
        self.inner.size()
    }

    fn window_size(&mut self) -> std::io::Result<ratatui::backend::WindowSize> {
        self.inner.window_size()
    }

    fn flush(&mut self) -> std::io::Result<()> {
        ratatui::backend::Backend::flush(&mut self.inner)
    }

    fn scroll_region_up(
        &mut self,
        region: std::ops::Range<u16>,
        count: u16,
    ) -> std::io::Result<()> {
        self.scroll(region, count, 'M')
    }

    fn scroll_region_down(
        &mut self,
        region: std::ops::Range<u16>,
        count: u16,
    ) -> std::io::Result<()> {
        self.scroll(region, count, 'L')
    }
}

/// Puts the terminal into TUI mode and guarantees it comes back, even on panic.
///
/// The terminal and the mouse capture are separate fields so a caller can lend out both at
/// once: the event loop draws on one and toggles the other.
pub struct Guard {
    /// The ratatui terminal, backed by the alternate screen and raw mode. Never dropped: its
    /// own drop prints when the cursor cannot be shown, and a hung-up terminal cannot show it.
    pub terminal: ManuallyDrop<FrameTerminal>,
    /// This terminal's mouse capture.
    pub mouse: Mouse,
    /// What the terminal draws, once it has been asked ([`super::art::probe_for`]): `None` where
    /// nothing was asked, for cover art and the Visualizer's pictures that are off.
    pub probed: Option<super::art::Probed>,
}

impl Guard {
    /// Enter raw mode and the alternate screen, and set mouse capture to `mouse`.
    ///
    /// The terminal's own title goes onto its title stack on the way in and comes back off it
    /// on the way out, so a tab the meters renamed reads as it did before svolder ran.
    ///
    /// Installs a panic hook ahead of every other one so a panic that ends the run, one on this
    /// thread, still restores the terminal before the default hook prints its message. It turns
    /// mouse capture off first, drains and discards input and puts the title back, as
    /// [`Guard::drop`] does, so the shell the panic drops back into isn't left swallowing clicks;
    /// a terminal that rejects one of those sequences is no reason not to restore the rest, so
    /// its answer is dropped. A panic on any other thread (a task the runtime catches, the run
    /// goes on) restores nothing and prints nothing: the loop says it in a toast
    /// ([`say_background_panics`]). Where every panic aborts (`panic = "abort"`) none is survived,
    /// so every one restores the terminal first, whatever thread it is on.
    pub fn enter(mouse: bool) -> std::io::Result<Guard> {
        let previous = std::panic::take_hook();
        std::panic::set_hook(routing_hook(
            &ROUTER,
            || {
                paste_marks_off();
                mouse_off_then_flush(&mut Mouse { on: true }, &mut StdinFlush);
                restore_title();
                let _ = ratatui::try_restore();
            },
            previous,
            |left| print_left(&left, &mut std::io::stderr()),
        ));
        let terminal = ManuallyDrop::new(ROUTER.hold(open_terminal)?);
        let mut guard = Guard {
            terminal,
            mouse: Mouse::default(),
            probed: None,
        };
        guard.mouse.set_mouse(mouse)?;
        title::emit(&title::push_title());
        Ok(guard)
    }
}

/// How many background panics wait to be told at most; a loop of them says the first few.
const BACKGROUND_PANICS_KEPT: usize = 8;

/// Where a panic goes while the TUI holds the terminal: the thread that holds it, and what the
/// panics of every other thread said.
///
/// A panic hook runs on the panicking thread, before the unwind, whatever catches it later. The
/// run is drawn and read on the thread that entered the terminal (`main` runs the runtime's
/// `block_on` there; the runtime's workers and blocking threads are others), so a panic on that
/// thread ends the run and the terminal comes back first, while one on any other thread is a
/// task the runtime catches: the run goes on, so the screen is left alone and the words wait
/// for the loop to say them.
pub(super) struct PanicRouter {
    /// The thread that holds the terminal, from [`Guard::enter`] to [`Guard::drop`].
    draw: std::sync::Mutex<Option<std::thread::ThreadId>>,
    /// What other threads' panics said, oldest first.
    background: std::sync::Mutex<Vec<String>>,
}

/// The process's own router, the one [`Guard::enter`]'s hook reports to.
static ROUTER: PanicRouter = PanicRouter::new();

impl PanicRouter {
    pub(super) const fn new() -> PanicRouter {
        PanicRouter {
            draw: std::sync::Mutex::new(None),
            background: std::sync::Mutex::new(Vec::new()),
        }
    }

    /// The calling thread holds the terminal from now on.
    fn claim(&self) {
        *self.draw.lock().unwrap_or_else(|e| e.into_inner()) = Some(std::thread::current().id());
    }

    /// The calling thread holds what `open` opens: claimed before it runs, so a panic while it
    /// runs restores, and let go again when it fails, so the plain prompts a caller falls back to
    /// do not swallow later panics of other threads with no loop to tell them.
    fn hold<T>(&self, open: impl FnOnce() -> std::io::Result<T>) -> std::io::Result<T> {
        self.claim();
        open().inspect_err(|_| self.release())
    }

    /// The terminal is given back: every panic goes the way it went before.
    fn release(&self) {
        *self.draw.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }

    /// What panics on other threads said since the last call.
    pub(super) fn take(&self) -> Vec<String> {
        std::mem::take(&mut *self.background.lock().unwrap_or_else(|e| e.into_inner()))
    }

    /// Send one panic, on thread `here`, its way: with no terminal held, to `previous` alone;
    /// on the thread that holds it, or when `fatal` (no panic is survived, so any thread's ends
    /// the run), `restore` and then `previous`; on any other, to the list `take` reads, and
    /// nowhere else. Answers whether the panic ended the run, so what is left in the list
    /// should be said now.
    pub(super) fn route(
        &self,
        here: std::thread::ThreadId,
        fatal: bool,
        said: impl FnOnce() -> String,
        restore: impl FnOnce(),
        previous: impl FnOnce(),
    ) -> bool {
        let draw = *self.draw.lock().unwrap_or_else(|e| e.into_inner());
        match draw {
            None => {
                previous();
                false
            }
            Some(draw) if fatal || draw == here => {
                restore();
                previous();
                true
            }
            Some(_) => {
                let mut kept = self.background.lock().unwrap_or_else(|e| e.into_inner());
                if kept.len() < BACKGROUND_PANICS_KEPT {
                    kept.push(said());
                }
                false
            }
        }
    }
}

type PanicHook = Box<dyn Fn(&std::panic::PanicHookInfo<'_>) + Send + Sync + 'static>;

/// The hook that sends each panic through `router`, `restore` and `previous` being what
/// [`PanicRouter::route`] calls.
pub(super) fn routing_hook(
    router: &'static PanicRouter,
    restore: impl Fn() + Send + Sync + 'static,
    previous: PanicHook,
    left: impl Fn(Vec<String>) + Send + Sync + 'static,
) -> PanicHook {
    Box::new(move |info| {
        let ended = router.route(
            std::thread::current().id(),
            cfg!(panic = "abort"),
            || {
                let thread = std::thread::current();
                format!(
                    "a background task panicked ({}): {}",
                    thread.name().unwrap_or("unnamed"),
                    info.to_string().replace('\n', " ")
                )
            },
            &restore,
            || previous(info),
        );
        if ended {
            // Background panics nobody got to say: a later panic or a poisoned lock would
            // otherwise lose its cause.
            left(router.take());
        }
    })
}

impl PanicRouter {
    /// Put what other threads' panics said since the last call in a toast on `app`.
    pub(super) fn say_to(&self, app: &mut super::app::App) {
        let panics = self.take();
        if !panics.is_empty() {
            app.warn(panics.join(" | "));
        }
    }
}

// Tests tick in parallel: each test thread reads a list of its own, so one test's tick cannot
// take the panic another test noted. The run reads the process's list.
#[cfg(test)]
thread_local! {
    static TICKED: &'static PanicRouter = Box::leak(Box::new(PanicRouter::new()));
}

/// The list a tick reads the panics of other threads from.
fn ticked() -> &'static PanicRouter {
    #[cfg(test)]
    {
        TICKED.with(|router| *router)
    }
    #[cfg(not(test))]
    {
        &ROUTER
    }
}

/// Put a panic of another thread on the list a tick reads, as the hook would.
#[cfg(test)]
pub(super) fn note_background_panic(said: &str) {
    ticked()
        .background
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .push(said.to_string());
}

/// Say the panics of tasks the run survived, once each, in a toast on `app`.
pub(super) fn say_background_panics(app: &mut super::app::App) {
    ticked().say_to(app);
}

/// Print the panics of other threads the run ended without saying, after the terminal is back.
pub(super) fn print_left(lines: &[String], err: &mut impl std::io::Write) {
    for line in lines {
        let _ = writeln!(err, "{line}");
    }
}

/// Ask the terminal to stop marking pastes, best-effort, as every way out does.
fn paste_marks_off() {
    let _ = crossterm::execute!(std::io::stdout(), crossterm::event::DisableBracketedPaste);
}

/// Say svolder's own name in the title and then pop the terminal's own back off its stack.
///
/// The plain title comes first because a terminal with no title stack ignores the pop and
/// would otherwise be left showing whatever level the meters last drew.
fn restore_title() {
    let _ = title::TerminalTitle.set_title(title::PLAIN);
    title::emit(&title::pop_title());
}

impl Drop for Guard {
    /// Turn mouse capture off, drain and discard the input that arrives meanwhile, put the
    /// terminal's own title back, and leave the alternate screen and raw mode, best-effort.
    ///
    /// Nothing here prints or panics on a terminal that has hung up: every answer is dropped.
    fn drop(&mut self) {
        ROUTER.release();
        // Before the input is drained, so what a paste sends meanwhile is drained with it.
        paste_marks_off();
        mouse_off_then_flush(&mut self.mouse, &mut StdinFlush);
        restore_title();
        leave_screen(&mut self.terminal, || {
            let _ = ratatui::try_restore();
        });
        print_left(&ROUTER.take(), &mut std::io::stderr());
    }
}

/// Leave the screen frames are drawn on: what a frame left unsent (a write the terminal refused)
/// and the cursor go out while the alternate screen is still up, and only then does `restore`
/// leave it, so no byte of a frame lands on the screen the shell gets back.
fn leave_screen<B>(terminal: &mut ratatui::Terminal<B>, restore: impl FnOnce())
where
    B: ratatui::backend::Backend + std::io::Write,
{
    let _ = std::io::Write::flush(terminal.backend_mut());
    let _ = terminal.show_cursor();
    restore();
}

/// Which side of a frame a synchronized-output mark goes on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SyncEdge {
    /// Before the frame's first byte.
    Begin,
    /// After its last.
    End,
}

/// What brackets a frame in synchronized output (DEC 2026), so a terminal that knows the mode
/// shows each frame whole or not at all.
pub type FrameSync = Box<dyn FnMut(SyncEdge)>;

/// The mark that opens a synchronized frame.
const BEGIN_SYNC: &str = "\x1b[?2026h";
/// The mark that closes it.
const END_SYNC: &str = "\x1b[?2026l";

/// The terminal's own marks, written straight to stdout, where the frame itself goes. A terminal
/// that does not know the mode ignores them.
pub fn frame_sync() -> FrameSync {
    Box::new(|edge| {
        super::decoration::title::emit(match edge {
            SyncEdge::Begin => BEGIN_SYNC,
            SyncEdge::End => END_SYNC,
        });
    })
}

/// No marks at all, for a frame drawn where no terminal reads them.
pub fn no_sync() -> FrameSync {
    Box::new(|_| {})
}

/// How a run claims its terminal: whether there is one, and the claiming.
pub(in crate::tui) trait Claim {
    /// Whether the output is a terminal at all.
    fn is_terminal(&self) -> bool;
    /// Put the terminal in the state the TUI draws in, with the mouse reported when `mouse`.
    fn enter(&self, mouse: bool) -> std::io::Result<Guard>;
}

/// The process's own terminal.
pub(in crate::tui) struct Stdout;

impl Claim for Stdout {
    fn is_terminal(&self) -> bool {
        std::io::stdout().is_terminal()
    }

    fn enter(&self, mouse: bool) -> std::io::Result<Guard> {
        Guard::enter(mouse)
    }
}

/// What a run needs before it draws anything: a terminal, and a configuration that could be
/// read. The terminal is checked first, so a run whose output is being read says so whatever
/// the file holds.
pub(super) fn preflight(
    claim: &impl Claim,
    config: Result<Config, svolder_ipc::ConfigError>,
) -> Result<Config, Failure> {
    if !claim.is_terminal() {
        return Err(Failure::of(
            Kind::Usage,
            "the TUI needs a terminal; its output is being read",
        ));
    }
    config.map_err(|e| Failure::of(Kind::ConfigUnreadable, e.to_string()))
}

/// Claim the terminal, or say why it cannot be.
pub(super) fn claimed(claim: &impl Claim, mouse: bool) -> Result<Guard, Failure> {
    claim
        .enter(mouse)
        .map_err(|e| Failure::of(Kind::Usage, format!("the terminal: {e}")))
}

#[cfg(test)]
mod tests;
