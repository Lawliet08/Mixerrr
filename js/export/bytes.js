// Small binary helpers shared by the file writers: a growable byte buffer, a bit writer,
// checksums and sample quantization.

export class Bytes {
  constructor(cap = 1 << 16) {
    this.b = new Uint8Array(cap);
    this.n = 0;
  }
  need(k) {
    if (this.n + k <= this.b.length) return;
    let m = this.b.length * 2;
    while (m < this.n + k) m *= 2;
    const nb = new Uint8Array(m);
    nb.set(this.b.subarray(0, this.n));
    this.b = nb;
  }
  u8(v) {
    this.need(1);
    this.b[this.n++] = v & 255;
    return this;
  }
  u16(v, le = false) {
    this.need(2);
    if (le) (this.b[this.n++] = v & 255), (this.b[this.n++] = (v >>> 8) & 255);
    else (this.b[this.n++] = (v >>> 8) & 255), (this.b[this.n++] = v & 255);
    return this;
  }
  u24(v) {
    this.need(3);
    this.b[this.n++] = (v >>> 16) & 255;
    this.b[this.n++] = (v >>> 8) & 255;
    this.b[this.n++] = v & 255;
    return this;
  }
  u32(v, le = false) {
    this.need(4);
    v >>>= 0;
    if (le) for (let i = 0; i < 4; i++) this.b[this.n++] = (v >>> (8 * i)) & 255;
    else for (let i = 3; i >= 0; i--) this.b[this.n++] = (v >>> (8 * i)) & 255;
    return this;
  }
  u64(v, le = false) {
    const hi = Math.floor(v / 4294967296), lo = v >>> 0;
    return le ? this.u32(lo, true).u32(hi, true) : this.u32(hi).u32(lo);
  }
  bytes(a) {
    this.need(a.length);
    this.b.set(a, this.n);
    this.n += a.length;
    return this;
  }
  ascii(s) {
    this.need(s.length);
    for (let i = 0; i < s.length; i++) this.b[this.n++] = s.charCodeAt(i) & 255;
    return this;
  }
  utf8(s) {
    return this.bytes(utf8(s));
  }
  // Patch a big-endian u32 at position p.
  set32(p, v, le = false) {
    v >>>= 0;
    for (let i = 0; i < 4; i++) this.b[p + i] = (v >>> (le ? 8 * i : 8 * (3 - i))) & 255;
  }
  out() {
    return this.b.slice(0, this.n);
  }
}

const enc = new TextEncoder();
export const utf8 = (s) => enc.encode(s || '');

export class BitWriter {
  constructor(cap = 1 << 16) {
    this.b = new Uint8Array(cap);
    this.n = 0;
    this.acc = 0;
    this.nb = 0;
  }
  need(k) {
    if (this.n + k <= this.b.length) return;
    let m = this.b.length * 2;
    while (m < this.n + k) m *= 2;
    const nb = new Uint8Array(m);
    nb.set(this.b.subarray(0, this.n));
    this.b = nb;
  }
  // Write the low n bits of the non-negative integer v (any n up to 53).
  w(v, n) {
    if (n > 16) {
      this.w(Math.floor(v / 65536), n - 16);
      v %= 65536;
      n = 16;
    }
    if (n === 0) return;
    this.acc = (this.acc << n) | v;
    this.nb += n;
    if (this.nb >= 8) {
      this.need(4);
      while (this.nb >= 8) {
        this.nb -= 8;
        this.b[this.n++] = (this.acc >>> this.nb) & 255;
      }
      this.acc &= (1 << this.nb) - 1;
    }
  }
  s(v, n) {
    this.w(v < 0 ? v + 2 ** n : v, n);
  }
  zeros(q) {
    while (q >= 16) this.w(0, 16), (q -= 16);
    if (q) this.w(0, q);
  }
  rice(u, k) {
    const q = k ? Math.floor(u / (1 << k)) : u;
    this.zeros(q);
    this.w(1, 1);
    if (k) this.w(u - q * (1 << k), k);
  }
  align() {
    if (this.nb) this.w(0, 8 - this.nb);
  }
  out() {
    return this.b.slice(0, this.n);
  }
}

// ---- checksums ----

const CRC32 = new Int32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC32[i] = c;
}
export function crc32(data, crc = 0) {
  crc = ~crc;
  for (let i = 0; i < data.length; i++) crc = CRC32[(crc ^ data[i]) & 255] ^ (crc >>> 8);
  return ~crc >>> 0;
}

