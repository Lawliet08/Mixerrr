// User-facing actions: transport, recording, live playing, clip operations, import/export.
import { app, resumeAudio, outLatency } from './app.js';
import {
  store, emit, checkpoint, changed, change, selection, select, findTrack, findClip, uid,
  makeTrack, makeMidiClip, makeAudioClip, colorFor, splitClip, cloneClip, contentLen, effBpm, clipNotes, songEnd,
} from './state.js';
import { playNote, playDrum, INSTRUMENTS, kitOf } from './audio/instruments.js';
import { ensureAll, isLoaded, sampledInstruments, sampledKits } from './audio/sampler.js';
import { soundsOf } from './audio/engine.js';
import { renderMix } from './audio/engine.js';
import { FORMATS, encodeAudio, makeCover } from './export/index.js';
import { encodeFlac } from './export/flac.js';
import { writeMidi, readMidi, padForDrumNote } from './export/midi.js';
import { zip, unzip } from './export/zip.js';
import { humToNotes, detectKey, keyName } from './analysis/pitch.js';
import { detectBpm, beatboxToDrums } from './analysis/rhythm.js';
import { accompany, presetNotes } from './compose.js';
import { saveBuffer, bufferIdsOf, listProjects } from './storage.js';
import { toast, busy } from './ui/dom.js';
import { autoClean } from './tools.js';

const grid = () => store.ui.snap && store.ui.snap <= 1 ? store.ui.snap : 0.25;

// ---------------- transport ----------------

export const isPlaying = () => !!app.engine?.playing;
export const currentBeat = () => (isPlaying() ? app.engine.currentBeat() : store.ui.playhead);

// Load the samples a project needs. Shows a progress overlay only if it takes a moment.
// The play button spins while it waits; the full-screen overlay appears only for slow loads.
export async function loadSounds() {
  const ids = soundsOf(store.project);
  if (ids.every(isLoaded)) return;
  let b = null;
  store.ui.loadingSounds = true;
  emit('transport');
  const timer = setTimeout(() => (b = busy('Loading instruments…')), 1500);
  try {
    await ensureAll(app.ctx, ids);
  } finally {
    clearTimeout(timer);
    b?.done();
    store.ui.loadingSounds = false;
    emit('transport');
  }
}

export async function play(from = store.ui.playhead) {
  await resumeAudio();
  await loadSounds();
  app.mixer.sync(store.project);
  store.ui.playStart = from;
  app.engine.play(from);
  emit('transport');
}

export function pause() {
  if (store.ui.recording) return stopRecording();
  if (!isPlaying()) return;
  store.ui.playhead = Math.max(0, app.engine.currentBeat());
  app.engine.stop();
  emit('transport');
}

export function stop() {
  if (store.ui.recording) return stopRecording();
  const was = isPlaying();
  app.engine.stop();
  store.ui.playhead = was ? store.ui.playStart ?? 0 : 0;
  emit('transport');
}

export const togglePlay = () => (isPlaying() || store.ui.recording ? pause() : play());

export function seek(beat) {
  store.ui.playhead = Math.max(0, beat);
  if (isPlaying() && !store.ui.recording) {
    store.ui.playStart = store.ui.playhead;
    app.engine.play(store.ui.playhead);
  }
  emit('transport');
}

export function setBpm(v) {
  v = Math.max(40, Math.min(240, Math.round(v * 10) / 10));
  if (!v || v === store.project.bpm) return;
  const b = currentBeat();
  change((p) => (p.bpm = v));
  if (isPlaying() && !store.ui.recording) app.engine.play(b);
}

// ---------------- live playing ----------------

const held = new Map();

export function noteOn(key, vel = 0.85) {
  const { track } = selection();
  if (!track || track.kind === 'audio') {
    toast('Select an instrument or drum track to play it', 'info', 2000);
    return;
  }
  resumeAudio();
  const ctx = app.ctx;
  const dest = app.mixer.input(track.id);
  if (!dest) return;
  if (held.has(key)) noteOff(key);
  const now = ctx.currentTime;
  const h = track.kind === 'drums' ? playDrum(ctx, dest, key, now, vel, kitOf(track)) : playNote(ctx, dest, track.instrument, key, now, vel);
  let rn = null;
  const rec = store.ui.recording;
  if (rec && rec.input === 'keys' && rec.trackId === track.id && isPlaying()) {
    rn = { t: app.engine.beatAt(now - outLatency()), d: 0.25, p: key, v: vel };
    rec.notes.push(rn);
  }
  held.set(key, { h, rn, kind: track.kind });
  emit('keys', { key, on: true });
}

