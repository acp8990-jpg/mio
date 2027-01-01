import {
  listProjects, getProject, putProject, deleteProject, takesFor, putTake, deleteTake, uid, getAsset, putAsset, deleteAsset, assetsFor,
  loadJSON, saveJSON, loadText, requestPersistence,
} from './storage.js';
import { openJournal, recoverRecordings, askPersistence, freeSpace, remapIds } from './safety.js';
import { safetyPanel, rescueDialog } from './safety-ui.js';
import { lastRound } from './model.js';
import { startCapture, canDirect } from './capture.js';
import { moveFromSubti, convertSubti, saveConverted } from './from-subti.js';
import { openPro, proLabel, pendingKey, refreshLicense, paymentsReady } from './pro.js';
import { createEditor } from './editor.js';
import { icon, h } from './icons.js';
import { Camera, outputSize } from './camera.js';
import { ADJUST_DEFAULTS, PRESETS } from './grade.js';
import { tokenize, ScriptMatcher, SpeechFollower, LevelFollower, speechSupported } from './voice.js';

const $ = (id) => document.getElementById(id);
/** Icono del sprite de index.html (+ etiqueta corta opcional, para las herramientas de la cámara). */
const ICON = (name, label) => `<svg><use href="#i-${name}"/></svg>${label ? `<small>${label}</small>` : ''}`;
const SETTINGS_KEY = 'teleclip.settings';

const DEFAULTS = {
  splitMode: 'paragraphs',
  speed: 5,
  fontSize: 34,
  boxHeight: 38,
  bgOpacity: 55,
  countdown: 3,
  quality: 1080,
  orientation: 'vertical',
  fps: 30,
  bitrateLevel: 'high',
  engine: 'compat', // con efectos: compat (MediaRecorder) | fast (WebCodecs)
  noiseSuppression: true,
  echoCancellation: true,
  autoGainControl: true,
  voiceMode: 'speech',
  voiceLang: 'es-ES',
  voiceSens: 50,
  adjust: {},
  preset: 'natural',
  bgBlur: 0,
  bgMode: null, // none | blur | color | image
  bgColor: '#1f2a44',
  boxPos: {}, // posición del texto por orientación de pantalla: { portrait: {x,y,w}, landscape: {...} } en %
  projectId: null,
  mirror: false,
  autoAdvance: true,
  autoStop: false,
  facing: 'user',
  framing: 'auto', // auto (amplio con la frontal) | wide | fill
};

const state = {
  settings: loadJSON(SETTINGS_KEY, DEFAULTS),
  segments: [],
  project: null,
  takes: new Map(), // seg -> [tomas] (de más antigua a más reciente)
  current: 0,
  recorder: null,
  words: [],
  spans: [],
  matcher: null,
  readPos: 0,
  session: new Set(), // tomas grabadas desde que se abrió la app
  armed: null, // clip señalado para borrar
  following: false,
  activeVoice: 'off',
  voiceSpeaking: false,
  recording: false,
  recStart: 0,
  scrolling: false,
  countingDown: false,
  wakeLock: null,
};

const hasTake = (seg) => (state.takes.get(seg) || []).length > 0;
function currentTake(seg) {
  const list = state.takes.get(seg) || [];
  const id = state.project?.clips?.[seg]?.take;
  return list.find((t) => t.id === id) || list[list.length - 1] || null;
}

// ---------------------------------------------------------------- guion

export function splitScript(text, mode) {
  const t = text.replace(/\r\n?/g, '\n').trim();
  if (!t) return [];
  let parts;
  switch (mode) {
    case 'lines':
      parts = t.split('\n');
      break;
    case 'sentences':
      parts = t.replace(/\s*\n\s*/g, ' ').match(/[^.!?…]+(?:[.!?…]+["'»”)\]]*|$)/g) || [];
      break;
    case 'none':
      parts = [t];
      break;
    default:
      parts = t.split(/\n\s*\n/);
  }
  return parts.map((s) => s.trim()).filter(Boolean);
}

const scriptEl = $('script');
let saveTimer = 0;

function updateSegments() {
  state.segments = splitScript(scriptEl.value, state.project?.splitMode || 'paragraphs');
  const chars = scriptEl.value.length;
  const words = scriptEl.value.trim() ? scriptEl.value.trim().split(/\s+/).length : 0;
  $('charCount').textContent = `${chars.toLocaleString('es')} caracteres · ${words.toLocaleString('es')} palabras`;
  $('segCount').textContent = `(${state.segments.length})`;
  renderSegPreview();
  $('goRecord').disabled = state.segments.length === 0;
}

function renderSegPreview() {
  const list = $('segPreview');
  list.replaceChildren();
  state.segments.forEach((text, i) => {
    const li = document.createElement('li');
    const num = document.createElement('span');
    num.className = 'seg-num';
    num.textContent = i + 1;
    const body = document.createElement('span');
    body.className = 'seg-text';
    body.textContent = text;
    const st = document.createElement('span');
    const take = currentTake(i);
    const n = (state.takes.get(i) || []).length;
    st.className = 'seg-state' + (take ? ' done' : '');
    st.textContent = take ? `✓ ${fmtTime(take.duration)}${n > 1 ? ` · ${n} tomas` : ''}` : '—';
    li.append(num, body, st);
    li.addEventListener('click', () => openRecorder(i));
    list.append(li);
  });
}

scriptEl.addEventListener('input', () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    state.project.script = scriptEl.value;
    saveProject();
    updateSegments();
  }, 250);
});

$('splitMode').addEventListener('change', (e) => {
  state.project.splitMode = e.target.value;
  saveProject();
  updateSegments();
});

$('importBtn').addEventListener('click', () => $('importFile').click());
$('importFile').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  scriptEl.value = await file.text();
  state.project.script = scriptEl.value;
  saveProject();
  updateSegments();
  e.target.value = '';
  toast(`Guion importado: ${file.name}`);
});

$('goRecord').addEventListener('click', () => {
  const firstMissing = state.segments.findIndex((_, i) => !hasTake(i));
  openRecorder(firstMissing === -1 ? 0 : firstMissing);
});

// ---------------------------------------------------------------- proyectos

let projectSaveTimer = 0;
function saveProject() {
  clearTimeout(projectSaveTimer);
  const p = state.project;
  pendingSave = p;
  projectSaveTimer = setTimeout(flushProject, 150);
}
let pendingSave = null;
/** Guarda ya lo que estuviera pendiente. */
async function flushProject() {
  clearTimeout(projectSaveTimer);
  const p = pendingSave;
  pendingSave = null;
  if (!p) return;
  await putProject(p).catch((err) => {
    console.error(err);
    toast('No se pudo guardar el proyecto');
  });
}
window.addEventListener('pagehide', flushProject);

function newProjectData(name, script = '') {
  const now = Date.now();
  return { id: uid(), name, createdAt: now, updatedAt: now, script, splitMode: 'paragraphs', clips: {}, edit: {}, order: null };
}

async function loadProject(id) {
  await flushProject();
  let p = id ? await getProject(id) : null;
  if (!p) {
    const all = await listProjects();
    p = all.sort((a, b) => b.updatedAt - a.updatedAt)[0];
  }
  if (!p) {
    // Primer uso: proyecto nuevo con el guion que hubiera de versiones anteriores.
    p = newProjectData('Mi primer vídeo', loadText('teleclip.script'));
    await putProject(p);
  }
  p.clips ??= {};
  state.project = p;
  setSetting('projectId', p.id);
  scriptEl.value = p.script || '';
  $('splitMode').value = p.splitMode || 'paragraphs';
  state.takes = new Map();
  for (const t of (await takesFor(p.id)).sort((a, b) => a.createdAt - b.createdAt)) {
    if (!state.takes.has(t.seg)) state.takes.set(t.seg, []);
    state.takes.get(t.seg).push(t);
  }
  updateBadge();
  updateSegments();
  $('projectName').value = p.name;
  await editor.refresh();
}

/** ¿Proyecto sin nada dentro? Se reutiliza en vez de acumular proyectos vacíos. */
const isBlank = (p, takes) => !p.script?.trim() && !takes && !p.edit?.main?.length;

async function newProject(name) {
  const cur = state.project;
  if (cur && isBlank(cur, state.takes.size)) {
    cur.name = name;
    cur.createdAt = Date.now();
    await putProject(cur);
    await loadProject(cur.id);
    return;
  }
  const p = newProjectData(name);
  await putProject(p);
  await loadProject(p.id);
}

const autoName = () => `Vídeo ${new Date().toLocaleDateString('es', { day: 'numeric', month: 'short' })}, ${new Date().toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}`;

