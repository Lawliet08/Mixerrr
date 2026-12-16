#!/usr/bin/env python3
"""Render Mixerrr's sampled instruments and drum kits from the MuseScore General soundfont.

Needs: fluidsynth, ffmpeg (with libmp3lame), numpy and the MuseScore General soundfont
(Debian/Ubuntu: `apt install fluidsynth ffmpeg musescore-general-soundfont-lossless`).

    python3 tools/build_samples.py            # everything
    python3 tools/build_samples.py piano tr808  # just these

Output: samples/<id>.mp3 (all notes of one instrument packed into one file) and
samples/index.json (where each note sits in its file, loop points, ranges, categories).
Every file starts with a click marker at MARKER seconds; the app finds it after decoding to
cancel out any encoder delay, so note offsets stay sample-accurate in every browser.
"""
import json, os, struct, subprocess, sys, tempfile
import numpy as np

SF2 = os.environ.get('SF2', '/usr/share/sounds/sf2/MuseScore_General_Full.sf2')
SR = 44100
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'samples')
MARKER = 0.05
GAP = 0.02  # silence between packed notes

# id, name, category, (bank, program), (low, high), options
# opts: layers=[velocities], sus=True for sustained sounds (looped), hold=seconds, tail=seconds, rel=release seconds
P = dict  # shorthand
CATALOG = [
    # Pianos & keys
    ("piano", "Grand Piano", "Pianos", (0, 0), (21, 108), P(layers=[45, 85, 120], step=4, hold=4.0, tail=0.6, rel=0.3)),
    ('brightpiano', 'Bright Piano', 'Pianos', (0, 1), (21, 108), P(layers=[55, 115], step=4, hold=4.0, tail=0.6, rel=0.3)),
    ('mellowpiano', 'Mellow Grand', 'Pianos', (8, 0), (21, 108), P(layers=[55, 115], step=4, hold=4.0, tail=0.6, rel=0.3)),
    ('honkytonk', 'Honky-Tonk Piano', 'Pianos', (0, 3), (21, 108), P(hold=3.5, rel=0.3)),
    ('epiano', 'Electric Piano', 'Pianos', (0, 4), (28, 103), P(layers=[55, 115], hold=4.0, rel=0.3)),
    ('fmpiano', 'FM Electric Piano', 'Pianos', (0, 5), (28, 103), P(layers=[55, 115], hold=3.5, rel=0.3)),
    ('harpsichord', 'Harpsichord', 'Pianos', (0, 6), (29, 89), P(hold=3.0, rel=0.25)),
    ('clavinet', 'Clavinet', 'Pianos', (0, 7), (36, 96), P(hold=1.8, rel=0.1)),
    # Organs & reeds
    ('organ', 'Drawbar Organ', 'Organs', (0, 16), (36, 96), P(sus=True, rel=0.08)),
    ('percorgan', 'Percussive Organ', 'Organs', (0, 17), (36, 96), P(sus=True, rel=0.08)),
    ('rockorgan', 'Rock Organ', 'Organs', (0, 18), (36, 96), P(sus=True, rel=0.1)),
    ('churchorgan', 'Church Organ', 'Organs', (0, 19), (24, 96), P(sus=True, rel=0.5)),
    ('accordion', 'Accordion', 'Organs', (0, 21), (41, 89), P(sus=True, rel=0.12)),
    ('harmonica', 'Harmonica', 'Organs', (0, 22), (60, 96), P(sus=True, rel=0.1)),
    # Mallets & bells
    ('celesta', 'Celesta', 'Mallets', (0, 8), (60, 108), P(hold=2.5, rel=0.4)),
    ('glockenspiel', 'Glockenspiel', 'Mallets', (0, 9), (72, 108), P(hold=2.0, rel=0.6)),
    ('musicbox', 'Music Box', 'Mallets', (0, 10), (60, 108), P(hold=2.5, rel=0.6)),
    ('vibraphone', 'Vibraphone', 'Mallets', (0, 11), (53, 89), P(hold=3.5, rel=0.8)),
    ('marimba', 'Marimba', 'Mallets', (0, 12), (45, 96), P(layers=[60, 115], hold=1.6, rel=0.3)),
    ('xylophone', 'Xylophone', 'Mallets', (0, 13), (65, 108), P(hold=1.2, rel=0.3)),
    ('bell', 'Tubular Bells', 'Mallets', (0, 14), (60, 77), P(hold=4.0, rel=1.2)),
    ('kalimba', 'Kalimba', 'Mallets', (0, 108), (48, 96), P(hold=2.0, rel=0.4)),
    ('steeldrums', 'Steel Drums', 'Mallets', (0, 114), (52, 88), P(hold=2.0, rel=0.4)),
    # Guitars
    ('nylonguitar', 'Nylon Guitar', 'Guitars', (0, 24), (40, 84), P(layers=[60, 115], hold=3.0, rel=0.2)),
    ('steelguitar', 'Acoustic Guitar', 'Guitars', (0, 25), (40, 84), P(layers=[60, 115], hold=3.0, rel=0.2)),
    ('twelvestring', '12-String Guitar', 'Guitars', (8, 25), (40, 84), P(hold=3.0, rel=0.2)),
    ('jazzguitar', 'Jazz Guitar', 'Guitars', (0, 26), (40, 86), P(hold=3.0, rel=0.15)),
    ('cleanguitar', 'Clean Electric', 'Guitars', (0, 27), (40, 86), P(layers=[60, 115], hold=3.0, rel=0.15)),
    ('funkguitar', 'Funk Guitar', 'Guitars', (8, 28), (40, 86), P(hold=1.2, rel=0.08)),
    ('mutedguitar', 'Palm-Muted Guitar', 'Guitars', (0, 28), (40, 86), P(hold=1.0, rel=0.08)),
    ('overdrive', 'Overdrive Guitar', 'Guitars', (0, 29), (40, 86), P(sus=True, rel=0.15)),
    ('distortion', 'Distortion Guitar', 'Guitars', (0, 30), (40, 86), P(sus=True, rel=0.15)),
    ('ukulele', 'Ukulele', 'Guitars', (8, 24), (60, 84), P(hold=2.0, rel=0.15)),
    ('mandolin', 'Mandolin', 'Guitars', (16, 25), (55, 88), P(hold=2.0, rel=0.15)),
    ('banjo', 'Banjo', 'Guitars', (0, 105), (48, 84), P(hold=2.0, rel=0.15)),
    # Bass
    ('uprightbass', 'Upright Bass', 'Bass', (0, 32), (28, 60), P(layers=[60, 115], hold=2.5, rel=0.15)),
    ('fingerbass', 'Electric Bass', 'Bass', (0, 33), (28, 64), P(layers=[60, 115], hold=2.5, rel=0.12)),
    ('pickbass', 'Picked Bass', 'Bass', (0, 34), (28, 64), P(hold=2.5, rel=0.1)),
    ('fretless', 'Fretless Bass', 'Bass', (0, 35), (28, 64), P(hold=2.5, rel=0.15)),
    ('slapbass', 'Slap Bass', 'Bass', (0, 36), (28, 64), P(layers=[60, 120], hold=2.0, rel=0.1)),
    ('synthbass1', 'Synth Bass', 'Bass', (0, 38), (24, 64), P(sus=True, rel=0.08)),
    ('synthbass2', 'Synth Bass 2', 'Bass', (0, 39), (24, 64), P(sus=True, rel=0.08)),
    # Strings
    ('strings', 'String Ensemble', 'Strings', (0, 48), (28, 96), P(sus=True, rel=0.4)),
    ('slowstrings', 'Lush Strings', 'Strings', (0, 49), (28, 96), P(sus=True, rel=0.6)),
    ('violin', 'Violin', 'Strings', (0, 40), (55, 100), P(sus=True, rel=0.25)),
    ('viola', 'Viola', 'Strings', (0, 41), (48, 88), P(sus=True, rel=0.25)),
    ('cello', 'Cello', 'Strings', (0, 42), (36, 76), P(sus=True, rel=0.3)),
    ('contrabass', 'Contrabass', 'Strings', (0, 43), (28, 60), P(sus=True, rel=0.3)),
    ('tremolo', 'Tremolo Strings', 'Strings', (0, 44), (28, 96), P(sus=True, rel=0.3)),
    ('pizzicato', 'Pizzicato Strings', 'Strings', (0, 45), (28, 96), P(hold=1.2, rel=0.2)),
    ('harp', 'Harp', 'Strings', (0, 46), (24, 103), P(layers=[60, 115], hold=4.0, rel=0.8)),
    ('synthstrings', 'Synth Strings', 'Strings', (0, 50), (28, 96), P(sus=True, rel=0.4)),
    ('orchpad', 'Orchestral Pad', 'Strings', (8, 48), (28, 96), P(sus=True, rel=0.6)),
    ('timpani', 'Timpani', 'Strings', (0, 47), (36, 60), P(layers=[60, 120], hold=3.0, rel=0.5)),
    ('orchhit', 'Orchestra Hit', 'Strings', (0, 55), (36, 84), P(hold=1.5, rel=0.3)),
    # Voices
    ('choir', 'Choir Aahs', 'Voices', (0, 52), (36, 84), P(sus=True, rel=0.5)),
    ('oohs', 'Voice Oohs', 'Voices', (0, 53), (36, 84), P(sus=True, rel=0.4)),
    ('synthvoice', 'Synth Voice', 'Voices', (0, 54), (36, 84), P(sus=True, rel=0.4)),
    ('solovox', 'Solo Vox', 'Voices', (0, 85), (48, 84), P(sus=True, rel=0.3)),
    # Brass
    ('brass', 'Brass Section', 'Brass', (0, 61), (36, 84), P(sus=True, layers=[70, 120], rel=0.2)),
    ('trumpet', 'Trumpet', 'Brass', (0, 56), (54, 86), P(sus=True, layers=[70, 120], rel=0.15)),
    ('mutedtrumpet', 'Muted Trumpet', 'Brass', (0, 59), (54, 86), P(sus=True, rel=0.15)),
    ('trombone', 'Trombone', 'Brass', (0, 57), (34, 74), P(sus=True, rel=0.2)),
    ('frenchhorn', 'French Horns', 'Brass', (0, 60), (34, 77), P(sus=True, rel=0.25)),
    ('tuba', 'Tuba', 'Brass', (0, 58), (28, 58), P(sus=True, rel=0.2)),
    ('synthbrass', 'Synth Brass', 'Brass', (0, 62), (36, 84), P(sus=True, rel=0.2)),
    # Woodwinds
    ('flute', 'Flute', 'Woodwinds', (0, 73), (60, 96), P(sus=True, rel=0.15)),
    ('piccolo', 'Piccolo', 'Woodwinds', (0, 72), (74, 108), P(sus=True, rel=0.12)),
    ('recorder', 'Recorder', 'Woodwinds', (0, 74), (60, 96), P(sus=True, rel=0.12)),
    ('panflute', 'Pan Flute', 'Woodwinds', (0, 75), (60, 96), P(sus=True, rel=0.2)),
    ('clarinet', 'Clarinet', 'Woodwinds', (0, 71), (50, 91), P(sus=True, rel=0.12)),
    ('oboe', 'Oboe', 'Woodwinds', (0, 68), (58, 91), P(sus=True, rel=0.12)),
    ('bassoon', 'Bassoon', 'Woodwinds', (0, 70), (34, 72), P(sus=True, rel=0.15)),
    ('sopranosax', 'Soprano Sax', 'Woodwinds', (0, 64), (56, 87), P(sus=True, rel=0.12)),
    ('altosax', 'Alto Sax', 'Woodwinds', (0, 65), (49, 80), P(sus=True, layers=[70, 120], rel=0.12)),
    ('tenorsax', 'Tenor Sax', 'Woodwinds', (0, 66), (44, 75), P(sus=True, layers=[70, 120], rel=0.12)),
    ('barisax', 'Baritone Sax', 'Woodwinds', (0, 67), (36, 68), P(sus=True, rel=0.12)),
    ('whistle', 'Whistle', 'Woodwinds', (0, 78), (60, 96), P(sus=True, rel=0.1)),
    ('ocarina', 'Ocarina', 'Woodwinds', (0, 79), (60, 96), P(sus=True, rel=0.12)),
    # Synths (sampled)
    ('squarelead', 'Square Lead', 'Synths', (0, 80), (36, 96), P(sus=True, rel=0.1)),
    ('sawlead', 'Saw Lead', 'Synths', (0, 81), (36, 96), P(sus=True, rel=0.1)),
    ('supersaw', 'Detuned Saw', 'Synths', (20, 81), (36, 96), P(sus=True, rel=0.15)),
    ('charang', 'Charang Lead', 'Synths', (0, 84), (36, 96), P(sus=True, rel=0.12)),
    ('basslead', 'Bass & Lead', 'Synths', (0, 87), (28, 84), P(sus=True, rel=0.1)),
    ('polysynth', 'Polysynth', 'Synths', (0, 90), (36, 96), P(sus=True, rel=0.3)),
    ('warmpad', 'Warm Pad', 'Synths', (0, 89), (36, 96), P(sus=True, rel=0.8)),
    ('halopad', 'Halo Pad', 'Synths', (0, 94), (36, 96), P(sus=True, rel=0.8)),
    ('sweeppad', 'Sweep Pad', 'Synths', (0, 95), (36, 96), P(sus=True, rel=0.8)),
    ('fantasia', 'Fantasia', 'Synths', (0, 88), (36, 96), P(hold=3.0, rel=0.8)),
    ('crystal', 'Crystal', 'Synths', (0, 98), (48, 96), P(hold=3.0, rel=0.8)),
    ('atmosphere', 'Atmosphere', 'Synths', (0, 99), (36, 96), P(hold=3.0, rel=0.8)),
    # World
    ('sitar', 'Sitar', 'World', (0, 104), (48, 84), P(hold=3.0, rel=0.2)),
    ('koto', 'Koto', 'World', (0, 107), (55, 91), P(hold=2.5, rel=0.2)),
    ('shamisen', 'Shamisen', 'World', (0, 106), (50, 86), P(hold=2.0, rel=0.15)),
    ('fiddle', 'Fiddle', 'World', (0, 110), (55, 96), P(sus=True, rel=0.2)),
    ('bagpipe', 'Bagpipe', 'World', (0, 109), (55, 80), P(sus=True, rel=0.15)),
    ('shakuhachi', 'Shakuhachi', 'World', (0, 77), (55, 91), P(sus=True, rel=0.2)),
    ('dulcimer', 'Dulcimer', 'World', (0, 15), (48, 96), P(hold=2.5, rel=0.3)),
]

