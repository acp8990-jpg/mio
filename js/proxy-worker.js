// Hace la copia ligera de un vídeo en un hilo aparte: 960 px de lado largo, 30 fps como mucho y un fotograma
// clave cada medio segundo, para que saltar a cualquier punto sea casi inmediato. El audio se copia tal cual.
// La exportación nunca usa esta copia: siempre lee el original.

import {
  Input, Output, BlobSource, BufferTarget, ALL_FORMATS, Mp4OutputFormat, CanvasSink, CanvasSource, EncodedPacketSink,
  EncodedAudioPacketSource, canEncodeVideo,
} from '../vendor/mediabunny.min.mjs';

const SIDE = 960;
const FPS = 30;
const BITRATE = 2e6;
const MAX_MIN = 12; // la copia se monta en memoria: unos 15 MB por minuto
const even = (n) => Math.max(2, Math.round(n / 2) * 2);

let held = false;
let wake = null;
const ready = () => (held ? new Promise((r) => (wake = r)) : null);

self.onmessage = ({ data }) => {
  if (data.type === 'hold') held = true;
  else if (data.type === 'go') {
    held = false;
    wake?.();
    wake = null;
  } else if (data.type === 'make') {
    make(data).then(
      (blob) => self.postMessage({ id: data.id, blob }),
      (err) => self.postMessage({ id: data.id, error: String(err?.message || err) }),
    );
  }
};

/** ¿Le cuesta al móvil? Imagen grande, muchos fotogramas o pocos fotogramas clave (saltar es lento). */
async function heavy(video) {
  if (Math.max(video.displayWidth, video.displayHeight) > 1300) return true;
  const stats = await video.computePacketStats(120);
  if (stats.averagePacketRate > 35) return true;
  const sink = new EncodedPacketSink(video);
  const first = await sink.getFirstPacket();
  const next = first && (await sink.getNextKeyPacket(first));
  const gap = next ? next.timestamp - first.timestamp : (await video.computeDuration()) - (first?.timestamp || 0);
  return gap > 1.6;
}

async function make({ blob, t0 }) {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  const video = await input.getPrimaryVideoTrack();
  if (!video || !(await video.canDecode()) || !(await heavy(video))) return null;
  if ((await input.computeDuration()) - t0 > MAX_MIN * 60) return null;
  const audio = await input.getPrimaryAudioTrack();
  if (audio && !['aac', 'opus', 'mp3'].includes(audio.codec)) return null;
  const k = Math.min(1, SIDE / Math.max(video.displayWidth, video.displayHeight));
  const width = even(video.displayWidth * k);
  const height = even(video.displayHeight * k);
  if (!(await canEncodeVideo('avc', { width, height, bitrate: BITRATE }))) return null;

  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target });
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { alpha: false });
  const vs = new CanvasSource(canvas, { codec: 'avc', bitrate: BITRATE, keyFrameInterval: 0.5 });
  output.addVideoTrack(vs);
  const as = audio && new EncodedAudioPacketSource(audio.codec);
  if (as) output.addAudioTrack(as);
  await output.start();

  const packets = audio ? new EncodedPacketSink(audio) : null;
  const decoderConfig = audio ? await audio.getDecoderConfig() : null;
  let packet = packets ? await packets.getFirstPacket() : null;
  // El audio va avanzando a la vez que el vídeo, para no tener que guardar nada en memoria.
  const audioUntil = async (t) => {
    while (packet && packet.timestamp - t0 <= t) {
      const at = packet.timestamp - t0;
      if (at >= 0) await as.add(packet.clone({ timestamp: at }), { decoderConfig });
      packet = await packets.getNextPacket(packet);
    }
  };

  const sink = new CanvasSink(video, { width, height, fit: 'fill', poolSize: 2 });
  let next = 0;
  for await (const f of sink.canvases()) {
    await ready();
    const at = Math.max(0, f.timestamp - t0);
    if (at + 0.004 < next) continue; // más de 30 fps: se salta alguno
    next = Math.max(next + 1 / FPS, at);
    ctx.drawImage(f.canvas, 0, 0);
    await audioUntil(at + 0.5);
    await vs.add(at, Math.max(f.duration || 0, 1 / FPS));
  }
  await audioUntil(Infinity);
  await output.finalize();
  return new Blob([target.buffer], { type: 'video/mp4' });
}
