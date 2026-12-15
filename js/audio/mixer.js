// Per-track channel strips (volume, pan, reverb send, meter) and the master bus.

const volCurve = (v) => v * v * 1.4;

function makeImpulse(ctx, seconds = 2.4, decay = 2.8) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const b = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return b;
}

export class Mixer {
  constructor(ctx) {
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -8;
    this.comp.knee.value = 6;
    this.comp.ratio.value = 8;
    this.comp.attack.value = 0.003;
    this.comp.release.value = 0.15;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.master.connect(this.comp);
    this.comp.connect(ctx.destination);
    this.comp.connect(this.analyser);

    this.reverb = ctx.createConvolver();
    this.reverb.buffer = makeImpulse(ctx);
    const ret = ctx.createGain();
    ret.gain.value = 0.9;
    this.reverb.connect(ret).connect(this.master);

    // Metronome goes straight to the speakers (never into exports).
    this.click = ctx.createGain();
    this.click.gain.value = 0.6;
    this.click.connect(ctx.destination);

    this.tracks = new Map();
    this.synced = false;
    this.scratch = new Float32Array(1024);
  }

  ensure(id) {
    let n = this.tracks.get(id);
    if (!n) {
      const c = this.ctx;
      n = { input: c.createGain(), pan: c.createStereoPanner(), vol: c.createGain(), send: c.createGain(), an: c.createAnalyser(), fresh: true };
      n.an.fftSize = 512;
      n.input.connect(n.pan).connect(n.vol);
      n.vol.connect(this.master);
      n.vol.connect(n.send).connect(this.reverb);
      n.vol.connect(n.an);
      this.tracks.set(id, n);
    }
    return n;
  }

  sync(p) {
    const now = this.ctx.currentTime;
    const set = (param, v, fresh) => (fresh ? (param.value = v) : param.setTargetAtTime(v, now, 0.015));
    set(this.master.gain, p.master ?? 0.85, !this.synced);
    this.synced = true;
    const anySolo = p.tracks.some((t) => t.solo);
    const ids = new Set();
    for (const t of p.tracks) {
      ids.add(t.id);
      const n = this.ensure(t.id);
      const audible = !t.mute && (!anySolo || t.solo);
      set(n.vol.gain, audible ? volCurve(t.volume) : 0, n.fresh);
      set(n.pan.pan, t.pan || 0, n.fresh);
      set(n.send.gain, t.send ?? 0.12, n.fresh);
      n.fresh = false;
    }
    for (const [id, n] of this.tracks) {
      if (!ids.has(id)) {
        n.vol.disconnect();
        n.input.disconnect();
        this.tracks.delete(id);
      }
    }
  }

  input(id) {
    return this.tracks.get(id)?.input || null;
  }

  // Peak level 0..1 for a track (or master when id is null).
  level(id) {
    const an = id ? this.tracks.get(id)?.an : this.analyser;
    if (!an) return 0;
    const buf = this.scratch.subarray(0, an.fftSize);
    an.getFloatTimeDomainData(buf);
    let m = 0;
    for (let i = 0; i < buf.length; i++) {
      const v = Math.abs(buf[i]);
      if (v > m) m = v;
    }
    return m;
  }
}
