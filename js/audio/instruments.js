// Instruments: sampled (recorded) instruments and kits from sampler.js, plus synthesized ones.
// Synth patches also stand in for a sampled instrument while its samples are loading.
import { playSampled, playKitHit, isSampled, isKit, ensure, sampledInstruments, sampledKits } from './sampler.js';

export const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

export const INSTRUMENTS = {
  piano: {
    name: 'Piano', range: [36, 96], gain: 0.42,
    osc: [{ type: 'triangle', g: 0.7 }, { type: 'sine', oct: 1, g: 0.22 }, { type: 'sawtooth', g: 0.06, detune: 4 }],
    filter: { freq: 900, key: 2, env: 2600, decay: 0.35, q: 0.4 },
    env: { a: 0.003, d: 1.4, s: 0, r: 0.3 },
  },
  epiano: {
    name: 'Electric Piano', range: [36, 96], gain: 0.4,
    osc: [{ type: 'sine', g: 0.9 }], fm: { ratio: 1, index: 1.6, decay: 0.5 },
    env: { a: 0.003, d: 2.4, s: 0.12, r: 0.35 },
  },
  organ: {
    name: 'Organ', range: [36, 96], gain: 0.2,
    osc: [{ type: 'sine', g: 0.6 }, { type: 'sine', oct: 1, g: 0.4 }, { type: 'sine', oct: 2, g: 0.2 }, { type: 'sine', oct: -1, g: 0.35 }],
    vib: { rate: 6, depth: 6 }, env: { a: 0.01, d: 0.1, s: 1, r: 0.08 },
  },
  bass: {
    name: 'Synth Bass', range: [28, 55], gain: 0.5,
    osc: [{ type: 'sawtooth', g: 0.55 }, { type: 'square', oct: -1, g: 0.35 }],
    filter: { freq: 180, key: 0.8, env: 1400, decay: 0.12, q: 5 },
    env: { a: 0.004, d: 0.35, s: 0.65, r: 0.07 },
  },
  subbass: {
    name: 'Sub Bass', range: [24, 48], gain: 0.6,
    osc: [{ type: 'sine', g: 1 }, { type: 'triangle', oct: 1, g: 0.15 }],
    env: { a: 0.005, d: 0.2, s: 0.85, r: 0.08 },
  },
  pluck: {
    name: 'Pluck', range: [48, 96], gain: 0.4,
    osc: [{ type: 'sawtooth', g: 0.5 }, { type: 'square', g: 0.25, detune: 7 }],
    filter: { freq: 300, key: 1, env: 5000, decay: 0.08, q: 2 },
    env: { a: 0.002, d: 0.45, s: 0, r: 0.15 },
  },
  lead: {
    name: 'Synth Lead', range: [55, 96], gain: 0.26,
    osc: [{ type: 'sawtooth', g: 0.5, detune: -6 }, { type: 'square', g: 0.4, detune: 6 }],
    filter: { freq: 1800, key: 1, env: 1500, decay: 0.2, q: 3 }, vib: { rate: 5.5, depth: 12 },
    env: { a: 0.01, d: 0.2, s: 0.75, r: 0.12 },
  },
  pad: {
    name: 'Warm Pad', range: [43, 84], gain: 0.2,
    osc: [{ type: 'sawtooth', g: 0.4, detune: -12 }, { type: 'sawtooth', g: 0.4, detune: 12 }, { type: 'triangle', oct: -1, g: 0.3 }],
    filter: { freq: 900, key: 0.5, env: 600, decay: 0.8, q: 0.8 },
    env: { a: 0.45, d: 0.8, s: 0.8, r: 1.1 },
  },
  strings: {
    name: 'Strings', range: [40, 88], gain: 0.2,
    osc: [{ type: 'sawtooth', g: 0.4, detune: -8 }, { type: 'sawtooth', g: 0.4, detune: 9 }, { type: 'sawtooth', g: 0.25, oct: 1, detune: 3 }],
    filter: { freq: 2200, key: 0.5, env: 0, decay: 0.5, q: 0.5 }, vib: { rate: 5, depth: 8 },
    env: { a: 0.22, d: 0.4, s: 0.85, r: 0.6 },
  },
  bell: {
    name: 'Bell', range: [60, 100], gain: 0.3,
    osc: [{ type: 'sine', g: 0.9 }], fm: { ratio: 3.5, index: 3, decay: 1.0 },
    env: { a: 0.002, d: 2.8, s: 0, r: 1.2 },
  },
  flute: {
    name: 'Flute', range: [60, 96], gain: 0.35,
    osc: [{ type: 'sine', g: 0.9 }, { type: 'triangle', oct: 1, g: 0.08 }], vib: { rate: 5, depth: 10 },
    env: { a: 0.06, d: 0.2, s: 0.85, r: 0.15 },
  },
  brass: {
    name: 'Brass', range: [40, 80], gain: 0.25,
    osc: [{ type: 'sawtooth', g: 0.6 }, { type: 'sawtooth', g: 0.4, detune: 5 }],
    filter: { freq: 500, key: 1.2, env: 2200, decay: 0.25, q: 1.5 },
    env: { a: 0.04, d: 0.3, s: 0.8, r: 0.15 },
  },
};