export function noteOff(key) {
  const x = held.get(key);
  if (!x) return;
  held.delete(key);
  if (x.kind !== 'drums') x.h.release(app.ctx.currentTime);
  if (x.rn && isPlaying()) x.rn.d = Math.max(0.05, app.engine.beatAt(app.ctx.currentTime - outLatency()) - x.rn.t);
  emit('keys', { key, on: false });
}

export function preview(track, p, dur = 0.35) {
  if (!track || !app.ctx) return;
  resumeAudio();
  const dest = app.mixer.input(track.id);
  if (!dest) return;
  const t = app.ctx.currentTime;
  if (track.kind === 'drums') playDrum(app.ctx, dest, p, t, 0.85, kitOf(track));
  else if (track.kind === 'synth') playNote(app.ctx, dest, track.instrument, p, t, 0.8, dur);
}

// ---------------- recording ----------------

export async function startRecording(opts = {}) {
  if (store.ui.recording) return;
  await resumeAudio();
  const { track } = selection();
  if (!track) {
    toast('Select a track to record into first');
    return;
  }
  const input = track.kind === 'audio' ? 'mic' : opts.input || 'mic';
  if (input === 'mic') {
    try {
      await app.recorder.open(store.ui.rawMic);
    } catch (err) {
      console.error(err);
      toast('Microphone access is blocked. Allow the mic in your browser to record (the page must be on https or localhost).', 'error', 6000);
      return false;
    }
  }
  const p = store.project;
  const bpb = p.beatsPerBar;
  if (isPlaying()) app.engine.stop();
  const startBeat = Math.floor(store.ui.playhead / bpb + 1e-6) * bpb;
  const countIn = store.ui.countIn ? bpb : 0;
  store.ui.recording = { trackId: track.id, kind: track.kind, input, startBeat, notes: [], quiet: !!opts.quiet };
  app.mixer.sync(p);
  store.ui.playStart = startBeat;
  app.engine.play(startBeat, { countIn, noLoop: true });
  if (input === 'mic') app.recorder.start();
  emit('transport');
  const what = input === 'keys' ? 'Play your keys' : track.kind === 'synth' ? 'Hum or sing your melody' : track.kind === 'drums' ? 'Beatbox: "boom" = kick, "psh/k" = snare, "ts" = hi-hat' : 'Recording';
  if (!opts.quiet) toast(`${countIn ? 'Count-in… then ' : ''}${what}. Press Space to stop.`, 'info', 4500);
  return { startBeat, countIn };
}

