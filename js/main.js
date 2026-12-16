// Boot, top bar, tabs, menus, dialogs, shortcuts and autosave.
import { store, on, emit, change, undo, redo, newProject, resetHistory, findTrack, makeTrack, colorFor, checkpoint, changed, select } from './state.js';
import { app, initAudio, resumeAudio } from './app.js';
import { initTimeline, frame as timelineFrame, resetMeters } from './ui/timeline.js';
import { initEditor, frame as editorFrame } from './ui/editor.js';
import { initKeyboard, keyDown, keyUp, releaseAll } from './ui/keyboard.js';
import { initSound } from './ui/sound.js';
import { initMix, frame as mixFrame } from './ui/mixview.js';
import { toast, isTyping, esc, setText, setMeter } from './ui/dom.js';
import { saveProject, loadProject, loadBuffer, listProjects, deleteProject, setCurrent } from './storage.js';
import { NOTE_NAMES, keyName } from './analysis/pitch.js';
import { DRUM_PRESETS } from './compose.js';
import * as C from './controller.js';
import { loadIndex, ensureAll, pinSounds } from './audio/sampler.js';
import { registerSampled } from './audio/instruments.js';
import { soundsOf } from './audio/engine.js';
import { initExport, openExport } from './ui/exportview.js';
import { initQuick, openQuick, quickFrame } from './ui/quicksong.js';
import { initHelp, openWelcome, openHelp, startTour, maybeTour } from './ui/tutorial.js';
import { icon } from './ui/icons.js';
import { haptic } from './ui/haptics.js';
import { initTheme } from './ui/theme.js';
import { openThemes, initThemePicker } from './ui/themepick.js';

const $ = (id) => document.getElementById(id);
const SETTINGS = ['rawMic', 'latencyMs', 'autoClean', 'countIn', 'metronome'];

async function boot() {
  // the chosen colours, before anything is drawn
  initTheme();
  // the saved panel size, set before anything is drawn (no slide on start)
  document.body.classList.add('boot');
  applyPanel();
  setTimeout(() => document.body.classList.remove('boot'), 600);
  initAudio();
  await loadIndex();
  registerSampled();
  try {
    const s = JSON.parse(localStorage.getItem('mixerrr-settings') || '{}');
    for (const k of SETTINGS) if (k in s) store.ui[k] = s[k];
  } catch {}
  try {
    const saved = await loadProject();
    if (saved?.tracks) await openProject(saved, false);
  } catch (e) {
    console.warn('Could not restore the saved project', e);
  }
  app.mixer.sync(store.project);
  await Promise.race([document.fonts?.load('600 13px Inter'), new Promise((r) => setTimeout(r, 500))]).catch(() => {});
  initTimeline();
  initEditor();
  initSound();
  initMix();
  initKeyboard();
  wire();
  initThemePicker();
  syncToolbar();
  on('project', () => {
    app.mixer.sync(store.project);
    syncToolbar();
    preloadSounds();
  });
  preloadSounds();
  on('transport', syncToolbar);
  on('ui', syncToolbar);
  on('loop', syncToolbar);
  on('dirty', scheduleSave);
  on('create', create);
  on('clipclick', () => currentTab !== 'edit' && setTab('edit'));
  for (const ev of ['transport', 'project', 'select', 'ui', 'loop']) on(ev, () => wake(true));
  window.addEventListener('resize', () => { applyPanel(); wake(true); });
  for (const ev of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(ev, () => wake(), { capture: true, passive: true });
  initTouchFeel();
  wake();
  if (window.MixerrrAndroid) {
    document.body.classList.add('is-app');
    // the app went to the background: stop playing / recording
    document.addEventListener('visibilitychange', () => document.hidden && (C.isPlaying() || store.ui.recording) && C.pause());
  }
  // browsers only allow audio after a user gesture
  window.addEventListener('pointerdown', () => resumeAudio(), { once: true, capture: true });
  // first visit: a short welcome, which leads into the guided "Hum a song" flow
  if (!localStorage.getItem('mixerrr-seen-help')) {
    localStorage.setItem('mixerrr-seen-help', '1');
    setTimeout(openWelcome, 300);
  }
}

// the launch screen fades away once the app has drawn itself
function hideSplash() {
  const s = $('splash');
  if (!s || s.classList.contains('done')) return;
  s.classList.add('done');
  setTimeout(() => s.remove(), 600);
}

async function openProject(p, announce = true, say = announce) {
  if (C.isPlaying() || store.ui.recording) C.stop();
  const bufs = new Map();
  const ids = new Set(p.tracks.flatMap((t) => t.clips.flatMap((c) => [c.bufferId, c.source?.bufferId]).filter(Boolean)));
  for (const id of ids) {
    const d = await loadBuffer(id);
    if (!d) continue;
    const buf = app.ctx.createBuffer(d.ch.length, d.ch[0].length, d.sr);
    d.ch.forEach((ch, i) => buf.copyToChannel(ch, i));
    bufs.set(id, buf);
  }
  store.project = p;
  store.buffers = bufs;
  store.peaks.clear();
  Object.assign(store.ui, { selectedTrackId: p.tracks[0]?.id || null, selectedClipId: null, playhead: 0 });
  resetHistory();
  if (p.id) setCurrent(p.id).catch(() => {});
  if (announce) {
    emit('project');
    emit('select');
    emit('transport');
    if (say) toast(`Opened "${p.name}"`, 'success', 1800);
  }
}

// Decode the instruments the song uses in the background, so Play starts right away.
let lastSounds = '';
function preloadSounds() {
  const ids = soundsOf(store.project);
  const key = ids.join(',');
  if (key === lastSounds) return;
  lastSounds = key;
  pinSounds(ids);
  ensureAll(app.ctx, ids);
}

let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 700);
}
const saveNow = () => saveProject(store.project).catch((e) => console.warn('save failed', e));