const CRC8 = new Uint8Array(256), CRC16 = new Uint16Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 255 : (c << 1) & 255;
  CRC8[i] = c;
  let d = i << 8;
  for (let k = 0; k < 8; k++) d = d & 0x8000 ? ((d << 1) ^ 0x8005) & 0xffff : (d << 1) & 0xffff;
  CRC16[i] = d;
}
export function crc8(b, from, to) {
  let c = 0;
  for (let i = from; i < to; i++) c = CRC8[c ^ b[i]];
  return c;
}
export function crc16(b, from, to) {
  let c = 0;
  for (let i = from; i < to; i++) c = ((c << 8) & 0xffff) ^ CRC16[(c >>> 8) ^ b[i]];
  return c;
}

// Ogg page CRC (polynomial 0x04c11db7, not reflected).
const CRCOGG = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i << 24;
  for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1;
  CRCOGG[i] = c >>> 0;
}
export function crcOgg(b) {
  let c = 0;
  for (let i = 0; i < b.length; i++) c = ((c << 8) ^ CRCOGG[((c >>> 24) ^ b[i]) & 255]) >>> 0;
  return c;
}

// Incremental MD5 (FLAC stores the MD5 of the decoded samples).
const MD5K = new Int32Array(64), MD5S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
for (let i = 0; i < 64; i++) MD5K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;
export class MD5 {
  constructor() {
    this.h = new Int32Array([0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476]);
    this.buf = new Uint8Array(64);
    this.bn = 0;
    this.len = 0;
    this.x = new Int32Array(16);
  }
  block(b, o) {
    const x = this.x;
    for (let i = 0; i < 16; i++) x[i] = b[o + 4 * i] | (b[o + 4 * i + 1] << 8) | (b[o + 4 * i + 2] << 16) | (b[o + 4 * i + 3] << 24);
    let [a, bb, c, d] = this.h;
    for (let i = 0; i < 64; i++) {
      let f, g;
      if (i < 16) (f = (bb & c) | (~bb & d)), (g = i);
      else if (i < 32) (f = (d & bb) | (~d & c)), (g = (5 * i + 1) & 15);
      else if (i < 48) (f = bb ^ c ^ d), (g = (3 * i + 5) & 15);
      else (f = c ^ (bb | ~d)), (g = (7 * i) & 15);
      const t = d;
      d = c;
      c = bb;
      const s = MD5S[(i >> 4) * 4 + (i & 3)];
      const sum = (a + f + MD5K[i] + x[g]) | 0;
      bb = (bb + ((sum << s) | (sum >>> (32 - s)))) | 0;
      a = t;
    }
    this.h[0] += a;
    this.h[1] += bb;
    this.h[2] += c;
    this.h[3] += d;
  }
  update(data) {
    this.len += data.length;
    let i = 0;
    if (this.bn) {
      while (this.bn < 64 && i < data.length) this.buf[this.bn++] = data[i++];
      if (this.bn < 64) return;
      this.block(this.buf, 0);
      this.bn = 0;
    }
    for (; i + 64 <= data.length; i += 64) this.block(data, i);
    while (i < data.length) this.buf[this.bn++] = data[i++];
  }
  digest() {
    const bits = this.len * 8;
    const pad = new Uint8Array(((this.bn < 56 ? 56 : 120) - this.bn) + 8);
    pad[0] = 0x80;
    const v = new DataView(pad.buffer);
    v.setUint32(pad.length - 8, bits >>> 0, true);
    v.setUint32(pad.length - 4, Math.floor(bits / 4294967296), true);
    this.update(pad);
    const out = new Uint8Array(16);
    for (let i = 0; i < 4; i++) for (let k = 0; k < 4; k++) out[4 * i + k] = (this.h[i] >>> (8 * k)) & 255;
    return out;
  }
}

// ---- samples ----

// Float [-1, 1] → signed integers. 16-bit output gets TPDF dither with a fixed seed, so the dither
// adds no randomness of its own: the same rendered mix always gives the same samples. (Two renders
// of a song can still differ by a step in a few samples: the browser's audio engine isn't bit-exact.)
export function quantize(x, bits, dither = bits <= 16) {
  const out = new Int32Array(x.length);
  const max = 2 ** (bits - 1) - 1, min = -max - 1, scale = 2 ** (bits - 1);
  let s = 0x9e3779b9;
  const rnd = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = 0; i < x.length; i++) {
    let v = x[i] * scale + (dither ? rnd() - rnd() : 0);
    v = Math.round(v);
    out[i] = v > max ? max : v < min ? min : v;
  }
  return out;
}

// Let the event loop breathe during long encodes.
export const tick = () => new Promise((r) => setTimeout(r, 0));
