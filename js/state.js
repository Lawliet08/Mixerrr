// Project model, clip math, selection, undo/redo and a tiny event bus.
// Pure module (no DOM) so it can be unit-tested in Node.

export const TRACK_COLORS = ['#ff6b6b', '#ffa94d', '#ffd43b', '#69db7c', '#38d9a9', '#4dabf7', '#9775fa', '#f783ac'];

export const uid = (p = '') => p + Math.random().toString(36).slice(2, 10);
export const mod = (a, n) => ((a % n) + n) % n;

// ---------- clip math (all positions in beats) ----------

// The tempo an audio clip's content is played at. With "sync to tempo" on, the clip
// remembers the tempo it was recorded/detected at and is varispeeded to the project tempo.
export function effBpm(clip, bpm) {
  return clip.stretch === false ? bpm : clip.srcBpm;
}

// Length of a clip's content (one loop cycle) in beats.
export function contentLen(clip, bpm) {
  if (clip.bufferId) return (clip.duration * effBpm(clip, bpm)) / 60;
  return clip.loopLen;
}

// MIDI notes that START inside [x0, x1) in clip-local beats. Content repeats every loopLen.
export function clipNotes(clip, x0, x1) {
  const L = clip.loopLen;
  if (!(L > 0) || !clip.notes) return [];
  const o = mod(clip.offset || 0, L);
  x0 = Math.max(0, x0);
  x1 = Math.min(clip.length, x1);
  if (x1 <= x0) return [];
  const out = [];
  const n0 = Math.floor((o + x0) / L), n1 = Math.floor((o + x1) / L);
  for (let n = n0; n <= n1; n++) {
    for (const note of clip.notes) {
      if (note.t >= L || note.t < 0) continue;
      const x = note.t + n * L - o;
      if (x >= x0 - 1e-9 && x < x1 - 1e-9) {
        const d = Math.min(note.d, L - note.t, clip.length - x);
        if (d > 0) out.push({ x, d, p: note.p, v: note.v ?? 0.8 });
      }
    }
  }
  return out.sort((a, b) => a.x - b.x);
}

// Contiguous pieces of audio content inside a clip: {x: clip-local start, c: content position, len}
export function clipSegments(clip, bpm) {
  const L = contentLen(clip, bpm);
  if (!(L > 0)) return [];
  const segs = [];
  let x = 0;
  let c = mod(clip.offset || 0, L);
  if (L - c < 1e-9) c = 0;
  while (x < clip.length - 1e-9 && segs.length < 4000) {
    const len = Math.min(L - c, clip.length - x);
    segs.push({ x, c, len });
    x += len;
    c = 0;
  }
  return segs;
}

export function cloneClip(clip) {
  return { ...clip, id: uid('c'), notes: clip.notes ? clip.notes.map((n) => ({ ...n })) : clip.notes };
}

// Split a clip at clip-local position x. Returns [left, right] or null.
export function splitClip(clip, x) {
  if (x <= 1e-6 || x >= clip.length - 1e-6) return null;
  const a = cloneClip(clip);
  a.length = x;
  const b = cloneClip(clip);
  b.start = clip.start + x;
  b.length = clip.length - x;
  b.offset = (clip.offset || 0) + x;
  return [a, b];
}

// ---------- factories ----------

export function makeTrack(kind, opts = {}) {
  const names = { synth: 'Instrument', drums: 'Drums', audio: 'Audio' };
  return {
    id: uid('t'),
    name: opts.name || names[kind],
    kind,
    instrument: kind === 'synth' ? opts.instrument || 'piano' : null,
    volume: opts.volume ?? 0.8,
    pan: 0,
    send: kind === 'audio' ? 0.1 : 0.15,
    mute: false,
    solo: false,
    color: opts.color || TRACK_COLORS[0],
    auto: opts.auto || null,
    clips: [],
  };
}

export function makeMidiClip(start, length, loopLen = length, notes = [], name = '') {
  return { id: uid('c'), start, length, offset: 0, loopLen, notes, name };
}

export function makeAudioClip(start, bufferId, duration, srcBpm, projectBpm, name = '') {
  const c = { id: uid('c'), start, length: 0, offset: 0, bufferId, duration, srcBpm, stretch: true, gain: 1, name };
  c.length = contentLen(c, projectBpm);
  return c;
}