function saveSettings() {
  const s = {};
  for (const k of SETTINGS) s[k] = store.ui[k];
  localStorage.setItem('mixerrr-settings', JSON.stringify(s));
}

// ---------------- top bar ----------------

function syncToolbar() {
  const p = store.project, ui = store.ui;
  $('bpm-label').textContent = p.bpm;
  if (document.activeElement !== $('bpm')) $('bpm').value = p.bpm;
  if (document.activeElement !== $('project-name')) $('project-name').value = p.name || '';
  $('btn-loop').classList.toggle('on', p.loop.on);
  $('btn-metro').classList.toggle('on', ui.metronome);
  $('btn-cut').classList.toggle('on', ui.tool === 'cut');
  $('opt-metro').checked = ui.metronome;
  $('opt-countin').checked = ui.countIn;
  $('snap').value = String(ui.snap);
  const playing = C.isPlaying();
  $('btn-play').classList.toggle('playing', playing);
  $('btn-play').classList.toggle('loading', !!ui.loadingSounds);
  $('btn-rec').classList.toggle('on', !!ui.recording);
  $('in-meter').classList.toggle('on', ui.recording?.input === 'mic');
  const key = p.key || C.gatherMelody().key;
  $('key-chip').textContent = key ? 'Key: ' + keyName(key) : '';
}

