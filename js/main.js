// Boot + toolbar, shortcuts, dialogs, autosave.
import { store, on, emit, change, undo, redo, newProject, resetHistory, findTrack } from './state.js';
import { app, initAudio, resumeAudio } from './app.js';
import { initTimeline, frame as timelineFrame, zoom } from './ui/timeline.js';
import { initEditor, frame as editorFrame } from './ui/editor.js';
import { initKeyboard, keyDown, keyUp, releaseAll } from './ui/keyboard.js';
import { toast, isTyping } from './ui/dom.js';
import { saveProject, loadProject, loadBuffer, clearAll } from './storage.js';
import { NOTE_NAMES, keyName } from './analysis/pitch.js';
import { DRUM_PRESETS } from './compose.js';
import * as C from './controller.js';

const $ = (id) => document.getElementById(id);

async function boot() {
  initAudio();
  try {
    const saved = await loadProject();
    if (saved?.tracks) {
      store.project = saved;
      const ids = new Set(saved.tracks.flatMap((t) => t.clips.flatMap((c) => [c.bufferId, c.source?.bufferId]).filter(Boolean)));
      for (const id of ids) {
        const d = await loadBuffer(id);
        if (!d) continue;
        const buf = app.ctx.createBuffer(d.ch.length, d.ch[0].length, d.sr);
        d.ch.forEach((ch, i) => buf.copyToChannel(ch, i));
        store.buffers.set(id, buf);
      }
      store.ui.selectedTrackId = saved.tracks[0]?.id || null;
    }
  } catch (e) {
    console.warn('Could not restore the saved project', e);
  }
  app.mixer.sync(store.project);
  initTimeline();
  initEditor();
  initKeyboard();
  wireToolbar();
  syncToolbar();
  on('project', () => {
    app.mixer.sync(store.project);
    syncToolbar();
  });
  on('transport', syncToolbar);
  on('ui', syncToolbar);
  on('loop', syncToolbar);
  on('dirty', scheduleSave);
  requestAnimationFrame(tick);
  // Compact (phone) layout shows one bottom panel at a time: editor or keyboard.
  const setPanel = (keys) => {
    document.body.classList.toggle('panel-keys', keys);
    $('q-panel').textContent = keys ? '✎ Editor' : '🎹 Keys';
  };
  $('q-panel').onclick = () => setPanel(!document.body.classList.contains('panel-keys'));
  on('select', () => store.ui.selectedClipId && setPanel(false));
  if (window.MixerrrAndroid) {
    document.body.classList.add('is-app');
    // the app is going to the background: stop playing / recording
    document.addEventListener('visibilitychange', () => document.hidden && (C.isPlaying() || store.ui.recording) && C.pause());
  }
  // browsers only allow audio after a user gesture
  window.addEventListener('pointerdown', () => resumeAudio(), { once: true, capture: true });
  if (!localStorage.getItem('mixerrr-seen-help')) {
    localStorage.setItem('mixerrr-seen-help', '1');
    setTimeout(() => toast(`👋 Welcome! Try 🎤 Hum a melody, or ${window.MixerrrAndroid ? 'tap ▶' : 'press Space'} to hear the starter beat.`, 'info', 7000), 400);
  }
}

let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveProject(store.project).catch((e) => console.warn('save failed', e)), 700);
}

// ---------------- toolbar ----------------

function syncToolbar() {
  const p = store.project, ui = store.ui;
  const bpm = $('bpm');
  if (document.activeElement !== bpm) bpm.value = p.bpm;
  $('btn-loop').classList.toggle('on', p.loop.on);
  $('btn-metro').classList.toggle('on', ui.metronome);
  $('btn-countin').classList.toggle('on', ui.countIn);
  $('input-src').value = ui.input;
  $('snap').value = String(ui.snap);
  $('tool-select').classList.toggle('on', ui.tool === 'select');
  $('tool-cut').classList.toggle('on', ui.tool === 'cut');
  const playing = C.isPlaying();
  $('btn-play').textContent = playing ? '⏸' : '▶';
  $('btn-play').classList.toggle('playing', playing);
  $('btn-rec').classList.toggle('on', !!ui.recording);
  $('in-meter').classList.toggle('on', !!ui.recording && ui.recording.input === 'mic');
  const key = p.key || C.gatherMelody().key;
  $('key-chip').textContent = 'Key: ' + (key ? keyName(key) : '—');
}

