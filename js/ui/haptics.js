// Small taps of the vibration motor for touches that should feel physical: pads and keys,
// switches, snapping, the count-in. In the Android app this uses the phone's own keyboard-style
// haptics (and follows its touch-feedback setting); on other phones' browsers a very short buzz
// is used only for pads, keys and confirmations; elsewhere nothing happens.

const bridge = typeof window !== 'undefined' && window.MixerrrAndroid;
const native = !!(bridge && typeof bridge.haptic === 'function');
const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const BUZZ = { tap: 6, confirm: [10, 40, 10], reject: [20, 30, 20] };
let last = 0;

/** kind: 'tick' (switch, snap) | 'tap' (pad, key) | 'press' (button) | 'confirm' | 'reject' */
export function haptic(kind = 'tick') {
  const now = performance.now();
  if (kind === 'tick' && now - last < 35) return; // a burst of snaps feels like one buzz
  last = now;
  try {
    if (native) bridge.haptic(kind);
    else if (coarse && BUZZ[kind] && navigator.vibrate) navigator.vibrate(BUZZ[kind]);
  } catch {}
}
