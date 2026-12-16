// Hum/sing -> notes. YIN pitch tracking, note segmentation, key detection, quantizing.

export const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
export const midiName = (m) => NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);

export function downsample(x, srIn, srOut) {
  if (srIn <= srOut * 1.05) return { data: x, sr: srIn };
  const r = srIn / srOut;
  const w = Math.max(1, Math.round(r));
  const sm = new Float32Array(x.length);
  let acc = 0;
  for (let i = 0; i < x.length; i++) {
    acc += x[i];
    if (i >= w) acc -= x[i - w];
    sm[i] = acc / w;
  }
  const delay = (w - 1) / 2;
  const n = Math.floor((x.length - w) / r);
  const out = new Float32Array(Math.max(0, n));
  for (let j = 0; j < n; j++) {
    const pos = j * r + delay;
    const i = Math.floor(pos);
    const fr = pos - i;
    out[j] = sm[i] * (1 - fr) + (sm[i + 1] ?? sm[i]) * fr;
  }
  return { data: out, sr: srIn / r };
}

// Returns {frames:[{t, f0, clarity, rms}], hop}
export function pitchTrack(x, sr, { minF = 70, maxF = 1100, hop = 0.01 } = {}) {
  const { data: y, sr: fs } = downsample(x, sr, 16000);
  const W = Math.round(0.032 * fs);
  const minTau = Math.max(2, Math.floor(fs / maxF));
  const maxTau = Math.ceil(fs / minF);
  const H = Math.max(1, Math.round(hop * fs));
  const d = new Float64Array(maxTau + 2);
  const cm = new Float64Array(maxTau + 2);
  const frames = [];
  for (let s = 0; s + W + maxTau + 1 <= y.length; s += H) {
    let e = 0;
    for (let j = 0; j < W; j++) e += y[s + j] * y[s + j];
    const rms = Math.sqrt(e / W);
    const fr = { t: (s + W / 2) / fs, f0: 0, clarity: 0, rms };
    frames.push(fr);
    if (rms < 0.003) continue;
    for (let tau = 1; tau <= maxTau + 1; tau++) {
      let sum = 0;
      for (let j = 0; j < W; j++) {
        const dd = y[s + j] - y[s + j + tau];
        sum += dd * dd;
      }
      d[tau] = sum;
    }
    let run = 0;
    for (let tau = 1; tau <= maxTau + 1; tau++) {
      run += d[tau];
      cm[tau] = run > 0 ? (d[tau] * tau) / run : 1;
    }
    let tau = -1;
    for (let t = minTau; t <= maxTau; t++) {
      if (cm[t] < 0.15) {
        while (t + 1 <= maxTau && cm[t + 1] < cm[t]) t++;
        tau = t;
        break;
      }
    }
    if (tau < 0) {
      let mv = Infinity, mt = -1;
      for (let t = minTau; t <= maxTau; t++) if (cm[t] < mv) { mv = cm[t]; mt = t; }
      if (mv < 0.35) tau = mt;
      else continue;
    }
    let bt = tau;
    if (tau > 1) {
      const a = cm[tau - 1], b = cm[tau], c = cm[tau + 1];
      const den = a - 2 * b + c;
      if (Math.abs(den) > 1e-12) bt = tau + (0.5 * (a - c)) / den;
    }
    fr.f0 = fs / bt;
    fr.clarity = 1 - cm[tau];
  }
  return { frames, hop: H / fs };
}