// Returns { ok, clip, notes } or { ok: false, error } so guided flows can react; toasts unless the take is quiet.
export async function stopRecording() {
  const rec = store.ui.recording;
  if (!rec) return { ok: false, error: 'not recording' };
  const say = (msg, kind, ms) => (rec.quiet ? null : toast(msg, kind, ms));
  const fail = (msg, kind, ms) => (say(msg, kind, ms), { ok: false, error: msg });
  const eng = app.engine;
  let endBeat = eng.currentBeat();
  // Stopping just after a bar line? Trim to the bar so the take loops cleanly.
  {
    const bpb = store.project.beatsPerBar;
    const rel = endBeat - rec.startBeat;
    const bar = Math.round(rel / bpb) * bpb;
    if (bar > 0 && rel > bar && rel - bar < 0.75) endBeat = rec.startBeat + bar;
  }
  const tStart = eng.timeOfBeat(rec.startBeat);
  eng.stop();
  store.ui.recording = null;
  store.ui.playhead = rec.startBeat;
  emit('transport');

  const p = store.project;
  const bpb = p.beatsPerBar;
  const spb = 60 / p.bpm;
  const track = findTrack(rec.trackId);
  const data = rec.input === 'mic' ? await app.recorder.stop() : null;
  if (!track) return { ok: false, error: 'track gone' };
  if (endBeat <= rec.startBeat + 0.25) {
    return fail('Recording cancelled (stopped during the count-in)');
  }
  const length = Math.max(bpb, Math.ceil((endBeat - rec.startBeat) / bpb - 0.05) * bpb);

  if (rec.input === 'keys') {
    const g = grid();
    const notes = rec.notes
      .filter((n) => n.t >= rec.startBeat - g / 2 && n.t < endBeat)
      .map((n) => {
        const t = Math.max(0, Math.round((n.t - rec.startBeat) / g) * g);
        return { t, d: Math.max(g, Math.round(n.d / g) * g), p: n.p, v: n.v };
      })
      .filter((n) => n.t < length);
    if (!notes.length) {
      return fail('No notes were played');
    }
    addClip(track, makeMidiClip(rec.startBeat, length, length, notes, track.kind === 'drums' ? 'Drum take' : 'Keys take'));
    say(`Recorded ${notes.length} notes`, 'success');
    return { ok: true, notes };
  }

  // microphone: cut the take so sample 0 = the downbeat we started on
  const sr = data.sampleRate;
  const lat = outLatency() + (store.ui.latencyMs || 0) / 1000;
  const want = Math.round((endBeat - rec.startBeat) * spb * sr);
  const offset = Math.round((tStart + lat - data.startTime) * sr);
  const samples = new Float32Array(Math.max(0, want));
  for (let i = 0; i < samples.length; i++) {
    const j = i + offset;
    if (j >= 0 && j < data.data.length) samples[i] = data.data[j];
  }
  if (samples.length < sr * 0.3) {
    return fail('Recording too short');
  }
  let peak = 0;
  for (const v of samples) peak = Math.max(peak, Math.abs(v));
  if (peak < 0.003) {
    return fail("Didn't hear anything from the mic. Check that the right microphone is selected and not muted.", 'error', 6000);
  }
  const buf = app.ctx.createBuffer(1, samples.length, sr);
  buf.copyToChannel(samples, 0);
  const bufferId = uid('b');
  store.buffers.set(bufferId, buf);
  saveBuffer(bufferId, buf);

  if (track.kind === 'audio') {
    const c = makeAudioClip(rec.startBeat, bufferId, buf.duration, p.bpm, p.bpm, 'Take');
    c.gain = Math.min(4, Math.max(1, 0.7 / peak));
    addClip(track, c);
    say('Recorded! Drag the right edge of the clip to loop it.', 'success');
    if (store.ui.autoClean) autoClean(c.id);
    return { ok: true, clip: c };
  } else if (track.kind === 'synth') {
    const res = humToNotes(samples, sr, { secPerBeat: spb, grid: grid(), snapKey: true, range: INSTRUMENTS[track.instrument]?.range });
    const notes = res.notes.filter((n) => n.t < length);
    if (!notes.length) {
      return fail("Couldn't pick out a melody. Try humming louder, closer to the mic, with clear separate notes.", 'error', 6000);
    }
    const c = makeMidiClip(rec.startBeat, length, length, notes, 'Hummed melody');
    c.source = { bufferId, bpm: p.bpm };
    addClip(track, c);
    say(`Turned your humming into ${notes.length} notes${res.key ? ' in ' + res.key.name : ''}`, 'success', 5000);
    return { ok: true, clip: c, notes, key: res.key };
  } else if (track.kind === 'drums') {
    const notes = beatboxToDrums(samples, sr, { secPerBeat: spb, grid: grid() }).filter((n) => n.t < length);
    if (!notes.length) {
      return fail("Couldn't hear any beats. Try short, punchy sounds: boom, tss, psh.", 'error', 6000);
    }
    addClip(track, makeMidiClip(rec.startBeat, length, length, notes, 'Beatbox'));
    say(`Turned your beatbox into ${notes.length} drum hits`, 'success', 5000);
    return { ok: true, notes };
  }
}

// Throw a take away without keeping anything (used when the guided flow is cancelled).
export async function cancelRecording() {
  if (!store.ui.recording) return;
  app.engine.stop();
  const rec = store.ui.recording;
  store.ui.recording = null;
  store.ui.playhead = rec.startBeat;
  emit('transport');
  if (rec.input === 'mic') await app.recorder.stop();
}

export const toggleRecord = (opts) => (store.ui.recording ? stopRecording() : startRecording(opts));

function addClip(track, clip) {
  checkpoint();
  track.clips.push(clip);
  store.ui.selectedTrackId = track.id;
  store.ui.selectedClipId = clip.id;
  changed();
  emit('select');
}

// Quick actions: pick (or create) a fitting track, then record.
export function quickRecord(kind) {
  const p = store.project;
  let { track } = selection();
  if (!track || track.kind !== kind) {
    track = p.tracks.find((t) => t.kind === kind && !t.auto && t.clips.length === 0) || null;
    if (!track) {
      checkpoint();
      track = makeTrack(kind, {
        name: kind === 'synth' ? 'Hummed melody' : kind === 'drums' ? 'Beatbox drums' : 'Voice',
        color: colorFor(p),
      });
      p.tracks.push(track);
      changed();
    }
  }
  select(track.id, null);
  // start after the last clip on this track so we don't record over it
  const end = track.clips.reduce((m, c) => Math.max(m, c.start + c.length), 0);
  if (end > store.ui.playhead) store.ui.playhead = end;
  return startRecording();
}

// ---------------- clip operations ----------------

