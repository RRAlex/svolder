/* SPDX-FileCopyrightText: 2026 the svolder authors */
/* SPDX-License-Identifier: GPL-3.0-or-later */
// A fixed recorded window of the scope, for the stills and `frame(seed, t)`, so a seed's picture is
// the same each time whatever the live loop was playing: six consecutive frames' `w` from the fake
// host's synthetic music (`GET api/v1/host/frames?with=wave`; never a capture of anyone's audio),
// oldest first, 1/30 s apart. Pure.
//
//   FIXTURE        the six `w` values as the wire sends them (base64 of 1024 signed bytes)
//   fixtureView()  a Scope stepped through them, as the layers read it: `{ traces, gain, live,
//                  shown, level }`

import { Scope } from './scope.js';

export const FIXTURE = Object.freeze([
  [
    'IB0aFxQSDw0MCgkICAgICAgJCgsLDA0NDg4ODQ0MCgkHBAL//Pj18u7r5+Th3tzZ19XU09LS0tLS09PU1dbX',
    '2NjZ2tra2tra2dnY19fW1dTT09LS0tLS0tPU1dbX2drc3d/h4uTl5+jp6uvs7O3t7e3t7u7u7u/v8PHy8/X2',
    '+Pr8/gEDBQgKDQ8RExUXGRocHR4fHyAgISEhISEhISEhISIiIiIiIiMjIyMkJCQkJCQkJCQkJCQkJCQkJCQk',
    'JCQlJSYmJicnJycnJycnJiUkIyEfHRsZFhMRDgsIBQIA/fv59/b19PPz8/P09fb3+Pn6+/z9/f39/f38+vn3',
    '9fPw7uvo5ePg3dvZ19XU09PS0tLT1NXW19ja293e3+Dh4uPj4+Pj4+Li4eDg397e3t7e3t7f4OHi5OXn6ers',
    '7vDy8/X29/j5+vr7+/v7+/r6+vr5+fn6+vv7/P7/AQIEBgkLDQ8SFBYYGhsdHh8gISIiIiIiIiEhICAfHx4e',
    'HR0cHBwcHBwcHBwcHBwcHB0dHR0dHR0dHR0dHR0dHh4eHh4fHx8fHx8fHx4eHRwaGRcWFBEPDQoIBQMA/vz6',
    '+Pb19PPy8vLy8/P09fb4+fr7/P3+/v7+/f38+vn39fPw7uvp5uTi397c29nZ2NjY2Nna29zd3+Di4+Tl5ufo',
    '6Ojo6Ojn5+YjISAeHBoZFxYUExIREA8ODQwMCwoKCQgHBgUEAwIA//37+ff18/Hv7evp5+Xj4eDe3dzb2tnZ',
    '2NjX19fX19fX1tbW1tbW1tXV1dXU1NTU09PT09PU1NTV1dbX19jZ2tvd3t/g4eLk5ebn6Onq6+vs7e7v8PHy',
    '8/T19vf5+vv9/gACAwUHCAoMDQ8QEhMVFhcYGRobHB0dHh8fICAhISIiIyMkJCQlJSUmJiYmJycnJycnJycn',
    'JycmJiYmJiUlJSUlJCQkJCMjIiIhISAfHh0cGxoZFxYUEhEPDQwKCAcFAwIB//79/Pv7+vn5+fj4+Pf39vb2',
    '9fT08/Lx8O7t7Orp6Obl4+Lh397d3Nvb2tra2dnZ2tra29vb3Nzd3d3e3t7e39/f39/f39/f39/g4ODh4eLj',
    '5OTl5ujp6uvs7u/w8fLz9PX29/f4+fn6+/v8/P3+/v8AAQIDBAUGBwgKCw0ODxESExUWFxgZGhobHBwdHR0e',
    'Hh4eHh4fHx8fHx8fHx8fHx8fICAgICAgICAfHx8fHx8eHh4eHh0dHR0cHBwbGxsaGhkZGBcXFhUUExIQDw4M',
    'CwkIBwUEAgEA//79/Pv6+vn5+Pj4+Pf39/f39/b29fX08/Py8fDu7ezr6ejn5uXk4+Lh4ODg39/f39/f4ODg',
    '4eHi4uLj4+Pk5OTk5OTk5A==',
  ].join(''),
  [
    'HR0dHR0dHR0eHh4eHh8fHx8fHx8fHh4dHBoZFxYUEQ8NCggFAwD+/Pr49vX08/Ly8vLz8/T19vj5+vv8/f7+',
    '/v79/fz6+ff18/Du6+nm5OLf3tzb2dnY2NjY2drb3N3f4OLj5OXm5+jo6Ojo6Ofn5uXk4+Pi4eHh4eHh4uPk',
    '5ebo6uvt7/Hz9Pb3+Pn6+/v7+/v7+vr5+fj39/b29vb29/j5+vz9/wEDBggKDQ8RExUXGRobHB0eHh4eHR0c',
    'HBsaGRkYFxcWFhUVFRUVFRUWFhcXFxgYGRkaGhobGxscHBwdHR0eHh4eHx8fHx8fHx8eHh0cGxoYFxUTEQ8N',
    'CwkHBQMB//78+/r6+fn5+fr7+/z+/wABAgMDBAQEBAQDAgH//fv59/Ty7+3r6ebl4+Lh4N/f39/g4OHi4+Tm',
    '5+jp6urr6+vr6+rp6ejn5uTj4uLh4ODf3+Dg4eLj5Obn6evs7vDx8/T19vb39/f29vX08/Lx8O/v7u3t7e3t',
    '7u/w8vT2+Pr8/wIEBwkLDhARExQVFhcXFxcWFhUUFBMSERAPDw4ODQ0NDg4ODxAQERITFBUWFxgYGRobGxwd',
    'HR4eHh8fHyAgICAhISEhICAgHx8eHRwbGRgWFRMREA4MCwkIBwYFBAMDAwMDBAUFBgcICQoLDAwNDQ0NDAsK',
    'CQgGBAIA/fsfHx4eHh4eHR0dHRwcHBsbGxoaGRkYFxcWFRQTEhAPDgwLCQgHBQQCAQD//v38+/r6+fn4+Pj4',
    '9/f39/f39vb19fTz8/Lx8O7t7Ovp6Ofm5eTj4uHg4ODf39/f39/g4ODh4eLi4uPj4+Tk5OTk5OTk5OPj4+Pj',
    '5OTk5OXl5ufn6Onq6+zt7u/w8fLz9PX29vf3+Pj5+fn6+vr7+/v8/f3+/wABAgMEBQcICQsMDQ4QERITFBUV',
    'FhcXGBgYGBgZGRkZGRkZGRkZGRkZGRoaGhoaGxsbGxscHBwcHBwcHBwcHBwcHBwcHBsbGxsbGhoaGRkYGBcW',
    'FRUUExIQDw4NDAsJCAcGBQQDAgIBAAAA//////7+/v7+/v39/fz8+/r5+fj29fTz8vDv7u3s6+rp6Ofn5ubl',
    '5eXl5eXl5ubm5ubn5+fn5+fm5ubm5eXl5OTk4+Pj4+Pj5OTk5ebm5+jp6err7O3u7u/w8PHx8vLy8vLy8/Pz',
    '8/Pz9PT09fX29/j5+vv8/v8AAgMEBgcICQoLDA0ODw8QEBARERERERERERESEhISEhMTExQUFRUWFhcXGBgZ',
    'GRoaGhsbGxwcHBwcHB0dHR0dHR0cHBwcHBsbGxoaGRgYFxYVFBMTEhEQDw4NDQwLCwoKCQkJCAgICAgICAcH',
    'BwcGBgUEBAMCAQD//vz7+g==',
  ].join(''),
  [
    'FxcXFxYWFRQUExIREA8PDg4NDQ0ODg4PEBAREhMUFRYXGBgZGhsbHB0dHh4eHx8fICAgICEhISEgICAfHx4d',
    'HBsZGBYVExEQDgwLCQgHBgUEAwMDAwMEBQUGBwgJCgsMDA0NDQ0MCwoJCAYEAgD9+/n29PLw7u3r6uno6Ojo',
    '6Onp6uvs7O3u7u/v7+/v7u7t7Ovq6Ofm5OPi4eDf39/f3+Dh4uPk5efo6uvt7u/w8fHy8vLx8PDu7ezr6ejn',
    '5eTk4+Pj4+Tk5ufp6+3w8vX3+v3/AgQGCAoLDA0NDg4NDQwMCwoJCAcGBQQEBAMDBAQFBQYHCAoLDA4PEBIT',
    'FRYXGBkaGxscHR0eHh8fHx8gICAgICAgICAfHx4eHRwbGhkYFxUUExIREA8ODQ0NDAwNDQ0ODxARERITFBUV',
    'FhYWFhUVFBMREA4MCggGBAH//fv6+Pf29fTz8/Pz8/T09PX19vb29/f29vX19PLx8O7t6+ro5+bk4+Pi4uLi',
    '4uPk5ebn6Onr7O3u7+/w8PDv7+7t7Orp5+Xj4uDf3dzb29rb29zd3uDi5Ofp7O/x9Pf5+/3/AQIDBAQEBAQD',
    'AgEA//78+/r5+fj4+Pj4+fn6/P3+AAIDBQcJCgwODxESExQVFhcYGBkZGhoaGxsbGxwcHBwcHBwcHBwcGxsa',
    'GhkYGBcWFRUPDxAQEBERERERERERERISEhISExMTFBQVFRYWFxcYGBkZGhoaGxsbHBwcHBwcHR0dHR0dHRwc',
    'HBwcGxsbGhoZGBgXFhUUExMSERAPDg0NDAsLCgoJCQkICAgICAgIBwcHBwYGBQQEAwIBAP/+/Pv6+ff29fTz',
    '8vHw7+/u7u3t7e3t7Ozs7Ozs7Ozr6+vq6unp6Ojn5+bl5eTk5OPj4+Pj4+Tk5OXl5ufn6Ojp6urq6+vr6+zs',
    '6+vr6+vr6+vr6+vr6+vs7O3u7/Dx8vP19vf5+vz9/v8AAQIDBAUFBgYGBwcHBwcHCAgICAgJCQkKCwsMDA0O',
    'DxAQERITFBQVFhYXGBgZGRoaGhsbGxwcHBwcHB0dHR0dHBwcHBwbGxsaGhkZGBcXFhYVFRQUExMSEhISEhER',
    'ERERERERERAQEA8PDg4NDAsKCQgHBgUDAgEA//79/Pv6+fn4+Pf39vb29fX19fT08/Py8vHw8O/u7ezs6+rp',
    '6Ojn5+bm5ubm5ubm5ubn5+fo6Ojo6enp6eno6Ojo5+fm5uXl5eTk5OTk5OTl5ebn5+jp6+zt7vDx8vP19vf4',
    '+Pn6+vv7/Pz8/Pz8/P39/f39/v7+//8AAQICAwQFBgcICQsMDQ0ODxAREhITFBQVFRYWFxcXGBgZGRkZGhoa',
    'GhoaGxsbGhoaGhoaGhkZGQ==',
  ].join(''),
  [
    '6unn5ePi4N/d3Nvb2tvb3N3e4OLk5+ns7/H09/n7/f8BAgMEBAQEBAMCAQD//vz7+vn5+Pj4+Pj5+fr8/f4A',
    'AgMFBwkKDA4PERITFBUWFxgYGRkaGhobGxsbHBwcHBwcHBwcHBwbGxoaGRgYFxYVFRQUExMTEhITExMUFBUW',
    'FxgYGRobGxwcHBwcHBsaGRgXFRMSEA4MCggHBQQCAQAA///+/v7/////AAAAAAD///7+/fz6+fj29PPx8O7t',
    '7Orq6eno6Onp6uvr7O7v8PDx8vLz8/Py8fDv7uzq6Obk4uDe3NrZ2NfX19fX2Nrb3d/i5Ofp7O7x8/X3+fr7',
    '/P39/fz7+vn49/X08vHw7+7t7e3t7e7u8PHy9Pb4+vz+AAIEBQcJCgsNDg4PEBARERISEhITExMTFBQUFRUV',
    'FRYWFhYWFhYWFhYVFRUUFBQUFBMTFBQUFRUWFhcYGRobHB0dHh4fHx8fHx4eHRwbGhgXFRQSEQ8ODQwLCgkJ',
    'CAgICAgICAgJCQkICAgHBwYFBAMBAP79+/r49/b19PPy8vLy8vLz9PT19vf4+Pn5+fn5+fj39fTy8O7s6efl',
    '4uDe3NvZ2NjX2NjZ2tvd3+Hk5unr7vDy9Pb3+Pn5+fn5+Pf29PLx7+3r6ujn5uXl5OTl5ebn6ers7vDy9Pb4',
    '+vz+AAEDBAXn5+bm5eXl5OTk5OTk5OXl5ufn6Onr7O3u8PHy8/X29/j4+fr6+/v8/Pz8/Pz8/f39/f3+/v7/',
    '/wABAgIDBAUGBwgJCwwNDQ4PEBESEhMUFBUVFhYXFxcYGBkZGRkaGhoaGhobGxsaGhoaGhoaGRkZGRgYGBgY',
    'FxcXFxcXFxcYGBgYGBgYFxcXFxYWFRUUExIREA8ODQwLCgkIBwYGBQQDAwICAQEBAAD///7+/f38/Pv6+fj3',
    '9/b19PPy8fDv7u7t7ezs7Ovr6+vr6+vs7Ozs7Ovr6+vq6unp6Ofn5uXk5OPi4uHh4eHh4eHi4uPk5eXm6Onq',
    '6+zt7u/w8PHy8vLz8/Pz8/Pz8/Pz8/Pz8/P09PX19vf3+Pn6+/z+/wABAgMEBQYHCAkKCwsMDA0ODg8PEBAR',
    'ERISEhMTFBQVFRUWFhYWFxcXFxcXFxcXFxcYGBgYGBgYGBkZGRkaGhoaGhobGxsaGhoaGRkYGBcXFhUUFBMS',
    'ERAQDw4ODQwMCwsKCgoJCQgICAcHBgUFBAMCAQEA//79/Pv6+fj39/b29fX09PT08/Pz8/Pz8/Ly8vHx8PDv',
    '7u3s7Ovq6ejn5uXk5OPj4uLi4uLj4+Tk5ebn6Ojp6uvs7O3u7u7u7+/v7u7u7u3t7e3s7Ozs7Ozt7e3u7+/w',
    '8fLz9PX2+Pn6+/z9/v8AAA==',
  ].join(''),
  [
    '/v37+vj39vX08/Ly8vLy8vP09PX29/j4+fn5+fn5+Pf19PLw7uzp5+Xi4N7c29nY2NfY2Nna293f4eTm6evu',
    '8PL09vf4+fn5+fn49/b08vHv7evq6Ofm5eXk5OXl5ufp6uzu8PL09vj6/P4AAQMEBQYGBwcICAgICQkJCQkJ',
    'CQoKCgsLDAwNDg4ODw8QEBAQEBAQEBAQEBAQEBARERESEhMUFRYXGBgZGhscHR0eHh4eHh0dHBsbGhkXFhUU',
    'ExIRERAPDw4ODg4ODg4ODg4ODg4NDQwMCwoJCAcFBAMBAP/+/fz8+/v7+/v8/P3+/v8AAAEBAgIBAQD//vz7',
    '+ff08u/t6ujm4+Hg3t3d3Nzd3t/g4uTm6Ors7/Hz9ff4+fr7+/v6+fj39fPx7+3r6efl5OPi4eDg4eHi4+Tm',
    '6Ors7vDy9Pb4+fv8/f7/AAABAQEBAQEAAAAAAAAAAQEBAgIDBAQFBgcHCAkJCgoKCgsLCwsLCwsLCwsLCwwM',
    'DQ0ODxAREhMUFRYXFxgZGRoaGhoaGRkYGBcWFhUUExISEREQEBAPDw8PDw8PDw8PDw8PDg4NDAwLCgkIBwYF',
    'BQQDAwICAgICAwMEBQUGBwcICAkJCQgIBwYEAwH//fv49vPx7uzq6Ofl5OTj4+Tk5ufp6uzv8fP19/n7/P7/',
    '//////79/Pr//v38+/r5+Pf39vb19fT09PTz8/Pz8/Pz8vLy8fHw8O/u7ezs6+rp6Ofm5eTk4+Pi4uLi4uPj',
    '5OTl5ufo6Onq6+zs7e7u7u7v7+/u7u7u7e3t7ezs7Ozs7O3t7e7v7/Dx8vP09fb4+fr7/P3+/wAAAQICAwQE',
    'BQUGBgcHCAgJCQoKCwsMDA0NDg4PDxAQEREREhISEhMTExMUFBQUFRUVFhYWFxcYGBgZGRkZGhoaGhoaGRkZ',
    'GBgXFxYWFRUUFBMTEhIREREQEBAPDw8ODg4NDQwMCwsKCQkIBwYFBQQDAgEBAP///v79/f39/Pz8/Pz7+/v7',
    '+vr5+fj39vX08/Lx8O/u7ezr6unp6Ojn5+fn5+jo6Onq6uvs7O3t7u7v7+/v7+/v7+7u7e3s7Ovr6urq6enp',
    '6erq6uvr7O3u7/Dx8vP09fb29/j5+vr7+/z8/f39/v7+//8AAAABAQICAwQEBQUGBwcICAkJCgoLCwsMDAwN',
    'DQ0ODg4ODw8QEBARERISExMUFBUVFRUWFhYWFhYWFhYVFRUVFBQUExMTEhISEhEREREREBAQEA8PDw8ODg0N',
    'DAwLCgoJCQgHBwYGBQUEBAQEAwMDAwMDAwICAgIBAQAA//79/Pv6+fj39vX08/Lx8O/v7u7u7u7u7u7v7/Dw',
    '8fHy8vPz9PT09PTz8/Py8g==',
  ].join(''),
  [
    'GRgYFxYWFRQTEhIRERAQEA8PDw8PDw8PDw8PDw8ODg0MDAsKCQgHBgUFBAMDAgICAgIDAwQFBQYHBwgICQkJ',
    'CAgHBgQDAf/9+/j28/Hu7Oro5+Xk5OPj5OTm5+nq7O/x8/X3+fv8/v///////v38+vj29PHv7evp5+Xk4uLh',
    '4eHh4uPl5ujq7O7w8vP19/n6+/z9/f3+/v39/fz8+/v7+vr6+vr6+/v8/P3+/wABAgIDBAQFBQYGBgYGBgUF',
    'BQUFBQUFBQUGBgcICQoLDA0ODxAREhMTFBQVFRUVFRQUExMSEhEQEA8ODg4NDQ0NDAwMDAwMDAwMDAwMCwsL',
    'CgoJCAgHBwYGBgYGBgYGBgcHCAkJCgsLDAwNDQ0MDAsKCAcFAwH//fr49vTx8O7s6+rq6urr6+zu8PHz9vX6',
    'AP39AgQGBAMKAAgCBP39/fr5+fPy7+jt6ujh6uXl4ebo5Ovo7uvu9fL09/j3APr8/v4B//sA//z7/Pv69/j4',
    '9vv09/v49vn5+v39/vz+Av8EAAQDAQQFAQYAAgMD/gAAAv7+AfwBAf8BAwIFCAMLCQoMCQ8PDRIQDxAREBEO',
    'DhEODgwLCwkKCgoGCgcGBggIBQgFCAcFCAkGBgYGBwUGBgcGBQQFBwQGBwUHCQcICgkMCg4MCw8MDQ0MDAkL',
    'BwgEAgD//PsWFhUVFRUUFBQTExMSEhISEREREREQEBAQDw8PDw4ODQ0MDAsKCgkJCAcHBgYFBQQEBAQDAwMD',
    'AwMDAgICAgEBAAD//v38+/r5+Pf29fTz8vHw7+/u7u7u7u7u7u/v8PDx8fLy8/P09PT09PPz8/Ly8fDw7+7u',
    '7ezs6+vr6urq6+vr7Ozt7u7v8PHy8/P09fb29/f4+Pj5+fn5+fn6+vr6+vv7+/z8/f3+/v//AAEBAgIDAwQE',
    'BQUFBgYGBgcHBwcHCAgICQkJCgoLCwwMDQ0ODg8PEBAQEREREREREREREREQEBAQEA8PDw8PDw4ODg4ODg4O',
    'DQ0NDQ0MDAwLCwsKCgoJCQkICAgHBwcHBwcHBwcHBwYGBgYGBQUFBAMDAgEA//79/Pv6+fj49/b29fX09PT0',
    '9PX19fb38vj99/X6+/z49gHz//f78vT39fb48vTy6/Tx8Oj17+7p8PLr9O717vH58vT19vL99PX4+fz69fv8',
    '+Pj6+vn2+Pj3/vX5//v3+vr8//3/+/0C/QT9AwD/AwT/Bv4BBAX+AgMHAQEG/gYFAgUHBAgKAwwICAoFDAwI',
    'DwwKCwwLDgoLDgsNCgoLCQoLDAYNCQcJCwsGCwcKCgYLCwgHCAgKBggHCggHBQcJBQcIBQcIBQYIBQkFCQYF',
    'CgQGBgUGAwYCBQEBAAH//g==',
  ].join('')
]);

/** The scope's view of the six windows (a new one each call; the same numbers). */
export function fixtureView() {
  const scope = new Scope();
  FIXTURE.forEach((text, k) => {
    const raw = atob(text);
    const win = new Int8Array(raw.length);
    for (let i = 0; i < raw.length; i++) win[i] = (raw.charCodeAt(i) << 24) >> 24;
    scope.step(1 / 30, win, k / 30);
  });
  return {
    traces: scope.traces().map((t) => ({
      ...t, l: Float32Array.from(t.l), r: Float32Array.from(t.r),
    })),
    gain: scope.gain, live: true, shown: 1, level: 0.5,
  };
}
