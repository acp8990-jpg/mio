// Modelo de edición multipista: pista principal (clips uno tras otro), capas (texto, stickers, imágenes y
// vídeos superpuestos) y pistas de audio. Todo son funciones puras sobre el objeto `edit`, que se guarda
// en el proyecto; aquí no hay interfaz.

import { withDefaults, buildTimeline as buildLegacy, wordTimings, chunkWords } from './timeline.js';
import { tokenize } from './voice.js';
import { uid } from './storage.js';

export const MODEL_VERSION = 3;
export const MIN_DUR = 0.1;
export const STILL_DUR = 3; // duración inicial de una foto

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Posición y aspecto: en los clips x/y son desplazamientos (0 = centro); en las capas, el centro (0..1). */
const POSE_CLIP = { x: 0, y: 0, s: 1, r: 0, o: 1 };
const POSE_KEYS = ['x', 'y', 's', 'r', 'o'];

export function newClip(src, patch = {}) {
  const still = src.kind === 'image';
  return {
    id: uid(), srcId: src.id, kind: still ? 'image' : 'video', seg: src.seg ?? null,
    in: 0, out: still ? STILL_DUR : src.analysis?.duration ?? src.duration ?? 1,
    speed: 1, volume: 1, look: 'natural', adj: {}, flip: false, fit: 'cover',
    ...POSE_CLIP, kf: [], anim: { in: 'none', out: 'none', loop: 'none' }, tr: null, ...patch,
  };
}

export function newLayer(type, start, end, patch = {}) {
  return {
    id: uid(), type, start, end, lane: 0, x: 0.5, y: 0.4, s: 1, r: 0, o: 1,
    kf: [], anim: { in: 'pop', out: 'none', loop: 'none' },
    ...(type === 'text' ? { text: 'Escribe aquí', font: 'sans', color: '#ffffff', bg: '', stroke: '#000000', align: 'center' } : {}),
    ...patch,
  };
}

export function newAudio(asset, start, patch = {}) {
  const dur = asset.analysis?.duration ?? asset.duration ?? 1;
  return { id: uid(), assetId: asset.id, name: asset.name || 'Audio', start, end: start + dur, in: 0, lane: 0, volume: 1, fadeIn: 0, fadeOut: 0, duck: false, loop: false, ...patch };
}

// ---------------------------------------------------------------- recorte automático y silencios

const SILENCE = { suave: { gap: 0.55, pad: 0.16 }, fuerte: { gap: 0.3, pad: 0.08 } };

/** De la primera a la última palabra, con un pequeño margen. */
export function autoRange(a) {
  if (!a?.speech?.length) return [0, a?.duration ?? 1];
  return [Math.max(0, a.speech[0][0] - 0.15), Math.min(a.duration, a.speech[a.speech.length - 1][1] + 0.3)];
}

/** Parte un clip dejando fuera sus silencios. Devuelve los clips resultantes. */
export function splitSilences(clip, src, level) {
  const cfg = SILENCE[level];
  const speech = src?.analysis?.speech;
  if (!cfg || !speech?.length || clip.kind === 'image') return [clip];
  const keep = [];
  for (const [s, e] of speech) {
    const a = Math.max(clip.in, s - cfg.pad);
    const b = Math.min(clip.out, e + cfg.pad);
    if (b - a < 0.08) continue;
    const last = keep[keep.length - 1];
    if (last && a - last[1] < cfg.gap) last[1] = Math.max(last[1], b);
    else keep.push([a, b]);
  }
  if (!keep.length) return [clip];
  return keep.map(([a, b], i) => ({
    ...structuredClone(clip), id: i ? uid() : clip.id, in: a, out: b, tr: i ? null : clip.tr,
  }));
}

// ---------------------------------------------------------------- apertura y conversión

/** ¿Es ya una edición multipista? */
export const isModern = (edit) => edit?.v === MODEL_VERSION && Array.isArray(edit.main);

/** Completa una edición guardada con lo que le falte. */
export function normalize(edit) {
  const e = withDefaults(edit);
  e.v = MODEL_VERSION;
  e.main ??= [];
  e.layers ??= [];
  e.audio ??= [];
  e.known ??= [];
  e.words ??= {};
  e.bg ??= { mode: 'black', color: '#000000' };
  e.fps ??= 30;
  e.mainMuted ??= false;
  return e;
}

