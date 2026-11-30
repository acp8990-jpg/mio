// Servidor de Respondo: API del panel, webhooks de Meta, eventos en tiempo real y archivos estáticos.
// Sin dependencias: solo Node 20+.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Store, uid } from './store.js';
import { Engine } from './engine.js';
import { seed, seedAi } from './seed.js';
import { seedDemo } from './demo.js';
import { AI, MODELS, DEFAULT_MODEL } from './ai.js';
import { Plan, verifyCode } from './plan.js';
import * as meta from './meta.js';
import { buildTemplate } from './templates.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 3000;
const store = new Store(path.join(process.env.DATA_DIR || path.join(ROOT, 'data'), 'db.json'));
const ai = new AI(store);
const plan = new Plan(store);
const engine = new Engine(store, { ai, plan });

const S = store.settings;
S.secret ||= crypto.randomBytes(32).toString('hex');
S.verifyToken ||= 'respondo-' + crypto.randomBytes(6).toString('hex');
if (process.env.META_APP_SECRET) S.appSecret = process.env.META_APP_SECRET;
if (process.env.META_VERIFY_TOKEN) S.verifyToken = process.env.META_VERIFY_TOKEN;
seed(store);
seedAi(store);
const DEMO = process.env.RESPONDO_DEMO === '1';
if (DEMO) seedDemo(store);
store.flush();
engine.startScheduler();

// ---------- Utilidades HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' };

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}
const fail = (res, status, error) => json(res, status, { error });

function readBody(req, limit = 2_000_000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('Cuerpo demasiado grande')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function bodyJson(req) {
  const raw = await readBody(req);
  if (!raw.length) return {};
  return JSON.parse(raw.toString('utf8'));
}

// ---------- Sesión ----------
const hashPw = (pw, salt = crypto.randomBytes(16).toString('hex')) =>
  salt + ':' + crypto.scryptSync(pw, salt, 32).toString('hex');
function checkPw(pw, stored) {
  if (!stored) return false;
  const [salt, hash] = stored.split(':');
  const got = crypto.scryptSync(pw, salt, 32);
  return crypto.timingSafeEqual(got, Buffer.from(hash, 'hex'));
}
const sign = (v) => crypto.createHmac('sha256', S.secret).update(v).digest('hex');
function makeSession() {
  const exp = String(Date.now() + 30 * 86_400_000);
  return exp + '.' + sign(exp);
}
function authed(req) {
  const m = /(?:^|;\s*)rs=([^;]+)/.exec(req.headers.cookie || '');
  if (!m) return false;
  const [exp, sig] = m[1].split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const good = sign(exp);
  return sig.length === good.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good));
}
function setCookie(req, res, value, maxAge) {
  const secure = req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted ? '; Secure' : '';
  res.setHeader('Set-Cookie', `rs=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure}`);
}
const needsSetup = () => !process.env.ADMIN_PASSWORD && !S.passwordHash;

// Intentos de inicio de sesión: máx. 10 por IP cada 15 min
const attempts = new Map();
function tooMany(ip) {
  const now = Date.now();
  const a = (attempts.get(ip) || []).filter((t) => now - t < 15 * 60_000);
  attempts.set(ip, a);
  return a.length >= 10;
}

// ---------- Tiempo real (SSE) ----------
const clients = new Set();
function broadcastSse(type, data) {
  const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(msg);
}
engine.on('message', (c) => broadcastSse('message', { contactId: c.id }));
engine.on('contact', (c) => broadcastSse('contact', { contactId: c.id }));
engine.on('broadcast', (b) => broadcastSse('broadcast', { id: b.id }));
setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 25000);

// ---------- Vistas de datos ----------
const publicChannel = ({ templates, ...c }) => ({ ...c, templateCount: templates?.length, accessToken: c.accessToken ? '••••' + c.accessToken.slice(-4) : '' });

function lastMessage(contactId) {
  const m = store.all('messages');
  for (let i = m.length - 1; i >= 0; i--) if (m[i].contactId === contactId) return m[i];
  return null;
}

