// Panel de Respondo: navegación, páginas y componentes compartidos.
import { openBuilder } from './builder.js';
import { tplPreview, tplVarFields, readVarFields, tplSelect, tplKey, STATUS, CATEGORY, LANGS } from './templates.js';

// ---------- Utilidades ----------
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export async function api(method, path, body) {
  const res = await fetch('/api' + path, {
    method,
    headers: { 'x-respondo': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/login') { boot(); throw new Error('Sesión caducada'); }
  if (res.status === 402) { premiumModal(data.error); throw Object.assign(new Error(data.error), { shown: true }); }
  if (!res.ok) throw new Error(data.error || 'Error ' + res.status);
  return data;
}

export function toast(msg, bad = false) {
  const t = document.createElement('div');
  t.className = 'toast' + (bad ? ' bad' : '');
  t.textContent = msg;
  $('#toasts').append(t);
  setTimeout(() => t.remove(), bad ? 5000 : 2600);
}
const tryOr = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { if (!e.shown) toast(e.message, true); } };

// ---------- Plan ----------
export let plan = { id: 'premium', limits: {}, usage: {} };
export const isFree = () => plan.id !== 'premium';
async function loadPlan() {
  plan = await api('GET', '/plan').catch(() => plan);
  const b = document.getElementById('planBadge');
  if (b) { b.textContent = isFree() ? 'Gratis' : 'Premium'; b.className = 'plan-badge ' + (isFree() ? 'free' : 'pro'); }
  document.querySelectorAll('[data-pro]').forEach((el) => el.classList.toggle('hidden', !isFree()));
  return plan;
}
export function premiumModal(reason) {
  const m = modal({
    title: '✨ Función Premium',
    body: `<p style="margin-top:0"><b>${esc(reason || 'Esta función es Premium')}</b></p>
      <p>Premium incluye:</p>
      <ul style="line-height:1.8;margin-top:0"><li>Respuestas con IA y sugerencias en la bandeja</li><li>Plantillas de WhatsApp</li><li>Difusiones</li><li>Contactos y automatizaciones sin límite</li></ul>
      <p class="muted">Durante la beta, Premium se activa con un código que te da quien te invitó: pégalo en Canales y ajustes → Plan.</p>`,
    foot: '<button class="btn" data-close>Ahora no</button><a class="btn primary" href="#/canales" data-close>Ir a mi plan</a>',
  });
  return m;
}
const proTag = (feature) => `<span class="pro-tag ${isFree() ? '' : 'hidden'}" data-pro title="Premium">PRO</span>`;

export function modal({ title, body, foot = '', wide = false }) {
  const o = document.createElement('div');
  o.className = 'overlay';
  o.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
    <div class="modal-head"><h2>${esc(title)}</h2><button class="btn ghost icon" data-close aria-label="Cerrar">${I.x}</button></div>
    <div class="modal-body">${body}</div>${foot ? `<div class="modal-foot">${foot}</div>` : ''}</div>`;
  const close = () => { o.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  o.addEventListener('mousedown', (e) => { if (e.target === o) close(); });
  o.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', onKey);
  document.body.append(o);
  return { el: o, close };
}

export function confirmBox(text, okLabel = 'Borrar') {
  return new Promise((resolve) => {
    const m = modal({ title: 'Confirmar', body: `<p style="margin:0">${esc(text)}</p>`, foot: `<button class="btn" data-close>Cancelar</button><button class="btn primary" data-ok>${esc(okLabel)}</button>` });
    m.el.querySelector('[data-ok]').onclick = () => { m.close(); resolve(true); };
    m.el.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) resolve(false); });
  });
}

// Campo de etiquetas/palabras (chips)
export function chipInput(el, values = [], { placeholder = 'Escribe y pulsa Intro', cls = '' } = {}) {
  let list = [...values];
  const draw = () => {
    el.innerHTML = list.map((v, i) => `<span class="chip ${cls}">${esc(v)}<button type="button" data-i="${i}" aria-label="Quitar">×</button></span>`).join('') + `<input placeholder="${esc(list.length ? '' : placeholder)}">`;
    const inp = el.querySelector('input');
    inp.onkeydown = (e) => {
      if ((e.key === 'Enter' || e.key === ',') && inp.value.trim()) {
        e.preventDefault();
        for (const v of inp.value.split(',').map((x) => x.trim()).filter(Boolean)) if (!list.includes(v)) list.push(v);
        draw(); el.querySelector('input').focus();
      } else if (e.key === 'Backspace' && !inp.value && list.length) { list.pop(); draw(); el.querySelector('input').focus(); }
    };
    inp.onblur = () => { if (inp.value.trim()) { inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); } };
  };
  el.classList.add('chips');
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-i]');
    if (b) { list.splice(Number(b.dataset.i), 1); draw(); } else el.querySelector('input')?.focus();
  });
  draw();
  return {
    get: () => { const v = el.querySelector('input')?.value.trim(); if (v && !list.includes(v)) list.push(v); return list; },
    add: (v) => { if (!list.includes(v)) { list.push(v); draw(); } },
  };
}

export const ago = (t) => {
  if (!t) return '';
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'ahora';
  if (s < 3600) return Math.floor(s / 60) + ' min';
  if (s < 86400) return Math.floor(s / 3600) + ' h';
  if (s < 7 * 86400) return Math.floor(s / 86400) + ' d';
  return new Date(t).toLocaleDateString();
};
const initials = (n) => (n || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
export const CH = { instagram: ['IG', 'Instagram'], messenger: ['FB', 'Messenger'], whatsapp: ['WA', 'WhatsApp'], sim: ['SIM', 'Simulador'] };
export const chIco = (t) => `<span class="ch-ico ${t}" title="${CH[t]?.[1] || ''}">${CH[t]?.[0] || '?'}</span>`;
const avatar = (c) => `<span class="avatar">${c.avatar ? `<img src="${esc(c.avatar)}" alt="" referrerpolicy="no-referrer">` : esc(initials(c.name || c.username))}${chIco(c.channelType)}</span>`;

export const TRIGGERS = {
  comment: { ico: '💬', name: 'Comentarios en publicaciones', desc: 'Alguien comenta (con o sin palabra clave) y le respondes en público y por DM.' },
  keyword: { ico: '🔑', name: 'Palabra clave por DM', desc: 'Te escriben una palabra o frase concreta por mensaje directo.' },
  story_reply: { ico: '↩️', name: 'Respuesta a historia', desc: 'Responden a una de tus historias de Instagram.' },
  story_mention: { ico: '📣', name: 'Mención en historia', desc: 'Te mencionan en su historia de Instagram.' },
  ref: { ico: '🔗', name: 'Enlace o QR', desc: 'Entran por un enlace ig.me / m.me / wa.me con código propio.' },
  welcome: { ico: '👋', name: 'Bienvenida', desc: 'Primer mensaje de alguien que nunca te había escrito.' },
  default: { ico: '💤', name: 'Respuesta por defecto', desc: 'Cuando ningún otro disparador encaja.' },
};

const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
export const I = {
  home: svg('<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>'),
  bolt: svg('<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>'),
  flow: svg('<rect x="3" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="16" width="7" height="5" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><path d="M10 5.5h4M6.5 8v8.5a2 2 0 0 0 2 2H14"/>'),
  inbox: svg('<path d="M4 4h16v12H15l-3 3-3-3H4z"/>'),
  users: svg('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6"/>'),
  send: svg('<path d="M22 2L11 13M22 2l-7 20-4-9-9-4z"/>'),
  plug: svg('<path d="M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4"/>'),
  play: svg('<path d="M6 4l14 8-14 8z"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  x: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  trash: svg('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>'),
  copy: svg('<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>'),
  menu: svg('<path d="M4 6h16M4 12h16M4 18h16"/>'),
  back: svg('<path d="M15 18l-6-6 6-6"/>'),
  user: svg('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'),
  pause: svg('<path d="M8 5v14M16 5v14"/>'),
  logout: svg('<path d="M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 17l-5-5 5-5M5 12h11"/>'),
  edit: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/>'),
  tpl: svg('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>'),
  refresh: svg('<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>'),
};

// ---------- Estado y arranque ----------
const app = $('#app');
let stream;
const listeners = new Set();
export const onLive = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

async function boot() {
  const me = await fetch('/api/me').then((r) => r.json());
  if (!me.authed) return loginView(me.needsSetup);
  shell(me);
  if (!stream) {
    stream = new EventSource('/api/stream');
    for (const type of ['message', 'contact', 'broadcast']) {
      stream.addEventListener(type, (e) => { const d = JSON.parse(e.data); for (const fn of listeners) fn(type, d); });
    }
  }
  route();
}

function loginView(setup) {
  app.innerHTML = `<div class="login"><form class="card">
    <img src="icon.svg" alt="">
    <h1>${setup ? 'Bienvenido a Respondo' : 'Entrar'}</h1>
    <p>${setup ? 'Crea la contraseña del panel. Solo tú la sabrás.' : 'Automatiza tus mensajes de Instagram, Facebook y WhatsApp.'}</p>
    <div class="field"><input class="input" type="password" name="pw" placeholder="Contraseña${setup ? ' (8+ caracteres)' : ''}" autocomplete="${setup ? 'new-password' : 'current-password'}" required autofocus></div>
    <div class="err"></div>
    <button class="btn primary">${setup ? 'Crear y entrar' : 'Entrar'}</button></form></div>`;
  $('form', app).onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api('POST', setup ? '/setup' : '/login', { password: e.target.pw.value });
      boot();
    } catch (err) { $('.err', app).textContent = err.message; }
  };
}

const NAV = [
  ['inicio', 'Inicio', 'home'],
  ['automatizaciones', 'Automatizaciones', 'bolt'],
  ['flujos', 'Flujos', 'flow'],
  ['bandeja', 'Bandeja', 'inbox'],
  ['contactos', 'Contactos', 'users'],
  ['difusiones', 'Difusiones', 'send'],
  ['plantillas', 'Plantillas WhatsApp', 'tpl'],
  ['canales', 'Canales y ajustes', 'plug'],
];

function shell(me = {}) {
  app.innerHTML = `<div class="shell">
    <nav class="side" id="side">
      <div class="brand"><img src="icon.svg" alt="">Respondo<a href="#/canales" id="planBadge" class="plan-badge"></a></div>
      ${NAV.map(([id, label, ico]) => `<a class="nav" href="#/${id}" data-nav="${id}">${I[ico]}<span>${label}</span>${id === 'bandeja' ? '<span class="count hidden" id="unreadCount"></span>' : ''}${['difusiones', 'plantillas'].includes(id) ? proTag() : ''}</a>`).join('')}
      <div class="spacer"></div>
      <button class="btn test-btn" id="simBtn">${I.play} Probar en el simulador</button>
      <a class="nav" href="#" id="logout">${I.logout}<span>Salir</span></a>
    </nav>
    <div class="main" id="main"><div class="mobile-bar"><button class="btn ghost icon" style="color:#fff" id="menuBtn">${I.menu}</button><b>Respondo</b></div>${me.demo ? '<div class="demo-bar">Versión de demostración: las cuentas y conversaciones son de ejemplo, no se envía nada a Instagram, Facebook ni WhatsApp y los datos vuelven a empezar cada vez que se reinicia. Prueba el bot con <b>Probar en el simulador</b>.</div>' : ''}<div id="view"></div></div>
  </div>`;
  $('#menuBtn').onclick = () => $('#side').classList.add('open');
  $('#side').addEventListener('click', (e) => { if (e.target === $('#side') || e.target.closest('.nav')) $('#side').classList.remove('open'); });
  $('#simBtn').onclick = () => openSimulator();
  $('#logout').onclick = async (e) => { e.preventDefault(); await api('POST', '/logout'); location.hash = ''; boot(); };
  refreshUnread();
  loadPlan();
  onLive(() => refreshUnreadSoon());
}
let unreadTimer;
const refreshUnreadSoon = () => { clearTimeout(unreadTimer); unreadTimer = setTimeout(refreshUnread, 600); };
async function refreshUnread() {
  const el = $('#unreadCount');
  if (!el) return;
  const list = await api('GET', '/conversations?filter=unread').catch(() => []);
  el.textContent = list.length;
  el.classList.toggle('hidden', !list.length);
}

let cleanup = null;
function route() {
  if (!$('#view')) return;
  cleanup?.(); cleanup = null;
  document.querySelectorAll('.overlay').forEach((o) => o.remove()); // cambiar de página cierra las ventanas abiertas
  const [page = 'inicio', arg] = location.hash.replace(/^#\/?/, '').split('/');
  $$('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === page));
  const view = $('#view');
  view.innerHTML = '';
  $('#main').scrollTop = 0;
  const pages = { inicio: pageHome, automatizaciones: pageTriggers, flujos: pageFlows, bandeja: pageInbox, contactos: pageContacts, difusiones: pageBroadcasts, plantillas: pageTemplates, canales: pageChannels };
  (pages[page] || pageHome)(view, arg ? decodeURIComponent(arg) : undefined);
}
window.addEventListener('hashchange', route);

// ---------- Inicio ----------
async function pageHome(view) {
  const [st, channels, triggers] = await Promise.all([api('GET', '/stats'), api('GET', '/channels'), api('GET', '/triggers'), loadPlan()]);
  const settings = await api('GET', '/settings');
  const real = channels.filter((c) => c.type !== 'sim');
  const steps = [
    [real.length > 0, 'Conecta Instagram, Facebook o WhatsApp', '#/canales'],
    [settings.appSecretSet, 'Pon el secreto de tu app de Meta (seguridad del webhook)', '#/canales'],
    [triggers.some((t) => t.active), 'Activa tu primera automatización', '#/automatizaciones'],
    [st.contacts > 0, 'Pruébala en el simulador o con un mensaje real', 'sim'],
  ];
  view.innerHTML = `<div class="page">
    <div class="page-head"><div class="grow"><h1>Hola 👋</h1><div class="sub">Así va tu atención automática</div></div>
      <a class="btn primary" href="#/automatizaciones">${I.plus} Nueva automatización</a></div>
    ${planBanner()}
    <div class="kpis">
      ${kpi('Contactos', st.contacts, `+${st.newContacts7d} en 7 días`)}
      ${kpi('Recibidos 24 h', st.messagesIn24h, 'mensajes y comentarios')}
      ${kpi('Enviados 24 h', st.messagesOut24h, st.errors24h ? `<span style="color:var(--bad)">${st.errors24h} con error</span>` : 'sin errores')}
      ${kpi('Esperan a una persona', st.needsHuman, `<a href="#/bandeja">Abrir bandeja</a>`)}
    </div>
    <div class="dash">
      <div class="card"><div class="card-head"><h2 class="grow">Últimos 14 días</h2></div>${chart(st.daily)}
        <div class="legend"><span><i class="dot" style="background:var(--accent)"></i>Enviados</span><span><i class="dot" style="background:var(--ink-3)"></i>Recibidos</span></div></div>
      <div style="display:flex;flex-direction:column;gap:16px">
        ${steps.every((s) => s[0]) ? '' : `<div class="card"><div class="card-head"><h2>Primeros pasos</h2></div><ul class="list checklist">
          ${steps.map(([done, label, href], i) => `<li class="click ${done ? 'done' : ''}" data-go="${href}"><span class="n">${done ? '✓' : i + 1}</span><span class="grow">${label}</span></li>`).join('')}</ul></div>`}
        <div class="card"><div class="card-head"><h2 class="grow">Automatizaciones más usadas</h2></div>
          ${st.topTriggers.length ? `<ul class="list">${st.topTriggers.map((t) => `<li class="click" data-go="#/automatizaciones"><span class="trig-type">${TRIGGERS[t.type]?.ico || '⚡'}</span><span class="grow title">${esc(t.name)}</span><b>${t.runs}</b></li>`).join('')}</ul>` : '<div class="empty">Aún no hay actividad</div>'}
        </div>
      </div>
    </div></div>`;
  view.addEventListener('click', (e) => {
    const g = e.target.closest('[data-go]');
    if (!g) return;
    if (g.dataset.go === 'sim') openSimulator(); else location.hash = g.dataset.go;
  });
}
const kpi = (l, v, d) => `<div class="card kpi"><div class="l">${l}</div><div class="v">${v}</div><div class="d">${d}</div></div>`;
function chart(daily) {
  const W = 700, H = 200, pad = 24;
  const max = Math.max(4, ...daily.map((d) => Math.max(d.in, d.out)));
  const bw = (W - pad) / daily.length;
  const y = (v) => H - 22 - (v / max) * (H - 40);
  const bars = daily.map((d, i) => {
    const x = pad + i * bw;
    return `<rect x="${x + bw * 0.18}" y="${y(d.in)}" width="${bw * 0.3}" height="${H - 22 - y(d.in)}" rx="3" fill="var(--ink-3)" opacity=".45"><title>${d.day}: ${d.in} recibidos</title></rect>
      <rect x="${x + bw * 0.5}" y="${y(d.out)}" width="${bw * 0.3}" height="${H - 22 - y(d.out)}" rx="3" fill="var(--accent)"><title>${d.day}: ${d.out} enviados</title></rect>
      ${i % 2 === 0 ? `<text x="${x + bw / 2}" y="${H - 6}" font-size="10" text-anchor="middle" fill="var(--ink-3)">${d.day.slice(8)}/${d.day.slice(5, 7)}</text>` : ''}`;
  }).join('');
  const grid = [0, 0.5, 1].map((f) => `<line x1="${pad}" x2="${W}" y1="${y(max * f)}" y2="${y(max * f)}" stroke="var(--line)"/><text x="0" y="${y(max * f) + 4}" font-size="10" fill="var(--ink-3)">${Math.round(max * f)}</text>`).join('');
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${grid}${bars}</svg></div>`;
}

// ---------- Automatizaciones (disparadores) ----------
async function pageTriggers(view) {
  const [triggers, flows] = await Promise.all([api('GET', '/triggers'), api('GET', '/flows')]);
  const flowName = Object.fromEntries(flows.map((f) => [f.id, f.name]));
  await loadPlan();
  const maxT = plan.limits.triggers;
  const working = new Set(triggers.filter((t) => t.active).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)).slice(0, maxT ?? Infinity).map((t) => t.id));
  view.innerHTML = `<div class="page">
    ${maxT ? `<div class="banner ${triggers.filter((t) => t.active).length > maxT ? 'warn' : 'ok'}" style="border-radius:10px;margin-bottom:14px">Plan Gratis: ${triggers.filter((t) => t.active).length} de ${maxT} automatizaciones activas. <a href="#/canales">Premium</a> no tiene límite.</div>` : ''}
    <div class="page-head"><div class="grow"><h1>Automatizaciones</h1><div class="sub">Qué pasa cuando alguien te comenta, te escribe o responde a una historia</div></div>
      <button class="btn primary" id="newT">${I.plus} Nueva</button></div>
    <div class="card">${triggers.length ? `<ul class="list">${triggers.map((t) => `
      <li class="click" data-id="${t.id}">
        <span class="trig-type">${TRIGGERS[t.type]?.ico || '⚡'}</span>
        <div class="grow"><div class="title">${esc(t.name)}</div>
          <div class="meta">${TRIGGERS[t.type]?.name || t.type}${t.keywords?.length ? ' · ' + t.keywords.map(esc).join(', ') : ''} → ${t.flowId ? esc(flowName[t.flowId] || 'flujo borrado') : '<span style="color:var(--bad)">sin flujo</span>'}</div></div>
        ${t.active && !working.has(t.id) ? '<span class="badge bad" title="El plan Gratis solo usa las automatizaciones activas más antiguas">No funciona: límite Gratis</span>' : ''}
        <span class="badge" title="Veces que se ha activado">${t.runs || 0} usos</span>
        <label class="switch" data-stop title="Activar o pausar"><input type="checkbox" data-toggle="${t.id}" ${t.active ? 'checked' : ''}><span></span></label>
      </li>`).join('')}</ul>` : `<div class="empty"><h3>Sin automatizaciones</h3>Crea una para responder sola a comentarios o mensajes.<br><button class="btn primary" id="newT2">${I.plus} Crear la primera</button></div>`}</div></div>`;
  const create = () => pickTriggerType((type) => editTrigger({ type, name: TRIGGERS[type].name, active: true, keywords: [], match: 'contains', publicReplies: type === 'comment' ? ['¡Te escribo por privado! 📩'] : [], channels: [] }, () => route()));
  $('#newT', view).onclick = create;
  $('#newT2', view)?.addEventListener('click', create);
  view.addEventListener('click', (e) => {
    if (e.target.closest('[data-stop]')) return;
    const li = e.target.closest('li[data-id]');
    if (li) editTrigger(triggers.find((t) => t.id === li.dataset.id), () => route());
  });
  view.addEventListener('change', tryOr(async (e) => {
    const id = e.target.dataset.toggle;
    if (id) { await api('PUT', '/triggers/' + id, { active: e.target.checked }); toast(e.target.checked ? 'Activada' : 'En pausa'); }
  }));
}