async function renderHome() {
  await flushProject();
  const all = (await listProjects()).sort((a, b) => b.updatedAt - a.updatedAt);
  const cards = [];
  for (const p of all) {
    const own = p.id === state.project?.id;
    const n = own ? state.takes.size : p.script?.trim() || p.edit?.main?.length ? 1 : (await takesFor(p.id)).length;
    if (isBlank(p, n)) continue;
    const words = p.script?.trim() ? p.script.trim().split(/\s+/).length : 0;
    const info = p.edit?.main?.length ? fmtTime(p.duration) : n && !words ? 'Con tomas grabadas' : `Guion · ${words} palabras`;
    const open = async () => {
      await loadProject(p.id);
      showView(p.edit?.main?.length || (!p.script?.trim() && n) ? 'clips' : 'script');
    };
    cards.push(h('article', { class: 'proj' },
      h('button', { class: 'proj-main', onclick: open, 'aria-label': `Abrir ${p.name}` },
        p.thumb ? h('img', { src: p.thumb, alt: '' }) : h('span', { class: 'proj-ph', html: icon(p.edit?.main?.length ? 'camera' : 'prompter') }),
        h('b', {}, p.name), h('small', {}, `${info} · ${new Date(p.updatedAt).toLocaleDateString('es', { day: 'numeric', month: 'short' })}`)),
      h('button', { class: 'proj-menu', 'aria-label': `Opciones de ${p.name}`, html: icon('dots'), onclick: () => projectMenu(p) })));
  }
  $('homeList').replaceChildren(...(cards.length ? cards : [h('p', { class: 'empty' }, 'Aquí aparecerán tus vídeos. Se guardan solo en este dispositivo.')]));
}

function projectMenu(p) {
  const close = () => dlg.remove();
  const act = (ic, label, fn, cls = '') => h('button', { class: `wide ${cls}`, html: `${icon(ic)}<span>${label}</span>`, onclick: async () => {
    close();
    await fn();
    renderHome();
  } });
  const dlg = h('div', { class: 'menu-back', onclick: (e) => e.target === dlg && close() }, h('div', { class: 'menu', role: 'dialog', 'aria-label': p.name },
    h('strong', {}, p.name),
    act('prompter', 'Abrir el guion', async () => {
      await loadProject(p.id);
      showView('script');
    }),
    act('edit', 'Renombrar', async () => {
      const name = prompt('Nuevo nombre', p.name)?.trim();
      if (!name) return;
      p.name = name;
      if (state.project.id === p.id) state.project.name = name;
      await putProject(p);
    }),
    act('copy', 'Duplicar guion y estilo', async () => {
      const q = newProjectData(`${p.name} (copia)`, p.script);
      q.splitMode = p.splitMode;
      const e = structuredClone(p.edit || {});
      // Se copian los estilos, no los clips ni los archivos (son del proyecto original).
      if (e.main) Object.assign(e, { main: [], known: [], words: {}, audio: [], layers: (e.layers || []).filter((l) => l.type === 'text' || l.type === 'emoji') });
      delete e.music;
      delete e.overlays;
      if (e.logo) e.logo.assetId = null;
      if (e.cover) e.cover = { ...e.cover, time: null };
      q.edit = e;
      await putProject(q);
      toast('Proyecto nuevo con el mismo guion y estilo');
    }),
    act('trash', 'Borrar', async () => {
      if (!confirm(`¿Borrar «${p.name}» con todos sus vídeos? No se puede deshacer.`)) return;
      if (pendingSave?.id === p.id) pendingSave = null;
      await deleteProject(p.id);
      if (state.project.id === p.id) await loadProject(null);
    }, 'danger')));
  document.body.append(dlg);
}

document.querySelectorAll('[data-icon]').forEach((el) => (el.innerHTML = icon(el.dataset.icon)));
$('homeNew').addEventListener('click', () => $('homeFiles').click());
$('homeFiles').addEventListener('change', async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length) return;
  await newProject(autoName());
  await showView('clips');
  editor.importFiles(files);
});
$('homeCaptions').addEventListener('click', () => $('homeCapFile').click());
$('homeCapFile').addEventListener('change', (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (f) captionVideo(f);
});
async function captionVideo(file) {
  await newProject(file.name?.replace(/\.[^.]+$/, '').slice(0, 60) || autoName());
  await showView('clips');
  editor.quickCaptions([file]);
}

function paintPro() {
  $('homePro').textContent = proLabel();
}
const showPro = (reason, extra = {}) => openPro({ reason, toast, ...extra, onChange: () => {
  paintPro();
  extra.onChange?.();
} });
$('homePro').addEventListener('click', () => showPro());

$('homePrompter').addEventListener('click', async () => {
  await newProject(autoName());
  showView('script');
  scriptEl.focus();
});
$('scriptBack').addEventListener('click', () => showView('home'));
$('scriptEdit').addEventListener('click', () => showView('clips'));
$('projectName').addEventListener('change', (e) => {
  state.project.name = e.target.value.trim() || state.project.name;
  e.target.value = state.project.name;
  saveProject();
});

// ---------------------------------------------------------------- navegación

function showView(name) {
  for (const v of ['home', 'script', 'record', 'clips']) $(`view-${v}`).hidden = v !== name;
  let ready;
  if (name === 'clips') ready = editor.show();
  else editor.hide();
  if (name === 'script') renderSegPreview();
  if (name === 'home') {
    renderHome();
    safety.refresh();
    setTimeout(applyUpdate, 1000);
  }
  window.scrollTo(0, 0);
  return ready;
}

// ---------------------------------------------------------------- ajustes

function setSetting(key, value) {
  state.settings[key] = value;
  saveJSON(SETTINGS_KEY, state.settings);
  applySettings();
}

const voiceMode = () =>
  state.settings.voiceMode === 'speech' && !speechSupported() ? 'level' : state.settings.voiceMode;

function bitrates() {
  const s = state.settings;
  const { width, height } = outputSize(s.quality, s.orientation);
  const bpp = { standard: 0.08, high: 0.15, max: 0.25 }[s.bitrateLevel] ?? 0.15;
  return {
    video: Math.min(80_000_000, Math.round(width * height * s.fps * bpp)),
    audio: { standard: 128_000, high: 192_000, max: 256_000 }[s.bitrateLevel] ?? 192_000,
    width,
    height,
  };
}

function applySettings() {
  const s = state.settings;
  const p = $('prompter');
  p.style.setProperty('--font', `${s.fontSize}px`);
  p.style.setProperty('--box-h', `${s.boxHeight}vh`);
  p.style.setProperty('--bg-a', String(s.bgOpacity / 100));
  p.classList.toggle('mirror', s.mirror);
  $('speedVal').textContent = s.speed;
  $('fontVal').textContent = `${s.fontSize}px`;
  $('heightVal').textContent = `${s.boxHeight}%`;
  $('boxHeight').value = String(s.boxHeight);
  $('opacityVal').textContent = `${s.bgOpacity}%`;
  $('preview').classList.toggle('mirror', s.facing === 'user');

  const horizontal = s.orientation === 'horizontal';
  const ob = $('orientBtn');
  ob.innerHTML = ICON(horizontal ? 'ratio-h' : 'ratio-v', horizontal ? '16:9' : '9:16');
  $('view-record').classList.toggle('horizontal', horizontal);
  document.querySelectorAll('#orientToggle button').forEach((b) =>
    b.classList.toggle('active', b.dataset.orient === s.orientation),
  );

  const vm = voiceMode();
  $('voiceBtn').innerHTML = { speech: ICON('mic', 'Voz'), level: ICON('mic', 'Al hablar'), off: ICON('speed', 'Fijo') }[vm];
  const fr = framing();
  $('framingLabel').textContent = s.framing === 'auto' ? `Auto · ${fr === 'wide' ? 'amplio' : 'lleno'}` : fr === 'wide' ? 'Amplio' : 'Llenar';
  $('framingBtn').classList.toggle('on', fr === 'wide');
  document.querySelectorAll('#framingToggle button').forEach((b) => b.classList.toggle('active', b.dataset.framing === s.framing));
  $('voiceBtn').classList.toggle('on', vm !== 'off');
  $('voiceMode').value = vm;
  $('voiceLangField').hidden = vm !== 'speech';
  $('sensField').hidden = vm !== 'level';
  $('micMeter').hidden = vm !== 'level';
  $('sensVal').textContent = `${s.voiceSens}%`;
  $('voiceHelp').textContent = {
    speech: 'El teleprompter escucha y va a la palabra que estás diciendo: si te paras, se para; si te saltas una frase, salta. Necesita conexión a internet.',
    level: 'El texto avanza a la velocidad elegida solo mientras hablas y se detiene en las pausas. Funciona sin conexión.',
    off: 'El texto avanza siempre a la velocidad elegida en la pestaña Texto.',
  }[vm] + (s.voiceMode === 'speech' && !speechSupported()
    ? ' (Este navegador no tiene reconocimiento de voz: usando «mientras hablo».)'
    : '');

  const br = bitrates();
  const mbMin = ((br.video + br.audio) * 60) / 8 / 1e6;
  $('recInfo').textContent =
    `Se grabará a ${br.width}×${br.height} · ${s.fps} fps · ${(br.video / 1e6).toFixed(0)} Mbps (≈${Math.round(mbMin)} MB por minuto).`;
  camera.setAdjust(s.adjust);
  $('modeInfo').textContent = directNow()
    ? 'Ahora mismo: grabación directa de la cámara, la más nítida.'
    : 'La grabación es directa, y más nítida, con el encuadre «Llenar» y sin estilos, ajustes ni fondo.';
  updateRotateHint();
}

/** ¿La próxima toma se puede grabar directamente de la cámara, sin procesar? */
function directNow() {
  const s = state.settings;
  const a = { ...ADJUST_DEFAULTS, ...s.adjust };
  const effects = (s.bgMode || 'none') !== 'none' || Object.keys(ADJUST_DEFAULTS).some((k) => a[k] !== ADJUST_DEFAULTS[k]);
  return canDirect(camera, { effects, framing: framing(), ...outputSize(s.quality, s.orientation) });
}

