// Une los clips en un único vídeo MP4, en el propio dispositivo, con resolución elegible hasta 4K.
// 1) Ruta rápida: si los clips ya son H.264/AAC, del mismo tamaño, y se exporta en «Original»,
//    se copian los paquetes sin recodificar (instantáneo, sin pérdida).
// 2) Ruta general: decodifica, reescala (sube o baja) a la resolución pedida y recodifica a MP4.

import {
  Input,
  Output,
  BlobSource,
  BufferTarget,
  StreamTarget,
  ALL_FORMATS,
  Mp4OutputFormat,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  EncodedAudioPacketSource,
  CanvasSink,
  CanvasSource,
  AudioBufferSink,
  AudioSample,
  AudioSampleSource,
  canEncodeVideo,
  canEncodeAudio,
  QUALITY_HIGH,
} from 'mediabunny';
import { drawFrame, outputDims, fontFor, loadFonts, Fx } from './render.js';
import { speechOut, pieceAt, srcTime } from './model.js';
import { mixAudio, decodeRange, RATE } from './audiomix.js';

/** Resoluciones de exportación: el número es el lado corto (720p, 1080p, 2K, 4K). */
export const RESOLUTIONS = [
  { value: 'original', label: 'Original' },
  { value: 720, label: '720p (HD)' },
  { value: 1080, label: '1080p (Full HD)' },
  { value: 1440, label: '1440p (2K)' },
  { value: 2160, label: '2160p (4K)' },
];

const MP4_COPY_VIDEO = ['avc', 'hevc'];
const MP4_COPY_AUDIO = ['aac'];

async function describe(blob) {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  const video = await input.getPrimaryVideoTrack();
  if (!video) throw new Error('Uno de los clips no contiene vídeo.');
  const audio = await input.getPrimaryAudioTrack();
  const start = await input.getFirstTimestamp();
  const end = await input.computeDuration();
  return {
    input,
    video,
    audio,
    start,
    duration: Math.max(0.04, end - start),
    vConfig: await video.getDecoderConfig(),
    aConfig: audio ? await audio.getDecoderConfig() : null,
    rotation: await video.getRotation(),
  };
}

function sameBytes(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  const x = ArrayBuffer.isView(a) ? new Uint8Array(a.buffer, a.byteOffset, a.byteLength) : new Uint8Array(a);
  const y = ArrayBuffer.isView(b) ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength) : new Uint8Array(b);
  if (x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}

function canCopy(clips) {
  const f = clips[0];
  if (!f.vConfig || !MP4_COPY_VIDEO.includes(f.video.codec)) return false;
  if (f.audio && (!f.aConfig || !MP4_COPY_AUDIO.includes(f.audio.codec))) return false;
  return clips.every(
    (c) =>
      c.video.codec === f.video.codec &&
      c.video.codedWidth === f.video.codedWidth &&
      c.video.codedHeight === f.video.codedHeight &&
      c.rotation === f.rotation &&
      sameBytes(c.vConfig?.description, f.vConfig.description) &&
      !!c.audio === !!f.audio &&
      (!f.audio ||
        (c.audio.codec === f.audio.codec &&
          c.audio.sampleRate === f.audio.sampleRate &&
          c.audio.numberOfChannels === f.audio.numberOfChannels &&
          sameBytes(c.aConfig?.description, f.aConfig.description))),
  );
}

const even = (n) => Math.max(2, Math.round(n / 2) * 2);

const STANDARD_ASPECTS = [[9, 16], [16, 9], [1, 1], [3, 4], [4, 3], [4, 5]];
const near = (a, b) => Math.abs(a - b) / b < 0.03;

/**
 * Tamaño de salida: el lado corto es la resolución pedida. Si la proporción es casi estándar
 * (9:16, 16:9, 1:1…), se ajusta a la exacta: 4K vertical = 2160×3840.
 */
export function targetSize(srcW, srcH, resolution) {
  if (resolution === 'original' || !resolution) return { width: even(srcW), height: even(srcH) };
  const aspect = srcW / srcH;
  const std = STANDARD_ASPECTS.find(([a, b]) => near(aspect, a / b));
  if (std) {
    const [a, b] = std;
    return a <= b
      ? { width: even(resolution), height: even((resolution * b) / a) }
      : { width: even((resolution * a) / b), height: even(resolution) };
  }
  const scale = resolution / Math.min(srcW, srcH);
  return { width: even(srcW * scale), height: even(srcH * scale) };
}

// ---------------------------------------------------------------- destino