function pickTriggerType(cb) {
  const m = modal({ title: '¿Qué la pone en marcha?', wide: true, body: `<div class="type-grid">${Object.entries(TRIGGERS).map(([k, t]) => `
    <button class="type-card" data-type="${k}"><span class="trig-type">${t.ico}</span><span><b>${t.name}</b><span class="d">${t.desc}</span></span></button>`).join('')}</div>` });
  m.el.addEventListener('click', (e) => { const b = e.target.closest('[data-type]'); if (b) { m.close(); cb(b.dataset.type); } });
}

async function editTrigger(t, done) {
  const [flows, channels] = await Promise.all([api('GET', '/flows'), api('GET', '/channels')]);
  const type = t.type;
  const hasKw = ['comment', 'keyword', 'story_reply'].includes(type);
  const igChannels = channels.filter((c) => c.type === 'instagram');
  const m = modal({
    title: (t.id ? '' : 'Nueva: ') + TRIGGERS[type].name, wide: true,
    body: `<form id="tf">
      <div class="field"><label>Nombre</label><input class="input" name="name" value="${esc(t.name)}" required></div>
      ${hasKw ? `<div class="field"><label>Palabras clave</label><div id="kw"></div>
        <div class="hint">${type === 'keyword' ? 'Al menos una. No distingue mayúsculas ni tildes.' : 'Déjalo vacío para que salte con cualquier texto.'}</div></div>
        <div class="field"><label>Cómo se compara</label><select class="input" name="match">
          <option value="contains" ${t.match === 'contains' ? 'selected' : ''}>El mensaje contiene la palabra</option>
          <option value="exact" ${t.match === 'exact' ? 'selected' : ''}>El mensaje es exactamente la palabra</option>
          <option value="starts" ${t.match === 'starts' ? 'selected' : ''}>El mensaje empieza por la palabra</option></select></div>` : ''}
      ${type === 'comment' ? `<div class="field"><label>Publicaciones</label><div id="posts"></div>
          <div class="hint">IDs de publicación. Vacío = todas las publicaciones (también las futuras). ${igChannels.length ? '<a href="#" id="pickPost">Elegir de Instagram</a>' : ''}</div><div id="postGrid"></div></div>
        <div class="field"><label>Respuestas públicas al comentario</label><textarea class="input" name="publicReplies" placeholder="Una por línea. Se elige una al azar para parecer más natural.">${esc((t.publicReplies || []).join('\n'))}</textarea>
          <div class="hint">El primer mensaje del flujo se envía como respuesta privada al comentario. Meta solo deja enviar un mensaje así: pon botones en él para que la conversación siga.</div></div>` : ''}
      ${type === 'ref' ? `<div class="field"><label>Código del enlace</label><input class="input" name="ref" value="${esc(t.ref || '')}" placeholder="ej. sorteo-junio" required pattern="[A-Za-z0-9_\\-]+">
        <div class="hint" id="refLinks"></div></div>` : ''}
      <div class="field"><label>Flujo que se envía</label><div class="row"><select class="input grow" name="flowId">
        <option value="">— Elige un flujo —</option>${flows.map((f) => `<option value="${f.id}" ${f.id === t.flowId ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}
        <option value="__new">＋ Crear un flujo nuevo</option></select>
        ${t.flowId ? `<a class="btn" href="#/flujos/${t.flowId}" data-close>${I.edit} Editar</a>` : ''}</div></div>
      <div class="grid2">
        <div class="field"><label>Añadir etiquetas al contacto</label><div id="tags"></div></div>
        ${['keyword', 'default', 'story_reply', 'comment', 'story_mention'].includes(type) ? `<div class="field"><label>No repetir con la misma persona durante</label>
          <div class="row"><input class="input" type="number" min="0" name="cooldownHours" value="${t.cooldownHours || 0}" style="width:100px"><span class="muted">horas (0 = sin límite)</span></div></div>` : ''}
      </div>
      <div class="field"><label>Canales</label><div class="row wrap">${['instagram', 'messenger', 'whatsapp'].map((c) => `<label class="row" style="gap:6px"><input type="checkbox" name="ch" value="${c}" ${!t.channels?.length || t.channels.includes(c) ? 'checked' : ''}> ${chIco(c)} ${CH[c][1]}</label>`).join('')}</div></div>
      <label class="row"><span class="switch"><input type="checkbox" name="active" ${t.active ? 'checked' : ''}><span></span></span> Activa</label>
    </form>`,
    foot: `${t.id ? `<button class="btn danger" id="delT" style="margin-right:auto">${I.trash} Borrar</button>` : ''}<button class="btn" data-close>Cancelar</button><button class="btn primary" id="saveT">Guardar</button>`,
  });
  const f = $('#tf', m.el);
  const kw = hasKw ? chipInput($('#kw', m.el), t.keywords || [], { placeholder: 'ej. precio, info, GUIA' }) : null;
  const posts = type === 'comment' ? chipInput($('#posts', m.el), t.postIds || [], { placeholder: 'Todas las publicaciones' }) : null;
  const tags = chipInput($('#tags', m.el), t.addTags || [], { placeholder: 'ej. lead', cls: 'tag' });

  if (type === 'ref') {
    const upd = () => {
      const code = f.ref.value || 'codigo';
      $('#refLinks', m.el).innerHTML = channels.filter((c) => c.type !== 'sim').map((c) =>
        c.type === 'instagram' ? `Instagram: <code>https://ig.me/m/${esc(c.username || 'tu_usuario')}?ref=${esc(code)}</code>`
          : c.type === 'messenger' ? `Messenger: <code>https://m.me/${esc(c.externalId)}?ref=${esc(code)}</code>` : '').filter(Boolean).join('<br>') || 'Conecta un canal para ver tus enlaces.';
    };
    f.ref.oninput = upd; upd();
  }
  $('#pickPost', m.el)?.addEventListener('click', tryOr(async (e) => {
    e.preventDefault();
    const grid = $('#postGrid', m.el);
    grid.innerHTML = '<p class="muted">Cargando…</p>';
    const media = (await Promise.all(igChannels.map((c) => api('GET', `/channels/${c.id}/media`).catch(() => [])))).flat();
    grid.innerHTML = `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(90px,1fr));gap:6px;margin-top:8px">${media.map((p) => `
      <button type="button" data-post="${p.id}" title="${esc(p.caption || '')}" style="border:2px solid var(--line);border-radius:8px;padding:0;overflow:hidden;cursor:pointer;aspect-ratio:1;background:var(--panel-2)">
      <img src="${esc(p.thumbnail_url || p.media_url)}" style="width:100%;height:100%;object-fit:cover" alt=""></button>`).join('') || '<p class="muted">No hay publicaciones.</p>'}</div>`;
    grid.onclick = (ev) => {
      const b = ev.target.closest('[data-post]');
      if (!b) return;
      posts.add(b.dataset.post);
      b.style.borderColor = 'var(--accent)';
    };
  }));
  $('#delT', m.el)?.addEventListener('click', tryOr(async () => {
    if (!(await confirmBox('¿Borrar esta automatización?'))) return;
    await api('DELETE', '/triggers/' + t.id); m.close(); done();
  }));
  $('#saveT', m.el).onclick = tryOr(async () => {
    if (!f.reportValidity()) return;
    const data = {
      name: f.name.value.trim(), type, active: f.active.checked,
      channels: $$('[name=ch]:checked', f).map((x) => x.value), addTags: tags.get(),
    };
    if (data.channels.length === 3) data.channels = [];
    if (hasKw) { data.keywords = kw.get(); data.match = f.match.value; }
    if (type === 'keyword' && !data.keywords.length) return toast('Añade al menos una palabra clave', true);
    if (type === 'comment') { data.postIds = posts.get(); data.publicReplies = f.publicReplies.value.split('\n').map((s) => s.trim()).filter(Boolean); }
    if (type === 'ref') data.ref = f.ref.value.trim();
    if (f.cooldownHours) data.cooldownHours = Number(f.cooldownHours.value) || 0;
    let flowId = f.flowId.value;
    if (flowId === '__new') {
      const nf = await api('POST', '/flows', { name: data.name });
      flowId = nf.id;
    }
    data.flowId = flowId || null;
    const saved = t.id ? await api('PUT', '/triggers/' + t.id, data) : await api('POST', '/triggers', data);
    m.close();
    toast('Guardada');
    if (f.flowId.value === '__new') location.hash = '#/flujos/' + flowId; else done(saved);
  });
}

