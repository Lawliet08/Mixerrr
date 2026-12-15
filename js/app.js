// Shared audio services.
import { Mixer } from './audio/mixer.js';
import { Engine } from './audio/engine.js';
import { Recorder } from './audio/recorder.js';
import { store } from './state.js';

export const app = { ctx: null, mixer: null, engine: null, recorder: null };

export function initAudio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  app.ctx = new AC({ latencyHint: 'interactive' });
  app.mixer = new Mixer(app.ctx);
  app.engine = new Engine(app.ctx, app.mixer, () => store.project, (id) => store.buffers.get(id), {
    metronome: () => store.ui.metronome,
  });
  app.recorder = new Recorder(app.ctx);
  app.mixer.sync(store.project);
}

export async function resumeAudio() {
  if (app.ctx.state !== 'running') await app.ctx.resume();
}

export const outLatency = () => (app.ctx.outputLatency || 0) + (app.ctx.baseLatency || 0);
