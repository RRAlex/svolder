// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Loads the embedded plugin the way a LADSPA host does (`dlopen`, then `ladspa_descriptor`) and
//! checks its descriptor against the port table, its entry points against hostile calls, and its
//! pass-through against a delayed copy of the input.
//!
//! The plugin has no libc of its own: its `malloc` and `free` resolve to this test binary's, which
//! count the calls made on the calling thread while a window is open.
#![allow(clippy::missing_safety_doc)]

use std::cell::Cell;
use std::ffi::{CStr, c_char, c_int, c_ulong, c_void};
use std::sync::OnceLock;

use svolder_tube::ports::{
    AMOUNT, CONTROL_INS, IN_L, IN_R, LATENCY, ON, OUT_L, OUT_R, PORT_COUNT, PORTS, PortKind,
    PortSpec,
};
use svolder_tube_so::{LABEL, PLUGIN, PLUGIN_HASH};

// --- counting malloc/free (glibc interposition) -------------------------------------------------

unsafe extern "C" {
    fn __libc_malloc(n: usize) -> *mut c_void;
    fn __libc_free(p: *mut c_void);
}

thread_local! {
    /// (open, mallocs, frees, last malloc'd pointer, last freed pointer)
    static WINDOW: Cell<(bool, usize, usize, usize, usize)> = const { Cell::new((false, 0, 0, 0, 0)) };
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn malloc(n: usize) -> *mut c_void {
    let p = unsafe { __libc_malloc(n) };
    WINDOW.with(|w| {
        let (open, m, f, _, lf) = w.get();
        if open {
            w.set((true, m + 1, f, p as usize, lf));
        }
    });
    p
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn free(p: *mut c_void) {
    WINDOW.with(|w| {
        let (open, m, f, lm, _) = w.get();
        if open && !p.is_null() {
            w.set((true, m, f + 1, lm, p as usize));
        }
    });
    unsafe { __libc_free(p) }
}

/// Runs `f` with the window open and returns (mallocs, frees, last malloc, last free).
fn counted<R>(f: impl FnOnce() -> R) -> (R, usize, usize, usize, usize) {
    WINDOW.with(|w| w.set((true, 0, 0, 0, 0)));
    let r = f();
    let (_, m, fr, lm, lf) = WINDOW.with(|w| w.replace((false, 0, 0, 0, 0)));
    (r, m, fr, lm, lf)
}

// --- the ABI, written out again here on purpose -------------------------------------------------

#[repr(C)]
struct RangeHint {
    hint: c_int,
    lower: f32,
    upper: f32,
}

#[repr(C)]
struct Descriptor {
    unique_id: c_ulong,
    label: *const c_char,
    properties: c_int,
    name: *const c_char,
    maker: *const c_char,
    copyright: *const c_char,
    port_count: c_ulong,
    port_descriptors: *const c_int,
    port_names: *const *const c_char,
    port_range_hints: *const RangeHint,
    implementation_data: *mut c_void,
    instantiate: Option<unsafe extern "C" fn(*const Descriptor, c_ulong) -> *mut c_void>,
    connect_port: Option<unsafe extern "C" fn(*mut c_void, c_ulong, *mut f32)>,
    activate: Option<unsafe extern "C" fn(*mut c_void)>,
    run: Option<unsafe extern "C" fn(*mut c_void, c_ulong)>,
    run_adding: Option<unsafe extern "C" fn(*mut c_void, c_ulong)>,
    set_run_adding_gain: Option<unsafe extern "C" fn(*mut c_void, f32)>,
    deactivate: Option<unsafe extern "C" fn(*mut c_void)>,
    cleanup: Option<unsafe extern "C" fn(*mut c_void)>,
}

const PORT_INPUT: c_int = 1;
const PORT_OUTPUT: c_int = 2;
const PORT_CONTROL: c_int = 4;
const PORT_AUDIO: c_int = 8;
const BOUNDED_BELOW: c_int = 1;
const BOUNDED_ABOVE: c_int = 2;
const TOGGLED: c_int = 4;
const INTEGER: c_int = 0x20;
const DEFAULT_MASK: c_int = 0x3C0;
const PROPERTY_INPLACE_BROKEN: c_int = 2;
const PROPERTY_HARD_RT_CAPABLE: c_int = 4;

/// What a LADSPA default hint resolves to for a linear range; `None` for "no default".
fn hint_default(h: c_int, lo: f32, hi: f32) -> Option<f32> {
    match h & DEFAULT_MASK {
        0x000 => None,
        0x040 => Some(lo),
        0x080 => Some(lo * 0.75 + hi * 0.25),
        0x0C0 => Some(lo * 0.5 + hi * 0.5),
        0x100 => Some(lo * 0.25 + hi * 0.75),
        0x140 => Some(hi),
        0x200 => Some(0.0),
        0x240 => Some(1.0),
        0x280 => Some(100.0),
        0x2C0 => Some(440.0),
        other => panic!("unknown default hint {other:#x}"),
    }
}

/// Every value some default hint can express on this range.
fn expressible(lo: f32, hi: f32) -> [f32; 9] {
    [
        lo,
        hi,
        0.0,
        1.0,
        100.0,
        440.0,
        lo * 0.75 + hi * 0.25,
        lo * 0.5 + hi * 0.5,
        lo * 0.25 + hi * 0.75,
    ]
}

fn close(a: f32, b: f32) -> bool {
    (a - b).abs() <= 1e-6 * a.abs().max(b.abs()).max(1.0)
}

// --- loading ------------------------------------------------------------------------------------

type DescriptorFn = unsafe extern "C" fn(c_ulong) -> *const Descriptor;

fn descriptor_fn() -> DescriptorFn {
    static HANDLE: OnceLock<usize> = OnceLock::new();
    let h = *HANDLE.get_or_init(|| {
        // SVOLDER_TUBE_DLOPEN_FILE names another build of the plugin (a release container's musl
        // build, which this glibc test binary can load too) to run every test against.
        let other = std::env::var_os("SVOLDER_TUBE_DLOPEN_FILE");
        let path = match &other {
            Some(p) => std::path::PathBuf::from(p),
            None => {
                let p = std::env::temp_dir()
                    .join(format!("svolder-tube-dlopen-{}.so", std::process::id()));
                std::fs::write(&p, PLUGIN).expect("write the plugin");
                p
            }
        };
        let c = std::ffi::CString::new(path.to_str().unwrap()).unwrap();
        let h = unsafe { libc::dlopen(c.as_ptr(), libc::RTLD_NOW | libc::RTLD_LOCAL) };
        if other.is_none() {
            let _ = std::fs::remove_file(&path);
        }
        if h.is_null() {
            let e = unsafe { CStr::from_ptr(libc::dlerror()) };
            panic!("dlopen failed: {}", e.to_string_lossy());
        }
        h as usize
    });
    let sym = unsafe { libc::dlsym(h as *mut c_void, c"ladspa_descriptor".as_ptr()) };
    assert!(!sym.is_null(), "no ladspa_descriptor");
    unsafe { std::mem::transmute::<*mut c_void, DescriptorFn>(sym) }
}

fn desc() -> &'static Descriptor {
    let d = unsafe { descriptor_fn()(0) };
    assert!(!d.is_null());
    unsafe { &*d }
}

/// One plugin instance with its own connected buffers.
struct Rig {
    d: &'static Descriptor,
    h: *mut c_void,
    controls: [f32; CONTROL_INS],
    latency: f32,
}

impl Rig {
    fn new(rate: u32) -> Option<Box<Rig>> {
        let d = desc();
        let h = unsafe { d.instantiate.unwrap()(d, rate as c_ulong) };
        if h.is_null() {
            return None;
        }
        let mut r = Box::new(Rig {
            d,
            h,
            controls: [0.0; CONTROL_INS],
            latency: -1.0,
        });
        for i in 0..CONTROL_INS {
            r.controls[i] = PORTS[ON + i].default;
        }
        for (i, c) in r.controls.iter_mut().enumerate() {
            let p = c as *mut f32;
            unsafe { d.connect_port.unwrap()(h, (ON + i) as c_ulong, p) };
        }
        let p = &mut r.latency as *mut f32;
        unsafe { d.connect_port.unwrap()(h, LATENCY as c_ulong, p) };
        Some(r)
    }
    fn connect(&self, port: usize, p: *mut f32) {
        unsafe { self.d.connect_port.unwrap()(self.h, port as c_ulong, p) };
    }
    fn activate(&self) {
        unsafe { self.d.activate.unwrap()(self.h) };
    }
    fn run(&self, n: usize) {
        unsafe { self.d.run.unwrap()(self.h, n as c_ulong) };
    }
}

impl Drop for Rig {
    fn drop(&mut self) {
        unsafe { self.d.cleanup.unwrap()(self.h) };
    }
}

/// A deterministic test signal: xorshift noise over the whole [-1, 1] range plus a few exact
/// extremes.
fn signal(n: usize, seed: u32) -> Vec<f32> {
    let mut s = seed | 1;
    let mut v: Vec<f32> = (0..n)
        .map(|_| {
            s ^= s << 13;
            s ^= s >> 17;
            s ^= s << 5;
            (s as f32 / u32::MAX as f32) * 2.0 - 1.0
        })
        .collect();
    for (i, x) in [1.0, -1.0, 0.0, -0.0, 1e-30, 0.5].into_iter().enumerate() {
        if i < n {
            v[i * 3 % n] = x;
        }
    }
    v
}

// --- the descriptor -----------------------------------------------------------------------------

#[test]
fn descriptor_matches_the_port_table() {
    let d = desc();
    assert!(
        unsafe { descriptor_fn()(1) }.is_null(),
        "a second descriptor"
    );
    assert!(unsafe { descriptor_fn()(u64::MAX as c_ulong) }.is_null());
    let label = unsafe { CStr::from_ptr(d.label) }.to_str().unwrap();
    assert_eq!(label, LABEL);
    assert_eq!(LABEL, "svolder_tube");
    assert!(
        (1..=0x3FF).contains(&(d.unique_id as u32)),
        "ID {:#x} outside the local range",
        d.unique_id
    );
    assert_eq!(
        d.properties & PROPERTY_INPLACE_BROKEN,
        0,
        "the plugin runs in place"
    );
    assert_ne!(d.properties & PROPERTY_HARD_RT_CAPABLE, 0);
    for s in [d.name, d.maker, d.copyright] {
        assert!(!s.is_null());
        assert!(!unsafe { CStr::from_ptr(s) }.to_bytes().is_empty());
    }
    assert_eq!(d.port_count as usize, PORT_COUNT);
    assert_eq!(PORTS.len(), PORT_COUNT);
    assert!(d.run_adding.is_none() && d.set_run_adding_gain.is_none());

    for (i, spec) in PORTS.iter().enumerate() {
        let name = unsafe { CStr::from_ptr(*d.port_names.add(i)) }
            .to_str()
            .unwrap();
        assert_eq!(name, spec.name, "port {i}");
        let pd = unsafe { *d.port_descriptors.add(i) };
        let want = match spec.kind {
            PortKind::AudioIn => PORT_INPUT | PORT_AUDIO,
            PortKind::AudioOut => PORT_OUTPUT | PORT_AUDIO,
            PortKind::ControlIn => PORT_INPUT | PORT_CONTROL,
            PortKind::ControlOut => PORT_OUTPUT | PORT_CONTROL,
        };
        assert_eq!(pd, want, "{name}: descriptor");
        let h = unsafe { &*d.port_range_hints.add(i) };
        check_hint(spec, h);
    }
}

fn check_hint(spec: &PortSpec, h: &RangeHint) {
    let name = spec.name;
    match spec.kind {
        PortKind::AudioIn | PortKind::AudioOut => {
            assert_eq!(h.hint, 0, "{name}: audio takes no hint")
        }
        PortKind::ControlOut => {
            assert_eq!(
                h.hint & (BOUNDED_BELOW | BOUNDED_ABOVE),
                BOUNDED_BELOW | BOUNDED_ABOVE,
                "{name}"
            );
            assert!(
                close(h.lower, spec.min) && close(h.upper, spec.max),
                "{name}: range"
            );
        }
        PortKind::ControlIn if spec.toggled => {
            assert_eq!(
                h.hint & !DEFAULT_MASK,
                TOGGLED,
                "{name}: a toggle takes only its flag and default"
            );
            assert!(
                matches!(h.hint & DEFAULT_MASK, 0x200 | 0x240),
                "{name}: a toggle's default hint is 0 or 1, not {:#x}",
                h.hint & DEFAULT_MASK
            );
            let v = hint_default(h.hint, 0.0, 1.0).unwrap();
            assert!(
                close(v, spec.default),
                "{name}: default {v} vs {}",
                spec.default
            );
        }
        PortKind::ControlIn => {
            assert_eq!(
                h.hint & (BOUNDED_BELOW | BOUNDED_ABOVE),
                BOUNDED_BELOW | BOUNDED_ABOVE,
                "{name}: bounds"
            );
            assert!(
                close(h.lower, spec.min) && close(h.upper, spec.max),
                "{name}: range {}..{}",
                h.lower,
                h.upper
            );
            assert_eq!(h.hint & INTEGER != 0, spec.integer, "{name}: integer flag");
            assert_eq!(h.hint & TOGGLED, 0, "{name}: toggled flag");
            match hint_default(h.hint, spec.min, spec.max) {
                Some(v) => assert!(
                    close(v, spec.default),
                    "{name}: the hint says {v}, the table {}",
                    spec.default
                ),
                None => assert!(
                    !expressible(spec.min, spec.max)
                        .iter()
                        .any(|&v| close(v, spec.default)),
                    "{name}: default {} has an exact hint but the descriptor gives none",
                    spec.default
                ),
            }
        }
    }
}

#[test]
fn hash_is_the_first_twelve_hex_of_the_bytes_sha256() {
    let d = ring::digest::digest(&ring::digest::SHA256, PLUGIN);
    let hex: String = d.as_ref().iter().map(|b| format!("{b:02x}")).collect();
    assert_eq!(PLUGIN_HASH.len(), 12);
    assert_eq!(PLUGIN_HASH, &hex[..12]);
}

// --- instantiation ------------------------------------------------------------------------------

#[test]
fn instantiates_at_every_rate_and_refuses_only_zero_and_the_absurd() {
    for rate in [
        44_100, 48_000, 96_000, 192_000, 384_000, 384_001, 705_600, 768_000,
    ] {
        assert!(Rig::new(rate).is_some(), "rate {rate}");
    }
    assert!(Rig::new(0).is_none(), "rate 0 must give NULL");
    let d = desc();
    let h = unsafe { d.instantiate.unwrap()(d, c_ulong::MAX) };
    assert!(h.is_null());
}

#[test]
fn cleanup_frees_what_instantiate_allocated() {
    let d = desc();
    let (h, mallocs, frees, last_malloc, _) =
        counted(|| unsafe { d.instantiate.unwrap()(d, 48_000) });
    assert!(!h.is_null());
    assert_eq!(mallocs, 1, "one host allocation per instance");
    assert_eq!(frees, 0);
    assert_eq!(last_malloc, h as usize, "the handle is the allocation");
    let ((), m, f, _, last_free) = counted(|| unsafe { d.cleanup.unwrap()(h) });
    assert_eq!(m, 0);
    assert_eq!(f, 1, "cleanup frees once");
    assert_eq!(last_free, h as usize, "and frees that allocation");

    // A refused instantiate leaves nothing behind.
    let (h, m, f, _, _) = counted(|| unsafe { d.instantiate.unwrap()(d, 0) });
    assert!(h.is_null());
    assert_eq!(m, f, "a refused instance frees what it took");

    // A pass-through instance (a rate above the stage's) is one allocation and one free too.
    let (h, mallocs, frees, last_malloc, _) =
        counted(|| unsafe { d.instantiate.unwrap()(d, 768_000) });
    assert!(!h.is_null());
    assert_eq!((mallocs, frees), (1, 0));
    assert_eq!(last_malloc, h as usize);
    let ((), m, f, _, last_free) = counted(|| unsafe { d.cleanup.unwrap()(h) });
    assert_eq!((m, f, last_free), (0, 1, h as usize));
}

#[test]
fn above_the_stages_rates_the_sound_passes_through_bit_for_bit_with_no_latency() {
    let n = 2048;
    let (left, right) = (signal(n, 3), signal(n, 5));
    for rate in [384_001, 705_600, 768_000] {
        for aliased in [false, true] {
            let mut r = Rig::new(rate).unwrap();
            // The stage's own controls are all on: a pass-through ignores them.
            r.controls[0] = 1.0;
            let (mut il, mut ir) = (left.clone(), right.clone());
            let (mut ol, mut or) = (vec![f32::NAN; n], vec![f32::NAN; n]);
            r.connect(IN_L, il.as_mut_ptr());
            r.connect(IN_R, ir.as_mut_ptr());
            if aliased {
                r.connect(OUT_L, il.as_mut_ptr());
                r.connect(OUT_R, ir.as_mut_ptr());
            } else {
                r.connect(OUT_L, ol.as_mut_ptr());
                r.connect(OUT_R, or.as_mut_ptr());
            }
            let ((), m, f, _, _) = counted(|| {
                r.activate();
                r.run(n);
            });
            assert_eq!((m, f), (0, 0), "no allocation in the audio path");
            assert_eq!(r.latency, 0.0, "rate {rate}");
            let (l, rr) = if aliased { (&il, &ir) } else { (&ol, &or) };
            assert_eq!(bits(l), bits(&left), "left, rate {rate}, aliased {aliased}");
            assert_eq!(
                bits(rr),
                bits(&right),
                "right, rate {rate}, aliased {aliased}"
            );
        }
    }
}

#[test]
fn run_and_connect_touch_no_allocator() {
    let r = Rig::new(48_000).unwrap();
    let mut l = vec![0.25f32; 64];
    let mut rr = vec![-0.25f32; 64];
    let (lp, rp) = (l.as_mut_ptr(), rr.as_mut_ptr());
    let ((), m, f, _, _) = counted(|| {
        r.connect(IN_L, lp);
        r.connect(IN_R, rp);
        r.connect(OUT_L, lp);
        r.connect(OUT_R, rp);
        r.activate();
        for _ in 0..4 {
            r.run(64);
        }
        unsafe { r.d.deactivate.unwrap()(r.h) };
    });
    assert_eq!((m, f), (0, 0), "the audio path must not allocate or free");
}

// --- hostile calls ------------------------------------------------------------------------------

#[test]
fn null_handles_and_null_data_are_survived() {
    let d = desc();
    let mut x = [0.5f32; 8];
    unsafe {
        d.connect_port.unwrap()(std::ptr::null_mut(), 0, x.as_mut_ptr());
        d.connect_port.unwrap()(std::ptr::null_mut(), 0, std::ptr::null_mut());
        d.activate.unwrap()(std::ptr::null_mut());
        d.run.unwrap()(std::ptr::null_mut(), 8);
        d.deactivate.unwrap()(std::ptr::null_mut());
        d.cleanup.unwrap()(std::ptr::null_mut());
    }
    // Instantiating with a NULL descriptor is allowed to work or refuse, never to crash.
    let h = unsafe { d.instantiate.unwrap()(std::ptr::null(), 48_000) };
    if !h.is_null() {
        unsafe { d.cleanup.unwrap()(h) };
    }

    let r = Rig::new(48_000).unwrap();
    // NULL data and out-of-range ports on a real handle.
    for p in [
        0usize,
        1,
        2,
        3,
        ON,
        LATENCY,
        PORT_COUNT,
        PORT_COUNT + 1,
        usize::MAX,
    ] {
        r.connect(p, std::ptr::null_mut());
    }
    r.connect(usize::MAX, x.as_mut_ptr());
    r.activate();
    r.run(8);
    r.run(0);
    // Audio ports left NULL: run returns without touching anything.
    assert_eq!(x, [0.5; 8]);
}

// --- the pass-through ---------------------------------------------------------------------------

/// Runs `left`/`right` through a fresh instance with `on` 0 in blocks of `block`; `aliased` runs
/// in place. Returns the outputs and the latency the plugin reported.
fn pass(
    rate: u32,
    left: &[f32],
    right: &[f32],
    block: usize,
    aliased: bool,
) -> (Vec<f32>, Vec<f32>, usize) {
    let r = Rig::new(rate).unwrap();
    let n = left.len();
    let (mut il, mut ir) = (left.to_vec(), right.to_vec());
    let (mut ol, mut or) = (vec![f32::NAN; n], vec![f32::NAN; n]);
    r.activate();
    let mut at = 0;
    while at < n {
        let len = block.min(n - at);
        unsafe {
            if aliased {
                r.connect(IN_L, il.as_mut_ptr().add(at));
                r.connect(IN_R, ir.as_mut_ptr().add(at));
                r.connect(OUT_L, il.as_mut_ptr().add(at));
                r.connect(OUT_R, ir.as_mut_ptr().add(at));
            } else {
                r.connect(IN_L, il.as_mut_ptr().add(at));
                r.connect(IN_R, ir.as_mut_ptr().add(at));
                r.connect(OUT_L, ol.as_mut_ptr().add(at));
                r.connect(OUT_R, or.as_mut_ptr().add(at));
            }
        }
        r.run(len);
        at += len;
    }
    let lat = r.latency;
    assert!(
        lat >= 0.0 && lat.fract() == 0.0 && lat <= 4096.0,
        "latency {lat}"
    );
    if aliased {
        (il, ir, lat as usize)
    } else {
        (ol, or, lat as usize)
    }
}

fn bits(v: &[f32]) -> Vec<u32> {
    v.iter().map(|x| x.to_bits()).collect()
}

fn delayed(x: &[f32], lat: usize) -> Vec<f32> {
    (0..x.len())
        .map(|i| if i < lat { 0.0 } else { x[i - lat] })
        .collect()
}

#[test]
fn off_is_the_input_delayed_by_the_reported_latency_bit_for_bit() {
    let n = 4096;
    let (left, right) = (signal(n, 7), signal(n, 99));
    for rate in [44_100, 48_000, 96_000, 192_000, 384_000] {
        for block in [1, 7, 64, 1024] {
            for aliased in [false, true] {
                let (l, r, lat) = pass(rate, &left, &right, block, aliased);
                assert_eq!(
                    bits(&l),
                    bits(&delayed(&left, lat)),
                    "left, rate {rate}, block {block}, aliased {aliased}"
                );
                assert_eq!(
                    bits(&r),
                    bits(&delayed(&right, lat)),
                    "right, rate {rate}, block {block}, aliased {aliased}"
                );
            }
        }
    }
}

#[test]
fn the_latency_is_there_as_soon_as_the_plugin_is_activated() {
    // A host that reads the `latency` port when it activates the plugin must find the figure
    // already.
    let rig = Rig::new(48_000).unwrap();
    assert_eq!(
        rig.latency, -1.0,
        "the sentinel was overwritten before activate"
    );
    rig.activate();
    assert!(
        rig.latency >= 0.0 && rig.latency.fract() == 0.0,
        "latency {} after activate",
        rig.latency
    );
    let lat = rig.latency;
    let (mut a, mut b) = (vec![0.0f32; 64], vec![0.0f32; 64]);
    rig.connect(IN_L, a.as_mut_ptr());
    rig.connect(IN_R, b.as_mut_ptr());
    rig.connect(OUT_L, a.as_mut_ptr());
    rig.connect(OUT_R, b.as_mut_ptr());
    rig.run(64);
    assert_eq!(rig.latency, lat, "a run changes the reported latency");
}

#[test]
fn the_control_ports_are_read_on_every_run() {
    let n = 512;
    let (left, right) = (signal(n, 3), signal(n, 5));
    let rig = Rig::new(48_000).unwrap();
    let (mut il, mut ir) = (left.clone(), right.clone());
    let (mut ol, mut or) = (vec![0.0f32; n], vec![0.0f32; n]);
    rig.connect(IN_L, il.as_mut_ptr());
    rig.connect(IN_R, ir.as_mut_ptr());
    rig.connect(OUT_L, ol.as_mut_ptr());
    rig.connect(OUT_R, or.as_mut_ptr());
    rig.activate();
    // Every control at a hostile value first: the output must stay finite.
    let mut rig = rig;
    for c in rig.controls.iter_mut() {
        *c = f32::NAN;
    }
    rig.run(n);
    assert!(
        ol.iter().chain(or.iter()).all(|x| x.is_finite()),
        "NaN controls leaked to the output"
    );
    // Back to defaults with the stage on at -20 dB: the signal now differs from the off
    // pass-through.
    for i in 0..CONTROL_INS {
        rig.controls[i] = PORTS[ON + i].default;
    }
    rig.controls[0] = 5.0; // any value above 0 reads as on
    rig.controls[AMOUNT - ON] = -20.0;
    il.copy_from_slice(&left);
    ir.copy_from_slice(&right);
    rig.run(n);
    let lat = rig.latency as usize;
    assert_ne!(
        bits(&ol),
        bits(&delayed(&left, lat)),
        "on at -20 dB left the signal untouched"
    );
    assert!(ol.iter().chain(or.iter()).all(|x| x.is_finite()));
}

// --- state and aliasing -------------------------------------------------------------------------

#[test]
fn activate_clears_the_history() {
    // After a block of noise, deactivate and activate leave no trace of it: silence in gives exact
    // zeros out once past the latency, with the stage off and on.
    let n = 2048;
    for on in [0.0f32, 1.0] {
        let mut rig = Rig::new(48_000).unwrap();
        rig.controls[0] = on;
        let (mut il, mut ir) = (signal(n, 11), signal(n, 13));
        rig.connect(IN_L, il.as_mut_ptr());
        rig.connect(IN_R, ir.as_mut_ptr());
        rig.connect(OUT_L, il.as_mut_ptr());
        rig.connect(OUT_R, ir.as_mut_ptr());
        rig.activate();
        rig.run(n);
        unsafe { rig.d.deactivate.unwrap()(rig.h) };
        rig.activate();
        let lat = rig.latency as usize;
        let (mut zl, mut zr) = (vec![0.0f32; n], vec![0.0f32; n]);
        let (mut ol, mut or) = (vec![f32::NAN; n], vec![f32::NAN; n]);
        rig.connect(IN_L, zl.as_mut_ptr());
        rig.connect(IN_R, zr.as_mut_ptr());
        rig.connect(OUT_L, ol.as_mut_ptr());
        rig.connect(OUT_R, or.as_mut_ptr());
        rig.run(n);
        assert!(
            ol[lat..].iter().chain(or[lat..].iter()).all(|x| *x == 0.0),
            "on {on}: the output after silence is not zero"
        );
    }
}

#[test]
fn a_buffer_shared_by_two_ports_of_different_channels_is_read_before_it_is_written() {
    let n = 700; // more than one chunk
    let (left, right) = (signal(n, 21), signal(n, 23));
    // out_l is the same buffer as in_r (out_r a separate one): the left channel must still come
    // from in_l and the right from in_r.
    let rig = Rig::new(48_000).unwrap();
    let (mut il, mut ir, mut or) = (left.clone(), right.clone(), vec![f32::NAN; n]);
    rig.connect(IN_L, il.as_mut_ptr());
    rig.connect(IN_R, ir.as_mut_ptr());
    rig.connect(OUT_L, ir.as_mut_ptr());
    rig.connect(OUT_R, or.as_mut_ptr());
    rig.activate();
    rig.run(n);
    let lat = rig.latency as usize;
    assert_eq!(
        bits(&ir),
        bits(&delayed(&left, lat)),
        "left on a shared buffer"
    );
    assert_eq!(bits(&or), bits(&delayed(&right, lat)), "right beside it");
    // Both crossed: out_l is in_r's buffer and out_r is in_l's.
    let rig = Rig::new(48_000).unwrap();
    let (mut a, mut b) = (left.clone(), right.clone());
    rig.connect(IN_L, a.as_mut_ptr());
    rig.connect(IN_R, b.as_mut_ptr());
    rig.connect(OUT_L, b.as_mut_ptr());
    rig.connect(OUT_R, a.as_mut_ptr());
    rig.activate();
    rig.run(n);
    let lat = rig.latency as usize;
    assert_eq!(bits(&b), bits(&delayed(&left, lat)), "left, crossed");
    assert_eq!(bits(&a), bits(&delayed(&right, lat)), "right, crossed");
}