function wireToolbar() {
  const ui = store.ui;
  $('btn-play').onclick = () => C.togglePlay();
  $('btn-stop').onclick = () => C.stop();
  $('btn-home').onclick = () => C.seek(0);
  $('btn-rec').onclick = () => C.toggleRecord();
  $('bpm').onchange = (e) => C.setBpm(+e.target.value);
  $('btn-loop').onclick = () => change((p) => (p.loop.on = !p.loop.on));
  $('btn-metro').onclick = () => { ui.metronome = !ui.metronome; emit('ui'); };
  $('btn-countin').onclick = () => { ui.countIn = !ui.countIn; emit('ui'); };
  $('input-src').onchange = (e) => { ui.input = e.target.value; emit('ui'); };
  $('snap').onchange = (e) => { ui.snap = +e.target.value; emit('ui'); emit('project'); };
  $('tool-select').onclick = () => { ui.tool = 'select'; emit('ui'); };
  $('tool-cut').onclick = () => { ui.tool = 'cut'; emit('ui'); };
  $('btn-zoom-in').onclick = () => zoom(1.25);
  $('btn-zoom-out').onclick = () => zoom(0.8);
  $('btn-undo').onclick = () => undo();
  $('btn-redo').onclick = () => redo();
  $('btn-export').onclick = () => $('dlg-export').showModal();
  $('dlg-export').addEventListener('close', () => {
    if ($('dlg-export').returnValue === 'ok') C.exportMix(document.querySelector('input[name=exp]:checked').value);
  });

  // tap tempo
  let taps = [];
  $('btn-tap').onclick = () => {
    const now = performance.now();
    taps = taps.filter((t) => now - t < 2500);
    taps.push(now);
    if (taps.length >= 3) {
      const iv = (taps[taps.length - 1] - taps[0]) / (taps.length - 1);
      C.setBpm(Math.round(60000 / iv));
    }
  };

  // menu
  const menu = $('menu');
  $('btn-menu').onclick = (e) => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
  };
  document.addEventListener('click', () => (menu.hidden = true));
  menu.onclick = async (e) => {
    const a = e.target.closest('[data-menu]')?.dataset.menu;
    if (a === 'import') {
      delete $('file-input').dataset.target;
      $('file-input').click();
    } else if (a === 'new') {
      if (!confirm('Start a new project? The current one will be cleared.')) return;
      C.stop();
      await clearAll().catch(() => {});
      store.project = newProject();
      store.buffers.clear();
      store.peaks.clear();
      store.ui.selectedTrackId = store.project.tracks[1].id;
      store.ui.selectedClipId = null;
      store.ui.playhead = 0;
      resetHistory();
      emit('project');
      emit('select');
      emit('dirty');
    } else if (a === 'settings') {
      $('set-raw').checked = ui.rawMic;
      $('set-latency').value = ui.latencyMs;
      $('dlg-settings').showModal();
    } else if (a === 'help') $('dlg-help').showModal();
  };
  $('dlg-settings').addEventListener('close', () => {
    ui.rawMic = $('set-raw').checked;
    ui.latencyMs = +$('set-latency').value || 0;
  });

  // files
  $('file-input').onchange = (e) => {
    const t = e.target.dataset.target ? JSON.parse(e.target.dataset.target) : {};
    C.importFiles([...e.target.files], t.trackId, t.at);
    e.target.value = '';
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
    const files = [...(e.dataTransfer?.files || [])].filter((f) => f.type.startsWith('audio') || /\.(wav|mp3|ogg|m4a|flac|aac|webm)$/i.test(f.name));
    if (!files.length) return;
    const lane = document.elementFromPoint(e.clientX, e.clientY)?.closest('.lane');
    const t = lane && findTrack(lane.dataset.track);
    C.importFiles(files, t?.kind === 'audio' ? t.id : null);
  });

  // quick actions
  $('q-hum').onclick = () => C.quickRecord('synth');
  $('q-beatbox').onclick = () => C.quickRecord('drums');
  $('q-sing').onclick = () => C.quickRecord('audio');
  $('q-match').onclick = openMatch;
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

  // keyboard shortcuts
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', (e) => keyUp(e));
  window.addEventListener('blur', releaseAll);
  // keep Space from re-clicking the last button
  document.addEventListener('click', (e) => {
    if (e.target.closest('button') && !e.target.closest('dialog')) e.target.closest('button').blur();
  });
}

