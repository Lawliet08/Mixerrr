// M4A (AAC in MP4): AAC frames come from the browser's WebCodecs encoder or, in the Android
// app, from the phone's own MediaCodec encoder; this file packs them into an .m4a with
// iTunes-style song details and cover art.

import { Bytes, tick, utf8 } from './bytes.js';
import { ENCODER } from './tags.js';

export const AAC_RATES = [44100, 48000];

const config = (sr, ch, kbps) => ({ codec: 'mp4a.40.2', sampleRate: sr, numberOfChannels: ch, bitrate: kbps * 1000, aac: { format: 'aac' } });

let support = null;
// → 'webcodecs' | 'android' | null
export function aacSupport() {
  support ||= (async () => {
    try {
      if (typeof AudioEncoder !== 'undefined') {
        const r = await AudioEncoder.isConfigSupported(config(44100, 2, 256));
        if (r.supported) return 'webcodecs';
      }
    } catch {
      /* fall through */
    }
    if (typeof window !== 'undefined' && window.MixerrrAndroid?.aacBegin) return 'android';
    return null;
  })();
  return support;
}

const ascFor = (sr, ch) => {
  const idx = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000].indexOf(sr);
  return Uint8Array.from([(2 << 3) | (idx >> 1), ((idx & 1) << 7) | (ch << 3)]);
};

async function encodeWebCodecs(channels, sr, kbps, onProgress) {
  const ch = channels.length, n = channels[0].length;
  const frames = [];
  let asc = null, err = null;
  const enc = new AudioEncoder({
    output(chunk, md) {
      const b = new Uint8Array(chunk.byteLength);
      chunk.copyTo(b);
      frames.push(b);
      const d = md?.decoderConfig?.description;
      if (d && !asc) asc = d instanceof ArrayBuffer ? new Uint8Array(d.slice(0)) : new Uint8Array(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength));
    },
    error(e) {
      err = e;
    },
  });
  enc.configure(config(sr, ch, kbps));
  const STEP = 1024 * 16;
  for (let i = 0; i < n && !err; i += STEP) {
    const m = Math.min(STEP, n - i);
    const data = new Float32Array(m * ch);
    for (let c = 0; c < ch; c++) data.set(channels[c].subarray(i, i + m), c * m);
    const ad = new AudioData({ format: 'f32-planar', sampleRate: sr, numberOfFrames: m, numberOfChannels: ch, timestamp: Math.round((i / sr) * 1e6), data });
    enc.encode(ad);
    ad.close();
    if (enc.encodeQueueSize > 8) await new Promise((r) => enc.addEventListener('dequeue', r, { once: true }));
    if ((i / STEP) % 16 === 15) onProgress?.(i / n), await tick();
  }
  await enc.flush();
  enc.close();
  if (err) throw err;
  return { frames, asc: asc || ascFor(sr, ch) };
}

// Android: PCM goes to the native side as base64 16-bit chunks, AAC frames come back.
async function encodeAndroid(channels, sr, kbps, onProgress) {
  const A = window.MixerrrAndroid, ch = channels.length, n = channels[0].length;
  if (!A.aacBegin(sr, ch, kbps * 1000)) throw new Error('this phone has no AAC encoder');
  const frames = [];
  const take = (s) => {
    if (!s) return;
    for (const f of s.split(',')) if (f) frames.push(Uint8Array.from(atob(f), (c) => c.charCodeAt(0)));
  };
  const STEP = 1024 * 32;
  const pcm = new Uint8Array(STEP * ch * 2);
  for (let i = 0; i < n; i += STEP) {
    const m = Math.min(STEP, n - i);
    let o = 0;
    for (let k = 0; k < m; k++) {
      for (let c = 0; c < ch; c++) {
        let v = Math.round(channels[c][i + k] * 32767);
        v = v > 32767 ? 32767 : v < -32768 ? -32768 : v;
        pcm[o++] = v & 255;
        pcm[o++] = (v >> 8) & 255;
      }
    }
    let bin = '';
    for (let j = 0; j < o; j += 0x8000) bin += String.fromCharCode.apply(null, pcm.subarray(j, Math.min(o, j + 0x8000)));
    take(A.aacEncode(btoa(bin)));
    onProgress?.(i / n);
    await tick();
  }
  take(A.aacEnd());
  const cfg = A.aacConfig();
  const asc = cfg ? Uint8Array.from(atob(cfg), (c) => c.charCodeAt(0)) : ascFor(sr, ch);
  return { frames, asc };
}

export async function encodeM4a(channels, sr, { kbps = 256, meta = null, onProgress = null } = {}) {
  const how = await aacSupport();
  if (!how) throw new Error('M4A is not available on this device');
  const { frames, asc } = how === 'webcodecs' ? await encodeWebCodecs(channels, sr, kbps, onProgress) : await encodeAndroid(channels, sr, kbps, onProgress);
  return muxM4a({ frames, asc, sr, ch: channels.length, kbps, meta, samples: channels[0].length });
}

// ---- MP4 boxes ----

