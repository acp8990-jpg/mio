// Cámara + compositor. La imagen de la cámara se dibuja en un canvas del tamaño y orientación exactos
// de salida (vertical 9:16 u horizontal 16:9), con la corrección de color aplicada en la GPU.
// Lo que se ve en pantalla es exactamente lo que se graba.

import { Grader, coverCrop } from './grade.js';
import { PersonMask } from './segment.js';

/** Tamaño de salida: el número es el lado corto (720, 1080, 2160). */
export function outputSize(quality, orientation) {
  const short = quality;
  const long = Math.round((quality * 16) / 9 / 2) * 2;
  return orientation === 'horizontal' ? { width: long, height: short } : { width: short, height: long };
}

/** Ajustes de la propia cámara (hardware) que se pueden exponer si el dispositivo los soporta. */
const HW_KEYS = ['zoom', 'exposureCompensation', 'colorTemperature', 'focusDistance', 'torch'];

export class Camera {
  constructor(canvas) {
    this.canvas = canvas;
    this.grader = new Grader(canvas);
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.setAttribute('playsinline', '');
    // En iOS el vídeo debe estar en el documento para que entregue fotogramas.
    Object.assign(this.video.style, {
      position: 'fixed', width: '2px', height: '2px', opacity: '0', pointerEvents: 'none', left: '0', top: '0',
    });
    document.body.append(this.video);
    this.stream = null;
    this.fps = 30;
    this.running = false;
    this.frameCount = 0;
    this.captureTracks = new Set(); // pistas del canvas de las grabaciones en curso
    this.mask = new PersonMask();
    this.bg = { mode: 'none', blur: 0, color: [0.1, 0.1, 0.12] };
  }

  get bgActive() {
    return this.bg.mode !== 'none' && (this.bg.mode !== 'blur' || this.bg.blur > 0);
  }

  /**
   * Fondo: { mode: 'none'|'blur'|'color'|'image', blur: 0..1, color: '#rrggbb', image: ImageBitmap|null }.
   * La primera vez descarga el modelo de segmentación.
   */
  async setBackground({ mode, blur, color, image }) {
    const hex = /^#?([0-9a-f]{6})$/i.exec(color || '');
    const n = hex ? parseInt(hex[1], 16) : 0x1a1a1f;
    this.bg = { mode, blur, color: [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255] };
    this.grader.setBackgroundImage(mode === 'image' ? image : null);
    if (mode === 'image' && !image) this.bg.mode = 'none';
    if (this.bgActive && !this.mask.ready) await this.mask.enable();
  }

  get videoTrack() {
    return this.stream?.getVideoTracks()[0] ?? null;
  }

  get audioTrack() {
    return this.stream?.getAudioTracks()[0] ?? null;
  }

  /**
   * @param {{facing:string, orientation:'vertical'|'horizontal', quality:number, fps:number,
   *          framing?:'fill'|'wide',
   *          audio:{noiseSuppression:boolean, echoCancellation:boolean, autoGainControl:boolean}}} opts
   * framing 'fill': la imagen llena el formato (se recorta lo que sobra).
   * framing 'wide': se pide a la cámara su imagen completa (4:3, como su modo foto) sin recortes del
   * navegador, y se muestra entera con bandas desenfocadas: el ángulo amplio de la cámara del móvil.
   */
  async open(opts) {
    this.close();
    const { width, height } = outputSize(opts.quality, opts.orientation);
    this.canvas.width = width;
    this.canvas.height = height;
    this.fps = opts.fps;
    const wide = opts.framing === 'wide';
    this.grader.fit = wide;
    const vertical = height > width;
    const long = Math.max(width, height);
    // «Llenar»: pedimos la resolución y orientación de salida; si llega otra proporción se recorta el centro.
    // «Ver todo»: pedimos el sensor completo (4:3) y sin que el navegador recorte ni amplíe (resizeMode).
    const video = wide
      ? {
          facingMode: opts.facing,
          width: { ideal: vertical ? Math.round((long * 3) / 4) : long },
          height: { ideal: vertical ? long : Math.round((long * 3) / 4) },
          aspectRatio: { ideal: vertical ? 3 / 4 : 4 / 3 },
          resizeMode: { ideal: 'none' },
          frameRate: { ideal: opts.fps },
        }
      : {
          facingMode: opts.facing,
          width: { ideal: width },
          height: { ideal: height },
          aspectRatio: { ideal: width / height },
          frameRate: { ideal: opts.fps },
        };
    const audio = {
      noiseSuppression: opts.audio.noiseSuppression,
      echoCancellation: opts.audio.echoCancellation,
      autoGainControl: opts.audio.autoGainControl,
      channelCount: { ideal: 2 },
      sampleRate: { ideal: 48000 },
    };
    this.stream = await navigator.mediaDevices.getUserMedia({ video, audio });
    this.video.srcObject = this.stream;
    await this.video.play().catch(() => {});
    // Sin zoom digital de partida: el ángulo más amplio que permita la cámara.
    try {
      const z = this.videoTrack?.getCapabilities?.().zoom;
      const cur = this.videoTrack?.getSettings?.().zoom;
      if (z && typeof z.min === 'number' && cur != null && cur > z.min) await this.#apply({ zoom: z.min });
    } catch {
      /* sin control de zoom */
    }
    await this.focusAuto();
    this.running = true;
    this.#loop();
  }