# Drum kits: the 10 pads of the app's drum tracks, as General MIDI drum notes.
DRUM_PADS = [('Kick', 36), ('Snare', 38), ('Clap', 39), ('Closed Hat', 42), ('Open Hat', 46),
             ('Low Tom', 45), ('High Tom', 50), ('Rim', 37), ('Crash', 49), ('Ride', 51)]
KITS = [
    ('standard', 'Studio Kit', 0), ('room', 'Room Kit', 8), ('power', 'Rock Kit', 16),
    ('electronic', 'Electronic Kit', 24), ('tr808', '808 Kit', 25), ('jazz', 'Jazz Kit', 32),
    ('brush', 'Brush Kit', 40),
]
DRUM_LAYERS = [45, 85, 122]


# ---------------- MIDI ----------------

def vlq(n):
    out = [n & 0x7F]
    n >>= 7
    while n:
        out.insert(0, (n & 0x7F) | 0x80)
        n >>= 7
    return bytes(out)


def write_midi(path, events):
    """events: list of (time_ms, bytes). 1 tick = 1 ms (tempo 1,000,000 us per 1000-tick beat)."""
    events = sorted(events, key=lambda e: e[0])
    trk = bytearray(b'\x00\xff\x51\x03\x0f\x42\x40')
    last = 0
    for t, msg in events:
        trk += vlq(int(t - last)) + msg
        last = int(t)
    trk += b'\x00\xff\x2f\x00'
    with open(path, 'wb') as f:
        f.write(b'MThd' + struct.pack('>IHHH', 6, 0, 1, 1000))
        f.write(b'MTrk' + struct.pack('>I', len(trk)) + trk)


