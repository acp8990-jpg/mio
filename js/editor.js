// Editor multipista: vista previa con manipulación directa, línea de tiempo por capas (tracks.js), barra de
// herramientas que cambia según lo seleccionado y paneles que suben desde abajo.

import { STYLES } from '../subti/js/captions.js';
import { prefs, setPrefs } from '../subti/js/db.js';
import { limited, FREE_STYLES, FREE_MAX } from './pro.js';
import { analyzeTake } from './timeline.js';
import {
  buildTimeline, migrate, isModern, normalize, syncTakes, relinkLayers, splitClip, splitLayer, splitAudio, splitSilences, autoRange,
  newClip, newLayer, newAudio, freeLane, packLanes, clipDur, srcTime, pieceAt, poseAt, setPose, toggleKf, kfNear, editPhrase,
  History, MIN_DUR, STILL_DUR, lastRound,
} from './model.js';
import { spokenTokens, findPauses, findFillers, findRepeats, cutTokens } from './words.js';
import { Player } from './player.js';
import { Tracks } from './tracks.js';
import {
  drawCaptions, isAnimated, LOOKS, ANIMS_IN, ANIMS_LOOP, TRANSITIONS, FONT_LABELS, fontFor, loadFonts, layerSize, layersAt, isVisual, baseScale, Fx,
} from './render.js';
import { Proxies } from './proxies.js';
import { icon, h } from './icons.js';
import { SFX, makeSfx } from './sfx.js';
import { putTake, putAsset, getAsset, deleteAsset, assetsFor, uid } from './storage.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const haptic = (ms = 8) => navigator.vibrate?.(ms);
const num = (v, d = 1) => v.toFixed(d).replace('.', ',');

const EMOJIS = '😂 😍 🤯 😎 🥳 😱 🤔 😴 😭 😡 🥹 🤩 🔥 ⭐ ✨ 💥 💯 ❤️ 💔 👍 👎 👏 🙏 💪 👉 👈 👆 👇 👀 🧠 ✅ ❌ ⚠️ ❓ ❗ 💡 🎯 🚀 💰 💸 📈 📉 🏆 🎁 🎉 📌 📍 📱 💻 🎬 🎤 🎵 ☕ 🍷 🍕 🌍 ☀️ 🌙 ⚡ ⏰ ➡️ ⬇️ 🔴 🟢'.split(' ');
const CAPTION_LANGS = { es: 'Español', en: 'English', pt: 'Português', fr: 'Français', it: 'Italiano', de: 'Deutsch', ca: 'Català', gl: 'Galego', eu: 'Euskara' };
const COLORS = ['#ffffff', '#000000', '#ff3b5c', '#ff7a3d', '#ffd400', '#3dff8b', '#20d5ec', '#4d7cff', '#8b5cff', '#ff4dc4', '#8c8c96', '#7a4a2b'];
const TEXT_STYLES = [
  { color: '#ffffff', stroke: '#000000', bg: '' }, { color: '#ffd400', stroke: '#000000', bg: '' }, { color: '#ffffff', stroke: '', bg: '', shadow: true },
  { color: '#ffffff', stroke: '', bg: 'rgba(0,0,0,.65)' }, { color: '#000000', stroke: '', bg: '#ffffff' }, { color: '#000000', stroke: '', bg: '#ffd400' },
  { color: '#ffffff', stroke: '', bg: '#ff3b5c' }, { color: '#ffffff', stroke: '', bg: '#4d7cff' }, { color: '#20d5ec', stroke: '#04303a', bg: '' },
  { color: '#ff4dc4', stroke: '#ffffff', bg: '' },
];
const ADJUST = {
  exposure: ['Exposición', -1.5, 1.5], brightness: ['Brillo', -1, 1], contrast: ['Contraste', -1, 1], saturation: ['Saturación', -1, 1], vibrance: ['Intensidad', -1, 1],
  temperature: ['Temperatura', -1, 1], tint: ['Tinte', -1, 1], highlights: ['Luces', -1, 1], shadows: ['Sombras', -1, 1], sharpness: ['Nitidez', 0, 1], smoothing: ['Suavizar piel', 0, 1], vignette: ['Viñeta', 0, 1],
};
const FORMATS = { auto: ['Original', 0], '9:16': ['TikTok · Reels', 9 / 16], '4:5': ['Instagram', 4 / 5], '1:1': ['Cuadrado', 1], '16:9': ['YouTube', 16 / 9] };