// Synth patches by id. INSTRUMENTS (below) is what the app lists; sampled ones replace these.
const SYNTH = { ...INSTRUMENTS };
for (const [id, name] of Object.entries({ bass: 'Analog Bass', subbass: 'Sub Bass', pluck: 'Analog Pluck', lead: 'Analog Lead', pad: 'Analog Pad' })) {
  INSTRUMENTS[id] = { ...INSTRUMENTS[id], name, cat: 'Synths' };
}
const FALLBACK = { Pianos: 'piano', Organs: 'organ', Mallets: 'bell', Guitars: 'pluck', Bass: 'bass', Strings: 'strings', Voices: 'pad', Brass: 'brass', Woodwinds: 'flute', Synths: 'lead', World: 'pluck' };

export const INSTRUMENT_LIST = Object.entries(INSTRUMENTS).map(([id, v]) => ({ id, name: v.name, cat: v.cat || 'Synths' }));
export const CATEGORIES = ['Pianos', 'Organs', 'Mallets', 'Guitars', 'Bass', 'Strings', 'Voices', 'Brass', 'Woodwinds', 'Synths', 'World'];

export const DRUM_NAMES = ['Kick', 'Snare', 'Clap', 'Closed Hat', 'Open Hat', 'Low Tom', 'High Tom', 'Rim', 'Crash', 'Ride'];
export const KIT_LIST = [{ id: 'synth', name: 'Classic Synth Kit' }];
export const DEFAULT_KIT = 'standard';

// Call once samples/index.json is loaded: adds the sampled instruments and kits.
export function registerSampled() {
  for (const i of sampledInstruments()) {
    INSTRUMENTS[i.id] = { name: i.name, range: i.range, cat: i.cat, sampled: true, synth: SYNTH[i.id] ? i.id : FALLBACK[i.cat] || 'piano' };
  }
  INSTRUMENT_LIST.length = 0;
  const order = (v) => CATEGORIES.indexOf(v.cat || 'Synths');
  const all = Object.entries(INSTRUMENTS).map(([id, v]) => ({ id, name: v.name, cat: v.cat || 'Synths', sampled: !!v.sampled }));
  // stable: categories in order, sampled before analog synths within a category
  all.sort((a, b) => order(a) - order(b) || (b.sampled - a.sampled));
  INSTRUMENT_LIST.push(...all);
  KIT_LIST.length = 0;
  KIT_LIST.push(...sampledKits().map((k) => ({ id: k.id, name: k.name })), { id: 'synth', name: 'Classic Synth Kit' });
}

export const kitOf = (track) => (track.kit && (track.kit === 'synth' || isKit(track.kit)) ? track.kit : isKit(DEFAULT_KIT) ? DEFAULT_KIT : 'synth');

// Play one note. If dur (seconds) is given the note is fully scheduled; otherwise call
// handle.release(time) later (live keyboard). Returns {release, kill, end}.
export function playNote(ctx, dest, instId, midi, t, vel = 0.8, dur = null) {
  const info = INSTRUMENTS[instId];
  if (info?.sampled || isSampled(instId)) {
    const h = playSampled(ctx, dest, instId, midi, t, vel, dur);
    if (h) return h;
    ensure(ctx, instId); // play the synth stand-in this time; samples arrive shortly
  }
  return playSynth(ctx, dest, SYNTH[info?.synth || instId] || SYNTH.piano, midi, t, vel, dur);
}

