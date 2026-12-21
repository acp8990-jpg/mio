// Línea de tiempo multipista: se dibuja en un canvas (solo lo visible, así un vídeo de una hora va igual de
// fluido) y se maneja con el dedo o el ratón. El cabezal está fijo en el centro y las pistas se deslizan.
//
//   deslizar        mover el cabezal            tocar un elemento      seleccionarlo
//   pellizcar       ampliar o reducir           tiradores              recortar
//   mantener y arrastrar   mover de sitio, de fila o reordenar los clips
//
// No modifica la edición: avisa al editor con `cb` y este cambia el modelo y vuelve a llamar a set().

import { thumbsFor } from './export.js';
import { isVisual, TRANSITIONS } from './render.js';

const RULER = 26;
const GAP = 6;
const H = { main: 58, over: 42, text: 30, caps: 28, audio: 38 };
const HANDLE = 16;
const COLORS = { text: '#C4532D', emoji: '#A9791A', over: '#6A46C9', caps: '#8A3F6B', audio: '#0F5F73', wave: '#63D8EF' };
const MIN_PPS = 4;
const MAX_PPS = 400;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const haptic = (ms = 8) => navigator.vibrate?.(ms);

/** Miniaturas de cada vídeo, generadas poco a poco en segundo plano. */
class Thumbs {
  constructor(onNew, busy) {
    this.onNew = onNew;
    this.busy = busy; // ¿se está reproduciendo o exportando? entonces se espera
    this.map = new Map(); // srcId -> { step, list }
    this.queue = [];
    this.running = false;
  }

  at(src, time) {
    let e = this.map.get(src.id);
    if (!e) {
      e = { step: clamp(src.analysis.duration / 90, 0.5, 20), list: [] };
      this.map.set(src.id, e);
      this.queue.push(src);
      this.#run();
    }
    const i = Math.max(0, Math.floor(time / e.step));
    for (let k = Math.min(i, e.list.length - 1); k >= 0; k--) if (e.list[k]) return e.list[k];
    return null;
  }

  async #run() {
    if (this.running) return;
    this.running = true;
    while (this.queue.length) {
      const src = this.queue.shift();
      const e = this.map.get(src.id);
      if (!e) continue;
      const times = [];
      for (let t = 0; t < src.analysis.duration; t += e.step) times.push(Math.min(t + 0.05, src.analysis.duration - 0.02));
      try {
        // Con la copia ligera, si ya existe, salen mucho antes.
        const from = src.light ? { ...src, blob: src.light, analysis: { ...src.analysis, t0: 0 } } : src;
        await thumbsFor(from, times, 120, async (i, cv) => {
          while (this.busy()) await new Promise((r) => setTimeout(r, 300));
          const c = document.createElement('canvas');
          c.width = cv.width;
          c.height = cv.height;
          c.getContext('2d').drawImage(cv, 0, 0);
          e.list[i] = c;
          this.onNew();
        });
      } catch (err) {
        console.warn('Sin miniaturas', err);
      }
    }
    this.running = false;
  }

  clear() {
    this.map.clear();
    this.queue = [];
  }
}

export class Tracks {
  constructor(canvas, cb) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.cb = cb;
    this.t = 0;
    this.pps = 60;
    this.sy = 0;
    this.sel = null; // { type: 'clip'|'layer'|'audio'|'caption', id }
    this.data = null;
    this.hits = [];
    this.pointers = new Map();
    this.g = null; // gesto en curso
    this.ghost = null;
    this.snapX = null;
    this.thumbs = new Thumbs(() => this.draw(), () => cb.busy());
    new ResizeObserver(() => this.#size()).observe(canvas);
    this.#bind();
  }

  set(data) {
    this.data = data;
    this.draw();
  }

  setTime(t) {
    if (this.g?.lock || Math.abs(t - this.t) < 1e-5) return;
    this.t = t;
    this.draw();
  }

  select(sel) {
    this.sel = sel;
    if (sel) this.#reveal();
    this.draw();
  }

  zoom(k) {
    this.pps = clamp(this.pps * k, MIN_PPS, MAX_PPS);
    this.draw();
  }

  /** Ajusta la escala para que quepa todo el vídeo. */
  fit(min = MIN_PPS) {
    if (!this.w) this.#size();
    const d = this.data?.timeline.duration || 1;
    this.pps = clamp(((this.w || 360) * 0.8) / d, min, 90);
    this.draw();
  }