// ---- bottom panel size: drag its top edge (or the empty part of the tab bar) ----
// Saved as a share of the screen height, so it fits after the phone turns.
const PANEL_KEY = 'mixerrr.panel';
function panelLimits() {
  const css = getComputedStyle(document.documentElement);
  const px = (k, d) => parseFloat(css.getPropertyValue(k)) || d;
  const avail = innerHeight - (document.querySelector('.topbar')?.offsetHeight || 50);
  const max = Math.max(150, avail - px('--ruler-h', 28) - Math.round(px('--row-h', 64) * 0.9));
  return { avail, min: 118, max };
}
function applyPanel() {
  const f = +localStorage.getItem(PANEL_KEY);
  const root = document.documentElement.style;
  if (!(f > 0)) return root.removeProperty('--panel-h');
  const { avail, min, max } = panelLimits();
  root.setProperty('--panel-h', Math.round(Math.max(min, Math.min(max, f * avail))) + 'px');
}
function initPanelResize() {
  const panel = $('panel'), tabs = panel.querySelector('.tabs'), body = document.body;
  const grip = document.createElement('div');
  grip.className = 'grip';
  grip.title = 'Drag to make the panel bigger or smaller';
  grip.tabIndex = 0;
  grip.setAttribute('role', 'separator');
  grip.setAttribute('aria-orientation', 'horizontal');
  grip.setAttribute('aria-label', 'Panel size');
  panel.prepend(grip);
  let drag = null;
  let edge = null; // a light bump when the panel reaches its smallest or biggest size, a firmer one when it shuts
  const setH = (h) => {
    const { min, max, avail } = panelLimits();
    const shut = h < min - 40;
    const at = shut ? 'shut' : h <= min ? 'min' : h >= max ? 'max' : null;
    if (at !== edge) { edge = at; if (at) haptic(at === 'shut' ? 'press' : 'tick'); }
    body.classList.toggle('panel-closed', shut);
    if (shut) return;
    h = Math.round(Math.max(min, Math.min(max, h)));
    document.documentElement.style.setProperty('--panel-h', h + 'px');
    localStorage.setItem(PANEL_KEY, (h / avail).toFixed(3));
  };
  const down = (e) => {
    if (e.button > 0 || drag) return;
    // on the tab bar only its empty part drags; buttons stay buttons
    if (e.currentTarget === tabs && e.target !== tabs && !e.target.matches('.spacer, .keychip')) return;
    drag = { id: e.pointerId, y: e.clientY, h: panel.getBoundingClientRect().height, moved: false, el: e.currentTarget };
    edge = null;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e) => {
    if (e.pointerId !== drag?.id) return;
    const dy = drag.y - e.clientY;
    if (!drag.moved && Math.abs(dy) < 5) return;
    drag.moved = true;
    body.classList.add('resizing');
    setH(drag.h + dy);
  };
  const up = (e) => {
    if (e.pointerId !== drag?.id) return;
    const moved = drag.moved;
    drag = null;
    body.classList.remove('resizing');
    if (moved) window.dispatchEvent(new Event('resize'));
  };
  for (const el of [grip, tabs]) {
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }
  grip.addEventListener('keydown', (e) => {
    const step = { ArrowUp: 24, ArrowDown: -24 }[e.key];
    if (!step) return;
    e.preventDefault();
    setH(panel.getBoundingClientRect().height + step);
    window.dispatchEvent(new Event('resize'));
  });
}

// On a phone, the controls answer a touch with a small click you can feel (the Android app uses the
// phone's own haptics; it follows the system "touch feedback" setting). Keys, pads, the step grid and
// clip snapping give their own, finer feedback.
function initTouchFeel() {
  const firm = '#btn-play, #btn-rec, .fab, .q-mic, .hc-start button, dialog .primary';
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    const t = e.target.closest?.('button, [role=tab], .chip, label, select, summary');
    if (!t || t.disabled || t.closest('[data-k]')) return;
    haptic(t.matches(firm) ? 'press' : 'tick');
  }, { capture: true, passive: true });
}