function bindRange(id, key) {
  const el = $(id);
  el.value = state.settings[key];
  el.addEventListener('input', () => setSetting(key, Number(el.value)));
}
bindRange('speed', 'speed');
bindRange('fontSize', 'fontSize');
bindRange('boxHeight', 'boxHeight');
bindRange('bgOpacity', 'bgOpacity');
bindRange('voiceSens', 'voiceSens');

function bindCheck(id, key, onChange) {
  const el = $(id);
  el.checked = !!state.settings[key];
  el.addEventListener('change', () => {
    setSetting(key, el.checked);
    onChange?.();
  });
}
const reopenCamera = () => !$('view-record').hidden && !state.recording && startCamera();
bindCheck('mirror', 'mirror');
bindCheck('autoAdvance', 'autoAdvance');
bindCheck('autoStop', 'autoStop');
bindCheck('noiseSuppression', 'noiseSuppression', reopenCamera);
bindCheck('echoCancellation', 'echoCancellation', reopenCamera);
bindCheck('autoGainControl', 'autoGainControl', reopenCamera);

function bindSelect(id, key, { numeric = false, onChange } = {}) {
  const el = $(id);
  el.value = String(state.settings[key]);
  el.addEventListener('change', () => {
    setSetting(key, numeric ? Number(el.value) : el.value);
    onChange?.();
  });
}
bindSelect('countdownSel', 'countdown', { numeric: true });
bindSelect('quality', 'quality', { numeric: true, onChange: reopenCamera });
bindSelect('fps', 'fps', { numeric: true, onChange: reopenCamera });
bindSelect('bitrateLevel', 'bitrateLevel');
bindSelect('engine', 'engine');
bindSelect('voiceLang', 'voiceLang');
bindSelect('voiceMode', 'voiceMode', { onChange: restartVoiceIfActive });

/** Encuadre efectivo: «auto» es amplio con la cámara frontal (como su modo foto) y lleno con la trasera. */
function framing() {
  const f = state.settings.framing || 'auto';
  return f === 'auto' ? (state.settings.facing === 'user' ? 'wide' : 'fill') : f;
}
function setFraming(f) {
  if (state.recording || state.settings.framing === f) return;
  setSetting('framing', f);
  reopenCamera();
}
document.querySelectorAll('#framingToggle button').forEach((b) =>
  b.addEventListener('click', () => setFraming(b.dataset.framing)),
);
$('framingBtn').addEventListener('click', () => {
  const next = framing() === 'wide' ? 'fill' : 'wide';
  setFraming(next);
  toast(next === 'wide' ? 'Encuadre amplio: todo lo que ve la cámara' : 'Encuadre lleno: ocupa toda la pantalla');
});

function setOrientation(o) {
  if (state.recording || state.settings.orientation === o) return;
  setSetting('orientation', o);
  reopenCamera();
}
document.querySelectorAll('#orientToggle button').forEach((b) =>
  b.addEventListener('click', () => setOrientation(b.dataset.orient)),
);
$('orientBtn').addEventListener('click', () =>
  setOrientation(state.settings.orientation === 'horizontal' ? 'vertical' : 'horizontal'),
);

$('voiceBtn').addEventListener('click', () => {
  const order = speechSupported() ? ['speech', 'level', 'off'] : ['level', 'off'];
  const next = order[(order.indexOf(voiceMode()) + 1) % order.length];
  setSetting('voiceMode', next);
  toast({ speech: 'El texto sigue tus palabras', level: 'El texto avanza mientras hablas', off: 'Velocidad fija' }[next]);
  restartVoiceIfActive();
});

// Pestañas del panel de ajustes
document.querySelectorAll('.tabs-inline button').forEach((b) =>
  b.addEventListener('click', () => showSettingsTab(b.dataset.tab)),
);
function showSettingsTab(tab) {
  document.querySelectorAll('.tabs-inline button').forEach((x) => x.classList.toggle('active', x.dataset.tab === tab));
  document.querySelectorAll('.tab-panel').forEach((p) => (p.hidden = p.dataset.panel !== tab));
  $('settings').classList.toggle('compact', tab === 'image');
  if (tab === 'voice') startMeter();
  else stopMeter();
}

$('openSettings').addEventListener('click', () => {
  if (state.recording) return;
  $('settings').hidden = false;
  const active = document.querySelector('.tabs-inline button.active')?.dataset.tab ?? 'text';
  showSettingsTab(active);
});
$('closeSettings').addEventListener('click', () => {
  $('settings').hidden = true;
  stopMeter();
});

// ---------------------------------------------------------------- imagen

const ADJUSTERS = [
  ['exposure', 'Exposición', -2, 2],
  ['brightness', 'Brillo', -1, 1],
  ['contrast', 'Contraste', -1, 1],
  ['highlights', 'Luces', -1, 1],
  ['shadows', 'Sombras', -1, 1],
  ['saturation', 'Saturación', -1, 1],
  ['vibrance', 'Intensidad del color', -1, 1],
  ['temperature', 'Temperatura', -1, 1],
  ['tint', 'Tinte', -1, 1],
  ['sharpness', 'Nitidez', 0, 1],
  ['smoothing', 'Suavizar piel', 0, 1],
  ['vignette', 'Viñeta', 0, 1],
];

function buildImagePanel() {
  const chips = $('presets');
  for (const [key, p] of Object.entries(PRESETS)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.preset = key;
    b.textContent = p.label;
    b.addEventListener('click', () => {
      setSetting('adjust', { ...ADJUST_DEFAULTS, ...p.values });
      setSetting('preset', key);
      syncImagePanel();
    });
    chips.append(b);
  }
  const box = $('adjustSliders');
  for (const [key, label, min, max] of ADJUSTERS) {
    const wrap = document.createElement('label');
    wrap.className = 'slider';
    const head = document.createElement('span');
    head.append(label + ' ');
    const val = document.createElement('b');
    val.id = `adj-${key}-val`;
    head.append(val);
    const input = document.createElement('input');
    input.type = 'range';
    input.id = `adj-${key}`;
    input.min = String(min * 100);
    input.max = String(max * 100);
    input.step = '1';
    input.addEventListener('input', () => {
      setSetting('adjust', { ...state.settings.adjust, [key]: Number(input.value) / 100 });
      setSetting('preset', null);
      syncImagePanel();
    });
    input.addEventListener('dblclick', () => {
      setSetting('adjust', { ...state.settings.adjust, [key]: 0 });
      syncImagePanel();
    });
    wrap.append(head, input);
    box.append(wrap);
  }
  const blur = $('bgBlur');
  blur.value = String(Math.round(state.settings.bgBlur * 100));
  blur.addEventListener('input', () => {
    setSetting('bgBlur', Number(blur.value) / 100);
    applyBackground();
  });
  document.querySelectorAll('#bgModeToggle button').forEach((b) =>
    b.addEventListener('click', () => {
      const mode = b.dataset.bg;
      if (mode === 'blur' && !state.settings.bgBlur) setSetting('bgBlur', 0.6);
      setSetting('bgMode', mode);
      syncImagePanel();
      applyBackground();
      if (mode === 'image' && !state.bgImage) $('bgImageFile').click();
    }),
  );
  $('bgColor').value = state.settings.bgColor;
  $('bgColor').addEventListener('input', (e) => {
    setSetting('bgColor', e.target.value);
    applyBackground();
  });
  $('bgImagePick').addEventListener('click', () => $('bgImageFile').click());
  $('bgImageFile').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      await putAsset({ id: 'bg-image', projectId: '__settings__', kind: 'background', name: file.name, blob: file });
      state.bgImage = await createImageBitmap(file);
      state.bgImageName = file.name;
      setSetting('bgMode', 'image');
      syncImagePanel();
      applyBackground();
    } catch (err) {
      console.error(err);
      toast('No se pudo usar esa imagen');
    }
  });
  document.querySelectorAll('#focusToggle button').forEach((b) =>
    b.addEventListener('click', () => (b.dataset.focus === 'lock' ? lockFocus() : unlockFocus())),
  );
  $('resetAdjust').addEventListener('click', () => {
    setSetting('adjust', { ...ADJUST_DEFAULTS });
    setSetting('preset', 'natural');
    syncImagePanel();
  });
  syncImagePanel();
}

function syncImagePanel() {
  const a = { ...ADJUST_DEFAULTS, ...state.settings.adjust };
  for (const [key] of ADJUSTERS) {
    const v = Math.round(a[key] * 100);
    $(`adj-${key}`).value = String(v);
    $(`adj-${key}-val`).textContent = v > 0 && key !== 'sharpness' && key !== 'smoothing' && key !== 'vignette' ? `+${v}` : String(v);
  }
  document.querySelectorAll('#presets button').forEach((b) =>
    b.classList.toggle('active', b.dataset.preset === state.settings.preset),
  );
  const bb = Math.round(state.settings.bgBlur * 100);
  $('bgBlur').value = String(bb);
  $('bgBlurVal').textContent = bb ? String(bb) : 'No';
  const mode = state.settings.bgMode || 'none';
  document.querySelectorAll('#bgModeToggle button').forEach((b) => b.classList.toggle('active', b.dataset.bg === mode));
  $('bgBlurField').hidden = mode !== 'blur';
  $('bgColorField').hidden = mode !== 'color';
  $('bgImageField').hidden = mode !== 'image';
  $('bgImageName').textContent = state.bgImage ? state.bgImageName || 'Imagen elegida' : 'Ninguna imagen';
}

