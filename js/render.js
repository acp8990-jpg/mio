// Dibuja un fotograma del vídeo final: clip con su encuadre, filtro y animación, transiciones, capas por
// encima, barra de progreso y subtítulos. Lo usan igual la vista previa y la exportación, así que lo que
// ves es lo que sale.

import { drawCaptions as drawAnimated, drawWatermark, STYLES } from '../subti/js/captions.js';
import { Grader, ADJUST_DEFAULTS, PRESETS } from './grade.js';
import { poseAt, srcTime } from './model.js';

export const FORMATS = {
  '9:16': 9 / 16,
  '16:9': 16 / 9,
  '1:1': 1,
  '4:5': 4 / 5,
};

const even = (n) => Math.max(2, Math.round(n / 2) * 2);

/** Tamaño de salida a partir del primer clip, el formato y la resolución (lado corto). */
export function outputDims(srcW, srcH, format, resolution) {
  const aspect = FORMATS[format] ?? srcW / srcH;
  const short = resolution === 'original' || !resolution ? Math.min(srcW, srcH) : resolution;
  return aspect >= 1
    ? { width: even(short * aspect), height: even(short) }
    : { width: even(short), height: even(short / aspect) };
}

const web = (family, weight) => (px) => `${weight} ${px}px "${family}", system-ui, sans-serif`;
const FONTS = {
  sans: (px) => `800 ${px}px system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`,
  redondeada: (px) => `800 ${px}px "Arial Rounded MT Bold", "Nunito", "Varela Round", system-ui, sans-serif`,
  condensada: (px) => `700 ${px}px "Arial Narrow", "Roboto Condensed", "Oswald", Impact, sans-serif`,
  serif: (px) => `700 ${px}px Georgia, "Times New Roman", serif`,
  impacto: web('Anton', 400),
  bloque: web('Archivo Black', 400),
  titular: web('Bricolage Grotesque', 800),
  limpia: web('DM Sans', 800),
  mano: web('Caveat', 700),
  tecno: web('Space Grotesk', 700),
  maquina: web('JetBrains Mono', 700),
};
export const FONT_LABELS = {
  sans: 'Moderna', impacto: 'Impacto', bloque: 'Bloque', titular: 'Titular', limpia: 'Limpia', tecno: 'Tecno',
  mano: 'A mano', maquina: 'Máquina', redondeada: 'Redonda', condensada: 'Estrecha', serif: 'Clásica',
};
/** Los estilos animados (los de Subti) se guardan con el prefijo «a-». */
export const isAnimated = (style) => style.startsWith('a-') && style.slice(2) in STYLES;

export const fontFor = (name, px) => (FONTS[name] || FONTS.sans)(px);

const FONT_FILES = [
  ['Anton', 400, 'anton-latin-400'], ['Archivo Black', 400, 'archivo-black-latin-400'],
  ['Bricolage Grotesque', 800, 'bricolage-grotesque-latin-800'], ['DM Sans', 800, 'dm-sans-latin-800'], ['DM Sans', 600, 'dm-sans-latin-600'], ['Manrope', 800, 'manrope-latin-800'],
  ['Caveat', 700, 'caveat-latin-700'], ['Space Grotesk', 700, 'space-grotesk-latin-700'], ['JetBrains Mono', 700, 'jetbrains-mono-latin-700'],
];
let fontsReady = null;
/** Carga las tipografías de los textos (una vez). */
export function loadFonts() {
  fontsReady ??= Promise.all(FONT_FILES.map(async ([family, weight, file]) => {
    try {
      const f = new FontFace(family, `url(${new URL(`../subti/fonts/${file}-normal.woff2`, import.meta.url)})`, { weight: String(weight) });
      document.fonts.add(await f.load());
    } catch (err) {
      console.warn('Tipografía no disponible', family, err);
    }
  }));
  return fontsReady;
}

// ---------------------------------------------------------------- filtros