export function colorFor(project) {
  return TRACK_COLORS[(project.tracks.length * 3) % TRACK_COLORS.length];
}

export function basicBeat() {
  const n = [];
  for (const t of [0, 2.5]) n.push({ t, d: 0.25, p: 0, v: 0.95 });
  for (const t of [1, 3]) n.push({ t, d: 0.25, p: 1, v: 0.9 });
  for (let i = 0; i < 8; i++) n.push({ t: i / 2, d: 0.25, p: 3, v: i % 2 ? 0.55 : 0.75 });
  return n;
}

export function newProject() {
  const p = { version: 1, name: 'My jam', bpm: 100, beatsPerBar: 4, bars: 32, loop: { on: true, start: 0, end: 16 }, master: 0.85, tracks: [] };
  const drums = makeTrack('drums', { name: 'Drums', color: TRACK_COLORS[5] });
  drums.clips.push(makeMidiClip(0, 16, 4, basicBeat(), 'Beat'));
  const melody = makeTrack('synth', { name: 'Melody', instrument: 'piano', color: TRACK_COLORS[6] });
  const voice = makeTrack('audio', { name: 'Vocals', color: TRACK_COLORS[0] });
  p.tracks.push(drums, melody, voice);
  return p;
}

export function totalBeats(p) {
  const bpb = p.beatsPerBar;
  let end = p.bars * bpb;
  for (const t of p.tracks) for (const c of t.clips) end = Math.max(end, c.start + c.length + 4 * bpb);
  end = Math.max(end, p.loop.end + 2 * bpb);
  return Math.ceil(end / bpb) * bpb;
}

export function songEnd(p) {
  let end = 0;
  for (const t of p.tracks) for (const c of t.clips) end = Math.max(end, c.start + c.length);
  return end;
}

// ---------- store, events, history ----------

export const store = {
  project: newProject(),
  buffers: new Map(), // bufferId -> AudioBuffer
  peaks: new Map(), // bufferId -> waveform overview
  ui: {
    selectedTrackId: null,
    selectedClipId: null,
    playhead: 0,
    ppb: 36, // pixels per beat in the arrangement
    snap: 0.25,
    tool: 'select',
    input: 'mic',
    metronome: true,
    countIn: true,
    rawMic: false,
    latencyMs: 0,
    recording: null,
  },
};
store.ui.selectedTrackId = store.project.tracks[1].id;

const listeners = {};
export function on(evt, fn) {
  (listeners[evt] ||= []).push(fn);
}
export function emit(evt, data) {
  for (const fn of listeners[evt] || []) fn(data);
}

const undoStack = [];
const redoStack = [];

export function checkpoint() {
  undoStack.push(JSON.stringify(store.project));
  if (undoStack.length > 150) undoStack.shift();
  redoStack.length = 0;
}
export function changed() {
  emit('project');
  emit('dirty');
}
export function markDirty() {
  emit('dirty');
}
export function change(fn) {
  checkpoint();
  fn(store.project);
  changed();
}
export function undo() {
  if (!undoStack.length) return false;
  redoStack.push(JSON.stringify(store.project));
  store.project = JSON.parse(undoStack.pop());
  changed();
  emit('select');
  return true;
}
export function redo() {
  if (!redoStack.length) return false;
  undoStack.push(JSON.stringify(store.project));
  store.project = JSON.parse(redoStack.pop());
  changed();
  emit('select');
  return true;
}
export function resetHistory() {
  undoStack.length = 0;
  redoStack.length = 0;
}

export function findTrack(id) {
  return store.project.tracks.find((t) => t.id === id) || null;
}
export function findClip(id) {
  for (const t of store.project.tracks) {
    const c = t.clips.find((c) => c.id === id);
    if (c) return { track: t, clip: c };
  }
  return null;
}
export function selection() {
  const ui = store.ui;
  const fc = ui.selectedClipId ? findClip(ui.selectedClipId) : null;
  const track = fc?.track || findTrack(ui.selectedTrackId) || null;
  return { track, clip: fc?.clip || null };
}
export function select(trackId, clipId = null) {
  store.ui.selectedTrackId = trackId;
  store.ui.selectedClipId = clipId;
  emit('select');
}

export function snapBeat(b, ev) {
  const s = store.ui.snap;
  return !s || ev?.shiftKey ? b : Math.round(b / s) * s;
}
