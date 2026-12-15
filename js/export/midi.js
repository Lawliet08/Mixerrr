// Standard MIDI files: write a project's instrument and drum parts, and read .mid files back
// as notes. Positions in projects are beats, so MIDI ticks map straight onto them.

import { Bytes } from './bytes.js';
import { clipNotes } from '../state.js';

export const PPQ = 480;
export const DRUM_NOTES = [36, 38, 39, 42, 46, 45, 50, 37, 49, 51]; // our pads → GM drum notes
// GM programs for the analog synths that have no sample set
const SYNTH_GM = { bass: 38, subbass: 38, pluck: 84, lead: 81, pad: 89 };

function vlq(b, v) {
  const bytes = [v & 0x7f];
  while ((v >>= 7)) bytes.unshift((v & 0x7f) | 0x80);
  for (const x of bytes) b.u8(x);
}

function chunk(type, body) {
  return new Bytes(body.length + 8).ascii(type).u32(body.length).bytes(body).out();
}

function trackChunk(events) {
  // events: [tick, order, bytes[]]; order keeps note-offs before note-ons on the same tick
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const b = new Bytes();
  let last = 0;
  for (const [t, , data] of events) {
    vlq(b, t - last);
    last = t;
    for (const x of data) b.u8(x);
  }
  vlq(b, 0);
  b.u8(0xff).u8(0x2f).u8(0);
  return chunk('MTrk', b.out());
}

const meta = (type, bytes) => [0xff, type, ...vlqBytes(bytes.length), ...bytes];
const vlqBytes = (v) => {
  const b = new Bytes(8);
  vlq(b, v);
  return [...b.out()];
};
const text = (s) => [...new TextEncoder().encode(s || '')];

/**
 * project → Uint8Array (.mid, format 1).
 * gmOf(instrumentId) → [bank, program] | null; kitGmOf(kitId) → program | null.
 * Only instrument and drum tracks are written (MIDI can't hold recorded audio).
 */
export function writeMidi(project, { gmOf = () => null, kitGmOf = () => null, kitOf = () => null, from = 0, to = Infinity } = {}) {
  const anySolo = project.tracks.some((t) => t.solo);
  const tracks = project.tracks.filter((t) => t.kind !== 'audio' && t.clips.length && !t.mute && (!anySolo || t.solo));
  const chunks = [];
  const us = Math.round(6e7 / project.bpm);
  chunks.push(
    trackChunk([
      [0, 0, meta(0x03, text(project.name))],
      [0, 0, meta(0x51, [(us >> 16) & 255, (us >> 8) & 255, us & 255])],
      [0, 0, meta(0x58, [project.beatsPerBar || 4, 2, 24, 8])],
    ]),
  );

  let nextCh = 0;
  const written = [];
  for (const t of tracks) {
    const drums = t.kind === 'drums';
    let ch;
    if (drums) ch = 9;
    else {
      if (nextCh === 9) nextCh++;
      ch = nextCh % 16 === 9 ? 10 : nextCh % 16;
      nextCh++;
    }
    const ev = [[0, 0, meta(0x03, text(t.name))]];
    if (drums) {
      const p = kitGmOf(kitOf(t));
      if (p != null) ev.push([0, 0, [0xc0 | ch, p & 127]]);
    } else {
      const [bank, prog] = gmOf(t.instrument) || [0, SYNTH_GM[t.instrument] ?? 0];
      ev.push([0, 0, [0xb0 | ch, 0, bank & 127]], [0, 0, [0xb0 | ch, 32, 0]], [0, 0, [0xc0 | ch, prog & 127]]);
    }
    ev.push([0, 0, [0xb0 | ch, 7, Math.max(0, Math.min(127, Math.round((t.volume ?? 0.8) * 127)))]]);
    ev.push([0, 0, [0xb0 | ch, 10, Math.max(0, Math.min(127, Math.round(64 + (t.pan || 0) * 63)))]]);
    let count = 0;
    for (const c of t.clips) {
      for (const n of clipNotes(c, 0, c.length)) {
        const at = c.start + n.x;
        if (at < from || at >= to) continue;
        const end = Math.min(at + n.d, to);
        const key = drums ? DRUM_NOTES[n.p] : n.p;
        if (key == null || key < 0 || key > 127) continue;
        const vel = Math.max(1, Math.min(127, Math.round((n.v ?? 0.8) * 127)));
        const t0 = Math.round((at - from) * PPQ), t1 = Math.max(t0 + 1, Math.round((end - from) * PPQ));
        ev.push([t0, 2, [0x90 | ch, key, vel]], [t1, 1, [0x80 | ch, key, 0]]);
        count++;
      }
    }
    if (count) chunks.push(trackChunk(ev)), written.push(t.name);
  }
  const head = new Bytes(14).ascii('MThd').u32(6).u16(1).u16(chunks.length).u16(PPQ).out();
  const out = new Uint8Array(head.length + chunks.reduce((s, c) => s + c.length, 0));
  let o = 0;
  for (const c of [head, ...chunks]) out.set(c, o), (o += c.length);
  return { bytes: out, tracks: written };
}