/**
 * Escribe en el almacenamiento privado del navegador (OPFS) si está disponible, para que un 4K largo
 * no tenga que caber en la memoria del móvil. Si no, se usa memoria.
 */
async function createTarget() {
  try {
    const root = await navigator.storage?.getDirectory?.();
    if (root && typeof FileSystemFileHandle !== 'undefined' && 'createWritable' in FileSystemFileHandle.prototype) {
      for await (const name of root.keys()) {
        if (name.startsWith('teleclip-export-')) await root.removeEntry(name).catch(() => {});
      }
      const handle = await root.getFileHandle(`teleclip-export-${Date.now()}.mp4`, { create: true });
      const writable = await handle.createWritable();
      return {
        target: new StreamTarget(writable, { chunked: true }),
        fastStart: false,
        result: () => handle.getFile(),
      };
    }
  } catch (err) {
    console.warn('OPFS no disponible, exporto en memoria', err);
  }
  const target = new BufferTarget();
  return {
    target,
    fastStart: 'in-memory',
    result: async () => new Blob([target.buffer], { type: 'video/mp4' }),
  };
}

async function done(dest, mode, width, height) {
  const file = await dest.result();
  return {
    blob: file.type === 'video/mp4' ? file : new Blob([file], { type: 'video/mp4' }),
    mime: 'video/mp4',
    ext: 'mp4',
    mode,
    width,
    height,
  };
}

// ---------------------------------------------------------------- ruta rápida

async function collect(track) {
  const packets = [];
  for await (const p of new EncodedPacketSink(track).packets()) packets.push(p);
  return packets;
}

async function copyJoin(clips, onProgress) {
  const first = clips[0];
  const dest = await createTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: dest.fastStart }), target: dest.target });
  const vSource = new EncodedVideoPacketSource(first.video.codec);
  output.addVideoTrack(vSource, { rotation: first.rotation });
  let aSource = null;
  if (first.audio) {
    aSource = new EncodedAudioPacketSource(first.audio.codec);
    output.addAudioTrack(aSource);
  }
  await output.start();

  const total = clips.reduce((s, c) => s + c.duration, 0);
  let offset = 0;
  let firstVideo = true;
  let firstAudio = true;
  for (const clip of clips) {
    const vp = await collect(clip.video);
    const ap = clip.audio ? await collect(clip.audio) : [];
    let i = 0;
    let j = 0;
    // Intercalamos audio y vídeo por marca de tiempo, respetando el orden de cada pista.
    while (i < vp.length || j < ap.length) {
      const takeAudio = j < ap.length && (i >= vp.length || ap[j].timestamp < vp[i].timestamp);
      const p = takeAudio ? ap[j++] : vp[i++];
      const shifted = p.clone({ timestamp: Math.max(0, p.timestamp - clip.start + offset) });
      if (takeAudio) {
        await aSource.add(shifted, firstAudio ? { decoderConfig: first.aConfig } : undefined);
        firstAudio = false;
      } else {
        await vSource.add(shifted, firstVideo ? { decoderConfig: first.vConfig } : undefined);
        firstVideo = false;
        onProgress?.(Math.min(1, (shifted.timestamp + 0.001) / total));
      }
    }
    offset += clip.duration;
  }
  await output.finalize();
  return done(dest, 'copia directa', even(first.video.displayWidth), even(first.video.displayHeight));
}

// ---------------------------------------------------------------- ruta general (reescalado)

/** Convierte un AudioBuffer al número de canales y frecuencia indicados. */
async function conform(buffer, channels, rate) {
  if (buffer.numberOfChannels === channels && buffer.sampleRate === rate) return buffer;
  const length = Math.max(1, Math.round(buffer.duration * rate));
  const ctx = new OfflineAudioContext(channels, length, rate);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(ctx.destination);
  src.start();
  return ctx.startRendering();
}

let aacReady = null;
/** Garantiza AAC: si el navegador no lo codifica (Firefox, algunos Chrome), registra el codificador WASM. */
function ensureAac() {
  aacReady ??= (async () => {
    if (await canEncodeAudio('aac')) return true;
    const { registerAacEncoder } = await import('../vendor/mediabunny-aac-encoder.min.mjs');
    registerAacEncoder();
    return canEncodeAudio('aac');
  })().catch((err) => {
    console.warn('Sin codificador AAC', err);
    return false;
  });
  return aacReady;
}

