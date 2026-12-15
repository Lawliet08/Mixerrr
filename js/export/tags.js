// Song details (title, artist, cover art…) in the forms each file format stores them.
// meta = { title, artist, album, year, genre, comment, cover: { mime, data: Uint8Array, width, height } }

import { Bytes, utf8 } from './bytes.js';

export const ENCODER = 'Mixerrr';

const fields = (meta) =>
  [
    ['TITLE', meta.title],
    ['ARTIST', meta.artist],
    ['ALBUM', meta.album],
    ['DATE', meta.year],
    ['GENRE', meta.genre],
    ['COMMENT', meta.comment],
    ['BPM', meta.bpm],
    ['ENCODER', ENCODER],
  ].filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '');

// FLAC METADATA_BLOCK_PICTURE body (also used, base64'd, in Ogg Vorbis comments).
export function pictureBody(cover) {
  const b = new Bytes(cover.data.length + 64);
  b.u32(3); // front cover
  b.u32(cover.mime.length).ascii(cover.mime);
  b.u32(0); // no description
  b.u32(cover.width || 0).u32(cover.height || 0).u32(24).u32(0);
  b.u32(cover.data.length).bytes(cover.data);
  return b.out();
}

// Vorbis comment block body (FLAC VORBIS_COMMENT, Ogg comment header without the packet prefix).
export function vorbisComments(meta, { framing = false, picture = false } = {}) {
  const list = fields(meta).map(([k, v]) => `${k}=${v}`);
  const b = new Bytes();
  const vendor = utf8(ENCODER);
  b.u32(vendor.length, true).bytes(vendor);
  const pics = picture && meta.cover ? [pictureBody(meta.cover)] : [];
  b.u32(list.length + pics.length, true);
  for (const s of list) {
    const u = utf8(s);
    b.u32(u.length, true).bytes(u);
  }
  for (const p of pics) {
    const s = 'METADATA_BLOCK_PICTURE=' + base64(p);
    b.u32(s.length, true).ascii(s);
  }
  if (framing) b.u8(1);
  return b.out();
}

export function base64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// ID3v2.3 tag for MP3.
export function id3(meta) {
  const frames = new Bytes();
  const frame = (id, body) => {
    frames.ascii(id).u32(body.length).u16(0).bytes(body);
  };
  const text = (s) => {
    s = String(s);
    if (/^[\x20-\x7e]*$/.test(s)) return new Bytes().u8(0).ascii(s).out();
    const b = new Bytes().u8(1).u8(0xff).u8(0xfe);
    for (let i = 0; i < s.length; i++) b.u16(s.charCodeAt(i), true);
    return b.out();
  };
  const map = { TITLE: 'TIT2', ARTIST: 'TPE1', ALBUM: 'TALB', DATE: 'TYER', GENRE: 'TCON', BPM: 'TBPM', ENCODER: 'TSSE' };
  for (const [k, v] of fields(meta)) {
    if (map[k]) frame(map[k], text(k === 'BPM' ? Math.round(v) : v));
    else if (k === 'COMMENT') {
      const t = text(v);
      const desc = t[0] === 0 ? [0] : [0xff, 0xfe, 0, 0]; // empty description in the same encoding
      frame('COMM', new Bytes().u8(t[0]).ascii('eng').bytes(desc).bytes(t.subarray(1)).out());
    }
  }
  if (meta.cover) frame('APIC', new Bytes().u8(0).ascii(meta.cover.mime).u8(0).u8(3).u8(0).bytes(meta.cover.data).out());
  const body = frames.out();
  const size = body.length;
  const h = new Bytes(10 + size).ascii('ID3').u8(3).u8(0).u8(0);
  h.u8((size >>> 21) & 127).u8((size >>> 14) & 127).u8((size >>> 7) & 127).u8(size & 127);
  return h.bytes(body).out();
}

// RIFF LIST/INFO chunk for WAV.
export function riffInfo(meta) {
  const map = { TITLE: 'INAM', ARTIST: 'IART', ALBUM: 'IPRD', DATE: 'ICRD', GENRE: 'IGNR', COMMENT: 'ICMT', ENCODER: 'ISFT' };
  const b = new Bytes().ascii('LIST').u32(0, true).ascii('INFO');
  for (const [k, v] of fields(meta)) {
    if (!map[k]) continue;
    const u = utf8(String(v));
    const len = u.length + 1;
    b.ascii(map[k]).u32(len, true).bytes(u).u8(0);
    if (len & 1) b.u8(0);
  }
  if (b.n === 12) return new Uint8Array(0);
  b.set32(4, b.n - 8, true);
  return b.out();
}
