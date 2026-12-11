// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The tube stage as a LADSPA plugin.
//!
//! The C ABI is written out by hand from the layout of `ladspa.h`. The library links no libc: the
//! one allocation (in `instantiate`) goes through the host process's `malloc` and `free`, a panic
//! calls the host's `abort`, and whatever `memcpy`-like symbols the compiler emits are left
//! undefined to be resolved from the host at load. The only exported symbol is
//! `ladspa_descriptor`.
#![no_std]

use core::ffi::{c_char, c_int, c_ulong, c_void};
use core::mem::{MaybeUninit, align_of, size_of};
use core::ptr::{self, addr_of_mut, null, null_mut};

use svolder_tube::params::Params;
use svolder_tube::ports::{
    CONTROL_INS, IN_L, IN_R, LATENCY, ON, OUT_L, OUT_R, PORT_COUNT, PORTS, PortKind, PortSpec,
};
use svolder_tube::stage::Stage;

unsafe extern "C" {
    fn malloc(size: usize) -> *mut c_void;
    fn free(p: *mut c_void);
    fn abort() -> !;
}

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    unsafe { abort() }
}

// --- the descriptor, laid out as ladspa.h's ---------------------------------------------------

type Handle = *mut c_void;

#[repr(C)]
struct RangeHint {
    hint: c_int,
    lower: f32,
    upper: f32,
}

#[repr(C)]
pub struct Descriptor {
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
    instantiate: Option<unsafe extern "C" fn(*const Descriptor, c_ulong) -> Handle>,
    connect_port: Option<unsafe extern "C" fn(Handle, c_ulong, *mut f32)>,
    activate: Option<unsafe extern "C" fn(Handle)>,
    run: Option<unsafe extern "C" fn(Handle, c_ulong)>,
    run_adding: Option<unsafe extern "C" fn(Handle, c_ulong)>,
    set_run_adding_gain: Option<unsafe extern "C" fn(Handle, f32)>,
    deactivate: Option<unsafe extern "C" fn(Handle)>,
    cleanup: Option<unsafe extern "C" fn(Handle)>,
}

// The descriptor is read-only and holds only pointers to other statics.
struct Shared<T>(T);
unsafe impl<T> Sync for Shared<T> {}

const PROPERTY_HARD_RT_CAPABLE: c_int = 4;
const PORT_INPUT: c_int = 1;
const PORT_OUTPUT: c_int = 2;
const PORT_CONTROL: c_int = 4;
const PORT_AUDIO: c_int = 8;
const BOUNDED_BELOW: c_int = 1;
const BOUNDED_ABOVE: c_int = 2;
const TOGGLED: c_int = 4;
const INTEGER: c_int = 0x20;
const DEFAULT_MINIMUM: c_int = 0x40;
const DEFAULT_LOW: c_int = 0x80;
const DEFAULT_MIDDLE: c_int = 0xC0;
const DEFAULT_HIGH: c_int = 0x100;
const DEFAULT_MAXIMUM: c_int = 0x140;
const DEFAULT_0: c_int = 0x200;
const DEFAULT_1: c_int = 0x240;
const DEFAULT_100: c_int = 0x280;

/// The plugin's identifier in LADSPA's local range (1 to 0x3FF).
const UNIQUE_ID: c_ulong = 0x2D5;

// The names as one run of NUL-terminated strings, and where each starts.
const NAMES_LEN: usize = names_len();

const fn names_len() -> usize {
    let mut total = 0;
    let mut i = 0;
    while i < PORT_COUNT {
        total += PORTS[i].name.len() + 1;
        i += 1;
    }
    total
}

const fn names_bytes() -> ([u8; NAMES_LEN], [usize; PORT_COUNT]) {
    let mut bytes = [0u8; NAMES_LEN];
    let mut starts = [0usize; PORT_COUNT];
    let mut at = 0;
    let mut i = 0;
    while i < PORT_COUNT {
        starts[i] = at;
        let name = PORTS[i].name.as_bytes();
        let mut j = 0;
        while j < name.len() {
            bytes[at] = name[j];
            at += 1;
            j += 1;
        }
        at += 1; // the NUL the array was filled with
        i += 1;
    }
    (bytes, starts)
}

const NAMES: ([u8; NAMES_LEN], [usize; PORT_COUNT]) = names_bytes();
static NAME_BYTES: [u8; NAMES_LEN] = NAMES.0;

const fn name_pointers() -> [*const c_char; PORT_COUNT] {
    let mut out = [null::<c_char>(); PORT_COUNT];
    let mut i = 0;
    while i < PORT_COUNT {
        out[i] = unsafe { (&raw const NAME_BYTES as *const c_char).add(NAMES.1[i]) };
        i += 1;
    }
    out
}