async function pickVideoCodec(width, height, bitrate) {
  // H.264 primero: es el MP4 que aceptan todas las redes y editores.
  for (const codec of ['avc', 'hevc', 'vp9', 'av1']) {
    if (await canEncodeVideo(codec, { width, height, bitrate })) return codec;
  }
  throw new Error(`Este dispositivo no puede codificar vídeo a ${width}×${height}. Prueba con una resolución menor.`);
}

async function reencodeJoin(clips, resolution, onProgress) {
  const first = clips[0];
  const { width, height } = targetSize(first.video.displayWidth, first.video.displayHeight, resolution);
  // ≈0,15 bits por píxel a 30 fps: ~9 Mbps en 1080p, ~37 Mbps en 4K.
  const bitrate = Math.round(width * height * 30 * 0.15);
  const vCodec = await pickVideoCodec(width, height, bitrate);
  const audioClips = clips.filter((c) => c.audio);
  let aCodec = null;
  if (audioClips.length) {
    if (await ensureAac()) aCodec = 'aac';
    else if (await canEncodeAudio('opus')) aCodec = 'opus';
  }

  const dest = await createTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: dest.fastStart }), target: dest.target });
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const vSource = new CanvasSource(canvas, { codec: vCodec, bitrate, keyFrameInterval: 2 });
  output.addVideoTrack(vSource);
  let aSource = null;
  if (aCodec) {
    aSource = new AudioSampleSource({ codec: aCodec, bitrate: QUALITY_HIGH });
    output.addAudioTrack(aSource);
  }
  await output.start();

  // Todo el audio sale con el mismo formato aunque los clips difieran (mono/estéreo, 44,1/48 kHz).
  const outRate = aCodec === 'opus' ? 48000 : audioClips[0]?.audio.sampleRate || 48000;
  const outChannels = Math.min(2, Math.max(1, ...audioClips.map((c) => c.audio.numberOfChannels)));

  const total = clips.reduce((s, c) => s + c.duration, 0);
  let offset = 0;
  let lastTs = -1;
  for (const clip of clips) {
    const videoJob = (async () => {
      // Frames a su tamaño original (ya rotados) y reescalado de alta calidad al tamaño final.
      const sink = new CanvasSink(clip.video, { poolSize: 2 });
      for await (const frame of sink.canvases()) {
        const src = frame.canvas;
        // Misma proporción (±3 %): llena el cuadro. Distinta: encaja con bandas negras sin recortar.
        const fill = near(src.width / src.height, width / height);
        const scale = (fill ? Math.max : Math.min)(width / src.width, height / src.height);
        const dw = src.width * scale;
        const dh = src.height * scale;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(src, (width - dw) / 2, (height - dh) / 2, dw, dh);
        // Las marcas de tiempo deben crecer siempre, también en el empalme entre clips.
        const ts = Math.max(0, lastTs + 1 / 240, frame.timestamp - clip.start + offset);
        lastTs = ts;
        await vSource.add(ts, frame.duration || 1 / 30);
        onProgress?.(Math.min(1, ts / total));
      }
    })();
    const audioJob = (async () => {
      if (!aSource || !clip.audio) return;
      for await (const { buffer, timestamp } of new AudioBufferSink(clip.audio).buffers()) {
        const normalized = await conform(buffer, outChannels, outRate);
        const ts = Math.max(0, timestamp - clip.start + offset);
        for (const sample of AudioSample.fromAudioBuffer(normalized, ts)) {
          await aSource.add(sample);
          sample.close();
        }
      }
    })();
    await Promise.all([videoJob, audioJob]);
    offset += clip.duration;
  }
  await output.finalize();
  const label = { avc: 'H.264', hevc: 'H.265', vp9: 'VP9', av1: 'AV1' }[vCodec];
  return done(dest, `${label}${aCodec ? ' + ' + aCodec.toUpperCase() : ''}`, width, height);
}

/**
 * @param {Blob[]} blobs clips en orden
 * @param {{ resolution?: 'original'|720|1080|1440|2160, onProgress?: (p:number)=>void }} options
 * @returns {Promise<{blob: Blob, mime: string, ext: string, mode: string, width: number, height: number}>}
 */
export async function joinClips(blobs, { resolution = 'original', onProgress } = {}) {
  if (!blobs.length) throw new Error('No hay clips que unir.');
  const clips = [];
  for (const b of blobs) clips.push(await describe(b));

  const f = clips[0].video;
  const size = targetSize(f.displayWidth, f.displayHeight, resolution);
  const sameSize = resolution === 'original' ||
    (size.width === even(f.displayWidth) && size.height === even(f.displayHeight));
  if (sameSize && canCopy(clips)) {
    try {
      return await copyJoin(clips, onProgress);
    } catch (err) {
      console.warn('Copia directa fallida, recodificando…', err);
    }
  }
  onProgress?.(0);
  return reencodeJoin(clips, resolution, onProgress);
}