  #loop() {
    const v = this.video;
    this.stats = { fps: 0, drawMs: 0 };
    let lastDraw = 0;
    const draw = (now, meta) => {
      if (!this.running) return;
      if (v.readyState >= 2 && v.videoWidth) {
        const bg = this.bgActive && this.mask.ready;
        const t = performance.now();
        this.grader.draw(v, v.videoWidth, v.videoHeight, bg ? this.mask : null, this.bg);
        this.frameCount++;
        const st = this.stats;
        st.drawMs = st.drawMs * 0.9 + (performance.now() - t) * 0.1;
        if (lastDraw) st.fps = st.fps ? st.fps * 0.92 + (1000 / Math.max(1, t - lastDraw)) * 0.08 : 1000 / Math.max(1, t - lastDraw);
        lastDraw = t;
        // Grabación del canvas: un fotograma por cada fotograma dibujado (sin duplicados ni saltos).
        for (const track of this.captureTracks) track.requestFrame();
        // Momento real de captura del fotograma (si el navegador lo da): aunque se dibuje un poco tarde,
        // se graba con su hora de verdad y el movimiento no da saltos.
        const cap = meta?.captureTime ?? meta?.expectedDisplayTime ?? null;
        this.onFrame?.(typeof cap === 'number' && cap > 0 ? cap : performance.now());
        // La silueta se pide después de entregar el fotograma (y se calcula en otro hilo).
        if (bg) setTimeout(() => this.running && this.mask.process(v), 0);
      }
      schedule();
    };
    const schedule = () => {
      if (!this.running) return;
      if ('requestVideoFrameCallback' in v) v.requestVideoFrameCallback(draw);
      else requestAnimationFrame(draw);
    };
    schedule();
  }

  close() {
    this.running = false;
    for (const t of this.captureTracks) t.stop();
    this.captureTracks.clear();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
  }

  setAdjust(values) {
    this.grader.set(values);
  }

  /**
   * Stream para grabar: vídeo del canvas (ya corregido) + audio del micrófono.
   * Si el navegador lo permite, el canvas entrega un fotograma justo cuando se dibuja uno nuevo
   * (requestFrame), en vez de muestrearlo con un temporizador: así no hay tirones por fotogramas repetidos.
   */
  recordStream() {
    let out = this.canvas.captureStream(0);
    const track = out.getVideoTracks()[0];
    if (track && typeof track.requestFrame === 'function') {
      // Cada grabación tiene su propia pista: así terminar una no corta otra que aún se está guardando.
      this.captureTracks.add(track);
    } else {
      track?.stop();
      out = this.canvas.captureStream(this.fps);
    }
    const audio = this.audioTrack;
    if (audio) out.addTrack(audio);
    return out;
  }

  /** Suelta la pista de vídeo de una grabación ya terminada (el audio es de la cámara y sigue abierto). */
  releaseStream(stream) {
    for (const t of stream.getVideoTracks()) {
      this.captureTracks.delete(t);
      t.stop();
    }
  }

  /** Stream directo de la cámara, sin pasar por el canvas: máxima calidad y fluidez (sin efectos). */
  directStream() {
    return new MediaStream(this.stream ? this.stream.getTracks() : []);
  }

  /** Tamaño real de la imagen que entrega la cámara. */
  nativeSize() {
    const s = this.videoTrack?.getSettings?.() ?? {};
    return {
      width: this.video.videoWidth || s.width || 0,
      height: this.video.videoHeight || s.height || 0,
      fps: s.frameRate || this.fps,
    };
  }

  /** Qué sabe hacer la cámara con el enfoque. */
  focusSupport() {
    const track = this.videoTrack;
    const caps = track?.getCapabilities?.() ?? {};
    const supported = navigator.mediaDevices.getSupportedConstraints?.() ?? {};
    const modes = Array.isArray(caps.focusMode) ? caps.focusMode : [];
    return {
      point: !!supported.pointsOfInterest && modes.length > 0,
      modes,
      exposureModes: Array.isArray(caps.exposureMode) ? caps.exposureMode : [],
      lock: modes.includes('manual') || modes.includes('single-shot'),
    };
  }

  /** Enfoque automático continuo (por defecto: es lo mejor para vídeo). */
  async focusAuto() {
    const f = this.focusSupport();
    const c = {};
    if (f.modes.includes('continuous')) c.focusMode = 'continuous';
    if (f.exposureModes.includes('continuous')) c.exposureMode = 'continuous';
    if (f.point) c.pointsOfInterest = [{ x: 0.5, y: 0.5 }];
    if (Object.keys(c).length) await this.#apply(c);
  }

  /**
   * Enfoca (y expone) en el punto tocado. `u`,`v` van de 0 a 1 sobre el encuadre grabado.
   * @returns {Promise<'point'|'refocus'|'unsupported'>}
   */
  async focusAt(u, v) {
    const f = this.focusSupport();
    const vid = this.video;
    if (!f.modes.length) return 'unsupported';
    let [cx, cy, cw, ch] = coverCrop(vid.videoWidth, vid.videoHeight, this.canvas.width, this.canvas.height);
    const fr = this.grader.fitRect;
    if (fr) {
      // encuadre «ver todo»: el punto tocado dentro de la imagen completa
      u = (u - fr[0]) / fr[2];
      v = (v - fr[1]) / fr[3];
      [cx, cy, cw, ch] = [0, 0, 1, 1];
    }
    const point = { x: Math.min(1, Math.max(0, cx + u * cw)), y: Math.min(1, Math.max(0, cy + v * ch)) };
    const c = {};
    if (f.point) c.pointsOfInterest = [point];
    // Enfoque continuo sobre el punto: sigue el foco si te mueves un poco. Si no hay, un enfoque puntual.
    if (f.modes.includes('continuous')) c.focusMode = 'continuous';
    else if (f.modes.includes('single-shot')) c.focusMode = 'single-shot';
    if (f.exposureModes.includes('continuous')) c.exposureMode = 'continuous';
    if (!f.point && f.modes.includes('single-shot')) {
      // Sin elegir punto: forzar un nuevo enfoque (puntual y luego continuo).
      await this.#apply({ focusMode: 'single-shot' });
      await this.#apply(c);
      return 'refocus';
    }
    await this.#apply(c);
    return f.point ? 'point' : 'refocus';
  }

  /** Bloquea enfoque y exposición donde están ahora (para que no «busque» mientras grabas). */
  async lockFocus() {
    const track = this.videoTrack;
    const f = this.focusSupport();
    if (!track || !f.lock) return false;
    const settings = track.getSettings?.() ?? {};
    const c = {};
    if (f.modes.includes('manual') && settings.focusDistance !== undefined) {
      c.focusMode = 'manual';
      c.focusDistance = settings.focusDistance;
    } else c.focusMode = f.modes.includes('manual') ? 'manual' : 'single-shot';
    if (f.exposureModes.includes('manual')) c.exposureMode = 'manual';
    await this.#apply(c);
    return true;
  }

  async #apply(c) {
    try {
      await this.videoTrack?.applyConstraints({ advanced: [c] });
    } catch (err) {
      console.warn('Restricción de cámara no aplicada', c, err);
    }
  }

  /** Controles de hardware disponibles: { zoom: {min,max,step,value}, torch: {value}, … } */
  hardware() {
    const track = this.videoTrack;
    if (!track?.getCapabilities) return {};
    const caps = track.getCapabilities();
    const settings = track.getSettings?.() ?? {};
    const out = {};
    for (const key of HW_KEYS) {
      const c = caps[key];
      if (c === undefined) continue;
      if (key === 'torch') {
        if (c === true || (Array.isArray(c) && c.includes(true))) out.torch = { value: !!settings.torch };
      } else if (typeof c === 'object' && c.max > c.min) {
        out[key] = { min: c.min, max: c.max, step: c.step || (c.max - c.min) / 100, value: settings[key] ?? c.min };
      }
    }
    const modes = (k) => (Array.isArray(caps[k]) ? caps[k] : []);
    if (modes('whiteBalanceMode').includes('manual') && out.colorTemperature) out.whiteBalanceManual = true;
    else delete out.colorTemperature;
    if (!modes('focusMode').includes('manual')) delete out.focusDistance;
    out.focusModes = modes('focusMode');
    return out;
  }

  async setHardware(key, value) {
    const track = this.videoTrack;
    if (!track) return;
    const c = {};
    if (key === 'colorTemperature') {
      c.whiteBalanceMode = value ? 'manual' : 'continuous';
      if (value) c.colorTemperature = value;
    } else if (key === 'focusDistance') {
      c.focusMode = value ? 'manual' : 'continuous';
      if (value) c.focusDistance = value;
    } else if (key === 'exposureCompensation') {
      c.exposureMode = 'continuous';
      c.exposureCompensation = value;
    } else {
      c[key] = value;
    }
    try {
      await track.applyConstraints({ advanced: [c] });
    } catch (err) {
      console.warn('No se pudo aplicar', key, err);
    }
  }
}