static PORT_NAMES: Shared<[*const c_char; PORT_COUNT]> = Shared(name_pointers());

const fn port_descriptors() -> [c_int; PORT_COUNT] {
    let mut out = [0; PORT_COUNT];
    let mut i = 0;
    while i < PORT_COUNT {
        out[i] = match PORTS[i].kind {
            PortKind::AudioIn => PORT_INPUT | PORT_AUDIO,
            PortKind::AudioOut => PORT_OUTPUT | PORT_AUDIO,
            PortKind::ControlIn => PORT_INPUT | PORT_CONTROL,
            PortKind::ControlOut => PORT_OUTPUT | PORT_CONTROL,
        };
        i += 1;
    }
    out
}

static PORT_DESCRIPTORS: [c_int; PORT_COUNT] = port_descriptors();

/// The default hint that says exactly `spec.default`, or none when LADSPA cannot say it (it knows
/// only the minimum, the maximum, low, middle, high on a linear scale, and 0, 1 and 100).
const fn default_hint(spec: &PortSpec) -> c_int {
    let (lo, hi, d) = (spec.min, spec.max, spec.default);
    if d == lo {
        DEFAULT_MINIMUM
    } else if d == hi {
        DEFAULT_MAXIMUM
    } else if d == 0.0 {
        DEFAULT_0
    } else if d == 1.0 {
        DEFAULT_1
    } else if d == 100.0 {
        DEFAULT_100
    } else if d == lo * 0.75 + hi * 0.25 {
        DEFAULT_LOW
    } else if d == lo * 0.5 + hi * 0.5 {
        DEFAULT_MIDDLE
    } else if d == lo * 0.25 + hi * 0.75 {
        DEFAULT_HIGH
    } else {
        0
    }
}

/// A toggle's default hint: LADSPA allows only 0 or 1 beside `TOGGLED`.
const fn toggle_default(d: f32) -> c_int {
    if d == 1.0 { DEFAULT_1 } else { DEFAULT_0 }
}

const fn range_hints() -> [RangeHint; PORT_COUNT] {
    let mut out = [const {
        RangeHint {
            hint: 0,
            lower: 0.0,
            upper: 0.0,
        }
    }; PORT_COUNT];
    let mut i = 0;
    while i < PORT_COUNT {
        let s = &PORTS[i];
        out[i] = match s.kind {
            PortKind::AudioIn | PortKind::AudioOut => RangeHint {
                hint: 0,
                lower: 0.0,
                upper: 0.0,
            },
            PortKind::ControlOut => RangeHint {
                hint: BOUNDED_BELOW | BOUNDED_ABOVE,
                lower: s.min,
                upper: s.max,
            },
            PortKind::ControlIn if s.toggled => RangeHint {
                hint: TOGGLED | toggle_default(s.default),
                lower: 0.0,
                upper: 1.0,
            },
            PortKind::ControlIn => RangeHint {
                hint: BOUNDED_BELOW
                    | BOUNDED_ABOVE
                    | if s.integer { INTEGER } else { 0 }
                    | default_hint(s),
                lower: s.min,
                upper: s.max,
            },
        };
        i += 1;
    }
    out
}

static RANGE_HINTS: Shared<[RangeHint; PORT_COUNT]> = Shared(range_hints());

static DESCRIPTOR: Shared<Descriptor> = Shared(Descriptor {
    unique_id: UNIQUE_ID,
    label: c"svolder_tube".as_ptr(),
    properties: PROPERTY_HARD_RT_CAPABLE,
    name: c"Svolder tube stage".as_ptr(),
    maker: c"svolder".as_ptr(),
    copyright: c"GPL-3.0-or-later".as_ptr(),
    port_count: PORT_COUNT as c_ulong,
    port_descriptors: PORT_DESCRIPTORS.as_ptr(),
    port_names: PORT_NAMES.0.as_ptr(),
    port_range_hints: RANGE_HINTS.0.as_ptr(),
    implementation_data: null_mut(),
    instantiate: Some(instantiate),
    connect_port: Some(connect_port),
    activate: Some(activate),
    run: Some(run),
    run_adding: None,
    set_run_adding_gain: None,
    deactivate: Some(deactivate),
    cleanup: Some(cleanup),
});

/// The host's only way in: descriptor 0 is this plugin, any other index is the end of the list.
#[unsafe(no_mangle)]
pub extern "C" fn ladspa_descriptor(index: c_ulong) -> *const Descriptor {
    if index == 0 { &DESCRIPTOR.0 } else { null() }
}

// --- one instance -----------------------------------------------------------------------------

/// One instance: the connected buffers and the stage, in one host allocation. An instance made at
/// a rate the stage does not run at has no stage: it copies its input to its output.
#[repr(C)]
struct Instance {
    ports: [*mut f32; PORT_COUNT],
    pass: bool,
    stage: MaybeUninit<Stage>,
}