let currentTab = 'edit';
function setTab(tab) {
  currentTab = tab;
  document.querySelectorAll('.tabs [data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('on', p.id === 'panel-' + tab));
  document.body.classList.remove('panel-closed');
  window.dispatchEvent(new Event('resize'));
}

function wire() {
  const ui = store.ui;
  $('btn-play').onclick = () => C.togglePlay();
  $('btn-home').onclick = () => C.seek(0);
  $('btn-rec').onclick = () => C.toggleRecord();
  $('btn-loop').onclick = () => change((p) => (p.loop.on = !p.loop.on));
  $('btn-metro').onclick = () => { ui.metronome = !ui.metronome; saveSettings(); emit('ui'); };
  $('btn-cut').onclick = () => { ui.tool = ui.tool === 'cut' ? 'select' : 'cut'; emit('ui'); };
  $('btn-undo').onclick = () => undo();
  $('btn-redo').onclick = () => redo();
  $('btn-create').onclick = () => $('dlg-create').showModal();
  $('project-name').onchange = (e) => change((p) => (p.name = e.target.value.trim() || 'Untitled'));
  $('project-name').onkeydown = (e) => e.key === 'Enter' && e.target.blur();

  // tabs
  document.querySelector('.tabs').addEventListener('click', (e) => {
    const t = e.target.closest('[data-tab]')?.dataset.tab;
    if (t) setTab(t);
  });
  $('btn-panel').onclick = () => {
    document.body.classList.toggle('panel-closed');
    window.dispatchEvent(new Event('resize'));
  };
  initPanelResize();

  // tempo popover
  $('btn-tempo').onclick = () => $('dlg-tempo').showModal();
  $('bpm').onchange = (e) => C.setBpm(+e.target.value);
  $('dlg-tempo').addEventListener('click', (e) => {
    const d = e.target.closest('[data-bpm]');
    if (d) C.setBpm(store.project.bpm + +d.dataset.bpm);
    if (e.target === $('dlg-tempo')) $('dlg-tempo').close();
  });
  $('snap').onchange = (e) => { ui.snap = +e.target.value; emit('ui'); emit('project'); };
  $('opt-countin').onchange = (e) => { ui.countIn = e.target.checked; saveSettings(); emit('ui'); };
  $('opt-metro').onchange = (e) => { ui.metronome = e.target.checked; saveSettings(); emit('ui'); };
  let taps = [];
  $('btn-tap').onclick = () => {
    const now = performance.now();
    taps = taps.filter((t) => now - t < 2500);
    taps.push(now);
    if (taps.length >= 3) C.setBpm(Math.round(60000 / ((taps[taps.length - 1] - taps[0]) / (taps.length - 1))));
  };

  // export
  initExport();
  $('btn-export').onclick = () => openExport();
  initQuick({ newSong, openExport, afterEdit: maybeTour });
  initHelp({ openQuick });
  $('btn-help').onclick = () => openHelp();
  on('open-project', async (p) => {
    await saveNow();
    await openProject(p, true);
    saveNow();
  });

  // create sheet
  $('dlg-create').addEventListener('close', () => {
    const v = $('dlg-create').returnValue;
    $('dlg-create').returnValue = '';
    if (v && v !== 'cancel') create(v);
  });

  // side menu
  const drawer = $('drawer'), scrim = $('scrim');
  const closeDrawer = () => (drawer.hidden = scrim.hidden = true);
  $('btn-menu').onclick = () => (drawer.hidden = scrim.hidden = false);
  scrim.onclick = closeDrawer;
  drawer.onclick = (e) => {
    const a = e.target.closest('[data-menu]')?.dataset.menu;
    if (!a) return;
    closeDrawer();
    if (a === 'projects') openProjects();
    else if (a === 'new') newProj();
    else if (a === 'import') pickFiles();
    else if (a === 'backup') C.backupProject();
    else if (a === 'restore') pickFiles();
    else if (a === 'settings') {
      $('set-raw').checked = ui.rawMic;
      $('set-autoclean').checked = !!ui.autoClean;
      $('set-latency').value = ui.latencyMs;
      $('dlg-settings').showModal();
    } else if (a === 'help') openHelp();
    else if (a === 'tour') startTour();
    else if (a === 'welcome') openWelcome();
    else if (a === 'song') openQuick();
    else if (a === 'theme') openThemes();
  };
  $('dlg-settings').addEventListener('close', () => {
    ui.rawMic = $('set-raw').checked;
    ui.autoClean = $('set-autoclean').checked;
    ui.latencyMs = +$('set-latency').value || 0;
    saveSettings();
  });

  // projects
  $('btn-newproj').onclick = () => {
    $('dlg-projects').close();
    newProj();
  };
  $('project-list').onclick = async (e) => {
    const row = e.target.closest('[data-proj]');
    if (!row) return;
    const id = row.dataset.proj;
    if (e.target.closest('[data-delproj]')) {
      if (!confirm(`Delete "${row.querySelector('b').textContent}"? This can't be undone.`)) return;
      await deleteProject(id);
      if (id === store.project.id) {
        const left = await listProjects();
        const next = left[0] && (await loadProject(left[0].id));
        await openProject(next || newProject());
      }
      return renderProjects();
    }
    if (id === store.project.id) return $('dlg-projects').close();
    await saveNow();
    const p = await loadProject(id);
    $('dlg-projects').close();
    if (p) openProject(p);
  };

  // match dialog
  $('dlg-match').addEventListener('close', () => {
    if ($('dlg-match').returnValue !== 'ok') return;
    const [tonic, mode] = $('match-key').value.split(':');
    C.autoAccompany({
      key: { tonic: +tonic, mode },
      style: $('match-style').value,
      bass: $('match-bass').checked,
      drums: $('match-drums').checked,
      drumStyle: $('match-drumstyle').value,
    });
  });

  // files
  $('file-input').onchange = async (e) => {
    const t = e.target.dataset.target ? JSON.parse(e.target.dataset.target) : {};
    const files = [...e.target.files];
    e.target.value = '';
    C.importFiles(files, t.trackId, t.at);
  };
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (e.dataTransfer?.types.includes('Files')) {
      dragDepth++;
      document.body.classList.add('dragging');
    }
  });
  window.addEventListener('dragleave', () => {
    if (--dragDepth <= 0) document.body.classList.remove('dragging');
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    document.body.classList.remove('dragging');
    const files = [...(e.dataTransfer?.files || [])].filter((f) => f.type.startsWith('audio') || /\.(wav|mp3|ogg|m4a|flac|aac|webm|opus|mid|midi|mixerrr)$/i.test(f.name));
    if (!files.length) return;
    const lane = document.elementFromPoint(e.clientX, e.clientY)?.closest('.lane');
    const t = lane && findTrack(lane.dataset.track);
    C.importFiles(files, t?.kind === 'audio' ? t.id : null);
  });

  // keyboard
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', (e) => keyUp(e));
  window.addEventListener('blur', releaseAll);
  // keep Space from re-clicking the last button
  document.addEventListener('click', (e) => {
    if (e.target.closest('button') && !e.target.closest('dialog')) e.target.closest('button').blur();
  });
}

