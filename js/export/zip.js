// Minimal ZIP: write (stored, no compression; audio is already compressed or lossless) and
// read (stored or deflated, using the browser's DecompressionStream).

import { Bytes, crc32, utf8 } from './bytes.js';

/** files: [{ name, data: Uint8Array }] → Uint8Array */
export function zip(files) {
  const out = new Bytes(files.reduce((s, f) => s + f.data.length + 100 + f.name.length * 2, 22));
  const central = new Bytes();
  const d = new Date();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const f of files) {
    const name = utf8(f.name), crc = crc32(f.data), at = out.n;
    out.u32(0x04034b50, true).u16(20, true).u16(0x800, true).u16(0, true).u16(time, true).u16(date, true);
    out.u32(crc, true).u32(f.data.length, true).u32(f.data.length, true).u16(name.length, true).u16(0, true).bytes(name).bytes(f.data);
    central.u32(0x02014b50, true).u16(20, true).u16(20, true).u16(0x800, true).u16(0, true).u16(time, true).u16(date, true);
    central.u32(crc, true).u32(f.data.length, true).u32(f.data.length, true).u16(name.length, true).u16(0, true).u16(0, true);
    central.u16(0, true).u16(0, true).u32(0, true).u32(at, true).bytes(name);
  }
  const cdAt = out.n, cd = central.out();
  out.bytes(cd);
  out.u32(0x06054b50, true).u16(0, true).u16(0, true).u16(files.length, true).u16(files.length, true);
  out.u32(cd.length, true).u32(cdAt, true).u16(0, true);
  return out.out();
}

/** Uint8Array → Promise<Map<name, Uint8Array>> */
export async function unzip(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let e = b.length - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip file');
  const count = v.getUint16(e + 10, true);
  let p = v.getUint32(e + 16, true);
  const files = new Map();
  const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('bad zip directory');
    const method = v.getUint16(p + 10, true);
    const csize = v.getUint32(p + 20, true);
    const nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(b.subarray(p + 46, p + 46 + nlen));
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const raw = b.subarray(start, start + csize);
    if (method === 0) files.set(name, raw);
    else if (method === 8) {
      const s = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      files.set(name, new Uint8Array(await new Response(s).arrayBuffer()));
    }
    p += 46 + nlen + xlen + clen;
  }
  return files;
}