// `malloc` returns memory aligned for any fundamental type (16 bytes on both release arches).
const _: () = assert!(align_of::<Instance>() <= 16);

unsafe extern "C" fn instantiate(_: *const Descriptor, rate: c_ulong) -> Handle {
    if rate == 0 || rate > u32::MAX as c_ulong {
        return null_mut();
    }
    let p = unsafe { malloc(size_of::<Instance>()) } as *mut Instance;
    if p.is_null() {
        return null_mut();
    }
    unsafe {
        addr_of_mut!((*p).ports).write([null_mut(); PORT_COUNT]);
        // A rate the stage refuses is a pass-through, so a graph that holds the node at a rate
        // above the stage's keeps playing the sound it is given.
        let built = Stage::init(&mut *addr_of_mut!((*p).stage), rate as u32);
        addr_of_mut!((*p).pass).write(!built);
    }
    p as Handle
}

unsafe extern "C" fn connect_port(h: Handle, port: c_ulong, data: *mut f32) {
    let p = h as *mut Instance;
    if p.is_null() || port >= PORT_COUNT as c_ulong {
        return;
    }
    unsafe { (*p).ports[port as usize] = data };
}

unsafe extern "C" fn activate(h: Handle) {
    // A host that reads the latency when it activates the plugin finds it already there.
    let p = h as *mut Instance;
    if p.is_null() {
        return;
    }
    let inst = unsafe { &mut *p };
    // Whatever the history held, an activated instance starts from none.
    let latency = if inst.pass {
        0
    } else {
        let stage = unsafe { inst.stage.assume_init_mut() };
        stage.reset();
        stage.latency()
    };
    if !inst.ports[LATENCY].is_null() {
        unsafe { *inst.ports[LATENCY] = latency as f32 };
    }
}

unsafe extern "C" fn deactivate(_: Handle) {}

unsafe extern "C" fn run(h: Handle, count: c_ulong) {
    let p = h as *mut Instance;
    if p.is_null() {
        return;
    }
    let inst = unsafe { &mut *p };
    let ports = inst.ports;
    if ports[IN_L].is_null()
        || ports[IN_R].is_null()
        || ports[OUT_L].is_null()
        || ports[OUT_R].is_null()
    {
        return;
    }
    let n = count as usize;

    if !inst.pass {
        // A control port left unconnected reads as its default.
        let mut controls = [0.0f32; CONTROL_INS];
        let mut i = 0;
        while i < CONTROL_INS {
            let q = ports[ON + i];
            controls[i] = if q.is_null() {
                PORTS[ON + i].default
            } else {
                unsafe { *q }
            };
            i += 1;
        }
        let stage = unsafe { inst.stage.assume_init_mut() };
        stage.set(&Params::from_ports(&controls));
    }

    unsafe {
        if ports[OUT_L] == ports[IN_R] || ports[OUT_R] == ports[IN_L] {
            // A host may share one buffer between ports of different channels: read both
            // channels of a chunk before writing either.
            let mut tl = [0.0f32; 256];
            let mut tr = [0.0f32; 256];
            let mut at = 0;
            while at < n {
                let len = if n - at < 256 { n - at } else { 256 };
                ptr::copy_nonoverlapping(ports[IN_L].add(at), tl.as_mut_ptr(), len);
                ptr::copy_nonoverlapping(ports[IN_R].add(at), tr.as_mut_ptr(), len);
                ptr::copy_nonoverlapping(tl.as_ptr(), ports[OUT_L].add(at), len);
                ptr::copy_nonoverlapping(tr.as_ptr(), ports[OUT_R].add(at), len);
                at += len;
            }
        } else {
            // The host may run the plugin in place, so the copy tolerates overlap.
            ptr::copy(ports[IN_L], ports[OUT_L], n);
            ptr::copy(ports[IN_R], ports[OUT_R], n);
        }
    }
    let mut latency = 0;
    if !inst.pass {
        let stage = unsafe { inst.stage.assume_init_mut() };
        if ports[OUT_L] != ports[OUT_R] {
            let (l, r) = unsafe {
                (
                    core::slice::from_raw_parts_mut(ports[OUT_L], n),
                    core::slice::from_raw_parts_mut(ports[OUT_R], n),
                )
            };
            stage.process(l, r);
        }
        latency = stage.latency();
    }
    if !ports[LATENCY].is_null() {
        unsafe { *ports[LATENCY] = latency as f32 };
    }
}

unsafe extern "C" fn cleanup(h: Handle) {
    let p = h as *mut Instance;
    if p.is_null() {
        return;
    }
    unsafe {
        if !(*p).pass {
            ptr::drop_in_place((*p).stage.as_mut_ptr());
        }
        free(p as *mut c_void);
    }
}
