// Audio clip processing: noise cleanup, auto-tune, stretch, pitch and simple edits.
// Each op renders a new buffer (the original stays in IndexedDB so Undo works).
import { app, resumeAudio } from './app.js';
import { store, emit, checkpoint, changed, findClip, uid } from './state.js';
import { runDsp } from './audio/process.js';
import { keyName } from './analysis/pitch.js';
import { saveBuffer } from './storage.js';
import { toast, busy } from './ui/dom.js';
import { gatherMelody } from './controller.js';

const LABELS = {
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

// Clean a fresh mic take in the background (setting: auto clean-up).
export const autoClean = (clipId) => processClip(clipId, 'denoise', [0.6], { quiet: true });