def render(events, seconds):
    with tempfile.TemporaryDirectory() as d:
        mid, wav = os.path.join(d, 'x.mid'), os.path.join(d, 'x.wav')
        write_midi(mid, events)
        subprocess.run(['fluidsynth', '-ni', '-q', '-g', '0.5', '-R', '0', '-C', '0', '-r', str(SR), '-O', 'float',
                        '-o', 'synth.polyphony=256', '-F', wav, SF2, mid], check=True, capture_output=True)
        raw = open(wav, 'rb').read()
    # minimal WAV reader (float32 stereo)
    i = raw.find(b'data')
    n = struct.unpack('<I', raw[i + 4:i + 8])[0]
    x = np.frombuffer(raw[i + 8:i + 8 + n], dtype='<f4').reshape(-1, 2).T.copy()
    need = int(seconds * SR)
    if x.shape[1] < need:
        x = np.pad(x, ((0, 0), (0, need - x.shape[1])))
    return x


# ---------------- sample clean-up ----------------

def onset(x, thresh):
    env = np.abs(x).max(axis=0)
    idx = np.argmax(env > thresh)
    return max(0, idx - int(0.002 * SR))


def tail_end(x, floor):
    env = np.abs(x).max(axis=0)
    above = np.nonzero(env > floor)[0]
    return int(above[-1]) + 1 if len(above) else x.shape[1]