function pickFiles(target = null) {
  const fi = $('file-input');
  if (target) fi.dataset.target = JSON.stringify(target);
  else delete fi.dataset.target;
  fi.click();
}

// A fresh project for the guided flow: one melody track at the vibe's tempo. Returns the track id.
async function newSong(vibe) {
  const fresh = !store.project.id; // the untouched starter project is replaced, not kept
  if (!fresh) await saveNow();
  const n = (await listProjects()).length + 1;
  const p = { version: 1, name: `Hummed song ${n}`, bpm: vibe.bpm, beatsPerBar: 4, bars: 32, loop: { on: true, start: 0, end: 16 }, master: 0.85, tracks: [] };
  const t = makeTrack('synth', { name: 'Melody', instrument: vibe.melody, color: colorFor(p) });
  p.tracks.push(t);
  await openProject(p, true, false);
  saveNow();
  return t.id;
}

async function newProj() {
  await saveNow();
  const p = newProject();
  const n = (await listProjects()).length + 1;
  p.name = `Song ${n}`;
  await openProject(p, true);
  store.ui.selectedTrackId = p.tracks[1]?.id || p.tracks[0]?.id;
  emit('select');
  saveNow();
}

async function renderProjects() {
  await saveNow();
  const list = await listProjects();
  const ago = (t) => {
    const s = (Date.now() - t) / 1000;
    return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : new Date(t).toLocaleDateString();
  };
  $('project-list').innerHTML = list.length
    ? list.map((x) => `<div class="proj${x.id === store.project.id ? ' current' : ''}" data-proj="${x.id}"><i>${icon('note')}</i><b>${esc(x.name)}</b><small>${x.bpm} BPM · ${x.tracks} tracks · ${ago(x.updated)}</small><button type="button" class="icon ghost" data-delproj title="Delete" aria-label="Delete">${icon('trash')}</button></div>`).join('')
    : '<p class="muted">No saved projects yet.</p>';
}
async function openProjects() {
  await renderProjects();
  $('dlg-projects').showModal();
}

