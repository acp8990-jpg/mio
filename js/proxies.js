// Copias ligeras de los vídeos para editar con fluidez (lo que otros editores llaman «proxies»). Se hacen de una en
// una en un hilo aparte, solo cuando no molestan, y se guardan en el dispositivo para la próxima vez.

const FREE = 300 * 1048576; // no se hacen si al móvil le queda menos de esto

export class Proxies {
  /** @param {{ hold: () => boolean, onReady: (src, blob) => void, onIdle?: () => void }} cb */
  constructor(cb) {
    this.cb = cb;
    this.queue = [];
    this.current = null;
    this.worker = null;
    this.asked = new Set();
  }

  /** Pide la copia de `src`; si ya la tiene o ya se pidió, no hace nada. */
  want(src) {
    if (src.kind !== 'video' || src.light || this.asked.has(src.id) || typeof VideoEncoder === 'undefined') return;
    this.asked.add(src.id);
    this.queue.push(src);
    this.#next();
  }

  idle() {
    return !this.current && !this.queue.length;
  }

  async #next() {
    if (this.current || !this.queue.length) return;
    const src = (this.current = this.queue.shift());
    const { quota = Infinity, usage = 0 } = (await navigator.storage?.estimate?.().catch(() => null)) || {};
    if (this.current !== src) return; // se cambió de proyecto mientras tanto
    if (quota - usage < FREE) return this.#done(null);
    try {
      this.worker ??= this.#spawn();
    } catch {
      return this.#done(null);
    }
    this.held = null;
    this.#gate();
    this.timer = setInterval(() => this.#gate(), 200);
    this.worker.postMessage({ type: 'make', id: src.id, blob: src.blob, t0: src.analysis.t0 || 0 });
  }

  #spawn() {
    const w = new Worker(new URL('./proxy-worker.js', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }) => {
      if (data.id !== this.current?.id) return;
      if (data.error) console.warn('Sin copia ligera:', data.error);
      this.#done(data.blob || null);
    };
    w.onerror = (e) => {
      e.preventDefault?.();
      console.warn('Sin copia ligera:', e.message);
      this.worker = null;
      w.terminate();
      if (this.current) this.#done(null);
    };
    return w;
  }

  /** Mientras se reproduce, se desliza o se exporta, el hilo se queda en pausa: lo primero es la fluidez. */
  #gate() {
    const hold = !!this.cb.hold();
    if (hold === this.held) return;
    this.held = hold;
    this.worker?.postMessage({ type: hold ? 'hold' : 'go' });
  }

  #done(blob) {
    const src = this.current;
    clearInterval(this.timer);
    this.current = null;
    if (blob) this.cb.onReady(src, blob);
    this.#next();
  }

  /** Al salir del proyecto: se abandona lo que esté a medias. */
  clear() {
    clearInterval(this.timer);
    this.worker?.terminate();
    this.worker = null;
    this.current = null;
    this.queue = [];
    this.asked.clear();
  }
}