function flowStats(flow) {
  const nodes = {};
  for (const e of store.all('events')) {
    if (e.flowId !== flow.id || !e.nodeId) continue;
    const n = (nodes[e.nodeId] ||= { sent: 0, clicks: {}, passed: 0 });
    if (e.type === 'sent') n.sent++;
    else if (e.type === 'click') n.clicks[e.port] = (n.clicks[e.port] || 0) + 1;
    else if (e.type === 'node') n.passed++;
  }
  return nodes;
}

function stats() {
  const day = Date.now() - 86_400_000;
  const week = Date.now() - 7 * 86_400_000;
  const msgs = store.all('messages');
  const contacts = store.all('contacts');
  const daily = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - i);
    daily.push({ day: d.toISOString().slice(0, 10), in: 0, out: 0, contacts: 0 });
  }
  const idx = Object.fromEntries(daily.map((d, i) => [d.day, i]));
  for (const m of msgs) {
    const k = new Date(m.at).toISOString().slice(0, 10);
    if (k in idx) daily[idx[k]][m.dir === 'in' ? 'in' : 'out']++;
  }
  for (const c of contacts) {
    const k = new Date(c.createdAt).toISOString().slice(0, 10);
    if (k in idx) daily[idx[k]].contacts++;
  }
  return {
    contacts: contacts.length,
    newContacts7d: contacts.filter((c) => c.createdAt > week).length,
    inWindow: contacts.filter((c) => engine.inWindow(c)).length,
    messagesIn24h: msgs.filter((m) => m.dir === 'in' && m.at > day).length,
    messagesOut24h: msgs.filter((m) => m.dir === 'out' && m.at > day && !m.error).length,
    errors24h: msgs.filter((m) => m.error && m.at > day).length,
    needsHuman: contacts.filter((c) => c.needsHuman).length,
    activeTriggers: store.filter('triggers', (t) => t.active).length,
    topTriggers: [...store.all('triggers')].sort((a, b) => (b.runs || 0) - (a.runs || 0)).slice(0, 5).map((t) => ({ id: t.id, name: t.name, runs: t.runs || 0, type: t.type })),
    daily,
  };
}

// ---------- Rutas de la API ----------
const routes = [];
const route = (method, pattern, handler) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, handler });
};

// Colecciones editables: flujos, disparadores y difusiones
const EDITABLE = {
  flows: ['name', 'nodes', 'edges', 'folder'],
  triggers: ['name', 'type', 'active', 'keywords', 'match', 'postIds', 'publicReplies', 'flowId', 'channels', 'ref', 'addTags', 'cooldownHours'],
  broadcasts: ['name', 'text', 'flowId', 'template', 'filter', 'scheduledAt', 'status'],
};
const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => k in obj).map((k) => [k, obj[k]]));

for (const col of Object.keys(EDITABLE)) {
  route('GET', `/api/${col}`, () => store.all(col));
  route('GET', `/api/${col}/:id`, ({ id }) => {
    const row = store.get(col, id);
    if (!row) throw Object.assign(new Error('No existe'), { status: 404 });
    return col === 'flows' ? { ...row, stats: flowStats(row) } : row;
  });
  route('POST', `/api/${col}`, (_, body) => {
    const row = pick(body, EDITABLE[col]);
    if (col === 'flows') {
      row.nodes ||= [{ id: 'start', type: 'start', x: 60, y: 160, data: {} }];
      row.edges ||= [];
    }
    if (col === 'triggers') { row.runs = 0; if (row.active) checkTriggerLimit(); }
    if (col === 'broadcasts') { plan.require('broadcasts'); row.status = row.scheduledAt ? 'scheduled' : 'draft'; }
    return store.insert(col, { name: 'Sin nombre', ...row });
  });
  route('PUT', `/api/${col}/:id`, ({ id }, body) => {
    const patch = pick(body, EDITABLE[col]);
    if (col === 'triggers' && patch.active && !store.get(col, id)?.active) checkTriggerLimit();
    if (col === 'broadcasts') plan.require('broadcasts');
    if (col === 'broadcasts') {
      const b = store.get(col, id);
      if (b && (b.status === 'sending' || b.status === 'sent')) throw Object.assign(new Error('Esta difusión ya se envió'), { status: 409 });
      patch.status = patch.scheduledAt ? 'scheduled' : 'draft';
    }
    const row = store.update(col, id, patch);
    if (!row) throw Object.assign(new Error('No existe'), { status: 404 });
    return row;
  });
  route('DELETE', `/api/${col}/:id`, ({ id }) => {
    if (col === 'flows') {
      store.removeWhere('jobs', (j) => j.flowId === id);
      store.removeWhere('waits', (w) => w.flowId === id);
      for (const t of store.filter('triggers', (t) => t.flowId === id)) store.update('triggers', t.id, { flowId: null, active: false });
    }
    return { ok: store.remove(col, id) };
  });
}