// ================================================================ exportación con edición

/** ¿La edición no cambia nada respecto a unir los clips tal cual? (permite la copia directa) */
export function isPlainEdit(edit, timeline) {
  const plain = (p) => {
    const c = p.item;
    return c.kind === 'video' && !c.asset && c.in <= 0.01 && c.out >= p.src.analysis.duration - 0.01 && c.speed === 1 && c.volume === 1 &&
      c.look === 'natural' && !Object.values(c.adj).some(Boolean) && !c.flip && c.fit === 'cover' && !c.kf.length && !c.tr &&
      !c.x && !c.y && c.s === 1 && !c.r && c.o === 1 && Object.values(c.anim).every((a) => a === 'none');
  };
  return (
    timeline.pieces.length > 0 && timeline.pieces.every(plain) && !(edit.captions.on && timeline.chunks.length) && edit.zoom === 'off' &&
    edit.format === 'auto' && !edit.layers.length && !edit.audio.length && !edit.mainMuted && !edit.logo.assetId &&
    !edit.progress.on && !edit.voice.enhance && !edit.voice.gate && edit.voice.volume === 1 && !edit.cover.firstFrame
  );
}

async function openSource(cache, src) {
  if (!cache.has(src.id)) {
    const input = new Input({ source: new BlobSource(src.blob), formats: ALL_FORMATS });
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    cache.set(src.id, { input, video, audio, t0: src.analysis?.t0 ?? (await input.getFirstTimestamp()) });
  }
  return cache.get(src.id);
}

/** Fotograma de un vídeo en un instante (relativo a su inicio), como canvas. */
export async function frameAt(src, rel, cache = new Map()) {
  if (src.kind === 'image') return src.bitmap;
  const inp = await openSource(cache, src);
  if (!inp.video) return null;
  const sink = new CanvasSink(inp.video, { poolSize: 1 });
  const w = await sink.getCanvas(inp.t0 + Math.max(0, rel));
  return w?.canvas ?? null;
}

/** Miniaturas de un vídeo en los instantes pedidos (en orden). `onThumb(i, canvas)` */
export async function thumbsFor(src, times, height, onThumb, signal) {
  const inp = await openSource(new Map(), src);
  if (!inp.video || !(await inp.video.canDecode())) return;
  const k = height / inp.video.displayHeight;
  const sink = new CanvasSink(inp.video, { width: even(inp.video.displayWidth * k), height: even(height), fit: 'fill' });
  let i = 0;
  for await (const w of sink.canvasesAtTimestamps(times.map((t) => inp.t0 + t))) {
    if (signal?.aborted) return;
    if (w) await onThumb(i, w.canvas);
    i++;
  }
}

const asFrame = (img) => (img ? { img, w: img.width, h: img.height } : null);

/** Fotogramas de los vídeos superpuestos en `t`. */
async function pipAt(edit, sources, t, cache) {
  const pip = new Map();
  for (const l of edit.layers) {
    if (l.type !== 'video' || t < l.start || t >= l.end) continue;
    const src = sources.get(l.assetId);
    if (src) pip.set(l.id, asFrame(await frameAt(src, l.in + (t - l.start), cache)));
  }
  return pip;
}

/** Dibuja un instante cualquiera del vídeo editado. */
export async function renderStill(ctx, W, H, { timeline, edit, images, sources, t, cache = new Map() }) {
  await loadFonts();
  const piece = pieceAt(timeline, t);
  const frame = piece ? asFrame(await frameAt(piece.src, srcTime(piece, t), cache)) : null;
  drawFrame(ctx, W, H, { t, piece, frame, timeline, edit, images, pip: await pipAt(edit, sources, t, cache), fx: new Fx() });
}

