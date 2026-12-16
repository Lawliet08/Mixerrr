# Mixerrr 🎛️

A music mixer that runs in your browser. Hum a tune, beatbox a beat, play an instrument or
record your voice, and Mixerrr keeps everything on the same beat and tempo so you can cut,
loop and mix it.

![Mixerrr](docs/screenshot.png)

## What it does

- **🎓 Made for beginners.** A 3-step welcome, a guided tour that points at each part of the
  screen, and a Help screen (the **?** button) with searchable "How do I…?" answers and music
  words explained in plain language.
- **✨ Hum a song.** After the welcome: pick a vibe (Pop, Lo-fi, Rock, Hip-hop, House, Ballad),
  hum four bars after the count-in, and get a looping song with chords, bass and drums that
  follow your tune. While you hum, your tune is drawn as a live line, higher notes higher up.
  Switch the style or the melody's instrument while it plays, then keep editing or save it.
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
  extend, drag the left edge to trim, use the scissors to cut, or split at the playhead. The loop region
  on the ruler repeats a section while you build it.
- **🎧 AI audio tools.** On any recording or imported song: clean up background
  noise (hiss, hum, fans), auto-tune to the song's key, change pitch without changing speed,
  match the project tempo without changing pitch, normalize, fade and reverse. Processing runs
  in a background worker with a progress bar.
- **Edit.** Piano roll for melodies, step sequencer with presets for drums (Pop, Rock,
  Hip-hop, House, Trap, Reggaeton, Funk, Half-time), and transpose, quantize and fix-to-key.
- **Sound & mix.** Per track: any instrument or kit, one-tap sound presets (Vocal polish, Radio
  voice, Big room, Punchy drums, Lo-fi…), 3-band EQ, compressor, drive, tempo-synced echo and
  reverb. A Mix tab with faders, pan, mute/solo and meters, plus a master limiter.
- **Export in any format.** The whole song, the loop section, or stems (one file per track,
  packed in a .zip), as:
  - **WAV**: 16-bit, 24-bit or 32-bit float, at 44.1, 48 or 96 kHz
  - **MP3**: 128–320 kbps, gapless (players and DAWs trim the encoder delay, so stems line up)
  - **M4A (AAC)**: 128–320 kbps, using the browser's or the phone's own AAC encoder
  - **FLAC**: lossless 16- or 24-bit, up to 96 kHz, with an MD5 checksum
  - **OGG (Vorbis)**: three quality levels
  - **MIDI**: every instrument and drum part with its General MIDI sound, for FL Studio,
    GarageBand, Ableton or any DAW

  Title, artist, BPM and cover art (your own picture, or one drawn from the song title) are
  written into every audio file. 16-bit exports are dithered with a fixed pattern, so exporting a
  song again gives the same sound. On Android, **Share** sends the file straight to WhatsApp, Drive,
  email and other apps.
- **Import MIDI.** Open a .mid file and each part becomes an editable instrument or drum track.
- **Projects.** Keep as many songs as you like. Everything autosaves in the browser. **Back up**
  a project to one `.mixerrr` file (the arrangement plus lossless FLAC audio) and open it on
  any other device.