def find_loop(x, W=2048):
    """Loop the steadiest stretch of the sustain (so held notes don't pump), with the closest
    matching waveform at the seam and a baked crossfade. Returns None if nothing is steady."""
    m = x.mean(axis=0)
    hop = int(0.01 * SR)
    n = len(m) // hop
    p = np.array([np.mean(m[k * hop:(k + 1) * hop] ** 2) for k in range(n)])
    # 60 ms smoothed level in dB (smooths out vibrato/tremolo)
    sm = np.convolve(p, np.ones(6) / 6, mode='same')
    db = 10 * np.log10(sm + 1e-12)
    first, last = 50, n - 10  # skip the 0.5 s attack and the very end
    best = None
    for L in range(160, 59, -20):  # loop length 1.6 s down to 0.6 s
        for k in range(first, last - L, 2):
            edge = abs(float(db[k:k + 8].mean() - db[k + L - 8:k + L].mean()))  # level jump at the seam
            score = edge + 0.15 * float(db[k:k + L].std()) - 0.002 * L
            if best is None or score < best[0]:
                best = (score, k, L)
    if not best or db[best[1]:best[1] + best[2]].mean() < db.max() - 40:
        return None
    ls = best[1] * hop
    le0 = (best[1] + best[2]) * hop
    # upward zero crossing near ls
    a, b = max(1, ls - 400), ls + 400
    zc = np.nonzero((m[a:b][:-1] <= 0) & (m[a:b][1:] > 0))[0]
    if len(zc):
        ls = a + int(zc[np.argmin(np.abs(zc + a - ls))]) + 1
    ref = m[ls:ls + W]
    lo, hi = le0 - 1500, min(le0 + 1500, len(m) - W - 1)
    if hi <= lo or lo <= ls + W:
        return None
    from numpy.lib.stride_tricks import sliding_window_view as swv
    win = swv(m[lo:hi + W], W)[:hi - lo]
    num = win @ ref
    den = np.sqrt((win * win).sum(axis=1) * (ref @ ref)) + 1e-12
    le = lo + int(np.argmax(num / den))
    F = min(int(0.1 * SR), ls, (le - ls) // 3)
    w = np.linspace(0, 1, F, dtype=np.float32)
    for c in range(x.shape[0]):
        a_ = x[c, le - F:le].copy()
        b_ = x[c, ls - F:ls]
        x[c, le - F:le] = a_ * np.sqrt(1 - w) + b_ * np.sqrt(w)
        # what follows the loop end = what follows the loop start, so a decoder that shifts the
        # audio by a sample or two still lands on matching audio when it jumps back
        P = min(int(0.012 * SR), x.shape[1] - le)
        x[c, le:le + P] = x[c, ls:ls + P]
    return ls, le


def zones_for(lo, hi, step=3):
    ms = list(range(lo, hi + 1, step))
    if ms[-1] != hi:
        ms.append(hi)
    return ms


# ---------------- packing ----------------

def encode(x, path):
    stereo = x.shape[0] == 2
    data = (x.T if stereo else x[0]).astype('<f4').tobytes()
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'f32le', '-ar', str(SR), '-ac', '2' if stereo else '1',
                    '-i', '-', '-c:a', 'libmp3lame', '-q:a', '3' if stereo else '4', path], input=data, check=True)


