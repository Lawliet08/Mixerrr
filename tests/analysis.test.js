import { test } from 'node:test';
import assert from 'node:assert/strict';
import { humToNotes, detectKey, notesToBeats, snapToScale } from '../js/analysis/pitch.js';
import { detectBpm, beatboxToDrums } from '../js/analysis/rhythm.js';
import { pickChords, accompany, presetNotes } from '../js/compose.js';
import { clipNotes, clipSegments, splitClip, makeMidiClip, contentLen } from '../js/state.js';
import { encodeWav } from '../js/wav.js';

const SR = 44100;
const mtof = (m) => 440 * 2 ** ((m - 69) / 12);

// A "hummed" melody: harmonic tones with vibrato, slight detune and a little noise.
function hum(notes, sr = SR, detuneCents = 30) {
  const total = notes.reduce((s, n) => s + n.d + n.gap, 0.3);
  const x = new Float32Array(Math.ceil(total * sr));
  let t = 0.15;
  let ph = 0;
  for (const n of notes) {
    const i0 = Math.round(t * sr), len = Math.round(n.d * sr);
    for (let i = 0; i < len; i++) {
      const tt = i / sr;
      const f = mtof(n.p) * 2 ** (detuneCents / 1200) * (1 + 0.004 * Math.sin(2 * Math.PI * 5.5 * tt));
      ph += (2 * Math.PI * f) / sr;
      const env = Math.min(1, i / (0.02 * sr), (len - i) / (0.02 * sr));
      x[i0 + i] = env * 0.3 * (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.25 * Math.sin(3 * ph)) + (Math.random() - 0.5) * 0.004;
    }
    t += n.d + n.gap;
  }
  return x;
}

test('hum -> notes recovers pitches and rhythm', () => {
  // at 120 BPM a beat is 0.5 s
  const mel = [
    { p: 60, d: 0.45, gap: 0.05 }, { p: 62, d: 0.45, gap: 0.05 }, { p: 64, d: 0.95, gap: 0.05 },
    { p: 67, d: 0.45, gap: 0.05 }, { p: 64, d: 0.45, gap: 0.05 }, { p: 60, d: 0.95, gap: 0.05 },
  ];
  const { notes, key } = humToNotes(hum(mel), SR, { secPerBeat: 0.5, grid: 0.25, snapKey: true });
  assert.deepEqual(notes.map((n) => n.p), [60, 62, 64, 67, 64, 60]);
  // starts land on (roughly) consecutive beats
  const starts = notes.map((n) => n.t);
  assert.deepEqual(starts, [0.25, 1.25, 2.25, 4.25, 5.25, 6.25].map((s) => s));
  assert.equal(key.name, 'C major');
});

test('same-pitch repeated notes are split', () => {
  const mel = [{ p: 57, d: 0.4, gap: 0.03 }, { p: 57, d: 0.4, gap: 0.03 }, { p: 57, d: 0.4, gap: 0.03 }];
  const { notes } = humToNotes(hum(mel, SR, 0), SR, { secPerBeat: 0.5, grid: 0.25 });
  assert.equal(notes.length, 3);
  assert.ok(notes.every((n) => n.p === 57));
});

test('key detection and scale snapping', () => {
  const am = [57, 60, 64, 57, 59, 60, 62, 64, 57, 52].map((p) => ({ p, d: 1 }));
  assert.equal(detectKey(am).name, 'A minor');
  const key = { tonic: 0, mode: 'major' };
  assert.equal(snapToScale(61, key), 60);
  assert.equal(snapToScale(64, key), 64);
});

test('notesToBeats quantizes and removes overlaps', () => {
  const out = notesToBeats([{ t: 0.02, d: 0.6, p: 60 }, { t: 0.49, d: 0.3, p: 62 }], 0.5, 0.25);
  assert.deepEqual(out.map((n) => [n.t, n.d]), [[0, 1], [1, 0.5]]);
});