export function addTrack(kind) {
  change((p) => {
    const names = { synth: 'Instrument', drums: 'Drums', audio: 'Audio' };
    const t = makeTrack(kind, { name: `${names[kind]} ${p.tracks.filter((x) => x.kind === kind).length + 1}`, color: colorFor(p) });
    if (kind === 'drums') t.clips.push(makeMidiClip(Math.floor(store.ui.playhead / p.beatsPerBar) * p.beatsPerBar, 4, 4, presetNotes('Pop', 4), 'Beat'));
    p.tracks.push(t);
    store.ui.selectedTrackId = t.id;
    store.ui.selectedClipId = t.clips[0]?.id || null;
  });
  emit('select');
}

export function splitSelectedAt(beat = currentBeat()) {
  const { track, clip } = selection();
  if (!track) return;
  const target = clip && beat > clip.start && beat < clip.start + clip.length ? clip : track.clips.find((c) => beat > c.start && beat < c.start + c.length);
  if (!target || !splitAt(track, target, beat)) toast('Put the playhead over a clip to split it');
}

export function splitAt(track, clip, beat) {
  const parts = splitClip(clip, beat - clip.start);
  if (!parts) return false;
  checkpoint();
  const i = track.clips.indexOf(clip);
  track.clips.splice(i, 1, ...parts);
  store.ui.selectedClipId = parts[1].id;
  store.ui.selectedTrackId = track.id;
  changed();
  emit('select');
  return true;
}

export function duplicateSelected() {
  const { track, clip } = selection();
  if (!clip) return;
  const c = cloneClip(clip);
  c.start = clip.start + clip.length;
  addClip(track, c);
}

export function repeatSelected() {
  const { clip } = selection();
  if (clip) change(() => (clip.length *= 2));
}

export function deleteSelected() {
  const { track, clip } = selection();
  if (!clip) return;
  change(() => track.clips.splice(track.clips.indexOf(clip), 1));
  select(track.id, null);
}

export function loopSelected() {
  const { clip } = selection();
  if (clip) change((p) => (p.loop = { on: true, start: clip.start, end: clip.start + clip.length }));
}

// ---------------- analysis on existing clips ----------------

export function convertAudioClip(clipId, mode, instrument = 'piano') {
  const found = findClip(clipId);
  if (!found) return;
  const { track, clip } = found;
  const buf = store.buffers.get(clip.bufferId);
  if (!buf) return;
  const p = store.project;
  const spc = 60 / effBpm(clip, p.bpm);
  const L = contentLen(clip, p.bpm);
  const x = buf.getChannelData(0);
  let notes, msg;
  if (mode === 'drums') {
    notes = beatboxToDrums(x, buf.sampleRate, { secPerBeat: spc, grid: grid() });
    msg = `Found ${notes.length} drum hits`;
  } else {
    const res = humToNotes(x, buf.sampleRate, { secPerBeat: spc, grid: grid(), range: INSTRUMENTS[instrument]?.range });
    notes = res.notes;
    msg = `Found ${notes.length} notes${res.key ? ' in ' + res.key.name : ''}`;
  }
  notes = notes.filter((n) => n.t < L);
  if (!notes.length) {
    toast(mode === 'drums' ? "Couldn't find any beats in this clip" : "Couldn't find a melody in this clip", 'error');
    return;
  }
  checkpoint();
  const kind = mode === 'drums' ? 'drums' : 'synth';
  const t = makeTrack(kind, { name: `${track.name} → ${mode === 'drums' ? 'Drums' : INSTRUMENTS[instrument].name}`, instrument, color: colorFor(p) });
  const c = makeMidiClip(clip.start, clip.length, L, notes, clip.name || 'Converted');
  c.offset = clip.offset || 0;
  t.clips.push(c);
  p.tracks.splice(p.tracks.indexOf(track) + 1, 0, t);
  store.ui.selectedTrackId = t.id;
  store.ui.selectedClipId = c.id;
  changed();
  emit('select');
  toast(`${msg}. Mute the original (M) to hear only the new part.`, 'success', 5000);
}

export function redetectHum(clipId) {
  const found = findClip(clipId);
  const src = found?.clip.source;
  const buf = src && store.buffers.get(src.bufferId);
  if (!buf) return toast('The original recording is no longer available', 'error');
  const res = humToNotes(buf.getChannelData(0), buf.sampleRate, { secPerBeat: 60 / src.bpm, grid: grid(), range: INSTRUMENTS[found.track.instrument]?.range });
  change(() => (found.clip.notes = res.notes.filter((n) => n.t < found.clip.loopLen)));
  toast(`Re-detected ${res.notes.length} notes (grid ${grid()} beat)`, 'success');
}