// ---------------------------------------------------------------- fondo desenfocado

let bgLoadToken = 0;
/** Aplica el fondo elegido (original, desenfocado, color o imagen) a la cámara. */
async function applyBackground() {
  const s = state.settings;
  const mode = s.bgMode || 'none';
  const cfg = { mode, blur: s.bgBlur, color: s.bgColor, image: state.bgImage };
  const status = $('bgBlurStatus');
  const okText = {
    blur: 'Fondo desenfocado: detecta a la persona y difumina el resto.',
    color: 'Fondo de color: detecta a la persona y cambia todo lo demás.',
    image: state.bgImage ? 'Fondo con imagen: detecta a la persona y pone la imagen detrás.' : 'Elige una imagen de fondo.',
    none: '',
  };
  if (mode !== 'none' && !camera.grader.usesGpu) {
    status.textContent = 'Este dispositivo no admite cambiar el fondo (necesita WebGL).';
    return;
  }
  const needsModel = mode !== 'none' && !(mode === 'blur' && !s.bgBlur) && !camera.mask.ready;
  if (needsModel) {
    const token = ++bgLoadToken;
    status.textContent = 'Preparando la detección de la persona (solo la primera vez, ~15 MB)…';
    try {
      await camera.setBackground(cfg);
      if (token === bgLoadToken) status.textContent = okText[mode];
    } catch (err) {
      console.error(err);
      status.textContent = 'No se pudo activar el cambio de fondo en este dispositivo.';
      camera.bg.mode = 'none';
    }
    return;
  }
  camera.setBackground(cfg);
  status.textContent = okText[mode];
}

// ---------------------------------------------------------------- enfoque

state.focusLocked = false;
let focusWarned = false;

function showFocusRing(x, y, locked) {
  const ring = $('focusRing');
  ring.hidden = true;
  ring.classList.toggle('locked', locked);
  ring.style.left = `${x}px`;
  ring.style.top = `${y}px`;
  void ring.offsetWidth; // reinicia la animación
  ring.hidden = false;
  clearTimeout(showFocusRing.t);
  if (!locked) showFocusRing.t = setTimeout(() => (ring.hidden = true), 1400);
}

function syncFocusUi() {
  $('focusBadge').hidden = !state.focusLocked;
  document.querySelectorAll('#focusToggle button').forEach((b) =>
    b.classList.toggle('active', (b.dataset.focus === 'lock') === state.focusLocked),
  );
  const f = camera.focusSupport();
  $('focusHelp').textContent = !f.modes.length
    ? 'Este navegador no deja controlar el enfoque (en iPhone siempre es automático). Toca la imagen igualmente: en Android con Chrome sí funciona.'
    : f.point
      ? 'Toca la imagen para enfocar ahí. Mantén pulsado para bloquear el enfoque.'
      : 'Toca la imagen para volver a enfocar. Mantén pulsado para bloquear el enfoque.';
}

async function lockFocus(x, y) {
  if (await camera.lockFocus()) {
    state.focusLocked = true;
    if (x !== undefined) showFocusRing(x, y, true);
    toast('Enfoque y exposición bloqueados');
  } else toast('Esta cámara no permite bloquear el enfoque');
  syncFocusUi();
}

async function unlockFocus() {
  state.focusLocked = false;
  $('focusRing').hidden = true;
  await camera.focusAuto();
  syncFocusUi();
}

/** Convierte un toque en pantalla a coordenadas 0..1 del encuadre grabado (canvas con object-fit: contain). */
function tapToFrame(clientX, clientY) {
  const el = $('preview');
  const r = el.getBoundingClientRect();
  const cw = el.width;
  const ch = el.height;
  const scale = Math.min(r.width / cw, r.height / ch);
  const w = cw * scale;
  const h = ch * scale;
  let u = (clientX - r.left - (r.width - w) / 2) / w;
  const v = (clientY - r.top - (r.height - h) / 2) / h;
  if (u < 0 || u > 1 || v < 0 || v > 1) return null;
  if (state.settings.facing === 'user') u = 1 - u; // la vista previa frontal va en espejo
  return { u, v };
}

{
  const preview = $('preview');
  let pressTimer = 0;
  let start = null;
  preview.addEventListener('pointerdown', (e) => {
    start = { x: e.clientX, y: e.clientY, long: false };
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => {
      if (!start) return;
      start.long = true;
      const { x, y } = start;
      const p = tapToFrame(x, y);
      if (!p) return;
      // Enfoca en ese punto, deja que la cámara ajuste y bloquea.
      showFocusRing(x, y, false);
      camera.focusAt(p.u, p.v).then(() => setTimeout(() => lockFocus(x, y), 600));
    }, 600);
  });
  preview.addEventListener('pointerup', async (e) => {
    clearTimeout(pressTimer);
    if (!start || start.long || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 12) {
      start = null;
      return;
    }
    start = null;
    if (!$('settings').hidden && !$('settings').classList.contains('compact')) return;
    const p = tapToFrame(e.clientX, e.clientY);
    if (!p) return;
    state.focusLocked = false;
    showFocusRing(e.clientX, e.clientY, false);
    const result = await camera.focusAt(p.u, p.v);
    syncFocusUi();
    if (result === 'unsupported' && !focusWarned) {
      focusWarned = true;
      toast('Tu navegador no deja elegir el punto de enfoque; la cámara enfoca sola');
    }
  });
  preview.addEventListener('pointercancel', () => {
    clearTimeout(pressTimer);
    start = null;
  });
}

/** Controles propios de la cámara del móvil (solo los que el dispositivo admite). */
function renderHardware() {
  const box = $('hwControls');
  box.replaceChildren();
  const hw = camera.hardware();
  const rows = [];
  const slider = (key, label, cfg, fmt = (v) => v.toFixed(1)) => {
    const wrap = document.createElement('label');
    wrap.className = 'slider';
    const head = document.createElement('span');
    const b = document.createElement('b');
    b.textContent = fmt(cfg.value);
    head.append(label + ' ', b);
    const input = document.createElement('input');
    input.type = 'range';
    Object.assign(input, { min: cfg.min, max: cfg.max, step: cfg.step, value: cfg.value });
    input.addEventListener('input', () => {
      b.textContent = fmt(Number(input.value));
      camera.setHardware(key, Number(input.value));
    });
    wrap.append(head, input);
    rows.push(wrap);
    return input;
  };
  const autoToggle = (label, onAuto) => {
    const l = document.createElement('label');
    l.className = 'check';
    const c = document.createElement('input');
    c.type = 'checkbox';
    c.checked = true;
    l.append(c, ` ${label}`);
    rows.push(l);
    return c;
  };
  if (hw.zoom) slider('zoom', 'Zoom', hw.zoom, (v) => `${v.toFixed(1)}×`);
  if (hw.exposureCompensation) slider('exposureCompensation', 'Exposición de la cámara', hw.exposureCompensation);
  if (hw.colorTemperature) {
    const auto = autoToggle('Balance de blancos automático');
    const input = slider('colorTemperature', 'Balance de blancos', hw.colorTemperature, (v) => `${Math.round(v)} K`);
    input.disabled = true;
    auto.addEventListener('change', () => {
      input.disabled = auto.checked;
      camera.setHardware('colorTemperature', auto.checked ? 0 : Number(input.value));
    });
  }
  if (hw.focusDistance) {
    const auto = autoToggle('Enfoque automático');
    const input = slider('focusDistance', 'Enfoque manual', hw.focusDistance, (v) => v.toFixed(2));
    input.disabled = true;
    auto.addEventListener('change', () => {
      input.disabled = auto.checked;
      camera.setHardware('focusDistance', auto.checked ? 0 : Number(input.value));
    });
  }
  if (hw.torch) {
    const l = document.createElement('label');
    l.className = 'check';
    const c = document.createElement('input');
    c.type = 'checkbox';
    c.checked = hw.torch.value;
    c.addEventListener('change', () => camera.setHardware('torch', c.checked));
    l.append(c, ' Linterna / luz');
    rows.push(l);
  }
  if (!rows.length) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = 'Este navegador no deja ajustar la cámara directamente. Usa los ajustes de imagen de arriba.';
    rows.push(p);
  }
  box.append(...rows);
}

// ---------------------------------------------------------------- cámara

const camera = new Camera($('preview'));

function pickMime() {
  // MP4 solo si es H.264 de verdad (se une sin recodificar). Un «video/mp4» genérico en Chrome puede
  // salir como VP9-en-MP4 con metadatos que luego no se pueden decodificar, así que va al final (Safari).
  const candidates = [
    'video/mp4;codecs=avc1.640028,mp4a.40.2',
    'video/mp4;codecs=avc1.4D401F,mp4a.40.2',
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=avc1,mp4a',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
    'video/mp4',
  ];
  if (typeof MediaRecorder === 'undefined') return null;
  return candidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
}

function stopCamera() {
  camera.close();
}

let cameraOpening = null;
/** Abre la cámara. Las aperturas van en fila: dos a la vez se pisarían. */
function startCamera() {
  const prev = cameraOpening;
  cameraOpening = (async () => {
    await prev?.catch(() => {});
    await openCameraNow();
  })();
  return cameraOpening;
}

