import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from './store.js';
import { Engine, matchKeywords, render } from './engine.js';
import { seed } from './seed.js';
import { parseWebhook, verifySignature } from './meta.js';
import crypto from 'node:crypto';

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'respondo-'));
  const store = new Store(path.join(dir, 'db.json'));
  seed(store);
  const engine = new Engine(store);
  const sim = store.find('channels', (c) => c.type === 'sim');
  const say = (from, body) => engine.handleEvent({ channelId: sim.id, from: { id: from, name: 'Ana López' }, kind: 'message', ...body });
  const outs = (from) => {
    const c = store.find('contacts', (x) => x.externalId === from);
    return store.filter('messages', (m) => m.contactId === c.id && m.dir === 'out');
  };
  return { store, engine, say, outs };
}

test('palabras clave sin tildes ni mayúsculas y como palabra completa', () => {
  assert.ok(matchKeywords('Quiero la GUÍA porfa', ['guia']));
  assert.ok(!matchKeywords('guiado', ['guia']));
  assert.ok(matchKeywords('precio', ['precio'], 'exact'));
  assert.ok(!matchKeywords('el precio', ['precio'], 'exact'));
  assert.ok(matchKeywords('lo que sea', []));
});

test('variables con valor por defecto', () => {
  assert.equal(render('Hola {{first_name|amigo}}', { name: '', fields: {} }), 'Hola amigo');
  assert.equal(render('Hola {{first_name}} ({{email}})', { name: 'Ana López', fields: { email: 'a@b.co' } }), 'Hola Ana (a@b.co)');
});

test('bienvenida, botones, pregunta con validación y etiqueta', async () => {
  const { store, say, outs } = setup();
  await say('u1', { text: 'hola' });
  let o = outs('u1');
  assert.equal(o.length, 1);
  assert.match(o[0].text, /Hola Ana/);

  await say('u1', { text: 'quiero la guia' });
  o = outs('u1');
  const btn = o.at(-1).buttons[0];
  assert.equal(btn.title, 'Sí, ¡mándala!');

  await say('u1', { kind: 'postback', payload: btn.payload, text: btn.title });
  assert.match(outs('u1').at(-1).text, /email/);

  await say('u1', { text: 'no tengo' });
  assert.match(outs('u1').at(-1).text, /no parece válido/);

  await say('u1', { text: 'ana@example.com' });
  const c = store.find('contacts', (x) => x.externalId === 'u1');
  assert.equal(c.fields.email, 'ana@example.com');
  assert.ok(c.tags.includes('lead'));
  assert.match(outs('u1').at(-1).text, /ana@example.com/);
});

test('comentario: respuesta pública y respuesta privada', async () => {
  const { store, engine, outs } = setup();
  const sim = store.find('channels', (c) => c.type === 'sim');
  await engine.handleEvent({ channelId: sim.id, kind: 'comment', text: 'GUIA!!', commentId: 'c1', from: { id: 'u2', username: 'pepe' } });
  const o = outs('u2');
  assert.equal(o[0].kind, 'comment_reply');
  assert.equal(o[1].kind, 'private_reply');
});

test('pausa (atención humana) detiene el bot', async () => {
  const { store, say, outs } = setup();
  await say('u3', { text: 'hola' });
  const btn = outs('u3')[0].buttons[1]; // «Hablar con alguien»
  await say('u3', { kind: 'postback', payload: btn.payload });
  const c = store.find('contacts', (x) => x.externalId === 'u3');
  assert.equal(c.paused, true);
  const before = outs('u3').length;
  await say('u3', { text: 'guia' });
  assert.equal(outs('u3').length, before);
});

test('respuesta por defecto respeta el tiempo sin repetir', async () => {
  const { say, outs } = setup();
  await say('u4', { text: 'hola' }); // bienvenida
  await say('u4', { text: 'qué tal' }); // por defecto
  await say('u4', { text: 'otra cosa' }); // por defecto, pero en espera de 12 h
  assert.equal(outs('u4').length, 2);
});

