// Audio clip processing: vocal split / removal, noise cleanup, auto-tune, stretch, pitch and simple edits.
// Each op renders a new buffer (the original stays in IndexedDB so Undo works).
import { app, resumeAudio } from './app.js';
import { store, emit, checkpoint, changed, findClip, uid, makeTrack, colorFor, cloneClip } from './state.js';
import { runDsp } from './audio/process.js';
import { keyName } from './analysis/pitch.js';
import { saveBuffer } from './storage.js';
import { toast, busy } from './ui/dom.js';
import { gatherMelody, importFiles } from './controller.js';

const LABELS = {
  separateVocals: 'Separating vocals and music',
  denoise: 'Cleaning up background noise',
  pitchCorrect: 'Auto-tuning',
  timeStretch: 'Changing the tempo',
  pitchShift: 'Changing the pitch',
  normalize: 'Normalizing',
  reverse: 'Reversing',
  fade: 'Adding fades',
};

function toBuffer(res) {
  const buf = app.ctx.createBuffer(res.channels.length, res.channels[0].length, res.sr);
  res.channels.forEach((c, i) => buf.copyToChannel(c, i));
  const id = uid('b');
  store.buffers.set(id, buf);
  saveBuffer(id, buf);
  return { id, buf };
}

async function run(op, buf, args, label, ui) {
  const b = ui || busy((label || LABELS[op] || 'Processing') + '…');
  try {
    return await runDsp(op, buf, args, b.progress);
  } finally {
    if (!ui) b.done();
  }
}

const keyFor = () => store.project.key || gatherMelody().key || null;

// Process one audio clip in place. Returns false if nothing was done.
export async function processClip(clipId, op, args = [], { quiet = false } = {}) {
  const f = findClip(clipId);
  if (!f || f.track.kind !== 'audio') return false;
  const { clip } = f;
  const buf = store.buffers.get(clip.bufferId);
  if (!buf) {
    toast('The audio for this clip is missing', 'error');
    return false;
  }
  await resumeAudio();
  if (op === 'pitchCorrect' && args[0] === undefined) args = [keyFor(), 1];
  let res;
  try {
    res = quiet ? await runDsp(op, buf, args) : await run(op, buf, args);
  } catch (e) {
    console.error(e);
    toast('Processing failed: ' + e.message, 'error');
    return false;
  }
  const { id, buf: nb } = toBuffer(res);
  checkpoint();
  clip.bufferId = id;
  clip.duration = nb.duration;
  if (op === 'timeStretch') {
    // content got `ratio` times longer, so its native tempo dropped by the same factor
    clip.srcBpm = Math.round((clip.srcBpm / args[0]) * 100) / 100;
  }
  changed();
  emit('select');
  if (!quiet) {
    const msg = {
      separateVocals: args[0] === 'vocals' ? '🎤 Kept only the vocals' : '🎧 Vocals removed',
      denoise: '✨ Background noise reduced',
      pitchCorrect: `🎯 Tuned ${res.corrected ?? ''} notes${args[0] ? ' to ' + keyName(args[0]) : ''}`,
      timeStretch: 'Tempo changed, pitch kept',
      pitchShift: `Pitch shifted ${args[0] > 0 ? '+' : ''}${args[0]} semitone${Math.abs(args[0]) === 1 ? '' : 's'}`,
      normalize: 'Volume normalized',
      reverse: 'Reversed',
      fade: 'Fades added',
    }[op];
    if (msg) toast(msg, 'success');
  }
  return true;
}

// Match the project tempo by time-stretching (pitch stays the same), instead of varispeed.
export function matchTempo(clipId) {
  const f = findClip(clipId);
  if (!f) return;
  const p = store.project;
  const ratio = f.clip.srcBpm / p.bpm;
  if (Math.abs(ratio - 1) < 0.002) {
    f.clip.stretch = true;
    return toast('Already at the project tempo');
  }
  return processClip(clipId, 'timeStretch', [ratio]).then((ok) => {
    if (!ok) return;
    f.clip.srcBpm = p.bpm;
    f.clip.stretch = true;
    changed();
    toast(`Now plays at ${p.bpm} BPM with the original pitch`, 'success');
  });
}

// Split a clip into two new tracks: Vocals and Instrumental. The original track is muted.
export async function splitStems(clipId) {
  const f = findClip(clipId);
  if (!f || f.track.kind !== 'audio') return;
  const { track, clip } = f;
  const buf = store.buffers.get(clip.bufferId);
  if (!buf) return toast('The audio for this clip is missing', 'error');
  await resumeAudio();
  const b = busy('Separating vocals and music…');
  let voc, ins;
  try {
    voc = await runDsp('separateVocals', buf, ['vocals', 1], (x) => b.progress(x * 0.5));
    ins = await runDsp('separateVocals', buf, ['instrumental', 1], (x) => b.progress(0.5 + x * 0.5));
  } catch (e) {
    console.error(e);
    toast('Separation failed: ' + e.message, 'error');
    return;
  } finally {
    b.done();
  }
  const p = store.project;
  checkpoint();
  const at = p.tracks.indexOf(track) + 1;
  const mk = (res, name) => {
    const { id } = toBuffer(res);
    const t = makeTrack('audio', { name, color: colorFor(p) });
    const c = cloneClip(clip);
    c.bufferId = id;
    c.name = name;
    t.clips.push(c);
    return t;
  };
  const tv = mk(voc, 'Vocals');
  tv.fx = { eqLow: -3, eqMid: 1, eqHigh: 2, comp: 0.4, drive: 0, echo: 0 };
  const ti = mk(ins, 'Instrumental');
  p.tracks.splice(at, 0, tv, ti);
  track.mute = true;
  store.ui.selectedTrackId = tv.id;
  store.ui.selectedClipId = tv.clips[0].id;
  changed();
  emit('select');
  toast(
    buf.numberOfChannels > 1
      ? '🎧 Split into Vocals and Instrumental. The original track is muted.'
      : '🎧 Split done. This file is mono, so the split is softer. Stereo songs separate much better.',
    'success',
    6000,
  );
}

// Clean a fresh mic take in the background (setting: auto clean-up).
export const autoClean = (clipId) => processClip(clipId, 'denoise', [0.6], { quiet: true });

// Make a new audio track from an imported file and split it right away.
export async function importAndSplit(file) {
  await importFiles([file]);
  const id = store.ui.selectedClipId;
  if (id) await splitStems(id);
}