route('POST', '/api/flows/:id/duplicate', ({ id }) => {
  const f = store.get('flows', id);
  return store.insert('flows', { name: f.name + ' (copia)', nodes: structuredClone(f.nodes), edges: structuredClone(f.edges) });
});

route('GET', '/api/stats', () => stats());

const audienceCount = (b) => {
  const all = engine.audience(b);
  return { total: all.length, reachable: b.template ? all.length : all.filter((c) => engine.inWindow(c)).length };
};
route('GET', '/api/broadcasts/:id/audience', ({ id }) => audienceCount(store.get('broadcasts', id)));
route('POST', '/api/audience', (_, body) => audienceCount({ filter: body.filter || {}, template: body.template || null }));
route('POST', '/api/broadcasts/:id/send', ({ id }) => {
  plan.require('broadcasts');
  engine.sendBroadcast(id).catch((e) => console.error(e));
  return { ok: true };
});

// Contactos y conversaciones
route('GET', '/api/conversations', (_, __, q) => {
  const filter = q.get('filter') || 'all';
  const term = (q.get('q') || '').toLowerCase();
  const channels = Object.fromEntries(store.all('channels').map((c) => [c.id, c]));
  return store.all('contacts')
    .filter((c) => (filter === 'unread' ? c.unread > 0 : filter === 'human' ? c.needsHuman || c.paused : true))
    .filter((c) => !term || `${c.name} ${c.username}`.toLowerCase().includes(term))
    .map((c) => ({ ...c, channelType: channels[c.channelId]?.type, last: lastMessage(c.id) }))
    .sort((a, b) => (b.last?.at || 0) - (a.last?.at || 0))
    .slice(0, 300);
});
route('GET', '/api/contacts', (_, __, q) => {
  const term = (q.get('q') || '').toLowerCase();
  const tag = q.get('tag');
  const channels = Object.fromEntries(store.all('channels').map((c) => [c.id, c]));
  return store.all('contacts')
    .filter((c) => !tag || c.tags.includes(tag))
    .filter((c) => !term || `${c.name} ${c.username} ${JSON.stringify(c.fields)}`.toLowerCase().includes(term))
    .map((c) => ({ ...c, channelType: channels[c.channelId]?.type, channelName: channels[c.channelId]?.name, inWindow: engine.inWindow(c) }))
    .sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0));
});
route('GET', '/api/contacts/:id', ({ id }) => {
  const c = store.get('contacts', id);
  if (!c) throw Object.assign(new Error('No existe'), { status: 404 });
  const ch = store.get('channels', c.channelId);
  return { ...c, channelType: ch?.type, channelName: ch?.name, inWindow: engine.inWindow(c), waiting: !!store.find('waits', (w) => w.contactId === id) };
});
route('PATCH', '/api/contacts/:id', ({ id }, body) => {
  const patch = pick(body, ['name', 'tags', 'fields', 'paused', 'subscribed', 'notes', 'needsHuman']);
  if (patch.paused === false) { patch.needsHuman = false; }
  if (patch.paused === true) store.removeWhere('waits', (w) => w.contactId === id);
  const c = store.update('contacts', id, patch);
  broadcastSse('contact', { contactId: id });
  return c;
});
route('DELETE', '/api/contacts/:id', ({ id }) => {
  store.removeWhere('messages', (m) => m.contactId === id);
  store.removeWhere('jobs', (j) => j.contactId === id);
  store.removeWhere('waits', (w) => w.contactId === id);
  return { ok: store.remove('contacts', id) };
});
route('GET', '/api/contacts/:id/messages', ({ id }) => {
  const c = store.get('contacts', id);
  if (c?.unread) { store.update('contacts', id, { unread: 0 }); }
  return store.filter('messages', (m) => m.contactId === id).slice(-300);
});
route('POST', '/api/contacts/:id/send', async ({ id }, body) => {
  const c = store.get('contacts', id);
  if (!c) throw Object.assign(new Error('No existe'), { status: 404 });
  if (!engine.inWindow(c)) throw Object.assign(new Error('Han pasado más de 24 h desde su último mensaje: Meta no permite escribirle hasta que vuelva a escribirte.'), { status: 409 });
  const ok = await engine.send(c, { text: String(body.text || '').slice(0, 2000), image: body.image || undefined }, {}, 'agent');
  return { ok };
});
route('POST', '/api/contacts/:id/flow', async ({ id }, body) => {
  const c = store.get('contacts', id);
  const f = store.get('flows', body.flowId);
  if (!c || !f) throw Object.assign(new Error('No existe'), { status: 404 });
  const start = f.nodes.find((n) => n.type === 'start');
  const first = f.edges.find((e) => e.from === start?.id)?.to;
  const wasPaused = c.paused;
  if (wasPaused) store.update('contacts', id, { paused: false });
  await engine.run(c, f, first);
  if (wasPaused) store.update('contacts', id, { paused: true });
  return { ok: true };
});
// IA: redactar una respuesta para que la revise una persona, o probar la configuración
route('POST', '/api/contacts/:id/suggest', async ({ id }) => {
  plan.require('ai');
  const c = store.get('contacts', id);
  if (!c) throw Object.assign(new Error('No existe'), { status: 404 });
  const r = await ai.reply({ contact: c, messages: store.filter('messages', (m) => m.contactId === id), mode: 'draft' })
    .catch((e) => { throw Object.assign(e, { status: 502 }); });
  return { text: r.reply, handoff: r.handoff };
});
route('POST', '/api/ai/test', async (_, body) => {
  plan.require('ai');
  const contact = { name: 'Cliente de prueba', fields: {} };
  const r = await ai.reply({ contact, messages: [{ dir: 'in', text: String(body.text || 'Hola, ¿qué ofrecéis?').slice(0, 1000) }] })
    .catch((e) => { throw Object.assign(e, { status: 502 }); });
  return r;
});
// Plan
function checkTriggerLimit() {
  const max = plan.limits.triggers;
  if (plan.usage().triggers >= max) throw Object.assign(new Error(`El plan Gratis permite ${max} automatizaciones activas. Pausa otra o pásate a Premium.`), { status: 402, premium: 'triggers' });
}
const planView = () => {
  const lim = plan.limits;
  return { ...plan.info, limits: { ...lim, contacts: Number.isFinite(lim.contacts) ? lim.contacts : null, triggers: Number.isFinite(lim.triggers) ? lim.triggers : null }, usage: plan.usage() };
};
route('GET', '/api/plan', () => planView());
route('POST', '/api/plan/code', (_, body) => {
  try { verifyCode(body.code); } catch (e) { throw Object.assign(e, { status: 400 }); }
  S.licenseCode = String(body.code).trim();
  store.save();
  return planView();
});
route('DELETE', '/api/plan/code', () => { delete S.licenseCode; store.save(); return planView(); });
route('GET', '/api/tags', () => [...new Set(store.all('contacts').flatMap((c) => c.tags))].sort());
route('GET', '/api/fields', () => {
  const s = new Set(['email', 'phone']);
  for (const c of store.all('contacts')) for (const k of Object.keys(c.fields || {})) s.add(k);
  for (const f of store.all('flows')) for (const n of f.nodes) {
    if (n.data?.field) s.add(n.data.field);
    for (const a of n.data?.actions || []) if (a.field) s.add(a.field);
  }
  return [...s].sort();
});