/** Convierte la edición antigua (lista de clips con efectos globales) a pistas, conservando el resultado. */
export function migrate(project, segments, takesBySeg) {
  const old = withDefaults(project.edit);
  const e = normalize({ ...project.edit });
  const tl = buildLegacy(project, segments, takesBySeg, old);
  let prevClip = null;
  const type = { fundido: 'negro', flash: 'flash', zoom: 'zoom' }[old.transition];
  e.main = tl.pieces.map((p) => {
    const boundary = prevClip && prevClip !== p.clip;
    prevClip = p.clip;
    const c = newClip({ id: p.take.id, seg: p.clip.seg, analysis: p.take.analysis }, { in: p.srcStart, out: p.srcEnd });
    if (boundary && type) c.tr = { type, dur: 0.4 };
    return c;
  });
  for (const c of tl.clips) {
    const own = project.clips?.[c.seg]?.text;
    if (own != null) e.words[c.take.id] = deriveWords(own, c.take.analysis);
  }
  const lanes = [];
  e.layers = old.overlays.map((o) => {
    const start = o.start ?? 0;
    const end = Math.max(start + 0.3, o.end ?? tl.duration);
    const l = newLayer(o.type, start, end, {
      id: o.id, x: o.x, y: o.y, s: o.size, assetId: o.assetId,
      ...(o.type === 'image' ? {} : { text: o.text }), ...(o.type === 'text' ? { color: o.color, bg: o.bg || '', font: o.font || 'sans' } : {}),
    });
    l.lane = lanes.findIndex((t) => t <= start);
    if (l.lane < 0) l.lane = lanes.length;
    lanes[l.lane] = end;
    return l;
  });
  if (old.music.assetId) {
    e.audio = [{
      id: uid(), assetId: old.music.assetId, name: old.music.name || 'Música', start: 0, end: Math.max(1, tl.duration), in: 0, lane: 0,
      volume: old.music.volume, fadeIn: 0, fadeOut: 1.5, duck: old.music.duck, loop: true,
    }];
  }
  // Los trozos que siguen a otro los añade después syncTakes, en su sitio.
  e.known = [...takesBySeg.values()].flatMap((list) => {
    const rest = new Set(lastRound(list).slice(1));
    return list.filter((t) => !rest.has(t));
  }).map((t) => t.id);
  e.overlays = [];
  e.music = { assetId: null, name: '', volume: 0.25, duck: true };
  e.transition = 'corte';
  return e;
}

/** La última toma de un fragmento: el primer trozo y los que se grabaron a continuación (`cont`). */
export function lastRound(list = []) {
  let i = list.length - 1;
  while (i > 0 && list[i].cont) i--;
  return list.slice(Math.max(0, i));
}

/**
 * Pone en la pista principal las tomas nuevas (y quita las borradas). Una toma repetida de un fragmento
 * sustituye a la que había; una de un fragmento nuevo entra en el orden del guion.
 * @returns {boolean} si algo cambió
 */