def pack(clips, path, gain):
    """clips: list of (meta, audio[2,n], loop). Returns list of zone dicts with offsets in the packed file."""
    stereo = any(float(np.mean((c[1][0] - c[1][1]) ** 2)) > 0.02 * float(np.mean(c[1] ** 2)) + 1e-12 for c in clips)
    ch = 2 if stereo else 1
    parts = [np.zeros((ch, int(MARKER * SR)), np.float32)]
    click = np.zeros((ch, int(0.05 * SR)), np.float32)
    click[:, 0] = 0.9
    parts.append(click)
    pos = parts[0].shape[1] + click.shape[1]
    zones = []
    for meta, a, loop in clips:
        a = a * gain
        if not stereo:
            a = a.mean(axis=0, keepdims=True)
        z = dict(meta, o=round(pos / SR, 5), d=round(a.shape[1] / SR, 5))
        if loop:
            z['ls'] = round(loop[0] / SR, 5)
            z['le'] = round(loop[1] / SR, 5)
        zones.append(z)
        parts.append(a.astype(np.float32))
        parts.append(np.zeros((ch, int(GAP * SR)), np.float32))
        pos += a.shape[1] + int(GAP * SR)
    allx = np.concatenate(parts, axis=1)
    encode(allx, path)
    return zones, stereo