// ---------- Flujos ----------
async function pageFlows(view, id) {
  if (id) {
    const close = openBuilder(id, { api, toast, modal, esc, confirmBox, openSimulator, isFree, onExit: () => { location.hash = '#/flujos'; } });
    cleanup = close;
    return;
  }
  const [flows, triggers] = await Promise.all([api('GET', '/flows'), api('GET', '/triggers')]);
  const COLORS = { ai: 'var(--n-ai)', template: 'var(--n-tpl)', message: 'var(--n-message)', input: 'var(--n-input)', delay: 'var(--n-delay)', condition: 'var(--n-condition)', action: 'var(--n-action)', random: 'var(--n-random)', goto: 'var(--n-goto)', start: 'var(--ok)' };
  const mini = (f) => {
    const xs = f.nodes.map((n) => n.x), ys = f.nodes.map((n) => n.y);
    const minX = Math.min(...xs), minY = Math.min(...ys), w = Math.max(...xs) - minX + 260, h = Math.max(...ys) - minY + 120;
    const s = Math.min(240 / w, 80 / h);
    return f.nodes.map((n) => `<i style="left:${8 + (n.x - minX) * s}px;top:${5 + (n.y - minY) * s}px;width:${Math.max(10, 240 * s)}px;background:${COLORS[n.type]}"></i>`).join('');
  };
  view.innerHTML = `<div class="page">
    <div class="page-head"><div class="grow"><h1>Flujos</h1><div class="sub">Las conversaciones que envía el bot: mensajes, botones, preguntas, esperas y condiciones</div></div>
      <button class="btn primary" id="newF">${I.plus} Nuevo flujo</button></div>
    ${flows.length ? `<div class="flows-grid">${flows.map((f) => {
      const used = triggers.filter((t) => t.flowId === f.id);
      return `<div class="card flow-card" data-id="${f.id}"><div class="mini">${mini(f)}</div>
        <div class="row"><span class="grow">${esc(f.name)}</span>
          <button class="btn sm ghost icon" data-dup="${f.id}" title="Duplicar">${I.copy}</button>
          <button class="btn sm ghost icon danger" data-del="${f.id}" title="Borrar">${I.trash}</button></div>
        <div class="row wrap small muted">${f.nodes.length - 1} pasos · ${used.length ? used.map((t) => `<span class="badge">${TRIGGERS[t.type]?.ico} ${esc(t.name)}</span>`).join(' ') : 'sin disparador'}</div></div>`;
    }).join('')}</div>` : `<div class="card empty"><h3>Aún no hay flujos</h3><button class="btn primary" id="newF2">${I.plus} Crear flujo</button></div>`}</div>`;
  const create = tryOr(async () => { const f = await api('POST', '/flows', { name: 'Flujo nuevo' }); location.hash = '#/flujos/' + f.id; });
  $('#newF', view).onclick = create;
  $('#newF2', view)?.addEventListener('click', create);
  view.addEventListener('click', tryOr(async (e) => {
    const dup = e.target.closest('[data-dup]'), del = e.target.closest('[data-del]'), card = e.target.closest('.flow-card');
    if (dup) { await api('POST', `/flows/${dup.dataset.dup}/duplicate`); toast('Duplicado'); route(); }
    else if (del) {
      if (await confirmBox('¿Borrar este flujo? Las automatizaciones que lo usan quedarán en pausa.')) { await api('DELETE', '/flows/' + del.dataset.del); route(); }
    } else if (card) location.hash = '#/flujos/' + card.dataset.id;
  }));
}

