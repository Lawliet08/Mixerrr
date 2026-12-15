import { store } from '../state.js';

// Cached waveform overview: max |sample| per block of 256 samples.
export function getPeaks(id) {
  let pk = store.peaks.get(id);
  if (pk) return pk;
  const buf = store.buffers.get(id);
  if (!buf) return null;
  const per = 256;
  const n = Math.ceil(buf.length / per);
  const data = new Float32Array(n);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const ch = buf.getChannelData(c);
    for (let i = 0; i < n; i++) {
      let m = data[i];
      const end = Math.min(ch.length, (i + 1) * per);
      for (let j = i * per; j < end; j++) {
        const v = ch[j] < 0 ? -ch[j] : ch[j];
        if (v > m) m = v;
      }
      data[i] = m;
    }
  }
  pk = { data, per, sr: buf.sampleRate };
  store.peaks.set(id, pk);
  return pk;
}