export const LOOKS = {
  ...PRESETS,
  verano: { label: 'Verano', values: { exposure: 0.15, temperature: 0.45, vibrance: 0.35, shadows: 0.15 } },
  retro: { label: 'Retro', values: { temperature: 0.3, tint: 0.12, saturation: -0.25, contrast: -0.1, shadows: 0.25, vignette: 0.35 } },
  urbano: { label: 'Urbano', values: { temperature: -0.2, saturation: -0.3, contrast: 0.25, sharpness: 0.4 } },
  pastel: { label: 'Pastel', values: { exposure: 0.2, contrast: -0.2, saturation: -0.1, shadows: 0.3, tint: 0.08 } },
  noche: { label: 'Noche', values: { exposure: -0.3, temperature: -0.4, contrast: 0.15, vignette: 0.45 } },
  mate: { label: 'Mate', values: { contrast: -0.15, shadows: 0.35, highlights: -0.25, saturation: -0.15 } },
};

/** Valores de imagen de un clip: filtro (con su intensidad) + ajustes finos. */
export function gradeOf(item) {
  const base = LOOKS[item.look]?.values || {};
  const k = item.lookK ?? 1;
  const out = {};
  for (const n of Object.keys(ADJUST_DEFAULTS)) {
    const v = (base[n] || 0) * k + (item.adj?.[n] || 0);
    if (Math.abs(v) > 0.001) out[n] = v;
  }
  return Object.keys(out).length ? out : null;
}

/** Aplica filtro y ajustes en la GPU a un fotograma. */
export class Fx {
  constructor(maxSide = 1920) {
    this.max = maxSide;
    this.grader = null;
  }

  apply(img, w, h, item) {
    const g = item && gradeOf(item);
    if (!g || !w || !h) return img;
    this.grader ??= new Grader(document.createElement('canvas'));
    const k = Math.min(1, this.max / Math.max(w, h));
    const cv = this.grader.canvas;
    const W = Math.max(2, Math.round(w * k));
    const H = Math.max(2, Math.round(h * k));
    if (cv.width !== W || cv.height !== H) {
      cv.width = W;
      cv.height = H;
    }
    this.grader.set(g);
    this.grader.draw(img, w, h);
    return cv;
  }
}

// ---------------------------------------------------------------- animaciones

export const ANIMS_IN = { none: 'Ninguna', fundido: 'Fundido', pop: 'Pop', zoom: 'Zoom', subir: 'Subir', bajar: 'Bajar', izquierda: 'Desde la izq.', derecha: 'Desde la der.', giro: 'Giro' };
export const ANIMS_LOOP = { none: 'Ninguna', latido: 'Latido', flotar: 'Flotar', temblor: 'Temblor', balanceo: 'Balanceo' };
export const TRANSITIONS = { none: 'Ninguna', disolver: 'Disolver', negro: 'Negro', flash: 'Destello', zoom: 'Zoom', izquierda: 'Deslizar', arriba: 'Subir', barrido: 'Barrido', circulo: 'Círculo' };

const easeOut = (k) => 1 - (1 - k) ** 3;
const ANIM_DUR = 0.4;

/** Desplazamiento (en fracción de pantalla), escala, giro y opacidad de una animación de entrada en k (0..1). */
function animPose(type, k) {
  const e = easeOut(k);
  switch (type) {
    case 'fundido': return { o: k };
    case 'pop': {
      const c = 1.9;
      return { o: Math.min(1, k * 2.5), s: Math.max(0.01, 1 + (c + 1) * (k - 1) ** 3 + c * (k - 1) ** 2) };
    }
    case 'zoom': return { o: Math.min(1, k * 2), s: 1.6 - 0.6 * e };
    case 'subir': return { o: Math.min(1, k * 2), dy: (1 - e) * 0.25 };
    case 'bajar': return { o: Math.min(1, k * 2), dy: -(1 - e) * 0.25 };
    case 'izquierda': return { dx: -(1 - e) * 1.05 };
    case 'derecha': return { dx: (1 - e) * 1.05 };
    case 'giro': return { o: Math.min(1, k * 2), r: (1 - e) * -120, s: 0.4 + 0.6 * e };
    default: return {};
  }
}