def level(clips):
    """Gain that brings the typical note to about -16 dBFS RMS (attack portion), without clipping."""
    rms = [float(np.sqrt(np.mean(a[:, :int(0.4 * SR)] ** 2))) for _, a, _ in clips]
    peak = max(float(np.abs(a).max()) for _, a, _ in clips)
    g = 0.158 / max(1e-6, float(np.median(rms)))
    return min(g, 0.95 / max(peak, 1e-6))


# ---------------- builders ----------------

def build_instrument(spec):
    iid, name, cat, (bank, prog), (lo, hi), o = spec
    sus = o.get('sus', False)
    hold = o.get('hold', 3.4 if sus else 3.0)
    tail = o.get('tail', 0.5)
    layers = o.get('layers', [100])
    ms = zones_for(lo, hi, o.get('step', 3))
    slot = hold + tail + 0.3
    ev = [(0, bytes([0xB0, 0, bank & 0x7F])), (0, bytes([0xB0, 32, 0])), (0, bytes([0xC0, prog])),
          (0, bytes([0xB0, 7, 127])), (0, bytes([0xB0, 11, 127]))]
    order = []
    t = 200
    for li, v in enumerate(layers):
        for m in ms:
            ev.append((t, bytes([0x90, m, v])))
            ev.append((t + hold * 1000, bytes([0x80, m, 0])))
            order.append((li, m, t / 1000))
            t += slot * 1000
    x = render(ev, t / 1000 + 1)
    clips = []
    for li, m, ts in order:
        a = x[:, int(ts * SR):int((ts + slot) * SR)].copy()
        s = onset(a, 2e-4)
        a = a[:, s:]
        loop = None
        if sus:
            held = a[:, :int(hold * SR)].copy()  # loop within the held part; the app does the release
            loop = find_loop(held)
            if loop:
                a = held[:, :loop[1] + int(0.05 * SR)]
        e = tail_end(a, 3e-4)
        if loop:
            e = max(e, loop[1] + 1)
        a = a[:, :e]
        f = min(int(0.02 * SR), a.shape[1])
        a[:, -f:] *= np.linspace(1, 0, f, dtype=np.float32)
        clips.append(({'m': m, 'l': li}, a, loop))
    g = level(clips)
    zones, stereo = pack(clips, os.path.join(OUT, iid + '.mp3'), g)
    return {'id': iid, 'name': name, 'cat': cat, 'gm': [bank, prog], 'range': [lo, hi], 'layers': layers, 'sus': sus,
            'rel': o.get('rel', 0.2), 'file': iid + '.mp3', 'stereo': stereo, 'zones': zones}