// Canales
route('GET', '/api/channels', () => store.all('channels').map(publicChannel));
route('POST', '/api/channels', (_, body) => {
  const row = pick(body, ['type', 'name', 'externalId', 'accessToken', 'api', 'pageId', 'username', 'wabaId']);
  if (!['instagram', 'messenger', 'whatsapp'].includes(row.type)) throw Object.assign(new Error('Tipo de canal no válido'), { status: 400 });
  if (!row.externalId || !row.accessToken) throw Object.assign(new Error('Faltan el ID y el token'), { status: 400 });
  const existing = store.find('channels', (c) => c.type === row.type && c.externalId === row.externalId);
  if (existing) return publicChannel(store.update('channels', existing.id, row));
  return publicChannel(store.insert('channels', row));
});
route('PUT', '/api/channels/:id', ({ id }, body) => {
  const patch = pick(body, ['name', 'accessToken', 'api', 'username', 'wabaId']);
  if (!patch.accessToken) delete patch.accessToken;
  return publicChannel(store.update('channels', id, patch));
});
route('DELETE', '/api/channels/:id', ({ id }) => {
  const ch = store.get('channels', id);
  if (ch?.type === 'sim') throw Object.assign(new Error('El simulador no se puede borrar'), { status: 400 });
  return { ok: store.remove('channels', id) };
});
route('POST', '/api/channels/import', async (_, body) => {
  const pages = await meta.listPages(body.userToken);
  const added = [];
  for (const p of pages) {
    const upsert = (type, externalId, extra) => {
      const ex = store.find('channels', (c) => c.type === type && c.externalId === externalId);
      const row = { type, externalId, accessToken: p.access_token, api: 'facebook', pageId: p.id, ...extra };
      added.push(publicChannel(ex ? store.update('channels', ex.id, row) : store.insert('channels', row)));
    };
    upsert('messenger', p.id, { name: p.name });
    if (p.instagram_business_account) {
      upsert('instagram', p.instagram_business_account.id, { name: '@' + p.instagram_business_account.username, username: p.instagram_business_account.username });
    }
    try { await meta.subscribePage(p.id, p.access_token); } catch (e) { console.error('[suscripción]', p.name, e.message); }
  }
  return added;
});
route('POST', '/api/channels/:id/subscribe', async ({ id }) => {
  const ch = store.get('channels', id);
  if (!ch?.pageId) throw Object.assign(new Error('Este canal no tiene página de Facebook asociada'), { status: 400 });
  await meta.subscribePage(ch.pageId, ch.accessToken);
  return { ok: true };
});
// Plantillas de WhatsApp
const waChannel = (id) => {
  const ch = store.get('channels', id);
  if (ch?.type !== 'whatsapp') throw Object.assign(new Error('No es un canal de WhatsApp'), { status: 400 });
  return ch;
};
const graphErr = (e) => Object.assign(e, { status: e.status || 502 });
async function refreshTemplates(ch) {
  if (ch.demo) return ch.templates || [];
  const templates = await meta.listTemplates(ch).catch((e) => { throw graphErr(e); });
  store.update('channels', ch.id, { templates, templatesAt: Date.now() });
  return templates;
}
route('GET', '/api/templates', () => store.filter('channels', (c) => c.type === 'whatsapp').flatMap((c) =>
  (c.templates || []).map((t) => ({ ...t, channelId: c.id, channelName: c.name }))));
