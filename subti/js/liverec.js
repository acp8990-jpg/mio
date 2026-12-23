// Grabación con efectos sin tirones: en vez de MediaRecorder sobre el canvas (que copia cada fotograma de la
// GPU a la memoria y codifica como puede), los fotogramas del canvas van directos al codificador de vídeo
// del móvil (WebCodecs) y se empaquetan en MP4 con Mediabunny. El audio del micrófono se codifica aparte,
// sincronizado con el vídeo. Se entrega a trozos para poder guardarlo mientras se graba.

import {
  Output, Mp4OutputFormat, StreamTarget, CanvasSource, MediaStreamAudioTrackSource,
  canEncodeVideo, canEncodeAudio,
} from 'mediabunny';

/** ¿Se puede grabar así en este navegador, a este tamaño? */
export async function liveSupported(width, height, bitrate) {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return false;
  try {
    return await canEncodeVideo('avc', { width, height, bitrate });
  } catch {
    return false;
  }
}

let aacReady = null;
async function audioCodec() {
  aacReady ??= (async () => {
    if (await canEncodeAudio('aac')) return 'aac';
    try {
      const { registerAacEncoder } = await import('../../vendor/mediabunny-aac-encoder.min.mjs');
      registerAacEncoder();
      if (await canEncodeAudio('aac')) return 'aac';
    } catch (err) {
      console.warn('Sin codificador AAC', err);
    }
    return (await canEncodeAudio('opus')) ? 'opus' : null;
  })();
  return aacReady;
}

/**
 * El MP4 se escribe por fragmentos, siempre hacia delante: lo grabado hasta cada momento ya es un vídeo
 * válido, así que `onData` puede ir guardándolo y recuperarlo si la app se cierra.
 */
function target(onData) {
  const parts = [];
  let end = 0;
  const writable = new WritableStream({
    write({ data, position }) {
      if (position !== end) throw new Error('El vídeo no se está escribiendo en orden');
      end += data.byteLength;
      const blob = new Blob([data]);
      parts.push(blob);
      onData?.(blob);
    },
  });
  return { target: new StreamTarget(writable), result: () => new Blob(parts, { type: 'video/mp4' }) };
}

/** Borra los archivos que dejaban en el almacenamiento privado las versiones anteriores. */
export async function clearOldTakes(keep = new Set()) {
  try {
    const root = await navigator.storage?.getDirectory?.();
    if (!root) return;
    for await (const name of root.keys()) if (name.startsWith('take-') && !keep.has(name)) await root.removeEntry(name).catch(() => {});
  } catch {
    /* sin OPFS */
  }
}

/**
 * Empieza a grabar el canvas. Hay que llamar a `frame()` justo después de dibujar cada fotograma.
 * Si el codificador va atrasado, ese fotograma se salta (mejor eso que acumular retraso y tirones).
 * Devuelve { frame(), stop(): Promise<Blob>, cancel(), failed: Promise<Error>, stats }.
 * @param {{canvas: HTMLCanvasElement, audioTrack?: MediaStreamTrack, fps: number, bitrate: number, audioBitrate: number, onData?: (chunk: Blob) => void}} o
 */
export async function startLive({ canvas, audioTrack, fps, bitrate, audioBitrate, onData }) {
  const dest = target(onData);
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'fragmented' }), target: dest.target });
  // El navegador elige el codificador por hardware cuando lo hay.
  const video = new CanvasSource(canvas, { codec: 'avc', bitrate, keyFrameInterval: 2, latencyMode: 'realtime' });
  output.addVideoTrack(video, { frameRate: fps });
  let audio = null;
  const aCodec = audioTrack ? await audioCodec() : null;
  if (aCodec) {
    audio = new MediaStreamAudioTrackSource(audioTrack, { codec: aCodec, bitrate: audioBitrate });
    output.addAudioTrack(audio);
  }
  let reject;
  const failed = new Promise((_, r) => (reject = r));
  failed.catch(() => {});
  audio?.errorPromise.catch((e) => reject(e));
  await output.start();
  const t0 = performance.now();
  const stats = { frames: 0, dropped: 0 };
  let busy = false;
  let last = -1;
  let closed = false;
  const minGap = 1 / (fps * 1.15);
  return {
    failed,
    stats,
    /** @param {number} [when] momento de captura del fotograma (reloj de performance.now) */
    frame(when) {
      if (closed) return;
      const now = performance.now();
      const at = typeof when === 'number' && Math.abs(now - when) < 500 ? when : now;
      const ts = (at - t0) / 1000;
      if (ts <= last) return;
      if (ts - last < minGap) return; // la cámara da más fotogramas de los pedidos
      if (busy) {
        stats.dropped++;
        return;
      }
      busy = true;
      last = ts;
      stats.frames++;
      video.add(ts, 1 / fps).then(() => (busy = false), (err) => {
        busy = false;
        reject(err);
      });
    },
    async stop() {
      closed = true;
      await Promise.race([output.finalize(), failed]);
      return dest.result();
    },
    async cancel() {
      closed = true;
      await output.cancel().catch(() => {});
    },
  };
}
