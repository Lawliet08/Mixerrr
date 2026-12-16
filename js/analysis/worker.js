// Runs heavy audio processing off the main thread so the UI stays responsive.
import * as dsp from './dsp.js';

self.onmessage = (e) => {
  const { id, op, channels, sr, args } = e.data;
  dsp.onProgress((p) => self.postMessage({ id, progress: p }));
  try {
    const r = dsp[op]({ channels, sr }, ...(args || []));
    const bufs = [...new Set(r.channels.map((c) => c.buffer))];
    self.postMessage({ id, result: r }, bufs);
  } catch (err) {
    self.postMessage({ id, error: String(err?.message || err) });
  } finally {
    dsp.onProgress(null);
  }
};
