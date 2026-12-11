// Mezcla del audio final en bloques de 1 s, en orden y en un solo recorrido.
// Antes se usaba OfflineAudioContext con un nodo por cada trocito decodificado (~50 por segundo):
// su coste crecía mucho más que la duración y un vídeo de varios minutos no terminaba nunca.
// Aquí cada bloque se procesa (EQ, compresor, puerta, música con atenuación) y se entrega al
// codificador al momento: tiempo proporcional a la duración y memoria constante.

import { AudioBufferSink } from 'mediabunny';

export const RATE = 48000;
const BLOCK = RATE; // 1 s

// ---------------------------------------------------------------- filtros (RBJ «Audio EQ Cookbook»)

class Biquad {
  constructor(type, freq, q, gainDb = 0) {
    const A = 10 ** (gainDb / 40);
    const w = (2 * Math.PI * freq) / RATE;
    const cos = Math.cos(w);
    const sin = Math.sin(w);
    const alpha = sin / (2 * q);
    let b0, b1, b2, a0, a1, a2;
    if (type === 'highpass') {
      b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2;
      a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
    } else if (type === 'peaking') {
      b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A;
      a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A;
    } else {
      // highshelf
      const s = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 + (A - 1) * cos + s); b1 = -2 * A * (A - 1 + (A + 1) * cos); b2 = A * (A + 1 + (A - 1) * cos - s);
      a0 = A + 1 - (A - 1) * cos + s; a1 = 2 * (A - 1 - (A + 1) * cos); a2 = A + 1 - (A - 1) * cos - s;
    }
    this.c = [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
    this.z = [new Float64Array(2), new Float64Array(2)]; // estado por canal
  }

  run(ch, x, n) {
    const [b0, b1, b2, a1, a2] = this.c;
    const z = this.z[ch];
    let z1 = z[0];
    let z2 = z[1];
    for (let i = 0; i < n; i++) {
      const v = x[i];
      const y = b0 * v + z1;
      z1 = b1 * v - a1 * y + z2;
      z2 = b2 * v - a2 * y;
      x[i] = y;
    }
    z[0] = z1;
    z[1] = z2;
  }
}

/** Compresor estéreo enlazado con rodilla suave. */
class Compressor {
  constructor({ threshold = -26, ratio = 3.5, knee = 6, attack = 0.005, release = 0.18, makeup = 1.5 } = {}) {
    Object.assign(this, { threshold, ratio, knee, makeup });
    this.att = Math.exp(-1 / (attack * RATE));
    this.rel = Math.exp(-1 / (release * RATE));
    this.env = 0;
  }

  run(L, R, n) {
    const { threshold: thr, ratio, knee, att, rel, makeup } = this;
    const slope = 1 / ratio - 1;
    let env = this.env;
    let gain = 1;
    for (let i = 0; i < n; i++) {
      const x = Math.max(Math.abs(L[i]), Math.abs(R[i]));
      env = x > env ? att * env + (1 - att) * x : rel * env + (1 - rel) * x;
      // La ganancia se recalcula cada 16 muestras (sobra precisión y ahorra logaritmos).
      if ((i & 15) === 0) {
        const over = 20 * Math.log10(env + 1e-9) - thr;
        let gr = 0;
        if (over >= knee / 2) gr = slope * over;
        else if (over > -knee / 2) gr = (slope * (over + knee / 2) ** 2) / (2 * knee);
        gain = 10 ** (gr / 20) * makeup;
      }
      L[i] *= gain;
      R[i] *= gain;
    }
    this.env = env;
  }
}

/** Ganancia suavizada hacia un objetivo que cambia con el tiempo (puerta, atenuación de la música). */
class Smoother {
  constructor(initial, upSec, downSec) {
    this.v = initial;
    this.up = 1 - Math.exp(-1 / (upSec * RATE));
    this.down = 1 - Math.exp(-1 / (downSec * RATE));
  }

  step(target) {
    this.v += (target - this.v) * (target > this.v ? this.up : this.down);
    return this.v;
  }
}

/** ¿Está el segundo `t` dentro de algún tramo? (los tramos van ordenados; se recorre con un cursor) */
class IntervalCursor {
  constructor(intervals) {
    this.iv = intervals;
    this.i = 0;
  }

  inside(t) {
    const iv = this.iv;
    while (this.i < iv.length && iv[this.i][1] < t) this.i++;
    return this.i < iv.length && iv[this.i][0] <= t;
  }
}

