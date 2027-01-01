// Editar el vídeo borrando texto: lo que se ha dicho, palabra a palabra y con sus pausas, y los cortes que
// salen de borrar una parte. Funciones puras sobre la edición; la interfaz está en editor.js.

import { MIN_DUR } from './model.js';
import { uid } from './storage.js';
import { normalize } from './voice.js';

/** Una pausa se enseña a partir de estos segundos, y al quitarla se deja un respiro a cada lado. */
const PAUSE = 0.55;
const BREATH = 0.12;

/**
 * Todo lo que se oye en la pista principal, en orden. Los tiempos `a` y `b` son del archivo original.
 * @returns {{kind:'word'|'pause', text:string, a:number, b:number, src:object, item:object, out:number}[]}
 */
export function spokenTokens(timeline) {
  const out = [];
  for (const p of timeline.pieces) {
    if (p.item.kind === 'image' || !p.src.said) continue;
    const at = (s) => p.outStart + (Math.max(p.srcStart, s) - p.srcStart) / p.speed;
    const list = [];
    for (const w of p.src.said) {
      const mid = (w.start + w.end) / 2;
      if (mid >= p.srcStart && mid < p.srcEnd) list.push({ kind: 'word', text: w.text, a: w.start, b: w.end });
    }
    // Las pausas salen del sonido, no de la transcripción: la IA suele alargar las palabras hasta la siguiente.
    let prev = p.srcStart;
    for (const [s, e] of [...p.src.analysis.speech, [p.srcEnd, p.srcEnd]]) {
      const x = Math.max(prev, p.srcStart);
      const y = Math.min(s, p.srcEnd);
      if (y - x >= PAUSE) {
        const a = x <= p.srcStart ? x : x + BREATH;
        const b = y >= p.srcEnd ? y : y - BREATH;
        list.push({ kind: 'pause', text: '', a, b });
      }
      prev = Math.max(prev, e);
    }
    // Una palabra que se estira sobre la pausa se queda antes de ella.
    list.sort((x, y) => (x.kind === y.kind ? x.a - y.a : x.kind === 'word' ? (x.a < (y.a + y.b) / 2 ? -1 : 1) : y.a < (x.a + x.b) / 2 ? 1 : -1));
    for (const t of list) out.push({ ...t, src: p.src, item: p.item, out: at(t.a) });
  }
  return out;
}

const FILLERS = new Set(['eh', 'ehh', 'ehm', 'em', 'emm', 'mm', 'mmm', 'hm', 'hmm', 'ah', 'um', 'uh', 'uhm']);
/** Palabras que se repiten a propósito: «muy muy bueno», «no, no». */
const ON_PURPOSE = new Set(['muy', 'no', 'si', 'ya', 'bla', 'ja', 'je', 'mucho', 'mucha', 'casi', 'poco', 'vamos', 'venga', 'hola', 'adios']);

export const findPauses = (tokens) => tokens.flatMap((t, i) => (t.kind === 'pause' ? [i] : []));
export const findFillers = (tokens) => tokens.flatMap((t, i) => (t.kind === 'word' && FILLERS.has(normalize(t.text)) ? [i] : []));

/**
 * Frases empezadas dos veces («hoy os voy a… hoy os voy a enseñar»): se proponen para borrar los primeros intentos.
 * @returns {number[]} posiciones en `tokens`
 */
export function findRepeats(tokens) {
  const words = tokens.flatMap((t, i) => (t.kind === 'word' ? [{ i, n: normalize(t.text) }] : [])).filter((w) => w.n);
  const out = new Set();
  for (let i = 0; i < words.length; i++) {
    for (let j = Math.min(words.length - 1, i + 25); j > i; j--) {
      let n = 0;
      while (i + n < j && j + n < words.length && words[i + n].n === words[j + n].n) n++;
      const left = j - i - n; // palabras sueltas entre los dos intentos
      const stutter = n === 1 && left === 0 && !ON_PURPOSE.has(words[i].n) && !/^\d+$/.test(words[i].n);
      const phrase = (n >= 2 && left === 0) || (n >= 3 && left <= 4);
      if (!stutter && !phrase) continue;
      if (n === 2 && words[i].n === words[i + 1].n && ON_PURPOSE.has(words[i].n)) continue;
      for (let k = words[i].i; k < words[j].i; k++) out.add(k);
      i = j - 1;
      break;
    }
  }
  return [...out].sort((a, b) => a - b);
}

/** El punto más silencioso entre `from` y `to` (segundos del archivo): ahí el corte no se nota. */
function quietest(src, from, to) {
  const p = src.analysis.peaks;
  if (!p?.length || to <= from) return (from + to) / 2;
  const RATE = 25;
  let best = (from + to) / 2;
  let low = Infinity;
  for (let i = Math.max(0, Math.floor(from * RATE)); i <= Math.min(p.length - 1, Math.floor(to * RATE)); i++) {
    const t = Math.min(to, Math.max(from, (i + 0.5) / RATE));
    if (p[i] < low) {
      low = p[i];
      best = t;
    }
  }
  return best;
}

/**
 * Quita del vídeo los elementos elegidos.
 * @param {Set<number>} picked posiciones en `tokens`
 * @returns {boolean} false si no quedaría nada de vídeo (y entonces no toca nada)
 */
export function cutTokens(edit, tokens, picked) {
  const byItem = new Map();
  tokens.forEach((t, i) => {
    if (!byItem.has(t.item.id)) byItem.set(t.item.id, []);
    byItem.get(t.item.id).push({ ...t, on: picked.has(i) });
  });
  const main = edit.main.flatMap((c) => {
    const list = byItem.get(c.id);
    if (!list?.some((t) => t.on)) return [c];
    const keep = [];
    let from = c.in;
    for (let i = 0; i < list.length; i++) {
      if (!list[i].on) continue;
      let j = i;
      while (list[j + 1]?.on) j++;
      const first = list[i];
      const last = list[j];
      const prev = list[i - 1];
      const next = list[j + 1];
      const a = !prev ? c.in : first.kind === 'pause' ? first.a : prev.kind === 'pause' ? prev.b
        : quietest(first.src, prev.b - 0.08, Math.max(prev.b, Math.min(first.a + 0.06, prev.b + 0.25)));
      const b = !next ? c.out : last.kind === 'pause' ? last.b : next.kind === 'pause' ? next.a
        : quietest(first.src, Math.min(next.a, Math.max(last.b - 0.06, next.a - 0.25)), next.a + 0.04);
      if (a > from) keep.push([from, a]);
      from = Math.max(from, b);
      i = j;
    }
    if (c.out > from) keep.push([from, c.out]);
    const ok = keep.filter(([a, b]) => b - a >= MIN_DUR * (c.speed || 1));
    return ok.map(([a, b], k) => ({
      ...structuredClone(c), in: a, out: b,
      ...(k ? { id: uid(), tr: null } : {}),
      anim: { ...c.anim, ...(k ? { in: 'none' } : {}), ...(k < ok.length - 1 ? { out: 'none' } : {}) },
    }));
  });
  if (!main.length) return false;
  edit.main = main;
  return true;
}
