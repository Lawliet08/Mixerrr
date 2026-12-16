import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeFlac } from '../js/export/flac.js';
import { encodeWavBytes } from '../js/wav.js';
import { encodeMp3, encodeOgg } from '../js/export/lossy.js';
import { muxM4a } from '../js/export/m4a.js';
import { writeMidi, readMidi, padForDrumNote, DRUM_NOTES } from '../js/export/midi.js';
import { zip, unzip } from '../js/export/zip.js';
import { MD5, crc32, quantize } from '../js/export/bytes.js';
import { id3, vorbisComments } from '../js/export/tags.js';
import { newProject, makeMidiClip } from '../js/state.js';

const SR = 44100;
function tone(n, f = 220, a = 0.5) {
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = a * Math.sin((2 * Math.PI * f * i) / SR) * Math.exp(-((i / SR) % 0.5) * 4);
  return x;
}
const ascii = (b, o, n) => String.fromCharCode(...b.subarray(o, o + n));
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

test('md5 and crc32 match known values', () => {
  const m = new MD5();
  m.update(new TextEncoder().encode('The quick brown fox jumps over the lazy dog'));
  assert.equal(hex(m.digest()), '9e107d9d372bb6826bd81d3542a419d6');
  assert.equal(crc32(new TextEncoder().encode('123456789')).toString(16), 'cbf43926');
});

test('quantize: 16-bit dither is deterministic, 24-bit is exact', () => {
  const x = tone(1000);
  assert.deepEqual(quantize(x, 16), quantize(x, 16));
  const q = quantize(Float32Array.from([1, -1, 0.5, 2]), 24, false);
  assert.deepEqual([...q], [8388607, -8388608, 4194304, 8388607]);
});

test('wav: header for 16/24/32-bit and tags', () => {
  const L = tone(4410);
  const buf = { numberOfChannels: 2, sampleRate: SR, length: L.length, getChannelData: () => L };
  for (const [bits, fmt] of [[16, 1], [24, 1], [32, 3]]) {
    const w = encodeWavBytes(buf, { bits });
    const v = new DataView(w.buffer);
    assert.equal(ascii(w, 0, 4), 'RIFF');
    assert.equal(v.getUint32(4, true), w.length - 8);
    assert.equal(v.getUint16(20, true), fmt);
    assert.equal(v.getUint16(34, true), bits);
  }
  const t = encodeWavBytes(buf, { bits: 16, meta: { title: 'Song', artist: 'Me' } });
  const s = ascii(t, 0, t.length);
  assert.ok(s.includes('INAM') && s.includes('IART') && s.includes('id3 ') && s.includes('TIT2'));
});

test('flac: valid stream, MD5 of the samples, smaller than WAV', async () => {
  const L = tone(SR * 2 + 123), R = tone(SR * 2 + 123, 330, 0.4);
  const f = await encodeFlac([L, R], SR, { bits: 16, meta: { title: 'T' } });
  assert.equal(ascii(f, 0, 4), 'fLaC');
  // STREAMINFO: sample rate, channels, bits, total samples
  const si = f.subarray(8, 42);
  const sr = (si[10] << 12) | (si[11] << 4) | (si[12] >> 4);
  assert.equal(sr, SR);
  assert.equal(((si[12] >> 1) & 7) + 1, 2);
  assert.equal((((si[12] & 1) << 4) | (si[13] >> 4)) + 1, 16);
  const total = (si[13] & 15) * 2 ** 32 + ((si[14] << 24) >>> 0) + (si[15] << 16) + (si[16] << 8) + si[17];
  assert.equal(total, L.length);
  // MD5 in STREAMINFO = MD5 of interleaved 16-bit samples
  const qL = quantize(L, 16), qR = quantize(R, 16);
  const pcm = new Uint8Array(L.length * 4);
  for (let i = 0; i < L.length; i++) {
    pcm[4 * i] = qL[i] & 255, (pcm[4 * i + 1] = (qL[i] >> 8) & 255), (pcm[4 * i + 2] = qR[i] & 255), (pcm[4 * i + 3] = (qR[i] >> 8) & 255);
  }
  const m = new MD5();
  m.update(pcm);
  assert.equal(hex(si.subarray(18, 34)), hex(m.digest()));
  // first audio frame starts with the sync code
  let o = 4, last = false;
  while (!last) {
    last = !!(f[o] & 0x80);
    o += 4 + ((f[o + 1] << 16) | (f[o + 2] << 8) | f[o + 3]);
  }
  assert.equal(f[o], 0xff);
  assert.equal(f[o + 1] & 0xfe, 0xf8);
  assert.ok(f.length < pcm.length * 0.8, `flac ${f.length} vs pcm ${pcm.length}`);
});

