// Main-thread front end for the DSP worker.
let worker = null;
let seq = 0;
const pending = new Map();

function getWorker() {
  if (worker !== null) return worker;
  try {
    worker = new Worker(new URL('../analysis/worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const { id, progress, result, error } = e.data;
      const job = pending.get(id);
      if (!job) return;
      if (progress != null) return job.onProgress?.(progress);
      pending.delete(id);
      error ? job.reject(new Error(error)) : job.resolve(result);
    };
    worker.onerror = (e) => {
      console.warn('DSP worker failed, processing on the main thread', e.message);
      for (const job of pending.values()) job.fallback();
      pending.clear();
      worker = false;
    };
  } catch {
    worker = false;
  }
  return worker;
}

async function runInline(op, data, args) {
  const dsp = await import('../analysis/dsp.js');
  return dsp[op](data, ...args);
}

// buf: AudioBuffer. Returns {channels, sr, ...}.
const copyOf = (buf) => ({
  channels: Array.from({ length: buf.numberOfChannels }, (_, i) => Float32Array.from(buf.getChannelData(i))),
  sr: buf.sampleRate,
});

export function runDsp(op, buf, args = [], onProgress = null) {
  const w = getWorker();
  if (!w) return runInline(op, copyOf(buf), args);
  const { channels } = copyOf(buf);
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject, onProgress, fallback: () => runInline(op, copyOf(buf), args).then(resolve, reject) });
    w.postMessage({ id, op, channels, sr: buf.sampleRate, args }, channels.map((c) => c.buffer));
  });
}