function animState(anim, age, left, total) {
  const out = { o: 1, s: 1, r: 0, dx: 0, dy: 0 };
  if (!anim) return out;
  const d = Math.min(ANIM_DUR, total / 2);
  const add = (p) => {
    out.o *= p.o ?? 1;
    out.s *= p.s ?? 1;
    out.r += p.r ?? 0;
    out.dx += p.dx ?? 0;
    out.dy += p.dy ?? 0;
  };
  if (anim.in && anim.in !== 'none' && age < d) add(animPose(anim.in, Math.max(0, age / d)));
  if (anim.out && anim.out !== 'none' && left < d) add(animPose(anim.out, Math.max(0, left / d)));
  switch (anim.loop) {
    case 'latido': out.s *= 1 + 0.06 * Math.max(0, Math.sin(age * 6.6)); break;
    case 'flotar': out.dy += 0.012 * Math.sin(age * 2.6); break;
    case 'temblor':
      out.dx += 0.006 * Math.sin(age * 47);
      out.dy += 0.006 * Math.cos(age * 39);
      break;
    case 'balanceo': out.r += 6 * Math.sin(age * 3.4); break;
  }
  return out;
}

// ---------------------------------------------------------------- pista principal

/** Zoom automático de todo el vídeo (1 = sin zoom). */
function autoZoom(edit, piece, t) {
  if (edit.zoom === 'alterno') return piece.index % 2 ? 1.14 : 1;
  if (edit.zoom === 'acercar') return 1 + 0.08 * Math.min(1, Math.max(0, (t - piece.outStart) / Math.max(0.1, piece.outEnd - piece.outStart)));
  return 1;
}

let tiny = null;
/** Fondo detrás de un clip que no llena la pantalla. */
function drawBackdrop(ctx, W, H, edit, img, w, h) {
  const bg = edit.bg || {};
  if (bg.mode === 'color') {
    ctx.fillStyle = bg.color;
    ctx.fillRect(0, 0, W, H);
  } else if (bg.mode === 'blur' && img) {
    // Reducir a unas decenas de píxeles y ampliar equivale a un desenfoque fuerte, y casi no cuesta.
    tiny ??= document.createElement('canvas');
    const tw = 40;
    const th = Math.max(8, Math.round((tw * H) / W));
    if (tiny.width !== tw || tiny.height !== th) {
      tiny.width = tw;
      tiny.height = th;
    }
    const k = Math.max(tw / w, th / h) * 1.15;
    const c = tiny.getContext('2d');
    c.imageSmoothingQuality = 'high';
    c.drawImage(img, (tw - w * k) / 2, (th - h * k) / 2, w * k, h * k);
    ctx.drawImage(tiny, 0, 0, W, H);
    ctx.fillStyle = 'rgba(0,0,0,.25)';
    ctx.fillRect(0, 0, W, H);
  }
}

/** Escala con la que un clip llena (o cabe en) la pantalla. */
export const baseScale = (item, w, h, W, H) => (item.fit === 'contain' ? Math.min(W / w, H / h) : Math.max(W / w, H / h));

function drawClip(ctx, W, H, frame, piece, t, edit, fx, solid) {
  const { w, h } = frame;
  const item = piece.item;
  const img = fx ? fx.apply(frame.img, w, h, item) : frame.img;
  const pose = poseAt(item, srcTime(piece, t));
  const an = animState(solid === item.id ? null : item.anim, t - piece.outStart, piece.outEnd - t, piece.outEnd - piece.outStart);
  drawBackdrop(ctx, W, H, edit, img, w, h);
  const k = baseScale(item, w, h, W, H) * pose.s * an.s * autoZoom(edit, piece, t);
  const dw = w * k;
  const dh = h * k;
  // Con formato distinto al grabado se puede elegir qué parte se ve (reencuadre vertical global).
  const slack = item.fit === 'cover' && pose.s === 1 && !item.kf.length ? Math.max(0, h * baseScale(item, w, h, W, H) - H) : 0;
  ctx.save();
  ctx.globalAlpha *= Math.max(0, pose.o * an.o);
  ctx.translate(W / 2 + (pose.x + an.dx) * W, H / 2 + (pose.y + an.dy) * H + slack * (0.5 - (edit.reframe ?? 0.5)));
  if (pose.r + an.r) ctx.rotate(((pose.r + an.r) * Math.PI) / 180);
  if (item.flip) ctx.scale(-1, 1);
  ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
  ctx.restore();
}

/** Transición de entrada de un clip en el instante t: { type, k } o null. */
export function transitionAt(piece, t) {
  const tr = piece?.item.tr;
  if (!tr || !piece.index || tr.type === 'none') return null;
  const dur = Math.min(tr.dur || 0.5, (piece.outEnd - piece.outStart) * 0.9);
  const k = (t - piece.outStart) / dur;
  return k >= 0 && k < 1 ? { type: tr.type, k } : null;
}