async function openCameraNow() {
  await state.saving; // no cortar un clip que aún se está guardando
  $('camError').hidden = true;
  const s = state.settings;
  try {
    await camera.open({
      facing: s.facing,
      orientation: s.orientation,
      quality: s.quality,
      fps: s.fps,
      framing: framing(),
      audio: {
        noiseSuppression: s.noiseSuppression,
        echoCancellation: s.echoCancellation,
        autoGainControl: s.autoGainControl,
      },
    });
    camera.setAdjust(s.adjust);
    renderHardware();
    state.focusLocked = false;
    syncFocusUi();
    if ((s.bgMode || 'none') !== 'none') applyBackground();
    applySettings();
  } catch (err) {
    console.error(err);
    const el = $('camError');
    el.textContent =
      err?.name === 'NotAllowedError'
        ? 'Necesito permiso para usar la cámara y el micrófono. Actívalo en los ajustes del navegador.'
        : `No se pudo abrir la cámara (${err?.name || err}). La app necesita HTTPS o localhost.`;
    el.hidden = false;
  }
  updateRotateHint();
}

function updateRotateHint() {
  const touch = matchMedia('(pointer: coarse)').matches;
  const portraitScreen = innerHeight >= innerWidth;
  const wantH = state.settings.orientation === 'horizontal';
  const hint = $('rotateHint');
  hint.hidden = !touch || $('view-record').hidden || portraitScreen !== wantH;
  hint.textContent = wantH
    ? 'Gira el móvil para grabar en horizontal con toda la calidad'
    : 'Pon el móvil en vertical para grabar en 9:16 con toda la calidad';
}
addEventListener('resize', updateRotateHint);

async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator && !state.wakeLock) {
      state.wakeLock = await navigator.wakeLock.request('screen');
      state.wakeLock.addEventListener('release', () => (state.wakeLock = null));
    } else if (!on && state.wakeLock) {
      await state.wakeLock.release();
      state.wakeLock = null;
    }
  } catch {
    /* sin wake lock */
  }
}

$('flipCam').addEventListener('click', async () => {
  if (state.recording) return;
  setSetting('facing', state.settings.facing === 'user' ? 'environment' : 'user');
  await startCamera();
});

// ---------------------------------------------------------------- teleprompter

const scroller = $('prompterScroll');
let lastFrame = 0;
let carry = 0;
let endTimer = 0;

/** Pinta el fragmento palabra a palabra para poder resaltar y seguir la lectura. */
function renderPrompterText(text) {
  const el = $('prompterText');
  el.replaceChildren();
  state.words = tokenize(text);
  state.spans = [];
  let last = 0;
  for (const w of state.words) {
    if (w.start > last) el.append(text.slice(last, w.start));
    const span = document.createElement('span');
    span.className = 'w';
    span.textContent = text.slice(w.start, w.end);
    el.append(span);
    state.spans.push(span);
    last = w.end;
  }
  if (last < text.length) el.append(text.slice(last));
  state.matcher = new ScriptMatcher(state.words);
  state.readPos = 0;
  scroller.scrollTop = 0;
  carry = 0;
}

function setReadPos(pos) {
  const spans = state.spans;
  const old = state.readPos;
  pos = Math.max(0, Math.min(pos, spans.length));
  if (pos === old) return;
  if (pos > old) for (let i = old; i < pos; i++) spans[i].classList.add('read');
  else for (let i = pos; i < old; i++) spans[i].classList.remove('read');
  spans[old]?.classList.remove('cur');
  spans[pos]?.classList.add('cur');
  state.readPos = pos;
  if (pos >= spans.length) onTextEnd();
}

function onTextEnd() {
  if (state.recording && state.settings.autoStop) {
    clearTimeout(endTimer);
    endTimer = setTimeout(() => state.recording && stopRecording(), 1200);
  }
}

/** Palabra por la que sigue un fragmento grabado a trozos; 0 si está entero o sin empezar. */
function pendingFrom(seg) {
  const last = (state.takes.get(seg) || []).at(-1);
  return last && last.done === false ? last.to : 0;
}

/** Deja el texto donde se quedó el último trozo. */
function resumePart() {
  const from = Math.min(pendingFrom(state.current), state.spans.length - 1);
  if (from <= 0) return;
  state.matcher.reset(from);
  setReadPos(from);
  scroller.scrollTop = Math.max(0, scrollTargetFor(from));
}

/** Barra de arriba: una raya por fragmento del guion, partida en sus trozos. */
function renderRecBar() {
  $('recBar').replaceChildren(...state.segments.map((_, i) => {
    const el = document.createElement('div');
    el.className = i === state.current ? 'cur' : '';
    for (const t of lastRound(state.takes.get(i) || [])) {
      const p = document.createElement('i');
      p.style.flexGrow = Math.max(0.5, t.duration || 1);
      if (t.id === state.armed) p.className = 'armed';
      el.append(p);
    }
    if (pendingFrom(i)) el.append(Object.assign(document.createElement('i'), { className: 'rest' }));
    return el;
  }));
}

function loadSegment(i) {
  stopFollowing();
  state.current = Math.max(0, Math.min(i, state.segments.length - 1));
  renderPrompterText(state.segments[state.current] ?? '');
  resumePart();
  disarmDelete();
  const list = state.takes.get(state.current) || [];
  const pieces = lastRound(list).length;
  const n = list.filter((t, k) => !k || !t.cont).length;
  $('segLabel').textContent =
    `Clip ${state.current + 1} / ${state.segments.length}` + (pieces > 1 || pendingFrom(state.current) ? ` · ${pieces} trozo${pieces > 1 ? 's' : ''}` : n ? ` · ✓ ${n} toma${n > 1 ? 's' : ''}` : '');
  renderRecBar();
  $('prevSeg').disabled = state.current === 0;
  $('nextSeg').disabled = state.current >= state.segments.length - 1;
}

function paintRehearse() {
  const on = state.following && !state.recording;
  $('rehearse').innerHTML = on ? ICON('pause', 'Parar') : ICON('play', 'Ensayar');
}

/** Posición de scroll que deja la palabra `i` sobre la línea de lectura. */
function scrollTargetFor(i) {
  const span = state.spans[Math.min(i, state.spans.length - 1)];
  if (!span) return 0;
  return span.offsetTop + span.offsetHeight / 2 - scroller.clientHeight * 0.3;
}

function setScrolling(on) {
  state.scrolling = on;
  paintRehearse();
  $('pausedBadge').hidden = on || !state.following;
  if (on) {
    lastFrame = performance.now();
    requestAnimationFrame(tick);
  }
}

function tick(now) {
  if (!state.scrolling) return;
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  const mode = state.activeVoice;
  const atEnd = () => scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;

  if (mode === 'speech') {
    // Desplazamiento suave hacia la palabra que se está diciendo.
    const target = Math.max(0, scrollTargetFor(state.readPos));
    const diff = target - scroller.scrollTop;
    if (Math.abs(diff) > 0.5) {
      carry += diff * Math.min(1, dt * 5);
      const whole = Math.trunc(carry);
      if (whole) {
        scroller.scrollTop += whole;
        carry -= whole;
      }
    }
  } else {
    const moving = mode !== 'level' || state.voiceSpeaking;
    if (moving) {
      carry += state.settings.speed * 8 * dt;
      const whole = Math.floor(carry);
      if (whole > 0) {
        scroller.scrollTop += whole;
        carry -= whole;
      }
      // Resaltado aproximado de lo ya leído en los modos sin reconocimiento.
      const line = scroller.scrollTop + scroller.clientHeight * 0.3;
      let p = state.readPos;
      while (p < state.spans.length && state.spans[p].offsetTop + state.spans[p].offsetHeight / 2 < line) p++;
      if (p !== state.readPos) setReadPos(p);
    }
    if (atEnd()) {
      setReadPos(state.spans.length);
      setScrolling(false);
      $('pausedBadge').hidden = true;
      return;
    }
  }
  requestAnimationFrame(tick);
}

// Tocar el texto pausa / reanuda. Arrastrarlo lo mueve a mano (y la lectura se resincroniza).
let downY = null;
scroller.addEventListener('pointerdown', (e) => (downY = e.clientY));
scroller.addEventListener('pointerup', (e) => {
  if (downY === null || state.countingDown) return;
  const moved = Math.abs(e.clientY - downY) >= 8;
  downY = null;
  if (!moved) {
    if (state.following) setScrolling(!state.scrolling);
    return;
  }
  // Tras arrastrar: la palabra que queda en la línea de lectura pasa a ser la actual.
  setTimeout(() => {
    const line = scroller.scrollTop + scroller.clientHeight * 0.3;
    let idx = state.spans.findIndex((s) => s.offsetTop + s.offsetHeight / 2 >= line);
    if (idx < 0) idx = state.spans.length;
    state.matcher?.reset(idx);
    setReadPos(idx);
    carry = 0;
  }, 120);
});

// ---------------------------------------------------------------- mover / redimensionar el texto

const prompterEl = $('prompter');
const screenKey = () => (innerHeight >= innerWidth ? 'portrait' : 'landscape');
const clamp = (v, min, max) => Math.min(Math.max(v, min), Math.max(min, max));

/** Coloca el cuadro según lo guardado para esta orientación de pantalla (o la posición por defecto). */
function applyBoxPos() {
  const pos = state.settings.boxPos?.[screenKey()];
  const st = prompterEl.style;
  if (!pos) {
    st.left = st.top = st.width = st.right = '';
    return;
  }
  const W = innerWidth;
  const H = innerHeight;
  const w = clamp((pos.w / 100) * W, 140, W);
  const h = prompterEl.offsetHeight;
  st.right = 'auto';
  st.width = `${w}px`;
  st.left = `${clamp((pos.x / 100) * W, 0, W - w)}px`;
  st.top = `${clamp((pos.y / 100) * H, 0, H - Math.min(h, H))}px`;
}