// ---------- Bandeja ----------
async function pageInbox(view, contactId) {
  let filter = 'all', term = '', current = contactId || null;
  view.innerHTML = `<div class="inbox ${current ? 'open' : ''}" id="inbox">
    <section class="list-col">
      <div style="padding:12px 12px 0"><input class="input" id="q" placeholder="Buscar persona…"></div>
      <div class="tabs">${[['all', 'Todas'], ['unread', 'Sin leer'], ['human', 'Para mí']].map(([k, l]) => `<button class="tabbtn ${k === 'all' ? 'on' : ''}" data-f="${k}">${l}</button>`).join('')}</div>
      <div class="conv-list" id="convs"></div>
    </section>
    <section class="chat" id="chat"><div class="empty" style="margin:auto">Elige una conversación</div></section>
    <section class="profile-col" id="prof"></section>
  </div>`;
  const inbox = $('#inbox', view);
  const loadList = async () => {
    const list = await api('GET', `/conversations?filter=${filter}&q=${encodeURIComponent(term)}`);
    $('#convs', view).innerHTML = list.length ? list.map((c) => `
      <div class="conv ${c.id === current ? 'on' : ''}" data-id="${c.id}">${avatar(c)}
        <div class="grow"><div class="nm"><span>${esc(c.name || c.username || 'Sin nombre')}</span>${c.paused ? '<span class="badge warn">Humano</span>' : ''}</div>
        <div class="pv">${c.last ? (c.last.dir === 'out' ? 'Tú: ' : '') + esc(c.last.text || (c.last.image ? '📷 Imagen' : '')) : ''}</div></div>
        <div style="text-align:right"><div class="tm">${ago(c.last?.at)}</div>${c.unread ? `<span class="unread">${c.unread}</span>` : ''}</div></div>`).join('')
      : '<div class="empty">Nada por aquí</div>';
  };
  const open = async (id) => {
    current = id;
    inbox.classList.add('open');
    $$('.conv', view).forEach((c) => c.classList.toggle('on', c.dataset.id === id));
    history.replaceState(null, '', '#/bandeja/' + id);
    await Promise.all([loadChat(), loadProfile()]);
    loadList();
  };
  const loadChat = async () => {
    if (!current) return;
    const [c, msgs] = await Promise.all([api('GET', '/contacts/' + current), api('GET', `/contacts/${current}/messages`)]);
    const chat = $('#chat', view);
    const keep = chat.querySelector('textarea')?.value || '';
    chat.innerHTML = `<div class="chat-head"><button class="btn ghost icon back-btn" id="back">${I.back}</button>${avatar(c)}
        <div class="grow"><b>${esc(c.name || c.username || 'Sin nombre')}</b><div class="small muted">${CH[c.channelType]?.[1] || ''}${c.username ? ' · @' + esc(c.username) : ''}</div></div>
        <button class="btn sm ${c.paused ? 'primary' : ''}" id="pauseBtn" title="Mientras está en pausa, el bot no responde a esta persona">${c.paused ? `${I.play} Reactivar bot` : `${I.pause} Atender yo`}</button>
        <button class="btn sm ghost icon" id="profBtn" title="Perfil">${I.user}</button></div>
      ${c.paused ? '<div class="banner ok">Estás atendiendo tú: el bot no responde hasta que lo reactives.</div>' : ''}
      ${!c.inWindow ? `<div class="banner warn">${c.channelType === 'whatsapp' ? 'Han pasado más de 24 h desde su último mensaje: solo puedes escribirle con una plantilla aprobada (botón de la izquierda del cuadro de texto).' : 'Han pasado más de 24 h desde su último mensaje: Meta no deja escribirle hasta que vuelva a escribir.'}</div>` : ''}
      <div class="msgs" id="msgs">${msgs.map(bubble).join('')}</div>
      <form class="composer" id="composer">${['whatsapp', 'sim'].includes(c.channelType) ? `<button type="button" class="btn icon" id="sendTpl" title="Enviar una plantilla de WhatsApp">${I.tpl}</button>` : ''}<textarea class="input" placeholder="${c.inWindow ? 'Escribe una respuesta… (Intro envía)' : 'Fuera de la ventana de 24 h'}" ${c.inWindow ? '' : 'disabled'}>${esc(keep)}</textarea>
        <button type="button" class="btn icon" id="suggest" title="Sugerir respuesta con IA" ${c.inWindow ? '' : 'disabled'}>✨</button>
        <button class="btn primary icon" ${c.inWindow ? '' : 'disabled'} aria-label="Enviar">${I.send}</button></form>`;
    const box = $('#msgs', chat); box.scrollTop = box.scrollHeight;
    $('#back', chat).onclick = () => { inbox.classList.remove('open'); current = null; history.replaceState(null, '', '#/bandeja'); };
    $('#profBtn', chat).onclick = () => inbox.classList.toggle('show-profile');
    $('#pauseBtn', chat).onclick = tryOr(async () => { await api('PATCH', '/contacts/' + current, { paused: !c.paused }); loadChat(); loadProfile(); });
    const ta = $('textarea', chat);
    $('#sendTpl', chat)?.addEventListener('click', () => sendTemplateModal(current));
    $('#suggest', chat).onclick = tryOr(async (e) => {
      const b = e.currentTarget;
      b.disabled = true; b.textContent = '…';
      try {
        const r = await api('POST', `/contacts/${current}/suggest`);
        ta.value = r.text; ta.focus();
        if (r.handoff) toast('La IA cree que esto necesita tu criterio: revisa antes de enviar');
      } finally { b.disabled = false; b.textContent = '✨'; }
    });
    ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#composer', chat).requestSubmit(); } };
    $('#composer', chat).onsubmit = tryOr(async (e) => {
      e.preventDefault();
      const text = ta.value.trim();
      if (!text) return;
      ta.value = '';
      await api('POST', `/contacts/${current}/send`, { text });
    });
  };
  const loadProfile = async () => {
    if (!current) return;
    const [c, flows, fieldsList] = await Promise.all([api('GET', '/contacts/' + current), api('GET', '/flows'), api('GET', '/fields')]);
    const prof = $('#prof', view);
    prof.innerHTML = `<div class="profile">
      <div class="who">${avatar(c)}<b>${esc(c.name || 'Sin nombre')}</b><span class="muted">${c.username ? '@' + esc(c.username) : ''}</span></div>
      <dl class="kv"><dt>Canal</dt><dd>${chIco(c.channelType)} ${esc(c.channelName || '')}</dd>
        <dt>Desde</dt><dd>${new Date(c.createdAt).toLocaleDateString()}</dd>
        <dt>Último msj.</dt><dd>${c.lastInboundAt ? ago(c.lastInboundAt) : '—'}</dd>
        <dt>Suscrito</dt><dd>${c.subscribed ? 'Sí' : 'No'}</dd>
        ${c.waiting ? '<dt>Estado</dt><dd><span class="badge accent">Esperando respuesta</span></dd>' : ''}</dl>
      <div class="sect"><h3>Etiquetas</h3><div id="ptags"></div></div>
      <div class="sect"><h3>Campos</h3><div id="pfields">${fieldsList.map((k) => `<div class="field" style="margin-bottom:8px"><label class="small">${esc(k)}</label><input class="input" data-field="${esc(k)}" value="${esc(c.fields?.[k] ?? '')}"></div>`).join('')}</div>
        <button class="btn sm" id="addField">${I.plus} Campo</button></div>
      <div class="sect"><h3>Notas</h3><textarea class="input" id="notes" placeholder="Solo las ves tú">${esc(c.notes || '')}</textarea></div>
      <div class="sect"><h3>Enviar un flujo</h3><div class="row"><select class="input grow" id="sendFlow">${flows.map((f) => `<option value="${f.id}">${esc(f.name)}</option>`).join('')}</select><button class="btn" id="sendFlowBtn">Enviar</button></div></div>
      <div class="sect"><button class="btn sm danger" id="delC">${I.trash} Borrar contacto</button></div></div>`;
    const tagsInput = chipInput($('#ptags', prof), c.tags, { cls: 'tag', placeholder: 'Añadir etiqueta' });
    const save = tryOr(async () => {
      const fields = { ...c.fields };
      for (const i of $$('[data-field]', prof)) { if (i.value.trim()) fields[i.dataset.field] = i.value.trim(); else delete fields[i.dataset.field]; }
      await api('PATCH', '/contacts/' + current, { tags: tagsInput.get(), fields, notes: $('#notes', prof).value });
      toast('Guardado');
    });
    $('#ptags', prof).addEventListener('keydown', (e) => { if (e.key === 'Enter') setTimeout(save, 0); });
    $('#ptags', prof).addEventListener('click', (e) => { if (e.target.closest('button')) setTimeout(save, 0); });
    prof.addEventListener('change', (e) => { if (e.target.matches('[data-field], #notes')) save(); });
    $('#addField', prof).onclick = () => {
      const k = prompt('Nombre del campo (ej. ciudad):');
      if (!k) return;
      const key = k.trim().toLowerCase().replace(/[^\w-]+/g, '_');
      $('#pfields', prof).insertAdjacentHTML('beforeend', `<div class="field" style="margin-bottom:8px"><label class="small">${esc(key)}</label><input class="input" data-field="${esc(key)}"></div>`);
      $(`[data-field="${key}"]`, prof).focus();
    };
    $('#sendFlowBtn', prof).onclick = tryOr(async () => { await api('POST', `/contacts/${current}/flow`, { flowId: $('#sendFlow', prof).value }); toast('Flujo enviado'); });
    $('#delC', prof).onclick = tryOr(async () => {
      if (!(await confirmBox('¿Borrar el contacto y su conversación?'))) return;
      await api('DELETE', '/contacts/' + current); current = null; location.hash = '#/bandeja';
    });
  };
  $('#q', view).oninput = (e) => { term = e.target.value; loadList(); };
  view.addEventListener('click', (e) => {
    const t = e.target.closest('[data-f]');
    if (t) { filter = t.dataset.f; $$('[data-f]', view).forEach((b) => b.classList.toggle('on', b === t)); loadList(); }
    const c = e.target.closest('.conv');
    if (c) open(c.dataset.id);
  });
  let timer;
  cleanup = onLive((type, d) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      loadList();
      if (d.contactId === current) { if (type === 'message') loadChat(); else loadProfile(); }
    }, 250);
  });
  await loadList();
  if (current) open(current);
}

export function bubble(m, { clickable = false } = {}) {
  if (m.kind === 'system') return `<div class="bubble sys">⚠️ ${esc(m.text)}</div>`;
  const cls = m.dir === 'in' ? 'in' : 'out' + (m.source === 'agent' ? ' agent' : '');
  const btns = m.buttons?.length ? `<div class="btns">${m.buttons.map((b) => b.url
    ? `<span>↗ ${esc(b.title)}</span>`
    : clickable ? `<button data-payload="${esc(b.payload)}" data-title="${esc(b.title)}">${esc(b.title)}</button>` : `<span>${esc(b.title)}</span>`).join('')}</div>` : '';
  const tag = m.kind === 'template' ? '📋 Plantilla · ' : m.kind === 'private_reply' ? '🔒 Respuesta privada · ' : m.source === 'ai' ? '✨ IA · ' : m.source === 'broadcast' ? '📢 Difusión · ' : m.source === 'agent' ? 'Tú · ' : m.dir === 'out' ? 'Bot · ' : '';
  return `<div class="bubble ${cls} ${m.error ? 'err' : ''}">${m.image ? `<img src="${esc(m.image)}" alt="">` : ''}${esc(m.text || '')}${btns}${m.error ? `<span class="errtxt">No se envió: ${esc(m.error)}</span>` : ''}</div>
    <div class="stamp ${m.dir === 'out' ? 'r' : ''}">${tag}${new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>`;
}

// ---------- Contactos ----------
async function pageContacts(view) {
  let term = '', tag = '';
  const tags = await api('GET', '/tags');
  view.innerHTML = `<div class="page">
    <div class="page-head"><div class="grow"><h1>Contactos</h1><div class="sub" id="total"></div></div>
      <button class="btn" id="csv">Exportar CSV</button></div>
    <div class="row wrap" style="margin-bottom:14px"><input class="input grow" id="q" placeholder="Buscar por nombre, usuario, email…" style="max-width:360px">
      <select class="input" id="tag" style="width:auto"><option value="">Todas las etiquetas</option>${tags.map((t) => `<option>${esc(t)}</option>`).join('')}</select></div>
    <div class="card table-wrap"><table class="table"><thead><tr><th>Persona</th><th>Etiquetas</th><th>Email / Teléfono</th><th>Último mensaje</th><th>Estado</th></tr></thead><tbody id="rows"></tbody></table></div></div>`;
  let rows = [];
  const load = async () => {
    rows = await api('GET', `/contacts?q=${encodeURIComponent(term)}&tag=${encodeURIComponent(tag)}`);
    $('#total', view).textContent = `${rows.length} ${rows.length === 1 ? 'persona' : 'personas'}`;
    $('#rows', view).innerHTML = rows.map((c) => `<tr class="click" data-id="${c.id}">
      <td><div class="row">${avatar(c)}<div><b>${esc(c.name || 'Sin nombre')}</b><div class="small muted">${c.username ? '@' + esc(c.username) : esc(CH[c.channelType]?.[1] || '')}</div></div></div></td>
      <td>${c.tags.map((t) => `<span class="chip tag">${esc(t)}</span>`).join(' ')}</td>
      <td class="small">${esc(c.fields?.email || '')}<br>${esc(c.fields?.phone || '')}</td>
      <td class="small muted">${ago(c.lastInboundAt)}</td>
      <td>${c.paused ? '<span class="badge warn">Humano</span>' : ''} ${c.inWindow ? '<span class="badge ok">Ventana 24 h</span>' : ''} ${c.subscribed ? '' : '<span class="badge bad">Baja</span>'}</td></tr>`).join('')
      || '<tr><td colspan="5"><div class="empty">Sin contactos todavía</div></td></tr>';
  };
  $('#q', view).oninput = (e) => { term = e.target.value; load(); };
  $('#tag', view).onchange = (e) => { tag = e.target.value; load(); };
  view.addEventListener('click', (e) => { const r = e.target.closest('tr[data-id]'); if (r) location.hash = '#/bandeja/' + r.dataset.id; });
  $('#csv', view).onclick = () => {
    const keys = [...new Set(rows.flatMap((c) => Object.keys(c.fields || {})))];
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [['nombre', 'usuario', 'canal', 'etiquetas', 'suscrito', 'alta', ...keys].map(q).join(','),
      ...rows.map((c) => [c.name, c.username, c.channelType, c.tags.join('|'), c.subscribed ? 'si' : 'no', new Date(c.createdAt).toISOString(), ...keys.map((k) => c.fields?.[k])].map(q).join(','))].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
    a.download = 'contactos.csv'; a.click();
  };
  load();
}