// The ＋ Create actions.
function create(v) {
  const p = store.project;
  if (v === 'song') return openQuick();
  if (v === 'hum') return C.quickRecord('synth');
  if (v === 'beatbox') return C.quickRecord('drums');
  if (v === 'voice') return C.quickRecord('audio');
  if (v === 'band') return openMatch();
  if (v === 'import') return pickFiles();
  if (v === 'drums') {
    C.addTrack('drums');
    return setTab('edit');
  }
  if (v === 'play') {
    let t = p.tracks.find((x) => x.kind === 'synth' && !x.auto);
    if (!t) {
      checkpoint();
      t = makeTrack('synth', { name: 'Keys', color: colorFor(p) });
      p.tracks.push(t);
      changed();
    }
    select(t.id, null);
    setTab('play');
    toast('Tap the keys (or use A W S E D F… on a keyboard). Pick a sound in the Sound tab.', 'info', 4500);
  }
}

function openMatch() {
  const mel = C.gatherMelody();
  const p = store.project;
  const key = mel.key || p.key || { tonic: 0, mode: 'major' };
  $('match-key').innerHTML = ['major', 'minor'].flatMap((m) => NOTE_NAMES.map((n, i) => `<option value="${i}:${m}"${i === key.tonic && m === key.mode ? ' selected' : ''}>${n} ${m}</option>`)).join('');
  $('match-drumstyle').innerHTML = Object.keys(DRUM_PRESETS).map((k) => `<option>${k}</option>`).join('');
  const hasDrums = p.tracks.some((t) => t.kind === 'drums' && !t.auto && t.clips.length);
  $('match-drums').checked = !hasDrums;
  $('match-drums-note').textContent = hasDrums ? 'Off because you already have a drum part' : '';
  const bars = Math.round((mel.end - mel.start) / p.beatsPerBar);
  $('match-info').textContent = mel.notes.length
    ? `Found ${mel.notes.length} melody notes over ${bars} bar${bars > 1 ? 's' : ''}${mel.key ? `, sounds like ${keyName(mel.key)}` : ''}. Chords will follow your melody at ${p.bpm} BPM.`
    : `No melody yet, so this writes a ${bars}-bar chord progression over the loop. Hum a melody first for chords that follow it.`;
  $('dlg-match').showModal();
}