function saveBoxPos() {
  const r = prompterEl.getBoundingClientRect();
  const W = innerWidth;
  const H = innerHeight;
  setSetting('boxPos', {
    ...state.settings.boxPos,
    [screenKey()]: { x: (r.left / W) * 100, y: (r.top / H) * 100, w: (r.width / W) * 100 },
  });
}

function dragBehaviour(handle, onMove) {
  let start = null;
  handle.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    handle.setPointerCapture(e.pointerId);
    const r = prompterEl.getBoundingClientRect();
    start = { x: e.clientX, y: e.clientY, left: r.left, top: r.top, w: r.width, h: r.height };
    prompterEl.classList.add('moving');
  });
  handle.addEventListener('pointermove', (e) => {
    if (!start) return;
    onMove(start, e.clientX - start.x, e.clientY - start.y);
  });
  const end = () => {
    if (!start) return;
    start = null;
    prompterEl.classList.remove('moving');
    saveBoxPos();
  };
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
}

// Asa superior: mover a cualquier sitio de la pantalla.
dragBehaviour($('dragHandle'), (s, dx, dy) => {
  const st = prompterEl.style;
  st.right = 'auto';
  st.width = `${s.w}px`;
  st.left = `${clamp(s.left + dx, 0, innerWidth - s.w)}px`;
  st.top = `${clamp(s.top + dy, 0, innerHeight - s.h)}px`;
});

// Esquina inferior derecha: ancho y alto.
dragBehaviour($('resizeHandle'), (s, dx, dy) => {
  const st = prompterEl.style;
  st.right = 'auto';
  st.left = `${s.left}px`;
  st.top = `${s.top}px`;
  st.width = `${clamp(s.w + dx, 140, innerWidth - s.left)}px`;
  const h = clamp(s.h + dy, innerHeight * 0.12, Math.min(innerHeight * 0.95, innerHeight - s.top));
  state.settings.boxHeight = Math.round((h / innerHeight) * 100);
  prompterEl.style.setProperty('--box-h', `${state.settings.boxHeight}vh`);
  $('heightVal').textContent = `${state.settings.boxHeight}%`;
});

$('resetBox').addEventListener('click', () => {
  setSetting('boxPos', { ...state.settings.boxPos, [screenKey()]: undefined });
  setSetting('boxHeight', DEFAULTS.boxHeight);
  applyBoxPos();
  toast('Texto colocado en su sitio de siempre');
});

addEventListener('resize', applyBoxPos);

// ---------------------------------------------------------------- seguir la voz

const level = new LevelFollower({
  onSpeaking: (on) => {
    state.voiceSpeaking = on;
    $('voiceBadge').classList.toggle('live', on);
  },
});
let speech = null;

/** Empieza a mover el texto (ensayo o grabación) con el modo de voz elegido. */
function startFollowing() {
  state.following = true;
  state.voiceSpeaking = false;
  state.activeVoice = voiceMode();
  const badge = $('voiceBadge');
  badge.hidden = state.activeVoice === 'off';
  badge.classList.remove('live', 'error');
  $('voiceBadgeText').textContent = state.activeVoice === 'speech' ? 'Escuchando…' : 'Avanza al hablar';
  level.sensitivity = state.settings.voiceSens / 100;

  if (state.activeVoice === 'speech') {
    speech = new SpeechFollower({
      lang: state.settings.voiceLang,
      onWords: (words) => {
        $('voiceBadge').classList.add('live');
        setReadPos(state.matcher.update(words));
      },
      onError: (code) => {
        console.warn('Reconocimiento de voz:', code);
        if (!state.following) return;
        // Plan B sin cortar la toma: avanzar mientras hablas.
        state.activeVoice = 'level';
        $('voiceBadgeText').textContent = 'Avanza al hablar';
        level.start(camera.stream);
        toast(
          code === 'not-allowed' || code === 'service-not-allowed'
            ? 'Sin permiso de reconocimiento de voz: el texto avanzará mientras hablas'
            : 'El reconocimiento de voz no está disponible ahora: el texto avanzará mientras hablas',
        );
      },
    });
    speech.start();
  } else if (state.activeVoice === 'level') {
    level.start(camera.stream);
  }
  setScrolling(true);
}

function stopFollowing() {
  state.following = false;
  speech?.stop();
  speech = null;
  if (!meterOn) level.stop();
  setScrolling(false);
  $('voiceBadge').hidden = true;
  $('pausedBadge').hidden = true;
  paintRehearse();
}

function restartVoiceIfActive() {
  if (!state.following) return;
  const pos = state.readPos;
  speech?.stop();
  speech = null;
  level.stop();
  startFollowing();
  state.matcher.reset(pos);
}

// Medidor del micrófono en la pestaña «Voz»
let meterOn = false;
let meterTimer = 0;
function startMeter() {
  if (meterOn || !camera.stream) return;
  meterOn = true;
  level.prime();
  if (!state.following) level.start(camera.stream);
  meterTimer = setInterval(() => {
    const bar = $('micMeter').firstElementChild;
    bar.style.width = `${Math.min(100, Math.sqrt(level.level) * 220)}%`;
    bar.classList.toggle('on', level.speaking);
  }, 80);
}
function stopMeter() {
  if (!meterOn) return;
  meterOn = false;
  clearInterval(meterTimer);
  if (!state.following || state.activeVoice !== 'level') level.stop();
}

$('rehearse').addEventListener('click', () => {
  if (state.recording || state.countingDown) return;
  if (state.following) return stopFollowing();
  level.prime();
  if (state.readPos >= state.spans.length) renderPrompterText(state.segments[state.current] ?? '');
  startFollowing();
});

$('prevSeg').addEventListener('click', () => {
  if (state.recording) return;
  loadSegment(state.current - 1);
});
$('nextSeg').addEventListener('click', () => {
  if (state.recording) return;
  loadSegment(state.current + 1);
});

// ---------------------------------------------------------------- grabación

let timerInterval = 0;

async function runCountdown(seconds) {
  if (!seconds) return true;
  state.countingDown = true;
  const el = $('countdown');
  el.hidden = false;
  for (let n = seconds; n > 0; n--) {
    el.textContent = n;
    await new Promise((r) => setTimeout(r, 1000));
    if (!state.countingDown) break;
  }
  el.hidden = true;
  const ok = state.countingDown;
  state.countingDown = false;
  return ok;
}

/** Avisa si queda poco sitio para grabar (la grabación sigue siendo posible). */
async function warnLowSpace() {
  const free = await freeSpace();
  if (free != null && free < 300e6) toast('Queda poco espacio en el dispositivo: haz tomas cortas o borra proyectos');
}

/**
 * @param {{hold:boolean, released:boolean}} press el dedo sobre el botón: si lo mantiene, se graba hasta que lo suelte
 */
async function startRecording(press = {}) {
  if (state.starting || state.recording) return;
  state.starting = true;
  try {
    await beginTake(press);
  } finally {
    state.starting = false;
  }
}

async function beginTake(press) {
  const letGo = () => press.hold && press.released;
  await state.saving; // el trozo anterior, entero, antes de seguir
  if (cameraOpening) await cameraOpening.catch(() => {});
  if (!camera.stream) await startCamera();
  if (!camera.stream) return;
  const mime = pickMime();
  if (mime === null) {
    toast('Este navegador no permite grabar vídeo');
    return;
  }
  $('settings').hidden = true;
  stopMeter();
  stopFollowing();
  disarmDelete();
  if (letGo()) return;
  renderPrompterText(state.segments[state.current] ?? '');
  resumePart();
  $('recBtn').classList.add('recording');

  // Con el dedo puesto se graba ya, sin cuenta atrás.
  if (!press.hold && !(await runCountdown(state.settings.countdown))) {
    $('recBtn').classList.remove('recording');
    return;
  }

  const br = bitrates();
  const seg = state.current;
  const full = state.segments[seg];
  const from = pendingFrom(seg);
  const text = from ? full.slice(state.words[from]?.start ?? 0) : full;
  const info = { press, from, cont: from > 0 };
  const direct = directNow();
  const size = direct ? camera.nativeSize() : br;
  let rec;
  try {
    rec = await startCapture({
      camera, direct, engine: state.settings.engine, mime, fps: state.settings.fps, width: br.width, height: br.height, bitrate: br.video, audioBitrate: br.audio,
      // Cada segundo grabado se guarda ya en el dispositivo: si la app se cierra, la toma se recupera al volver.
      journal: (type) => openJournal({
        app: 'teleclip', type, projectId: state.project.id, projectName: state.project.name, seg, text, cont: info.cont, width: size.width, height: size.height,
      }, () => toast('Casi sin espacio: para y guarda esta toma cuanto antes')),
    });
  } catch (err) {
    console.error(err);
    $('recBtn').classList.remove('recording');
    toast('No se pudo empezar a grabar');
    return;
  }
  let finished;
  state.saving = new Promise((r) => (finished = r));
  rec.done.then(async ({ blob, type, journal }) => {
    // Se ha parado sola (la cámara se cortó, entró una llamada…): se guarda lo que haya.
    if (state.recorder === rec) stopRecording();
    const take = {
      id: uid(), projectId: state.project.id, seg, blob, mime: type, duration: info.duration,
      createdAt: Date.now(), width: size.width, height: size.height, text, ...partOf(info, full),
    };
    if (!blob.size) {
      await journal.done();
      toast('La cámara no ha dado imagen. Vuelve a grabar esta parte');
      finished();
      return;
    }
    try {
      await putTake(take);
      journal.done();
      askPersistence();
      if (!state.takes.has(seg)) state.takes.set(seg, []);
      state.takes.get(seg).push(take);
      // La toma nueva pasa a ser la elegida para ese fragmento.
      state.project.clips[seg] = { ...(state.project.clips[seg] || {}), take: lastRound(state.takes.get(seg))[0].id };
      state.session.add(take.id);
      saveProject();
      updateBadge();
      editor.analyzeInBackground(take);
      afterClipSaved(seg, take);
    } catch (err) {
      console.error(err);
      journal.keep();
      const ext = type.includes('mp4') ? 'mp4' : 'webm';
      rescueDialog('No cabe en la app', 'El dispositivo se ha quedado sin espacio. Guarda esta toma en tu galería o en Archivos para no perderla y borra algún proyecto antes de seguir.', blob, `Toma ${seg + 1}.${ext}`);
    } finally {
      finished();
    }
  });
  state.recorder = rec;
  state.recInfo = info;
  state.recording = true;
  state.recStart = performance.now();
  $('recTimer').hidden = false;
  $('segLabel').hidden = true;
  $('recTimer').textContent = '00:00';
  timerInterval = setInterval(() => {
    $('recTimer').textContent = fmtTime((performance.now() - state.recStart) / 1000);
  }, 250);
  startFollowing();
  state.matcher.reset(from);
  paintDelete();
  if (press.hold) navigator.vibrate?.(15);
  warnLowSpace();
  if (letGo()) stopRecording();
}