// ---------------------------------------------------------------- remuestreo continuo

class Resampler {
  constructor(srcRate) {
    this.ratio = srcRate / RATE;
    this.p = 0; // posición en la entrada (puede ser negativa: entre la muestra anterior y la actual)
    this.prev = [0, 0];
  }

  /** @returns {[Float32Array, Float32Array]} */
  run(L, R) {
    const n = L.length;
    if (this.ratio === 1) return [L, R];
    const max = Math.max(0, Math.ceil((n - this.p) / this.ratio) + 1);
    const oL = new Float32Array(max);
    const oR = new Float32Array(max);
    let k = 0;
    let p = this.p;
    while (p + 1 < n) {
      const i = Math.floor(p);
      const f = p - i;
      const l0 = i < 0 ? this.prev[0] : L[i];
      const r0 = i < 0 ? this.prev[1] : R[i];
      oL[k] = l0 + (L[i + 1] - l0) * f;
      oR[k] = r0 + (R[i + 1] - r0) * f;
      k++;
      p += this.ratio;
    }
    this.p = p - n;
    this.prev = [L[n - 1], R[n - 1]];
    return [oL.subarray(0, k), oR.subarray(0, k)];
  }
}

// ---------------------------------------------------------------- mezcla

/**
 * @param {object} o
 * @param {object} o.timeline línea de tiempo (pieces con take, srcStart, srcEnd, outStart, outEnd)
 * @param {object} o.edit edición (voice, music)
 * @param {Blob|null} o.musicBlob
 * @param {number} o.lead segundos de silencio al principio (portada)
 * @param {number[][]} o.speech tramos con voz en tiempo de salida (sin contar `lead`)
 * @param {(take:object)=>Promise<{audio:any, t0:number}>} o.openAudio
 * @param {(L:Float32Array, R:Float32Array, frame:number)=>Promise<void>} o.onBlock recibe cada bloque terminado
 * @param {(p:number)=>void} [o.onProgress]
 */
