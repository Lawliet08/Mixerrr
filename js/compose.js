// Auto-accompaniment: pick chords that fit a melody, then write chord, bass and drum parts.
import { NOTE_NAMES } from './analysis/pitch.js';

const MAJOR_CHORDS = [
  { deg: 0, q: 'maj', prior: 0.35 }, { deg: 2, q: 'min', prior: 0.08 }, { deg: 4, q: 'min', prior: 0 },
  { deg: 5, q: 'maj', prior: 0.25 }, { deg: 7, q: 'maj', prior: 0.25 }, { deg: 9, q: 'min', prior: 0.2 },
];
const MINOR_CHORDS = [
  { deg: 0, q: 'min', prior: 0.35 }, { deg: 3, q: 'maj', prior: 0.15 }, { deg: 5, q: 'min', prior: 0.2 },
  { deg: 7, q: 'min', prior: 0.08 }, { deg: 8, q: 'maj', prior: 0.25 }, { deg: 10, q: 'maj', prior: 0.2 },
];
const FALLBACK = { major: [0, 7, 9, 5], minor: [0, 8, 3, 10] };

export function chordPcs(tonic, c) {
  const r = (tonic + c.deg) % 12;
  return c.q === 'maj' ? [r, (r + 4) % 12, (r + 7) % 12] : [r, (r + 3) % 12, (r + 7) % 12];
}
export const chordName = (tonic, c) => NOTE_NAMES[(tonic + c.deg) % 12] + (c.q === 'min' ? 'm' : '');

// melody: [{t, d, p}] in absolute beats
export function pickChords(melody, key, startBeat, bars, bpb = 4) {
  const cands = key.mode === 'minor' ? MINOR_CHORDS : MAJOR_CHORDS;
  const out = [];
  let prev = null;
  for (let i = 0; i < bars; i++) {
    const b0 = startBeat + i * bpb, b1 = b0 + bpb;
    const inBar = melody.filter((n) => n.t < b1 && n.t + n.d > b0);
    let best = null;
    if (!inBar.length) {
      best = cands.find((c) => c.deg === FALLBACK[key.mode][i % 4]);
    } else {
      let bs = -Infinity;
      for (const c of cands) {
        const pcs = chordPcs(key.tonic, c);
        let s = c.prior;
        for (const n of inBar) {
          let w = Math.min(b1, n.t + n.d) - Math.max(b0, n.t);
          const rel = n.t - b0;
          if (rel >= 0 && Math.abs(rel % (bpb / 2)) < 1e-6) w *= 1.5;
          const pc = ((n.p % 12) + 12) % 12;
          if (pcs.includes(pc)) s += w * (pc === pcs[0] ? 1.3 : 1);
          else s -= 0.6 * w;
        }
        if (prev === c) s -= 0.15;
        if (i === bars - 1 && c.deg === 0) s += 0.2;
        if (s > bs) { bs = s; best = c; }
      }
    }
    out.push(best);
    prev = best;
  }
  return out;
}

const avg = (a) => a.reduce((s, v) => s + v, 0) / a.length;

// Close voicing nearest to the previous chord (smooth voice leading).
function voice(pcs, prevCenter) {
  let best = null, bd = Infinity;
  for (let inv = 0; inv < 3; inv++) {
    const order = [...pcs.slice(inv), ...pcs.slice(0, inv)];
    for (let base = 50; base <= 64; base++) {
      if (base % 12 !== order[0]) continue;
      const notes = [base];
      for (let k = 1; k < 3; k++) {
        const prev = notes[k - 1];
        let m = prev + ((order[k] - (prev % 12) + 12) % 12);
        if (m === prev) m += 12;
        notes.push(m);
      }
      const dd = Math.abs(avg(notes) - prevCenter);
      if (dd < bd) { bd = dd; best = notes; }
    }
  }
  return best;
}

export const DRUM_PRESETS = {
  Pop: { 0: [0, 6, 8], 1: [4, 12], 3: [0, 2, 4, 6, 8, 10, 12, 14] },
  Rock: { 0: [0, 8, 10], 1: [4, 12], 3: [0, 2, 4, 6, 8, 10, 12, 14] },
  'Hip-hop': { 0: [0, 7, 10], 1: [4, 12], 3: [0, 2, 4, 6, 8, 10, 12], 4: [14] },
  House: { 0: [0, 4, 8, 12], 2: [4, 12], 4: [2, 6, 10, 14], 3: [1, 3, 5, 7, 9, 11, 13, 15] },
  Trap: { 0: [0, 7, 11], 2: [8], 3: [0, 2, 4, 6, 8, 10, 12, 13, 14, 15] },
  Reggaeton: { 0: [0, 4, 8, 12], 1: [3, 6, 11, 14], 3: [0, 2, 4, 6, 8, 10, 12, 14] },
  Funk: { 0: [0, 3, 10], 1: [4, 12], 7: [7, 9], 3: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] },
  'Half-time': { 0: [0, 10], 1: [8], 3: [0, 2, 4, 6, 8, 10, 12, 14] },
};

// Notes for a preset, repeated to fill loopLen beats.
export function presetNotes(name, loopLen = 4) {
  const pat = DRUM_PRESETS[name];
  if (!pat) return [];
  const notes = [];
  for (let bar = 0; bar * 4 < loopLen; bar++) {
    for (const [p, steps] of Object.entries(pat)) {
      for (const s of steps) {
        const t = bar * 4 + s / 4;
        if (t >= loopLen) continue;
        const ghost = +p === 7 || (+p === 3 && s % 2 === 1);
        notes.push({ t, d: 0.25, p: +p, v: ghost ? 0.55 : s % 4 === 0 ? 0.95 : 0.8 });
      }
    }
  }
  return notes;
}

export function accompany(melody, { key, startBeat = 0, bars = 4, bpb = 4, style = 'pad', bass = true, drums = true, drumStyle = 'Pop' }) {
  const chords = pickChords(melody, key, startBeat, bars, bpb);
  const chordNotes = [], bassNotes = [];
  let center = 60;
  chords.forEach((c, i) => {
    const t0 = i * bpb;
    const pcs = chordPcs(key.tonic, c);
    const v = voice(pcs, center);
    center = avg(v);
    if (style === 'pulse') {
      for (let b = 0; b < bpb; b++) for (const p of v) chordNotes.push({ t: t0 + b, d: 0.9, p, v: b === 0 ? 0.85 : 0.65 });
    } else if (style === 'arp') {
      const seq = [v[0], v[1], v[2], v[0] + 12, v[2], v[1]];
      for (let s = 0; s < bpb * 2; s++) chordNotes.push({ t: t0 + s / 2, d: 0.5, p: seq[s % seq.length], v: s % 2 ? 0.6 : 0.75 });
    } else {
      for (const p of v) chordNotes.push({ t: t0, d: bpb, p, v: 0.7 });
    }
    if (bass) {
      let root = 36 + pcs[0];
      if (root >= 43) root -= 12;
      const pattern = bpb === 4
        ? [[0, 1.5, root], [1.5, 0.5, root], [2, 1.5, root], [3.5, 0.5, root + 7]]
        : Array.from({ length: bpb }, (_, b) => [b, 0.9, root]);
      for (const [t, d, p] of pattern) bassNotes.push({ t: t0 + t, d, p, v: t === 0 ? 0.9 : 0.75 });
    }
  });
  return {
    chords: chords.map((c) => chordName(key.tonic, c)),
    chordNotes,
    bassNotes,
    drumNotes: drums ? presetNotes(drumStyle, 4) : [],
    length: bars * bpb,
  };
}