// ---------- Difusiones ----------
async function pageBroadcasts(view) {
  const list = await api('GET', '/broadcasts');
  const ST = { draft: ['Borrador', ''], scheduled: ['Programada', 'warn'], sending: ['Enviando…', 'accent'], sent: ['Enviada', 'ok'] };
  view.innerHTML = `<div class="page">
    <div class="page-head"><div class="grow"><h1>Difusiones</h1><div class="sub">Envía un mensaje a muchos contactos a la vez</div></div>
      <button class="btn primary" id="newB">${I.plus} Nueva difusión</button></div>
    <div class="card">${list.length ? `<ul class="list">${[...list].reverse().map((b) => `<li class="click" data-id="${b.id}">
      <span class="trig-type">📢</span><div class="grow"><div class="title">${esc(b.name)}</div>
      <div class="meta">${b.status === 'scheduled' ? 'Sale el ' + new Date(b.scheduledAt).toLocaleString() : b.sentAt ? 'Enviada el ' + new Date(b.sentAt).toLocaleString() : 'Creada ' + ago(b.createdAt)}
      ${b.stats ? ` · ${b.stats.sent} enviados${b.stats.skipped ? `, ${b.stats.skipped} fuera de ventana` : ''}${b.stats.failed ? `, ${b.stats.failed} fallidos` : ''}` : ''}</div></div>
      <span class="badge ${ST[b.status]?.[1]}">${ST[b.status]?.[0]}</span></li>`).join('')}</ul>`
      : '<div class="empty"><h3>Sin difusiones</h3>Avisa a tus contactos de una novedad, un directo o una oferta.</div>'}</div>
    <p class="small muted" style="margin-top:14px">ℹ️ Meta solo permite escribir a quien te ha escrito en las últimas 24 h. Las difusiones se envían a esas personas y omiten al resto, para que tu cuenta no tenga problemas. En WhatsApp puedes llegar a todos con una <a href="#/plantillas">plantilla aprobada</a>.</p></div>`;
  $('#newB', view).onclick = () => editBroadcast({ name: 'Difusión ' + new Date().toLocaleDateString(), text: '', filter: {} });
  view.addEventListener('click', (e) => { const li = e.target.closest('li[data-id]'); if (li) editBroadcast(list.find((b) => b.id === li.dataset.id)); });
  cleanup = onLive((type) => { if (type === 'broadcast') route(); });
}