export function syncTakes(edit, takesBySeg) {
  const all = [...takesBySeg.values()].flat();
  const byId = new Map(all.map((t) => [t.id, t]));
  let changed = false;
  const before = edit.main.length;
  edit.main = edit.main.filter((c) => c.asset || byId.has(c.srcId));
  if (edit.main.length !== before) changed = true;
  // De cada fragmento solo cuenta la última toma, que puede estar hecha de varios trozos seguidos.
  const segs = [...takesBySeg.keys()].sort((a, b) => a - b);
  for (const seg of segs) {
    const round = lastRound(takesBySeg.get(seg)).filter((t) => t.analysis);
    const fresh = round.filter((t) => !edit.known.includes(t.id));
    if (!fresh.length) continue;
    const clipOf = (t) => {
      const [a, b] = edit.autoTrim ? autoRange(t.analysis) : [0, t.analysis.duration];
      return newClip(t, { in: a, out: b });
    };
    const mine = edit.main.filter((c) => !c.asset && c.seg === seg);
    const ids = new Set(round.map((t) => t.id));
    const going = mine.some((c) => ids.has(c.srcId)); // ya hay trozos de esta misma toma: se añade detrás
    const clips = fresh.map(clipOf);
    if (mine.length) {
      const o = mine[0];
      clips.forEach((c, i) => Object.assign(c, { look: o.look, lookK: o.lookK, adj: { ...o.adj }, volume: o.volume, flip: o.flip, fit: o.fit, x: o.x, y: o.y, s: o.s, r: o.r, tr: going || i ? null : o.tr }));
      const at = going ? edit.main.indexOf(mine[mine.length - 1]) + 1 : edit.main.indexOf(o);
      edit.main.splice(at, 0, ...clips);
      if (!going) edit.main = edit.main.filter((c) => !mine.includes(c));
    } else {
      let at = edit.main.length;
      for (let i = 0; i < edit.main.length; i++) if (!edit.main[i].asset && edit.main[i].seg > seg) { at = i; break; }
      edit.main.splice(at, 0, ...clips);
    }
    changed = true;
  }
  const known = all.filter((t) => t.analysis).map((t) => t.id);
  if (known.some((id) => !edit.known.includes(id))) {
    edit.known = [...new Set([...edit.known, ...known])];
    changed = true;
  }
  return changed;
}

// ---------------------------------------------------------------- palabras y frases (subtítulos)

/** Palabras de un texto repartidas sobre la voz de una toma (segundos de la toma). */
export function deriveWords(text, analysis) {
  if (!text?.trim() || !analysis) return [];
  const [a, b] = autoRange(analysis);
  return wordTimings(text, analysis.speech, a, b);
}

export function wordsOf(edit, src) {
  if (edit.words[src.id]) return edit.words[src.id];
  if (!src.text) return [];
  if (src._wordsFor !== src.text) {
    src._wordsFor = src.text;
    src._words = deriveWords(src.text, src.analysis);
  }
  return src._words;
}

/** Cambia el texto de una frase: las palabras nuevas se reparten en el mismo hueco de tiempo. */
export function editPhrase(edit, src, first, last, text) {
  const words = structuredClone(wordsOf(edit, src));
  const s = words[first].start;
  const e = words[last].end;
  const toks = text.trim() ? tokenize(text).map((t) => t.text) : [];
  const weight = toks.map((t) => t.length + 1.5);
  const sum = weight.reduce((a, b) => a + b, 0) || 1;
  let acc = 0;
  const fresh = toks.length === last - first + 1
    ? toks.map((t, i) => ({ ...words[first + i], text: t }))
    : toks.map((t, i) => {
        const a = s + ((e - s) * acc) / sum;
        acc += weight[i];
        return { text: t, start: a, end: s + ((e - s) * acc) / sum };
      });
  words.splice(first, last - first + 1, ...fresh);
  edit.words[src.id] = words;
}

// ---------------------------------------------------------------- línea de tiempo

export const clipDur = (c) => Math.max(MIN_DUR / 2, (c.out - c.in) / (c.speed || 1));

/**
 * Coloca los clips en el tiempo de salida.
 * @param {object} edit
 * @param {Map<string, {id,kind,blob,analysis,text}>} sources tomas y archivos por id
 * @returns {{pieces: object[], chunks: object[], duration: number}}
 */
export function buildTimeline(edit, sources) {
  const pieces = [];
  let t = 0;
  for (const item of edit.main) {
    const src = sources.get(item.srcId);
    if (!src?.analysis) continue;
    const dur = clipDur(item);
    pieces.push({ item, src, srcStart: item.in, srcEnd: item.out, speed: item.speed || 1, outStart: t, outEnd: t + dur, index: pieces.length });
    t += dur;
  }
  const chunks = [];
  // Las frases pueden cruzar cortes de una misma toma (silencios quitados), pero no cambiar de toma.
  let run = [];
  const flush = () => {
    if (run.length) {
      const max = edit.captions.style === 'grande' ? Math.min(2, edit.captions.maxWords) : edit.captions.maxWords;
      chunks.push(...chunkWords(run, max));
    }
    run = [];
  };
  let prev = null;
  for (const p of pieces) {
    if (prev && (prev.src !== p.src || p.srcStart < prev.srcEnd - 0.01)) flush();
    prev = p;
    if (p.item.kind === 'image' || p.item.noCaptions) continue;
    const words = wordsOf(edit, p.src);
    words.forEach((w, i) => {
      const mid = (w.start + w.end) / 2;
      if (mid < p.srcStart || mid >= p.srcEnd) return;
      const out = (s) => clamp(p.outStart + (s - p.srcStart) / p.speed, p.outStart, p.outEnd);
      const start = out(w.start);
      run.push({ text: w.text, start, end: Math.max(start + 0.03, out(w.end)), src: p.src, i });
    });
  }
  flush();
  for (const c of chunks) c.end = Math.min(c.end, t);
  return { pieces, chunks, duration: t };
}