test('lectura de webhooks de Instagram, Messenger y WhatsApp', () => {
  const ig = parseWebhook({ object: 'instagram', entry: [{ id: 'IG1', messaging: [{ sender: { id: 'S' }, recipient: { id: 'IG1' }, message: { mid: 'm', text: 'hola' } }],
    changes: [{ field: 'comments', value: { id: 'C', text: 'info', from: { id: 'S2', username: 'x' }, media: { id: 'M' } } }] }] });
  assert.deepEqual(ig.map((e) => e.kind), ['message', 'comment']);
  assert.equal(ig[1].mediaId, 'M');
  const fb = parseWebhook({ object: 'page', entry: [{ id: 'P', messaging: [{ sender: { id: 'S' }, postback: { payload: 'n:f:n:0', title: 'Sí' } }] }] });
  assert.equal(fb[0].kind, 'postback');
  const wa = parseWebhook({ object: 'whatsapp_business_account', entry: [{ changes: [{ value: { metadata: { phone_number_id: 'PH' }, contacts: [{ wa_id: '34600', profile: { name: 'Eva' } }], messages: [{ from: '34600', id: 'w', type: 'text', text: { body: 'hola' } }] } }] }] });
  assert.equal(wa[0].from.name, 'Eva');
  assert.equal(wa[0].account, 'PH');
});

test('firma del webhook', () => {
  const body = Buffer.from('{"a":1}');
  const sig = 'sha256=' + crypto.createHmac('sha256', 's3cr3t').update(body).digest('hex');
  assert.ok(verifySignature(body, sig, 's3cr3t'));
  assert.ok(!verifySignature(body, sig, 'otro'));
  assert.ok(!verifySignature(body, undefined, 's3cr3t'));
});

// ---------- IA ----------
import { AI } from './ai.js';
import { seedAi } from './seed.js';

function aiSetup(replies) {
  const env = setup();
  const calls = [];
  env.engine.ai = { reply: async (args) => { calls.push(args); const r = replies.shift(); if (r instanceof Error) throw r; return r; } };
  seedAi(env.store);
  // La IA responde lo que no encaje: desactivamos la respuesta por defecto clásica y activamos la de IA
  for (const t of env.store.filter('triggers', (t) => t.type === 'default')) t.active = t.name.startsWith('Asistente IA');
  for (const t of env.store.filter('triggers', (t) => t.type === 'welcome')) t.active = false;
  return { ...env, calls };
}

test('IA: conversa varios turnos y termina', async () => {
  const { say, outs, calls, store } = aiSetup([
    { reply: 'Enviamos a toda España en 48 h.', handoff: false, done: false },
    { reply: '¡A ti! Que tengas buen día.', handoff: false, done: true },
  ]);
  await say('a1', { text: '¿hacéis envíos?' });
  assert.equal(outs('a1').at(-1).text, 'Enviamos a toda España en 48 h.');
  assert.equal(outs('a1').at(-1).source, 'ai');
  assert.ok(store.find('waits', (w) => w.kind === 'ai'), 'sigue esperando el siguiente mensaje');
  await say('a1', { text: 'gracias!' });
  assert.equal(calls.length, 2);
  assert.ok(calls[1].messages.some((m) => m.text === '¿hacéis envíos?'), 'recibe el historial');
  assert.ok(!store.find('waits', (w) => w.kind === 'ai'), 'la conversación terminó');
});

test('IA: pasa a una persona por la salida «Necesita una persona»', async () => {
  const { say, outs, store } = aiSetup([{ reply: 'Eso te lo confirma mi compañera.', handoff: true, done: false }]);
  await say('a2', { text: 'quiero devolver mi pedido' });
  const c = store.find('contacts', (x) => x.externalId === 'a2');
  assert.match(outs('a2').at(-1).text, /Te paso con una persona/);
  assert.equal(c.paused, true);
  assert.ok(c.tags.includes('quiere-humano'));
});

test('IA: una palabra clave corta la conversación con la IA', async () => {
  const { say, outs, calls } = aiSetup([{ reply: 'Hola, ¿en qué te ayudo?', handoff: false, done: false }]);
  await say('a3', { text: 'hola' });
  await say('a3', { text: 'guia' });
  assert.equal(calls.length, 1);
  assert.match(outs('a3').at(-1).text, /guía gratis/);
});