export async function mixAudio({ timeline, edit, musicBlob, lead, speech, openAudio, onBlock, onProgress }) {
  const total = timeline.duration + lead;
  const totalFrames = Math.max(1, Math.round(total * RATE));
  const speechAbs = speech.map(([a, b]) => [a + lead, b + lead]);

  // Cadena de voz (con estado entre bloques)
  const enhance = edit.voice.enhance;
  const filters = enhance
    ? [new Biquad('highpass', 85, 0.707), new Biquad('peaking', 300, 1, -2.5), new Biquad('peaking', 3200, 0.9, 3), new Biquad('highshelf', 9000, 0.707, 2)]
    : [];
  const comp = enhance ? new Compressor() : null;
  const gate = edit.voice.gate ? new Smoother(0.18, 0.012, 0.08) : null;
  const gateCursor = new IntervalCursor(speechAbs.map(([a, b]) => [a - 0.04, b + 0.08]));

  // Música (decodificada a 48 kHz) con atenuación cuando hablas y fundido al final.
  let music = null;
  if (musicBlob) {
    const ac = new OfflineAudioContext(2, 1, RATE);
    const buf = await ac.decodeAudioData(await musicBlob.arrayBuffer());
    music = [buf.getChannelData(0), buf.numberOfChannels > 1 ? buf.getChannelData(1) : buf.getChannelData(0)];
  }
  const base = edit.music.volume;
  const merged = [];
  for (const [a, b] of speechAbs) {
    const last = merged[merged.length - 1];
    if (last && a - last[1] < 0.5) last[1] = b;
    else merged.push([a, b]);
  }
  const duckCursor = new IntervalCursor(merged.map(([a, b]) => [a - 0.15, b + 0.2]));
  const duck = new Smoother(base, 0.3, 0.07);
  const fadeOut = Math.min(1.5, total / 3);

  const vol = edit.voice.volume;
  const L = new Float32Array(BLOCK);
  const R = new Float32Array(BLOCK);
  let fill = 0; // muestras en el bloque actual
  let blockStart = 0; // fotograma absoluto del inicio del bloque
  let written = 0; // fotogramas escritos en total

  async function flush() {
    const n = fill;
    if (!n) return;
    const l = L.subarray(0, n);
    const r = R.subarray(0, n);
    if (vol !== 1) for (let i = 0; i < n; i++) { l[i] *= vol; r[i] *= vol; }
    for (const f of filters) { f.run(0, l, n); f.run(1, r, n); }
    comp?.run(l, r, n);
    for (let i = 0; i < n; i++) {
      const t = (blockStart + i) / RATE;
      let g = 1;
      if (gate) g = gate.step(gateCursor.inside(t) ? 1 : 0.18);
      let vl = l[i] * g;
      let vr = r[i] * g;
      if (music) {
        const m = edit.music.duck ? duck.step(duckCursor.inside(t) ? base * 0.3 : base) : base;
        const fo = t > total - fadeOut ? Math.max(0, (total - t) / fadeOut) : 1;
        const idx = (blockStart + i) % music[0].length;
        vl += music[0][idx] * m * fo;
        vr += music[1][idx] * m * fo;
      }
      // Un poco de margen bajo 0 dB: el códec AAC puede pasarse ligeramente al comprimir.
      l[i] = vl > 0.95 ? 0.95 : vl < -0.95 ? -0.95 : vl;
      r[i] = vr > 0.95 ? 0.95 : vr < -0.95 ? -0.95 : vr;
    }
    // Se entregan copias: el búfer del bloque se reutiliza.
    await onBlock(l.slice(), r.slice(), blockStart);
    blockStart += n;
    fill = 0;
    onProgress?.(Math.min(1, blockStart / totalFrames));
    // Dejar respirar a la interfaz entre bloques.
    await new Promise((res) => setTimeout(res, 0));
  }

  /** Añade muestras al final (o silencio si `srcL` es null) hasta `count` fotogramas. */
  async function append(srcL, srcR, count) {
    let off = 0;
    while (off < count) {
      const take = Math.min(count - off, BLOCK - fill);
      if (srcL) {
        L.set(srcL.subarray(off, off + take), fill);
        R.set(srcR.subarray(off, off + take), fill);
      } else {
        L.fill(0, fill, fill + take);
        R.fill(0, fill, fill + take);
      }
      fill += take;
      off += take;
      written += take;
      if (fill === BLOCK) await flush();
    }
  }

  const padTo = (frame) => (frame > written ? append(null, null, frame - written) : null);

  for (const piece of timeline.pieces) {
    const startF = Math.round((lead + piece.outStart) * RATE);
    const endF = Math.round((lead + piece.outEnd) * RATE);
    await padTo(startF);
    const src = await openAudio(piece.take);
    if (src?.audio) {
      const fadeF = Math.min(Math.round(0.008 * RATE), Math.floor((endF - startF) / 4));
      let resampler = null;
      let first = true;
      for await (const { buffer, timestamp } of new AudioBufferSink(src.audio).buffers(src.t0 + piece.srcStart, src.t0 + piece.srcEnd)) {
        if (written >= endF) break;
        const sr = buffer.sampleRate;
        resampler ??= new Resampler(sr);
        const rel = timestamp - src.t0;
        const from = Math.max(0, Math.round((piece.srcStart - rel) * sr));
        const to = Math.min(buffer.length, Math.round((piece.srcEnd - rel) * sr));
        if (to <= from) continue;
        if (first) {
          // Si el audio empieza algo más tarde que el trozo, se rellena con silencio.
          await padTo(startF + Math.max(0, Math.round((rel + from / sr - piece.srcStart) * RATE)));
          first = false;
        }
        const c0 = buffer.getChannelData(0).subarray(from, to);
        const c1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1).subarray(from, to) : c0;
        let [oL, oR] = resampler.run(c0, c1);
        let n = Math.min(oL.length, endF - written);
        if (n <= 0) break;
        if (oL === c0 || oR === c1) {
          oL = oL.slice(0, n);
          oR = oR.slice(0, n);
        }
        // Fundidos de 8 ms en los bordes del trozo (sin chasquidos en los cortes).
        for (let i = 0; i < n; i++) {
          const fpos = written + i;
          const kIn = (fpos - startF) / fadeF;
          const kOut = (endF - fpos) / fadeF;
          const k = Math.min(1, kIn, kOut);
          if (k < 1) {
            oL[i] *= Math.max(0, k);
            oR[i] *= Math.max(0, k);
          }
        }
        await append(oL, oR, n);
      }
    }
    await padTo(endF);
  }
  await padTo(totalFrames);
  await flush();
}