/** Hasta dónde se ha leído. Solo al grabar con el dedo puesto puede quedar un fragmento a medias. */
function partOf({ press, from, cont, duration, readPos, heard }, full) {
  const total = tokenize(full).length;
  const base = cont ? { cont: true, from } : {};
  if (!press.hold || total < 2) return base;
  const left = total - from;
  let to = readPos;
  let done;
  if (heard && readPos > from) done = to >= total - 1;
  else {
    // Sin reconocimiento de voz el texto avanza a su ritmo: se calcula por lo que ha durado el trozo.
    done = duration >= left * 0.3;
    to = Math.min(readPos > from ? readPos : total, from + Math.max(1, Math.round(duration * 2.8)));
  }
  if (done) return base;
  to = Math.min(total - 1, Math.max(from + 1, to));
  const words = tokenize(full);
  return { ...base, done: false, to, text: full.slice(words[from].start, words[to - 1].end) };
}

function stopRecording() {
  const info = state.recInfo;
  if (info) Object.assign(info, { duration: (performance.now() - state.recStart) / 1000, readPos: state.readPos, heard: state.activeVoice === 'speech' });
  clearTimeout(endTimer);
  clearInterval(timerInterval);
  stopFollowing();
  state.recording = false;
  $('recBtn').classList.remove('recording');
  $('recTimer').hidden = true;
  $('segLabel').hidden = false;
  const rec = state.recorder;
  state.recorder = null;
  rec?.stop();
  paintDelete();
}

function afterClipSaved(seg, take) {
  if (take.done === false) {
    loadSegment(seg);
    once('teleclip.hint.hold', 'Mantén pulsado otra vez para seguir donde lo dejaste, o pasa al siguiente si ya has terminado');
    return;
  }
  const isLast = seg >= state.segments.length - 1;
  if (isLast) {
    const missing = state.segments.findIndex((_, i) => !hasTake(i));
    toast(missing === -1 ? '¡Todos los clips grabados! Ve a «Editar» para montarlo' : `Clip ${seg + 1} guardado`);
    loadSegment(seg);
    return;
  }
  toast(`Clip ${seg + 1} guardado`);
  if (state.settings.autoAdvance && !$('view-record').hidden) loadSegment(seg + 1);
  else loadSegment(seg);
}

// Botón de grabar: un toque graba seguido hasta el siguiente toque; manteniéndolo pulsado se graba mientras dure.
const HOLD_MS = 300;
let press = null;
{
  const btn = $('recBtn');
  const begin = () => {
    if (press.begun) return;
    press.begun = true;
    startRecording(press);
  };
  btn.addEventListener('pointerdown', (e) => {
    if (e.button || press) return;
    e.preventDefault();
    if (state.countingDown) return void (state.countingDown = false);
    if (state.recording) return stopRecording();
    if (state.starting) return;
    level.prime(); // el audio debe activarse dentro del toque (iOS)
    try {
      btn.setPointerCapture(e.pointerId);
    } catch {
      /* el dedo ya no está */
    }
    const p = { id: e.pointerId, hold: false, released: false, begun: false };
    press = p;
    p.timer = setTimeout(() => {
      p.hold = true;
      btn.classList.add('holding');
      begin();
    }, HOLD_MS);
    if (!state.settings.countdown) begin(); // sin cuenta atrás no se pierde ni el primer instante
  });
  const up = (e) => {
    if (!press || e.pointerId !== press.id) return;
    clearTimeout(press.timer);
    btn.classList.remove('holding');
    press.released = true;
    level.prime();
    if (press.hold) {
      if (state.recording) stopRecording();
    } else begin();
    press = null;
  };
  btn.addEventListener('pointerup', up);
  btn.addEventListener('pointercancel', up);
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
  // Teclado y lectores de pantalla (un clic sin dedo ni ratón)
  btn.addEventListener('click', (e) => {
    if (e.detail || e.pointerType) return;
    if (state.countingDown) state.countingDown = false;
    else if (state.recording) stopRecording();
    else {
      level.prime();
      startRecording();
    }
  });
}

function once(key, text) {
  try {
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, '1');
  } catch {
    /* sin almacenamiento */
  }
  toast(text);
}

// ---------------------------------------------------------------- borrar el último clip

let armTimer = 0;
const lastTake = () => [...state.takes.values()].flat().reduce((a, t) => (!a || t.createdAt >= a.createdAt ? t : a), null);

function paintDelete() {
  const on = !!state.armed;
  $('delClip').innerHTML = ICON('del');
  $('delClip').classList.toggle('armed', on);
  $('delClip').setAttribute('aria-label', on ? 'Confirmar: borrar el último clip' : 'Borrar el último clip');
  $('delLabel').textContent = on ? '¿Seguro?' : 'Borrar';
  $('delCol').style.visibility = state.recording || lastTake() ? '' : 'hidden';
}

function disarmDelete() {
  clearTimeout(armTimer);
  const was = state.armed;
  state.armed = null;
  paintDelete();
  if (was) renderRecBar();
}

/** Primer toque: señala el último clip (y para, si se estaba grabando). Segundo toque: lo borra y vuelve a esa parte. */
$('delClip').addEventListener('click', async () => {
  if (state.countingDown) return void (state.countingDown = false);
  if (state.starting) return;
  if (state.recording) stopRecording();
  await state.saving;
  const take = lastTake();
  if (!take) return;
  if (state.armed !== take.id) {
    disarmDelete();
    state.armed = take.id;
    paintDelete();
    renderRecBar();
    navigator.vibrate?.(10);
    armTimer = setTimeout(disarmDelete, 4000);
    return;
  }
  clearTimeout(armTimer);
  state.armed = null;
  // Lo grabado en otro momento puede estar ya montado: se pregunta aparte.
  if (!state.session.has(take.id) && !confirm(`Este clip (parte ${take.seg + 1}) es de otra sesión. ¿Borrarlo también del montaje?`)) return disarmDelete();
  await dropTakeForGood(take);
  navigator.vibrate?.([10, 40, 10]);
  loadSegment(take.seg);
  toast(take.cont ? 'Trozo borrado. Graba otra vez desde ahí' : 'Clip borrado. Graba esta parte otra vez');
});

async function dropTakeForGood(take) {
  take.deleted = true;
  await removeTake(take);
  const round = lastRound(state.takes.get(take.seg) || []);
  const cfg = state.project.clips[take.seg];
  if (cfg) cfg.take = round[0]?.id ?? null;
  // Si había una toma anterior de esta parte, vuelve al montaje en lugar de la borrada.
  const e = state.project.edit;
  if (e?.known && round.length) {
    const ids = new Set(round.map((t) => t.id));
    const inUse = e.main?.some((c) => ids.has(c.srcId));
    if (!inUse) e.known = e.known.filter((id) => !ids.has(id));
  }
  saveProject();
}

async function openRecorder(i) {
  if (!state.segments.length) return;
  showView('record');
  applySettings();
  applyBoxPos();
  loadSegment(i);
  try {
    if (!localStorage.getItem('teleclip.hint.box')) {
      localStorage.setItem('teleclip.hint.box', '1');
      toast('Toca el botón rojo para grabar seguido, o mantenlo pulsado para grabar solo mientras lo aprietas');
    }
  } catch {
    /* sin almacenamiento */
  }
  await startCamera();
  keepAwake(true);
}

async function closeRecorder() {
  if (state.recording) stopRecording();
  state.countingDown = false;
  stopMeter();
  stopFollowing();
  $('settings').hidden = true;
  keepAwake(false);
  // No se suelta la cámara hasta que el último clip esté guardado del todo.
  await state.saving;
  if ($('view-record').hidden) stopCamera();
}