route('GET', '/api/channels/:id/templates', async ({ id }, _, q) => {
  const ch = waChannel(id);
  return q.get('refresh') || !ch.templates ? refreshTemplates(ch) : ch.templates;
});
route('POST', '/api/channels/:id/templates', async ({ id }, body) => {
  plan.require('templates');
  const ch = waChannel(id);
  let tpl;
  try { tpl = buildTemplate(body); } catch (e) { throw Object.assign(e, { status: 400 }); }
  if (ch.demo) {
    store.update('channels', ch.id, { templates: [...(ch.templates || []), { id: uid('t'), ...tpl, status: 'PENDING' }] });
    return { ok: true, status: 'PENDING' };
  }
  const r = await meta.createTemplate(ch, tpl).catch((e) => { throw graphErr(e); });
  await refreshTemplates(ch).catch(() => {});
  return { ok: true, status: r.status, id: r.id };
});
route('DELETE', '/api/channels/:id/templates/:name', async ({ id, name }) => {
  const ch = waChannel(id);
  if (ch.demo) { store.update('channels', ch.id, { templates: (ch.templates || []).filter((t) => t.name !== name) }); return { ok: true }; }
  await meta.deleteTemplate(ch, name).catch((e) => { throw graphErr(e); });
  await refreshTemplates(ch).catch(() => {});
  return { ok: true };
});
route('POST', '/api/contacts/:id/template', async ({ id }, body) => {
  plan.require('templates');
  const c = store.get('contacts', id);
  if (!c) throw Object.assign(new Error('No existe'), { status: 404 });
  const t = body.template || {};
  if (!t.name || !t.language || !Array.isArray(t.components)) throw Object.assign(new Error('Elige una plantilla'), { status: 400 });
  const ok = await engine.sendTemplate(c, t, {}, 'agent').catch((e) => { throw Object.assign(e, { status: 400 }); });
  if (!ok) {
    const last = store.filter('messages', (m) => m.contactId === id).at(-1);
    throw Object.assign(new Error(last?.error || 'No se pudo enviar'), { status: 502 });
  }
  return { ok: true };
});
route('GET', '/api/channels/:id/media', async ({ id }) => {
  const ch = store.get('channels', id);
  return ch?.demo ? ch.media || [] : meta.listMedia(ch);
});