/** Dibuja la portada: el fotograma elegido con su título (si lo hay). */
export async function renderCover(ctx, W, H, { timeline, edit, images, sources, cache }) {
  const t = Math.min(edit.cover.time ?? 0, Math.max(0, timeline.duration - 0.05));
  await renderStill(ctx, W, H, {
    timeline, images, sources, t, cache,
    edit: { ...edit, captions: { ...edit.captions, on: !edit.cover.title && edit.captions.on } },
  });
  const title = edit.cover.title?.trim();
  if (title) {
    const unit = Math.min(W, H);
    const px = Math.round(unit * 0.1);
    ctx.save();
    ctx.font = fontFor(edit.captions.font, px);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    // Partir el título en líneas.
    const words = title.toLocaleUpperCase('es').split(/\s+/);
    const lines = [];
    let line = '';
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > W * 0.86 && line) {
        lines.push(line);
        line = w;
      } else line = test;
    }
    lines.push(line);
    const lh = px * 1.15;
    lines.forEach((l, i) => {
      const y = H * 0.5 + (i - (lines.length - 1) / 2) * lh;
      ctx.lineWidth = px * 0.22;
      ctx.strokeStyle = 'rgba(0,0,0,.9)';
      ctx.strokeText(l, W / 2, y);
      ctx.fillStyle = i % 2 ? edit.captions.accent : '#fff';
      ctx.fillText(l, W / 2, y);
    });
    ctx.restore();
  }
}

/** Lee fotogramas de un vídeo en instantes crecientes, decodificando una sola vez cada uno. */
class FrameReader {
  constructor(src, times) {
    this.src = src;
    this.times = times;
    this.last = null;
  }

  async next(cache) {
    if (this.src.kind === 'image') return this.src.bitmap;
    if (!this.it) {
      const inp = await openSource(cache, this.src);
      if (!inp.video) return null;
      const t0 = inp.t0;
      const times = this.times;
      this.it = new CanvasSink(inp.video, { poolSize: 3 }).canvasesAtTimestamps((function* () { for (const t of times) yield t0 + t; })());
    }
    const { value, done: end } = await this.it.next();
    if (!end && value) this.last = value.canvas;
    return this.last;
  }

  async close() {
    await this.it?.return?.();
  }
}

/** Tamaño del vídeo final. */
export function exportDims(timeline, edit) {
  const a = timeline.pieces[0]?.src.analysis;
  return outputDims(a?.width || 1080, a?.height || 1920, edit.format, edit.resolution);
}

/** Audios de las pistas secundarias, decodificados y listos para mezclar. */
async function loadClips(edit, sources, cache, duration, signal) {
  const list = [
    ...edit.audio.map((a) => ({ ...a, speed: 1 })),
    ...edit.layers.filter((l) => l.type === 'video' && l.volume > 0).map((l) => ({ assetId: l.assetId, start: l.start, end: l.end, in: l.in, volume: l.volume })),
  ];
  const out = [];
  for (const c of list) {
    signal?.throwIfAborted();
    const src = sources.get(c.assetId);
    if (!src || !c.volume || c.start >= duration) continue;
    const inp = await openSource(cache, src);
    if (!inp.audio || !(await inp.audio.canDecode())) continue;
    const total = src.analysis?.duration ?? (await inp.input.computeDuration());
    const need = Math.min(c.end, duration) - c.start;
    // En bucle se decodifica desde el principio y se gira para empezar en `in`.
    if (c.loop && c.in + need > total) {
      const pcm = await decodeRange(inp.audio, inp.t0, 0, total);
      const k = Math.round(c.in * RATE) % pcm[0].length;
      out.push({ ...c, pcm: k ? pcm.map((x) => { const y = new Int16Array(x.length); y.set(x.subarray(k)); y.set(x.subarray(0, k), x.length - k); return y; }) : pcm });
    } else out.push({ ...c, loop: false, pcm: await decodeRange(inp.audio, inp.t0, c.in, Math.min(total, c.in + need)) });
  }
  return out;
}

/**
 * Exporta el vídeo final con toda la edición a MP4, a fotogramas por segundo constantes.
 * @param {{timeline, edit, images: Map, sources: Map, signal?: AbortSignal, onProgress?: (p:number)=>void}} o
 */