function playSynth(ctx, dest, p, midi, t, vel, dur) {
  const f = mtof(midi);
  const { a, d, s, r } = p.env;
  const peak = (p.gain ?? 0.35) * (0.3 + 0.7 * vel);
  const tc = Math.max(0.01, d / 4);
  const envAt = (time) => {
    const x = time - t;
    if (x <= 0) return 0;
    if (x < a) return (peak * x) / a;
    return peak * s + (peak - peak * s) * Math.exp(-(x - a) / tc);
  };

  const amp = ctx.createGain();
  const g = amp.gain;
  g.setValueAtTime(0, t);
  const sources = [];
  let head = amp;

  if (p.filter) {
    const fl = ctx.createBiquadFilter();
    fl.type = p.filter.type || 'lowpass';
    fl.Q.value = p.filter.q ?? 0.7;
    const base = Math.min(18000, p.filter.freq + (p.filter.key || 0) * f);
    fl.frequency.setValueAtTime(Math.min(18000, base + (p.filter.env || 0) * vel), t);
    fl.frequency.setTargetAtTime(base, t + 0.001, p.filter.decay || 0.2);
    fl.connect(amp);
    head = fl;
  }

  let vibGain = null;
  if (p.vib) {
    const lfo = ctx.createOscillator();
    lfo.frequency.value = p.vib.rate;
    vibGain = ctx.createGain();
    vibGain.gain.value = p.vib.depth;
    lfo.connect(vibGain);
    lfo.start(t);
    sources.push(lfo);
  }

  let fmGain = null;
  if (p.fm) {
    const m = ctx.createOscillator();
    m.frequency.value = f * p.fm.ratio;
    fmGain = ctx.createGain();
    fmGain.gain.setValueAtTime(f * p.fm.index, t);
    fmGain.gain.setTargetAtTime(f * p.fm.index * 0.12, t, p.fm.decay / 3);
    m.connect(fmGain);
    m.start(t);
    sources.push(m);
  }

  for (const o of p.osc) {
    const osc = ctx.createOscillator();
    osc.type = o.type;
    osc.frequency.value = f * Math.pow(2, o.oct || 0);
    osc.detune.value = o.detune || 0;
    const og = ctx.createGain();
    og.gain.value = o.g;
    osc.connect(og).connect(head);
    if (vibGain) vibGain.connect(osc.detune);
    if (fmGain) fmGain.connect(osc.frequency);
    osc.start(t);
    sources.push(osc);
  }
  amp.connect(dest);

  const handle = { end: null, release, kill };
  let released = false;

  function scheduleRelease(rt) {
    if (rt < t + a) g.linearRampToValueAtTime(envAt(rt), rt);
    else g.setValueAtTime(envAt(rt), rt);
    g.setTargetAtTime(0, rt, Math.max(0.005, r / 4));
    const stopAt = rt + r * 2 + 0.05;
    for (const o of sources) {
      try { o.stop(stopAt); } catch { /* already stopped */ }
    }
    handle.end = stopAt;
  }
  function release(rt) {
    if (released) return;
    released = true;
    rt = Math.max(rt, t + 0.005);
    g.cancelScheduledValues(rt);
    scheduleRelease(rt);
  }
  function kill() {
    try { amp.disconnect(); } catch { /* ignore */ }
    for (const o of sources) {
      try { o.stop(); } catch { /* ignore */ }
    }
  }

  if (dur != null) {
    const rt = t + Math.max(0.01, dur);
    if (rt >= t + a) {
      g.linearRampToValueAtTime(peak, t + a);
      if (s < 1) g.setTargetAtTime(peak * s, t + a, tc);
    }
    released = true;
    scheduleRelease(rt);
  } else {
    g.linearRampToValueAtTime(peak, t + a);
    if (s < 1) g.setTargetAtTime(peak * s, t + a, tc);
  }
  return handle;
}

const noiseCache = new WeakMap();
function noiseBuffer(ctx) {
  let b = noiseCache.get(ctx);
  if (!b) {
    b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = b.getChannelData(0);
    let r = 0x1234567;
    for (let i = 0; i < d.length; i++) d[i] = ((r = (Math.imul(r, 1664525) + 1013904223) | 0) >>> 0) / 2147483648 - 1;
    noiseCache.set(ctx, b);
  }
  return b;
}
function noise(ctx, t, dur) {
  const s = ctx.createBufferSource();
  s.buffer = noiseBuffer(ctx);
  s.loop = true;
  s.start(t, ((t * 7.919) % 1) * 0.5); // varies hit to hit, but the same on every render
  s.stop(t + dur);
  return s;
}
function decayEnv(ctx, t, peak, decay, attack = 0.001) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  return g;
}
function filter(ctx, type, freq, q = 0.7) {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  return f;
}
function tone(ctx, out, srcs, t, type, f0, f1, sweep, peak, decay) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + sweep);
  o.connect(decayEnv(ctx, t, peak, decay)).connect(out);
  o.start(t);
  o.stop(t + decay + 0.05);
  srcs.push(o);
}
function hiss(ctx, out, srcs, t, type, freq, q, peak, decay) {
  const n = noise(ctx, t, decay + 0.05);
  n.connect(filter(ctx, type, freq, q)).connect(decayEnv(ctx, t, peak, decay)).connect(out);
  srcs.push(n);
}

