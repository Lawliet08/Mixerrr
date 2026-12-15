// Sampled instruments and drum kits (recorded notes, rendered by tools/build_samples.py).
// Each instrument is one packed MP3 + zone metadata in samples/index.json. Loaded on demand.

const BASE = new URL('../../samples/', import.meta.url);
const OUT_GAIN = 0.55; // headroom: samples are levelled to about -16 dBFS RMS per note

let index = null;
const inst = new Map(); // id -> meta
const kits = new Map(); // id -> meta
const loaded = new Map(); // file -> {buffer, delta}
const pending = new Map(); // file -> Promise

export async function loadIndex() {
  if (index) return index;
  try {
    const r = await fetch(new URL('index.json', BASE));
    index = r.ok ? await r.json() : { instruments: [], kits: [], pads: [] };
  } catch {
    index = { instruments: [], kits: [], pads: [] };
  }
  for (const i of index.instruments) {
    // zones grouped per velocity layer, sorted by pitch
    i.byLayer = i.layers.map((_, l) => i.zones.filter((z) => z.l === l).sort((a, b) => a.m - b.m));
    inst.set(i.id, i);
  }
  for (const k of index.kits) {
    k.byPad = [];
    for (const z of k.zones) ((k.byPad[z.p] ||= [])[z.l] = z);
    kits.set(k.id, k);
  }
  return index;
}

export const sampledInstruments = () => index?.instruments || [];
export const sampledKits = () => index?.kits || [];
export const isSampled = (id) => inst.has(id);
export const isKit = (id) => kits.has(id);

const fileOf = (id) => (inst.get(id) || kits.get(id))?.file;
export const isLoaded = (id) => {
  const f = fileOf(id);
  return !f || loaded.has(f);
};

// Decode an instrument or kit (once). Any AudioContext works; the AudioBuffer can be used
// in other contexts too (e.g. the offline one used for export).
export function ensure(ctx, id) {
  const f = fileOf(id);
  if (!f) return Promise.resolve(false);
  if (loaded.has(f)) return Promise.resolve(true);
  if (!pending.has(f)) {
    const p = fetch(new URL(f, BASE))
      .then((r) => {
        if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`);
        return r.arrayBuffer();
      })
      .then((ab) => ctx.decodeAudioData(ab))
      .then((buffer) => {
        loaded.set(f, { buffer, delta: findMarker(buffer) });
        pending.delete(f);
        return true;
      })
      .catch((e) => {
        console.warn('Could not load', f, e);
        pending.delete(f);
        return false;
      });
    pending.set(f, p);
  }
  return pending.get(f);
}

export const ensureAll = (ctx, ids) => Promise.all([...new Set(ids)].filter(Boolean).map((id) => ensure(ctx, id)));

// The packed file has a click at index.marker seconds. Decoders may add or remove a few ms of
// silence at the start (MP3 encoder delay); measuring the click tells us exactly how much.
function findMarker(buffer) {
  const d = buffer.getChannelData(0);
  const want = index.marker || 0.05;
  const n = Math.min(d.length, Math.round(buffer.sampleRate * (want + 0.06)));
  let best = 0, at = Math.round(want * buffer.sampleRate);
  for (let i = 0; i < n; i++) {
    const v = Math.abs(d[i]);
    if (v > best) {
      best = v;
      at = i;
    }
  }
  return at / buffer.sampleRate - want;
}

function pickZone(list, midi) {
  let lo = 0, hi = list.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].m < midi) lo = mid + 1;
    else hi = mid;
  }
  const a = list[lo], b = list[lo - 1];
  return b && Math.abs(b.m - midi) <= Math.abs(a.m - midi) ? b : a;
}

function pickLayer(layers, vel127) {
  let li = 0;
  for (let i = 1; i < layers.length; i++) if (Math.abs(layers[i] - vel127) < Math.abs(layers[li] - vel127)) li = i;
  return li;
}

// Returns a voice handle {end, release(t), kill()} or null if the instrument isn't loaded yet.
export function playSampled(ctx, dest, id, midi, t, vel = 0.8, dur = null) {
  const meta = inst.get(id);
  const L = meta && loaded.get(meta.file);
  if (!L) return null;
  const v127 = Math.max(1, Math.min(127, vel * 127));
  const li = pickLayer(meta.layers, v127);
  const z = pickZone(meta.byLayer[li], midi);
  if (!z) return null;
  const rate = Math.pow(2, (midi - z.m) / 12);
  const src = ctx.createBufferSource();
  src.buffer = L.buffer;
  src.playbackRate.value = rate;
  const amp = ctx.createGain();
  const g = OUT_GAIN * Math.min(1.5, Math.pow(v127 / meta.layers[li], 0.6));
  amp.gain.setValueAtTime(g, t);
  src.connect(amp).connect(dest);
  const off = z.o + L.delta;
  const natural = z.d / rate; // seconds of real time the sample lasts
  if (z.ls != null) {
    src.loop = true;
    src.loopStart = off + z.ls;
    src.loopEnd = off + z.le;
    src.start(t, off);
  } else {
    src.start(t, off, z.d);
  }
  const rel = meta.rel || 0.2;
  const handle = { end: z.ls != null ? Infinity : t + natural, release, kill };
  let released = false;
  function release(rt) {
    if (released) return;
    released = true;
    rt = Math.max(rt, t + 0.01);
    if (z.ls == null && rt >= t + natural) return;
    amp.gain.cancelScheduledValues(rt);
    amp.gain.setValueAtTime(g, rt);
    amp.gain.setTargetAtTime(0, rt, rel / 3);
    const stopAt = rt + rel * 2 + 0.05;
    try { src.stop(stopAt); } catch { /* already stopped */ }
    handle.end = Math.min(handle.end, stopAt);
  }
  function kill() {
    try { src.stop(); } catch { /* ignore */ }
    try { amp.disconnect(); } catch { /* ignore */ }
  }
  if (dur != null) release(t + Math.max(0.02, dur));
  return handle;
}

// Hi-hat choke: a closed (3) or new open (4) hat cuts a ringing open hat on the same output
const openHats = new WeakMap();
const CLOSED_HAT = 3, OPEN_HAT = 4;

export function playKitHit(ctx, dest, kitId, pad, t, vel = 0.9) {
  const k = kits.get(kitId);
  const L = k && loaded.get(k.file);
  const zs = L && k.byPad[pad];
  if (!zs) return null;
  const v127 = Math.max(1, Math.min(127, vel * 127));
  const li = pickLayer(k.layers, v127);
  const z = zs[li] || zs.find(Boolean);
  const src = ctx.createBufferSource();
  src.buffer = L.buffer;
  const amp = ctx.createGain();
  amp.gain.value = 0.8 * Math.min(1.4, Math.pow(v127 / k.layers[li], 0.5));
  src.connect(amp).connect(dest);
  src.start(t, z.o + L.delta, z.d);
  if (pad === CLOSED_HAT || pad === OPEN_HAT) {
    const prev = openHats.get(dest);
    if (prev && prev.t < t && prev.end > t) {
      prev.amp.gain.setTargetAtTime(0, t, 0.012);
      try { prev.src.stop(t + 0.08); } catch { /* ignore */ }
    }
    if (pad === OPEN_HAT) openHats.set(dest, { src, amp, t, end: t + z.d });
  }
  return {
    end: t + z.d,
    release() {},
    kill() {
      try { src.stop(); } catch { /* ignore */ }
      try { amp.disconnect(); } catch { /* ignore */ }
    },
  };
}