export function detectClipBpm(clipId) {
  const found = findClip(clipId);
  const buf = found && store.buffers.get(found.clip.bufferId);
  if (!buf) return;
  const bpm = detectBpm(buf.getChannelData(0), buf.sampleRate);
  if (!bpm) return toast("Couldn't find a steady beat in this clip", 'error');
  const p = store.project;
  let b = bpm;
  while (b < p.bpm / 1.41) b *= 2;
  while (b > p.bpm * 1.41) b /= 2;
  setClipTempo(found.clip, Math.round(b * 10) / 10, true);
  toast(`Detected ~${Math.round(b)} BPM. The clip now follows the project tempo (${p.bpm} BPM).`, 'success');
}

export function setClipTempo(clip, srcBpm, stretch) {
  const p = store.project;
  const oldL = contentLen(clip, p.bpm);
  change(() => {
    clip.srcBpm = srcBpm;
    clip.stretch = stretch;
    const newL = contentLen(clip, p.bpm);
    if (Math.abs(clip.length - oldL) < 1e-6) clip.length = newL;
  });
}

// ---------------- matching instruments ----------------

export function gatherMelody() {
  const p = store.project;
  const { track, clip } = selection();
  const sources = [];
  if (clip && track.kind === 'synth') sources.push(clip);
  else for (const t of p.tracks) if (t.kind === 'synth' && !t.auto) sources.push(...t.clips);
  const notes = sources.flatMap((c) => clipNotes(c, 0, c.length).map((n) => ({ t: c.start + n.x, d: n.d, p: n.p })));
  const bpb = p.beatsPerBar;
  let start, end;
  if (notes.length) {
    start = Math.floor(Math.min(...notes.map((n) => n.t)) / bpb) * bpb;
    end = Math.ceil(Math.max(...notes.map((n) => n.t + n.d)) / bpb - 0.01) * bpb;
  } else {
    start = p.loop.on ? p.loop.start : 0;
    end = p.loop.on ? p.loop.end : 4 * bpb;
  }
  start = Math.floor(start / bpb) * bpb;
  end = Math.max(start + bpb, Math.ceil(end / bpb) * bpb);
  return { notes, start, end, key: notes.length >= 3 ? detectKey(notes) : null };
}

export function autoAccompany({ key, style, bass, drums, drumStyle, bassInst = 'fingerbass', range = null, quiet = false }) {
  const p = store.project;
  const mel = gatherMelody();
  if (range) Object.assign(mel, range);
  const bpb = p.beatsPerBar;
  const bars = Math.round((mel.end - mel.start) / bpb);
  // dialog style -> [chord pattern, instrument]
  const [pattern, inst] = {
    pad: ['pad', 'warmpad'], strings: ['pad', 'slowstrings'], pulse: ['pulse', 'piano'],
    epiano: ['pulse', 'epiano'], guitar: ['arp', 'nylonguitar'], arp: ['arp', 'pluck'],
    rock: ['pulse', 'overdrive'], synth: ['pulse', 'polysynth'],
  }[style] || ['pad', 'warmpad'];
  const res = accompany(mel.notes, { key, startBeat: mel.start, bars, bpb, style: pattern, bass, drums, drumStyle });
  checkpoint();
  // replace earlier generated parts
  p.tracks = p.tracks.filter((t) => !t.auto);
  const chordT = makeTrack('synth', { name: 'Chords', instrument: inst, color: '#38d9a9', auto: 'chords', volume: 0.65 });
  chordT.clips.push(makeMidiClip(mel.start, res.length, res.length, res.chordNotes, res.chords.join(' – ')));
  p.tracks.push(chordT);
  if (bass) {
    const bt = makeTrack('synth', { name: 'Bass', instrument: bassInst, color: '#ffa94d', auto: 'bass', volume: 0.7 });
    bt.clips.push(makeMidiClip(mel.start, res.length, res.length, res.bassNotes, 'Bass'));
    p.tracks.push(bt);
  }
  if (drums) {
    const dt = makeTrack('drums', { name: 'Drums', color: '#4dabf7', auto: 'drums', volume: 0.75 });
    dt.kit = { 'Hip-hop': 'tr808', Trap: 'tr808', House: 'electronic', Rock: 'power' }[drumStyle] || 'standard';
    dt.clips.push(makeMidiClip(mel.start, res.length, 4, res.drumNotes, drumStyle));
    p.tracks.push(dt);
  }
  p.key = { tonic: key.tonic, mode: key.mode };
  if (!p.loop.on || p.loop.end <= mel.start || p.loop.start >= mel.end) p.loop = { on: true, start: mel.start, end: mel.end };
  changed();
  if (!quiet) toast(`Added ${res.chords.join(' – ')} in ${keyName(key)}. Press play!`, 'success', 6000);
  return res;
}

// ---------------- import / export ----------------