function onKeyDown(e) {
  if (isTyping(e.target) || document.querySelector('dialog[open]')) return;
  const k = e.key.toLowerCase();
  if (e.ctrlKey || e.metaKey) {
    if (k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (k === 'y') { e.preventDefault(); redo(); }
    else if (k === 'd') { e.preventDefault(); C.duplicateSelected(); }
    else if (k === 'e') { e.preventDefault(); C.splitSelectedAt(); }
    else if (k === 's') { e.preventDefault(); saveNow(); toast('Saved', 'success', 1500); }
    return;
  }
  if (e.altKey) return;
  if (e.code === 'Space') {
    e.preventDefault();
    if (!e.repeat) C.togglePlay();
    return;
  }
  if (keyDown(e)) {
    e.preventDefault();
    return;
  }
  if (e.repeat) return;
  const ui = store.ui;
  switch (k) {
    case 'r': C.toggleRecord(); break;
    case 'enter': C.seek(0); break;
    case 'delete': case 'backspace': e.preventDefault(); C.deleteSelected(); break;
    case 'c': ui.tool = ui.tool === 'cut' ? 'select' : 'cut'; emit('ui'); break;
    case 'm': ui.metronome = !ui.metronome; saveSettings(); emit('ui'); break;
    case 'q': change((p) => (p.loop.on = !p.loop.on)); break;
    case 'escape': ui.tool = 'select'; emit('ui'); break;
    default: return;
  }
}

// ---------------- per-frame updates ----------------

function fmtTime(beat) {
  const bpb = store.project.beatsPerBar;
  if (beat < 0) return `Count ${Math.floor(beat + bpb) + 1}`;
  return `${Math.floor(beat / bpb) + 1}.${Math.floor(beat % bpb) + 1}.${Math.floor((beat % 1) * 4) + 1}`;
}

// A small light by the time display blinks on every beat, brighter on the first beat of each bar.
// It is one looping animation the compositor runs by itself; the UI clock only re-aims it when it
// drifts from the music (after a seek, a loop jump or a tempo change), like the playheads.
const beatLight = { anim: null, key: '', off: 0 };
function beatLightFrame(beat, on) {
  const el = $('beat-light');
  if (!el) return;
  if (!on) {
    if (beatLight.anim) { beatLight.anim.cancel(); beatLight.anim = null; }
    return;
  }
  const { bpm, beatsPerBar: bpb } = store.project;
  const barMs = (bpb * 60000) / bpm;
  const at = ((((beat % bpb) + bpb) % bpb) / bpb) * barMs; // where in the bar the music is, in ms
  const key = `${bpm}/${bpb}`;
  let a = beatLight.anim;
  if (a && beatLight.key === key) {
    const d = Math.abs((((a.currentTime || 0) % barMs) + barMs) % barMs - at);
    const err = Math.min(d, barMs - d);
    beatLight.off = err > 40 ? beatLight.off + 1 : 0;
    if (err < 120 && beatLight.off < 2) return;
  } else {
    a?.cancel();
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const frames = [];
    for (let i = 0; i < bpb; i++) {
      const big = i === 0 && !calm ? 1.45 : 1;
      frames.push({ offset: i / bpb, opacity: i ? 0.85 : 1, transform: `scale(${big})`, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' });
      frames.push({ offset: (i + 0.4) / bpb, opacity: 0.22, transform: 'scale(1)', easing: 'steps(1, end)' });
    }
    frames.push({ offset: 1, opacity: 0.22, transform: 'scale(1)' });
    a = beatLight.anim = el.animate(frames, { duration: barMs, iterations: Infinity });
    beatLight.key = key;
  }
  beatLight.off = 0;
  a.currentTime = at;
}

// The UI clock: meters, time display and playhead checks, 20 times a second while something is
// playing, recording or still sounding. The playheads themselves glide on the compositor (see
// Glide), so this needn't run every frame; and it stops completely when the app is idle.
// Anything that can change the picture (a tap, a key, a transport or project change) wakes it.
let lastActive = 0, uiTimer = null;
function wake(now = false) {
  lastActive = performance.now();
  if (!uiTimer) {
    uiTimer = setInterval(uiTick, 50);
    uiTick();
  } else if (now) uiTick();
}
function uiTick() {
  const now = performance.now();
  const playing = C.isPlaying();
  const rec = store.ui.recording;
  if (playing || rec || (app.mixer && app.mixer.level(null) > 0.0005)) lastActive = now;
  const live = now - lastActive < 700; // meters fall back to zero after the sound stops
  const beat = C.currentBeat();
  timelineFrame(beat, playing, live);
  editorFrame(beat, playing);
  mixFrame(live);
  quickFrame();
  beatLightFrame(beat, playing || !!rec);
  setText($('time-bars'), fmtTime(beat));
  const secs = Math.max(0, (beat * 60) / store.project.bpm);
  setText($('time-secs'), `${Math.floor(secs / 60)}:${(secs % 60).toFixed(1).padStart(4, '0')}`);
  if (rec?.input === 'mic') setMeter($('in-meter').firstElementChild, app.recorder.level() * 1.4);
  if (live) return;
  resetMeters();
  clearInterval(uiTimer);
  uiTimer = null;
}

setTimeout(hideSplash, 8000); // never leave it up, whatever happens
boot()
  .catch((e) => console.error('Start-up failed', e))
  .finally(() => requestAnimationFrame(() => requestAnimationFrame(hideSplash)));