$('recBack').addEventListener('click', () => {
  closeRecorder();
  showView('script');
});
$('recToEdit').addEventListener('click', async () => {
  if (state.recording) return;
  await state.saving; // que la última toma ya esté en el proyecto
  closeRecorder();
  showView('clips');
});
$('edBack').addEventListener('click', () => showView('home'));

document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.recording) stopRecording();
  if (!document.hidden && !$('view-record').hidden) keepAwake(true);
});

// ---------------------------------------------------------------- editor

function updateBadge() {
  const n = [...state.takes.values()].filter((l) => l.length).length;
  $('clipBadge').hidden = n === 0;
  $('clipBadge').textContent = n;
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function removeTake(take) {
  await deleteTake(take.id);
  await deleteAsset(`px:${take.id}`); // su copia ligera, si la tenía
  const list = (state.takes.get(take.seg) || []).filter((t) => t.id !== take.id);
  if (list.length) state.takes.set(take.seg, list);
  else state.takes.delete(take.seg);
  const cfg = state.project.clips[take.seg];
  if (cfg?.take === take.id) cfg.take = list[list.length - 1]?.id ?? null;
  saveProject();
  updateBadge();
}

const fileBase = () =>
  (state.project?.name || 'takevo')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase() || 'takevo';

const editor = createEditor({
  getProject: () => state.project,
  saveProject,
  segments: () => state.segments,
  takes: () => state.takes,
  deleteTake: removeTake,
  openRecorder: (seg) => openRecorder(seg),
  openPro: (reason, onChange) => showPro(reason, { onChange }),
  openScript: () => showView('script'),
  voiceLang: () => state.settings.voiceLang,
  toast: (m) => toast(m),
  download,
  fmtTime: (s) => fmtTime(s),
  fileBase,
});

// ---------------------------------------------------------------- utilidades

function fmtTime(sec) {
  const s = Math.max(0, Math.round(sec || 0));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

let toastTimer = 0;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), Math.max(2600, msg.length * 55));
}

// ---------------------------------------------------------------- arranque

// ---------------------------------------------------------------- protección de los vídeos

const safety = safetyPanel({
  name: 'Takevo', key: 'teleclip', ext: 'takevo', toast,
  count: async () => {
    let n = 0;
    for (const p of await listProjects()) if (!isBlank(p, (await takesFor(p.id)).length)) n++;
    return n;
  },
  collect: async () => {
    await flushProject();
    const projects = [];
    for (const p of await listProjects()) {
      const takes = await takesFor(p.id);
      if (isBlank(p, takes.length)) continue;
      // Las copias ligeras se vuelven a crear solas: no hace falta llevarlas.
      projects.push({ project: p, takes, assets: (await assetsFor(p.id)).filter((a) => a.kind !== 'proxy') });
    }
    return { app: 'teleclip', v: 1, projects };
  },
  accepts: ['subti'],
  restore: async (data) => {
    const names = new Set((await listProjects()).map((p) => p.name));
    if (data.app === 'subti') {
      for (const p of data.projects) {
        const c = await convertSubti(p, uid());
        if (names.has(p.name)) c.project.name += ' (copia)';
        await saveConverted(c);
      }
      return data.projects.length;
    }
    for (const old of data.projects) {
      // Identificadores nuevos: abrir una copia nunca pisa lo que ya hay.
      const ids = new Map([old.project, ...old.takes, ...old.assets].map((x) => [x.id, uid()]));
      const { project, takes, assets } = remapIds(old, ids);
      if (names.has(project.name)) project.name += ' (copia)';
      try {
        for (const t of takes) await putTake(t);
        for (const a of assets) await putAsset(a);
        await putProject(project);
      } catch (err) {
        await deleteProject(project.id).catch(() => {});
        throw err;
      }
    }
    return data.projects.length;
  },
  changed: () => renderHome(),
});
$('homeBackup').addEventListener('click', () => safety.open());

/** Tomas que se estaban grabando cuando la app se cerró. */
async function recoverTakes() {
  const res = await recoverRecordings('teleclip', async (rec, blob, duration) => {
    let p = await getProject(rec.projectId);
    if (!p) {
      p = newProjectData('Grabación recuperada', rec.text);
      p.id = rec.projectId;
    }
    await putTake({
      id: rec.id, projectId: p.id, seg: rec.seg, blob, mime: rec.type, duration,
      createdAt: rec.startedAt, width: rec.width, height: rec.height, text: rec.text, ...(rec.cont ? { cont: true } : {}),
    });
    if (!rec.cont) p.clips = { ...p.clips, [rec.seg]: { ...p.clips?.[rec.seg], take: rec.id } };
    await putProject(p);
  });
  for (const { rec, duration } of res.saved) {
    safety.recovered({
      title: 'Hemos recuperado tu grabación',
      text: `La app se cerró mientras grababas «${rec.projectName}». Se han salvado ${fmtTime(duration)}. Toca para verla.`,
      open: async () => {
        await loadProject(rec.projectId);
        showView('clips');
      },
    });
  }
  for (const { rec, blob } of res.unreadable) {
    rescueDialog('Una grabación quedó a medias', 'La app se cerró mientras grababas y este navegador no puede abrir lo que se guardó. Puedes guardarlo y probar con otro reproductor.', blob, `Toma sin terminar.${rec.type.includes('mp4') ? 'mp4' : 'webm'}`);
  }
}

/** Vídeo recibido con «Compartir → Takevo» desde la galería (ver sw.js). */
async function openShared() {
  const c = await caches.open('takevo-share');
  const res = await c.match('shared-video');
  if (!res) return;
  const blob = await res.blob();
  await c.delete('shared-video');
  const name = decodeURIComponent(res.headers.get('X-Name') || 'Vídeo.mp4');
  await newProject(name.replace(/\.[^.]+$/, '').slice(0, 60));
  await showView('clips');
  editor.importFiles([new File([blob], name, { type: blob.type || 'video/mp4' })]);
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && paymentsReady() && pendingKey() && !document.querySelector('dialog[open]')) showPro('', { keyMode: true });
});

// ---------------------------------------------------------------- versión nueva

let updateReady = false;
/** Recarga con la versión nueva solo desde el inicio y sin nada abierto: nunca a mitad de una grabación o edición. */
async function applyUpdate() {
  const idle = () => updateReady && !$('view-home').hidden && !state.recording && !document.querySelector('dialog[open]');
  if (!idle()) return;
  await Promise.all([flushProject(), state.saving]).catch(() => {});
  if (idle()) location.reload();
}
function keepUpdated() {
  const sw = navigator.serviceWorker;
  sw.addEventListener('message', (e) => {
    if (e.data === 'version-nueva') e.source.postMessage('me-actualizo-sola');
  });
  let had = !!sw.controller; // la primera instalación no necesita recargar
  sw.addEventListener('controllerchange', () => {
    if (had) {
      updateReady = true;
      applyUpdate();
    }
    had = true;
  });
  sw.register('sw.js').then((reg) => {
    // Instalada en el móvil, la app vuelve de segundo plano sin recargarse: se busca versión nueva al volver.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) reg.update().catch(() => {});
    });
  }).catch(() => {});
}

async function init() {
  if (state.settings.bgMode == null) state.settings.bgMode = state.settings.bgBlur > 0 ? 'blur' : 'none';
  try {
    const bgAsset = await getAsset('bg-image');
    if (bgAsset?.blob) {
      state.bgImage = await createImageBitmap(bgAsset.blob);
      state.bgImageName = bgAsset.name;
    }
  } catch {
    /* sin imagen de fondo */
  }
  buildImagePanel();
  applySettings();
  await recoverTakes().catch((err) => console.warn('Sin diario de grabación', err));
  const moved = await moveFromSubti().catch((err) => console.warn('Sin datos de Subti', err));
  try {
    await loadProject(state.settings.projectId);
  } catch (err) {
    console.error(err);
    toast('No se pudo abrir el almacenamiento local');
  }
  await showView('home');
  await requestPersistence();
  safety.mount($('homeSafe'));
  if (moved?.draft) {
    safety.recovered({
      title: 'Tienes una grabación de Subti a medias',
      text: `${moved.draft.takes === 1 ? '1 toma guardada' : `${moved.draft.takes} tomas guardadas`}. Toca para seguir.`,
      open: async () => {
        await loadProject(moved.draft.id);
        showView('script');
      },
    });
  }
  if (moved?.moved) toast(moved.moved === 1 ? 'Tu proyecto de Subti ya está en Takevo' : `Tus ${moved.moved} proyectos de Subti ya están en Takevo`);
  if (moved?.failed) toast('Algún proyecto de Subti no cabe todavía. Sigue guardado: libera espacio y vuelve a abrir Takevo.');
  paintPro();
  refreshLicense().then(paintPro);
  const q = new URLSearchParams(location.search);
  if (q.has('compra')) showPro('¡Gracias por suscribirte! Pega la clave que te ha llegado por email.', { keyMode: true });
  if (q.has('shared')) openShared().catch((err) => console.error(err));
  if (q.has('compra') || q.has('shared') || q.has('desde')) history.replaceState(null, '', location.pathname);
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    keepUpdated();
  }
}

if (new URLSearchParams(location.search).has('debug')) window.__editor = editor; // pruebas automáticas
init();