def build_kit(kid, name, prog):
    ev = [(0, bytes([0xC9, prog])), (0, bytes([0xB9, 7, 127])), (0, bytes([0xB9, 11, 127]))]
    order = []
    t = 200
    slot = 3.0
    for li, v in enumerate(DRUM_LAYERS):
        for pi, (_, note) in enumerate(DRUM_PADS):
            ev.append((t, bytes([0x99, note, v])))
            ev.append((t + 400, bytes([0x89, note, 0])))
            order.append((li, pi, t / 1000))
            t += slot * 1000
    x = render(ev, t / 1000 + 1)
    clips = []
    for li, pi, ts in order:
        a = x[:, int(ts * SR):int((ts + slot) * SR)].copy()
        a = a[:, onset(a, 3e-4):]
        a = a[:, :tail_end(a, 4e-4)]
        if a.shape[1] < 64:
            a = np.zeros((2, 64), np.float32)
        f = min(int(0.01 * SR), a.shape[1])
        a[:, -f:] *= np.linspace(1, 0, f, dtype=np.float32)
        clips.append(({'p': pi, 'l': li}, a, None))
    peak = max(float(np.abs(a).max()) for _, a, _ in clips)
    zones, stereo = pack(clips, os.path.join(OUT, 'kit-' + kid + '.mp3'), 0.9 / max(peak, 1e-6))
    return {'id': kid, 'name': name, 'gm': prog, 'layers': DRUM_LAYERS, 'file': 'kit-' + kid + '.mp3', 'stereo': stereo, 'zones': zones}


def main():
    os.makedirs(OUT, exist_ok=True)
    only = set(sys.argv[1:])
    idx_path = os.path.join(OUT, 'index.json')
    index = json.load(open(idx_path)) if os.path.exists(idx_path) and only else {'instruments': [], 'kits': [], 'pads': []}
    inst = {i['id']: i for i in index['instruments']}
    kits = {k['id']: k for k in index['kits']}
    for spec in CATALOG:
        if only and spec[0] not in only:
            continue
        print('instrument', spec[0], flush=True)
        inst[spec[0]] = build_instrument(spec)
    for kid, name, prog in KITS:
        if only and kid not in only:
            continue
        print('kit', kid, flush=True)
        kits[kid] = build_kit(kid, name, prog)
    order = [s[0] for s in CATALOG]
    index = {
        'source': 'Rendered from MuseScore General (MIT; parts CC0/public domain) by tools/build_samples.py',
        'marker': MARKER,
        'pads': [n for n, _ in DRUM_PADS],
        'instruments': [inst[i] for i in order if i in inst],
        'kits': [kits[k] for k, _, _ in KITS if k in kits],
    }
    with open(idx_path, 'w') as f:
        json.dump(index, f, separators=(',', ':'))
    print('done')


if __name__ == '__main__':
    main()
