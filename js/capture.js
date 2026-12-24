// Graba la cámara de tres maneras y devuelve siempre lo mismo:
//  · directa: la señal de la cámara tal cual (sin efectos), con el codificador del móvil. La más nítida.
//  · rápida: los fotogramas ya procesados van al codificador por hardware (WebCodecs).
//  · compatible: MediaRecorder sobre el canvas.

/** ¿Se puede grabar la cámara sin pasar por el canvas? Solo sin efectos y si ya llega en el formato pedido. */
export function canDirect(camera, { effects, framing, width, height }) {
  if (!camera.stream || effects || framing !== 'fill') return false;
  const n = camera.nativeSize();
  return !!(n.width && n.height) && Math.abs(n.width / n.height - width / height) < 0.03;
}

/**
 * @param {{camera, direct:boolean, engine:'compat'|'fast', mime:string, fps:number, width:number, height:number,
 *   bitrate:number, audioBitrate:number, journal:(type:string)=>object}} o
 * @returns {Promise<{mode:string, stop():void, done:Promise<{blob:Blob, type:string, journal:object}>}>}
 *   `done` también se cumple si la grabación se corta sola, con lo que haya.
 */
export async function startCapture(o) {
  const { camera, direct } = o;
  if (!direct && o.engine === 'fast') {
    const fast = await startFast(o).catch((err) => console.warn('Motor rápido no disponible, uso el compatible', err));
    if (fast) return fast;
  }
  const stream = direct ? camera.directStream() : camera.recordStream();
  const rec = new MediaRecorder(stream, {
    ...(o.mime ? { mimeType: o.mime } : {}), videoBitsPerSecond: o.bitrate, audioBitsPerSecond: o.audioBitrate,
  });
  const type = rec.mimeType || o.mime || 'video/webm';
  const journal = o.journal(type);
  const chunks = [];
  rec.ondataavailable = (e) => {
    if (!e.data.size) return;
    chunks.push(e.data);
    journal.add(e.data);
  };
  const done = new Promise((resolve) => {
    rec.onstop = () => {
      if (!direct) camera.releaseStream(stream);
      resolve({ blob: new Blob(chunks, { type }), type, journal });
    };
  });
  rec.start(1000);
  return { mode: direct ? 'direct' : 'compat', stop: () => rec.state !== 'inactive' && rec.stop(), done };
}

async function startFast({ camera, fps, width, height, bitrate, audioBitrate, journal }) {
  const { liveSupported, startLive } = await import('../subti/js/liverec.js');
  if (!(await liveSupported(width, height, bitrate))) return null;
  const type = 'video/mp4';
  const log = journal(type);
  const parts = [];
  let live;
  try {
    live = await startLive({
      canvas: camera.canvas, audioTrack: camera.audioTrack, fps, bitrate, audioBitrate,
      onData: (b) => {
        parts.push(b);
        log.add(b);
      },
    });
  } catch (err) {
    log.done();
    throw err;
  }
  camera.onFrame = (when) => live.frame(when);
  let stopping = false;
  let resolve;
  const done = new Promise((r) => (resolve = r));
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    camera.onFrame = null;
    let blob;
    try {
      blob = await live.stop();
    } catch (err) {
      console.error('El vídeo no se cerró bien: se usa lo ya escrito', err);
      blob = new Blob(parts, { type });
    }
    resolve({ blob, type, journal: log });
  };
  live.failed.catch((e) => e).then(stop);
  return { mode: 'fast', stop, done };
}