function clicks(bpm, seconds, sr = SR) {
  const x = new Float32Array(seconds * sr);
  const period = (60 / bpm) * sr;
  for (let k = 0; k * period < x.length; k++) {
    const i0 = Math.round(k * period);
    for (let i = 0; i < 800 && i0 + i < x.length; i++) x[i0 + i] = Math.exp(-i / 150) * Math.sin(i * 0.3) * (k % 4 === 0 ? 0.9 : 0.6);
  }
  return x;
}

test('BPM detection', () => {
  for (const bpm of [92, 120, 140]) {
    const got = detectBpm(clicks(bpm, 12), SR);
    assert.ok(Math.abs(got - bpm) < 1.5, `expected ~${bpm}, got ${got}`);
  }
});

test('beatbox -> kick/snare/hat', () => {
  const x = new Float32Array(SR * 2);
  const hit = (t, kind) => {
    const i0 = Math.round(t * SR);
    let lp = 0;
    for (let i = 0; i < 0.12 * SR; i++) {
      const e = Math.exp(-i / (0.03 * SR));
      let v;
      if (kind === 'kick') v = Math.sin((2 * Math.PI * 70 * i) / SR);
      else if (kind === 'hat') v = Math.random() * 2 - 1;
      else { lp = lp * 0.85 + (Math.random() * 2 - 1) * 0.15; v = lp * 3 + 0.5 * Math.sin((2 * Math.PI * 190 * i) / SR); }
      x[i0 + i] += 0.6 * e * v;
    }
  };
  const seq = ['kick', 'hat', 'snare', 'hat', 'kick', 'hat', 'snare', 'hat'];
  seq.forEach((k, i) => hit(0.1 + i * 0.25, k));
  const notes = beatboxToDrums(x, SR, { secPerBeat: 0.5, grid: 0.25 });
  assert.equal(notes.length, 8);
  assert.deepEqual(notes.map((n) => n.p), [0, 3, 1, 3, 0, 3, 1, 3]);
});

test('clip looping, segments and split', () => {
  const c = makeMidiClip(4, 10, 4, [{ t: 0, d: 1, p: 60 }, { t: 3, d: 2, p: 62 }]);
  const ns = clipNotes(c, 0, 10);
  assert.deepEqual(ns.map((n) => [n.x, n.d]), [[0, 1], [3, 1], [4, 1], [7, 1], [8, 1]]);
  const [a, b] = splitClip(c, 5);
  assert.equal(a.length, 5);
  assert.equal(b.start, 9);
  assert.deepEqual(clipNotes(b, 0, 5).map((n) => n.x), [2, 3]);

  const ac = { bufferId: 'x', duration: 2, srcBpm: 120, stretch: true, start: 0, length: 9, offset: 1 };
  assert.equal(contentLen(ac, 100), 4);
  assert.deepEqual(clipSegments(ac, 100), [{ x: 0, c: 1, len: 3 }, { x: 3, c: 0, len: 4 }, { x: 7, c: 0, len: 2 }]);
});

test('auto-accompaniment picks fitting chords', () => {
  const key = { tonic: 0, mode: 'major' };
  // bar 1 C-E-G, bar 2 G-B-D, bar 3 A-C-E, bar 4 F-A-C
  const mel = [];
  [[60, 64, 67], [67, 71, 62], [69, 72, 64], [65, 69, 72]].forEach((ps, bar) =>
    ps.forEach((p, i) => mel.push({ t: bar * 4 + i, d: 1, p })));
  const chords = pickChords(mel, key, 0, 4, 4);
  assert.deepEqual(chords.map((c) => c.deg), [0, 7, 9, 5]);
  const res = accompany(mel, { key, bars: 4 });
  assert.deepEqual(res.chords, ['C', 'G', 'Am', 'F']);
  assert.ok(res.bassNotes.every((n) => n.p >= 28 && n.p <= 50));
  assert.ok(presetNotes('House', 8).length > 0);
});

test('wav encoding header', async () => {
  const fake = { numberOfChannels: 2, sampleRate: 8000, length: 10, getChannelData: () => new Float32Array(10).fill(0.5) };
  const blob = encodeWav(fake);
  assert.equal(blob.size, 44 + 40);
  const head = new TextDecoder().decode(new Uint8Array(await blob.arrayBuffer()).slice(0, 4));
  assert.equal(head, 'RIFF');
});
