// Sonidos cortos sintetizados (sin archivos): jugada, captura, jaque y fin.
let ctx = null;
let on = true;
try { on = localStorage.getItem('alfil.sound') !== '0'; } catch { /* sin almacenamiento */ }

export const soundOn = () => on;
export function toggleSound() {
  on = !on;
  try { localStorage.setItem('alfil.sound', on ? '1' : '0'); } catch { /* nada */ }
  return on;
}

function tone(freq, dur, type = 'triangle', gain = 0.18, when = 0) {
  const t = ctx.currentTime + when;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  o.frequency.exponentialRampToValueAtTime(freq * 0.6, t + dur);
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + dur);
}

export function playSound(kind) {
  if (!on) return;
  try {
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    if (kind === 'capture') { tone(260, 0.09, 'square', 0.08); tone(180, 0.12, 'triangle', 0.16, 0.02); }
    else if (kind === 'check') { tone(520, 0.08, 'triangle', 0.14); tone(700, 0.1, 'triangle', 0.12, 0.07); }
    else if (kind === 'end') { tone(440, 0.15); tone(330, 0.2, 'triangle', 0.15, 0.12); tone(262, 0.35, 'triangle', 0.15, 0.26); }
    else tone(320, 0.07, 'triangle', 0.16);
  } catch { /* audio no disponible */ }
}