test('IA: si falla, avisa y pausa el bot', async () => {
  const { say, store } = aiSetup([new Error('sin clave')]);
  await say('a4', { text: 'hola' });
  const c = store.find('contacts', (x) => x.externalId === 'a4');
  assert.ok(store.filter('messages', (m) => m.contactId === c.id && m.kind === 'system').some((m) => /sin clave/.test(m.text)));
  assert.equal(c.needsHuman, true);
});

test('IA: petición a Claude (modelo, respaldo, formato JSON, información del negocio)', async () => {
  const { store } = setup();
  Object.assign(store.settings, { aiApiKey: 'k', aiKnowledge: 'Abrimos de 9 a 14.' });
  const ai = new AI(store);
  let params;
  ai.client = { beta: { messages: { create: async (p) => { params = p; return { stop_reason: 'end_turn', content: [{ type: 'text', text: '{"reply":"De 9 a 14 😊","handoff":false,"done":false}' }] }; } } } };
  ai.clientKey = 'k';
  const r = await ai.reply({ contact: { name: 'Ana', fields: {} }, messages: [{ dir: 'in', text: '¿horario?' }] });
  assert.equal(r.reply, 'De 9 a 14 😊');
  assert.equal(params.model, 'claude-opus-5-5');
  assert.equal(params.fallbacks, 'default');
  assert.equal(params.output_config.format.type, 'json_schema');
  assert.match(params.system[0].text, /Abrimos de 9 a 14/);
  assert.match(params.messages[0].content, /Ana: ¿horario\?/);

  store.settings.aiModel = 'claude-haiku-5-5';
  await ai.reply({ contact: { name: 'Ana', fields: {} }, messages: [] });
  assert.equal(params.fallbacks, undefined, 'Haiku no lleva respaldo');

  ai.client.beta.messages.create = async () => ({ stop_reason: 'refusal', content: [] });
  assert.deepEqual(await ai.reply({ contact: { fields: {} }, messages: [] }), { reply: '', handoff: true, done: false, refused: true });
});

// ---------- Plantillas de WhatsApp ----------
import { buildTemplate, tplInfo } from './templates.js';

