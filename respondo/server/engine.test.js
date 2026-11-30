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
