// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

// A LADSPA plugin that wraps the tube plugin and breaks it on purpose, for the proofs that a
// host-e2e phase goes red on a broken plugin (HOST_E2E_TUBE_PLUGIN=<this .so>). Built by hand,
// never shipped:
//
//   gcc -shared -fPIC -O1 -DREAL='"/path/to/the/real/plugin.so"' -DMODE=<n> [-DHOLE_MARK='"/path/marker"'] -o fault.so fault-shim.c -ldl
//
// MODE 1: on every second noise burst (the input leaves silence), the first sample of each 16
//         loses its last mantissa bit (a fault that one capture in two shows).
// MODE 2: on the first noise burst only, one whole period (256 samples) of output is zero (a hole).
// MODE 3: a change of the `amount` port stalls the process callback for 60 ms (a late graph).
// MODE 4: one whole period of output is zero on the first noise burst of the first plugin instance
//         that creates the marker file HOLE_MARK (a hole that no later capture shows).
// MODE 5: the plugin cannot be instantiated above 384 kHz (the node is missing from the graph).
#include <dlfcn.h>
#include <fcntl.h>
#include <unistd.h>
#include <stdint.h>
#include <string.h>
#include <time.h>

typedef float LADSPA_Data;
typedef void *LADSPA_Handle;
typedef struct {
  unsigned long UniqueID;
  const char *Label;
  int Properties;
  const char *Name;
  const char *Maker;
  const char *Copyright;
  unsigned long PortCount;
  const int *PortDescriptors;
  const char *const *PortNames;
  const void *PortRangeHints;
  void *ImplementationData;
  LADSPA_Handle (*instantiate)(const void *, unsigned long);
  void (*connect_port)(LADSPA_Handle, unsigned long, LADSPA_Data *);
  void (*activate)(LADSPA_Handle);
  void (*run)(LADSPA_Handle, unsigned long);
  void (*run_adding)(LADSPA_Handle, unsigned long);
  void (*set_run_adding_gain)(LADSPA_Handle, LADSPA_Data);
  void (*deactivate)(LADSPA_Handle);
  void (*cleanup)(LADSPA_Handle);
} Descriptor;

#define MAXP 64
typedef struct {
  LADSPA_Handle real;
  LADSPA_Data *port[MAXP];
  long in_l, in_r, out_l, out_r, amount;
  int bursts;
  int hole_ok;    // whether this instance may leave a hole
  int quiet;      // blocks of silent input seen in a row
  unsigned long played; // samples of the current burst already processed
  float last_amount;
} Wrap;

static Descriptor real_d, my_d;
static void *lib;

static const Descriptor *load(void) {
  if (!lib) {
    lib = dlopen(REAL, RTLD_NOW);
    const Descriptor *(*get)(unsigned long) = (const Descriptor *(*)(unsigned long))dlsym(lib, "ladspa_descriptor");
    real_d = *get(0);
  }
  return &real_d;
}

static LADSPA_Handle w_instantiate(const void *d, unsigned long rate) {
#if MODE == 5
  if (rate > 384000) return 0;
#endif
  static Wrap w[8];
  static int used;
  Wrap *x = &w[used++ % 8];
  memset(x, 0, sizeof *x);
  x->real = real_d.instantiate(d, rate);
#if MODE == 4
  {
    int fd = open(HOLE_MARK, O_CREAT | O_EXCL | O_WRONLY, 0600);
    x->hole_ok = fd >= 0;
    if (fd >= 0) close(fd);
  }
#else
  x->hole_ok = 1;
#endif
  x->quiet = 1000;  // a stream that starts with sound is a burst too
  x->in_l = x->in_r = x->out_l = x->out_r = x->amount = -1;
  for (unsigned long i = 0; i < real_d.PortCount; i++) {
    const char *n = real_d.PortNames[i];
    if (!strcmp(n, "in_l")) x->in_l = i;
    if (!strcmp(n, "in_r")) x->in_r = i;
    if (!strcmp(n, "out_l")) x->out_l = i;
    if (!strcmp(n, "out_r")) x->out_r = i;
    if (!strcmp(n, "amount")) x->amount = i;
  }
  return x;
}

static void w_connect(LADSPA_Handle h, unsigned long p, LADSPA_Data *d) {
  Wrap *x = h;
  if (p < MAXP) x->port[p] = d;
  real_d.connect_port(x->real, p, d);
}

static void w_activate(LADSPA_Handle h) { if (real_d.activate) real_d.activate(((Wrap *)h)->real); }
static void w_deactivate(LADSPA_Handle h) { if (real_d.deactivate) real_d.deactivate(((Wrap *)h)->real); }
static void w_cleanup(LADSPA_Handle h) { real_d.cleanup(((Wrap *)h)->real); }

static void w_run(LADSPA_Handle h, unsigned long n) {
  Wrap *x = h;
  int loud = 0;
  if (x->in_l >= 0 && x->port[x->in_l])
    for (unsigned long i = 0; i < n; i++)
      if (x->port[x->in_l][i] != 0.0f) { loud = 1; break; }
  if (loud) {
    if (x->quiet >= 4) { x->bursts++; x->played = 0; }
    x->quiet = 0;
  } else if (x->quiet < 1000) x->quiet++;
#if MODE == 3
  if (x->amount >= 0 && x->port[x->amount]) {
    float a = *x->port[x->amount];
    if (a != x->last_amount) {
      x->last_amount = a;
      struct timespec t = {0, 60 * 1000 * 1000};
      nanosleep(&t, 0);
    }
  }
#endif
  real_d.run(x->real, n);
  unsigned long start = x->played;
  if (loud || x->played) x->played += n;
  for (int side = 0; side < 2; side++) {
    long o = side ? x->out_r : x->out_l;
    if (o < 0 || !x->port[o]) continue;
    LADSPA_Data *out = x->port[o];
#if MODE == 1
    if (x->bursts % 2 == 1)
      for (unsigned long i = 0; i < n; i++)
        if (((start + i) & 15) == 0 && out[i] != 0.0f) { uint32_t b; memcpy(&b, &out[i], 4); b ^= 1; memcpy(&out[i], &b, 4); }
#elif MODE == 2 || MODE == 4
    // The period that holds sample 40000 of the burst (sample 0 is the first block with sound).
    if (x->bursts == 1 && x->hole_ok && start / 256 == 40000 / 256)
      for (unsigned long i = 0; i < n; i++) out[i] = 0.0f;
#endif
    (void)out;
  }
  (void)start;
}

const Descriptor *ladspa_descriptor(unsigned long index) {
  if (index != 0) return 0;
  load();
  my_d = real_d;
  my_d.instantiate = w_instantiate;
  my_d.connect_port = w_connect;
  my_d.activate = w_activate;
  my_d.run = w_run;
  my_d.run_adding = 0;
  my_d.set_run_adding_gain = 0;
  my_d.deactivate = w_deactivate;
  my_d.cleanup = w_cleanup;
  return &my_d;
}