function drawMain(ctx, W, H, o) {
  const { frame, piece, t, edit, fx } = o;
  if (!piece || !frame?.img || !frame.w) return;
  const tr = transitionAt(piece, t);
  const cur = () => drawClip(ctx, W, H, frame, piece, t, edit, fx, o.solid);
  if (!tr) return cur();
  const fz = o.frozen;
  const prev = () => {
    if (fz?.img && fz.w) drawClip(ctx, W, H, fz, fz.piece, fz.piece.outEnd - 0.001, edit, fx);
    else {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, W, H);
    }
  };
  const e = easeOut(tr.k);
  const at = (dx, dy, fn, scale = 1) => {
    ctx.save();
    ctx.translate(W / 2 + dx * W, H / 2 + dy * H);
    ctx.scale(scale, scale);
    ctx.translate(-W / 2, -H / 2);
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.clip();
    fn();
    ctx.restore();
  };
  const veil = (rgb, a) => {
    ctx.fillStyle = `rgba(${rgb},${a})`;
    ctx.fillRect(0, 0, W, H);
  };
  switch (tr.type) {
    case 'negro':
    case 'flash':
      if (tr.k < 0.5) prev();
      else cur();
      veil(tr.type === 'flash' ? '255,255,255' : '0,0,0', 1 - Math.abs(tr.k - 0.5) * 2);
      break;
    case 'zoom':
      if (tr.k < 0.4) at(0, 0, prev, 1 + (tr.k / 0.4) ** 2 * 0.8);
      else at(0, 0, cur, 1 + 0.5 * (1 - easeOut((tr.k - 0.4) / 0.6)));
      break;
    case 'izquierda':
      at(-e, 0, prev);
      at(1 - e, 0, cur);
      break;
    case 'arriba':
      at(0, -e, prev);
      at(0, 1 - e, cur);
      break;
    case 'barrido':
    case 'circulo':
      prev();
      ctx.save();
      ctx.beginPath();
      if (tr.type === 'barrido') ctx.rect(0, 0, W * e, H);
      else ctx.arc(W / 2, H / 2, Math.hypot(W, H) * 0.5 * e, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, W, H);
      cur();
      ctx.restore();
      break;
    default: // disolver
      prev();
      ctx.save();
      ctx.globalAlpha = tr.k;
      cur();
      ctx.restore();
  }
}

// ---------------------------------------------------------------- fotograma completo

/**
 * @param {CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D} ctx
 * @param {object} o { t, piece, frame: {img,w,h}|null, frozen: {img,w,h,piece}|null (último fotograma del clip
 *   anterior), pip: Map<layerId,{img,w,h}>, timeline, edit, images: Map<assetId, ImageBitmap>, fx: Fx,
 *   solid?: id del elemento que se dibuja sin su animación }
 */
export function drawFrame(ctx, W, H, o) {
  const { t, timeline, edit } = o;
  ctx.save();
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  drawMain(ctx, W, H, o);
  for (const l of layersAt(edit, t)) drawLayer(ctx, W, H, l, t, o);
  drawLogo(ctx, W, H, edit, o.images);
  if (edit.progress.on && timeline.duration > 0) drawProgress(ctx, W, H, t / timeline.duration, edit.progress);
  if (edit.captions.on) drawCaptions(ctx, W, H, timeline, t, edit.captions);
  if (o.watermark) drawWatermark(ctx, W, H);
  ctx.restore();
}

export const isVisual = (l) => l.type === 'image' || l.type === 'video';

/** Capas visibles en `t`, de atrás adelante: primero imágenes y vídeos, encima textos y stickers. */
export function layersAt(edit, t) {
  return edit.layers
    .filter((l) => t >= l.start && t < l.end)
    .sort((a, b) => isVisual(b) - isVisual(a) || a.lane - b.lane);
}

