// Vista previa del vídeo editado: reproduce los clips en orden (con dos reproductores que se turnan para
// que los cortes no se noten), los vídeos superpuestos y las pistas de audio, y dibuja cada fotograma con
// el mismo código que la exportación.

import { drawFrame, outputDims, transitionAt, Fx } from './render.js';
import { pieceAt, srcTime, speechOut } from './model.js';

const PREVIEW_SIDE = 960; // lado largo de la vista previa
const SLOW_SIDE = 640; // si el móvil no da abasto al reproducir

function makeVideo() {
  const el = document.createElement('video');
  el.playsInline = true;
  el.setAttribute('playsinline', '');
  el.preload = 'auto';
  return el;
}

export class Player {
  constructor(canvas, { onTime, onState } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.side = PREVIEW_SIDE;
    this.onTime = onTime;
    this.onState = onState;
    this.fx = new Fx(PREVIEW_SIDE);
    this.urls = new Map(); // srcId -> url
    this.slots = [this.#slot(), this.#slot(), this.#slot()]; // tres: volver a un vídeo reciente no obliga a abrirlo otra vez
    this.cur = 0;
    this.grab = this.#slot(); // para buscar el último fotograma del clip anterior en las transiciones
    this.extra = new Map(); // id de audio o vídeo superpuesto -> reproductor
    this.frozen = null;
    this.timeline = null;
    this.playing = false;
    this.t = 0;
    this.piece = null;
    this.raf = 0;
    this.duck = 1;
    this.stale = new Set(); // vídeos cuya copia ligera ha llegado mientras se reproducía
    this.uses = 0;
    new ResizeObserver(([e]) => {
      this.stage = e.contentRect;
      this.#fit();
    }).observe(canvas.parentElement);
  }

  #slot() {
    const s = { el: makeVideo(), srcId: null, want: null, cued: null };
    const redraw = () => {
      // Al deslizar llegan más saltos de los que da tiempo a buscar. Se pinta lo que acaba de llegar y después se
      // busca solo el último pedido: así la imagen acompaña al dedo en vez de quedarse congelada.
      if (s !== this.grab && !this.playing && s.el.readyState >= 2) this.draw();
      if (s.want != null && s.el.readyState >= 1) {
        const w = s.want;
        s.want = null;
        if (Math.abs(s.el.currentTime - w) > 0.004) {
          s.el.currentTime = w;
          return;
        }
      }
      if (s === this.grab) this.#freezeFrom(s);
      if (!this.playing) this.draw();
    };
    s.el.addEventListener('seeked', redraw);
    s.el.addEventListener('loadeddata', redraw);
    s.el.addEventListener('error', () => {
      const src = this.sources?.get(s.srcId);
      if (!src?.light || !s.el.getAttribute('src')) return;
      src.light = null; // la copia no se puede abrir: se sigue con el original
      this.sourceChanged(src.id);
    });
    return s;
  }