// Ajustes
route('GET', '/api/settings', (_, __, ___, req) => ({
  verifyToken: S.verifyToken,
  appSecretSet: !!S.appSecret,
  webhookUrl: `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers['x-forwarded-host'] || req.headers.host}/webhook`,
  passwordFromEnv: !!process.env.ADMIN_PASSWORD,
  ai: {
    configured: ai.configured,
    keyFromEnv: !S.aiApiKey && !!process.env.ANTHROPIC_API_KEY,
    keyHint: S.aiApiKey ? '••••' + S.aiApiKey.slice(-4) : '',
    model: S.aiModel || DEFAULT_MODEL, models: MODELS, effort: S.aiEffort || 'low',
    name: S.aiName || '', tone: S.aiTone || '', knowledge: S.aiKnowledge || '',
  },
}));
route('PUT', '/api/settings', (_, body) => {
  if (body.verifyToken) S.verifyToken = String(body.verifyToken);
  if (body.appSecret !== undefined) S.appSecret = String(body.appSecret);
  if (body.ai) {
    const a = body.ai;
    if (a.apiKey) S.aiApiKey = String(a.apiKey).trim();
    if (a.clearKey) delete S.aiApiKey;
    if (a.model && MODELS[a.model]) S.aiModel = a.model;
    if (['low', 'medium', 'high'].includes(a.effort)) S.aiEffort = a.effort;
    for (const [k, f, max] of [['name', 'aiName', 100], ['tone', 'aiTone', 300], ['knowledge', 'aiKnowledge', 30000]]) {
      if (typeof a[k] === 'string') S[f] = a[k].slice(0, max);
    }
  }
  if (body.newPassword) {
    if (String(body.newPassword).length < 8) throw Object.assign(new Error('La contraseña necesita 8 caracteres o más'), { status: 400 });
    S.passwordHash = hashPw(String(body.newPassword));
  }
  store.save();
  return { ok: true };
});
route('GET', '/api/export', () => {
  const d = structuredClone(store.data);
  delete d.settings;
  for (const c of d.channels) c.accessToken = '';
  return d;
});

// Simulador: escribir como si fueras un seguidor
route('POST', '/api/sim/message', async (_, body) => {
  const ch = store.find('channels', (c) => c.type === 'sim');
  const fromId = body.fromId || 'sim-' + uid();
  await engine.handleEvent({
    channelId: ch.id, kind: body.kind || 'message', text: body.text, payload: body.payload, ref: body.ref,
    commentId: body.kind === 'comment' ? uid('c') : undefined, mediaId: body.mediaId,
    from: { id: fromId, name: body.name || 'Seguidor de prueba', username: body.username || 'seguidor.prueba' },
  });
  const contact = store.find('contacts', (c) => c.channelId === ch.id && c.externalId === fromId);
  return { contactId: contact?.id, fromId };
});