let measure = null;
function textLayout(l, W, H) {
  measure ??= document.createElement('canvas').getContext('2d');
  const unit = Math.min(W, H);
  const px = unit * (l.type === 'emoji' ? 0.16 : 0.07);
  measure.font = l.type === 'emoji' ? `${px}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif` : fontFor(l.font, px);
  const lines = [];
  for (const raw of String(l.text || ' ').split('\n')) {
    let line = '';
    for (const w of raw.split(' ')) {
      const test = line ? `${line} ${w}` : w;
      if (line && measure.measureText(test).width > W * 0.88) {
        lines.push(line);
        line = w;
      } else line = test;
    }
    lines.push(line);
  }
  const widths = lines.map((x) => measure.measureText(x).width);
  const lh = px * 1.2;
  return { px, font: measure.font, lines, widths, lh, w: Math.max(...widths) + px * 0.9, h: lh * lines.length + px * 0.45 };
}

/** Caja de una capa en píxeles de salida (sin su escala). */
export function layerSize(l, W, H, images, pip) {
  if (!isVisual(l)) return textLayout(l, W, H);
  const m = l.type === 'image' ? images?.get(l.assetId) : pip?.get(l.id);
  const iw = m?.width || m?.w || l.w || 16;
  const ih = m?.height || m?.h || l.h || 9;
  const w = Math.min(W, H);
  return { w, h: (w * ih) / iw };
}

function drawLayer(ctx, W, H, l, t, o) {
  const age = t - l.start;
  const pose = poseAt(l, age);
  const solid = o.solid === l.id; // en pausa, lo que se está editando se ve entero, sin su animación
  const an = animState(solid ? null : l.anim, age, l.end - t, l.end - l.start);
  const box = layerSize(l, W, H, o.images, o.pip);
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, pose.o * an.o));
  ctx.translate((pose.x + an.dx) * W, (pose.y + an.dy) * H);
  if (pose.r + an.r) ctx.rotate(((pose.r + an.r) * Math.PI) / 180);
  ctx.scale(pose.s * an.s * (l.flip ? -1 : 1), pose.s * an.s);
  if (isVisual(l)) {
    const m = l.type === 'image' ? o.images?.get(l.assetId) : o.pip?.get(l.id);
    let img = m?.img || (l.type === 'image' ? m : null);
    if (img) {
      if (o.fx) img = o.fx.apply(img, m.w || m.width, m.h || m.height, l);
      if (l.round) {
        roundRect(ctx, -box.w / 2, -box.h / 2, box.w, box.h, Math.min(box.w, box.h) * l.round);
        ctx.clip();
      }
      ctx.drawImage(img, -box.w / 2, -box.h / 2, box.w, box.h);
    }
  } else {
    const { px, lines, widths, lh, w, h } = box;
    ctx.font = box.font;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.lineJoin = 'round';
    if (l.bg) {
      ctx.fillStyle = l.bg;
      roundRect(ctx, -w / 2, -h / 2, w, h, px * 0.3);
      ctx.fill();
    }
    const inner = Math.max(...widths);
    let left = l.anim?.type && !solid ? Math.floor(age * 18) + 1 : Infinity; // máquina de escribir: letras visibles
    lines.forEach((full, i) => {
      const line = full.slice(0, Math.max(0, left));
      left -= full.length;
      const y = (i - (lines.length - 1) / 2) * lh;
      const x = l.align === 'left' ? -inner / 2 : l.align === 'right' ? inner / 2 - widths[i] : -widths[i] / 2;
      if (l.type === 'text' && l.shadow) {
        ctx.shadowColor = 'rgba(0,0,0,.6)';
        ctx.shadowBlur = px * 0.25;
        ctx.shadowOffsetY = px * 0.06;
      }
      if (l.type === 'text' && l.stroke && !l.bg) {
        ctx.lineWidth = px * 0.16;
        ctx.strokeStyle = l.stroke;
        ctx.strokeText(line, x, y);
        ctx.shadowColor = 'transparent';
      }
      ctx.fillStyle = l.color || '#fff';
      ctx.fillText(line, x, y);
    });
  }
  ctx.restore();
}

/** Logo o marca de agua en una esquina durante todo el vídeo. */
function drawLogo(ctx, W, H, edit, images) {
  const logo = edit.logo;
  const img = logo.assetId && images?.get(logo.assetId);
  if (!img) return;
  const unit = Math.min(W, H);
  const w = unit * logo.size;
  const h = (w * img.height) / img.width;
  const m = unit * 0.04;
  const x = logo.corner.includes('l') ? m : W - w - m;
  const y = logo.corner.includes('t') ? m + (edit.progress.on && edit.progress.position === 'top' ? unit * 0.02 : 0) : H - h - m;
  ctx.save();
  ctx.globalAlpha = logo.opacity;
  ctx.drawImage(img, x, y, w, h);
  ctx.restore();
}