test('mp3: gapless header and ID3 tag', async () => {
  const x = tone(SR);
  const m = await encodeMp3([x, x], SR, { kbps: 192, meta: { title: 'Ünïcode', artist: 'A' } });
  assert.equal(ascii(m, 0, 3), 'ID3');
  const size = (m[6] << 21) | (m[7] << 14) | (m[8] << 7) | m[9];
  const a = m.subarray(10 + size);
  assert.equal(a[0], 0xff);
  assert.equal(ascii(a, 4 + 32, 4), 'Info');
  const lame = 4 + 32 + 120;
  assert.equal(ascii(a, lame, 4), 'LAME');
  const delay = (a[lame + 21] << 4) | (a[lame + 22] >> 4);
  const pad = ((a[lame + 22] & 15) << 8) | a[lame + 23];
  const frames = (a[4 + 32 + 8] << 24) | (a[4 + 32 + 9] << 16) | (a[4 + 32 + 10] << 8) | a[4 + 32 + 11];
  assert.equal(delay, 576);
  assert.equal(frames * 1152 - delay - pad, x.length);
});

test('ogg: carries our Vorbis comments', async () => {
  const x = tone(SR);
  const o = await encodeOgg([x], SR, { quality: 5, meta: { title: 'Hello', artist: 'Me' } });
  assert.equal(ascii(o, 0, 4), 'OggS');
  const s = ascii(o, 0, 4096);
  assert.ok(s.includes('TITLE=Hello') && s.includes('ARTIST=Me') && s.includes('vorbis'));
});

test('m4a: box structure', () => {
  const frames = Array.from({ length: 10 }, (_, i) => new Uint8Array(100 + i));
  const m = muxM4a({ frames, asc: Uint8Array.from([0x12, 0x10]), sr: SR, ch: 2, kbps: 256, meta: { title: 'T', bpm: 120 } });
  const top = [];
  for (let o = 0; o < m.length; ) {
    const n = new DataView(m.buffer).getUint32(o);
    top.push(ascii(m, o + 4, 4));
    o += n;
  }
  assert.deepEqual(top, ['ftyp', 'moov', 'mdat']);
  const s = ascii(m, 0, m.length);
  for (const b of ['mvhd', 'trak', 'mp4a', 'esds', 'stsz', 'stco', 'ilst', '\xa9nam', 'tmpo']) assert.ok(s.includes(b), b);
  // stco points at the first frame
  const i = s.indexOf('stco');
  const off = new DataView(m.buffer).getUint32(i + 12);
  assert.equal(ascii(m, off - 4, 4), 'mdat');
});

test('midi: round trip of instrument and drum parts', () => {
  const p = newProject();
  p.bpm = 96;
  p.tracks[1].instrument = 'strings';
  p.tracks[1].clips.push(makeMidiClip(4, 8, 4, [{ t: 0, d: 1, p: 60, v: 0.8 }, { t: 2, d: 1.5, p: 67, v: 0.5 }]));
  const { bytes, tracks } = writeMidi(p, { gmOf: (id) => (id === 'strings' ? [0, 48] : null), kitGmOf: () => 25, kitOf: () => 'tr808' });
  assert.deepEqual(tracks, ['Drums', 'Melody']);
  const m = readMidi(bytes);
  assert.equal(m.bpm, 96);
  const mel = m.parts.find((x) => !x.drums), dr = m.parts.find((x) => x.drums);
  assert.equal(mel.program, 48);
  assert.deepEqual(mel.notes.map((n) => [n.t, n.d, n.p]), [[4, 1, 60], [6, 1.5, 67], [8, 1, 60], [10, 1.5, 67]]);
  assert.equal(dr.program, 25);
  assert.ok(dr.notes.every((n) => DRUM_NOTES.includes(n.p)));
  for (let i = 0; i < DRUM_NOTES.length; i++) assert.equal(padForDrumNote(DRUM_NOTES[i]), i);
});

test('zip: round trip with unicode names', async () => {
  const files = [{ name: 'a.txt', data: new TextEncoder().encode('hi') }, { name: 'ünï/b.bin', data: Uint8Array.from([1, 2, 3]) }];
  const back = await unzip(zip(files));
  assert.deepEqual([...back.keys()], ['a.txt', 'ünï/b.bin']);
  assert.deepEqual([...back.get('ünï/b.bin')], [1, 2, 3]);
});

test('tags: ID3 and Vorbis comments hold the details', () => {
  const t = id3({ title: 'Tïtle', artist: 'Me', bpm: 120.4, cover: { mime: 'image/png', data: new Uint8Array(5) } });
  const s = ascii(t, 0, t.length);
  assert.ok(s.startsWith('ID3') && s.includes('TIT2') && s.includes('TPE1') && s.includes('TBPM') && s.includes('APIC'));
  const v = new TextDecoder().decode(vorbisComments({ title: 'Tïtle' }));
  assert.ok(v.includes('TITLE=Tïtle') && v.includes('ENCODER=Mixerrr'));
});