// ---------- Servidor ----------
async function handleApi(req, res, url) {
  const p = url.pathname;
  if (p === '/api/me' && req.method === 'GET') return json(res, 200, { authed: authed(req), needsSetup: needsSetup(), demo: DEMO });
  if (p === '/api/setup' && req.method === 'POST') {
    if (!needsSetup()) return fail(res, 403, 'Ya hay contraseña');
    const { password } = await bodyJson(req);
    if (!password || password.length < 8) return fail(res, 400, 'La contraseña necesita 8 caracteres o más');
    S.passwordHash = hashPw(password);
    store.save();
    setCookie(req, res, makeSession(), 30 * 86400);
    return json(res, 200, { ok: true });
  }
  if (p === '/api/login' && req.method === 'POST') {
    const ip = req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress;
    if (tooMany(ip)) return fail(res, 429, 'Demasiados intentos. Espera 15 minutos.');
    const { password } = await bodyJson(req);
    const ok = process.env.ADMIN_PASSWORD
      ? typeof password === 'string' && password.length === process.env.ADMIN_PASSWORD.length && crypto.timingSafeEqual(Buffer.from(password), Buffer.from(process.env.ADMIN_PASSWORD))
      : checkPw(String(password || ''), S.passwordHash);
    if (!ok) { attempts.get(ip).push(Date.now()); return fail(res, 401, 'Contraseña incorrecta'); }
    setCookie(req, res, makeSession(), 30 * 86400);
    return json(res, 200, { ok: true });
  }
  if (p === '/api/logout' && req.method === 'POST') { setCookie(req, res, '', 0); return json(res, 200, { ok: true }); }

  if (!authed(req)) return fail(res, 401, 'Inicia sesión');
  // Protección CSRF básica: las escrituras deben venir del propio panel
  if (req.method !== 'GET' && req.headers['x-respondo'] !== '1') return fail(res, 403, 'Petición no permitida');

  if (p === '/api/stream') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(': ok\n\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }

  for (const r of routes) {
    if (r.method !== req.method) continue;
    const m = r.re.exec(p);
    if (!m) continue;
    const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
    const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await bodyJson(req) : {};
    const out = await r.handler(params, body, url.searchParams, req);
    return json(res, 200, out);
  }
  return fail(res, 404, 'Ruta no encontrada');
}

async function handleWebhook(req, res, url) {
  if (req.method === 'GET') {
    const q = url.searchParams;
    if (q.get('hub.mode') === 'subscribe' && q.get('hub.verify_token') === S.verifyToken) {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end(q.get('hub.challenge'));
    }
    return fail(res, 403, 'Token de verificación incorrecto');
  }
  if (req.method !== 'POST') return fail(res, 405, 'Método no permitido');
  const raw = await readBody(req, 5_000_000);
  if (!meta.verifySignature(raw, req.headers['x-hub-signature-256'], S.appSecret)) return fail(res, 401, 'Firma no válida');
  res.writeHead(200).end('EVENT_RECEIVED'); // Meta exige respuesta rápida
  let body;
  try { body = JSON.parse(raw.toString('utf8')); } catch { return; }
  for (const ev of meta.parseWebhook(body)) {
    engine.handleEvent(ev).catch((e) => console.error('[webhook]', e));
  }
}

function serveStatic(req, res, url) {
  let file = path.normalize(path.join(PUBLIC, decodeURIComponent(url.pathname)));
  if (!file.startsWith(PUBLIC)) return fail(res, 403, 'No');
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(PUBLIC, 'index.html');
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
    'Cache-Control': file.endsWith('index.html') ? 'no-cache' : 'public, max-age=300',
    'X-Content-Type-Options': 'nosniff',
  });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/webhook') return await handleWebhook(req, res, url);
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (url.pathname === '/privacidad') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(fs.readFileSync(path.join(PUBLIC, 'privacidad.html'))); }
    return serveStatic(req, res, url);
  } catch (e) {
    if (!res.headersSent) json(res, e.status || (e instanceof SyntaxError ? 400 : 500), { error: e.message, ...(e.premium ? { premium: e.premium } : {}) });
    if (!e.status) console.error(e);
  }
});

server.listen(PORT, () => {
  console.log(`Respondo en http://localhost:${PORT}`);
  if (needsSetup()) console.log('Primer arranque: abre el panel para crear tu contraseña.');
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { store.flush(); process.exit(0); });