function drawProgress(ctx, W, H, k, p) {
  const h = Math.max(4, Math.round(Math.min(W, H) * 0.012));
  const y = p.position === 'top' ? 0 : H - h;
  ctx.fillStyle = 'rgba(255,255,255,.25)';
  ctx.fillRect(0, y, W, h);
  ctx.fillStyle = p.color;
  ctx.fillRect(0, y, W * Math.min(1, Math.max(0, k)), h);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}

/** Parte una frase en líneas que quepan en `maxW`. */
function layoutLines(ctx, words, maxW, space) {
  const lines = [];
  let line = [];
  let width = 0;
  for (const w of words) {
    const ww = ctx.measureText(w.display).width;
    if (line.length && width + space + ww > maxW) {
      lines.push({ words: line, width });
      line = [];
      width = 0;
    }
    width += (line.length ? space : 0) + ww;
    line.push({ ...w, width: ww });
  }
  if (line.length) lines.push({ words: line, width });
  return lines;
}

/** Subtítulos: la frase actual con la palabra que se está diciendo destacada según el estilo. */
export function drawCaptions(ctx, W, H, timeline, t, cap) {
  const chunk = timeline.chunks.find((c) => t >= c.start && t < c.end);
  if (!chunk) return;
  if (isAnimated(cap.style)) {
    const page = { s: chunk.start, e: chunk.end, words: chunk.words.map((w, i) => ({ w: w.text, s: w.start, e: w.end, i })) };
    drawAnimated(ctx, W, H, t, [page], {
      style: cap.style.slice(2), size: cap.size, y: cap.position, upper: cap.upper, color: cap.accent,
    });
    return;
  }
  const unit = Math.min(W, H);
  const big = cap.style === 'grande';
  const px = Math.round(unit * (big ? 0.11 : 0.068) * cap.size);
  ctx.save();
  ctx.font = fontFor(cap.font, px);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.lineJoin = 'round';
  const upper = cap.upper || big;
  const words = chunk.words.map((w) => ({ ...w, display: upper ? w.text.toLocaleUpperCase('es') : w.text }));
  const space = ctx.measureText(' ').width;
  const lines = layoutLines(ctx, words, W * 0.86, space);
  const lh = px * 1.22;
  const blockH = lh * lines.length;
  const cy = Math.min(H - blockH / 2 - unit * 0.04, Math.max(blockH / 2 + unit * 0.04, H * cap.position));

  // Animación de aparición de la frase.
  const appear = Math.min(1, (t - chunk.start) / 0.12);
  const popScale = big ? 0.8 + 0.2 * appear : 0.94 + 0.06 * appear;

  lines.forEach((line, li) => {
    const y = cy + (li - (lines.length - 1) / 2) * lh;
    let x = W / 2 - line.width / 2;
    for (const w of line.words) {
      const current = t >= w.start && t < w.end;
      const spoken = t >= w.start;
      ctx.save();
      const wx = x + w.width / 2;
      ctx.translate(wx, y);
      ctx.scale(popScale, popScale);
      let fill = cap.color;
      if (cap.style === 'resaltado' && current) {
        const padX = px * 0.18;
        ctx.fillStyle = cap.accent;
        roundRect(ctx, -w.width / 2 - padX, -px * 0.62, w.width + padX * 2, px * 1.24, px * 0.22);
        ctx.fill();
        fill = contrastOn(cap.accent);
      } else if (cap.style === 'karaoke' && spoken) fill = cap.accent;
      else if (big && current) fill = cap.accent;
      if (!(cap.style === 'resaltado' && current)) {
        ctx.lineWidth = px * 0.2;
        ctx.strokeStyle = 'rgba(0,0,0,.9)';
        ctx.strokeText(w.display, -w.width / 2, 0);
      }
      ctx.fillStyle = fill;
      ctx.fillText(w.display, -w.width / 2, 0);
      ctx.restore();
      x += w.width + space;
    }
  });
  ctx.restore();
}

function contrastOn(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return '#000';
  const n = parseInt(m[1], 16);
  const l = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return l > 0.6 ? '#111' : '#fff';
}