export function playDrum(ctx, dest, idx, t, vel = 0.9, kit = DEFAULT_KIT) {
  if (kit !== 'synth') {
    const h = playKitHit(ctx, dest, kit, idx, t, vel);
    if (h) return h;
    ensure(ctx, kit);
  }
  return synthDrum(ctx, dest, idx, t, vel);
}

function synthDrum(ctx, dest, idx, t, vel) {
  const out = ctx.createGain();
  out.gain.value = 0.3 + 0.7 * vel;
  out.connect(dest);
  const srcs = [];
  let len = 0.5;
  switch (idx) {
    case 0: // kick
      tone(ctx, out, srcs, t, 'sine', 160, 45, 0.12, 1.0, 0.5);
      hiss(ctx, out, srcs, t, 'lowpass', 3000, 0.7, 0.2, 0.02);
      len = 0.55;
      break;
    case 1: // snare
      tone(ctx, out, srcs, t, 'triangle', 190, 150, 0.08, 0.45, 0.12);
      hiss(ctx, out, srcs, t, 'highpass', 1500, 0.7, 0.65, 0.22);
      len = 0.3;
      break;
    case 2: { // clap
      const n = noise(ctx, t, 0.35);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      for (let k = 0; k < 3; k++) {
        const tt = t + k * 0.011;
        g.gain.setValueAtTime(0.8, tt);
        g.gain.exponentialRampToValueAtTime(0.06, tt + 0.009);
      }
      g.gain.setValueAtTime(0.75, t + 0.033);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
      n.connect(filter(ctx, 'bandpass', 1300, 1.1)).connect(g).connect(out);
      srcs.push(n);
      len = 0.35;
      break;
    }
    case 3: // closed hat
      hiss(ctx, out, srcs, t, 'highpass', 7500, 0.7, 0.42, 0.05);
      len = 0.1;
      break;
    case 4: // open hat
      hiss(ctx, out, srcs, t, 'highpass', 7000, 0.7, 0.38, 0.38);
      len = 0.45;
      break;
    case 5: // low tom
      tone(ctx, out, srcs, t, 'sine', 140, 85, 0.25, 0.8, 0.4);
      len = 0.45;
      break;
    case 6: // high tom
      tone(ctx, out, srcs, t, 'sine', 230, 150, 0.2, 0.7, 0.3);
      len = 0.35;
      break;
    case 8: // crash
      hiss(ctx, out, srcs, t, 'highpass', 4500, 0.5, 0.45, 1.6);
      hiss(ctx, out, srcs, t, 'bandpass', 9000, 0.8, 0.2, 0.9);
      len = 1.7;
      break;
    case 9: // ride
      hiss(ctx, out, srcs, t, 'bandpass', 8000, 1.2, 0.25, 0.9);
      tone(ctx, out, srcs, t, 'triangle', 3150, 3150, 0, 0.06, 0.7);
      len = 1.0;
      break;
    default: // rim
      tone(ctx, out, srcs, t, 'triangle', 1700, 1700, 0, 0.45, 0.03);
      hiss(ctx, out, srcs, t, 'highpass', 3000, 0.7, 0.25, 0.02);
      len = 0.08;
  }
  return {
    end: t + len,
    release() {},
    kill() {
      try { out.disconnect(); } catch { /* ignore */ }
      for (const s of srcs) {
        try { s.stop(); } catch { /* ignore */ }
      }
    },
  };
}

export function playClick(ctx, dest, t, accent) {
  const o = ctx.createOscillator();
  o.frequency.value = accent ? 1760 : 1175;
  const g = decayEnv(ctx, t, accent ? 0.5 : 0.3, 0.05);
  o.connect(g).connect(dest);
  o.start(t);
  o.stop(t + 0.06);
  return {
    end: t + 0.06,
    release() {},
    kill() {
      try { o.stop(); g.disconnect(); } catch { /* ignore */ }
    },
  };
}