function openMatch() {
  const mel = C.gatherMelody();
  const p = store.project;
  const key = mel.key || p.key || { tonic: 0, mode: 'major' };
  $('match-key').innerHTML = ['major', 'minor'].flatMap((m) => NOTE_NAMES.map((n, i) => `<option value="${i}:${m}"${i === key.tonic && m === key.mode ? ' selected' : ''}>${n} ${m}</option>`)).join('');
  $('match-drumstyle').innerHTML = Object.keys(DRUM_PRESETS).map((k) => `<option>${k}</option>`).join('');
  const hasDrums = p.tracks.some((t) => t.kind === 'drums' && !t.auto && t.clips.length);
  $('match-drums').checked = !hasDrums;
  const bars = Math.round((mel.end - mel.start) / p.beatsPerBar);
  $('match-info').textContent = mel.notes.length
    ? `Found ${mel.notes.length} melody notes over ${bars} bar${bars > 1 ? 's' : ''}${mel.key ? `, sounds like ${keyName(mel.key)}` : ''}. Chords will follow your melody at ${p.bpm} BPM.`
    : `No melody yet, so this will write a ${bars}-bar chord progression over the loop region. Hum or draw a melody first for chords that follow it.`;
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
    else if (k === 's') { e.preventDefault(); scheduleSave(); toast('Saved in this browser', 'success', 1500); }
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
    case 'v': ui.tool = 'select'; emit('ui'); break;
    case 'c': ui.tool = 'cut'; emit('ui'); break;
    case 'm': ui.metronome = !ui.metronome; emit('ui'); break;
    case 'q': change((p) => (p.loop.on = !p.loop.on)); break;
    case 'escape': ui.tool = 'select'; emit('ui'); break;
    default: return;
  }
}

// ---------------- per-frame updates ----------------

function fmtTime(beat) {
  const p = store.project;
  const bpb = p.beatsPerBar;
  if (beat < 0) return `Count ${Math.floor(beat + bpb) + 1}`;
  const bar = Math.floor(beat / bpb) + 1;
  const bt = Math.floor(beat % bpb) + 1;
  const six = Math.floor((beat % 1) * 4) + 1;
  return `${bar}.${bt}.${six}`;
}

function tick() {
  const playing = C.isPlaying();
  const beat = C.currentBeat();
  timelineFrame(beat, playing);
  editorFrame(beat, playing);
  $('time-bars').textContent = fmtTime(beat);
  const secs = Math.max(0, (beat * 60) / store.project.bpm);
  $('time-secs').textContent = `${Math.floor(secs / 60)}:${(secs % 60).toFixed(1).padStart(4, '0')}`;
  if (store.ui.recording?.input === 'mic') $('in-meter').firstElementChild.style.height = Math.min(100, app.recorder.level() * 140) + '%';
  requestAnimationFrame(tick);
}

boot();