- **Undo/redo** for every edit, including audio processing.
- **Feels like an app.** A launch screen, the Inter typeface, a light by the time display that
  blinks on every beat, smooth sheets and dialogs, and on the Android app a small click you can
  feel when you tap pads, keys, steps and buttons, snap a clip into place or count in (it follows
  the phone's "touch feedback" setting).
- **Themes.** Nine colour themes in the menu: Midnight, Daylight, Black, Ocean, Forest,
  Sunset, Neon, Studio and Paper, each shown as a small live preview of the app. **Match my
  phone** switches between dark and light with the phone. The theme changes with a short fade,
  is remembered, and is in place before the first frame is drawn, so the app never flashes
  another colour. A test checks that the text in every theme stays easy to read.
- **Light on your phone.** Nothing is redrawn while the song is still, and the playhead and the
  beat light run on the graphics chip instead of being redrawn every frame. Instruments load only
  when a track uses them, and the least-used ones are unloaded when memory gets tight. The MP3
  and OGG encoders load only when you export.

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
handles the microphone permission, picks audio, MIDI and backup files to import, saves exports
to `Downloads/Mixerrr`, opens the share sheet, encodes M4A with the phone's own AAC encoder,
and gives touch feedback through the phone's own haptics. The status bar, navigation bar and
launch background take the chosen theme's colours, and **Match my phone** follows Android's
dark theme setting as it changes.

To build the APK you need JDK 17+ and the Android SDK (platform 35):

```bash
cd android
./gradlew assembleRelease
```

The APK lands in `android/app/build/outputs/apk/release/app-release.apk`. It is signed with
a debug key so you can sideload it: copy it to your phone, open it, and allow
"Install unknown apps" when Android asks.

## Using it

Everything starts from **＋ Create**: hum a whole song (the guided flow that also opens on
your first visit), hum a melody, beatbox a beat, record audio, play an
instrument, open the drum machine, add an auto band, or import audio.
Tap a clip to edit it in the bottom panel. Its tabs are **Edit** (the clip), **Sound**
(the track's instrument, sound presets and fine-tuning), **Mix** and **Play** (keyboard or
drum pads). Drag the handle on the panel's top edge, or the empty part of its tab bar, to make
it taller or shorter. Mixerrr remembers the size.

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
  tools.js            audio clip processing (cleanup, auto-tune, stretch…)
  audio/              sampler, synth instruments + drum kit, mixer, scheduler, mic recorder
  analysis/pitch.js   YIN pitch tracking → notes, key detection
  analysis/rhythm.js  BPM detection, beatbox onset + timbre classification
  analysis/dsp.js     spectral denoise, WSOLA stretch, pitch shift
  analysis/worker.js  runs dsp.js off the main thread
  compose.js          chord picking, bass and drum generation
  ui/                 timeline, edit / sound / mix / play tabs, piano roll, step sequencer
  ui/icons.js         the icon helper (the icons themselves are an SVG sprite in index.html)
  ui/haptics.js       touch feedback (the Android app's haptics, or vibration in a phone browser)
  ui/theme.js         the colour themes: switching, remembering, and colours for the canvases
  ui/themepick.js     the theme picker with its live previews
  export/             WAV, FLAC, MP3, OGG, M4A, MIDI and ZIP writers, song details and cover art
  vendor/             LAME MP3 and Ogg Vorbis encoders (WebAssembly)
css/style.css         the whole look; each theme is one block of colour variables near the top
samples/              one MP3 per instrument / kit + index.json (zones, loop points)
tools/build_samples.py renders samples/ from a SoundFont
tools/build_icons.py  writes the icon sprite into index.html from Lucide's SVG files
tests/                unit tests for the analysis, clip math, export and themes (npm test)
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

### Encoders

FLAC, WAV, M4A packaging, MIDI and ZIP are written from scratch in `js/export/`. MP3 and Ogg
Vorbis use [wasm-media-encoders](https://github.com/arseneyr/wasm-media-encoders) (MIT), which
compiles LAME (LGPL) and libvorbis (BSD) to WebAssembly. It ships unmodified as its own file in
`js/vendor/` (see `js/vendor/LICENSES.txt`).

### Typeface

The interface uses [Inter](https://rsms.me/inter/) by Rasmus Andersson (SIL Open Font License
1.1; see `css/fonts/LICENSE-Inter.txt`). It ships as one 47 KB variable font file with the Latin
letters, taken from the `@fontsource-variable/inter` package, so it works offline and looks the
same on every phone.

### Icons

The icons are from [Lucide](https://lucide.dev/) (ISC; some are derived from Feather, MIT),
inlined in `index.html` as one SVG sprite so they need no extra download. To change the set,
edit the list in `tools/build_icons.py` and run it on the `icons/` folder of the
`lucide-static` package:

```bash
python3 tools/build_icons.py node_modules/lucide-static/icons
```