/**
 * .mid bytes → { bpm, beatsPerBar, parts: [{ name, channel, bank, program, drums, notes: [{t, d, p, v}] }] }
 * (t, d in beats; v 0–1). Drum parts keep GM drum note numbers in p.
 */
export function readMidi(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const str = (o) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  if (str(0) !== 'MThd') throw new Error('not a MIDI file');
  const hl = v.getUint32(4);
  const ntr = v.getUint16(10), div = v.getUint16(12);
  const ppq = div & 0x8000 ? 480 : div || 480;
  let o = 8 + hl;
  let bpm = null, bpb = null;
  const parts = new Map();
  for (let ti = 0; ti < ntr && o + 8 <= bytes.length; ti++) {
    if (str(o) !== 'MTrk') {
      o += 8 + v.getUint32(o + 4);
      ti--;
      continue;
    }
    const end = o + 8 + v.getUint32(o + 4);
    let p = o + 8, tick = 0, status = 0, name = '';
    const prog = new Array(16).fill(0), bank = new Array(16).fill(0);
    const open = new Map();
    const rd = () => {
      let x = 0, b;
      do {
        b = bytes[p++];
        x = (x << 7) | (b & 0x7f);
      } while (b & 0x80 && p < end);
      return x;
    };
    const part = (ch) => {
      const k = ti * 16 + ch;
      if (!parts.has(k)) parts.set(k, { name: '', channel: ch, bank: 0, program: 0, drums: ch === 9, notes: [], order: k });
      return parts.get(k);
    };
    while (p < end) {
      tick += rd();
      let s = bytes[p];
      if (s & 0x80) p++;
      else s = status;
      if (s === 0xff) {
        const type = bytes[p++];
        const len = rd();
        if (type === 0x03 && !name) name = new TextDecoder().decode(bytes.subarray(p, p + len)).trim();
        if (type === 0x51 && bpm == null) bpm = 6e7 / ((bytes[p] << 16) | (bytes[p + 1] << 8) | bytes[p + 2]);
        if (type === 0x58 && bpb == null) bpb = bytes[p];
        p += len;
        if (type === 0x2f) break;
        continue;
      }
      if (s === 0xf0 || s === 0xf7) {
        p += rd();
        continue;
      }
      status = s;
      const type = s & 0xf0, ch = s & 15;
      const a = bytes[p++], b = type === 0xc0 || type === 0xd0 ? 0 : bytes[p++];
      if (type === 0x90 && b > 0) {
        const pt = part(ch);
        pt.program = prog[ch];
        pt.bank = bank[ch];
        const k = ch * 128 + a;
        if (!open.has(k)) open.set(k, []);
        open.get(k).push({ tick, v: b / 127, pt });
      } else if (type === 0x80 || (type === 0x90 && b === 0)) {
        const q = open.get(ch * 128 + a);
        const on = q?.shift();
        if (on) on.pt.notes.push({ t: on.tick / ppq, d: Math.max(1 / 32, (tick - on.tick) / ppq), p: a, v: Math.round(on.v * 100) / 100 });
      } else if (type === 0xc0) prog[ch] = a;
      else if (type === 0xb0 && a === 0) bank[ch] = b;
    }
    // notes never switched off: give them a beat
    for (const q of open.values()) for (const on of q) on.pt.notes.push({ t: on.tick / ppq, d: 1, p: 0, v: on.v, bad: true });
    for (const pt of parts.values()) if (pt.order >> 4 === ti) pt.name ||= name;
    o = end;
  }
  const list = [...parts.values()]
    .map((pt) => ({ ...pt, notes: pt.notes.filter((n) => !n.bad).sort((a, b) => a.t - b.t) }))
    .filter((pt) => pt.notes.length)
    .sort((a, b) => a.order - b.order);
  return { bpm: bpm ? Math.round(bpm * 10) / 10 : null, beatsPerBar: bpb, parts: list };
}

// GM drum note → our pad index (closest sounding pad).
export function padForDrumNote(n) {
  const map = { 35: 0, 36: 0, 37: 7, 38: 1, 40: 1, 39: 2, 42: 3, 44: 3, 46: 4, 41: 5, 43: 5, 45: 5, 47: 6, 48: 6, 50: 6, 49: 8, 52: 8, 55: 8, 57: 8, 51: 9, 53: 9, 59: 9, 54: 3, 56: 7, 69: 3, 70: 3, 75: 7, 76: 7, 77: 7 };
  return map[n] ?? null;
}