const cat = (parts) => {
  const n = parts.reduce((s, p) => s + p.length, 0);
  const o = new Uint8Array(n);
  let i = 0;
  for (const p of parts) o.set(p, i), (i += p.length);
  return o;
};
function box(type, ...parts) {
  const body = cat(parts);
  return new Bytes(body.length + 8).u32(body.length + 8).ascii(type).bytes(body).out();
}
const fullBox = (type, version, flags, ...parts) => box(type, new Bytes(4).u8(version).u24(flags).out(), ...parts);
const B = () => new Bytes(64);
const MATRIX = () => {
  const b = B();
  for (const v of [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000]) b.u32(v);
  return b.out();
};
const desc = (tag, payload) => cat([Uint8Array.from([tag, 0x80, 0x80, 0x80, payload.length]), payload]);

function ilst(meta) {
  const items = [];
  const text = (key, v) => {
    if (v === undefined || v === null || String(v).trim() === '') return;
    items.push(box(key, box('data', B().u32(1).u32(0).out(), utf8(String(v)))));
  };
  text('\xa9nam', meta.title);
  text('\xa9ART', meta.artist);
  text('\xa9alb', meta.album);
  text('\xa9day', meta.year);
  text('\xa9gen', meta.genre);
  text('\xa9cmt', meta.comment);
  text('\xa9too', ENCODER);
  if (meta.bpm) items.push(box('tmpo', box('data', B().u32(21).u32(0).u16(Math.round(meta.bpm)).out())));
  if (meta.cover) items.push(box('covr', box('data', B().u32(meta.cover.mime === 'image/png' ? 14 : 13).u32(0).out(), meta.cover.data)));
  const hdlr = fullBox('hdlr', 0, 0, B().u32(0).ascii('mdir').ascii('appl').u32(0).u32(0).u8(0).out());
  return box('udta', fullBox('meta', 0, 0, hdlr, box('ilst', ...items)));
}

export function muxM4a({ frames, asc, sr, ch, kbps, meta, samples }) {
  const n = frames.length;
  const duration = samples ?? n * 1024;
  const maxFrame = frames.reduce((m, f) => Math.max(m, f.length), 0);
  const avg = Math.round((frames.reduce((s, f) => s + f.length, 0) * 8 * sr) / Math.max(1, n * 1024));
  const now = Math.floor(Date.now() / 1000) + 2082844800;

  const ftyp = box('ftyp', B().ascii('M4A ').u32(0x200).ascii('M4A ').ascii('isom').ascii('iso2').ascii('mp41').out());

  const moovFor = (offset) => {
    const mvhd = fullBox('mvhd', 0, 0, B().u32(now).u32(now).u32(sr).u32(duration).u32(0x10000).u16(0x100).u16(0).u32(0).u32(0).out(), MATRIX(), new Uint8Array(24), B().u32(2).out());
    const tkhd = fullBox('tkhd', 0, 7, B().u32(now).u32(now).u32(1).u32(0).u32(duration).u32(0).u32(0).u16(0).u16(0).u16(0x100).u16(0).out(), MATRIX(), B().u32(0).u32(0).out());
    const mdhd = fullBox('mdhd', 0, 0, B().u32(now).u32(now).u32(sr).u32(duration).u16(0x55c4).u16(0).out());
    const hdlr = fullBox('hdlr', 0, 0, B().u32(0).ascii('soun').u32(0).u32(0).u32(0).ascii('SoundHandler').u8(0).out());
    const smhd = fullBox('smhd', 0, 0, B().u16(0).u16(0).out());
    const dinf = box('dinf', fullBox('dref', 0, 0, B().u32(1).out(), fullBox('url ', 0, 1)));
    const es = desc(3, cat([
      B().u16(1).u8(0).out(),
      desc(4, cat([B().u8(0x40).u8(0x15).u24(maxFrame).u32(Math.max(avg, kbps * 1000)).u32(avg).out(), desc(5, asc)])),
      desc(6, Uint8Array.from([2])),
    ]));
    const mp4a = box('mp4a', B().u32(0).u16(0).u16(1).u32(0).u32(0).u16(ch).u16(16).u16(0).u16(0).u32(sr * 65536).out(), fullBox('esds', 0, 0, es));
    const stsd = fullBox('stsd', 0, 0, B().u32(1).out(), mp4a);
    const stts = fullBox('stts', 0, 0, B().u32(1).u32(n).u32(1024).out());
    const stsc = fullBox('stsc', 0, 0, B().u32(1).u32(1).u32(n).u32(1).out());
    const sz = new Bytes(8 + 4 * n).u32(0).u32(n);
    for (const f of frames) sz.u32(f.length);
    const stsz = fullBox('stsz', 0, 0, sz.out());
    const stco = fullBox('stco', 0, 0, B().u32(1).u32(offset).out());
    const stbl = box('stbl', stsd, stts, stsc, stsz, stco);
    const trak = box('trak', tkhd, box('mdia', mdhd, hdlr, box('minf', smhd, dinf, stbl)));
    return box('moov', mvhd, trak, ...(meta ? [ilst(meta)] : []));
  };

  const probe = moovFor(0);
  const moov = moovFor(ftyp.length + probe.length + 8);
  const data = cat(frames);
  const mdatHead = new Bytes(8).u32(data.length + 8).ascii('mdat').out();
  return cat([ftyp, moov, mdatHead, data]);
}