  #url(src) {
    if (!this.urls.has(src.id)) this.urls.set(src.id, URL.createObjectURL(src.light || src.blob));
    return this.urls.get(src.id);
  }

  /** Primer instante del archivo que se reproduce (la copia ligera siempre empieza en 0). */
  #t0(src) {
    return src.light ? 0 : src.analysis?.t0 || 0;
  }

  /** Ha llegado (o ha fallado) la copia ligera de un vídeo. Si se está reproduciendo, se cambia al parar. */
  sourceChanged(id) {
    if (this.playing) return void this.stale.add(id);
    if (!this.urls.has(id)) return;
    URL.revokeObjectURL(this.urls.get(id));
    this.urls.delete(id);
    for (const s of [...this.slots, this.grab, ...this.extra.values()]) {
      if (s.srcId === id) Object.assign(s, { srcId: null, cued: null });
    }
    const each = (x) => {
      const e = this.extra.get(x.id);
      if (e && !e.srcId && x.assetId === id) this.#load(e, this.sources.get(id));
    };
    this.edit.audio.forEach(each);
    this.edit.layers.forEach(each);
    if (this.timeline) this.seek(this.t);
  }

  #load(slot, src) {
    if (slot.srcId === src.id) return;
    slot.srcId = src.id;
    slot.want = null;
    slot.el.src = this.#url(src);
  }

  #seekEl(slot, time) {
    if (slot.el.seeking || slot.el.readyState < 1) slot.want = time;
    else if (Math.abs(slot.el.currentTime - time) > 0.004) slot.el.currentTime = time;
  }

  /** Actualiza la línea de tiempo y la edición sin perder la posición. */
  load(timeline, edit, images, sources) {
    this.timeline = timeline;
    this.edit = edit;
    this.images = images;
    this.sources = sources;
    this.speech = speechOut(timeline);
    if (this.frozen && !timeline.pieces.some((p) => p.item === this.frozen.piece.item)) this.frozen = null;
    const ids = new Set([...edit.audio, ...edit.layers.filter((l) => l.type === 'video')].map((x) => x.id));
    for (const [id, e] of this.extra) {
      if (ids.has(id)) continue;
      e.el.pause();
      e.el.removeAttribute('src');
      this.extra.delete(id);
    }
    this.#resize();
    this.t = Math.min(this.t, timeline.duration);
    if (this.playing) {
      // El clip en curso puede haber cambiado de sitio o de recorte.
      const p = pieceAt(timeline, this.t);
      if (!p) this.pause();
      else if (p.item.id !== this.piece?.item.id) this.#start(p);
      else {
        this.piece = p;
        if (p.item.kind !== 'image') this.#slotOf().el.playbackRate = p.speed;
      }
    } else this.seek(this.t);
  }

  #resize() {
    const a = this.timeline.pieces[0]?.src.analysis;
    const { width, height } = outputDims(a?.width || 1080, a?.height || 1920, this.edit.format, 720);
    const k = Math.min(1, this.side / Math.max(width, height));
    const w = Math.round(width * k);
    const h = Math.round(height * k);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.#fit();
    }
  }

  /** Ajusta el lienzo al hueco disponible, sea cual sea su resolución interna. */
  #fit() {
    const { width: W, height: H } = this.stage || {};
    if (!W || !H) return;
    const { canvas } = this;
    const k = Math.min(W / canvas.width, H / canvas.height);
    canvas.style.width = `${Math.floor(canvas.width * k)}px`;
    canvas.style.height = `${Math.floor(canvas.height * k)}px`;
  }

  /** Cambia la resolución interna de la vista previa. */
  #quality(side) {
    if (this.side === side || !this.timeline) return;
    this.side = side;
    this.#resize();
  }

  /** Un reproductor libre para `src`: el que ya lo tenga abierto o, si no, el que lleve más tiempo sin usarse. */
  #spare(src) {
    const free = this.slots.filter((s) => s !== this.#slotOf());
    return free.find((s) => s.srcId === src.id) || free.sort((a, b) => (a.used || 0) - (b.used || 0))[0];
  }

  #use(s) {
    this.cur = this.slots.indexOf(s);
    s.used = ++this.uses;
  }

  #slotOf() {
    return this.slots[this.cur];
  }

  #media(piece, t) {
    // Medio fotograma antes del final: pedir justo el final a veces no devuelve imagen.
    return this.#t0(piece.src) + Math.min(srcTime(piece, t), piece.srcEnd - 0.02);
  }

  seek(t) {
    const tl = this.timeline;
    if (!tl) return;
    this.t = Math.max(0, Math.min(t, tl.duration));
    const piece = pieceAt(tl, Math.min(this.t, tl.duration - 0.001));
    this.piece = piece;
    if (piece && this.playing) this.#start(piece);
    else if (piece && piece.item.kind !== 'image') {
      if (this.#slotOf().srcId !== piece.src.id) this.#use(this.#spare(piece.src));
      const s = this.#slotOf();
      s.cued = null;
      this.#load(s, piece.src);
      this.#seekEl(s, this.#media(piece, this.t));
    }
    if (!this.playing) this.#ensureFrozen();
    this.#syncExtra();
    this.onTime?.(this.t);
    this.redraw();
  }

  /** Pinta en el próximo refresco de pantalla; pedirlo varias veces cuesta lo mismo que una. */
  redraw() {
    this.pending ||= requestAnimationFrame(() => {
      this.pending = 0;
      if (!this.playing) this.draw();
    });
  }

  /** Reproduce desde `this.t` dentro de `piece`. */
  #start(piece) {
    this.piece = piece;
    this.stall = 0;
    if (piece.item.kind === 'image') {
      this.#slotOf().el.pause();
      return;
    }
    const s = this.#slotOf();
    this.#load(s, piece.src);
    s.cued = null;
    this.#seekEl(s, this.#media(piece, this.t));
    s.el.playbackRate = piece.speed;
    this.#gainMain(s, piece);
    s.el.play().catch(() => {});
  }

  play() {
    if (!this.timeline?.pieces.length || this.playing) return;
    if (this.t >= this.timeline.duration - 0.05) this.t = 0;
    try {
      this.ac ??= new (window.AudioContext || window.webkitAudioContext)();
      this.ac.resume?.();
    } catch {
      /* sin WebAudio: se usa el volumen de cada elemento */
    }
    this.playing = true;
    // iPhone solo deja sonar los reproductores que se activaron con un toque: se preparan todos ahora.
    const first = this.timeline.pieces.find((p) => p.item.kind !== 'image');
    for (const s of this.slots) if (first && !s.srcId) this.#load(s, first.src);
    for (const s of [...this.slots.filter((x) => x !== this.#slotOf()), ...this.extra.values()]) {
      if (!s.el.src || s.unlocked) continue;
      s.unlocked = true;
      s.el.play().then(() => !s.live && s.el.pause()).catch(() => {});
    }
    this.#start(pieceAt(this.timeline, this.t));
    this.clock = performance.now();
    this.pace = { from: this.clock, ticks: 0 };
    this.shown = -1;
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => this.#tick());
    this.onState?.(true);
  }

  pause() {
    const was = this.playing;
    this.playing = false;
    cancelAnimationFrame(this.raf);
    for (const s of this.slots) {
      s.live = false;
      s.el.pause();
    }
    for (const e of this.extra.values()) {
      e.live = false;
      e.el.pause();
    }
    if (was) {
      this.onState?.(false);
      this.#quality(PREVIEW_SIDE); // en pausa, siempre con toda la nitidez
      const late = [...this.stale];
      this.stale.clear();
      late.forEach((id) => this.sourceChanged(id));
      this.draw();
    }
  }

  #tick() {
    if (!this.playing) return;
    const now = performance.now();
    const dt = Math.min(0.25, (now - this.clock) / 1000);
    this.clock = now;
    const piece = this.piece;
    const s = this.#slotOf();
    let ended = false;
    if (piece.item.kind === 'image') this.t += dt;
    else {
      const el = s.el;
      s.live = true;
      if (!el.paused && !el.seeking && s.want == null && el.readyState >= 2) {
        // El reloj lo marca el propio vídeo.
        this.t = piece.outStart + Math.max(0, el.currentTime - this.#t0(piece.src) - piece.srcStart) / piece.speed;
        this.stall = 0;
        ended = el.ended;
      } else {
        // Cargando: se espera un poco y, si no llega, se sigue con el reloj del sistema.
        this.stall += dt;
        if (this.stall > 0.6) this.t += dt;
        ended = el.ended;
      }
    }
    const next = this.timeline.pieces[piece.index + 1];
    if (next && piece.outEnd - this.t < 1.5) this.#cue(next, piece);
    if (this.t >= piece.outEnd - 0.008 || ended) {
      if (!next) {
        this.t = this.timeline.duration;
        this.pause();
        this.onTime?.(this.t);
        return;
      }
      this.#advance(piece, next);
    }
    this.#syncExtra();
    // La pantalla puede ir a 60 o 120 Hz, pero solo se dibuja cuando toca un fotograma nuevo del vídeo.
    const n = Math.floor(this.t * (this.edit.fps || 30) + 0.01);
    if (n !== this.shown) {
      this.shown = n;
      this.draw();
    }
    this.onTime?.(this.t);
    this.#watch(now);
    this.raf = requestAnimationFrame(() => this.#tick());
  }

  /** Si el móvil no llega a 24 refrescos por segundo, baja la resolución de la vista previa hasta parar. */
  #watch(now) {
    const p = this.pace;
    p.ticks++;
    if (now - p.from < 1000) return;
    if ((p.ticks * 1000) / (now - p.from) < 24) this.#quality(SLOW_SIDE);
    this.pace = { from: now, ticks: 0 };
  }

  /** ¿`next` continúa la misma toma sin salto? Entonces no hace falta cambiar de reproductor. */
  #seamless(piece, next) {
    return next.src === piece.src && piece.item.kind !== 'image' && next.speed === piece.speed && Math.abs(next.srcStart - piece.srcEnd) < 0.02;
  }

  #cue(next, piece) {
    if (next.item.kind === 'image' || this.#seamless(piece, next)) return;
    if (this.next?.cued === next.item.id && this.next !== this.#slotOf()) return;
    const s = (this.next = this.#spare(next.src));
    s.cued = next.item.id;
    this.#load(s, next.src);
    this.#seekEl(s, this.#media(next, next.outStart));
    s.el.playbackRate = next.speed;
  }

  #advance(piece, next) {
    if (next.item.tr) this.#freeze(this.#frame(piece), piece);
    this.t = Math.max(next.outStart, Math.min(this.t, next.outEnd - 0.01));
    if (this.#seamless(piece, next)) {
      this.piece = next;
      this.#gainMain(this.#slotOf(), next);
      return;
    }
    const old = this.#slotOf();
    old.live = false;
    old.el.pause();
    if (next.item.kind !== 'image') {
      this.#cue(next, piece);
      const s = this.next;
      this.#use(s);
      s.cued = null;
      this.piece = next;
      this.stall = 0;
      this.#gainMain(s, next);
      s.el.play().catch(() => {});
    }
    this.piece = next;
  }

  // ---- fotograma congelado del clip anterior (transiciones)

  #freeze(frame, piece) {
    if (!frame) return;
    const cv = this.frozenCanvas ?? (this.frozenCanvas = document.createElement('canvas'));
    const k = Math.min(1, PREVIEW_SIDE / Math.max(frame.w, frame.h));
    cv.width = Math.round(frame.w * k);
    cv.height = Math.round(frame.h * k);
    cv.getContext('2d').drawImage(frame.img, 0, 0, cv.width, cv.height);
    this.frozen = { img: cv, w: cv.width, h: cv.height, piece };
  }

  #freezeFrom(slot) {
    if (slot.piece && slot.el.readyState >= 2) this.#freeze({ img: slot.el, w: slot.el.videoWidth, h: slot.el.videoHeight }, slot.piece);
  }

  #ensureFrozen() {
    if (!transitionAt(this.piece, this.t)) return;
    const prev = this.timeline.pieces[this.piece.index - 1];
    if (this.frozen?.piece.item === prev.item && this.frozen.piece.srcEnd === prev.srcEnd) return;
    this.frozen = null;
    if (prev.item.kind === 'image') return void this.#freeze(this.#still(prev), prev);
    const g = this.grab;
    g.piece = prev;
    const same = g.srcId === prev.src.id;
    this.#load(g, prev.src);
    const at = this.#media(prev, prev.outEnd);
    if (same && Math.abs(g.el.currentTime - at) < 0.005) this.#freezeFrom(g);
    else this.#seekEl(g, at);
  }

  #still(piece) {
    const b = piece.src.bitmap;
    return b ? { img: b, w: b.width, h: b.height } : null;
  }

  #frame(piece) {
    if (piece.item.kind === 'image') return this.#still(piece);
    const s = this.#slotOf();
    const ok = s.srcId === piece.src.id && s.el.readyState >= 2 && s.el.videoWidth;
    // Aún no ha llegado y lo que se ve es de otro sitio: mejor una miniatura borrosa que una imagen equivocada.
    if (!this.playing && (!ok || s.el.seeking) && (s.srcId !== this.seen?.id || Math.abs(srcTime(piece, this.t) - this.seen.at) > 2)) {
      const im = this.thumb?.(piece.src, srcTime(piece, this.t));
      if (im) return { img: im, w: im.width, h: im.height, rough: true };
    }
    if (!ok) return null;
    return { img: s.el, w: s.el.videoWidth, h: s.el.videoHeight };
  }

  // ---- audio y vídeos superpuestos

  #gainMain(s, piece) {
    this.#gain(s, this.edit.mainMuted ? 0 : piece.item.volume * this.edit.voice.volume);
  }

  #gain(e, v) {
    e.el.muted = v <= 0.001;
    if (!e.node && v !== 1 && this.ac?.state === 'running') {
      // En iPhone el volumen de un elemento no se puede cambiar: se pasa por WebAudio.
      try {
        const src = this.ac.createMediaElementSource(e.el);
        e.node = this.ac.createGain();
        src.connect(e.node).connect(this.ac.destination);
      } catch {
        /* se usa el volumen del elemento */
      }
    }
    if (e.node) e.node.gain.value = v;
    else e.el.volume = Math.min(1, Math.max(0, v));
  }

  #syncExtra() {
    const t = this.t;
    const talking = this.speech.some(([a, b]) => t >= a - 0.15 && t <= b + 0.2);
    this.duck += ((talking ? 0.3 : 1) - this.duck) * 0.15;
    const each = (x, video) => {
      const src = this.sources.get(x.assetId);
      if (!src) return;
      const active = t >= x.start && t < x.end;
      let e = this.extra.get(x.id);
      // Se prepara un poco antes de que toque.
      if (!e && t > x.start - 3 && t < x.end) {
        e = video ? this.#slot() : { el: new Audio(), srcId: null, want: null };
        e.el.preload = 'auto';
        this.extra.set(x.id, e);
        this.#load(e, src);
      }
      if (!e) return;
      const len = src.analysis?.duration || Infinity;
      let at = x.in + Math.max(0, t - x.start);
      if (x.loop) at %= len;
      const media = at + this.#t0(src);
      if (this.playing && active && at < len) {
        e.live = true;
        if (e.el.paused) {
          if (Math.abs(e.el.currentTime - media) > 0.05) e.el.currentTime = media;
          e.el.play().catch(() => {});
        } else if (Math.abs(e.el.currentTime - media) > 0.3 && !e.el.seeking) e.el.currentTime = media;
        const fade = Math.min(1, x.fadeIn ? (t - x.start) / x.fadeIn : 1, x.fadeOut ? (x.end - t) / x.fadeOut : 1);
        this.#gain(e, x.volume * Math.max(0, fade) * (x.duck ? this.duck : 1));
      } else {
        e.live = false;
        if (!e.el.paused) e.el.pause();
        if (video && active) this.#seekEl(e, media);
      }
    };
    for (const a of this.edit.audio) each(a, false);
    for (const l of this.edit.layers) if (l.type === 'video') each(l, true);
  }

  #pip() {
    const m = new Map();
    for (const l of this.edit.layers) {
      const e = l.type === 'video' && this.extra.get(l.id);
      if (e && e.el.readyState >= 2 && e.el.videoWidth) m.set(l.id, { img: e.el, w: e.el.videoWidth, h: e.el.videoHeight });
    }
    return m;
  }

  draw() {
    const { canvas, ctx, timeline } = this;
    if (!timeline?.pieces.length) {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      return;
    }
    const piece = this.piece;
    const frame = piece && this.#frame(piece);
    if (!frame) return; // cargando: se queda la imagen anterior
    if (piece.item.kind !== 'image') this.seen = { id: piece.src.id, at: frame.rough ? srcTime(piece, this.t) : this.#slotOf().el.currentTime - this.#t0(piece.src) };
    drawFrame(ctx, canvas.width, canvas.height, {
      t: Math.min(this.t, timeline.duration - 0.001), piece, frame, frozen: this.frozen, pip: this.pips = this.#pip(),
      timeline, edit: this.edit, images: this.images, fx: this.fx, solid: this.playing ? null : this.solid,
    });
  }

  /** Suelta los archivos (al salir del editor o cambiar de proyecto). */
  release() {
    this.pause();
    for (const s of [...this.slots, this.grab, ...this.extra.values()]) {
      s.el.removeAttribute('src');
      s.el.load();
      Object.assign(s, { srcId: null, want: null, cued: null, piece: null });
    }
    this.extra.clear();
    for (const u of this.urls.values()) URL.revokeObjectURL(u);
    this.urls.clear();
    this.stale.clear();
    this.seen = this.next = null;
    this.side = PREVIEW_SIDE;
    this.frozen = null;
    this.timeline = null;
    this.piece = null;
    this.t = 0;
  }
}
