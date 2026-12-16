// Mix tab: one channel strip per track plus the master fader.
import { store, on, select, checkpoint, markDirty, change, findTrack } from '../state.js';
import { app } from '../app.js';
import { esc, setMeter } from './dom.js';

const host = document.getElementById('panel-mix');
const meters = new Map();

export function initMix() {
  on('project', () => !host.contains(document.activeElement) && render());
  on('select', () => host.querySelectorAll('.strip[data-track]').forEach((s) => s.classList.toggle('selected', s.dataset.track === store.ui.selectedTrackId)));
  on('mixer', render);
  host.addEventListener('input', onInput);
  host.addEventListener('change', () => document.activeElement?.blur());
  host.addEventListener('click', onClick);
  render();
}

const db = (v) => (v <= 0.001 ? '−∞' : (20 * Math.log10(v * v * 1.4)).toFixed(1)) + ' dB';

function render() {
  const p = store.project;
  meters.clear();
  host.innerHTML = `<div class="mixer">${p.tracks.map((t) => `<div class="strip${t.id === store.ui.selectedTrackId ? ' selected' : ''}" data-track="${t.id}" style="--c:${t.color}">
      <div class="nm" title="${esc(t.name)}">${esc(t.name)}</div>
      <input class="pan" type="range" min="-1" max="1" step="0.01" value="${t.pan || 0}" data-k="pan" title="Pan">
      <div class="fader-wrap"><input class="fader" type="range" min="0" max="1" step="0.01" value="${t.volume}" data-k="volume" title="Volume"><div class="vmeter"><i></i></div></div>
      <div class="db">${db(t.volume)}</div>
      <div class="ms"><button class="tb mute${t.mute ? ' on' : ''}" data-act="mute">M</button><button class="tb solo${t.solo ? ' on' : ''}" data-act="solo">S</button></div>
    </div>`).join('')}
    <div class="strip master"><div class="nm">Master</div><div style="height:18px"></div>
      <div class="fader-wrap"><input class="fader" type="range" min="0" max="1.2" step="0.01" value="${p.master ?? 0.85}" data-k="master" title="Master volume"><div class="vmeter"><i></i></div></div>
      <div class="db">${Math.round((p.master ?? 0.85) * 100)}%</div><div style="height:24px"></div></div></div>`;
  host.querySelectorAll('.strip').forEach((s) => meters.set(s.dataset.track || null, s.querySelector('.vmeter i')));
}

function onInput(e) {
  const k = e.target.dataset.k;
  if (!k) return;
  if (!e.target.dataset.cp) {
    checkpoint();
    e.target.dataset.cp = '1';
    e.target.addEventListener('change', () => delete e.target.dataset.cp, { once: true });
  }
  const strip = e.target.closest('.strip');
  const v = +e.target.value;
  if (k === 'master') {
    store.project.master = v;
    strip.querySelector('.db').textContent = Math.round(v * 100) + '%';
  } else {
    const t = findTrack(strip.dataset.track);
    t[k] = v;
    if (k === 'volume') strip.querySelector('.db').textContent = db(v);
  }
  app.mixer.sync(store.project);
  markDirty();
}

function onClick(e) {
  const strip = e.target.closest('.strip[data-track]');
  if (!strip) return;
  const t = findTrack(strip.dataset.track);
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'mute') change(() => (t.mute = !t.mute));
  else if (act === 'solo') change(() => (t.solo = !t.solo));
  else if (e.target.tagName !== 'INPUT' && store.ui.selectedTrackId !== t.id) select(t.id, null);
}

export function frame(live = true) {
  if (!host.classList.contains('on') || !app.mixer) return;
  for (const [id, m] of meters) setMeter(m, live ? app.mixer.level(id) * 1.1 : 0);
}