const TPL = {
  name: 'aviso_directo', language: 'es',
  components: [
    { type: 'HEADER', format: 'TEXT', text: 'Directo mañana' },
    { type: 'BODY', text: 'Hola {{1}}, mañana a las {{2}} hago un directo.' },
    { type: 'FOOTER', text: 'Responde BAJA para no recibir avisos' },
    { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Ver', url: 'https://x.co' }, { type: 'QUICK_REPLY', text: 'Me apunto' }] },
  ],
};

test('plantillas: crear valida y monta los componentes para Meta', () => {
  assert.throws(() => buildTemplate({ name: 'Mal Nombre', category: 'MARKETING', body: 'hola' }), /minúsculas/);
  assert.throws(() => buildTemplate({ name: 'a', category: 'MARKETING', body: 'Hola {{2}}', bodyExamples: ['x', 'y'] }), /falta \{\{1\}\}/);
  assert.throws(() => buildTemplate({ name: 'a', category: 'MARKETING', body: 'Hola {{1}}', bodyExamples: [''] }), /ejemplo/);
  const t = buildTemplate({ name: 'aviso', category: 'UTILITY', language: 'es_ES', headerText: 'Tu pedido', body: 'Hola {{1}}, tu pedido {{2}} sale hoy', bodyExamples: ['Ana', '123'], footer: 'Tienda', buttons: [{ type: 'QUICK_REPLY', text: 'Gracias' }, { type: 'URL', text: 'Seguir', url: 'https://t.co/1' }] });
  assert.equal(t.language, 'es_ES');
  assert.deepEqual(t.components.map((c) => c.type), ['HEADER', 'BODY', 'FOOTER', 'BUTTONS']);
  assert.deepEqual(t.components[1].example, { body_text: [['Ana', '123']] });
  assert.equal(tplInfo(t.components).bodyVars, 2);
});

test('plantillas: paso de flujo en el simulador con botón que continúa el flujo', async () => {
  const { store, engine, say, outs } = setup();
  const flow = store.insert('flows', {
    name: 'T', nodes: [
      { id: 'start', type: 'start', data: {} },
      { id: 't1', type: 'template', data: { template: { ...TPL, vars: ['{{first_name}}', '19 h'] } } },
      { id: 'm1', type: 'message', data: { text: '¡Apuntado!' } },
    ], edges: [{ from: 'start', to: 't1' }, { from: 't1', port: 'b1', to: 'm1' }],
  });
  store.insert('triggers', { type: 'keyword', active: true, keywords: ['directo'], flowId: flow.id, channels: [] });
  await say('w1', { text: 'directo' });
  const m = outs('w1').at(-1);
  assert.equal(m.kind, 'template');
  assert.match(m.text, /Hola Ana, mañana a las 19 h/);
  assert.equal(m.buttons[1].payload, `n:${flow.id}:t1:1`);
  await say('w1', { kind: 'postback', payload: m.buttons[1].payload });
  assert.equal(outs('w1').at(-1).text, '¡Apuntado!');
  assert.ok(engine);
});

test('plantillas: envío real a WhatsApp fuera de la ventana y difusión solo a WhatsApp', async () => {
  const { store, engine } = setup();
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opt) => { calls.push([url, JSON.parse(opt.body)]); return new Response(JSON.stringify({ messages: [{ id: 'wamid' }] })); };
  try {
    const wa = store.insert('channels', { type: 'whatsapp', externalId: 'PH1', accessToken: 'T', wabaId: 'W1', name: 'WA' });
    const ig = store.insert('channels', { type: 'instagram', externalId: 'IG1', accessToken: 'T', name: 'IG' });
    const old = Date.now() - 5 * 86400000; // hace 5 días: fuera de la ventana de 24 h
    const c = store.insert('contacts', { channelId: wa.id, externalId: '34600', name: 'Eva Ruiz', tags: [], fields: {}, subscribed: true, lastInboundAt: old });
    store.insert('contacts', { channelId: ig.id, externalId: 'ig1', name: 'Leo', tags: [], fields: {}, subscribed: true, lastInboundAt: Date.now() });
    const b = store.insert('broadcasts', { name: 'B', status: 'draft', filter: { channelIds: [wa.id, ig.id] }, template: { ...TPL, vars: ['{{first_name}}', '19 h'] } });
    await engine.sendBroadcast(b.id);
    assert.deepEqual(store.get('broadcasts', b.id).stats, { sent: 1, skipped: 0, failed: 0 });
    assert.equal(calls.length, 1);
    const [url, body] = calls[0];
    assert.match(url, /\/PH1\/messages$/);
    assert.equal(body.type, 'template');
    assert.equal(body.to, '34600');
    assert.deepEqual(body.template.language, { code: 'es' });
    assert.deepEqual(body.template.components, [{ type: 'body', parameters: [{ type: 'text', text: 'Eva' }, { type: 'text', text: '19 h' }] }]);
    assert.ok(store.filter('messages', (m) => m.contactId === c.id && m.kind === 'template' && m.mid === 'wamid').length);
  } finally { globalThis.fetch = realFetch; }
});

// ---------- Planes ----------
import { Plan, signCode, verifyCode, LIMITS } from './plan.js';

test('plan: códigos firmados, caducidad y firma falsa', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const priv = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const code = signCode(priv, { name: 'Ana', days: 30 });
  assert.equal(verifyCode(code, publicKey).n, 'Ana');
  assert.equal(verifyCode(signCode(priv, { name: 'Leo', days: 0 }), publicKey).e, 0);
  const other = crypto.generateKeyPairSync('ed25519');
  assert.throws(() => verifyCode(signCode(other.privateKey.export({ type: 'pkcs8', format: 'pem' }), { name: 'X', days: 1 }), publicKey), /no es válido/);
  const [data, sig] = code.slice(4).split('.');
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(data, 'base64url')), e: 0 })).toString('base64url');
  assert.throws(() => verifyCode(`RSP-${forged}.${sig}`, publicKey), /no es válido/);
  assert.throws(() => verifyCode('hola', publicKey), /formato/);
});

