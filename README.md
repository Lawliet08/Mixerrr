# Mixerrr 🎛️

A music mixer that runs in your browser. Hum a tune, beatbox a beat, play an instrument or
record your voice, and Mixerrr keeps everything on the same beat and tempo so you can cut,
loop and mix it.

![Mixerrr](docs/screenshot.png)

## What it does

- **🎤 Hum → instrument.** Hum or sing a melody and it's turned into notes (pitch tracking,
  auto-tuning, snapped to the beat grid and the detected key). Play it back on any of
  over 100 real sampled instruments: grand, bright and electric pianos, organs, mallets,
  acoustic, electric and bass guitars, solo and ensemble strings, choirs, brass, woodwinds,
  synths and world instruments.
- **🥁 Beatbox → drums.** "Boom / psh / tss" becomes kick, snare and hi-hat on the drum kit.
  Seven sampled kits (Studio, Room, Rock, Electronic, 808, Jazz, Brush) with velocity layers
  and hi-hat choke.
- **🎹 Play instruments.** Use your computer keyboard (`A W S E D F T G Y H U J K…`), the
  on-screen keys/pads, or a USB/Bluetooth MIDI keyboard. Record what you play, quantized
  to the grid.
- **🎙 Record audio.** Voice or a real instrument, with count-in, metronome and latency
  correction.
- **✨ Add matching instruments.** Detects your melody's key, picks chords that fit each
  bar, and writes chords, a bass line and a drum beat in the same key and tempo.
- **Same beat, same tempo.** One project BPM (type it or tap it). Instrument parts follow
  it, and audio clips can be synced: imported files get their BPM detected and are
  varispeeded to match, or you can "Fit to N bars".
- **Cut & loop.** Drag clips to move them (Alt-drag copies), drag the right edge to loop or
  extend, drag the left edge to trim, use ✂ to cut, or split at the playhead. The loop region
  on the ruler repeats a section while you build it.
- **🎧 AI audio tools.** On any recording or imported song: split it into Vocals and
  Instrumental tracks, remove the vocals (karaoke), keep only the vocals, clean up background
  noise (hiss, hum, fans), auto-tune to the song's key, change pitch without changing speed,
  match the project tempo without changing pitch, normalize, fade and reverse. Processing runs
  in a background worker with a progress bar.
- **Edit.** Piano roll for melodies, step sequencer with presets for drums (Pop, Rock,
  Hip-hop, House, Trap, Reggaeton, Funk, Half-time), and transpose, quantize and fix-to-key.
- **Sound & mix.** Per track: any instrument or kit, one-tap sound presets (Vocal polish, Radio
  voice, Big room, Punchy drums, Lo-fi…), 3-band EQ, compressor, drive, tempo-synced echo and
  reverb. A Mix tab with faders, pan, mute/solo and meters, plus a master limiter.
- **Export** the whole song, the loop region, or stems (one WAV per track).
- **Projects.** Keep as many songs as you like. Everything autosaves in the browser.
- **Undo/redo** for every edit, including audio processing.

## Run it

You need [Node.js](https://nodejs.org) 18 or newer. There are no dependencies to install.

```bash
npm start
```

Then open <http://localhost:5173> in Chrome, Edge, Firefox or Safari and allow the microphone
when asked. The mic only works on `localhost` or `https`, so opening `index.html` directly
from disk won't record. Any static host works too, for example GitHub Pages.

Use **headphones** when recording over a beat. On speakers, the beat leaks into the mic.

## Android app

The `android/` folder wraps Mixerrr in a native Android app (Android 8.0+). It runs the same
web code in a WebView, with a phone-friendly landscape layout and touch support. It also
handles the microphone permission, picks audio files to import, and saves exported WAVs to
`Downloads/Mixerrr`.

To build the APK you need JDK 17+ and the Android SDK (platform 35):

```bash
cd android
./gradlew assembleRelease
```

The APK lands in `android/app/build/outputs/apk/release/app-release.apk`. It is signed with
a debug key so you can sideload it: copy it to your phone, open it, and allow
"Install unknown apps" when Android asks.

## Using it

Everything starts from **＋ Create**: hum a melody, beatbox a beat, record audio, play an
instrument, open the drum machine, add an auto band, split a song, or import audio.
Tap a clip to edit it in the bottom panel. Its tabs are **Edit** (the clip), **Sound**
(the track's instrument and effects), **Mix** and **Play** (keyboard or drum pads).

## Shortcuts

| Key | Action |
| --- | --- |
| Space | Play / pause (stops recording) |
| R | Record into the selected track |
| Enter | Back to start |
| C / Esc | Cut tool on/off / back to move |
| Q / M | Loop on/off / metronome on/off |
| Ctrl+E | Split the selected clip at the playhead |
| Ctrl+D | Duplicate clip |
| Delete | Delete clip |
| Ctrl+Z / Ctrl+Shift+Z | Undo / redo |
| Z / X | Keyboard octave down / up |
| Ctrl + scroll | Zoom the timeline |

## How it's built

Plain JavaScript modules and the Web Audio API. There's no framework and no build step.

```
js/
  state.js            project model, clip/loop math, undo, events
  controller.js       transport, recording, clip ops, import/export
  tools.js            audio clip processing (vocal split, cleanup, auto-tune, stretch…)
  audio/              sampler, synth instruments + drum kit, mixer, scheduler, mic recorder
  analysis/pitch.js   YIN pitch tracking → notes, key detection
  analysis/rhythm.js  BPM detection, beatbox onset + timbre classification
  analysis/dsp.js     STFT vocal separation, spectral denoise, WSOLA stretch, pitch shift
  analysis/worker.js  runs dsp.js off the main thread
  compose.js          chord picking, bass and drum generation
  ui/                 timeline, edit / sound / mix / play tabs, piano roll, step sequencer
samples/              one MP3 per instrument / kit + index.json (zones, loop points)
tools/build_samples.py renders samples/ from a SoundFont
tests/                unit tests for the analysis and clip math (npm test)
```

### Instrument samples

Every note of every instrument is a real recording rendered from the
[MuseScore General](https://musescore.org/en/handbook/3/soundfonts-and-sfz-files) SoundFont
(MIT, with parts CC0 / public domain; see `samples/LICENSE.txt`). Pianos are sampled every
4 semitones at 3 velocities, other instruments every 3 semitones, sustained sounds are
seamlessly looped, and each instrument loads only when a track uses it. To rebuild:

```bash
sudo apt-get install fluidsynth ffmpeg musescore-general-soundfont-lossless
```

```bash
python3 tools/build_samples.py
```