  clear() {
    this.thumbs.clear();
    this.sy = 0;
    this.t = 0;
  }

  draw() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.#paint();
    });
  }

  #size() {
    const r = this.cv.getBoundingClientRect();
    if (!r.width) return;
    const d = Math.min(3, devicePixelRatio || 1);
    this.w = r.width;
    this.h = r.height;
    this.dpr = d;
    this.cv.width = Math.round(r.width * d);
    this.cv.height = Math.round(r.height * d);
    this.#paint();
  }

  x(t) {
    return this.w / 2 + (t - this.t) * this.pps;
  }

  time(x) {
    return this.t + (x - this.w / 2) / this.pps;
  }

  // ---------------------------------------------------------------- filas

  #rows() {
    const { edit, timeline } = this.data;
    const rows = [];
    let y = RULER + 4 - this.sy;
    const add = (kind, h, extra = {}) => {
      rows.push({ kind, y, h, ...extra });
      y += h + GAP;
    };
    add('main', H.main);
    const lanes = (list) => Math.max(0, ...list.map((l) => l.lane + 1));
    const drag = this.g?.mode === 'drag' ? this.g : null; // al arrastrar aparece una fila libre más
    const over = edit.layers.filter(isVisual);
    const txt = edit.layers.filter((l) => !isVisual(l));
    const extra = (group) => (drag?.group === group ? 1 : 0);
    const n1 = lanes(over) + extra('over');
    for (let i = 0; i < n1; i++) add('over', H.over, { lane: i, items: over.filter((l) => l.lane === i) });
    const n2 = lanes(txt) + extra('text');
    for (let i = 0; i < n2; i++) add('text', H.text, { lane: i, items: txt.filter((l) => l.lane === i) });
    if (edit.captions.on && timeline.chunks.length) add('caps', H.caps);
    const n3 = lanes(edit.audio) + extra('audio');
    for (let i = 0; i < n3; i++) add('audio', H.audio, { lane: i, items: edit.audio.filter((l) => l.lane === i) });
    if (timeline.pieces.length) {
      if (!n3) add('hint', H.audio, { label: '♪  Añadir audio', act: 'audio' });
      if (!n2) add('hint', H.text, { label: 'T  Añadir texto', act: 'text' });
    }
    this.contentH = y + this.sy + 20;
    return rows;
  }

  #reveal() {
    const row = this.data && this.#rows().find((r) => (this.sel.type === 'clip' ? r.kind === 'main' : this.sel.type === 'caption' ? r.kind === 'caps' : r.items?.some((x) => x.id === this.sel.id)));
    if (!row || !this.h) return;
    if (row.y < RULER + 4) this.sy -= RULER + 4 - row.y;
    else if (row.y + row.h > this.h - 6) this.sy += row.y + row.h - this.h + 6;
    this.sy = Math.max(0, this.sy);
  }

  // ---------------------------------------------------------------- dibujo

  #paint() {
    const { ctx, w, h, data } = this;
    if (!w || !data) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#101013';
    ctx.fillRect(0, 0, w, h);
    this.hits = [];
    ctx.font = '600 11px Manrope, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    const rows = this.#rows();
    this.sy = clamp(this.sy, 0, Math.max(0, this.contentH - h));
    for (const r of rows) {
      if (r.y > h || r.y + r.h < 0) continue;
      if (r.kind === 'main') this.#paintMain(r);
      else if (r.kind === 'caps') this.#paintCaps(r);
      else if (r.kind === 'hint') this.#paintHint(r);
      else for (const it of r.items) if (it.id !== this.ghost?.id) this.#paintBlock(r, it);
    }
    if (this.ghost) this.#paintGhost();
    this.#paintRuler();
    if (this.snapX != null) {
      ctx.fillStyle = '#20D5EC';
      ctx.fillRect(this.snapX - 0.5, RULER, 1, h);
    }
    // Cabezal
    ctx.fillStyle = '#fff';
    this.#rr(w / 2 - 1, 4, 2, h - 8, 1);
    ctx.fill();
  }

  #rr(x, y, w, h, r) {
    const c = this.ctx;
    c.beginPath();
    if (c.roundRect) c.roundRect(x, y, Math.max(0, w), h, Math.min(r, Math.max(0, w) / 2, h / 2));
    else c.rect(x, y, Math.max(0, w), h);
  }

  #paintRuler() {
    const { ctx, w } = this;
    ctx.fillStyle = '#101013';
    ctx.fillRect(0, 0, w, RULER);
    const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
    const step = steps.find((s) => s * this.pps >= 64) ?? 1200;
    ctx.fillStyle = '#77777F';
    ctx.textAlign = 'center';
    const from = Math.max(0, Math.floor(this.time(0) / step) * step);
    const to = this.time(w);
    for (let i = Math.round(from / step); i * step <= to; i++) {
      const t = i * step;
      const x = this.x(t);
      const s = Math.floor(t % 60);
      const frac = step < 1 ? `.${Math.round((t % 1) * 10) % 10}` : '';
      ctx.fillText(`${Math.floor(t / 60)}:${String(s).padStart(2, '0')}${frac}`, x, 13);
      ctx.fillRect(x + (step * this.pps) / 2 - 1, 12, 2, 2);
    }
    this.hits.push({ x: 0, y: 0, w, h: RULER, kind: 'ruler' });
  }

  #paintMain(r) {
    const { ctx, w } = this;
    const { timeline, edit } = this.data;
    const reorder = this.g?.mode === 'reorder' ? this.g : null;
    if (!timeline.pieces.length) {
      const bw = Math.min(260, w - 40);
      ctx.fillStyle = '#1E1E23';
      this.#rr((w - bw) / 2, r.y, bw, r.h, 12);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.font = '800 13px Manrope, system-ui, sans-serif';
      ctx.fillText('＋  Añadir vídeos o fotos', w / 2, r.y + r.h / 2);
      this.hits.push({ x: (w - bw) / 2, y: r.y, w: bw, h: r.h, kind: 'add' });
      return;
    }
    // Botones antes del primer clip
    const x0 = this.x(0);
    [['mute', edit.mainMuted ? 'Sonido no' : 'Sonido sí', 124], ['cover', 'Portada', 62]].forEach(([kind, label, dx]) => {
      const x = x0 - dx - 6;
      if (x > w || x < -60) return;
      ctx.fillStyle = kind === 'mute' && edit.mainMuted ? '#5A2030' : '#1E1E23';
      this.#rr(x, r.y + 2, 56, r.h - 4, 10);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.font = '15px system-ui';
      ctx.fillText(kind === 'mute' ? (edit.mainMuted ? '🔇' : '🔊') : '🖼', x + 28, r.y + 21);
      ctx.font = '600 9.5px Manrope, system-ui, sans-serif';
      ctx.fillText(label, x + 28, r.y + 42);
      this.hits.push({ x, y: r.y, w: 56, h: r.h, kind });
    });
    for (const p of timeline.pieces) {
      const x = this.x(p.outStart);
      const x2 = this.x(p.outEnd);
      if (x2 < 0 || x > w) continue;
      ctx.save();
      if (reorder?.id === p.item.id) ctx.globalAlpha = 0.3;
      this.#paintClip(p, x, r.y, x2 - x, r.h);
      ctx.restore();
      this.hits.push({ x, y: r.y, w: x2 - x, h: r.h, kind: 'item', type: 'clip', id: p.item.id });
    }
    // Uniones entre clips (transiciones)
    if (!reorder && this.sel?.type !== 'clip') {
      for (const p of timeline.pieces.slice(1)) {
        const x = this.x(p.outStart);
        if (x < -20 || x > w + 20) continue;
        const prev = timeline.pieces[p.index - 1];
        if (Math.min(p.outEnd - p.outStart, prev.outEnd - prev.outStart) * this.pps < 26 && !p.item.tr) continue;
        const on = p.item.tr && p.item.tr.type !== 'none';
        ctx.fillStyle = on ? '#20D5EC' : '#fff';
        this.#rr(x - 11, r.y + r.h / 2 - 11, 22, 22, 6);
        ctx.fill();
        ctx.fillStyle = '#000';
        const cy = r.y + r.h / 2;
        ctx.beginPath();
        if (on) {
          ctx.moveTo(x - 6, cy - 5); ctx.lineTo(x, cy); ctx.lineTo(x - 6, cy + 5);
          ctx.moveTo(x + 6, cy - 5); ctx.lineTo(x, cy); ctx.lineTo(x + 6, cy + 5);
        } else ctx.rect(x - 1, cy - 5, 2, 10);
        ctx.fill();
        this.hits.push({ x: x - 17, y: r.y + r.h / 2 - 17, w: 34, h: 34, kind: 'transition', id: p.item.id, title: TRANSITIONS[p.item.tr?.type] });
      }
    }
    const sel = this.sel?.type === 'clip' && timeline.pieces.find((p) => p.item.id === this.sel.id);
    if (sel && !reorder) this.#paintHandles(this.x(sel.outStart), r.y, (sel.outEnd - sel.outStart) * this.pps, r.h, sel.item, `${(sel.outEnd - sel.outStart).toFixed(1).replace('.', ',')} s`, (t) => sel.outStart + (t - sel.srcStart) / sel.speed);
    if (reorder) {
      const ps = timeline.pieces;
      const t = reorder.index < ps.length ? ps[reorder.index].outStart : ps[ps.length - 1].outEnd;
      ctx.fillStyle = '#20D5EC';
      this.#rr(this.x(t) - 2, r.y - 4, 4, r.h + 8, 2);
      ctx.fill();
    }
    // Botón de añadir, siempre a mano
    const ax = w - 46;
    ctx.fillStyle = '#fff';
    this.#rr(ax, r.y + r.h / 2 - 18, 36, 36, 9);
    ctx.fill();
    ctx.fillStyle = '#000';
    ctx.fillRect(ax + 11, r.y + r.h / 2 - 1, 14, 2);
    ctx.fillRect(ax + 17, r.y + r.h / 2 - 7, 2, 14);
    this.hits.push({ x: ax - 4, y: r.y, w: 44, h: r.h, kind: 'add' });
  }

  #paintClip(p, x, y, w, h) {
    const { ctx } = this;
    const { src, item } = p;
    ctx.save();
    this.#rr(x + 0.5, y, w - 1, h, 6);
    ctx.clip();
    ctx.fillStyle = '#2A2A31';
    ctx.fillRect(x, y, w, h);
    this.#film(src, item.kind, x, y, w, h, (px) => p.srcStart + ((px - x) / this.pps) * p.speed);
    // Onda de la voz, para ver dónde se habla
    if (item.kind !== 'image') {
      ctx.fillStyle = 'rgba(0,0,0,.35)';
      ctx.fillRect(x, y + h - 14, w, 14);
      this.#wave(src, x, y + h - 14, w, 14, (px) => p.srcStart + ((px - x) / this.pps) * p.speed, item.volume ? 'rgba(255,255,255,.75)' : 'rgba(255,255,255,.2)');
    }
    const tags = [];
    if (item.speed !== 1) tags.push(`${+item.speed.toFixed(2)}×`);
    if (!item.volume) tags.push('🔇');
    if (item.look !== 'natural') tags.push('Filtro');
    if (tags.length && w > 40) {
      const s = tags.join(' · ');
      ctx.fillStyle = 'rgba(0,0,0,.6)';
      this.#rr(x + 5, y + 4, ctx.measureText(s).width + 10, 16, 5);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'left';
      ctx.fillText(s, x + 10, y + 12.5);
    }
    ctx.restore();
  }

  #film(src, kind, x, y, w, h, timeAt) {
    const a = src.analysis;
    const cw = clamp(h * ((a.width || 9) / (a.height || 16)), 18, 110);
    const from = Math.max(0, Math.floor(-x / cw));
    for (let i = from; i * cw < w && x + i * cw < this.w; i++) {
      const cx = x + i * cw;
      const img = kind === 'image' ? src.bitmap : this.thumbs.at(src, timeAt(cx));
      if (!img) continue;
      const k = Math.max(cw / img.width, h / img.height);
      const sw = cw / k;
      const sh = h / k;
      this.ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, cx, y, cw + 0.5, h);
    }
  }

  #wave(src, x, y, w, h, timeAt, color) {
    const peaks = src.analysis?.peaks;
    if (!peaks) return;
    const { ctx } = this;
    ctx.fillStyle = color;
    const a = Math.max(x, 0);
    const b = Math.min(x + w, this.w);
    const dur = src.analysis.duration;
    for (let px = x + Math.ceil((a - x) / 3) * 3; px < b; px += 3) {
      const t0 = timeAt(px) % dur;
      const t1 = t0 + timeAt(px + 3) - timeAt(px);
      let m = 0;
      for (let i = Math.floor(t0 * 25); i <= Math.floor(t1 * 25); i++) m = Math.max(m, peaks[i] || 0);
      const bh = Math.max(1, (m / 255) * (h - 2));
      ctx.fillRect(px, y + h - 1 - bh, 2, bh);
    }
  }

  #paintBlock(r, it, over = {}) {
    const { ctx } = this;
    const { images, sources } = this.data;
    const x = over.x ?? this.x(it.start);
    const y = over.y ?? r.y;
    const w = (it.end - it.start) * this.pps;
    if (x + w < 0 || x > this.w) return;
    const kind = r.kind === 'audio' ? 'audio' : it.type === 'emoji' ? 'emoji' : r.kind;
    const label = r.kind === 'audio' ? it.name : it.type === 'image' ? 'Imagen' : it.type === 'video' ? 'Vídeo' : it.text.replace(/\n/g, ' ');
    ctx.save();
    this.#rr(x + 0.5, y, w - 1, r.h, 6);
    ctx.clip();
    ctx.fillStyle = COLORS[kind];
    ctx.fillRect(x, y, w, r.h);
    const src = sources.get(it.assetId);
    if (r.kind === 'audio' && src) this.#wave(src, x, y + 12, w, r.h - 13, (px) => it.in + (px - x) / this.pps, COLORS.wave);
    if (it.type === 'video' && src) this.#film(src, 'video', x, y, w, r.h, (px) => it.in + (px - x) / this.pps);
    if (it.type === 'image') {
      const b = images.get(it.assetId);
      if (b) this.#film({ bitmap: b, analysis: { width: b.width, height: b.height } }, 'image', x, y, w, r.h);
    }
    if (!isVisual(it)) {
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'left';
      ctx.font = it.type === 'emoji' ? '15px system-ui' : '700 11px Manrope, system-ui, sans-serif';
      ctx.fillText(label, Math.max(x + 8, 8), r.kind === 'audio' ? y + 9 : y + r.h / 2 + 0.5);
    }
    ctx.restore();
    this.hits.push({ x, y, w, h: r.h, kind: 'item', type: r.kind === 'audio' ? 'audio' : 'layer', id: it.id });
    if (this.sel?.id === it.id && !over.x) this.#paintHandles(x, y, w, r.h, it, `${(it.end - it.start).toFixed(1).replace('.', ',')} s`, (t) => it.start + t);
  }

  #paintCaps(r) {
    const { ctx, w } = this;
    this.data.timeline.chunks.forEach((c, i) => {
      const x = this.x(c.start);
      const cw = (c.end - c.start) * this.pps;
      if (x + cw < 0 || x > w) return;
      const id = String(i);
      ctx.save();
      this.#rr(x + 0.5, r.y, cw - 1.5, r.h, 5);
      ctx.clip();
      ctx.fillStyle = COLORS.caps;
      ctx.fillRect(x, r.y, cw, r.h);
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'left';
      if (cw > 14) ctx.fillText(c.words.map((k) => k.text).join(' '), Math.max(x + 5, 4), r.y + r.h / 2 + 0.5);
      ctx.restore();
      if (this.sel?.type === 'caption' && this.sel.id === id) {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2;
        this.#rr(x + 1, r.y + 1, cw - 3, r.h - 2, 5);
        ctx.stroke();
      }
      this.hits.push({ x, y: r.y, w: cw, h: r.h, kind: 'item', type: 'caption', id });
    });
  }

  #paintHint(r) {
    const { ctx } = this;
    const x = Math.max(this.x(0), 8);
    const w = Math.max(150, this.x(this.data.timeline.duration) - x);
    ctx.fillStyle = '#19191D';
    this.#rr(x, r.y, w, r.h, 7);
    ctx.fill();
    ctx.fillStyle = '#8C8C96';
    ctx.textAlign = 'left';
    ctx.fillText(r.label, x + 12, r.y + r.h / 2 + 0.5);
    this.hits.push({ x, y: r.y, w, h: r.h, kind: 'hint', act: r.act });
  }

  #paintHandles(x, y, w, h, item, label, kfTime) {
    const { ctx } = this;
    ctx.fillStyle = '#fff';
    ctx.fillRect(x, y - 2, w, 2);
    ctx.fillRect(x, y + h, w, 2);
    const bar = (hx, left) => {
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(hx, y - 2, HANDLE, h + 4, left ? [6, 0, 0, 6] : [0, 6, 6, 0]);
      else ctx.rect(hx, y - 2, HANDLE, h + 4);
      ctx.fill();
      ctx.fillStyle = '#333';
      this.#rr(hx + HANDLE / 2 - 1, y + h / 2 - 6, 2, 12, 1);
      ctx.fill();
    };
    bar(x - HANDLE, true);
    bar(x + w, false);
    // Zona táctil más ancha que el dibujo
    this.hits.push({ x: x - HANDLE - 12, y: y - 6, w: HANDLE + 16, h: h + 12, kind: 'handle', side: 'l' });
    this.hits.push({ x: x + w - 4, y: y - 6, w: HANDLE + 16, h: h + 12, kind: 'handle', side: 'r' });
    if (w > 60) {
      ctx.fillStyle = 'rgba(0,0,0,.65)';
      const lx = clamp(x + w - 40, 6, this.w - 90);
      if (lx > x) {
        this.#rr(lx, y + 4, 34, 15, 5);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'center';
        ctx.font = '700 10px Manrope, system-ui, sans-serif';
        ctx.fillText(label, lx + 17, y + 12);
      }
    }
    for (const k of item.kf || []) {
      const kx = this.x(kfTime(k.t));
      if (kx < x - 1 || kx > x + w + 1) continue;
      ctx.save();
      ctx.translate(kx, y + h / 2);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = Math.abs(kx - this.w / 2) < 4 ? '#FF3B5C' : '#fff';
      ctx.strokeStyle = 'rgba(0,0,0,.6)';
      ctx.fillRect(-5, -5, 10, 10);
      ctx.strokeRect(-5, -5, 10, 10);
      ctx.restore();
    }
  }

  #paintGhost() {
    const g = this.ghost;
    this.ctx.save();
    this.ctx.globalAlpha = 0.92;
    this.ctx.shadowColor = 'rgba(0,0,0,.7)';
    this.ctx.shadowBlur = 14;
    if (g.piece) this.#paintClip(g.piece, g.x, g.y, Math.min(110, (g.piece.outEnd - g.piece.outStart) * this.pps), H.main);
    this.ctx.restore();
  }

  // ---------------------------------------------------------------- gestos

  #hit(x, y) {
    // Lo último dibujado queda encima; los tiradores mandan sobre todo lo demás.
    const inside = (h) => x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h;
    if (y > RULER) {
      const handles = this.hits.filter((h) => h.kind === 'handle' && inside(h));
      if (handles.length) return handles.sort((a, b) => Math.abs(a.x + a.w / 2 - x) - Math.abs(b.x + b.w / 2 - x))[0];
    }
    for (let i = this.hits.length - 1; i >= 0; i--) if (inside(this.hits[i])) return this.hits[i];
    return null;
  }

  #find(type, id) {
    const { edit, timeline } = this.data;
    if (type === 'clip') return timeline.pieces.find((p) => p.item.id === id);
    return (type === 'audio' ? edit.audio : edit.layers).find((l) => l.id === id);
  }

  #bind() {
    const cv = this.cv;
    const pos = (e) => {
      const r = cv.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    cv.addEventListener('pointerdown', (e) => {
      if (!this.data || e.button > 0) return;
      cv.setPointerCapture?.(e.pointerId);
      const p = pos(e);
      this.pointers.set(e.pointerId, p);
      cancelAnimationFrame(this.inertia);
      if (this.pointers.size === 2) return this.#startPinch();
      if (this.pointers.size > 2) return;
      this.cb.onTouch?.();
      const hit = this.#hit(p.x, p.y);
      this.g = { mode: 'press', x0: p.x, y0: p.y, x: p.x, y: p.y, t0: this.t, sy0: this.sy, hit, mouse: e.pointerType === 'mouse', trail: [] };
      if (hit?.kind === 'handle') this.#startTrim(hit.side);
      else if (hit?.kind === 'item' && hit.type !== 'caption') {
        this.hold = setTimeout(() => this.g?.mode === 'press' && this.#startDrag(), 320);
      }
    });
    cv.addEventListener('pointermove', (e) => {
      if (!this.pointers.has(e.pointerId)) return;
      const p = pos(e);
      this.pointers.set(e.pointerId, p);
      const g = this.g;
      if (!g) return;
      if (g.mode === 'pinch') return this.#pinch();
      g.x = p.x;
      g.y = p.y;
      if (g.mode === 'press' && Math.hypot(p.x - g.x0, p.y - g.y0) > 6) {
        clearTimeout(this.hold);
        // Con ratón, arrastrar un elemento lo mueve; con el dedo hay que mantener pulsado.
        if (g.mouse && g.hit?.kind === 'item' && g.hit.type !== 'caption') this.#startDrag();
        else g.mode = Math.abs(p.x - g.x0) >= Math.abs(p.y - g.y0) || this.contentH <= this.h ? 'scrub' : 'scroll';
      }
      this.#move();
    });
    const up = (e) => {
      if (!this.pointers.delete(e.pointerId)) return;
      clearTimeout(this.hold);
      const g = this.g;
      if (!g) return;
      if (g.mode === 'pinch') {
        if (!this.pointers.size) this.g = null;
        return;
      }
      if (this.pointers.size) return;
      this.g = null;
      cancelAnimationFrame(this.auto);
      this.auto = 0;
      this.snapX = null;
      if (g.mode === 'press' && e.type === 'pointerup') this.#tap(g);
      else if (g.mode === 'scrub') this.#fling(g);
      else if (g.mode === 'trim') {
        const t = this.cb.onTrim(g.type, g.id, g.side, 0, 'end');
        if (t != null) this.t = t;
      } else if (g.mode === 'drag') this.cb.onMove(g.type, g.id, null, null, 'end');
      else if (g.mode === 'reorder') {
        this.ghost = null;
        this.cb.onReorder(g.id, g.index);
      }
      this.draw();
    };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    cv.addEventListener('wheel', (e) => {
      if (!this.data) return;
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) return this.zoom(Math.exp(-e.deltaY * 0.01));
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) || this.contentH <= this.h) this.#seek(this.t + (e.deltaX || e.deltaY) / this.pps);
      else {
        this.sy += e.deltaY;
        this.draw();
      }
    }, { passive: false });
  }

  #seek(t) {
    this.t = clamp(t, 0, this.data.timeline.duration);
    this.cb.onSeek(this.t);
    this.draw();
  }

  #tap(g) {
    const h = g.hit;
    if (!h) return this.cb.onSelect(null);
    if (h.kind === 'ruler') return this.#seek(this.time(g.x));
    if (h.kind === 'item') {
      const same = this.sel?.id === h.id && this.sel?.type === h.type;
      return this.cb.onSelect(same && h.type !== 'caption' ? null : { type: h.type, id: h.id });
    }
    this.cb.onButton(h.kind === 'hint' ? h.act : h.kind, h.id);
  }

  #startPinch() {
    clearTimeout(this.hold);
    if (this.g && !['press', 'scrub', 'scroll'].includes(this.g.mode)) return;
    const [a, b] = [...this.pointers.values()];
    this.g = { mode: 'pinch', d: Math.max(20, Math.abs(a.x - b.x)), pps: this.pps };
  }

  #pinch() {
    const [a, b] = [...this.pointers.values()];
    if (!b) return;
    this.pps = clamp((this.g.pps * Math.max(20, Math.abs(a.x - b.x))) / this.g.d, MIN_PPS, MAX_PPS);
    this.draw();
  }

  #startTrim(side) {
    const { type, id } = this.sel;
    haptic();
    Object.assign(this.g, { mode: 'trim', type, id, side, lock: true });
    this.cb.onTrim(type, id, side, 0, 'start');
    this.#autoscroll();
  }

  #startDrag() {
    const g = this.g;
    const { type, id } = g.hit;
    haptic(15);
    if (type === 'clip') {
      if (this.data.timeline.pieces.length < 2) return void (g.mode = 'scrub');
      const piece = this.#find(type, id);
      Object.assign(g, { mode: 'reorder', id, index: piece.index, lock: true });
      this.ghost = { piece, x: g.x - 40, y: g.y - H.main / 2 };
    } else {
      const it = this.#find(type, id);
      const group = type === 'audio' ? 'audio' : isVisual(it) ? 'over' : 'text';
      Object.assign(g, { mode: 'drag', type, id, group, start0: it.start, dur: it.end - it.start, lane0: it.lane, lock: true });
      this.cb.onMove(type, id, null, null, 'start');
    }
    this.#autoscroll();
    this.draw();
  }

  /** Al acercar el dedo a un borde mientras se recorta o se mueve algo, la línea de tiempo se desliza sola. */
  #autoscroll() {
    let last = performance.now();
    const loop = (now) => {
      const g = this.g;
      if (!g?.lock) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const edge = 36;
      // Solo si el dedo se ha movido hacia ese borde (el elemento podía estar ya junto a él).
      const near = g.x < edge && g.x < g.x0 - 4 ? (g.x - edge) / edge : g.x > this.w - edge && g.x > g.x0 + 4 ? (g.x - this.w + edge) / edge : 0;
      const v = clamp(near, -1, 1) * 0.8;
      if (v) {
        const t = clamp(this.t + (v * 420 * dt) / this.pps, 0, this.data.timeline.duration + 5);
        g.scroll = (g.scroll || 0) + (t - this.t);
        this.t = t;
        this.#move();
      }
      this.auto = requestAnimationFrame(loop);
    };
    this.auto = requestAnimationFrame(loop);
  }

  /** Imán: ajusta un tiempo a los bordes cercanos y al cabezal. */
  #snap(times, exceptId) {
    const { edit, timeline } = this.data;
    const pts = [0, timeline.duration, this.g.t0, ...timeline.pieces.map((p) => p.outStart)];
    for (const l of [...edit.layers, ...edit.audio]) if (l.id !== exceptId) pts.push(l.start, l.end);
    let best = null;
    for (const t of times) for (const p of pts) {
      const d = p - t;
      if (Math.abs(d) * this.pps < 9 && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, p };
    }
    if (best && this.snapAt !== best.p) haptic(5);
    this.snapAt = best?.p ?? null;
    return best;
  }

  #move() {
    const g = this.g;
    const dt = (g.x - g.x0) / this.pps + (g.scroll || 0);
    if (g.mode === 'scrub') {
      g.trail.push({ x: g.x, at: performance.now() });
      if (g.trail.length > 6) g.trail.shift();
      this.#seek(g.t0 - (g.x - g.x0) / this.pps);
    } else if (g.mode === 'scroll') {
      this.sy = g.sy0 - (g.y - g.y0);
      this.draw();
    } else if (g.mode === 'trim') {
      let d = dt;
      this.snapX = null;
      if (g.type !== 'clip') {
        const it = this.#find(g.type, g.id);
        g.edge0 ??= g.side === 'l' ? it.start : it.end;
        const s = this.#snap([g.edge0 + d], g.id);
        if (s) {
          d += s.d;
          this.snapX = this.x(s.p);
        }
      }
      const right = this.#find(g.type, g.id);
      const x1 = g.type === 'clip' && g.side === 'l' ? (g.right0 ??= this.x(right.outEnd) + (g.scroll || 0) * this.pps) : null;
      this.cb.onTrim(g.type, g.id, g.side, d, 'move');
      if (x1 != null) {
        // Al recortar el principio de un clip, su final se queda quieto bajo el dedo.
        const p = this.#find(g.type, g.id);
        this.t = p.outEnd - (x1 - this.w / 2) / this.pps + (g.scroll || 0);
      }
      this.draw();
    } else if (g.mode === 'drag') {
      let start = Math.max(0, g.start0 + dt);
      const s = this.#snap([start, start + g.dur], g.id);
      this.snapX = s ? this.x(s.p) : null;
      if (s) start = Math.max(0, start + s.d);
      const rows = this.#rows().filter((r) => r.kind === g.group);
      let lane = g.lane0;
      let best = Infinity;
      for (const r of rows) {
        const d = Math.abs(r.y + r.h / 2 - g.y);
        if (d < best) {
          best = d;
          lane = r.lane;
        }
      }
      this.cb.onMove(g.type, g.id, start, lane, 'move');
      this.draw();
    } else if (g.mode === 'reorder') {
      const t = this.time(g.x);
      const ps = this.data.timeline.pieces;
      let i = ps.findIndex((p) => t < (p.outStart + p.outEnd) / 2);
      if (i < 0) i = ps.length;
      if (i !== g.index) haptic(5);
      g.index = i;
      Object.assign(this.ghost, { x: g.x - 40, y: g.y - H.main / 2 });
      this.draw();
    }
  }

  #fling(g) {
    const a = g.trail[0];
    const b = g.trail[g.trail.length - 1];
    if (!a || b.at - a.at < 8 || performance.now() - b.at > 60) return;
    let v = -(b.x - a.x) / (b.at - a.at); // px por ms
    if (Math.abs(v) < 0.25) return;
    let last = performance.now();
    const loop = (now) => {
      const dt = Math.min(40, now - last);
      last = now;
      v *= 0.995 ** dt;
      const before = this.t;
      this.#seek(this.t + (v * dt) / this.pps);
      if (Math.abs(v) > 0.03 && this.t !== before) this.inertia = requestAnimationFrame(loop);
    };
    this.inertia = requestAnimationFrame(loop);
  }
}
