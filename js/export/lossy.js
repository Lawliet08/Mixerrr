// MP3 (LAME) and Ogg Vorbis via WebAssembly, with song details written in.
// The LAME / libvorbis build is ~780 KB, so it's loaded the first time someone exports, not at startup.
const encoders = () => import('../vendor/wasm-media-encoders.js');
import { Bytes, crcOgg, tick } from './bytes.js';
import { id3, vorbisComments } from './tags.js';

async function run(enc, channels, onProgress) {
  const parts = [];
  let size = 0;
  const n = channels[0].length, CH = 1152 * 64;
  for (let i = 0; i < n; i += CH) {
    const out = enc.encode(channels.map((x) => x.subarray(i, Math.min(n, i + CH))));
    if (out.length) parts.push(out.slice()), (size += out.length);
    if ((i / CH) % 8 === 7) {
      onProgress?.(i / n);
      await tick();
    }
  }
  const last = enc.finalize();
  if (last.length) parts.push(last.slice()), (size += last.length);
  const all = new Uint8Array(size);
  let o = 0;
  for (const p of parts) all.set(p, o), (o += p.length);
  onProgress?.(1);
  return all;
}

export const MP3_RATES = [44100, 48000];

export async function encodeMp3(channels, sr, { kbps = 320, meta = null, onProgress = null } = {}) {
  const enc = await (await encoders()).createMp3Encoder();
  enc.configure({ sampleRate: sr, channels: channels.length, bitrate: kbps });
  const audio = gapless(await run(enc, channels, onProgress), channels[0].length);
  if (!meta) return audio;
  const tag = id3(meta);
  const out = new Uint8Array(tag.length + audio.length);
  out.set(tag, 0);
  out.set(audio, tag.length);
  return out;
}

// ---- gapless MP3: a LAME "Info" frame telling players to trim the encoder delay ----

const ENC_DELAY = 576; // LAME's delay; decoders add their own 529 on top
const MP3_KBPS = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MP3_SR = [44100, 48000, 32000];

function crc16Lame(b, n) {
  let crc = 0;
  for (let i = 0; i < n; i++) {
    crc ^= b[i];
    for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
  }
  return crc;
}

export function gapless(mp3, samples) {
  // walk MPEG-1 Layer III frames
  const sizes = [];
  let o = 0, first = null;
  while (o + 4 <= mp3.length) {
    if (mp3[o] !== 0xff || (mp3[o + 1] & 0xfe) !== 0xfa) return mp3; // not plain MPEG-1 L3: leave as is
    const br = MP3_KBPS[mp3[o + 2] >> 4], sr = MP3_SR[(mp3[o + 2] >> 2) & 3], pad = (mp3[o + 2] >> 1) & 1;
    if (!br || !sr) return mp3;
    const len = Math.floor((144000 * br) / sr) + pad;
    first ||= { o, br, sr, mono: (mp3[o + 3] >> 6) === 3 };
    sizes.push(len);
    o += len;
  }
  if (!first || o !== mp3.length) return mp3;
  const frames = sizes.length;
  const len = Math.floor((144000 * first.br) / first.sr);
  const f = new Uint8Array(len);
  f.set(mp3.subarray(0, 4));
  f[1] |= 1; // no CRC
  f[2] &= ~2; // no padding
  const side = first.mono ? 17 : 32;
  let p = 4 + side;
  const put = (s) => {
    for (const c of s) f[p++] = c.charCodeAt(0);
  };
  const u32 = (v) => {
    f[p++] = (v >>> 24) & 255, (f[p++] = (v >>> 16) & 255), (f[p++] = (v >>> 8) & 255), (f[p++] = v & 255);
  };
  const total = mp3.length + len;
  put('Info');
  u32(0x0f); // frames, bytes, TOC, quality
  u32(frames);
  u32(total);
  for (let i = 0; i < 100; i++) f[p++] = Math.min(255, Math.floor((i / 100) * 256)); // CBR: linear TOC
  u32(50);
  // LAME extension
  put('LAME3.100');
  f[p++] = 0x01; // revision 0, CBR
  f[p++] = 0; // lowpass unknown
  p += 8; // ReplayGain: none
  f[p++] = 0; // flags / ATH
  f[p++] = Math.min(255, first.br);
  const padding = Math.max(0, frames * 1152 - ENC_DELAY - samples);
  const d = Math.min(4095, ENC_DELAY), q = Math.min(4095, padding);
  f[p++] = d >> 4;
  f[p++] = ((d & 15) << 4) | (q >> 8);
  f[p++] = q & 255;
  f[p++] = 0; // misc
  f[p++] = 0; // MP3 gain
  p += 2; // preset / surround
  u32(total); // music length
  const mc = crc16Lame(mp3, mp3.length); // music CRC
  f[p++] = mc >> 8, (f[p++] = mc & 255);
  const tc = crc16Lame(f, p); // tag CRC over everything before it
  f[p++] = tc >> 8, (f[p++] = tc & 255);
  const out = new Uint8Array(total);
  out.set(f, 0);
  out.set(mp3, len);
  return out;
}