async function editBroadcast(b) {
  const [flows, channels, tags] = await Promise.all([api('GET', '/flows'), api('GET', '/channels'), api('GET', '/tags')]);
  const locked = b.status === 'sending' || b.status === 'sent';
  const templates = await api('GET', '/templates').catch(() => []);
  const mode = b.template ? 'template' : b.flowId ? 'flow' : 'text';
  const local = (t) => { const d = new Date(t - new Date().getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };
  const m = modal({
    title: locked ? b.name : b.id ? 'Editar difusión' : 'Nueva difusión', wide: true,
    body: `<form id="bf"><fieldset ${locked ? 'disabled' : ''} style="border:0;padding:0;margin:0">
      <div class="field"><label>Nombre interno</label><input class="input" name="name" value="${esc(b.name)}" required></div>
      <div class="field"><label>Qué se envía</label><div class="row">
        <label class="row" style="gap:6px"><input type="radio" name="mode" value="text" ${mode === 'text' ? 'checked' : ''}> Un mensaje</label>
        <label class="row" style="gap:6px"><input type="radio" name="mode" value="flow" ${mode === 'flow' ? 'checked' : ''}> Un flujo (con botones, preguntas…)</label>
        <label class="row" style="gap:6px"><input type="radio" name="mode" value="template" ${mode === 'template' ? 'checked' : ''}> Plantilla de WhatsApp</label></div></div>
      <div class="hidden" id="tplF"><div class="field">${tplSelect(templates, b.template)}</div><div class="grid2"><div id="tplVars"></div><div id="tplPrev" class="wa-chat"></div></div>
        <div class="hint" style="margin:-6px 0 12px">Con plantilla llega a todos tus contactos de WhatsApp, aunque lleven más de 24 h sin escribirte. Los botones de respuesta rápida ponen en marcha la automatización cuya palabra clave coincida con el texto del botón.</div></div>
      <div class="field" id="textF"><textarea class="input" name="text" placeholder="Hola {{first_name}}, …">${esc(b.text || '')}</textarea>
        <div class="hint">Puedes usar {{first_name}}, {{name}} o cualquier campo, ej. {{email}}.</div></div>
      <div class="field hidden" id="flowF"><select class="input" name="flowId">${flows.map((f) => `<option value="${f.id}" ${f.id === b.flowId ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select></div>
      <h3 style="margin:18px 0 10px">Para quién</h3>
      <div class="field"><label>Canales</label><div class="row wrap">${channels.map((c) => `<label class="row" style="gap:6px"><input type="checkbox" name="ch" value="${c.id}" ${!b.filter?.channelIds?.length || b.filter.channelIds.includes(c.id) ? 'checked' : ''}> ${chIco(c.type)} ${esc(c.name)}</label>`).join('')}</div></div>
      <div class="grid2"><div class="field"><label>Con alguna de estas etiquetas</label><div id="tAny"></div><div class="hint">Vacío = todos</div></div>
        <div class="field"><label>Sin ninguna de estas</label><div id="tNone"></div></div></div>
      ${tags.length ? `<div class="small muted" style="margin:-6px 0 12px">Etiquetas existentes: ${tags.map(esc).join(', ')}</div>` : ''}
      <div class="banner ok" id="aud" style="border-radius:10px">Calculando…</div>
      <h3 style="margin:18px 0 10px">Cuándo</h3>
      <div class="row wrap"><label class="row" style="gap:6px"><input type="radio" name="when" value="now" ${b.scheduledAt ? '' : 'checked'}> Ahora</label>
        <label class="row" style="gap:6px"><input type="radio" name="when" value="later" ${b.scheduledAt ? 'checked' : ''}> Programar:</label>
        <input class="input" type="datetime-local" name="at" style="width:auto" value="${local(b.scheduledAt || Date.now() + 3600000)}"></div>
      </fieldset></form>`,
    foot: locked ? '<button class="btn" data-close>Cerrar</button>' : `${b.id ? `<button class="btn danger" id="delB" style="margin-right:auto">${I.trash}</button>` : ''}<button class="btn" id="draftB">Guardar borrador</button><button class="btn primary" id="goB">${I.send} Enviar</button>`,
  });
  const f = $('#bf', m.el);
  const tAny = chipInput($('#tAny', m.el), b.filter?.tagsAny || [], { cls: 'tag', placeholder: 'ej. lead' });
  const tNone = chipInput($('#tNone', m.el), b.filter?.tagsNone || [], { cls: 'tag', placeholder: 'ej. cliente' });
  const read = () => {
    const isFlow = f.mode.value === 'flow', isTpl = f.mode.value === 'template';
    const ids = $$('[name=ch]:checked', f).map((x) => x.value);
    const t = isTpl && templates.find((x) => tplKey(x) === $('[data-tsel]', m.el).value);
    return {
      name: f.name.value.trim(), text: isFlow || isTpl ? '' : f.text.value, flowId: isFlow ? f.flowId.value : null,
      template: t ? { channelId: t.channelId, name: t.name, language: t.language, components: t.components, ...readVarFields($('#tplVars', m.el)) } : isTpl ? false : null,
      filter: { channelIds: ids.length === channels.length ? [] : ids, tagsAny: tAny.get(), tagsNone: tNone.get() },
      scheduledAt: f.when.value === 'later' ? new Date(f.at.value).getTime() : null,
    };
  };
  const sync = async () => {
    $('#textF', m.el).classList.toggle('hidden', f.mode.value !== 'text');
    $('#tplF', m.el).classList.toggle('hidden', f.mode.value !== 'template');
    $('#flowF', m.el).classList.toggle('hidden', f.mode.value !== 'flow');
    $('#goB', m.el) && ($('#goB', m.el).innerHTML = `${I.send} ${f.when.value === 'later' ? 'Programar' : 'Enviar ahora'}`);
    const d = read();
    const a = await api('POST', '/audience', { filter: d.filter, template: d.template || (f.mode.value === 'template' ? {} : null) });
    $('#aud', m.el).textContent = f.mode.value === 'template'
      ? `Llegará a ${a.total} contactos de WhatsApp (y del simulador, si lo dejas marcado).`
      : `Llegará a ${a.reachable} de ${a.total} contactos (los demás llevan más de 24 h sin escribirte).`;
  };
  const drawTpl = () => {
    const t = templates.find((x) => tplKey(x) === $('[data-tsel]', m.el).value);
    const v = t && b.template && tplKey(b.template) === tplKey(t) ? b.template : {};
    $('#tplVars', m.el).innerHTML = t ? tplVarFields(t.components, v) : '';
    $('#tplPrev', m.el).innerHTML = t ? tplPreview(t.components, v) : '';
  };
  drawTpl();
  m.el.addEventListener('change', (e) => { if (e.target.matches('[data-tsel]')) drawTpl(); });
  m.el.addEventListener('input', (e) => {
    if (!e.target.closest('#tplVars')) return;
    const t = templates.find((x) => tplKey(x) === $('[data-tsel]', m.el).value);
    if (t) $('#tplPrev', m.el).innerHTML = tplPreview(t.components, readVarFields($('#tplVars', m.el)));
  });
  f.addEventListener('change', sync);
  f.addEventListener('keyup', (e) => { if (e.target.closest('.chips')) sync(); });
  sync();
  const save = async (send) => {
    const d = read();
    if (!d.name) return toast('Ponle un nombre', true);
    if (d.template === false) return toast('Elige una plantilla aprobada', true);
    if (!d.flowId && !d.template && !d.text.trim()) return toast('Escribe el mensaje', true);
    if (!send) d.scheduledAt = null;
    const row = b.id ? await api('PUT', '/broadcasts/' + b.id, d) : await api('POST', '/broadcasts', d);
    if (send && !d.scheduledAt) await api('POST', `/broadcasts/${row.id}/send`);
    m.close(); toast(send ? (d.scheduledAt ? 'Programada' : 'Enviando…') : 'Guardada'); route();
  };
  $('#draftB', m.el)?.addEventListener('click', tryOr(() => save(false)));
  $('#goB', m.el)?.addEventListener('click', tryOr(async () => {
    if (f.when.value === 'now' && !(await confirmBox('¿Enviar ahora a todos los contactos seleccionados?', 'Enviar'))) return;
    await save(true);
  }));
  $('#delB', m.el)?.addEventListener('click', tryOr(async () => { await api('DELETE', '/broadcasts/' + b.id); m.close(); route(); }));
}

// ---------- Canales y ajustes ----------
function planBanner() {
  if (!isFree()) return '';
  const max = plan.limits.contacts, used = plan.usage.contacts || 0;
  if (used < max * 0.8) return '';
  return `<div class="banner ${used >= max ? 'warn' : 'ok'}" style="border-radius:10px;margin-bottom:14px">${used >= max
    ? `Has llegado a ${max} contactos del plan Gratis: el bot ya no responde a los nuevos.`
    : `Llevas ${used} de ${max} contactos del plan Gratis.`} <a href="#/canales">Ver Premium</a></div>`;
}

async function drawPlanCard(el) {
  await loadPlan();
  const p = plan, free = isFree();
  const bar = (used, max, label) => `<div style="margin-bottom:10px"><div class="row small"><span class="grow">${label}</span><b>${used}${max ? ' / ' + max : ''}</b></div>
    ${max ? `<div class="meter"><i style="width:${Math.min(100, (used / max) * 100)}%;background:${used > max ? 'var(--bad)' : used >= max * 0.8 ? 'var(--warn)' : 'var(--ok)'}"></i></div>` : ''}</div>`;
  const feat = (ok, label) => `<li>${ok ? '✅' : '🔒'} ${label}</li>`;
  el.innerHTML = `<div class="card pad" style="margin-bottom:16px"><div class="row" style="margin-bottom:12px"><h2 class="grow">Plan</h2><span class="plan-badge ${free ? 'free' : 'pro'}">${free ? 'Gratis' : 'Premium'}</span></div>
    <div class="grid2"><div>
      ${bar(p.usage.contacts, p.limits.contacts, 'Contactos (sin contar el simulador)')}
      ${bar(p.usage.triggers, p.limits.triggers, 'Automatizaciones activas')}
      ${p.source === 'code' ? `<p class="small muted">Código de <b>${esc(p.name)}</b>${p.expiresAt ? ` · caduca el ${new Date(p.expiresAt).toLocaleDateString()}` : ' · sin caducidad'}</p>` : ''}
      ${p.source === 'server' ? '<p class="small muted">Premium en todo este servidor (variable RESPONDO_PLAN).</p>' : ''}
      ${p.expired ? `<p class="small" style="color:var(--bad)">Tu código ya no vale: ${esc(p.expired)}. Has vuelto al plan Gratis.</p>` : ''}
    </div><ul style="list-style:none;margin:0;padding:0;line-height:1.9">
      ${feat(!free, 'Respuestas con IA')}${feat(!free, 'Plantillas de WhatsApp')}${feat(!free, 'Difusiones')}${feat(!free, 'Contactos y automatizaciones sin límite')}
      ${feat(true, 'Constructor de flujos, bandeja, comentarios, historias y simulador')}</ul></div>
    ${p.source === 'server' ? '' : p.source === 'code'
      ? '<button class="btn sm" id="planRemove">Quitar código</button>'
      : `<div class="row wrap" style="margin-top:6px"><input class="input grow" id="planCode" placeholder="Pega aquí tu código Premium (RSP-…)" style="max-width:520px" autocomplete="off"><button class="btn primary" id="planActivate">Activar Premium</button></div>
         <div class="hint small muted" style="margin-top:6px">Durante la beta, los códigos los da quien te invitó.</div>`}</div>`;
  el.querySelector('#planActivate')?.addEventListener('click', tryOr(async () => {
    await api('POST', '/plan/code', { code: el.querySelector('#planCode').value.trim() });
    toast('¡Premium activado!'); drawPlanCard(el);
  }));
  el.querySelector('#planRemove')?.addEventListener('click', tryOr(async () => {
    if (!(await confirmBox('¿Quitar el código? Volverás al plan Gratis.', 'Quitar'))) return;
    await api('DELETE', '/plan/code'); drawPlanCard(el);
  }));
}

async function pageChannels(view) {
  const [channels, s] = await Promise.all([api('GET', '/channels'), api('GET', '/settings')]);
  view.innerHTML = `<div class="page">
    <div class="page-head"><div class="grow"><h1>Canales y ajustes</h1><div class="sub">Conecta tus cuentas y configura la app de Meta</div></div>
      <button class="btn" id="manual">${I.plus} Añadir a mano</button><button class="btn primary" id="import">${I.plug} Conectar con Facebook</button></div>
    <div id="planCard"></div>
    <div class="card" style="margin-bottom:16px"><ul class="list">${channels.map((c) => `<li>
      <span class="avatar">${chIco(c.type)}</span>
      <div class="grow"><div class="title">${esc(c.name)}</div><div class="meta">${CH[c.type][1]}${c.type !== 'sim' ? ` · ID ${esc(c.externalId)} · token ${esc(c.accessToken)}${c.api === 'instagram' ? ' · API de Instagram' : ''}` : ' · para probar sin conectar nada'}</div></div>
      ${c.pageId ? `<button class="btn sm" data-sub="${c.id}" title="Vuelve a suscribir la página a los eventos">${I.refresh} Resuscribir</button>` : ''}
      ${c.type !== 'sim' ? `<button class="btn sm" data-edit="${c.id}">${I.edit}</button><button class="btn sm danger" data-del="${c.id}">${I.trash}</button>` : `<button class="btn sm" data-sim>${I.play} Abrir</button>`}
    </li>`).join('')}</ul></div>

    <div class="card pad" style="margin-bottom:16px"><h2 style="margin-bottom:14px">Webhook de Meta</h2>
      <div class="grid2"><div class="field"><label>URL de devolución de llamada</label><div class="row"><input class="input grow" readonly value="${esc(s.webhookUrl)}"><button class="btn icon" data-copy="${esc(s.webhookUrl)}">${I.copy}</button></div>
        <div class="hint">Tiene que ser HTTPS y pública (ver README: despliegue).</div></div>
      <div class="field"><label>Token de verificación</label><div class="row"><input class="input grow" id="vt" value="${esc(s.verifyToken)}"><button class="btn icon" data-copy="${esc(s.verifyToken)}">${I.copy}</button></div></div></div>
      <div class="field"><label>Clave secreta de la app ${s.appSecretSet ? '<span class="badge ok">configurada</span>' : '<span class="badge warn">sin configurar</span>'}</label>
        <input class="input" id="secret" type="password" placeholder="${s.appSecretSet ? '•••••••• (déjalo vacío para no cambiarla)' : 'Meta for Developers → tu app → Configuración → Básica'}">
        <div class="hint">Con ella se comprueba que cada aviso viene de verdad de Meta. Sin ella cualquiera podría simular mensajes.</div></div>
      <button class="btn primary" id="saveS">Guardar</button></div>

    <div class="card pad" style="margin-bottom:16px" id="aiCard"><div class="row" style="margin-bottom:6px"><h2 class="grow">✨ Respuestas con IA</h2>${s.ai.configured ? '<span class="badge ok">activa</span>' : '<span class="badge warn">sin clave</span>'}</div>
      <p class="muted" style="margin:0 0 14px">Usa Claude para contestar con la información de tu negocio. Añade el paso «Respuesta IA» a un flujo, o activa la automatización «Asistente IA». En la bandeja, ✨ te sugiere una respuesta.</p>
      <div class="grid2"><div class="field"><label>Clave de la API de Claude ${s.ai.keyFromEnv ? '<span class="badge">del servidor</span>' : ''}</label>
          <div class="row"><input class="input grow" id="aiKey" type="password" autocomplete="off" placeholder="${s.ai.keyHint ? s.ai.keyHint + ' (vacío = no cambiar)' : 'sk-ant-…'}">${s.ai.keyHint ? '<button class="btn" id="aiClear" title="Quitar la clave">Quitar</button>' : ''}</div>
          <div class="hint">Se crea en <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">console.anthropic.com</a>. Cada respuesta se cobra por uso en tu cuenta de Anthropic.</div></div>
        <div class="field"><label>Modelo</label><select class="input" id="aiModel">${Object.entries(s.ai.models).map(([k, v]) => `<option value="${k}" ${s.ai.model === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>
          <div class="hint">Haiku cuesta unas 40 veces menos que Opus y basta para preguntas frecuentes.</div></div></div>
      <div class="grid2"><div class="field"><label>Nombre del asistente</label><input class="input" id="aiName" value="${esc(s.ai.name)}" placeholder="ej. Lucía, de la tienda"></div>
        <div class="field"><label>Tono</label><input class="input" id="aiTone" value="${esc(s.ai.tone)}" placeholder="ej. cercano, con algún emoji, tuteando"></div></div>
      <div class="field"><label>Información del negocio</label><textarea class="input" id="aiKnowledge" rows="9" placeholder="Qué vendes, precios, horarios, envíos, devoluciones, preguntas frecuentes, enlaces…">${esc(s.ai.knowledge)}</textarea>
        <div class="hint">La IA solo afirma lo que esté aquí; si le preguntan otra cosa, te pasa la conversación.</div></div>
      <div class="field"><label>Cuánto piensa antes de responder</label><select class="input" id="aiEffort" style="max-width:320px">
        ${[['low', 'Poco: rápido y barato (recomendado)'], ['medium', 'Normal'], ['high', 'Mucho: preguntas complicadas']].map(([k, v]) => `<option value="${k}" ${s.ai.effort === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
      <div class="row wrap"><button class="btn primary" id="aiSave">Guardar</button>
        <input class="input grow" id="aiTestQ" placeholder="Pregunta de prueba, ej. ¿hacéis envíos a Canarias?" style="max-width:360px"><button class="btn" id="aiTest">Probar</button></div>
      <div id="aiTestOut" class="hidden" style="margin-top:12px"></div></div>

    <div class="card pad" style="margin-bottom:16px"><h2 style="margin-bottom:14px">Seguridad</h2>
      ${s.passwordFromEnv ? '<p class="muted">La contraseña viene de la variable ADMIN_PASSWORD del servidor.</p>' : `<div class="row wrap"><input class="input" id="pw" type="password" placeholder="Nueva contraseña (8+)" style="max-width:280px" autocomplete="new-password"><button class="btn" id="savePw">Cambiar contraseña</button></div>`}
      <div style="margin-top:14px"><a class="btn" href="/api/export" download="respondo-copia.json">Descargar copia de seguridad</a></div></div>

    <div class="card pad"><h2 style="margin-bottom:10px">Cómo conectar tus redes (resumen)</h2>
      <ol style="margin:0;padding-left:20px;line-height:1.8">
        <li>Crea una app de tipo <b>Empresa</b> en <a href="https://developers.facebook.com/apps" target="_blank" rel="noopener">developers.facebook.com</a> y añade los productos <b>Messenger</b>, <b>Instagram</b> y/o <b>WhatsApp</b>.</li>
        <li>En cada producto, configura el <b>webhook</b> con la URL y el token de arriba y suscríbete a <code>messages</code>, <code>messaging_postbacks</code>, <code>messaging_referrals</code>, <code>comments</code> (Instagram) y <code>feed</code> (Facebook).</li>
        <li>Pulsa <b>Conectar con Facebook</b> y pega un token de usuario con permisos <code>pages_show_list</code>, <code>pages_messaging</code>, <code>pages_manage_metadata</code>, <code>pages_read_engagement</code>, <code>instagram_basic</code>, <code>instagram_manage_messages</code> e <code>instagram_manage_comments</code>. Se añadirán tus páginas y sus cuentas de Instagram.</li>
        <li>WhatsApp: añádelo a mano con el <b>ID del número de teléfono</b> y un token permanente de usuario del sistema.</li>
        <li>Mientras la app esté en modo desarrollo solo funciona con las cuentas con rol en la app. Para el público, pide la revisión de Meta de esos permisos.</li>
      </ol><p class="small muted">Guía completa en <code>respondo/README.md</code>.</p></div></div>`;
  view.addEventListener('click', tryOr(async (e) => {
    const t = e.target.closest('button, a');
    if (!t) return;
    if (t.dataset.copy) { await navigator.clipboard.writeText(t.dataset.copy); toast('Copiado'); }
    if (t.dataset.sim !== undefined) openSimulator();
    if (t.dataset.del && (await confirmBox('¿Desconectar este canal? Sus contactos se conservan.'))) { await api('DELETE', '/channels/' + t.dataset.del); route(); }
    if (t.dataset.sub) { await api('POST', `/channels/${t.dataset.sub}/subscribe`); toast('Página suscrita'); }
    if (t.dataset.edit) channelForm(channels.find((c) => c.id === t.dataset.edit));
  }));
  drawPlanCard($('#planCard', view));
  $('#manual', view).onclick = () => channelForm({ type: 'instagram', api: 'facebook' });
  $('#import', view).onclick = () => {
    const m = modal({
      title: 'Conectar páginas de Facebook e Instagram',
      body: `<p style="margin-top:0">Pega un <b>token de acceso de usuario</b> de tu app de Meta. Lo más fácil: <a href="https://developers.facebook.com/tools/explorer/" target="_blank" rel="noopener">Explorador de la API Graph</a> → elige tu app → «Obtener token de acceso de usuario» con los permisos de la guía → Generar.</p>
        <div class="field"><textarea class="input" id="ut" placeholder="EAAG…"></textarea></div>
        <p class="small muted">Se guardan los tokens de página (no caducan si el token de usuario es de larga duración) y se suscriben tus páginas a los eventos.</p>`,
      foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="go">Conectar</button>',
    });
    $('#go', m.el).onclick = tryOr(async () => {
      $('#go', m.el).disabled = true;
      try {
        const added = await api('POST', '/channels/import', { userToken: $('#ut', m.el).value.trim() });
        m.close(); toast(`${added.length} canales conectados`); route();
      } finally { $('#go', m.el) && ($('#go', m.el).disabled = false); }
    });
  };
  $('#saveS', view).onclick = tryOr(async () => {
    const body = { verifyToken: $('#vt', view).value.trim() };
    if ($('#secret', view).value) body.appSecret = $('#secret', view).value.trim();
    await api('PUT', '/settings', body); toast('Guardado'); route();
  });
  const aiBody = () => ({ ai: {
    apiKey: $('#aiKey', view).value.trim() || undefined, model: $('#aiModel', view).value, effort: $('#aiEffort', view).value,
    name: $('#aiName', view).value, tone: $('#aiTone', view).value, knowledge: $('#aiKnowledge', view).value,
  } });
  $('#aiSave', view).onclick = tryOr(async () => { await api('PUT', '/settings', aiBody()); toast('Guardado'); route(); });
  $('#aiClear', view)?.addEventListener('click', tryOr(async () => { await api('PUT', '/settings', { ai: { clearKey: true } }); toast('Clave quitada'); route(); }));
  $('#aiTest', view).onclick = tryOr(async (e) => {
    const b = e.currentTarget, out = $('#aiTestOut', view);
    b.disabled = true; b.textContent = 'Pensando…';
    try {
      await api('PUT', '/settings', aiBody());
      const r = await api('POST', '/ai/test', { text: $('#aiTestQ', view).value });
      out.classList.remove('hidden');
      out.innerHTML = `<div class="bubble out" style="max-width:100%">${esc(r.reply || '(sin respuesta)')}</div>${r.handoff ? '<div class="small muted" style="margin-top:6px">→ Aquí pasaría la conversación a una persona.</div>' : ''}`;
    } finally { b.disabled = false; b.textContent = 'Probar'; }
  });
  $('#savePw', view)?.addEventListener('click', tryOr(async () => { await api('PUT', '/settings', { newPassword: $('#pw', view).value }); $('#pw', view).value = ''; toast('Contraseña cambiada'); }));
}

function channelForm(c) {
  const m = modal({
    title: c.id ? 'Editar canal' : 'Añadir canal a mano',
    body: `<form id="cf">
      ${c.id ? '' : `<div class="field"><label>Tipo</label><select class="input" name="type">${['instagram', 'messenger', 'whatsapp'].map((t) => `<option value="${t}" ${c.type === t ? 'selected' : ''}>${CH[t][1]}</option>`).join('')}</select></div>`}
      <div class="field"><label>Nombre</label><input class="input" name="name" value="${esc(c.name || '')}" required></div>
      ${c.id ? '' : `<div class="field"><label id="idl">ID</label><input class="input" name="externalId" required><div class="hint" id="idh"></div></div>`}
      <div class="field"><label>Token de acceso</label><textarea class="input" name="accessToken" placeholder="${c.id ? 'Déjalo vacío para no cambiarlo' : ''}" ${c.id ? '' : 'required'}></textarea></div>
      <div class="field" id="wabaF"><label>ID de la cuenta de WhatsApp Business</label><input class="input" name="wabaId" value="${esc(c.wabaId || '')}">
        <div class="hint">Para las plantillas. WhatsApp → Configuración de la API → «Identificador de la cuenta de WhatsApp Business».</div></div>
      <div class="field" id="apiF"><label>API de Instagram</label><select class="input" name="api">
        <option value="facebook" ${c.api !== 'instagram' ? 'selected' : ''}>Con página de Facebook (token de página)</option>
        <option value="instagram" ${c.api === 'instagram' ? 'selected' : ''}>Inicio de sesión de Instagram (token de Instagram)</option></select></div>
      <div class="field" id="userF"><label>Usuario de Instagram (sin @)</label><input class="input" name="username" value="${esc(c.username || '')}"></div>
    </form>`,
    foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="saveC">Guardar</button>',
  });
  const f = $('#cf', m.el);
  const sync = () => {
    const type = f.type?.value || c.type;
    $('#apiF', m.el).classList.toggle('hidden', type !== 'instagram');
    $('#wabaF', m.el).classList.toggle('hidden', type !== 'whatsapp');
    $('#userF', m.el).classList.toggle('hidden', type !== 'instagram');
    if ($('#idl', m.el)) {
      $('#idl', m.el).textContent = { instagram: 'ID de la cuenta de Instagram', messenger: 'ID de la página de Facebook', whatsapp: 'ID del número de teléfono' }[type];
      $('#idh', m.el).textContent = { instagram: 'El ID numérico de la cuenta profesional (no el @usuario).', messenger: 'Página → Información → ID de la página.', whatsapp: 'WhatsApp → Configuración de la API → Identificador del número de teléfono.' }[type];
    }
  };
  f.addEventListener('change', sync); sync();
  $('#saveC', m.el).onclick = tryOr(async () => {
    if (!f.reportValidity()) return;
    const d = Object.fromEntries(new FormData(f));
    if (c.id) await api('PUT', '/channels/' + c.id, d); else await api('POST', '/channels', d);
    m.close(); toast('Guardado'); route();
  });
}

// ---------- Plantillas de WhatsApp ----------
async function pageTemplates(view) {
  const channels = (await api('GET', '/channels')).filter((c) => c.type === 'whatsapp');
  view.innerHTML = `<div class="page">
    <div class="page-head"><div class="grow"><h1>Plantillas de WhatsApp</h1><div class="sub">Mensajes aprobados por Meta: puedes enviarlos cuando quieras, también a quien lleva más de 24 h sin escribirte</div></div></div>
    ${channels.length ? channels.map((c) => `<div class="card" style="margin-bottom:16px" data-ch="${c.id}">
      <div class="card-head">${chIco('whatsapp')}<h2 class="grow">${esc(c.name)}</h2>
        <button class="btn sm" data-refresh="${c.id}">${I.refresh} Actualizar</button><button class="btn sm primary" data-new="${c.id}" ${c.wabaId ? '' : 'disabled'}>${I.plus} Nueva plantilla</button></div>
      <div data-list="${c.id}">${c.wabaId ? '<div class="empty">Cargando…</div>' : '<div class="empty"><h3>Falta un dato</h3>Edita el canal en <a href="#/canales">Canales y ajustes</a> y añade el ID de la cuenta de WhatsApp Business.</div>'}</div></div>`).join('')
      : `<div class="card empty"><h3>No hay ningún WhatsApp conectado</h3>Conéctalo en Canales y ajustes para crear y enviar plantillas.<br><a class="btn primary" href="#/canales">${I.plug} Ir a Canales</a></div>`}
    <div class="card pad"><h2 style="margin-bottom:10px">Cómo funcionan</h2>
      <ul style="margin:0;padding-left:20px;line-height:1.8">
        <li>Cada plantilla la revisa Meta antes de poder usarla (suele tardar de minutos a unas horas).</li>
        <li><b>Utilidad</b>: avisos sobre algo que la persona ya ha pedido (pedido, cita, reserva). <b>Marketing</b>: novedades, ofertas, invitaciones. Meta cobra cada conversación iniciada con plantilla según su categoría y el país.</li>
        <li>Úsalas en la <b>bandeja</b>, en <b>difusiones</b> y como paso <b>Plantilla WhatsApp</b> en los flujos (por ejemplo, después de una espera de 2 días).</li>
        <li>Variables: escribe {{1}}, {{2}}… en el texto; al enviarla las rellenas con texto fijo o con datos del contacto como {{first_name}}.</li>
      </ul></div></div>`;
  const load = async (id, refresh) => {
    const box = $(`[data-list="${id}"]`, view);
    try {
      const list = await api('GET', `/channels/${id}/templates${refresh ? '?refresh=1' : ''}`);
      box.innerHTML = list.length ? `<ul class="list">${list.map((t) => `<li>
        <div class="grow"><div class="row wrap"><b>${esc(t.name)}</b><span class="badge ${STATUS[t.status]?.[1] || ''}">${STATUS[t.status]?.[0] || esc(t.status)}</span>
          <span class="badge">${CATEGORY[t.category] || esc(t.category)}</span><span class="small muted">${esc(LANGS[t.language] || t.language)}</span></div>
          <div class="meta" style="margin-top:4px">${esc((t.components?.find((x) => x.type === 'BODY')?.text || '').slice(0, 160))}</div>
          ${t.rejected_reason && t.rejected_reason !== 'NONE' ? `<div class="small" style="color:var(--bad)">Motivo: ${esc(t.rejected_reason)}</div>` : ''}</div>
        <button class="btn sm ghost icon" data-preview="${esc(t.name)}|${esc(t.language)}" title="Ver">👁</button>
        <button class="btn sm ghost icon danger" data-deltpl="${esc(t.name)}" title="Borrar">${I.trash}</button></li>`).join('')}</ul>`
        : '<div class="empty"><h3>Aún no hay plantillas</h3>Crea la primera para escribir a tus contactos cuando quieras.</div>';
      box._list = list;
    } catch (e) { box.innerHTML = `<div class="empty" style="color:var(--bad)">${esc(e.message)}</div>`; }
  };
  for (const c of channels) if (c.wabaId) load(c.id);
  view.addEventListener('click', tryOr(async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    const card = t.closest('[data-ch]');
    if (t.dataset.refresh) { await load(t.dataset.refresh, true); toast('Actualizado'); }
    if (t.dataset.new) newTemplateModal(t.dataset.new, () => load(t.dataset.new));
    if (t.dataset.deltpl && (await confirmBox(`¿Borrar la plantilla «${t.dataset.deltpl}» en todos sus idiomas? Meta no deja reutilizar el nombre durante 30 días.`))) {
      await api('DELETE', `/channels/${card.dataset.ch}/templates/${encodeURIComponent(t.dataset.deltpl)}`); toast('Borrada'); load(card.dataset.ch);
    }
    if (t.dataset.preview) {
      const [name, lang] = t.dataset.preview.split('|');
      const tpl = $(`[data-list="${card.dataset.ch}"]`, view)._list.find((x) => x.name === name && x.language === lang);
      modal({ title: name, body: tplPreview(tpl.components) });
    }
  }));
}

function newTemplateModal(channelId, done) {
  const m = modal({
    title: 'Nueva plantilla de WhatsApp', wide: true,
    body: `<div class="tpl-editor"><form id="nt">
      <div class="grid2"><div class="field"><label>Nombre</label><input class="input" name="name" required placeholder="ej. aviso_directo" pattern="[a-z0-9_]+">
          <div class="hint">Minúsculas, números y _ . No lo ve el cliente.</div></div>
        <div class="field"><label>Idioma</label><select class="input" name="language">${Object.entries(LANGS).map(([k, v]) => `<option value="${k}" ${k === 'es' ? 'selected' : ''}>${v}</option>`).join('')}</select></div></div>
      <div class="field"><label>Categoría</label><select class="input" name="category">
        <option value="MARKETING">Marketing: novedades, ofertas, invitaciones</option><option value="UTILITY">Utilidad: avisos de un pedido, cita o reserva</option></select></div>
      <div class="field"><label>Encabezado (opcional)</label><input class="input" name="headerText" maxlength="60" placeholder="ej. ¡Directo mañana!"></div>
      <div class="field hidden" id="hexF"><label>Ejemplo para {{1}} del encabezado</label><input class="input" name="headerExample"></div>
      <div class="field"><label>Mensaje</label><textarea class="input" name="body" rows="5" maxlength="1024" required placeholder="Hola {{1}}, mañana a las 19 h hago un directo sobre…"></textarea>
        <div class="row" style="margin-top:6px"><button type="button" class="btn sm" id="addVar">＋ Variable</button><span class="small muted">Añade {{1}}, {{2}}… donde irá el nombre u otro dato.</span></div></div>
      <div id="examples"></div>
      <div class="field"><label>Pie (opcional)</label><input class="input" name="footer" maxlength="60" placeholder="ej. Responde BAJA si no quieres más avisos"></div>
      <div class="label" style="margin-bottom:8px">Botones (opcional, máx. 3)</div><div id="tbtns"></div>
      <button type="button" class="btn sm" id="addTb">＋ Botón</button>
    </form><div><div class="label" style="margin-bottom:8px">Vista previa</div><div id="ntPrev" class="wa-chat"></div></div></div>`,
    foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="ntSave">Enviar a revisión</button>',
  });
  const f = $('#nt', m.el);
  let buttons = [];
  const examples = [];
  const count = (t) => { const n = [...t.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((x) => Number(x[1])); return n.length ? Math.max(...n) : 0; };
  const draw = () => {
    const n = count(f.body.value);
    $$('#examples [data-ex]', m.el).forEach((i) => { examples[Number(i.dataset.ex)] = i.value; });
    $('#examples', m.el).innerHTML = n ? `<div class="grid2">${Array.from({ length: n }, (_, i) => `<div class="field"><label>Ejemplo para {{${i + 1}}}</label><input class="input" data-ex="${i}" value="${esc(examples[i] || '')}" placeholder="${i === 0 ? 'ej. Ana' : ''}"></div>`).join('')}</div>` : '';
    $('#hexF', m.el).classList.toggle('hidden', !count(f.headerText.value));
    $('#tbtns', m.el).innerHTML = buttons.map((b, i) => `<div class="btn-edit"><div class="row"><select class="input" data-bt="${i}" style="width:auto"><option value="QUICK_REPLY" ${b.type !== 'URL' ? 'selected' : ''}>Respuesta rápida</option><option value="URL" ${b.type === 'URL' ? 'selected' : ''}>Enlace</option></select>
      <input class="input grow" data-btx="${i}" value="${esc(b.text)}" maxlength="25" placeholder="Texto"><button type="button" class="btn sm ghost icon danger" data-btdel="${i}">✕</button></div>
      ${b.type === 'URL' ? `<input class="input" style="margin-top:6px" data-bu="${i}" value="${esc(b.url || '')}" placeholder="https://…">` : ''}</div>`).join('');
    $('#addTb', m.el).classList.toggle('hidden', buttons.length >= 3);
    preview();
  };
  const preview = () => {
    $$('#examples [data-ex]', m.el).forEach((i) => { examples[Number(i.dataset.ex)] = i.value; });
    const components = [];
    if (f.headerText.value.trim()) components.push({ type: 'HEADER', format: 'TEXT', text: f.headerText.value });
    components.push({ type: 'BODY', text: f.body.value || 'Tu mensaje…' });
    if (f.footer.value.trim()) components.push({ type: 'FOOTER', text: f.footer.value });
    if (buttons.some((b) => b.text)) components.push({ type: 'BUTTONS', buttons: buttons.filter((b) => b.text) });
    $('#ntPrev', m.el).innerHTML = tplPreview(components, { vars: examples, headerVar: f.headerExample.value });
  };
  $('#addVar', m.el).onclick = () => {
    const ta = f.body, n = count(ta.value) + 1, at = ta.selectionStart ?? ta.value.length;
    ta.value = ta.value.slice(0, at) + `{{${n}}}` + ta.value.slice(ta.selectionEnd ?? at);
    ta.focus(); draw();
  };
  $('#addTb', m.el).onclick = () => { buttons.push({ type: 'QUICK_REPLY', text: '' }); draw(); };
  m.el.addEventListener('input', (e) => {
    const el = e.target;
    if (el.dataset.btx) buttons[Number(el.dataset.btx)].text = el.value;
    else if (el.dataset.bu) buttons[Number(el.dataset.bu)].url = el.value;
    else if (el.dataset.bt) { buttons[Number(el.dataset.bt)].type = el.value; draw(); return; }
    if (el.name === 'body' || el.name === 'headerText') { if (count(el.value) !== (el._n ?? -1)) { el._n = count(el.value); draw(); el.focus(); return; } }
    preview();
  });
  m.el.addEventListener('click', (e) => { const d = e.target.closest('[data-btdel]'); if (d) { buttons.splice(Number(d.dataset.btdel), 1); draw(); } });
  draw();
  $('#ntSave', m.el).onclick = tryOr(async () => {
    if (!f.reportValidity()) return;
    preview();
    const d = Object.fromEntries(new FormData(f));
    const r = await api('POST', `/channels/${channelId}/templates`, { ...d, bodyExamples: examples.slice(0, count(d.body)), buttons });
    m.close();
    toast(r.status === 'APPROVED' ? 'Plantilla aprobada' : 'Enviada a revisión de Meta');
    done();
  });
}

async function sendTemplateModal(contactId) {
  const c = await api('GET', '/contacts/' + contactId);
  let templates = await api('GET', '/templates');
  if (c.channelType === 'whatsapp') templates = templates.filter((t) => t.channelId === c.channelId) .concat(templates.filter((t) => t.channelId !== c.channelId));
  const m = modal({
    title: 'Enviar plantilla', wide: true,
    body: `<div class="field">${tplSelect(templates)}</div><div class="grid2"><div id="sv"></div><div id="sp" class="wa-chat"></div></div>
      ${c.channelType === 'sim' ? '<p class="small muted">Simulador: la plantilla se muestra en el chat sin enviarse a WhatsApp.</p>' : ''}`,
    foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="stGo">Enviar</button>',
  });
  const cur = () => templates.find((t) => tplKey(t) === $('[data-tsel]', m.el).value);
  m.el.addEventListener('change', (e) => {
    if (!e.target.matches('[data-tsel]')) return;
    const t = cur();
    const v = { vars: Array.from({ length: 10 }, (_, i) => (i === 0 ? '{{first_name}}' : '')) };
    $('#sv', m.el).innerHTML = t ? tplVarFields(t.components, v) : '';
    $('#sp', m.el).innerHTML = t ? tplPreview(t.components, { ...v, vars: v.vars.map((x) => x.replace('{{first_name}}', (c.name || '').split(' ')[0])) }) : '';
  });
  m.el.addEventListener('input', (e) => {
    const t = cur();
    if (!t || !e.target.closest('#sv')) return;
    const v = readVarFields($('#sv', m.el));
    const first = (c.name || '').split(' ')[0];
    $('#sp', m.el).innerHTML = tplPreview(t.components, { ...v, vars: v.vars.map((x) => (x || '').replace(/\{\{\s*first_name[^}]*\}\}/g, first).replace(/\{\{\s*name\s*\}\}/g, c.name || '')) });
  });
  $('#stGo', m.el).onclick = tryOr(async () => {
    const t = cur();
    if (!t) return toast('Elige una plantilla', true);
    await api('POST', `/contacts/${contactId}/template`, { template: { channelId: t.channelId, name: t.name, language: t.language, components: t.components, ...readVarFields($('#sv', m.el)) } });
    m.close(); toast('Plantilla enviada');
  });
}

// ---------- Simulador ----------
let simEl = null;
export function openSimulator() {
  if (simEl) return;
  let fromId = localStorage.getItem('sim.from') || '';
  let contactId = localStorage.getItem('sim.contact') || '';
  let kind = 'message';
  const KINDS = [['message', 'Mensaje'], ['comment', 'Comentario en post'], ['story_reply', 'Resp. a historia'], ['story_mention', 'Mención en historia'], ['referral', 'Enlace ref']];
  simEl = document.createElement('div');
  simEl.className = 'drawer';
  simEl.innerHTML = `<div class="chat-head"><span class="ch-ico sim" style="width:34px;height:34px;border-radius:10px;font-size:11px">SIM</span><div class="grow"><b>Simulador</b><div class="small muted">Escribe como si fueras un seguidor</div></div>
      <button class="btn sm" id="simReset" title="Empezar como una persona nueva (salta la bienvenida)">${I.refresh} Nuevo</button><button class="btn ghost icon" id="simClose">${I.x}</button></div>
    <div class="phone"><div class="msgs" id="simMsgs"><div class="empty">Escribe algo, por ejemplo <b>hola</b> o <b>guía</b>.<br>También puedes simular un comentario en un post.</div></div>
      <div class="sim-actions">${KINDS.map(([k, l]) => `<button class="tabbtn ${k === kind ? 'on' : ''}" data-k="${k}">${l}</button>`).join('')}</div>
      <form class="composer" id="simForm"><input class="input" id="simText" placeholder="Mensaje…" autocomplete="off"><button class="btn primary icon" aria-label="Enviar">${I.send}</button></form></div>`;
  document.body.append(simEl);
  const input = $('#simText', simEl);
  const load = async () => {
    if (!contactId) return;
    const msgs = await api('GET', `/contacts/${contactId}/messages`).catch(() => null);
    if (!msgs) { contactId = ''; return; }
    const box = $('#simMsgs', simEl);
    box.innerHTML = msgs.map((m) => bubble(m, { clickable: true })).join('') || '<div class="empty">Sin mensajes</div>';
    box.scrollTop = box.scrollHeight;
  };
  const send = async (body) => {
    const r = await api('POST', '/sim/message', { fromId: fromId || undefined, ...body });
    fromId = r.fromId; contactId = r.contactId;
    localStorage.setItem('sim.from', fromId); localStorage.setItem('sim.contact', contactId);
    load();
  };
  const off = onLive((type, d) => { if (d.contactId === contactId) load(); });
  $('#simClose', simEl).onclick = () => { off(); simEl.remove(); simEl = null; };
  $('#simReset', simEl).onclick = () => {
    fromId = ''; contactId = '';
    localStorage.removeItem('sim.from'); localStorage.removeItem('sim.contact');
    $('#simMsgs', simEl).innerHTML = '<div class="empty">Ahora eres una persona nueva.</div>';
  };
  const placeholders = { message: 'Mensaje…', comment: 'Texto del comentario…', story_reply: 'Respuesta a tu historia…', story_mention: '(no necesita texto)', referral: 'Código ref del enlace…' };
  simEl.addEventListener('click', tryOr(async (e) => {
    const k = e.target.closest('[data-k]');
    if (k) { kind = k.dataset.k; $$('[data-k]', simEl).forEach((b) => b.classList.toggle('on', b === k)); input.placeholder = placeholders[kind]; input.focus(); }
    const p = e.target.closest('[data-payload]');
    if (p) await send({ kind: 'postback', payload: p.dataset.payload, text: p.dataset.title });
  }));
  $('#simForm', simEl).onsubmit = tryOr(async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text && kind !== 'story_mention') return;
    input.value = '';
    await send(kind === 'referral' ? { kind, ref: text } : { kind, text });
  });
  load();
  input.focus();
}

boot();
