// Efectos de sonido sintetizados en el momento (sin archivos ni licencias).

const RATE = 48000;
const env = (t, a, d) => (t < a ? t / a : Math.exp(-(t - a) / d));
const noise = () => Math.random() * 2 - 1;
const sine = (p) => Math.sin(2 * Math.PI * p);

const DEFS = {
  pop: ['Pop', 0.16, () => { let p = 0; return (t) => ((p += (900 * Math.exp(-t * 22) + 180) / RATE), sine(p) * env(t, 0.002, 0.035)); }],
  clic: ['Clic', 0.06, () => (t) => (noise() * 0.6 + sine(t * 2600)) * env(t, 0.0005, 0.007)],
  whoosh: ['Whoosh', 0.55, () => { let lp = 0; let bp = 0; return (t) => { const k = Math.sin((Math.PI * t) / 0.55); const f = 0.03 + 0.28 * k * k; lp += f * (noise() - lp); bp += 0.02 * (lp - bp); return (lp - bp) * k * k * 2.2; }; }],
  campana: ['Campana', 1.4, () => (t) => (sine(t * 1318) + 0.5 * sine(t * 2637) + 0.25 * sine(t * 3951)) * env(t, 0.002, 0.32) * 0.5],
  acierto: ['Acierto', 0.7, () => (t) => (t < 0.12 ? sine(t * 784) * env(t, 0.004, 0.12) : sine((t - 0.12) * 1175) * env(t - 0.12, 0.004, 0.2)) * 0.7],
  error: ['Error', 0.55, () => (t) => Math.sign(sine(t * (t < 0.22 ? 196 : 147))) * env(t % 0.22, 0.004, 0.16) * 0.3],
  golpe: ['Golpe', 0.8, () => { let p = 0; return (t) => ((p += (150 * Math.exp(-t * 16) + 42) / RATE), sine(p) * env(t, 0.002, 0.2) + noise() * env(t, 0.001, 0.012) * 0.4); }],
  subida: ['Subida', 1.2, () => { let p = 0; let lp = 0; return (t) => { const k = t / 1.2; p += (160 + 1300 * k * k) / RATE; lp += (0.05 + 0.3 * k) * (noise() - lp); return (sine(p) * 0.25 + lp * 0.7) * k * k * Math.min(1, (1.2 - t) * 60); }; }],
  camara: ['Cámara', 0.22, () => (t) => noise() * (env(t, 0.001, 0.012) + (t > 0.09 ? env(t - 0.09, 0.001, 0.02) : 0)) * 0.8],
  tecla: ['Tecla', 0.09, () => (t) => (noise() * 0.5 + sine(t * 420) * 0.6) * env(t, 0.0008, 0.012)],
};

export const SFX = Object.fromEntries(Object.entries(DEFS).map(([k, [label]]) => [k, label]));

/** Genera un efecto como archivo WAV. */
export function makeSfx(name) {
  const [, dur, make] = DEFS[name];
  const f = make();
  const n = Math.round(dur * RATE);
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, f(i / RATE) * 0.8 * Math.min(1, (n - i) / 200))) * 32767, true);
  return new Blob([buf], { type: 'audio/wav' });
}