export function pieceAt(timeline, t) {
  const ps = timeline.pieces;
  let lo = 0;
  let hi = ps.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (t < ps[mid].outStart) hi = mid - 1;
    else if (t >= ps[mid].outEnd) lo = mid + 1;
    else return ps[mid];
  }
  return ps[clamp(lo, 0, ps.length - 1)] || null;
}

export const srcTime = (p, t) => p.srcStart + clamp(t - p.outStart, 0, p.outEnd - p.outStart) * p.speed;

/** Tramos con voz en tiempo de salida (para bajar la música y limpiar el ruido entre frases). */
export function speechOut(timeline) {
  const out = [];
  for (const p of timeline.pieces) {
    if (!p.item.volume) continue;
    for (const [s, e] of p.src.analysis.speech) {
      const a = Math.max(s, p.srcStart);
      const b = Math.min(e, p.srcEnd);
      if (b > a) out.push([p.outStart + (a - p.srcStart) / p.speed, p.outStart + (b - p.srcStart) / p.speed]);
    }
  }
  return out;
}

/**
 * Las capas van pegadas al clip sobre el que empiezan: si la pista principal cambia, se mueven con él.
 */
export function relinkLayers(edit, before, after) {
  if (!before.pieces.length || !after.pieces.length) return;
  for (const l of edit.layers) {
    if (l.start >= before.duration) continue;
    const p = pieceAt(before, l.start);
    const s = srcTime(p, l.start);
    const fits = (q) => q.src === p.src && s >= q.srcStart - 0.001 && s <= q.srcEnd + 0.001;
    const q = after.pieces.find((x) => x.item.id === p.item.id && fits(x))
      || after.pieces.find((x) => fits(x) && !before.pieces.some((y) => y.item.id === x.item.id))
      || after.pieces.find((x) => x.item.id === p.item.id);
    if (!q) continue;
    const start = clamp(q.outStart + (s - q.srcStart) / q.speed, q.outStart, q.outEnd);
    const d = start - l.start;
    if (Math.abs(d) > 0.0005) {
      l.start += d;
      l.end += d;
    }
  }
}

// ---------------------------------------------------------------- operaciones

export function splitClip(edit, id, srcT) {
  const i = edit.main.findIndex((c) => c.id === id);
  const c = edit.main[i];
  if (!c || srcT - c.in < MIN_DUR * c.speed || c.out - srcT < MIN_DUR * c.speed) return null;
  const right = { ...structuredClone(c), id: uid(), in: srcT, tr: null };
  right.anim = { ...c.anim, in: 'none' };
  c.anim = { ...c.anim, out: 'none' };
  c.out = srcT;
  edit.main.splice(i + 1, 0, right);
  return right;
}

export function splitLayer(edit, id, t) {
  const l = edit.layers.find((x) => x.id === id);
  if (!l || t - l.start < MIN_DUR || l.end - t < MIN_DUR) return null;
  const right = { ...structuredClone(l), id: uid(), start: t };
  const cut = t - l.start;
  if (l.kf.length) {
    const mid = { t: cut, ...poseAt(l, cut) };
    right.kf = [{ ...mid, t: 0 }, ...l.kf.filter((k) => k.t > cut).map((k) => ({ ...k, t: k.t - cut }))];
    l.kf = [...l.kf.filter((k) => k.t < cut), mid];
  }
  if (l.type === 'video') right.in = l.in + cut;
  right.anim = { ...l.anim, in: 'none' };
  l.anim = { ...l.anim, out: 'none' };
  l.end = t;
  edit.layers.push(right);
  return right;
}