export async function exportEdited({ timeline, edit, images, sources, watermark = false, signal, onProgress }) {
  if (!timeline.pieces.length) throw new Error('No hay clips que exportar.');
  await loadFonts();
  const cache = new Map();
  const fps = edit.fps || 30;
  const { width, height } = exportDims(timeline, edit);
  const bitrate = Math.round(width * height * Math.max(30, fps) * 0.15);
  const vCodec = await pickVideoCodec(width, height, bitrate);
  const aCodec = (await ensureAac()) ? 'aac' : (await canEncodeAudio('opus')) ? 'opus' : null;
  const lead = edit.cover.firstFrame ? Math.round(0.25 * fps) / fps : 0;
  const clips = aCodec ? await loadClips(edit, sources, cache, timeline.duration, signal) : [];

  const dest = await createTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: dest.fastStart }), target: dest.target });
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { alpha: false });
  const vSource = new CanvasSource(canvas, { codec: vCodec, bitrate, keyFrameInterval: 2 });
  output.addVideoTrack(vSource, { frameRate: fps });
  let aSource = null;
  if (aCodec) {
    aSource = new AudioSampleSource({ codec: aCodec, bitrate: 192_000 });
    output.addAudioTrack(aSource);
  }
  await output.start();

  // Progreso conjunto: el audio y el vídeo se generan a la vez; manda el que vaya más atrasado.
  const progress = { audio: aSource ? 0 : 1, video: 0 };
  const report = () => onProgress?.(Math.min(progress.audio, progress.video));

  // Audio: mezcla por bloques de 1 s que van directos al codificador (memoria constante).
  const audioJob = (async () => {
    if (!aSource) return;
    await mixAudio({
      timeline, edit, clips, lead, signal,
      speech: speechOut(timeline),
      openAudio: async (src) => {
        const inp = await openSource(cache, src);
        return inp.audio && (await inp.audio.canDecode()) ? { audio: inp.audio, t0: inp.t0 } : null;
      },
      onBlock: async (L, R, frame) => {
        const data = new Float32Array(L.length * 2);
        data.set(L, 0);
        data.set(R, L.length);
        const sample = new AudioSample({ data, format: 'f32-planar', numberOfChannels: 2, sampleRate: RATE, timestamp: frame / RATE });
        await aSource.add(sample);
        sample.close();
      },
      onProgress: (p) => {
        progress.audio = p;
        report();
      },
    });
    aSource.close();
  })();

  const videoJob = (async () => {
    if (lead) {
      await renderCover(ctx, width, height, { timeline, edit, images, sources, cache });
      await vSource.add(0, lead);
    }
    const fx = new Fx(4096);
    const total = Math.max(1, Math.round(timeline.duration * fps));
    const at = (n) => (n + 0.001) / fps;
    // Qué fotogramas de salida toca cada clip y cada vídeo superpuesto.
    const framesIn = (a, b) => {
      const list = [];
      for (let n = Math.max(0, Math.ceil(a * fps - 0.001)); n < total && at(n) < b; n++) list.push(at(n));
      return list;
    };
    const pips = new Map();
    for (const l of edit.layers) {
      const src = l.type === 'video' && sources.get(l.assetId);
      if (src) pips.set(l.id, new FrameReader(src, framesIn(l.start, l.end).map((t) => l.in + (t - l.start))));
    }
    let frozen = null;
    let piece = null;
    let reader = null;
    let lastImg = null;
    for (let n = 0; n < total; n++) {
      signal?.throwIfAborted();
      const t = at(n);
      const p = pieceAt(timeline, t);
      if (p !== piece) {
        // El último fotograma del clip anterior queda congelado para la transición.
        frozen = null;
        if (piece && p.item.tr && lastImg) {
          const cv = new OffscreenCanvas(lastImg.width, lastImg.height);
          cv.getContext('2d').drawImage(lastImg, 0, 0);
          frozen = { ...asFrame(cv), piece };
        }
        await reader?.close();
        piece = p;
        reader = new FrameReader(p.src, framesIn(p.outStart, p.outEnd).map((x) => Math.min(p.srcEnd - 0.001, srcTime(p, x))));
      }
      lastImg = await reader.next(cache);
      const pip = new Map();
      for (const l of edit.layers) if (pips.has(l.id) && t >= l.start && t < l.end) pip.set(l.id, asFrame(await pips.get(l.id).next(cache)));
      drawFrame(ctx, width, height, { t, piece, frame: asFrame(lastImg), frozen, pip, timeline, edit, images, fx, watermark });
      await vSource.add(lead + n / fps, 1 / fps);
      progress.video = (n + 1) / total;
      report();
    }
    for (const r of [reader, ...pips.values()]) await r?.close();
    vSource.close();
  })();

  try {
    await Promise.all([videoJob, audioJob]);
  } catch (err) {
    await output.cancel().catch(() => {});
    await Promise.allSettled([videoJob, audioJob]);
    throw err;
  }
  await output.finalize();
  const label = { avc: 'H.264', hevc: 'H.265', vp9: 'VP9', av1: 'AV1' }[vCodec];
  return done(dest, `${label}${aCodec ? ' + ' + aCodec.toUpperCase() : ''} · ${fps} fps`, width, height);
}
