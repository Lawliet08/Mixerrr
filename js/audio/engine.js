// Transport + look-ahead scheduler. The same scheduling code renders exports offline.
import { clipNotes, clipSegments, effBpm, mod } from '../state.js';
import { playNote, playDrum, playClick, kitOf } from './instruments.js';
import { ensureAll } from './sampler.js';
import { Mixer } from './mixer.js';

const LOOKAHEAD = 0.15; // seconds scheduled ahead
const CHUNK = 0.5; // beats per scheduling step

export class Engine {
  constructor(ctx, mixer, getProject, getBuffer, opts = {}) {
    this.ctx = ctx;
    this.mixer = mixer;
    this.getProject = getProject;
    this.getBuffer = getBuffer;
    this.opts = opts;
    this.playing = false;
    this.voices = new Set();
    this.timer = null;
    this.anchors = [];
  }

  play(fromBeat, { countIn = 0, noLoop = false } = {}) {
    this.stop();
    this.playing = true;
    this.noLoop = noLoop;
    const t0 = this.ctx.currentTime + 0.08;
    this.cursorBeat = fromBeat - countIn;
    this.cursorTime = t0;
    this.jump = true;
    this.anchors = [{ time: t0, beat: this.cursorBeat }];
    this.timer = setInterval(() => this.tick(), 25);
    this.tick();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.playing = false;
    for (const v of this.voices) v.kill();
    this.voices.clear();
  }

  beatAt(time) {
    const bpm = this.getProject().bpm;
    let a = this.anchors[0];
    if (!a) return 0;
    for (const x of this.anchors) if (x.time <= time) a = x;
    return a.beat + ((time - a.time) * bpm) / 60;
  }

  // Linear mapping from the first anchor (valid while not looping, e.g. when recording).
  timeOfBeat(beat) {
    const a = this.anchors[0];
    return a.time + ((beat - a.beat) * 60) / this.getProject().bpm;
  }

  currentBeat() {
    return this.beatAt(this.ctx.currentTime);
  }

  tick() {
    const p = this.getProject();
    const spb = 60 / p.bpm;
    const horizon = this.ctx.currentTime + LOOKAHEAD;
    let guard = 0;
    while (this.cursorTime < horizon && guard++ < 200) {
      const b0 = this.cursorBeat;
      let b1 = b0 + CHUNK;
      const L = p.loop;
      const looping = L.on && !this.noLoop && L.end > L.start + 0.01 && b0 < L.end;
      let wrap = false;
      if (looping && b1 >= L.end) {
        b1 = L.end;
        wrap = true;
      }
      this.scheduleRange(b0, b1, this.cursorTime, this.jump, looping ? L.end : Infinity);
      this.jump = false;
      this.cursorTime += (b1 - b0) * spb;
      if (wrap) {
        this.cursorBeat = L.start;
        this.jump = true;
        this.anchors.push({ time: this.cursorTime, beat: L.start });
        if (this.anchors.length > 64) this.anchors.splice(1, this.anchors.length - 64);
      } else {
        this.cursorBeat = b1;
      }
    }
    const now = this.ctx.currentTime;
    for (const v of this.voices) if (v.end && v.end < now - 0.5) this.voices.delete(v);
  }

  // Schedule everything that starts in [b0, b1) beginning at context time t0.
  // jump=true also starts audio that is already in progress at b0 (after a seek / loop wrap).
  scheduleRange(b0, b1, t0, jump, cutoff) {
    const p = this.getProject();
    const spb = 60 / p.bpm;
    const T = (b) => t0 + (b - b0) * spb;
    for (const track of p.tracks) {
      const dest = this.mixer.input(track.id);
      if (!dest) continue;
      for (const clip of track.clips) {
        const cs = clip.start;
        const ce = clip.start + clip.length;
        if (cs >= b1 || ce <= b0) continue;
        if (track.kind === 'audio') {
          const buf = this.getBuffer(clip.bufferId);
          if (!buf) continue;
          const eb = effBpm(clip, p.bpm);
          const rate = p.bpm / eb;
          const secPerC = 60 / eb;
          for (const s of clipSegments(clip, p.bpm)) {
            const ss = cs + s.x;
            const se = Math.min(ss + s.len, cutoff);
            let startB, cpos;
            if (ss >= b0 && ss < b1) {
              startB = ss;
              cpos = s.c;
            } else if (jump && ss < b0 && ss + s.len > b0) {
              startB = b0;
              cpos = s.c + (b0 - ss);
            } else continue;
            if (se <= startB) continue;
            this.playBuffer(buf, dest, T(startB), cpos * secPerC, (se - startB) * spb, rate, clip.gain ?? 1);
          }
        } else {
          for (const n of clipNotes(clip, b0 - cs, b1 - cs)) {
            const nb = cs + n.x;
            const end = Math.min(nb + n.d, cutoff);
            if (end <= nb) continue;
            const v = track.kind === 'drums'
              ? playDrum(this.ctx, dest, n.p, T(nb), n.v, kitOf(track))
              : playNote(this.ctx, dest, track.instrument, n.p, T(nb), n.v, (end - nb) * spb);
            this.voices.add(v);
          }
        }
      }
    }
    const metro = this.opts.metronome?.();
    for (let k = Math.ceil(b0 - 1e-9); k < b1 - 1e-9; k++) {
      if (k < 0 || metro) this.voices.add(playClick(this.ctx, this.mixer.click, T(k), mod(k, p.beatsPerBar) === 0));
    }
  }

  playBuffer(buf, dest, when, offsetSec, durSec, rate, gain) {
    const now = this.ctx.currentTime;
    if (when < now) {
      const late = now - when;
      offsetSec += late * rate;
      durSec -= late;
      when = now;
    }
    if (durSec <= 0.005 || offsetSec >= buf.duration) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = this.ctx.createGain();
    const fade = Math.min(0.004, durSec / 4);
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(gain, when + fade);
    g.gain.setValueAtTime(gain, when + durSec - fade);
    g.gain.linearRampToValueAtTime(0, when + durSec);
    src.connect(g).connect(dest);
    src.start(when, offsetSec);
    src.stop(when + durSec);
    this.voices.add({
      end: when + durSec,
      kill() {
        try { src.stop(); } catch { /* ignore */ }
        g.disconnect();
      },
    });
  }
}

// Instrument and kit ids a project uses (so their samples can be loaded first).
export const soundsOf = (project) =>
  project.tracks.filter((t) => t.clips.length || t.kind !== 'audio').map((t) => (t.kind === 'synth' ? t.instrument : t.kind === 'drums' ? kitOf(t) : null)).filter(Boolean);

// Render [fromBeat, toBeat) of a project to an AudioBuffer.
export async function renderMix(project, getBuffer, fromBeat, toBeat, sampleRate = 44100) {
  const spb = 60 / project.bpm;
  const tail = 2.5;
  const len = Math.ceil(((toBeat - fromBeat) * spb + tail) * sampleRate);
  const ctx = new OfflineAudioContext(2, len, sampleRate);
  await ensureAll(ctx, soundsOf(project));
  const mixer = new Mixer(ctx);
  mixer.sync(project);
  const eng = new Engine(ctx, mixer, () => project, getBuffer, { metronome: () => false });
  for (let b = fromBeat; b < toBeat; b += 4) {
    eng.scheduleRange(b, Math.min(b + 4, toBeat), (b - fromBeat) * spb, b === fromBeat, toBeat);
  }
  return ctx.startRendering();
}