export async function importFiles(files, trackId = null, at = null) {
  await resumeAudio();
  const p = store.project;
  for (const f of files) {
    if (/\.mixerrr$/i.test(f.name)) {
      const b = busy('Opening backup…');
      try {
        await restoreBackup(f);
      } catch (e) {
        console.error(e);
        toast(`Couldn't open "${f.name}": ${e.message}`, 'error');
      } finally {
        b.done();
      }
      continue;
    }
    if (/\.midi?$/i.test(f.name) || f.type === 'audio/midi' || f.type === 'audio/x-midi') {
      try {
        importMidi(new Uint8Array(await f.arrayBuffer()), f.name.replace(/\.[^.]+$/, ''));
      } catch (e) {
        console.error(e);
        toast(`Couldn't read "${f.name}" as MIDI`, 'error');
      }
      continue;
    }
    try {
      const buf = await app.ctx.decodeAudioData(await f.arrayBuffer());
      const id = uid('b');
      store.buffers.set(id, buf);
      saveBuffer(id, buf);
      const det = detectBpm(buf.getChannelData(0), buf.sampleRate);
      let srcBpm = p.bpm, stretch = false;
      if (det) {
        srcBpm = det;
        while (srcBpm < p.bpm / 1.41) srcBpm *= 2;
        while (srcBpm > p.bpm * 1.41) srcBpm /= 2;
        srcBpm = Math.round(srcBpm * 10) / 10;
        stretch = Math.abs(srcBpm / p.bpm - 1) < 0.25;
      }
      checkpoint();
      let t = trackId ? findTrack(trackId) : null;
      if (!t || t.kind !== 'audio') {
        t = makeTrack('audio', { name: f.name.replace(/\.[^.]+$/, '').slice(0, 28), color: colorFor(p) });
        p.tracks.push(t);
      }
      const start = at ?? Math.floor(store.ui.playhead / p.beatsPerBar) * p.beatsPerBar;
      const c = makeAudioClip(start, id, buf.duration, srcBpm, p.bpm, f.name.replace(/\.[^.]+$/, ''));
      c.stretch = stretch;
      c.length = contentLen(c, p.bpm);
      t.clips.push(c);
      store.ui.selectedTrackId = t.id;
      store.ui.selectedClipId = c.id;
      changed();
      emit('select');
      toast(
        det
          ? stretch
            ? `Loaded "${f.name}". Detected ~${Math.round(srcBpm)} BPM, synced to ${p.bpm} BPM.`
            : `Loaded "${f.name}" (~${Math.round(srcBpm)} BPM, too far from ${p.bpm} to sync automatically)`
          : `Loaded "${f.name}"`,
        'success',
        5000,
      );
    } catch (e) {
      console.error(e);
      toast(`Couldn't read "${f.name}" as audio`, 'error');
    }
  }
}

// Save bytes as a file: the Android app hands them to the native side (WebView can't download
// blobs); browsers download. Returns where it went, or null.
async function saveBytes(bytes, name, mime) {
  if (window.MixerrrAndroid) {
    const bridge = window.MixerrrAndroid;
    bridge.beginFile(name, mime);
    const CHUNK = 3 * 262144; // multiple of 3 so base64 pieces concatenate cleanly
    for (let i = 0; i < bytes.length; i += CHUNK) {
      const part = bytes.subarray(i, i + CHUNK);
      let bin = '';
      for (let j = 0; j < part.length; j += 0x8000) bin += String.fromCharCode.apply(null, part.subarray(j, j + 0x8000));
      bridge.appendChunk(btoa(bin));
    }
    return bridge.endFile() || null;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type: mime }));
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  return 'Downloads';
}

// Open the share sheet for a file. Android shares the file it just saved.
async function shareBytes(bytes, name, mime) {
  if (window.MixerrrAndroid?.shareFile) {
    const where = await saveBytes(bytes, name, mime);
    if (!where) return false;
    window.MixerrrAndroid.shareFile(name);
    return true;
  }
  const file = new File([bytes], name, { type: mime });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      return true;
    } catch (e) {
      if (e.name === 'AbortError') return true;
    }
  }
  return !!(await saveBytes(bytes, name, mime));
}

const safeName = (s) => (s || '').replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ').trim();

const midiOpts = () => ({
  gmOf: (id) => sampledInstruments().find((i) => i.id === id)?.gm || null,
  kitGmOf: (id) => sampledKits().find((k) => k.id === id)?.gm ?? null,
  kitOf,
});

/**
 * opts: { range: 'song'|'loop'|'stems', format, quality, rate, title, artist, cover: 'auto'|File|null, share }
 */