export function createEditor(app) {
  let edit = normalize({});
  let timeline = { pieces: [], chunks: [], duration: 0 };
  let sel = null; // { type: 'clip'|'layer'|'audio'|'caption', id }
  let visible = false;
  let exporting = null;
  let loadId = 0;
  const sources = new Map(); // tomas y archivos por id
  const images = new Map(); // assetId -> ImageBitmap
  const history = new History();
  const analyzing = new Map();
  const view = $('view-clips');
  const fmt = (s) => {
    const t = Math.max(0, s || 0);
    return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  };
  const fmtd = (s) => `${fmt(s)},${Math.floor(((s || 0) % 1) * 10)}`;

  const player = new Player($('edCanvas'), {
    onTime: (t) => {
      tracks.setTime(t);
      syncTime(t);
    },
    onState: (on) => {
      $('edPlay').innerHTML = icon(on ? 'pause' : 'play');
      $('edPlay').setAttribute('aria-label', on ? 'Pausar' : 'Reproducir');
      drawBox();
    },
  });

  const tracks = new Tracks($('edTracks'), {
    busy: () => player.playing || !!exporting,
    onTouch: () => player.pause(),
    onSeek: (t) => player.seek(t),
    onSelect: (s) => select(s),
    onButton: (kind, id) => {
      if (kind === 'add') pickMedia('main');
      else if (kind === 'transition') openTransition(id);
      else if (kind === 'mute') change(() => (edit.mainMuted = !edit.mainMuted));
      else if (kind === 'cover') panels.cover();
      else if (kind === 'audio') panels.audio();
      else if (kind === 'text') addText();
    },
    onTrim,
    onMove,
    onReorder: (id, index) => {
      const i = edit.main.findIndex((c) => c.id === id);
      if (index === i || index === i + 1) return;
      change(() => {
        const [c] = edit.main.splice(i, 1);
        edit.main.splice(index > i ? index - 1 : index, 0, c);
      }, { main: true });
    },
  });

  player.thumb = (src, t) => tracks.thumbs.at(src, t);

  // Copias ligeras de los vídeos pesados, para que editar vaya fluido. La exportación usa siempre el original.
  const lightId = (id) => `px:${id}`;
  const proxies = new Proxies({
    hold: () => player.playing || !!exporting || !!tracks.g || tracks.thumbs.running || !$('edBusy').hidden,
    onReady: async (src, blob) => {
      if (sources.get(src.id) !== src) return;
      src.light = blob;
      player.sourceChanged(src.id);
      await putAsset({ id: lightId(src.id), projectId: project().id, kind: 'proxy', blob }).catch((err) => console.warn('Copia ligera sin guardar', err));
    },
  });

  // ================================================================ estado y cambios

  const project = () => app.getProject();

  function save() {
    const p = project();
    p.edit = edit;
    p.duration = timeline.duration;
    app.saveProject();
  }

  /** Reconstruye la línea de tiempo y refresca todo lo que se ve. `main`: las capas siguen a sus clips. */
  function refresh({ main = false, before = timeline } = {}) {
    timeline = buildTimeline(edit, sources);
    if (main) relinkLayers(edit, before, timeline);
    if (sel && !selected()) sel = null;
    player.solid = sel?.id;
    player.load(timeline, edit, images, sources);
    tracks.set({ edit, timeline, sources, images });
    for (const p of timeline.pieces) proxies.want(p.src);
    for (const l of edit.layers) if (l.type === 'video' && sources.has(l.assetId)) proxies.want(sources.get(l.assetId));
    tracks.sel = sel;
    $('edEmpty').hidden = timeline.pieces.length > 0;
    $('edExportTop').disabled = !timeline.pieces.length;
    syncTime(player.t);
    renderTools();
    drawBox();
  }

  /** Aplica un cambio, lo guarda y lo apunta para deshacer. */
  function change(fn, opts) {
    const r = fn();
    refresh(opts);
    commit();
    return r;
  }

  /** Cambio en vivo (deslizadores): se ve ya, pero solo se apunta al soltar con commit(). */
  function live(fn, opts) {
    fn();
    refresh(opts);
  }

  function commit() {
    if (history.commit(edit)) save();
    $('edUndo').disabled = !history.past.length;
    $('edRedo').disabled = !history.future.length;
  }

  function travel(next) {
    if (!next) return;
    edit = next;
    closeSheet();
    refresh();
    save();
    $('edUndo').disabled = !history.past.length;
    $('edRedo').disabled = !history.future.length;
  }

  /** Elemento seleccionado: el trozo de la línea de tiempo (clips) o el propio objeto (capas y audio). */
  function selected() {
    if (!sel) return null;
    if (sel.type === 'clip') return timeline.pieces.find((p) => p.item.id === sel.id) || null;
    if (sel.type === 'caption') return edit.captions.on ? timeline.chunks[sel.id] || null : null;
    return (sel.type === 'audio' ? edit.audio : edit.layers).find((x) => x.id === sel.id) || null;
  }
  const selItem = () => (sel?.type === 'clip' ? selected()?.item : sel?.type === 'layer' ? selected() : null);
  /** Tiempo propio del elemento seleccionado (para fotogramas clave). */
  const localT = () => (sel.type === 'clip' ? srcTime(selected(), player.t) : clamp(player.t - selected().start, 0, selected().end - selected().start));
  const inRange = () => {
    const s = selected();
    if (!s) return false;
    return sel.type === 'clip' ? player.t >= s.outStart - 0.001 && player.t <= s.outEnd + 0.001 : player.t >= s.start && player.t < s.end;
  };

  function select(s, { seek = true } = {}) {
    sel = s;
    closeSheet();
    const o = selected();
    if (o && seek && s.type !== 'audio' && !inRange()) player.seek(s.type === 'clip' ? (player.t < o.outStart ? o.outStart + 0.001 : o.outEnd - 0.03) : o.start + 0.001);
    if (s) haptic(5);
    player.solid = s?.id;
    player.redraw();
    tracks.select(s);
    renderTools();
    drawBox();
  }

  function syncTime(t) {
    $('edTime').innerHTML = `<b>${fmt(t)}</b> / ${fmt(timeline.duration)}`;
    const it = selItem();
    const kf = $('edKey');
    kf.disabled = !it || !inRange();
    kf.classList.toggle('on', !!it && inRange() && kfNear(it, localT()) >= 0);
    sheet?.onTime?.(t);
    drawBox();
  }

  // ================================================================ archivos y análisis

  function analyzeOnce(key, blob, store) {
    if (!analyzing.has(key)) {
      analyzing.set(key, (async () => {
        try {
          return await store(await analyzeTake(blob));
        } finally {
          analyzing.delete(key);
        }
      })());
    }
    return analyzing.get(key);
  }

  async function ensureTake(t) {
    if (t.analysis?.peaks) return;
    await analyzeOnce(t.id, t.blob, async (a) => {
      t.analysis = a;
      if (!t.deleted) await putTake(t);
    }).catch((err) => {
      console.error('Análisis fallido', err);
      t.analysis ??= { t0: 0, duration: t.duration || 1, speech: [], wave: [], peaks: new Uint8Array(0), width: t.width, height: t.height };
    });
  }

  function addTakeSource(t) {
    const old = sources.get(t.id);
    const text = t.text ?? app.segments()[t.seg] ?? '';
    if (old && old.analysis === t.analysis) old.text = text;
    else sources.set(t.id, { id: t.id, kind: 'video', blob: t.blob, analysis: t.analysis, seg: t.seg, text, take: t, said: t.said });
  }

  /** Imagen lista para dibujar, con un tamaño razonable para la memoria del móvil. */
  async function bitmapOf(blob) {
    const b = await createImageBitmap(blob);
    const k = 2160 / Math.max(b.width, b.height);
    if (k >= 1) return b;
    const cv = new OffscreenCanvas(Math.round(b.width * k), Math.round(b.height * k));
    const c = cv.getContext('2d');
    c.imageSmoothingQuality = 'high';
    c.drawImage(b, 0, 0, cv.width, cv.height);
    b.close();
    return cv.transferToImageBitmap();
  }

  async function addAssetSource(a) {
    if (sources.has(a.id)) return sources.get(a.id);
    let src;
    if (a.kind === 'image' || a.kind === 'logo') {
      const bitmap = await bitmapOf(a.blob);
      images.set(a.id, bitmap);
      src = { id: a.id, kind: 'image', blob: a.blob, bitmap, analysis: { t0: 0, duration: 3600, speech: [], width: bitmap.width, height: bitmap.height } };
    } else {
      if (!a.analysis?.peaks) {
        a.analysis = await analyzeOnce(a.id, a.blob, async (x) => {
          await putAsset({ ...a, analysis: x });
          return x;
        });
      }
      if (a.kind === 'video' && !a.analysis.width) throw new Error('El archivo no tiene imagen');
      src = { id: a.id, kind: a.kind === 'video' ? 'video' : 'audio', blob: a.blob, analysis: a.analysis, name: a.name, said: a.said };
    }
    sources.set(a.id, src);
    return src;
  }

  function busy(text) {
    $('edBusy').hidden = !text;
    if (text) $('edBusyText').textContent = text;
  }

  async function storeAsset(blob, kind, name) {
    const a = { id: uid(), projectId: project().id, kind, name, blob };
    await putAsset(a);
    return { ...a, ...(await addAssetSource(a).then((s) => ({ src: s, analysis: s.analysis })).catch(async (err) => {
      await deleteAsset(a.id);
      throw err;
    })) };
  }

  /** Elige vídeos o fotos y los pone en la pista principal o como capa. */
  function pickMedia(where) {
    const inp = $('edMedia');
    inp.onchange = async () => {
      const files = [...inp.files];
      inp.value = '';
      if (files.length) await importFiles(files, where);
    };
    inp.click();
  }

  async function importFiles(files, where = 'main') {
    player.pause();
    closeSheet();
    const added = [];
    let failed = 0;
    for (const [i, f] of files.entries()) {
      busy(files.length > 1 ? `Importando ${i + 1} de ${files.length}…` : 'Importando…');
      const kind = f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|heic)$/i.test(f.name) ? 'image' : 'video';
      try {
        added.push((await storeAsset(f, kind, f.name.replace(/\.[^.]+$/, ''))).src);
      } catch (err) {
        console.error(err);
        failed++;
      }
    }
    busy(null);
    if (failed) app.toast(failed === files.length ? 'No se pudo abrir el archivo. Prueba con MP4, MOV, JPG o PNG.' : `${failed} archivo${failed > 1 ? 's' : ''} no se pudo abrir`);
    if (!added.length) return;
    if (where === 'main') {
      const empty = !edit.main.length;
      const at = insertIndex();
      const clips = added.map((s) => newClip(s, { asset: true }));
      change(() => edit.main.splice(at, 0, ...clips), { main: true });
      const p = timeline.pieces.find((x) => x.item.id === clips[0].id);
      if (p) player.seek(empty ? 0 : p.outStart + 0.001);
      if (empty) tracks.fit(28);
    } else for (const s of added) addVisual(s);
  }

  /** Dónde cae un clip nuevo: tras el seleccionado, o en el corte más cercano al cabezal. */
  function insertIndex() {
    const p = sel?.type === 'clip' ? selected() : pieceAt(timeline, player.t);
    if (!p) return edit.main.length;
    const i = edit.main.indexOf(p.item);
    return sel?.type === 'clip' || player.t > (p.outStart + p.outEnd) / 2 ? i + 1 : i;
  }

  // ================================================================ añadir elementos

  const group = (l) => (isVisual(l) ? 'over' : 'text');
  const peers = (l) => edit.layers.filter((x) => group(x) === group(l));

  function addLayer(l) {
    l.lane = freeLane(peers(l), l.start, l.end, l.id);
    change(() => edit.layers.push(l));
    select({ type: 'layer', id: l.id }, { seek: false });
    return l;
  }

  function spanFrom(len) {
    const start = Math.min(player.t, Math.max(0, timeline.duration - 0.5));
    return [start, start + len];
  }

  function needClips() {
    if (timeline.pieces.length) return true;
    app.toast('Añade antes un vídeo o una foto');
    return false;
  }

  function addText(patch = {}) {
    if (!needClips()) return;
    addLayer(newLayer('text', ...spanFrom(3), patch));
    panels.text(true);
  }

  function addVisual(s) {
    const [a, b] = spanFrom(s.kind === 'image' ? STILL_DUR : s.analysis.duration);
    addLayer(newLayer(s.kind === 'image' ? 'image' : 'video', a, b, {
      assetId: s.id, s: 0.55, y: 0.35, w: s.analysis.width, h: s.analysis.height, in: 0, volume: 1, look: 'natural', adj: {},
    }));
  }

  async function addSound(blob, name, patch = {}) {
    const start = player.t;
    busy('Preparando el audio…');
    try {
      const a = await storeAsset(blob, 'music', name);
      const clip = newAudio(a, start, { name, ...patch });
      if (!patch.end) clip.end = Math.min(clip.end, Math.max(start + 0.5, timeline.duration));
      clip.lane = freeLane(edit.audio, clip.start, clip.end, clip.id);
      change(() => edit.audio.push(clip));
      select({ type: 'audio', id: clip.id }, { seek: false });
      return clip;
    } catch (err) {
      console.error(err);
      app.toast('No se pudo abrir ese audio');
      return null;
    } finally {
      busy(null);
    }
  }

  // ================================================================ gestos de la línea de tiempo

  let g0 = null; // estado al empezar a recortar o mover

  function onTrim(type, id, side, dt, phase) {
    if (phase === 'start') {
      const o = selected();
      g0 = { before: timeline, layers: edit.layers.map((l) => [l, l.start, l.end]), o: { ...(type === 'clip' ? o.item : o) }, kf: structuredClone((type === 'clip' ? o.item : o).kf || []) };
      return null;
    }
    if (phase === 'end') {
      const o = selected();
      g0 = null;
      commit();
      if (!o) return null;
      const t = type === 'clip' ? (side === 'l' ? o.outStart + 0.001 : o.outEnd - 0.03) : player.t;
      if (type === 'clip') player.seek(t);
      return type === 'clip' ? t : null;
    }
    const b = g0.o;
    if (type === 'clip') {
      const p = selected();
      const it = p.item;
      const total = it.kind === 'image' ? 3600 : p.src.analysis.duration;
      const d = dt * b.speed;
      if (it.kind === 'image') {
        // Una foto no tiene principio ni final: cualquiera de los dos lados cambia su duración.
        it.in = 0;
        it.out = clamp(b.out + (side === 'l' ? -d : d), MIN_DUR, total);
      } else if (side === 'l') it.in = clamp(b.in + d, 0, b.out - MIN_DUR * b.speed);
      else it.out = clamp(b.out + d, b.in + MIN_DUR * b.speed, total);
      for (const [l, s, e] of g0.layers) Object.assign(l, { start: s, end: e });
      refresh({ main: true, before: g0.before });
      const q = selected();
      player.seek(side === 'l' ? q.outStart + 0.001 : q.outEnd - 0.03);
      return null;
    }
    const o = selected();
    const src = sources.get(o.assetId);
    const timed = type === 'audio' || o.type === 'video';
    const len = timed ? src?.analysis.duration ?? Infinity : Infinity;
    if (side === 'l') {
      let start = clamp(b.start + dt, 0, b.end - MIN_DUR);
      if (timed && !o.loop) start = Math.max(start, b.start - b.in);
      o.start = start;
      if (timed) o.in = o.loop ? (((b.in + start - b.start) % len) + len) % len : b.in + start - b.start;
      if (o.kf) o.kf = g0.kf.map((k) => ({ ...k, t: k.t - (start - b.start) }));
    } else {
      o.end = Math.max(b.start + MIN_DUR, b.end + dt);
      if (timed && !o.loop) o.end = Math.min(o.end, b.start + len - b.in);
    }
    refresh();
    return null;
  }

  function onMove(type, id, start, lane, phase) {
    const o = selected()?.id === id ? selected() : (type === 'audio' ? edit.audio : edit.layers).find((x) => x.id === id);
    if (!o) return;
    const list = () => (type === 'audio' ? edit.audio : peers(o));
    if (phase === 'start') {
      sel = { type, id };
      tracks.sel = sel;
      closeSheet();
      renderTools();
      return;
    }
    if (phase === 'end') {
      o.lane = freeLane(list(), o.start, o.end, o.id, o.lane);
      packLanes(list());
      refresh();
      commit();
      return;
    }
    const d = start - o.start;
    o.start = start;
    o.end += d;
    o.lane = lane;
    tracks.draw();
  }

  // ================================================================ operaciones

  const ops = {
    split() {
      const t = player.t;
      if (sel?.type === 'layer' && inRange()) {
        const r = splitLayer(edit, sel.id, t);
        if (!r) return app.toast('Mueve el cabezal al punto donde quieres dividir');
        r.lane = selected().lane;
        change(() => {});
        return select({ type: 'layer', id: r.id }, { seek: false });
      }
      if (sel?.type === 'audio') {
        const a = selected();
        const r = splitAudio(edit, sel.id, t, sources.get(a.assetId)?.analysis.duration);
        if (!r) return app.toast('Mueve el cabezal al punto donde quieres dividir');
        change(() => {});
        return select({ type: 'audio', id: r.id }, { seek: false });
      }
      const p = sel?.type === 'clip' && inRange() ? selected() : pieceAt(timeline, t);
      const r = p && splitClip(edit, p.item.id, srcTime(p, t));
      if (!r) return app.toast('Mueve el cabezal al punto donde quieres dividir');
      haptic(12);
      change(() => {});
      select({ type: 'clip', id: r.id }, { seek: false });
    },
    remove() {
      if (!sel) return;
      const { type, id } = sel;
      if (type === 'caption') {
        const c = selected();
        change(() => editPhrase(edit, c.words[0].src, c.words[0].i, c.words[c.words.length - 1].i, ''));
        return select(null);
      }
      const p = selected();
      change(() => {
        if (type === 'clip') {
          // Las capas que empezaban en este clip se van con él.
          edit.layers = edit.layers.filter((l) => !(l.start >= p.outStart - 0.001 && l.start < p.outEnd - 0.001 && timeline.pieces.length > 1 && l.end <= p.outEnd + 0.05));
          edit.main = edit.main.filter((c) => c.id !== id);
        } else if (type === 'layer') edit.layers = edit.layers.filter((l) => l.id !== id);
        else edit.audio = edit.audio.filter((l) => l.id !== id);
        sel = null;
      }, { main: type === 'clip' });
      packLanes(edit.audio);
      packLanes(edit.layers.filter(isVisual));
      packLanes(edit.layers.filter((l) => !isVisual(l)));
      refresh();
      commit();
      haptic(12);
    },
    duplicate() {
      const o = selected();
      const c = structuredClone(sel.type === 'clip' ? o.item : o);
      c.id = uid();
      if (sel.type === 'clip') {
        c.tr = null;
        change(() => edit.main.splice(edit.main.indexOf(o.item) + 1, 0, c), { main: true });
      } else {
        const len = c.end - c.start;
        const list = sel.type === 'audio' ? edit.audio : edit.layers;
        c.start = o.end;
        c.end = o.end + len;
        if (c.start > timeline.duration - 0.2) {
          c.start = o.start;
          c.end = o.end;
          if (c.x != null) c.x = clamp(c.x + 0.06, 0, 1);
        }
        c.lane = freeLane(sel.type === 'audio' ? edit.audio : peers(o), c.start, c.end, c.id, o.lane);
        change(() => list.push(c));
      }
      select({ type: sel.type, id: c.id });
    },
    toLayer() {
      const p = selected();
      if (timeline.pieces.length < 2) return app.toast('Tiene que quedar al menos un clip en la pista principal');
      const it = p.item;
      const l = newLayer(it.kind === 'image' ? 'image' : 'video', p.outStart, p.outStart + (it.out - it.in), {
        assetId: it.srcId, s: 0.55, y: 0.35, w: p.src.analysis.width, h: p.src.analysis.height, in: it.in, volume: it.volume, look: it.look, lookK: it.lookK, adj: it.adj, flip: it.flip,
      });
      if (it.kind === 'image' && p.src.bitmap) images.set(it.srcId, p.src.bitmap);
      l.lane = freeLane(peers(l), l.start, l.end, l.id);
      change(() => {
        edit.main = edit.main.filter((c) => c !== it);
      }, { main: true });
      l.start = Math.min(l.start, Math.max(0, timeline.duration - 0.5));
      l.end = l.start + (it.out - it.in);
      change(() => edit.layers.push(l));
      select({ type: 'layer', id: l.id });
    },
    toMain() {
      const l = selected();
      const s = sources.get(l.assetId);
      if (!s) return;
      const c = newClip(s, { asset: !s.take, in: l.in || 0, out: (l.in || 0) + (l.end - l.start), volume: l.volume ?? 1, look: l.look || 'natural', adj: l.adj || {}, flip: !!l.flip });
      if (s.kind === 'image') Object.assign(c, { in: 0, out: l.end - l.start });
      const at = insertIndex();
      change(() => {
        edit.layers = edit.layers.filter((x) => x !== l);
        edit.main.splice(at, 0, c);
      }, { main: true });
      select({ type: 'clip', id: c.id });
    },
    async freeze() {
      const p = selected();
      if (!p || p.item.kind === 'image') return;
      const t = clamp(player.t, p.outStart, p.outEnd - 0.03);
      busy('Congelando el fotograma…');
      try {
        const { frameAt } = await import('./export.js');
        const f = await frameAt(p.src, srcTime(p, t));
        const cv = new OffscreenCanvas(f.width, f.height);
        cv.getContext('2d').drawImage(f, 0, 0);
        const { src } = await storeAsset(await cv.convertToBlob({ type: 'image/jpeg', quality: 0.95 }), 'image', 'Congelado');
        const it = p.item;
        const c = newClip(src, { asset: true, out: 2, look: it.look, lookK: it.lookK, adj: { ...it.adj }, flip: it.flip, fit: it.fit, ...poseAt(it, srcTime(p, t)) });
        change(() => {
          splitClip(edit, it.id, srcTime(p, t));
          edit.main.splice(edit.main.indexOf(it) + 1, 0, c);
        }, { main: true });
        select({ type: 'clip', id: c.id });
      } catch (err) {
        console.error(err);
        app.toast('No se pudo congelar este fotograma');
      } finally {
        busy(null);
      }
    },
    flip: () => change(() => (selItem().flip = !selItem().flip)),
    key() {
      const it = selItem();
      if (!it || !inRange()) return;
      const on = toggleKf(it, localT());
      change(() => {});
      haptic(10);
      if (on && it.kf.length === 1) app.toast('Fotograma clave: mueve el cabezal y cambia la posición o el tamaño');
    },
    detach() {
      const p = selected();
      const it = p.item;
      if (it.speed !== 1) return app.toast('Pon el clip a velocidad normal para separar su audio');
      const a = { ...newAudio({ id: it.srcId, name: 'Audio del clip', analysis: p.src.analysis }, p.outStart), in: it.in, end: p.outEnd, volume: it.volume || 1 };
      a.lane = freeLane(edit.audio, a.start, a.end, a.id);
      change(() => {
        it.volume = 0;
        edit.audio.push(a);
      });
      select({ type: 'audio', id: a.id }, { seek: false });
    },
    editText: () => panels.text(true),
  };

  // ================================================================ barra de herramientas

  const T = {
    root: () => [
      ['cut', 'Editar', () => {
        const p = pieceAt(timeline, player.t);
        if (p) select({ type: 'clip', id: p.item.id }, { seek: false });
        else pickMedia('main');
      }],
      ['music', 'Audio', () => panels.audio()],
      ['text', 'Texto', () => addText()],
      ['cc', 'Subtítulos', () => panels.captions()],
      ['layer', 'Superponer', () => needClips() && pickMedia('layer')],
      ['sticker', 'Stickers', () => needClips() && panels.stickers()],
      ['fx', 'Efectos', () => panels.effects()],
      ['doc', 'Por texto', () => panels.words()],
      ['silence', 'Silencios', () => panels.silences()],
      ['ratio', 'Formato', () => panels.format()],
      ['bg', 'Fondo', () => panels.background()],
      ['brand', 'Marca', () => panels.brand()],
      ['prompter', 'Teleprompter', () => app.openScript()],
    ],
    clip() {
      const it = selItem();
      const still = it.kind === 'image';
      return [
        ['split', 'Dividir', ops.split],
        !still && ['speed', 'Velocidad', () => panels.speed()],
        !still && ['volume', 'Volumen', () => panels.volume()],
        ['anim', 'Animación', () => panels.anim()],
        ['trash', 'Eliminar', ops.remove],
        ['filter', 'Filtros', () => panels.looks()],
        ['adjust', 'Ajustes', () => panels.adjust()],
        ['frame', 'Encuadre', () => panels.transform()],
        !it.asset && it.seg != null && ['takes', 'Tomas', () => panels.takes()],
        !still && ['doc', 'Por texto', () => panels.words()],
        !still && ['silence', 'Silencios', () => panels.silences()],
        !still && ['ai', 'Subtítulos IA', () => aiCaptions([selected().src])],
        ['layer', 'A capa', ops.toLayer],
        !still && ['wave', 'Separar audio', ops.detach],
        !still && ['freeze', 'Congelar', ops.freeze],
        ['flip', 'Espejo', ops.flip],
        ['copy', 'Duplicar', ops.duplicate],
      ];
    },
    layer() {
      const l = selected();
      const vis = isVisual(l);
      return [
        !vis && ['edit', l.type === 'emoji' ? 'Cambiar' : 'Editar', () => (l.type === 'emoji' ? panels.stickers(l) : ops.editText())],
        l.type === 'text' && ['style', 'Estilo', () => panels.text(false)],
        ['split', 'Dividir', ops.split],
        l.type === 'video' && ['volume', 'Volumen', () => panels.volume()],
        ['anim', 'Animación', () => panels.anim()],
        ['trash', 'Eliminar', ops.remove],
        ['frame', 'Tamaño', () => panels.transform()],
        vis && ['filter', 'Filtros', () => panels.looks()],
        vis && ['adjust', 'Ajustes', () => panels.adjust()],
        vis && ['down', 'A principal', ops.toMain],
        vis && ['flip', 'Espejo', ops.flip],
        ['copy', 'Duplicar', ops.duplicate],
      ];
    },
    audio: () => [
      ['split', 'Dividir', ops.split], ['volume', 'Volumen', () => panels.volume()], ['trash', 'Eliminar', ops.remove], ['copy', 'Duplicar', ops.duplicate],
    ],
    caption: () => [
      ['edit', 'Editar frase', () => panels.phrase()], ['style', 'Estilo', () => panels.captions()], ['cc', 'Todas', () => panels.phrases()], ['trash', 'Eliminar', ops.remove],
    ],
  };

  let toolsKey = '';
  function renderTools() {
    const o = selected();
    const key = JSON.stringify([sel?.type, o && sel.type !== 'caption' ? [sel.id, (o.item || o).kind, o.type] : 0]);
    if (key === toolsKey) return;
    const changed = toolsKey.slice(0, 8) !== key.slice(0, 8);
    toolsKey = key;
    const bar = $('edTools');
    const items = T[sel?.type || 'root']().filter(Boolean);
    bar.replaceChildren(
      ...(sel ? [h('button', { class: 'tool-back', 'aria-label': 'Quitar la selección', html: icon('back'), onclick: () => select(null) })] : []),
      h('div', { class: 'tool-row' }, items.map(([ic, label, fn]) => h('button', { class: `ed-tool${ic === 'trash' ? ' danger' : ''}`, html: `${icon(ic)}<span>${label}</span>`, onclick: () => {
        player.pause();
        fn();
      } }))),
    );
    if (changed) bar.querySelector('.tool-row').animate?.([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: 'ease-out' });
  }

  // ================================================================ paneles

  let sheet = null;
  function openSheet(title, body, { onClose, onTime, extra } = {}) {
    closeSheet();
    player.pause();
    const el = $('edSheet');
    el.replaceChildren(
      h('div', { class: 'sheet-bar' }, h('strong', {}, title), extra || null, h('button', { class: 'ok', 'aria-label': 'Hecho', html: icon('check'), onclick: () => closeSheet() })),
      h('div', { class: 'sheet-body' }, body),
    );
    el.hidden = false;
    view.classList.add('has-sheet');
    sheet = { onClose, onTime };
  }
  function closeSheet() {
    if (!sheet) return;
    const s = sheet;
    sheet = null;
    document.activeElement?.blur?.();
    $('edSheet').hidden = true;
    view.classList.remove('has-sheet');
    s.onClose?.();
    commit();
  }

  function slider(label, min, max, step, value, show, onInput) {
    const out = h('b', {}, show(value));
    const inp = h('input', { type: 'range', min, max, step });
    inp.value = value;
    const fill = () => inp.style.setProperty('--k', `${((inp.value - min) / (max - min)) * 100}%`);
    fill();
    inp.addEventListener('input', () => {
      out.textContent = show(Number(inp.value));
      fill();
      onInput(Number(inp.value));
    });
    inp.addEventListener('change', commit);
    return h('label', { class: 'slider' }, h('span', {}, label, out), inp);
  }
  const pct = (v) => `${Math.round(v * 100)}%`;
  const signed = (v) => (v > 0 ? '+' : '') + Math.round(v * 100);

  function toggle(label, on, fn) {
    const i = h('input', { type: 'checkbox', checked: on });
    i.addEventListener('change', () => {
      fn(i.checked);
      commit();
    });
    return h('label', { class: 'check' }, i, label);
  }

  /** Fila de opciones; `get()` dice cuál está activa. */
  function choices(options, get, onPick, cls = 'chips') {
    const box = h('div', { class: cls });
    const paint = () => [...box.children].forEach((b) => b.classList.toggle('active', b.dataset.v === String(get())));
    for (const [v, label] of Array.isArray(options) ? options : Object.entries(options)) {
      const b = h('button', { onclick: () => {
        haptic(5);
        onPick(v);
        paint();
        commit();
      } }, label);
      b.dataset.v = v;
      box.append(b);
    }
    paint();
    return box;
  }

  function swatches(get, onPick, { none = false } = {}) {
    const box = h('div', { class: 'swatches' });
    const paint = () => [...box.children].forEach((b) => b.classList.toggle('active', b.dataset.v === (get() || '')));
    const add = (c) => {
      const b = h('button', { class: c ? 'sw' : 'sw none', style: c ? `background:${c}` : '', 'aria-label': c || 'Ninguno', onclick: () => {
        onPick(c);
        paint();
        commit();
      } });
      b.dataset.v = c;
      box.append(b);
    };
    if (none) add('');
    COLORS.forEach(add);
    const own = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(get()) ? get() : '#ffffff' });
    own.addEventListener('input', () => {
      onPick(own.value);
      paint();
    });
    own.addEventListener('change', commit);
    box.append(h('label', { class: 'sw own', 'aria-label': 'Otro color' }, own));
    paint();
    return box;
  }

  const title = (t) => h('h3', { class: 'sub' }, t);
  const note = (t) => h('p', { class: 'muted small' }, t);
  const wide = (ic, label, fn, cls = '') => h('button', { class: `wide ${cls}`, html: `${icon(ic)}<span>${label}</span>`, onclick: fn });
  const forAll = (what, fn) => h('button', { class: 'all', onclick: () => {
    change(() => edit.main.forEach(fn));
    app.toast(`${what} en todos los clips`);
  } }, 'Aplicar a todos');

  const panels = {
    speed() {
      const it = selItem();
      const set = (v) => {
        live(() => (it.speed = v), { main: true });
        dur.textContent = `Duración: ${num(clipDur(it))} s`;
      };
      const dur = note(`Duración: ${num(clipDur(it))} s`);
      const s = () => slider('Velocidad', -2, 2, 0.01, Math.log2(it.speed), (v) => `${(2 ** v).toFixed(2).replace('.', ',')}×`, (v) => set(Math.abs(v) < 0.04 ? 1 : 2 ** v));
      const box = h('div', { class: 'stack' }, s(), dur);
      const chips = choices([[0.5, '0,5×'], [1, '1×'], [1.25, '1,25×'], [1.5, '1,5×'], [2, '2×'], [3, '3×']], () => it.speed, (v) => {
        set(Number(v));
        box.firstChild.replaceWith(s());
      });
      openSheet('Velocidad', [chips, box, note('El tono de la voz no cambia.')]);
    },

    volume() {
      const o = selected();
      const a = sel.type === 'clip' ? o.item : o;
      const body = [slider('Volumen', 0, 2, 0.01, a.volume, pct, (v) => live(() => (a.volume = v)))];
      if (sel.type === 'audio') {
        body.push(
          slider('Entrada suave', 0, 5, 0.1, a.fadeIn, (v) => `${num(v)} s`, (v) => live(() => (a.fadeIn = v))),
          slider('Salida suave', 0, 5, 0.1, a.fadeOut, (v) => `${num(v)} s`, (v) => live(() => (a.fadeOut = v))),
          toggle('Bajar cuando hablo', a.duck, (v) => live(() => (a.duck = v))),
          toggle('Repetir en bucle', a.loop, (v) => live(() => {
            a.loop = v;
            const len = sources.get(a.assetId)?.analysis.duration || 1;
            a.end = v ? Math.max(a.end, timeline.duration) : Math.min(a.end, a.start + len - a.in);
          })),
        );
      }
      openSheet('Volumen', body, { extra: sel.type === 'clip' ? forAll('Volumen', (c) => (c.volume = a.volume)) : null });
    },

    anim() {
      const it = selItem();
      const preview = () => {
        const s = selected();
        const from = sel.type === 'clip' ? s.outStart : s.start;
        player.seek(from + 0.001);
        player.play();
      };
      const row = (k, opts) => choices(opts, () => it.anim[k] || 'none', (v) => {
        live(() => (it.anim = { ...it.anim, [k]: v }));
        if (v !== 'none' && k !== 'out') preview();
        else if (v !== 'none') {
          const s = selected();
          player.seek(Math.max(0, (s.outEnd ?? s.end) - 0.9));
          player.play();
        }
      });
      openSheet('Animación', [
        title('Entrada'), row('in', ANIMS_IN), title('Salida'), row('out', ANIMS_IN), title('Continua'), row('loop', ANIMS_LOOP),
        it.type === 'text' ? toggle('Máquina de escribir', !!it.anim.type, (v) => {
          live(() => (it.anim = { ...it.anim, type: v }));
          if (v) preview();
        }) : null,
      ]);
    },

    looks() {
      const it = selItem();
      const box = h('div', { class: 'looks' });
      const frame = snapshot(96);
      const fx = new Fx(200);
      const paint = () => [...box.children].forEach((b) => b.classList.toggle('active', b.dataset.v === it.look));
      for (const [k, l] of Object.entries(LOOKS)) {
        const cv = h('canvas', { width: frame?.width || 54, height: frame?.height || 96 });
        if (frame) cv.getContext('2d').drawImage(fx.apply(frame, frame.width, frame.height, { look: k, adj: {} }), 0, 0, cv.width, cv.height);
        const b = h('button', { onclick: () => {
          haptic(5);
          change(() => (it.look = k));
          paint();
          amount.hidden = k === 'natural';
        } }, cv, h('span', {}, l.label));
        b.dataset.v = k;
        box.append(b);
      }
      const amount = slider('Intensidad', 0, 1, 0.01, it.lookK ?? 1, pct, (v) => live(() => (it.lookK = v)));
      amount.hidden = it.look === 'natural';
      paint();
      openSheet('Filtros', [box, amount], { extra: sel.type === 'clip' ? forAll('Filtro', (c) => Object.assign(c, { look: it.look, lookK: it.lookK })) : null });
    },

    adjust() {
      const it = selItem();
      const draw = () => Object.entries(ADJUST).map(([k, [label, a, b]]) => slider(label, a, b, 0.01, it.adj[k] || 0, signed, (v) => live(() => (it.adj = { ...it.adj, [k]: v }))));
      const box = h('div', { class: 'grid2' }, draw());
      openSheet('Ajustes de imagen', [box, h('button', { class: 'ghost', onclick: () => {
        change(() => (it.adj = {}));
        box.replaceChildren(...draw());
      } }, 'Restablecer')], { extra: sel.type === 'clip' ? forAll('Ajustes', (c) => (c.adj = { ...it.adj })) : null });
    },

    transform() {
      const it = selItem();
      const clip = sel.type === 'clip';
      const pose = () => poseAt(it, localT());
      const set = (patch) => live(() => setPose(it, localT(), patch));
      const body = h('div', { class: 'stack' });
      const draw = () => body.replaceChildren(
        ...(clip ? [choices({ cover: 'Llenar', contain: 'Encajar' }, () => it.fit, (v) => live(() => (it.fit = v)), 'seg-toggle')] : []),
        slider('Tamaño', 0.1, clip ? 4 : 4, 0.01, pose().s, pct, (v) => set({ s: v })),
        slider('Giro', -180, 180, 1, pose().r, (v) => `${Math.round(v)}°`, (v) => set({ r: Math.abs(v) < 3 ? 0 : v })),
        slider('Opacidad', 0, 1, 0.01, pose().o, pct, (v) => set({ o: v })),
        ...(isVisual(it) && !clip ? [slider('Esquinas redondas', 0, 0.5, 0.01, it.round || 0, (v) => pct(v * 2), (v) => live(() => (it.round = v)))] : []),
        h('button', { class: 'ghost', onclick: () => {
          change(() => {
            it.kf = [];
            Object.assign(it, clip ? { x: 0, y: 0, s: 1, r: 0, o: 1 } : { x: 0.5, y: 0.5, s: isVisual(it) ? 0.55 : 1, r: 0, o: 1 });
          });
          draw();
        } }, 'Restablecer'),
        note('También puedes moverlo con un dedo en la vista previa, y girarlo o ampliarlo con dos.'),
      );
      draw();
      openSheet(clip ? 'Encuadre' : 'Tamaño y posición', body);
    },

    takes() {
      const it = selItem();
      const seg = it.seg;
      const list = h('div', { class: 'stack' });
      const draw = () => {
        const all = app.takes().get(seg) || [];
        const cur = selItem()?.srcId;
        const names = new Map();
        let n = 0;
        let part = 0;
        for (const [i, t] of all.entries()) {
          if (!t.cont || !i) { n++; part = 1; } else part++;
          names.set(t, t.cont || all[i + 1]?.cont ? `Toma ${n} · trozo ${part}` : `Toma ${n}`);
        }
        list.replaceChildren(...all.map((t, i) => h('div', { class: `take${t.id === cur ? ' active' : ''}` },
          h('button', { class: 'take-main', onclick: () => {
            useTake(t);
            draw();
          } }, h('b', {}, names.get(t)), h('small', {}, `${fmtd(t.analysis?.duration ?? t.duration)} · ${new Date(t.createdAt).toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`)),
          h('button', { class: 'round', 'aria-label': 'Descargar', html: icon('down'), onclick: () => app.download(t.blob, `${app.fileBase()}-toma-${i + 1}.${t.mime?.includes('mp4') ? 'mp4' : 'webm'}`) }),
          h('button', { class: 'round danger', 'aria-label': 'Borrar toma', html: icon('trash'), onclick: async () => {
            if (!confirm('¿Borrar esta toma? No se puede deshacer.')) return;
            const other = all.find((x) => x !== t && x.analysis);
            if (t.id === cur && other) useTake(other);
            t.deleted = true;
            await app.deleteTake(t);
            sources.delete(t.id);
            syncTakes(edit, app.takes());
            refresh();
            history.reset(edit);
            save();
            if (selected()) draw();
            else closeSheet();
          } }))));
      };
      draw();
      openSheet('Tomas de este fragmento', [list, wide('camera', 'Grabar otra toma', () => app.openRecorder(seg))]);
    },

    audio() {
      if (!needClips()) return;
      const inp = $('edAudioFile');
      inp.onchange = async () => {
        const f = inp.files?.[0];
        inp.value = '';
        if (!f) return;
        closeSheet();
        const c = await addSound(f, f.name.replace(/\.[^.]+$/, ''), f.size > 1.5e6 ? { volume: 0.25, duck: true, fadeOut: 1.5 } : {});
        if (c) app.toast(c.duck ? 'Música añadida: baja sola cuando hablas' : 'Sonido añadido');
      };
      const sfx = h('div', { class: 'chips wrap' }, Object.entries(SFX).map(([k, label]) => h('button', { onclick: async () => {
        const blob = makeSfx(k);
        new Audio(URL.createObjectURL(blob)).play().catch(() => {});
        const keep = player.t;
        await addSound(blob, label, { volume: 0.8 });
        player.seek(keep);
      } }, label)));
      const v = edit.voice;
      openSheet('Audio', [
        h('div', { class: 'row2' }, wide('music', 'Música o sonido', () => inp.click()), wide('mic', 'Voz en off', () => panels.voiceover())),
        title('Efectos de sonido'), sfx,
        title('Tu voz en todo el vídeo'),
        toggle('Mejorar la voz', v.enhance, (x) => live(() => (edit.voice = { ...edit.voice, enhance: x }))),
        toggle('Quitar ruido entre frases', v.gate, (x) => live(() => (edit.voice = { ...edit.voice, gate: x }))),
        slider('Volumen de la voz', 0, 2, 0.01, v.volume, pct, (x) => live(() => (edit.voice = { ...edit.voice, volume: x }))),
        note('Las mejoras de voz se oyen en el vídeo exportado.'),
      ]);
    },

    voiceover() {
      let rec = null;
      let stream = null;
      let start = 0;
      const info = note('Coloca el cabezal donde quieres empezar. Mejor con auriculares, para que no se cuele el sonido del vídeo.');
      const btn = h('button', { class: 'vo-btn', 'aria-label': 'Grabar voz en off', onclick: async () => {
        if (rec) return rec.stop();
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        } catch {
          return app.toast('Necesito permiso para usar el micrófono');
        }
        const chunks = [];
        start = player.t;
        rec = new MediaRecorder(stream);
        rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
        rec.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          player.pause();
          btn.classList.remove('on');
          const blob = new Blob(chunks, { type: rec.mimeType });
          rec = null;
          player.seek(start);
          closeSheet();
          await addSound(blob, 'Voz en off');
        };
        rec.start();
        btn.classList.add('on');
        info.textContent = 'Grabando… toca para parar.';
        player.play();
        return null;
      } }, h('i'));
      openSheet('Voz en off', h('div', { class: 'vo' }, btn, info), { onClose: () => rec?.state === 'recording' && rec.stop() });
    },

    text(focus) {
      const l = selected();
      if (l?.type !== 'text') return;
      const set = (patch) => live(() => Object.assign(l, patch));
      const ta = h('textarea', { rows: 2, value: l.text, placeholder: 'Escribe aquí', 'aria-label': 'Texto' });
      ta.addEventListener('input', () => set({ text: ta.value }));
      const fonts = choices(FONT_LABELS, () => l.font, (v) => set({ font: v }));
      [...fonts.children].forEach((b) => (b.style.font = fontFor(b.dataset.v, 16)));
      const styles = h('div', { class: 'text-styles' }, TEXT_STYLES.map((s) => h('button', {
        style: `color:${s.color};background:${s.bg || '#2a2a31'};${s.stroke ? `-webkit-text-stroke:3px ${s.stroke};paint-order:stroke fill;` : ''}`, 'aria-label': 'Estilo de texto', onclick: () => {
          change(() => Object.assign(l, { shadow: false }, s));
          panels.text(false);
        },
      }, 'Aa')));
      openSheet('Texto', [
        ta, styles, fonts,
        title('Color'), swatches(() => l.color, (c) => set({ color: c })),
        title('Fondo'), swatches(() => l.bg, (c) => set({ bg: c }), { none: true }),
        title('Contorno'), swatches(() => l.stroke, (c) => set({ stroke: c }), { none: true }),
        choices({ left: 'Izquierda', center: 'Centro', right: 'Derecha' }, () => l.align, (v) => set({ align: v }), 'seg-toggle'),
        toggle('Sombra', !!l.shadow, (v) => set({ shadow: v })),
      ], { onClose: () => {
        if (!l.text.trim()) {
          edit.layers = edit.layers.filter((x) => x !== l);
          refresh();
        }
      } });
      if (focus) {
        ta.focus();
        ta.select();
      }
    },

    stickers(replace) {
      openSheet('Stickers', h('div', { class: 'emojis' }, EMOJIS.map((e) => h('button', { onclick: () => {
        if (replace) change(() => (replace.text = e));
        else addLayer(newLayer('emoji', ...spanFrom(3), { text: e, y: 0.25 }));
      } }, e))));
    },

    captions() {
      const c = edit.captions;
      const set = (k, v) => live(() => (edit.captions = { ...edit.captions, [k]: v }));
      const withText = timeline.chunks.length;
      const animated = isAnimated(c.style);
      openSheet('Subtítulos', [
        toggle('Mostrar subtítulos', c.on, (v) => set('on', v)),
        h('div', { class: 'row2' }, wide('ai', 'Crear con IA', () => aiCaptions([...new Set(timeline.pieces.filter((p) => p.item.kind !== 'image').map((p) => p.src))])), wide('edit', 'Corregir texto', () => panels.phrases())),
        withText ? null : note('Los clips grabados con teleprompter usan tu guion. Para vídeos importados, créalos con IA: escucha la voz en tu dispositivo, sin subir nada.'),
        title('Estilo'), styleGrid(() => panels.captions()),
        ...(animated ? [] : [title('Letra'), choices(FONT_LABELS, () => edit.captions.font, (v) => set('font', v)),
          title('Color'), swatches(() => edit.captions.color, (v) => set('color', v))]),
        ...(c.style === 'clasico' || c.style === 'a-minimal' ? [] : [title('Destacado'), swatches(() => edit.captions.accent, (v) => set('accent', v))]),
        slider('Tamaño', 0.5, 1.8, 0.01, c.size, pct, (v) => set('size', v)),
        slider('Posición', 0.05, 0.95, 0.01, c.position, (v) => (v < 0.35 ? 'arriba' : v > 0.65 ? 'abajo' : 'centro'), (v) => set('position', v)),
        slider('Palabras a la vez', 1, 8, 1, c.maxWords, String, (v) => set('maxWords', v)),
        toggle('En mayúsculas', c.upper, (v) => set('upper', v)),
        title('Idioma del vídeo'), choices(CAPTION_LANGS, captionLang, (v) => setPrefs('lang', v)),
        toggle('Más precisión (tarda más y descarga otra IA)', prefs('quality', 'fast') === 'precise', (v) => {
          if (v && limited()) {
            app.openPro('La transcripción de máxima precisión es de Takevo Pro.');
            return panels.captions();
          }
          setPrefs('quality', v ? 'precise' : 'fast');
        }),
        withText ? wide('down', 'Descargar en archivo SRT', saveSrt) : null,
      ].filter(Boolean));
    },

    phrase() {
      const c = selected();
      const inp = h('textarea', { rows: 2, value: c.words.map((w) => w.text).join(' '), 'aria-label': 'Frase' });
      openSheet('Editar frase', inp, { onClose: () => savePhrase(c, inp.value) });
      inp.focus();
    },

    phrases() {
      if (!timeline.chunks.length) return app.toast('Todavía no hay subtítulos');
      let list;
      const draw = () => {
        list.replaceChildren(...timeline.chunks.map((c) => {
          const text = c.words.map((w) => w.text).join(' ');
          const inp = h('input', { type: 'text', value: text, 'aria-label': `Frase en ${fmt(c.start)}`, onfocus: () => player.seek(c.start + 0.05), onchange: () => {
            savePhrase(c, inp.value);
            draw();
          }, onkeydown: (e) => e.key === 'Enter' && inp.blur() });
          return h('div', { class: 'phrase' }, h('button', { class: 'time', onclick: () => player.seek(c.start + 0.05) }, fmtd(c.start)), inp);
        }));
      };
      list = h('div', { class: 'stack' });
      draw();
      openSheet('Corregir subtítulos', list);
    },

    /** Editar borrando texto: lo dicho en el vídeo, palabra a palabra. */
    words() {
      const videos = [...new Set(timeline.pieces.filter((p) => p.item.kind !== 'image').map((p) => p.src))];
      if (!videos.length) return needClips();
      const missing = videos.filter((s) => !s.said);
      if (missing.length) {
        return openSheet('Editar por texto', [
          note('Takevo escribe todo lo que se dice en el vídeo. Después borras palabras o frases del texto y ese trozo desaparece del vídeo.'),
          title('Idioma del vídeo'), choices(CAPTION_LANGS, captionLang, (v) => setPrefs('lang', v)),
          h('button', { class: 'cta', html: `${icon('ai')}Escuchar el vídeo`, onclick: async () => {
            if (!(await listen(missing))) return;
            save();
            if (spokenTokens(timeline).some((t) => t.kind === 'word')) panels.words();
            else app.toast('No he oído voz en el vídeo');
          } }),
          note('Se hace en tu dispositivo, sin subir nada. La primera vez descarga la IA de voz (unos 80 MB).'),
        ]);
      }
      const tokens = spokenTokens(timeline);
      let picked = new Set();
      let anchor = -1; // primera palabra de una selección a mano
      const text = h('div', { class: 'said' });
      const cells = tokens.map((t, i) => h('button', {
        class: t.kind, 'aria-pressed': 'false', 'aria-label': t.kind === 'pause' ? `Pausa de ${num(t.b - t.a)} segundos` : null, onclick: () => tap(i),
      }, t.kind === 'pause' ? `${num(t.b - t.a)} s` : t.text));
      tokens.forEach((t, i) => {
        if (i && t.item.srcId !== tokens[i - 1].item.srcId) text.append(h('hr'));
        text.append(cells[i], ' ');
      });
      if (!tokens.some((t) => t.kind === 'word')) text.append(note('No se oye voz en lo que queda del vídeo.'));
      const del = h('button', { class: 'cta', onclick: () => {
        const old = timeline.duration;
        const y = $('edSheet').querySelector('.sheet-body').scrollTop;
        const first = tokens[Math.min(...picked)];
        const at = first.out;
        let ok = false;
        change(() => (ok = cutTokens(edit, tokens, picked)), { main: true });
        if (!ok) return app.toast('Tiene que quedar algo de vídeo');
        haptic(12);
        player.seek(Math.min(at, Math.max(0, timeline.duration - 0.05)));
        panels.words();
        $('edSheet').querySelector('.sheet-body').scrollTop = y;
        app.toast(`Cortados ${num(old - timeline.duration)} s`);
      } });
      const clear = h('button', { class: 'ghost', 'aria-label': 'Quitar la selección', html: icon('close'), onclick: () => pick([]) });
      const hint = note('Toca la primera palabra que quieras borrar y luego la última.');
      const play = h('button', { class: 'ghost', 'aria-label': 'Escuchar', html: icon('play'), onclick: () => {
        if (player.playing) return player.pause();
        if (picked.size) player.seek(Math.max(0, tokens[Math.min(...picked)].out - 1));
        player.play();
      } });
      const undo = h('button', { class: 'ghost', 'aria-label': 'Deshacer', html: icon('undo'), disabled: !history.past.length, onclick: () => {
        travel(history.undo());
        panels.words();
      } });
      const pick = (list, from = -1) => {
        picked = new Set(list);
        anchor = from;
        cells.forEach((c, i) => c.setAttribute('aria-pressed', String(picked.has(i))));
        const secs = [...picked].reduce((s, i) => s + (tokens[i].b - tokens[i].a) / (tokens[i].item.speed || 1), 0);
        del.textContent = `Borrar del vídeo · ${num(secs)} s`;
        del.hidden = clear.hidden = !picked.size;
        hint.hidden = !!picked.size;
      };
      const tap = (i) => {
        haptic(5);
        player.pause();
        if (anchor >= 0 && !picked.has(i)) {
          const [a, b] = i < anchor ? [i, anchor] : [anchor, i];
          return pick(Array.from({ length: b - a + 1 }, (_, k) => a + k), anchor);
        }
        if (picked.has(i)) {
          if (anchor >= 0) return pick([]);
          picked.delete(i); // de una propuesta se quita solo esa palabra
          return pick([...picked]);
        }
        if (picked.size) return pick([...picked, i]);
        player.seek(tokens[i].out + 0.01);
        return pick([i], i);
      };
      const quick = [['Repeticiones', findRepeats(tokens)], ['Muletillas', findFillers(tokens)], ['Pausas', findPauses(tokens)]]
        .filter(([, list]) => list.length)
        .map(([name, list]) => h('button', { onclick: () => {
          pick(list);
          cells[list[0]].scrollIntoView({ block: 'center', behavior: 'smooth' });
        } }, `${name} · ${name === 'Repeticiones' ? list.filter((x, k) => !k || x !== list[k - 1] + 1).length : list.length}`));
      pick([]);
      let now = -1;
      openSheet('Editar por texto', [
        quick.length ? h('div', { class: 'chips' }, quick) : null, hint, text,
        h('div', { class: 'said-bar' }, undo, play, clear, del),
      ].filter(Boolean), { onTime: (t) => {
        let i = tokens.length - 1;
        while (i >= 0 && tokens[i].out > t + 0.01) i--;
        if (i === now) return;
        cells[now]?.classList.remove('now');
        cells[i]?.classList.add('now');
        now = i;
        if (player.playing) cells[i]?.scrollIntoView({ block: 'nearest' });
      } });
    },

    silences() {
      const one = sel?.type === 'clip' ? sel.id : null;
      const run = (level) => {
        const old = timeline.duration;
        const n = edit.main.length;
        change(() => {
          edit.main = edit.main.flatMap((c) => (one && c.id !== one ? [c] : splitSilences(c, sources.get(c.srcId), level)));
        }, { main: true });
        closeSheet();
        const cut = old - timeline.duration;
        app.toast(cut > 0.05 ? `Fuera ${num(cut)} s de silencios${edit.main.length > n ? ` (${edit.main.length - n} cortes)` : ''}` : 'No hay silencios que quitar');
      };
      const trim = () => {
        const old = timeline.duration;
        change(() => {
          for (const c of edit.main) {
            const s = sources.get(c.srcId);
            if ((one && c.id !== one) || c.kind === 'image' || !s?.analysis.speech.length) continue;
            const [a, b] = autoRange(s.analysis);
            const x = Math.max(c.in, a);
            const y = Math.min(c.out, b);
            if (y - x > 0.2) Object.assign(c, { in: x, out: y });
          }
        }, { main: true });
        closeSheet();
        app.toast(`Principios y finales recortados: ${num(old - timeline.duration)} s menos`);
      };
      openSheet(one ? 'Silencios de este clip' : 'Silencios de todo el vídeo', [
        wide('silence', 'Quitar solo las pausas largas', () => run('suave')),
        wide('cut', 'Ritmo rápido: quitar todas las pausas', () => run('fuerte')),
        wide('split', 'Recortar solo el principio y el final', trim),
        note('Son cortes normales: puedes ajustarlos, recuperarlos con los tiradores o deshacer.'),
      ]);
    },

    effects() {
      openSheet('Efectos', [
        title('Zoom automático'), choices({ off: 'Sin zoom', alterno: 'Alterno en cada corte', acercar: 'Acercar poco a poco' }, () => edit.zoom, (v) => live(() => (edit.zoom = v))),
        title('Transición entre todos los clips'), choices(TRANSITIONS, () => {
          const s = new Set(edit.main.slice(1).map((c) => c.tr?.type || 'none'));
          return s.size === 1 ? [...s][0] : '';
        }, (v) => live(() => edit.main.forEach((c, i) => (c.tr = i && v !== 'none' ? { type: v, dur: c.tr?.dur || 0.5 } : null)))),
        note('Para una sola unión, toca el cuadradito blanco que hay entre dos clips. Los filtros y ajustes de color están al seleccionar un clip.'),
      ]);
    },

    format() {
      const tiles = h('div', { class: 'formats' });
      const re = slider('Encuadre vertical', 0, 1, 0.01, edit.reframe, (v) => (v < 0.35 ? 'arriba' : v > 0.65 ? 'abajo' : 'centro'), (v) => live(() => (edit.reframe = v)));
      const paint = () => {
        [...tiles.children].forEach((b) => b.classList.toggle('active', b.dataset.v === edit.format));
        re.hidden = edit.format === 'auto';
      };
      for (const [k, [label, a]] of Object.entries(FORMATS)) {
        const r = a || 0.72;
        const b = h('button', { onclick: () => {
          change(() => (edit.format = k));
          paint();
        } }, h('i', { style: `width:${r >= 1 ? 40 : 40 * r}px;height:${r >= 1 ? 40 / r : 40}px` }), h('b', {}, k === 'auto' ? 'Original' : k), k === 'auto' ? null : h('small', {}, label));
        b.dataset.v = k;
        tiles.append(b);
      }
      paint();
      openSheet('Formato', [tiles, re]);
    },

    background() {
      const sw = swatches(() => edit.bg.color, (c) => live(() => (edit.bg = { mode: 'color', color: c })));
      sw.hidden = edit.bg.mode !== 'color';
      openSheet('Fondo', [
        choices({ black: 'Negro', blur: 'Desenfocado', color: 'Color' }, () => edit.bg.mode, (v) => {
          live(() => (edit.bg = { ...edit.bg, mode: v }));
          sw.hidden = v !== 'color';
        }, 'seg-toggle'), sw,
        wide('frame', 'Encajar todos los clips (ver el fondo)', () => change(() => edit.main.forEach((c) => (c.fit = 'contain')))),
        wide('full', 'Llenar la pantalla con todos', () => change(() => edit.main.forEach((c) => (c.fit = 'cover')))),
        note('El fondo se ve cuando un clip no llena la pantalla.'),
      ]);
    },

    brand() {
      const l = edit.logo;
      const inp = $('edImage');
      inp.onchange = async () => {
        const f = inp.files?.[0];
        inp.value = '';
        if (!f) return;
        try {
          const a = await storeAsset(f, 'logo', f.name);
          change(() => (edit.logo = { ...edit.logo, assetId: a.id }));
          panels.brand();
        } catch {
          app.toast('No se pudo abrir la imagen');
        }
      };
      const setL = (k, v) => live(() => (edit.logo = { ...edit.logo, [k]: v }));
      const setP = (k, v) => live(() => (edit.progress = { ...edit.progress, [k]: v }));
      openSheet('Marca', [
        title('Logo o marca de agua'),
        l.assetId ? [
          choices({ tl: '↖', tr: '↗', bl: '↙', br: '↘' }, () => edit.logo.corner, (v) => setL('corner', v), 'seg-toggle'),
          slider('Tamaño', 0.05, 0.4, 0.01, l.size, pct, (v) => setL('size', v)), slider('Opacidad', 0.1, 1, 0.01, l.opacity, pct, (v) => setL('opacity', v)),
          wide('trash', 'Quitar logo', () => {
            change(() => (edit.logo = { ...edit.logo, assetId: null }));
            panels.brand();
          }, 'danger'),
        ] : wide('image', 'Elegir logo', () => inp.click()),
        title('Barra de progreso'), toggle('Mostrar barra de progreso', edit.progress.on, (v) => setP('on', v)),
        swatches(() => edit.progress.color, (v) => setP('color', v)),
        choices({ bottom: 'Abajo', top: 'Arriba' }, () => edit.progress.position, (v) => setP('position', v), 'seg-toggle'),
      ].flat());
    },

    cover() {
      if (!needClips()) return;
      const info = note('');
      const say = () => (info.textContent = edit.cover.time == null ? 'Portada: el principio del vídeo.' : `Portada: el momento ${fmtd(edit.cover.time)}.`);
      say();
      const t = h('input', { type: 'text', maxLength: 80, value: edit.cover.title, placeholder: 'Título (opcional)', 'aria-label': 'Título de la portada' });
      t.addEventListener('input', () => (edit.cover = { ...edit.cover, title: t.value }));
      openSheet('Portada', [
        info,
        wide('image', 'Usar el fotograma actual', () => {
          change(() => (edit.cover = { ...edit.cover, time: player.t }));
          say();
        }),
        t,
        toggle('Ponerla al principio del vídeo (se ve en el perfil)', edit.cover.firstFrame, (v) => (edit.cover = { ...edit.cover, firstFrame: v })),
        wide('down', 'Descargar portada (JPG)', async () => {
          commit();
          try {
            const { renderCover, exportDims } = await import('./export.js');
            const { width, height } = exportDims(timeline, { ...edit, resolution: edit.resolution === 'original' ? 1080 : edit.resolution });
            const cv = new OffscreenCanvas(width, height);
            await renderCover(cv.getContext('2d'), width, height, { timeline, edit, images, sources, cache: new Map() });
            app.download(await cv.convertToBlob({ type: 'image/jpeg', quality: 0.92 }), `${app.fileBase()}-portada.jpg`);
          } catch (err) {
            console.error(err);
            app.toast('No se pudo crear la portada');
          }
        }),
      ]);
    },
  };

  function openTransition(id) {
    const it = edit.main.find((c) => c.id === id);
    if (!it) return;
    const p = timeline.pieces.find((x) => x.item === it);
    const play = () => {
      player.seek(Math.max(0, p.outStart - 0.7));
      player.play();
      setTimeout(() => player.playing && player.t > p.outStart && player.pause(), 2200);
    };
    const dur = slider('Duración', 0.1, 1.5, 0.05, it.tr?.dur || 0.5, (v) => `${num(v, 2)} s`, (v) => live(() => it.tr && (it.tr = { ...it.tr, dur: v })));
    dur.hidden = !it.tr;
    openSheet('Transición', [
      choices(TRANSITIONS, () => it.tr?.type || 'none', (v) => {
        live(() => (it.tr = v === 'none' ? null : { type: v, dur: it.tr?.dur || 0.5 }));
        dur.hidden = !it.tr;
        if (it.tr) play();
      }), dur,
    ], { extra: forAll('Transición', (c, i) => (c.tr = i && it.tr ? { ...it.tr } : null)) });
  }

  function savePhrase(c, text) {
    const old = c.words.map((w) => w.text).join(' ');
    if (text.trim() === old) return;
    change(() => editPhrase(edit, c.words[0].src, c.words[0].i, c.words[c.words.length - 1].i, text));
  }

  function useTake(t) {
    const all = app.takes().get(t.seg) || [t];
    let i = all.indexOf(t);
    while (i > 0 && all[i].cont) i--;
    const round = [all[i]];
    while (all[i + 1]?.cont) round.push(all[++i]);
    const seg = t.seg;
    const at = edit.main.findIndex((c) => !c.asset && c.seg === seg);
    const o = edit.main[at];
    const clips = round.filter((x) => x.analysis).map((x, k) => {
      addTakeSource(x);
      const [a, b] = edit.autoTrim ? autoRange(x.analysis) : [0, x.analysis.duration];
      return newClip(sources.get(x.id), { in: a, out: b, look: o.look, lookK: o.lookK, adj: { ...o.adj }, volume: o.volume, flip: o.flip, fit: o.fit, tr: k ? null : o.tr, x: o.x, y: o.y, s: o.s, r: o.r });
    });
    if (!clips.length) return;
    (project().clips[seg] ??= {}).take = round[0].id;
    sel = { type: 'clip', id: (clips.find((c) => c.srcId === t.id) || clips[0]).id };
    change(() => {
      edit.main.splice(at, 0, ...clips);
      edit.main = edit.main.filter((x) => clips.includes(x) || x.asset || x.seg !== seg);
    }, { main: true });
    tracks.sel = sel;
  }

  /** Miniatura del fotograma actual de lo seleccionado (para los filtros). */
  function snapshot(height) {
    const s = selected();
    let img;
    let w;
    let hh;
    if (s?.type === 'image' || s?.item?.kind === 'image') {
      img = images.get(s.assetId) || s.src?.bitmap;
      w = img?.width;
      hh = img?.height;
    } else {
      const f = s?.type === 'video' ? player.pips?.get(s.id) : player.slots[player.cur].el;
      img = f?.img || f;
      w = img?.videoWidth;
      hh = img?.videoHeight;
    }
    if (!img || !w) return null;
    const cv = h('canvas', { width: Math.min(120, Math.round((w * height) / hh)), height });
    const k = Math.max(cv.width / w, height / hh);
    cv.getContext('2d').drawImage(img, (cv.width - w * k) / 2, 0, w * k, hh * k);
    return cv;
  }

  // ================================================================ subtítulos con IA

  const captionLang = () => prefs('lang', (app.voiceLang() || 'es').slice(0, 2));

  /** Muestras de los estilos, dibujadas con el mismo código que el vídeo. */
  function styleGrid(done) {
    const names = { ...Object.fromEntries(Object.entries(STYLES).map(([k, s]) => [`a-${k}`, s.name])), resaltado: 'Resaltado', karaoke: 'Relleno', grande: 'Grande', clasico: 'Clásico' };
    const sample = { chunks: [{ start: 0, end: 9, words: [{ text: 'Así', start: 0, end: 0.4 }, { text: 'queda', start: 0.5, end: 9 }] }] };
    const box = h('div', { class: 'cap-styles' });
    for (const [id, name] of Object.entries(names)) {
      const locked = limited() && isAnimated(id) && !FREE_STYLES.has(id);
      const cv2 = h('canvas', { width: 220, height: 112 });
      const base = isAnimated(id) ? STYLES[id.slice(2)] : null;
      const look = base ? { style: id, size: id === 'a-maquina' || id === 'a-minimal' ? 2.6 : 1.9, position: 0.5, upper: base.upper, accent: base.active || '#ffd400' }
        : { style: id, font: 'sans', size: id === 'grande' ? 2 : 2.7, position: 0.5, upper: false, color: '#ffffff', accent: '#ffd400', maxWords: 4 };
      loadFonts().then(() => drawCaptions(cv2.getContext('2d'), 220, 112, sample, 2.05, look));
      box.append(h('button', { class: edit.captions.style === id ? 'active' : '', 'aria-pressed': String(edit.captions.style === id), onclick: () => {
        haptic(5);
        if (locked) return app.openPro(`El estilo «${name}» es de Takevo Pro.`, done);
        change(() => (edit.captions = { ...edit.captions, style: id, ...(base ? { upper: base.upper, maxWords: base.words, ...(base.active ? { accent: base.active } : {}) } : {}) }));
        const y = $('edSheet').querySelector('.sheet-body')?.scrollTop || 0;
        done();
        $('edSheet').querySelector('.sheet-body').scrollTop = y;
      } }, cv2, h('span', {}, locked ? `${name} · Pro` : name)));
    }
    return box;
  }

  function saveSrt() {
    const p = (n, l = 2) => String(n).padStart(l, '0');
    const at = (s) => {
      const ms = Math.round(s * 1000);
      return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
    };
    const text = timeline.chunks.map((c, i) => `${i + 1}\n${at(c.start)} --> ${at(c.end)}\n${c.words.map((w) => w.text).join(' ')}\n`).join('\n');
    app.download(new Blob([text], { type: 'application/x-subrip' }), `${app.fileBase()}.srt`);
  }

  /** Guarda lo que se ha oído junto al archivo: así no hay que volver a escucharlo. */
  async function keepSaid(src, said) {
    src.said = said;
    if (src.take) {
      src.take.said = said;
      if (!src.take.deleted) await putTake(src.take);
    } else {
      const a = await getAsset(src.id);
      if (a) await putAsset({ ...a, said });
    }
  }

  /**
   * Transcribe cada vídeo en el dispositivo y deja las palabras en `src.said`.
   * @returns {Promise<number|null>} palabras oídas; null si se canceló o falló
   */
  async function listen(list) {
    closeSheet();
    player.pause();
    let cancel = null;
    let stopped = false;
    $('edBusyCancel').hidden = false;
    $('edBusyCancel').onclick = () => {
      stopped = true;
      cancel?.();
      busy(null);
    };
    busy('Preparando la IA de voz…');
    try {
      const mod = await import('../subti/js/transcribe.js');
      cancel = mod.cancelTranscription;
      let found = 0;
      for (const [i, src] of list.entries()) {
        const tag = list.length > 1 ? ` (${i + 1}/${list.length})` : '';
        busy(`Escuchando el vídeo…${tag}`);
        const audio = await mod.extractAudio(src.blob);
        if (stopped) return null;
        let words = !audio?.length ? [] : await mod.transcribe(audio, {
          language: captionLang(),
          quality: limited() ? 'fast' : prefs('quality', 'fast'),
          onEvent: (e) => {
            if (stopped) return;
            if (e.type === 'download') busy(`Descargando la IA de voz… ${Math.round((e.loaded / e.total) * 100)}% (solo la primera vez)`);
            else if (e.type === 'progress') busy(`Escribiendo lo que se oye… ${Math.round((e.done / e.total) * 100)}%${tag}`);
          },
        });
        if (stopped) return null;
        if (src.text && words.length) {
          // Con guion: los tiempos de la voz y la escritura exacta del guion.
          const { alignToScript } = await import('../subti/js/record.js');
          words = alignToScript(words, src.text);
        }
        const said = words.map((w) => ({ text: w.w, start: w.s, end: w.e }));
        await keepSaid(src, said).catch((err) => console.warn('Transcripción sin guardar', err));
        // Los subtítulos del guion solo se estimaban: ahora se sabe cuándo se dice cada palabra.
        if (src.text && said.length && !edit.words[src.id]) edit.words[src.id] = structuredClone(said);
        found += said.length;
      }
      refresh();
      return found;
    } catch (err) {
      if (stopped) return null;
      console.error(err);
      app.toast('No se pudo escuchar. La primera vez hace falta internet para descargar la IA.');
      return null;
    } finally {
      if (!stopped) busy(null);
      $('edBusyCancel').hidden = true;
    }
  }

  async function aiCaptions(list) {
    if (!list.length) return needClips();
    const found = await listen(list);
    if (found == null) return false;
    change(() => {
      for (const s of list) if (s.said?.length) edit.words[s.id] = structuredClone(s.said);
      edit.captions = { ...edit.captions, on: true };
    });
    app.toast(found ? 'Subtítulos listos' : 'No he oído voz en el vídeo');
    return found > 0;
  }

  // ================================================================ selección sobre la vista previa

  const stage = $('edStage');
  const cv = $('edCanvas');
  const box = $('edBox');

  /** Caja (en píxeles del canvas) de lo seleccionado: centro, tamaño y giro. */
  function boxOf(type, o) {
    const W = cv.width;
    const H = cv.height;
    if (type === 'layer') {
      const p = poseAt(o, clamp(player.t - o.start, 0, o.end - o.start));
      const s = layerSize(o, W, H, images, player.pips);
      return { x: p.x * W, y: p.y * H, w: s.w * p.s, h: s.h * p.s, r: p.r };
    }
    const a = o.src.analysis;
    const p = poseAt(o.item, srcTime(o, player.t));
    const k = baseScale(o.item, a.width, a.height, W, H) * p.s;
    return { x: (0.5 + p.x) * W, y: (0.5 + p.y) * H, w: a.width * k, h: a.height * k, r: p.r };
  }

  function drawBox() {
    const o = (sel?.type === 'layer' || sel?.type === 'clip') && !player.playing ? selected() : null;
    box.hidden = !o || !inRange();
    if (box.hidden) return;
    const r = cv.getBoundingClientRect();
    const s = stage.getBoundingClientRect();
    const k = r.width / cv.width;
    const b = boxOf(sel.type, o);
    box.className = sel.type === 'clip' ? 'clip' : b.h * k < 46 ? 'low' : '';
    box.style.cssText = `left:${r.left - s.left + b.x * k}px;top:${r.top - s.top + b.y * k}px;width:${b.w * k}px;height:${b.h * k}px;transform:translate(-50%,-50%) rotate(${b.r}deg)`;
  }
  new ResizeObserver(drawBox).observe(cv);

  {
    const pts = new Map();
    let g = null;
    const unit = (e) => {
      const r = cv.getBoundingClientRect();
      return { x: ((e.clientX - r.left) / r.width) * cv.width, y: ((e.clientY - r.top) / r.height) * cv.height };
    };
    const inside = (b, p, pad = 0) => {
      const a = (-b.r * Math.PI) / 180;
      const dx = p.x - b.x;
      const dy = p.y - b.y;
      return Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) <= b.w / 2 + pad && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) <= b.h / 2 + pad;
    };
    const pick = (p) => layersAt(edit, player.t).reverse().find((l) => inside(boxOf('layer', l), p, cv.width * 0.02));
    const onCaption = (p) => edit.captions.on && Math.abs(p.y / cv.height - edit.captions.position) < 0.05 && timeline.chunks.findIndex((c) => player.t >= c.start && player.t < c.end);
    const guides = (x, y) => {
      $('edGuideX').hidden = !x;
      $('edGuideY').hidden = !y;
      const r = cv.getBoundingClientRect();
      const s = stage.getBoundingClientRect();
      $('edGuideX').style.cssText = `left:${r.left - s.left + r.width / 2}px;top:${r.top - s.top}px;height:${r.height}px`;
      $('edGuideY').style.cssText = `top:${r.top - s.top + r.height / 2}px;left:${r.left - s.left}px;width:${r.width}px`;
    };
    const begin = () => {
      const o = selected();
      const it = selItem();
      if (!it || !inRange()) return false;
      g.pose = poseAt(it, localT());
      g.base = boxOf(sel.type, o);
      return true;
    };
    const two = () => {
      const [a, b] = [...pts.values()];
      return { d: Math.hypot(a.x - b.x, a.y - b.y), a: Math.atan2(a.y - b.y, a.x - b.x) };
    };

    stage.addEventListener('pointerdown', (e) => {
      if (e.target.closest('[data-box]') && e.target.closest('[data-box]').dataset.box !== 'turn') return;
      if (!timeline.pieces.length || e.button > 0) return;
      stage.setPointerCapture(e.pointerId);
      const p = unit(e);
      pts.set(e.pointerId, p);
      if (pts.size === 2 && g) {
        if (g.mode === 'none' && !sel) select({ type: 'clip', id: player.piece.item.id }, { seek: false });
        if (begin()) Object.assign(g, { mode: 'pinch', two: two(), moved: true });
        return;
      }
      if (pts.size > 2) return;
      const wasPlaying = player.playing;
      player.pause();
      g = { mode: 'none', p0: p, moved: false, wasPlaying };
      if (e.target.closest('[data-box="turn"]')) {
        if (begin()) {
          const b = g.base;
          Object.assign(g, { mode: 'turn', d0: Math.hypot(p.x - b.x, p.y - b.y), a0: Math.atan2(p.y - b.y, p.x - b.x) });
        }
        return;
      }
      const hit = pick(p);
      const cap = hit ? -1 : onCaption(p);
      if (hit) g.hit = { type: 'layer', id: hit.id };
      else if (cap !== false && cap >= 0) Object.assign(g, { hit: { type: 'caption', id: String(cap) }, pos: edit.captions.position });
    });

    stage.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId) || !g) return;
      const p = unit(e);
      pts.set(e.pointerId, p);
      const it = () => selItem();
      if (g.mode === 'pinch') {
        if (pts.size < 2) return;
        const n = two();
        let r = g.pose.r + ((n.a - g.two.a) * 180) / Math.PI;
        r = Math.abs(r - Math.round(r / 90) * 90) < 4 ? Math.round(r / 90) * 90 : r;
        live(() => setPose(it(), localT(), { s: clamp((g.pose.s * n.d) / g.two.d, 0.05, 8), r }));
        return;
      }
      if (g.mode === 'turn') {
        const b = g.base;
        let r = g.pose.r + ((Math.atan2(p.y - b.y, p.x - b.x) - g.a0) * 180) / Math.PI;
        r = Math.abs(r - Math.round(r / 90) * 90) < 4 ? Math.round(r / 90) * 90 : r;
        live(() => setPose(it(), localT(), { s: clamp((g.pose.s * Math.hypot(p.x - b.x, p.y - b.y)) / g.d0, 0.05, 8), r }));
        return;
      }
      if (!g.moved && Math.hypot(p.x - g.p0.x, p.y - g.p0.y) < cv.width * 0.012) return;
      if (!g.moved) {
        g.moved = true;
        if (g.hit?.type === 'caption') g.mode = 'caption';
        else {
          if (g.hit && sel?.id !== g.hit.id) select(g.hit, { seek: false });
          g.mode = begin() ? 'drag' : 'idle';
        }
      }
      if (g.mode === 'caption') live(() => (edit.captions = { ...edit.captions, position: clamp(g.pos + (p.y - g.p0.y) / cv.height, 0.05, 0.95) }));
      else if (g.mode === 'drag') {
        const mid = sel.type === 'clip' ? 0 : 0.5;
        let x = g.pose.x + (p.x - g.p0.x) / cv.width;
        let y = g.pose.y + (p.y - g.p0.y) / cv.height;
        const sx = Math.abs(x - mid) < 0.015;
        const sy = Math.abs(y - mid) < 0.012;
        if (sx) x = mid;
        if (sy) y = mid;
        if ((sx && !g.sx) || (sy && !g.sy)) haptic(5);
        Object.assign(g, { sx, sy });
        guides(sx, sy);
        live(() => setPose(it(), localT(), { x, y }));
      }
    });

    const end = (e) => {
      if (!pts.delete(e.pointerId) || !g || pts.size) return;
      guides(false, false);
      if (!g.moved && g.mode === 'none' && e.type === 'pointerup') {
        const again = g.hit && sel?.id === g.hit.id && sel.type === g.hit.type;
        if (g.hit?.type === 'layer' && again && selected()?.type === 'text') ops.editText();
        else if (g.hit) select(g.hit, { seek: false });
        else if (sel) select(null);
        else if (!g.wasPlaying) player.play();
      }
      g = null;
      commit();
    };
    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);
    stage.addEventListener('wheel', (e) => {
      const it = selItem();
      if (!it || !inRange()) return;
      e.preventDefault();
      live(() => setPose(it, localT(), { s: clamp(poseAt(it, localT()).s * Math.exp(-e.deltaY * 0.0015), 0.05, 8) }));
      clearTimeout(stage.wheelEnd);
      stage.wheelEnd = setTimeout(commit, 300);
    }, { passive: false });
    box.querySelector('[data-box="del"]').addEventListener('click', ops.remove);
    box.querySelector('[data-box="edit"]').addEventListener('click', () => (selected()?.type === 'text' ? ops.editText() : ops.duplicate()));
  }

  // ================================================================ exportar

  function openExport() {
    if (!timeline.pieces.length) return;
    closeSheet();
    player.pause();
    const page = $('edExport');
    const body = h('div', { class: 'exp-body' });
    const cover = h('canvas', { class: 'exp-cover' });
    const estimate = note('');
    const say = async () => {
      const { exportDims } = await import('./export.js');
      const { width, height } = exportDims(timeline, edit);
      const mb = (width * height * Math.max(30, edit.fps) * 0.15 * timeline.duration) / 8e6;
      estimate.textContent = `${width}×${height} · ${fmt(timeline.duration)} · hasta ${mb < 10 ? num(mb) : Math.round(mb)} MB`;
    };
    const setup = () => {
      body.replaceChildren(
        cover,
        h('div', { class: 'stack' },
          title('Resolución'), choices({ 720: '720p', 1080: '1080p', 1440: '2K', 2160: '4K', original: 'Original' }, () => edit.resolution, (v) => {
            if (limited() && (v === 'original' || Number(v) > FREE_MAX)) return app.openPro('Exportar en 2K o 4K es de Takevo Pro.');
            edit.resolution = v === 'original' ? v : Number(v);
            say();
            resLabel();
          }, 'seg-toggle'),
          title('Fotogramas por segundo'), choices({ 24: '24', 30: '30', 60: '60' }, () => edit.fps, (v) => {
            edit.fps = Number(v);
            say();
          }, 'seg-toggle'),
          estimate, h('button', { class: 'cta', html: `${icon('up')}Exportar`, onclick: run })),
      );
      cover.width = cv.width;
      cover.height = cv.height;
      cover.getContext('2d').drawImage(cv, 0, 0);
      say();
    };
    const close = () => {
      exporting?.abort();
      page.hidden = true;
      page.querySelector('video')?.pause();
      if (url) URL.revokeObjectURL(url);
    };
    let url = null;
    const run = async () => {
      commit();
      exporting = new AbortController();
      const bar = h('i');
      const p = h('b', { class: 'exp-pct' }, '0%');
      const left = note('Preparando…');
      const t0 = performance.now();
      body.replaceChildren(h('div', { class: 'exp-run' }, cover, h('div', { class: 'exp-over' }, p)), h('div', { class: 'progress' }, bar), left, note('No cierres ni bloquees el móvil mientras se exporta.'),
        h('button', { class: 'ghost', onclick: () => exporting?.abort() }, 'Cancelar'));
      let lock = null;
      try {
        lock = await navigator.wakeLock?.request('screen').catch(() => null);
        const mod = await import('./export.js');
        const onProgress = (k) => {
          p.textContent = `${Math.floor(k * 100)}%`;
          bar.style.width = `${k * 100}%`;
          const s = (performance.now() - t0) / 1000;
          if (k > 0.03) left.textContent = `Quedan unos ${fmt((s / k) * (1 - k))}`;
        };
        // Plan gratis (solo cuando la tienda esté activa): hasta 1080p, con marca de agua.
        const free = limited();
        const out = free && !(Number(edit.resolution) <= FREE_MAX) ? { ...edit, resolution: FREE_MAX } : edit;
        const r = !free && mod.isPlainEdit(edit, timeline)
          ? await mod.joinClips(timeline.pieces.map((x) => x.src.blob), { resolution: edit.resolution, onProgress })
          : await mod.exportEdited({ timeline, edit: out, watermark: free, images, sources, signal: exporting.signal, onProgress });
        url = URL.createObjectURL(r.blob);
        const file = new File([r.blob], `${app.fileBase()}.${r.ext}`, { type: r.mime });
        const can = navigator.canShare?.({ files: [file] });
        body.replaceChildren(...[
          h('video', { src: url, controls: true, playsInline: true, class: 'exp-video' }),
          h('h2', {}, '¡Listo para publicar!'),
          note(`${r.width}×${r.height} · ${num(r.blob.size / 1048576)} MB · ${r.mode}`),
          can ? h('button', { class: 'cta', html: `${icon('share')}Compartir`, onclick: () => navigator.share({ files: [file], title: project().name }).catch(() => {}) }) : null,
          h('button', { class: can ? 'ghost' : 'cta', html: `${icon('down')}Guardar vídeo`, onclick: () => app.download(file, file.name) }),
          h('button', { class: 'ghost', onclick: close }, 'Volver al editor'),
        ].filter(Boolean));
        haptic(30);
      } catch (err) {
        if (err?.name !== 'AbortError') {
          console.error(err);
          app.toast(`No se pudo exportar: ${err?.message || err}`);
        }
        setup();
      } finally {
        exporting = null;
        lock?.release?.().catch(() => {});
      }
    };
    page.replaceChildren(h('header', {}, h('button', { class: 'round', 'aria-label': 'Cerrar', html: icon('close'), onclick: () => {
      if (exporting && !confirm('¿Cancelar la exportación?')) return;
      close();
    } }), h('strong', {}, 'Exportar')), body);
    setup();
    page.hidden = false;
  }

  const resLabel = () => ($('edRes').textContent = edit.resolution === 'original' ? 'Original' : { 1440: '2K', 2160: '4K' }[edit.resolution] || `${edit.resolution}p`);

  // ================================================================ botones fijos y teclado

  $('edPlay').innerHTML = icon('play');
  $('edUndo').innerHTML = icon('undo');
  $('edRedo').innerHTML = icon('redo');
  $('edKey').innerHTML = icon('key');
  $('edFull').innerHTML = icon('full');
  $('edPlay').addEventListener('click', () => (player.playing ? player.pause() : player.play()));
  $('edUndo').addEventListener('click', () => travel(history.undo()));
  $('edRedo').addEventListener('click', () => travel(history.redo()));
  $('edKey').addEventListener('click', ops.key);
  $('edFull').addEventListener('click', () => {
    view.classList.toggle('full');
    select(null);
  });
  $('edExportTop').addEventListener('click', openExport);
  $('edRes').addEventListener('click', openExport);
  document.addEventListener('keydown', (e) => {
    if (!visible || !$('edExport').hidden || e.target.closest?.('input:not([type="range"]),textarea,select')) return;
    const k = e.key.toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    if (k === ' ') player.playing ? player.pause() : player.play();
    else if (mod && k === 'z') travel(e.shiftKey ? history.redo() : history.undo());
    else if (mod && k === 'y') travel(history.redo());
    else if (mod && k === 'd' && sel && sel.type !== 'caption') ops.duplicate();
    else if ((k === 's' || (mod && k === 'b')) && !(mod && k === 's')) ops.split();
    else if ((k === 'delete' || k === 'backspace') && sel) ops.remove();
    else if (k === 'arrowleft' || k === 'arrowright') player.seek(player.t + (k === 'arrowleft' ? -1 : 1) * (e.shiftKey ? 1 : 1 / 30));
    else if (k === '+' || k === '-') tracks.zoom(k === '+' ? 1.25 : 0.8);
    else if (k === 'escape') sheet ? closeSheet() : select(null);
    else return;
    e.preventDefault();
  });
  view.addEventListener('dragover', (e) => e.preventDefault());
  view.addEventListener('drop', (e) => {
    e.preventDefault();
    const files = [...(e.dataTransfer?.files || [])];
    const media = files.filter((f) => /^(video|image)\//.test(f.type));
    if (media.length) importFiles(media);
    const snd = files.find((f) => f.type.startsWith('audio/'));
    if (snd && needClips()) addSound(snd, snd.name.replace(/\.[^.]+$/, ''));
  });

  // ================================================================ ciclo de vida

  function takeSnapshotForHome() {
    const p = project();
    if (!p || !timeline.pieces.length || !player.piece || cv.width < 10) return;
    try {
      const c = h('canvas', { width: 180, height: Math.round((180 * cv.height) / cv.width) });
      c.getContext('2d').drawImage(cv, 0, 0, c.width, c.height);
      p.thumb = c.toDataURL('image/jpeg', 0.7);
      save();
    } catch {
      /* sin miniatura */
    }
  }

  async function open() {
    const run = ++loadId;
    const p = project();
    sel = null;
    toolsKey = '';
    for (const m of [sources, images]) m.clear();
    tracks.clear();
    proxies.clear();
    player.release();
    $('edName').textContent = p.name;
    busy('Abriendo el proyecto…');
    $('edBusyCancel').hidden = true;
    loadFonts().then(() => visible && player.draw());

    const takes = [...app.takes().values()].flat();
    for (const [i, t] of takes.entries()) {
      if (!t.analysis?.peaks) busy(`Analizando los clips… ${i + 1}/${takes.length}`);
      await ensureTake(t);
      if (run !== loadId) return;
      addTakeSource(t);
    }
    const old = p.edit || {};
    edit = isModern(old) ? normalize(old) : migrate(p, app.segments(), app.takes());
    const used = new Set([edit.logo.assetId, ...edit.main.map((c) => c.srcId), ...edit.layers.map((l) => l.assetId), ...edit.audio.map((a) => a.assetId)]);
    const stored = await assetsFor(p.id);
    const light = new Map(stored.filter((a) => a.kind === 'proxy').map((a) => [a.id, a.blob]));
    for (const a of stored) {
      if (run !== loadId) return;
      if (a.kind === 'proxy') {
        const id = a.id.slice(3);
        if (!used.has(id) && !sources.has(id)) await deleteAsset(a.id);
        continue;
      }
      // Lo que ya no se usa (se quitó en otra sesión) deja de ocupar sitio.
      if (!used.has(a.id)) await deleteAsset(a.id);
      else {
        if (!a.analysis && a.kind !== 'image' && a.kind !== 'logo') busy('Analizando el audio…');
        await addAssetSource(a).catch((err) => console.error('Archivo ilegible', a.name, err));
      }
    }
    if (run !== loadId) return;
    for (const s of sources.values()) if (light.has(lightId(s.id))) s.light = light.get(lightId(s.id));
    // Un clip traído de fuera no puede durar más que su archivo.
    for (const c of edit.main) {
      const d = sources.get(c.srcId)?.analysis?.duration;
      if (c.kind === 'video' && d && c.out > d) c.out = d;
    }
    syncTakes(edit, app.takes());
    timeline = { pieces: [], chunks: [], duration: 0 };
    refresh();
    history.reset(edit);
    commit();
    save();
    resLabel();
    tracks.fit(28);
    busy(null);
  }

  return {
    async show() {
      if (visible) return;
      visible = true;
      await open();
    },
    hide() {
      if (!visible) return;
      closeSheet();
      takeSnapshotForHome();
      visible = false;
      loadId++;
      view.classList.remove('full');
      player.release();
      proxies.clear();
      tracks.clear();
      busy(null);
    },
    /** El proyecto abierto ha cambiado. */
    async refresh() {
      if (visible) await open();
    },
    /** Analiza en segundo plano una toma recién grabada (así el editor se abre al momento). */
    async analyzeInBackground(take) {
      await ensureTake(take);
    },
    importFiles,
    /** Vídeo → subtítulos animados, de un toque. */
    async quickCaptions(files) {
      await importFiles(files);
      const list = timeline.pieces.filter((p) => p.item.kind !== 'image').map((p) => p.src);
      if (!list.length) return;
      const base = STYLES.pop;
      change(() => (edit.captions = { ...edit.captions, on: true, style: 'a-pop', upper: base.upper, maxWords: base.words, accent: base.active, position: 0.7 }));
      if (await aiCaptions(list)) {
        panels.captions();
        player.seek(Math.min(timeline.duration, (timeline.chunks[0]?.start ?? 0) + 0.25));
      }
    },
    /** Para pruebas automáticas. */
    debug: () => ({ edit, timeline, player, tracks, sel, select, ops, panels, sources, history, proxies }),
  };
}