// quality: Vorbis VBR quality 0–10 (5 ≈ 160 kbps, 8 ≈ 256 kbps, 10 ≈ 500 kbps).
export async function encodeOgg(channels, sr, { quality = 6, meta = null, onProgress = null } = {}) {
  const enc = await (await encoders()).createOggEncoder();
  enc.configure({ sampleRate: sr, channels: channels.length, vbrQuality: quality });
  const ogg = await run(enc, channels, onProgress);
  return meta ? retagOgg(ogg, meta) : ogg;
}

// ---- Ogg page surgery: swap the Vorbis comment header for one with our tags ----

function parsePages(b) {
  const pages = [];
  let o = 0;
  while (o + 27 <= b.length) {
    if (b[o] !== 0x4f || b[o + 1] !== 0x67 || b[o + 2] !== 0x67 || b[o + 3] !== 0x53) return null;
    const nseg = b[o + 26];
    const segs = b.subarray(o + 27, o + 27 + nseg);
    let len = 0;
    for (const s of segs) len += s;
    const start = o + 27 + nseg;
    pages.push({ at: o, flags: b[o + 5], granule: b.subarray(o + 6, o + 14), serial: b.subarray(o + 14, o + 18), segs, data: b.subarray(start, start + len) });
    o = start + len;
  }
  return o === b.length ? pages : null;
}

function writePage(out, { flags, granule, serial, seq, segs, data }) {
  const p = new Bytes(27 + segs.length + data.length).ascii('OggS').u8(0).u8(flags).bytes(granule).bytes(serial).u32(seq, true).u32(0).u8(segs.length).bytes(segs).bytes(data);
  const page = p.out();
  const crc = crcOgg(page);
  page[22] = crc & 255;
  page[23] = (crc >>> 8) & 255;
  page[24] = (crc >>> 16) & 255;
  page[25] = (crc >>> 24) & 255;
  out.bytes(page);
}

function packPages(out, packets, serial, seq, firstFlags) {
  const ZERO = new Uint8Array(8);
  let segs = [], data = [], flags = firstFlags, ended = false;
  const flush = (cont) => {
    writePage(out, { flags, granule: ZERO, serial, seq: seq++, segs: Uint8Array.from(segs), data: concat(data) });
    flags = cont ? 1 : 0;
    segs = [];
    data = [];
    ended = false;
  };
  for (const pk of packets) {
    let off = 0;
    for (;;) {
      const take = Math.min(255, pk.length - off);
      segs.push(take);
      data.push(pk.subarray(off, off + take));
      off += take;
      const done = take < 255;
      if (segs.length === 255) flush(!done);
      if (done) break;
    }
    ended = true;
  }
  if (segs.length || ended) flush(false);
  return seq;
}

function concat(list) {
  const n = list.reduce((s, x) => s + x.length, 0);
  const o = new Uint8Array(n);
  let i = 0;
  for (const x of list) o.set(x, i), (i += x.length);
  return o;
}

export function retagOgg(b, meta) {
  const pages = parsePages(b);
  if (!pages) return b;
  // gather the three Vorbis header packets
  const packets = [];
  let cur = [], pi = 0, endPage = -1;
  for (; pi < pages.length && packets.length < 3; pi++) {
    const { segs, data } = pages[pi];
    let o = 0;
    for (let s = 0; s < segs.length; s++) {
      cur.push(data.subarray(o, o + segs[s]));
      o += segs[s];
      if (segs[s] < 255) {
        packets.push(concat(cur));
        cur = [];
        if (packets.length === 3) {
          if (s !== segs.length - 1) return b; // audio shares the page; leave the file as it is
          endPage = pi;
          break;
        }
      }
    }
  }
  if (endPage < 0 || packets[1][0] !== 3) return b;
  const comment = concat([Uint8Array.from([3, 0x76, 0x6f, 0x72, 0x62, 0x69, 0x73]), vorbisComments(meta, { framing: true, picture: true })]);
  const serial = pages[0].serial;
  const out = new Bytes(b.length + comment.length + 4096);
  let seq = packPages(out, [packets[0]], serial, 0, 2);
  seq = packPages(out, [comment, packets[2]], serial, seq, 0);
  for (let i = endPage + 1; i < pages.length; i++) {
    const p = pages[i];
    writePage(out, { flags: p.flags, granule: p.granule, serial, seq: seq++, segs: p.segs, data: p.data });
  }
  return out.out();
}