export async function exportMix(opts = {}) {
  if (typeof opts === 'string') opts = { range: opts };
  const { range = 'song', format = 'wav', quality, rate = 44100, share = false } = opts;
  const p = JSON.parse(JSON.stringify(store.project));
  let from = 0, to = songEnd(p);
  if (range === 'loop') {
    from = p.loop.start;
    to = p.loop.end;
  }
  if (to <= from) return toast('Nothing to export yet. Add some clips first.', 'error');
  const title = opts.title || p.name;
  const base = safeName(title) || 'mixerrr';
  const fmt = FORMATS[format];
  const deliver = async (bytes, name, mime) => {
    if (share) return (await shareBytes(bytes, name, mime)) ? 'shared' : null;
    return saveBytes(bytes, name, mime);
  };
  const done = (where, what) =>
    where
      ? toast(where === 'shared' ? `${what} ready to share` : `Saved ${what} to ${where}`, 'success', 6000)
      : toast('Could not save the file', 'error');

  if (format === 'mid') {
    const { bytes, tracks } = writeMidi(p, { ...midiOpts(), from, to });
    if (!tracks.length) return toast('No instrument or drum notes to export as MIDI', 'error');
    return done(await deliver(bytes, base + '.mid', fmt.mime), `MIDI (${tracks.length} part${tracks.length > 1 ? 's' : ''})`);
  }

  const getBuf = (id) => store.buffers.get(id);
  const b = busy(range === 'stems' ? 'Rendering stems…' : 'Rendering your mix…');
  try {
    let cover = null;
    if (opts.cover) {
      try {
        cover = await makeCover(title, opts.cover === 'auto' ? null : opts.cover);
      } catch (e) {
        console.warn('cover', e);
      }
    }
    const meta = { title, artist: opts.artist || '', year: String(new Date().getFullYear()), bpm: p.bpm, comment: 'Made with Mixerrr', cover };
    const label = `${fmt.label}${fmt.q.length ? ' ' + (fmt.q.find(([v]) => v === quality)?.[1] || '') : ''}`.trim();

    if (range === 'stems') {
      const anySolo = p.tracks.some((t) => t.solo);
      const live = p.tracks.filter((t) => t.clips.length && !t.mute && (!anySolo || t.solo));
      if (!live.length) return toast('No audible tracks to export', 'error');
      const files = [];
      const used = new Set();
      for (let i = 0; i < live.length; i++) {
        const span = 1 / live.length;
        b.say(`Rendering stem ${i + 1} of ${live.length}: ${live[i].name}`);
        b.progress(i * span);
        const one = { ...p, tracks: [{ ...live[i], mute: false, solo: false }] };
        const buf = await renderMix(one, getBuf, from, to, rate);
        b.progress(i * span + span * 0.4);
        const bytes = await encodeAudio(format, buf, { quality, meta: { ...meta, title: `${title} (${live[i].name})` }, onProgress: (x) => b.progress(i * span + span * (0.4 + 0.6 * x)) });
        let name = `${String(i + 1).padStart(2, '0')} ${safeName(live[i].name) || 'Track'}`;
        while (used.has(name)) name += '_';
        used.add(name);
        files.push({ name: `${name}.${fmt.ext}`, data: bytes });
      }
      b.say('Packing stems…');
      const z = zip(files);
      return done(await deliver(z, `${base} - stems (${fmt.label}).zip`, 'application/zip'), `${live.length} ${label} stems`);
    }

    const buf = await renderMix(p, getBuf, from, to, rate);
    b.progress(0.35);
    b.say(`Encoding ${label}…`);
    const bytes = await encodeAudio(format, buf, { quality, meta, onProgress: (x) => b.progress(0.35 + 0.65 * x) });
    done(await deliver(bytes, `${base}.${fmt.ext}`, fmt.mime), `${buf.duration.toFixed(1)} s ${label}`);
  } catch (e) {
    console.error(e);
    toast('Export failed: ' + e.message, 'error');
  } finally {
    b.done();
  }
}

// ---------------- project backup ----------------

// A .mixerrr file is a zip: project.json plus each recording as lossless 24-bit FLAC.
export async function backupProject() {
  const p = JSON.parse(JSON.stringify(store.project));
  const b = busy('Packing your project…');
  try {
    const files = [];
    const ids = [...bufferIdsOf(p)].filter((id) => store.buffers.has(id));
    for (let i = 0; i < ids.length; i++) {
      const buf = store.buffers.get(ids[i]);
      const ch = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c));
      files.push({ name: `audio/${ids[i]}.flac`, data: await encodeFlac(ch, buf.sampleRate, { bits: 24 }) });
      b.progress((i + 1) / (ids.length + 1));
    }
    files.unshift({ name: 'project.json', data: new TextEncoder().encode(JSON.stringify({ app: 'Mixerrr', format: 1, project: p })) });
    const where = await saveBytes(zip(files), `${safeName(p.name) || 'project'}.mixerrr`, 'application/zip');
    toast(where ? `Backed up "${p.name}" to ${where}` : 'Could not save the backup', where ? 'success' : 'error', 6000);
  } catch (e) {
    console.error(e);
    toast('Backup failed: ' + e.message, 'error');
  } finally {
    b.done();
  }
}