// The pitch of a short buffer right now, for showing it live (not for finding notes): YIN on a
// copy cut down to ~12 kHz, which is plenty for a voice and costs well under a millisecond.
// Returns Hz, or 0 when it is too quiet or not a clear note. Reuses its buffers: no garbage.
let lpY = new Float32Array(0), lpD = new Float32Array(0);
export function livePitch(x, sr, { minF = 75, maxF = 1000 } = {}) {
  const r = Math.max(1, Math.round(sr / 12000));
  const n = Math.floor(x.length / r);
  if (lpY.length < n) lpY = new Float32Array(n);
  const y = lpY;
  let e = 0;
  for (let j = 0; j < n; j++) {
    let s = 0;
    for (let k = 0; k < r; k++) s += x[j * r + k];
    y[j] = s / r;
    e += y[j] * y[j];
  }
  if (Math.sqrt(e / n) < 0.008) return 0;
  const fs = sr / r;
  const minTau = Math.max(2, Math.floor(fs / maxF));
  const maxTau = Math.min(Math.ceil(fs / minF), Math.floor(n / 2));
  const W = n - maxTau - 2;
  if (W < 32) return 0;
  if (lpD.length < maxTau + 2) lpD = new Float32Array(maxTau + 2);
  const cm = lpD;
  let run = 0;
  for (let tau = 1; tau <= maxTau + 1; tau++) {
    let sum = 0;
    for (let j = 0; j < W; j++) {
      const dd = y[j] - y[j + tau];
      sum += dd * dd;
    }
    run += sum;
    cm[tau] = run > 0 ? (sum * tau) / run : 1;
  }
  let tau = -1;
  for (let t = minTau; t <= maxTau; t++) {
    if (cm[t] < 0.15) {
      while (t + 1 <= maxTau && cm[t + 1] < cm[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau < 0) return 0;
  const a = cm[tau - 1], b = cm[tau], c = cm[tau + 1];
  const den = a - 2 * b + c;
  return fs / (Math.abs(den) > 1e-9 ? tau + (0.5 * (a - c)) / den : tau);
}

// Turn a pitch track into notes {t (sec), d (sec), p (midi)}.
export function framesToNotes(frames, hop, { minDur = 0.09, maxGapFill = 0.05 } = {}) {
  if (!frames.length) return [];
  const rs = frames.map((f) => f.rms).sort((a, b) => a - b);
  const peak = rs[Math.floor((rs.length - 1) * 0.98)];
  const floor = rs[Math.floor((rs.length - 1) * 0.2)];
  const gate = Math.max(0.005, Math.min(floor * 2.5, peak * 0.25), peak * 0.06);
  const raw = frames.map((f) => (f.f0 > 0 && f.rms >= gate && f.clarity > 0.55 ? 69 + 12 * Math.log2(f.f0 / 440) : null));

  // median-smooth voiced frames (kills single-frame octave jumps)
  const m = raw.map((v, i) => {
    if (v == null) return null;
    const w = [];
    for (let k = -2; k <= 2; k++) if (raw[i + k] != null) w.push(raw[i + k]);
    w.sort((a, b) => a - b);
    return w[w.length >> 1];
  });

  // global tuning offset: people rarely hum exactly at A=440
  let sx = 0, sy = 0, cnt = 0;
  for (const v of m) {
    if (v == null) continue;
    const ph = (v - Math.round(v)) * 2 * Math.PI;
    sx += Math.cos(ph);
    sy += Math.sin(ph);
    cnt++;
  }
  if (!cnt) return [];
  const tune = Math.atan2(sy, sx) / (2 * Math.PI);

  // semitone quantize with hysteresis (vibrato-tolerant)
  const q = new Array(m.length).fill(null);
  let cur = null;
  for (let i = 0; i < m.length; i++) {
    if (m[i] == null) { cur = null; continue; }
    const c = m[i] - tune;
    if (cur == null || Math.abs(c - cur) > 0.62) cur = Math.round(c);
    q[i] = cur;
  }

  // fill tiny gaps inside a sustained pitch
  const gapF = Math.round(maxGapFill / hop);
  for (let i = 0; i < q.length; i++) {
    if (q[i] != null) continue;
    let j = i;
    while (j < q.length && q[j] == null) j++;
    if (i > 0 && j < q.length && j - i <= gapF && q[i - 1] === q[j]) for (let k = i; k < j; k++) q[k] = q[j];
    i = j;
  }

  const toRuns = (arr) => {
    const runs = [];
    for (let i = 0; i < arr.length; i++) {
      const last = runs[runs.length - 1];
      if (last && last.p === arr[i]) last.i1 = i + 1;
      else runs.push({ p: arr[i], i0: i, i1: i + 1 });
    }
    return runs;
  };

  // absorb short pitch blips into neighbours (scoops / glides)
  const minF = Math.max(2, Math.round(0.06 / hop));
  let runs = toRuns(q);
  for (let k = 0; k < runs.length; k++) {
    const r = runs[k];
    if (r.p == null || r.i1 - r.i0 >= minF) continue;
    const prev = runs[k - 1], next = runs[k + 1];
    const tgt = prev && prev.p != null ? prev : next && next.p != null ? next : null;
    const p = tgt ? tgt.p : null;
    for (let i = r.i0; i < r.i1; i++) q[i] = p;
  }
  runs = toRuns(q);

  const notes = [];
  const minFrames = Math.max(1, Math.round(minDur / hop));
  for (const r of runs) {
    if (r.p == null) continue;
    // split repeated notes on the same pitch at volume dips ("da-da-da")
    const cuts = [r.i0];
    let localMax = 0, dipAt = -1;
    for (let i = r.i0; i < r.i1; i++) {
      const v = frames[i].rms;
      if (dipAt < 0) {
        localMax = Math.max(localMax, v);
        if (v < localMax * 0.4) dipAt = i;
      } else if (v < frames[dipAt].rms) dipAt = i;
      else if (v > localMax * 0.7) {
        if (dipAt - cuts[cuts.length - 1] >= minFrames && r.i1 - dipAt >= minFrames) cuts.push(dipAt);
        dipAt = -1;
        localMax = v;
      }
    }
    cuts.push(r.i1);
    for (let k = 0; k < cuts.length - 1; k++) {
      const a = cuts[k], b = cuts[k + 1];
      const d = (b - a) * hop;
      if (b - a >= minFrames) notes.push({ t: frames[a].t - hop / 2, d, p: r.p });
    }
  }
  return notes;
}

// Seconds -> beats, snapped to the grid, no overlaps.
export function notesToBeats(notes, secPerBeat, grid = 0.25) {
  const out = notes.map((n) => {
    let s = Math.max(0, n.t / secPerBeat);
    let e = (n.t + n.d) / secPerBeat;
    if (grid) {
      s = Math.round(s / grid) * grid;
      e = Math.round(e / grid) * grid;
      if (e - s < grid) e = s + grid;
    }
    return { t: s, d: e - s, p: n.p, v: 0.8 };
  });
  out.sort((a, b) => a.t - b.t);
  const res = [];
  for (const n of out) {
    const prev = res[res.length - 1];
    if (prev && prev.t + prev.d > n.t) {
      prev.d = n.t - prev.t;
      if (prev.d <= 1e-6) res.pop();
    }
    res.push(n);
  }
  return res;
}

const MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MIN = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function pearson(a, b) {
  const n = a.length;
  const ma = a.reduce((s, v) => s + v, 0) / n, mb = b.reduce((s, v) => s + v, 0) / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

// Krumhansl-Schmuckler key finding. notes: [{p, d}]
export function detectKey(notes) {
  const hist = new Array(12).fill(0);
  for (const n of notes) hist[((n.p % 12) + 12) % 12] += n.d || 1;
  if (!hist.some((v) => v > 0)) return null;
  let best = null;
  for (let tonic = 0; tonic < 12; tonic++) {
    for (const [mode, prof] of [['major', MAJ], ['minor', MIN]]) {
      const rot = hist.map((_, i) => prof[(i - tonic + 12) % 12]);
      const score = pearson(hist, rot);
      if (!best || score > best.score) best = { tonic, mode, score };
    }
  }
  best.name = keyName(best);
  return best;
}

export const keyName = (k) => `${NOTE_NAMES[k.tonic]} ${k.mode}`;

export function scalePcs(key) {
  const iv = key.mode === 'minor' ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  return iv.map((i) => (i + key.tonic) % 12);
}

export function snapToScale(p, key) {
  const pcs = scalePcs(key);
  for (const delta of [0, -1, 1, -2, 2]) {
    if (pcs.includes((((p + delta) % 12) + 12) % 12)) return p + delta;
  }
  return p;
}

// Shift by octaves so the melody sits in an instrument's range.
export function fitRange(notes, range) {
  if (!notes.length || !range) return notes;
  const ps = notes.map((n) => n.p).sort((a, b) => a - b);
  const med = ps[ps.length >> 1];
  const center = (range[0] + range[1]) / 2;
  // keep the hummed octave if it's already playable, otherwise move toward the range center
  let s = med >= range[0] && med <= range[1] ? 0 : 12 * Math.round((center - med) / 12);
  if (ps[0] + s < range[0] - 6) s += 12;
  return notes.map((n) => ({ ...n, p: n.p + s }));
}

export function humToNotes(samples, sr, { secPerBeat, grid = 0.25, snapKey = true, range = null } = {}) {
  const { frames, hop } = pitchTrack(samples, sr);
  const raw = framesToNotes(frames, hop);
  const key = raw.length >= 3 ? detectKey(raw) : null;
  let notes = notesToBeats(raw, secPerBeat, grid);
  if (snapKey && key) notes = notes.map((n) => ({ ...n, p: snapToScale(n.p, key) }));
  if (range) notes = fitRange(notes, range);
  return { notes, key, raw };
}