export function splitAudio(edit, id, t, srcDur) {
  const a = edit.audio.find((x) => x.id === id);
  if (!a || t - a.start < MIN_DUR || a.end - t < MIN_DUR) return null;
  const right = { ...structuredClone(a), id: uid(), start: t, in: a.in + (t - a.start), fadeIn: 0 };
  if (a.loop && srcDur) right.in %= srcDur;
  a.end = t;
  a.fadeOut = 0;
  edit.audio.push(right);
  return right;
}

/** Primera fila libre para un tramo (sin pisar a otros elementos de la misma pista). */
export function freeLane(list, start, end, selfId, prefer = 0) {
  const busy = (lane) => list.some((x) => x.id !== selfId && x.lane === lane && x.start < end - 0.001 && x.end > start + 0.001);
  if (!busy(prefer)) return prefer;
  let lane = 0;
  while (busy(lane)) lane++;
  return lane;
}

/** Quita filas vacías intermedias. */
export function packLanes(list) {
  const used = [...new Set(list.map((x) => x.lane))].sort((a, b) => a - b);
  for (const x of list) x.lane = used.indexOf(x.lane);
}

// ---------------------------------------------------------------- fotogramas clave

/** Aspecto de un clip o capa en `t` (segundos de la toma en los clips; desde su inicio en las capas). */
export function poseAt(obj, t) {
  const kf = obj.kf;
  if (!kf?.length) return { x: obj.x, y: obj.y, s: obj.s, r: obj.r, o: obj.o };
  if (t <= kf[0].t) return pick(kf[0]);
  const last = kf[kf.length - 1];
  if (t >= last.t) return pick(last);
  let i = 1;
  while (kf[i].t < t) i++;
  const a = kf[i - 1];
  const b = kf[i];
  let k = (t - a.t) / Math.max(1e-6, b.t - a.t);
  k = k * k * (3 - 2 * k);
  const out = {};
  for (const n of POSE_KEYS) out[n] = a[n] + (b[n] - a[n]) * k;
  return out;
}
const pick = (o) => ({ x: o.x, y: o.y, s: o.s, r: o.r, o: o.o });

export const KF_EPS = 0.05;
export const kfNear = (obj, t) => obj.kf.findIndex((k) => Math.abs(k.t - t) <= KF_EPS);

export function toggleKf(obj, t) {
  const i = kfNear(obj, t);
  if (i >= 0) {
    const [k] = obj.kf.splice(i, 1);
    if (!obj.kf.length) Object.assign(obj, pick(k));
    return false;
  }
  obj.kf.push({ t, ...poseAt(obj, t) });
  obj.kf.sort((a, b) => a.t - b.t);
  return true;
}

/** Cambia el aspecto en `t`: si hay fotogramas clave, crea o actualiza el de ese momento. */
export function setPose(obj, t, patch) {
  if (!obj.kf.length) {
    Object.assign(obj, patch);
    return;
  }
  let i = kfNear(obj, t);
  if (i < 0) {
    const k = { t, ...poseAt(obj, t) };
    obj.kf.push(k);
    obj.kf.sort((a, b) => a.t - b.t);
    i = obj.kf.indexOf(k);
  }
  Object.assign(obj.kf[i], patch);
}

// ---------------------------------------------------------------- deshacer

export class History {
  constructor(limit = 80) {
    this.limit = limit;
    this.reset(null);
  }

  reset(edit) {
    this.snap = edit ? JSON.stringify(edit) : null;
    this.past = [];
    this.future = [];
  }

  /** Guarda un paso si algo cambió. */
  commit(edit) {
    const s = JSON.stringify(edit);
    if (s === this.snap) return false;
    this.past.push(this.snap);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
    this.snap = s;
    return true;
  }

  undo() {
    if (!this.past.length) return null;
    this.future.push(this.snap);
    this.snap = this.past.pop();
    return JSON.parse(this.snap);
  }

  redo() {
    if (!this.future.length) return null;
    this.past.push(this.snap);
    this.snap = this.future.pop();
    return JSON.parse(this.snap);
  }
}