async function restoreBackup(file) {
  const files = await unzip(new Uint8Array(await file.arrayBuffer()));
  const pj = files.get('project.json');
  if (!pj) throw new Error('this is not a Mixerrr backup');
  const { project } = JSON.parse(new TextDecoder().decode(pj));
  if (!project?.tracks) throw new Error('this is not a Mixerrr backup');
  // fresh ids so a restored copy never overwrites what's already here
  const remap = new Map();
  for (const [name, data] of files) {
    const m = /^audio\/(.+)\.flac$/.exec(name);
    if (!m) continue;
    const buf = await app.ctx.decodeAudioData(data.slice().buffer);
    const id = uid('b');
    remap.set(m[1], id);
    await saveBuffer(id, buf);
  }
  const fix = (id) => (id && remap.has(id) ? remap.get(id) : id);
  for (const t of project.tracks)
    for (const c of t.clips) {
      c.bufferId = fix(c.bufferId);
      if (c.source) c.source.bufferId = fix(c.source.bufferId);
      if (c.history) c.history = c.history.map(fix);
    }
  delete project.id;
  project.name = project.name || file.name.replace(/\.[^.]+$/, '');
  if ((await listProjects()).some((x) => x.name === project.name)) project.name += ' (restored)';
  emit('open-project', project);
}

// ---------------- MIDI import ----------------

function importMidi(bytes, name) {
  const m = readMidi(bytes);
  const p = store.project;
  const empty = !p.tracks.some((t) => t.clips.length);
  const insts = sampledInstruments();
  const pick = (bank, prog) =>
    insts.find((i) => i.gm?.[0] === bank && i.gm?.[1] === prog)?.id ||
    insts.find((i) => i.gm?.[0] === 0 && i.gm?.[1] === prog)?.id ||
    insts.find((i) => i.gm && i.gm[1] >> 3 === prog >> 3)?.id ||
    'piano';
  checkpoint();
  if (empty && m.bpm) p.bpm = Math.max(40, Math.min(240, Math.round(m.bpm)));
  if (empty && m.beatsPerBar) p.beatsPerBar = m.beatsPerBar;
  const bpb = p.beatsPerBar;
  const start = empty ? 0 : Math.ceil(songEnd(p) / bpb) * bpb;
  let added = 0;
  for (const part of m.parts) {
    const notes = part.drums
      ? part.notes.map((n) => ({ ...n, p: padForDrumNote(n.p) })).filter((n) => n.p != null).map((n) => ({ ...n, d: Math.min(n.d, 0.25) }))
      : part.notes;
    if (!notes.length) continue;
    const end = notes.reduce((e, n) => Math.max(e, n.t + n.d), 0);
    const len = Math.max(bpb, Math.ceil(end / bpb) * bpb);
    const t = makeTrack(part.drums ? 'drums' : 'synth', {
      name: (part.name || (part.drums ? 'Drums' : INSTRUMENTS[pick(part.bank, part.program)]?.name || 'MIDI')).slice(0, 28),
      instrument: part.drums ? undefined : pick(part.bank, part.program),
      color: colorFor(p),
    });
    if (part.drums) t.kit = sampledKits().find((k) => k.gm === part.program)?.id || 'standard';
    t.clips.push(makeMidiClip(start, len, len, notes, name.slice(0, 24)));
    p.tracks.push(t);
    added++;
  }
  if (!added) return toast(`"${name}" has no notes to import`, 'error');
  p.bars = Math.max(p.bars, Math.ceil(songEnd(p) / bpb) + 4);
  changed();
  emit('select');
  toast(`Imported ${added} part${added > 1 ? 's' : ''} from "${name}"${empty && m.bpm ? ` at ${p.bpm} BPM` : ''}`, 'success', 5000);
}

export function duplicateTrack(id) {
  const t = findTrack(id);
  if (!t) return;
  change((p) => {
    const n = JSON.parse(JSON.stringify(t));
    n.id = uid('t');
    n.name = t.name + ' copy';
    n.color = colorFor(p);
    n.auto = null;
    n.solo = false;
    n.clips = n.clips.map((c) => ({ ...c, id: uid('c') }));
    p.tracks.splice(p.tracks.indexOf(t) + 1, 0, n);
    store.ui.selectedTrackId = n.id;
    store.ui.selectedClipId = null;
  });
  emit('select');
}