test('plan Gratis: sin IA, máximo de automatizaciones y de contactos', async () => {
  const env = aiSetup([{ reply: 'no debería llamarse', handoff: false, done: false }]);
  const { store, engine, say, outs, calls } = env;
  engine.plan = new Plan(store); // sin código → Gratis
  assert.equal(engine.plan.info.id, 'free');

  // Activas por antigüedad: comentario, palabra clave, Asistente IA (la bienvenida y la respuesta por defecto están apagadas)
  // → la IA es la 3.ª y funciona como automatización, pero la IA está bloqueada: pasa a una persona sin llamar a Claude
  await say('f1', { text: 'una pregunta cualquiera' });
  assert.equal(calls.length, 0);
  const c1 = store.find('contacts', (x) => x.externalId === 'f1');
  assert.ok(store.filter('messages', (m) => m.contactId === c1.id && m.kind === 'system').some((m) => /Premium/.test(m.text)));

  // Una 4.ª automatización activa no funciona en Gratis
  const fl = store.all('flows')[0];
  store.insert('triggers', { name: 'Cuarta', type: 'keyword', active: true, keywords: ['zapatos'], flowId: fl.id, channels: [], createdAt: Date.now() + 1000 });
  const before = outs('f1').length;
  engine.plan.store.update('contacts', c1.id, { paused: false });
  await say('f1', { text: 'zapatos' });
  assert.ok(!outs('f1').slice(before).some((m) => /guía gratis/.test(m.text || '')), 'la 4.ª no responde');

  // Límite de contactos: el simulador no cuenta, así que convertimos el canal en uno real para la prueba
  const sim = store.find('channels', (c) => c.type === 'sim');
  sim.type = 'instagram'; sim.externalId = 'IGX';
  for (let i = 0; i < LIMITS.free.contacts; i++) store.insert('contacts', { channelId: sim.id, externalId: 'x' + i, name: '', tags: [], fields: {}, subscribed: true });
  await engine.handleEvent({ channelId: sim.id, from: { id: 'nuevo' }, kind: 'message', text: 'guia' });
  const n = store.find('contacts', (x) => x.externalId === 'nuevo');
  const msgs = store.filter('messages', (m) => m.contactId === n.id && m.dir === 'out');
  assert.equal(msgs.length, 1);
  assert.match(msgs[0].text, /superado los 500 contactos/);
});

test('plan Premium por variable del servidor', () => {
  const { store } = setup();
  process.env.RESPONDO_PLAN = 'premium';
  try { assert.equal(new Plan(store).info.id, 'premium'); assert.ok(new Plan(store).can('ai')); } finally { delete process.env.RESPONDO_PLAN; }
});

// ---------- Demostración ----------
import { seedDemo } from './demo.js';

test('demostración: datos de ejemplo y ningún envío a Meta', async () => {
  const { store, engine } = setup();
  seedAi(store);
  seedDemo(store);
  assert.ok(store.all('contacts').length >= 20);
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error('no debería llamar a Meta'); };
  try {
    const c = store.find('contacts', (x) => x.name === 'Andrea López');
    assert.ok(await engine.send(c, { text: 'hola' }, {}, 'agent'));
    const wa = store.find('channels', (x) => x.type === 'whatsapp');
    const w = store.find('contacts', (x) => x.channelId === wa.id);
    assert.ok(await engine.sendTemplate(w, { ...wa.templates[0], vars: ['Ana', '19 h'] }, {}, 'agent'));
    await engine.handleEvent({ channelId: store.find('channels', (x) => x.type === 'instagram').id, kind: 'comment', text: 'guia', commentId: 'c', from: { id: 'nuevo', username: 'n' } });
    assert.equal(calls, 0);
  } finally { globalThis.fetch = realFetch; }
  // Las horas de cada conversación están ordenadas
  const c = store.find('contacts', (x) => x.name === 'Carlos Ruiz');
  const ts = store.filter('messages', (m) => m.contactId === c.id).map((m) => m.at);
  assert.deepEqual(ts, [...ts].sort((a, b) => a - b));
});
