import { test } from 'node:test';
import assert from 'node:assert/strict';
import { separateVocals, denoise, timeStretch, pitchShift, pitchCorrect, normalize, reverse, fade } from '../js/analysis/dsp.js';
import { pitchTrack } from '../js/analysis/pitch.js';

const SR = 44100;
const tone = (f, sec, amp = 0.3, harmonics = 3) => {
  const x = new Float32Array(Math.round(sec * SR));
  for (let i = 0; i < x.length; i++) for (let h = 1; h <= harmonics; h++) x[i] += (amp / h) * Math.sin((2 * Math.PI * f * h * i) / SR);
  return x;
};
// energy at one frequency (Goertzel) over the middle of the signal
function level(x, f) {
  const a = Math.floor(x.length * 0.2), b = Math.floor(x.length * 0.8);
  const w = (2 * Math.PI * f) / SR, c = 2 * Math.cos(w);
  let s1 = 0, s2 = 0;
  for (let i = a; i < b; i++) { const s = x[i] + c * s1 - s2; s2 = s1; s1 = s; }
  return Math.sqrt(s1 * s1 + s2 * s2 - c * s1 * s2) / (b - a);
}
const dB = (a, b) => 20 * Math.log10(a / b);
const median = (a) => a.slice().sort((p, q) => p - q)[a.length >> 1];
const pitchOf = (x) => median(pitchTrack(x, SR).frames.filter((f) => f.f0 > 0).map((f) => f.f0));

test('vocal remover: removes the centred voice, keeps panned instruments', () => {
  const voice = tone(523.25, 3);          // centred
  const guitar = tone(196, 3, 0.3, 1);    // hard left
  const keys = tone(1318.5, 3, 0.2, 1);   // hard right
  const L = voice.map((v, i) => v + guitar[i]);
  const R = voice.map((v, i) => v + keys[i]);
  const inst = separateVocals({ channels: [L, R], sr: SR }, 'instrumental');
  assert.ok(dB(level(L, 523.25), level(inst.channels[0], 523.25)) > 15, 'voice not removed from L');
  assert.ok(dB(level(R, 523.25), level(inst.channels[1], 523.25)) > 15, 'voice not removed from R');
  assert.ok(Math.abs(dB(level(L, 196), level(inst.channels[0], 196))) < 2, 'guitar damaged');
  assert.ok(Math.abs(dB(level(R, 1318.5), level(inst.channels[1], 1318.5))) < 2, 'keys damaged');

  const voc = separateVocals({ channels: [L, R], sr: SR }, 'vocals');
  assert.ok(Math.abs(dB(level(L, 523.25), level(voc.channels[0], 523.25))) < 3, 'voice lost when isolating');
  assert.ok(dB(level(L, 196), level(voc.channels[0], 196)) > 15, 'guitar left in vocal stem');
});

test('noise clean-up lowers hiss and keeps the voice', () => {
  const n = 3 * SR;
  const x = new Float32Array(n);
  const v = tone(330, 2);
  let seed = 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let i = 0; i < n; i++) x[i] = 0.03 * rnd() + (i >= SR ? v[i - SR] : 0);
  const y = denoise({ channels: [x], sr: SR }, 0.8).channels[0];
  const rms = (a, s, e) => { let t = 0; for (let i = s; i < e; i++) t += a[i] * a[i]; return Math.sqrt(t / (e - s)); };
  const before = rms(x, 2000, SR - 2000), after = rms(y, 2000, SR - 2000);
  assert.ok(dB(before, after) > 12, `hiss only reduced ${dB(before, after).toFixed(1)} dB`);
  const vb = level(x.subarray(SR), 330), va = level(y.subarray(SR), 330);
  assert.ok(Math.abs(dB(vb, va)) < 2, 'voice level changed');
});

test('time-stretch keeps pitch, pitch-shift keeps length', () => {
  const x = tone(220, 2);
  const st = timeStretch({ channels: [x], sr: SR }, 1.5).channels[0];
  assert.equal(st.length, Math.ceil(x.length * 1.5));
  assert.ok(Math.abs(pitchOf(st) - 220) < 3, `stretched pitch ${pitchOf(st)}`);
  const ps = pitchShift({ channels: [x], sr: SR }, 12).channels[0];
  assert.equal(ps.length, x.length);
  assert.ok(Math.abs(pitchOf(ps) - 440) < 6, `shifted pitch ${pitchOf(ps)}`);
});

test('pitch correction pulls an out-of-tune note onto the key', () => {
  const flat = 440 * 2 ** ((60.35 - 69) / 12); // C4 sung 35 cents sharp
  const x = new Float32Array(SR * 1.5);
  x.set(tone(flat, 1.2), Math.round(0.15 * SR));
  const y = pitchCorrect({ channels: [x], sr: SR }, { tonic: 0, mode: 'major' }).channels[0];
  const midi = 69 + 12 * Math.log2(pitchOf(y) / 440);
  assert.ok(Math.abs(midi - 60) < 0.1, `corrected to ${midi.toFixed(2)}`);
});

test('normalize, reverse, fade', () => {
  const x = Float32Array.from([0, 0.25, -0.5, 0.1]);
  assert.ok(Math.abs(Math.max(...normalize({ channels: [x], sr: SR }).channels[0].map(Math.abs)) - 0.89) < 1e-6);
  assert.deepEqual([...reverse({ channels: [x], sr: SR }).channels[0]], [...x].reverse());
  const f = fade({ channels: [new Float32Array(SR).fill(1)], sr: SR }, 0.5, 0.5).channels[0];
  assert.equal(f[0], 0);
  assert.ok(f[SR / 2] > 0.99 && f[SR - 1] < 0.01);
});
