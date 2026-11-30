// Motor de automatizaciones: decide qué disparador salta con cada evento y recorre los flujos nodo a nodo.
import { EventEmitter } from 'node:events';
import * as meta from './meta.js';
import { tplInfo, fillVars } from './templates.js';

const MAX_STEPS = 60;
// Simulador y canales de demostración: se registra todo pero no se envía nada a Meta
const offline = (ch) => ch.type === 'sim' || !!ch.demo;
const WINDOW_MS = 24 * 3600 * 1000; // ventana de 24 h de Meta para mensajes no promocionales
const UNIT_MS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

export const norm = (s) =>
  String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();

export function matchKeywords(text, keywords = [], mode = 'contains') {
  const kws = keywords.map(norm).filter(Boolean);
  if (!kws.length) return true; // sin palabras = cualquier texto
  const t = norm(text);
  return kws.some((k) => {
    if (mode === 'exact') return t === k;
    if (mode === 'starts') return t.startsWith(k);
    return new RegExp(`(^|[^\\p{L}\\p{N}])${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'u').test(t);
  });
}

export function render(text, contact) {
  const first = (contact.name || '').split(' ')[0];
  const vars = { first_name: first, name: contact.name || '', username: contact.username || '', ...contact.fields };
  return String(text || '').replace(/\{\{\s*([\w.-]+)\s*(?:\|\s*([^}]*))?\}\}/g, (_, k, def) => {
    const v = vars[k];
    return v === undefined || v === null || v === '' ? (def ?? '').trim() : String(v);
  });
}

const VALIDATORS = {
  any: () => true,
  email: (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v),
  phone: (v) => /^\+?[\d\s().-]{7,}$/.test(v),
  number: (v) => /^-?\d+([.,]\d+)?$/.test(v.trim()),
};

export class Engine extends EventEmitter {
  constructor(store, { ai = null, plan = null } = {}) {
    super();
    this.store = store;
    this.ai = ai;
    this.plan = plan; // sin plan (tests), todo permitido
    this.locks = new Map();
  }

  // ---------- Entrada ----------
  async handleEvent(ev) {
    const s = this.store;
    const channel = ev.channelId
      ? s.get('channels', ev.channelId)
      : s.find('channels', (c) => c.type === ev.type && (c.externalId === ev.account || c.igUserId === ev.account));
    if (!channel || !ev.from?.id) return;
    // Un contacto a la vez: evita respuestas cruzadas si llegan dos mensajes seguidos
    const key = channel.id + ':' + ev.from.id;
    const prev = this.locks.get(key) || Promise.resolve();
    const run = prev.then(() => this.#handle(channel, ev)).catch((e) => console.error('[motor]', e));
    this.locks.set(key, run);
    await run;
    if (this.locks.get(key) === run) this.locks.delete(key);
  }

  async #handle(channel, ev) {
    const s = this.store;
    let contact = s.find('contacts', (c) => c.channelId === channel.id && c.externalId === ev.from.id);
    const isNew = !contact;
    if (!contact) {
      contact = s.insert('contacts', {
        channelId: channel.id, externalId: ev.from.id, name: ev.from.name || ev.from.username || '',
        username: ev.from.username || '', avatar: '', tags: [], fields: {}, subscribed: true, paused: false,
      });
      if (!offline(channel)) {
        meta.fetchProfile(channel, ev.from.id).then((p) => {
          if (p.name || p.username) { s.update('contacts', contact.id, p); this.emit('contact', contact); }
        });
      }
    } else if (ev.from.username && !contact.username) {
      s.update('contacts', contact.id, { username: ev.from.username });
    }

    const now = Date.now();
    // Un comentario no abre la ventana de 24 h de mensajes privados
    const patch = { lastSeenAt: now };
    if (ev.kind !== 'comment' && ev.kind !== 'mention') { patch.lastInboundAt = now; patch.unread = (contact.unread || 0) + 1; }
    s.update('contacts', contact.id, patch);

    const label = { comment: '💬 Comentó: ', story_reply: '↩️ Respondió a tu historia: ', story_mention: '📣 Te mencionó en su historia', referral: '🔗 Entró por enlace ' }[ev.kind] || '';
    const shown = ev.kind === 'referral' ? label + (ev.ref || '') : label + (ev.text || '');
    s.insert('messages', { contactId: contact.id, dir: 'in', kind: ev.kind, text: shown, mid: ev.mid, at: now });
    this.emit('message', contact);

    if (ev.kind === 'mention') return;

    // Plan Gratis: por encima del límite de contactos, los mensajes llegan a la bandeja pero el bot no responde
    if (this.plan && !this.plan.canServe(contact)) {
      if (!contact.overLimit) {
        s.update('contacts', contact.id, { overLimit: true });
        this.#fail(contact, `Plan Gratis: has superado los ${this.plan.limits.contacts} contactos y el bot no responde a los nuevos. Pásate a Premium o atiéndelo tú.`);
      }
      return;
    }

    // 1) Clic en un botón de un flujo
    if (ev.kind === 'postback' && ev.payload?.startsWith('n:')) {
      const [, flowId, nodeId, idx] = ev.payload.split(':');
      const flow = s.get('flows', flowId);
      this.#event('click', { flowId, nodeId, contactId: contact.id, port: 'b' + idx });
      if (contact.paused || !flow) return;
      s.removeWhere('waits', (w) => w.contactId === contact.id);
      const next = this.#next(flow, nodeId, 'b' + idx);
      if (next) await this.run(contact, flow, next);
      return;
    }

    // 2) Live chat: la automatización está en pausa para este contacto
    if (contact.paused) return;

    // 3) Estaba esperando una respuesta (nodo «Pregunta»)
    if (ev.kind === 'message' || ev.kind === 'postback') {
      const wait = s.find('waits', (w) => w.contactId === contact.id);
      if (wait && now - wait.createdAt < 48 * 3600 * 1000) {
        const flow = s.get('flows', wait.flowId);
        const node = flow?.nodes.find((n) => n.id === wait.nodeId);
        // Conversación con la IA: cada mensaje vuelve al paso de IA, salvo que active una palabra clave
        if (node && wait.kind === 'ai') {
          s.remove('waits', wait.id);
          const kw = this.#pickTrigger(channel, contact, ev, false);
          if (!kw || kw.type !== 'keyword') {
            await this.run(contact, flow, node.id, { aiTurn: (wait.turn || 1) + 1 });
            return;
          }
        } else if (node) {
          const value = String(ev.text || '').trim();
          const ok = (VALIDATORS[node.data.validate] || VALIDATORS.any)(value);
          if (!ok) {
            await this.send(contact, { text: render(node.data.retryText || 'Eso no parece válido, ¿lo intentas otra vez?', contact) }, { flowId: flow.id, nodeId: node.id });
            return;
          }
          s.remove('waits', wait.id);
          if (node.data.field) {
            s.update('contacts', contact.id, { fields: { ...contact.fields, [node.data.field]: value } });
            if (node.data.field === 'email' || node.data.field === 'phone') this.emit('contact', contact);
          }
          const next = this.#next(flow, node.id, 'out');
          if (next) await this.run(contact, flow, next);
          return;
        }
        s.remove('waits', wait.id);
      }
    }

    // 4) Disparadores
    const trigger = this.#pickTrigger(channel, contact, ev, isNew);
    if (!trigger) return;
    if (trigger.cooldownHours > 0) {
      const since = now - trigger.cooldownHours * 3_600_000;
      const ev2 = s.all('events');
      for (let i = ev2.length - 1; i >= 0 && ev2[i].at >= since; i--) {
        if (ev2[i].type === 'trigger' && ev2[i].triggerId === trigger.id && ev2[i].contactId === contact.id) return;
      }
    }
    s.update('triggers', trigger.id, { runs: (trigger.runs || 0) + 1, lastRunAt: now });
    this.#event('trigger', { triggerId: trigger.id, flowId: trigger.flowId, contactId: contact.id });

    const ctx = {};
    if (ev.kind === 'comment') {
      if (trigger.publicReplies?.length && !offline(channel)) {
        const reply = trigger.publicReplies[Math.floor(Math.random() * trigger.publicReplies.length)];
        meta.replyToComment(channel, ev.commentId, render(reply, contact)).catch((e) => this.#fail(contact, 'Respuesta pública: ' + e.message));
      } else if (trigger.publicReplies?.length) {
        const reply = trigger.publicReplies[Math.floor(Math.random() * trigger.publicReplies.length)];
        s.insert('messages', { contactId: contact.id, dir: 'out', kind: 'comment_reply', text: '💬 Respuesta pública: ' + render(reply, contact), at: Date.now(), source: 'flow' });
      }
      ctx.commentId = ev.commentId; // el primer mensaje privado va como «respuesta privada» al comentario
    }
    for (const tag of trigger.addTags || []) this.#addTag(contact, tag);
    const flow = s.get('flows', trigger.flowId);
    if (flow) await this.run(contact, flow, this.#next(flow, this.#start(flow)?.id, 'out'), ctx);
  }

  #pickTrigger(channel, contact, ev, isNew) {
    let list = this.store.filter('triggers', (t) => t.active);
    if (this.plan) list = this.plan.activeTriggers(list); // en Gratis solo cuentan las primeras automatizaciones
    list = list.filter((t) => !t.channels?.length || t.channels.includes(channel.type) || channel.type === 'sim');
    const ofType = (type) => list.filter((t) => t.type === type);
    const text = ev.text || '';
    switch (ev.kind) {
      case 'comment':
        return ofType('comment').find((t) => (!t.postIds?.length || t.postIds.includes(ev.mediaId)) && matchKeywords(text, t.keywords, t.match));
      case 'story_reply':
        return ofType('story_reply').find((t) => matchKeywords(text, t.keywords, t.match));
      case 'story_mention':
        return ofType('story_mention')[0];
      case 'referral':
        return ofType('ref').find((t) => norm(t.ref) === norm(ev.ref));
      default: {
        const kw = ofType('keyword').filter((t) => t.keywords?.length).find((t) => matchKeywords(text, t.keywords, t.match));
        if (kw) return kw;
        if (isNew) { const w = ofType('welcome')[0]; if (w) return w; }
        return ofType('default')[0] || null;
      }
    }
  }

  // ---------- Recorrido de flujos ----------
  #start(flow) { return flow.nodes.find((n) => n.type === 'start'); }
  #next(flow, nodeId, port = 'out') {
    return flow.edges.find((e) => e.from === nodeId && (e.port || 'out') === port)?.to || null;
  }

  async run(contact, flow, nodeId, ctx = {}) {
    const s = this.store;
    let steps = 0;
    while (nodeId && steps++ < MAX_STEPS) {
      contact = s.get('contacts', contact.id);
      if (!contact || contact.paused) return;
      const node = flow.nodes.find((n) => n.id === nodeId);
      if (!node) return;
      const d = node.data || {};
      let port = 'out';
      switch (node.type) {
        case 'start':
          break;
        case 'message': {
          const buttons = (d.buttons || []).filter((b) => b.title).map((b, i) =>
            b.url ? { title: render(b.title, contact), url: render(b.url, contact) } : { title: render(b.title, contact), payload: `n:${flow.id}:${node.id}:${i}` });
          await this.send(contact, { text: render(d.text, contact), image: d.image || undefined, buttons }, { ...ctx, flowId: flow.id, nodeId: node.id });
          delete ctx.commentId;
          if (d.typing) await new Promise((r) => setTimeout(r, Math.min(3000, (d.text || '').length * 25)));
          break;
        }
        case 'input': {
          await this.send(contact, { text: render(d.text, contact) }, { ...ctx, flowId: flow.id, nodeId: node.id });
          delete ctx.commentId;
          s.removeWhere('waits', (w) => w.contactId === contact.id);
          s.insert('waits', { contactId: contact.id, flowId: flow.id, nodeId: node.id });
          return;
        }
        case 'ai': {
          const turn = ctx.aiTurn || 1;
          delete ctx.aiTurn;
          let r;
          try {
            if (!this.ai) throw new Error('La IA no está disponible');
            if (this.plan && !this.plan.can('ai')) throw new Error('Respuestas con IA es una función Premium');
            r = await this.ai.reply({ contact, messages: s.filter('messages', (m) => m.contactId === contact.id), instructions: d.instructions || '' });
          } catch (e) {
            this.#fail(contact, 'IA: ' + e.message);
            r = { reply: d.fallbackText ? render(d.fallbackText, contact) : '', handoff: true, done: false };
          }
          if (r.reply) {
            await this.send(contact, { text: r.reply }, { ...ctx, flowId: flow.id, nodeId: node.id }, 'ai');
            delete ctx.commentId;
          }
          if (r.handoff) {
            s.update('contacts', contact.id, { needsHuman: true });
            port = 'human';
            // Sin paso conectado a «Necesita una persona», el bot se pausa solo
            if (!this.#next(flow, node.id, 'human')) s.update('contacts', contact.id, { paused: true });
          } else if (d.conversation && !r.done && turn < (Number(d.maxTurns) || 10)) {
            s.removeWhere('waits', (w) => w.contactId === contact.id);
            s.insert('waits', { contactId: contact.id, flowId: flow.id, nodeId: node.id, kind: 'ai', turn });
            this.#event('node', { flowId: flow.id, nodeId: node.id, contactId: contact.id, port: 'wait' });
            return;
          }
          this.emit('contact', contact);
          break;
        }
        case 'template': {
          // Solo WhatsApp (y el simulador); en Instagram o Messenger este paso se salta
          const ch = s.get('channels', contact.channelId);
          if (d.template && (ch?.type === 'whatsapp' || ch?.type === 'sim') && this.plan && !this.plan.can('templates')) {
            this.#fail(contact, 'Plantillas de WhatsApp es una función Premium: este paso no se ha enviado');
          } else if (d.template && (ch?.type === 'whatsapp' || ch?.type === 'sim')) {
            await this.sendTemplate(contact, d.template, { ...ctx, flowId: flow.id, nodeId: node.id });
          }
          break;
        }
        case 'delay': {
          const ms = Math.max(1, Number(d.amount) || 1) * (UNIT_MS[d.unit] || UNIT_MS.m);
          const next = this.#next(flow, node.id, 'out');
          if (next) s.insert('jobs', { kind: 'resume', runAt: Date.now() + ms, contactId: contact.id, flowId: flow.id, nodeId: next });
          return;
        }
        case 'condition':
          port = this.#check(contact, d) ? 'yes' : 'no';
          break;
        case 'action':
          for (const a of d.actions || []) await this.#action(contact, a, flow);
          break;
        case 'random': {
          const paths = d.paths?.length ? d.paths : [{ weight: 50 }, { weight: 50 }];
          const total = paths.reduce((t, p) => t + (Number(p.weight) || 0), 0) || 1;
          let r = Math.random() * total;
          let idx = 0;
          for (; idx < paths.length - 1; idx++) { r -= Number(paths[idx].weight) || 0; if (r < 0) break; }
          port = 'p' + idx;
          break;
        }
        case 'goto': {
          const other = s.get('flows', d.flowId);
          if (other && other.id !== flow.id) return this.run(contact, other, this.#next(other, this.#start(other)?.id, 'out'), ctx);
          return;
        }
        default:
          return;
      }
      this.#event('node', { flowId: flow.id, nodeId: node.id, contactId: contact.id, port });
      nodeId = this.#next(flow, node.id, port);
    }
  }

  #check(contact, d) {
    if (d.kind === 'tag') {
      const has = contact.tags.includes(d.tag);
      return d.op === 'not' ? !has : has;
    }
    if (d.kind === 'subscribed') return !!contact.subscribed;
    if (d.kind === 'window') return Date.now() - (contact.lastInboundAt || 0) < WINDOW_MS;
    const v = String(contact.fields?.[d.field] ?? '');
    const want = String(d.value ?? '');
    switch (d.op) {
      case 'set': return v !== '';
      case 'unset': return v === '';
      case 'neq': return norm(v) !== norm(want);
      case 'contains': return norm(v).includes(norm(want));
      case 'gt': return Number(v.replace(',', '.')) > Number(want);
      case 'lt': return Number(v.replace(',', '.')) < Number(want);
      default: return norm(v) === norm(want);
    }
  }

  #addTag(contact, tag) {
    const c = this.store.get('contacts', contact.id);
    if (tag && !c.tags.includes(tag)) this.store.update('contacts', c.id, { tags: [...c.tags, tag] });
  }

  async #action(contact, a, flow) {
    const s = this.store;
    const c = s.get('contacts', contact.id);
    switch (a.type) {
      case 'add_tag': this.#addTag(c, a.tag); break;
      case 'remove_tag': s.update('contacts', c.id, { tags: c.tags.filter((t) => t !== a.tag) }); break;
      case 'set_field': s.update('contacts', c.id, { fields: { ...c.fields, [a.field]: render(a.value, c) } }); break;
      case 'clear_field': { const f = { ...c.fields }; delete f[a.field]; s.update('contacts', c.id, { fields: f }); break; }
      case 'pause': s.update('contacts', c.id, { paused: true, needsHuman: true }); break;
      case 'unsubscribe': s.update('contacts', c.id, { subscribed: false }); break;
      case 'subscribe': s.update('contacts', c.id, { subscribed: true }); break;
      case 'webhook': {
        if (!/^https?:\/\//.test(a.url || '')) break;
        try {
          const res = await fetch(a.url, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ contact: s.get('contacts', c.id), flow: { id: flow.id, name: flow.name } }),
            signal: AbortSignal.timeout(10000),
          });
          if (a.field) s.update('contacts', c.id, { fields: { ...c.fields, [a.field]: (await res.text()).slice(0, 2000) } });
        } catch (e) { this.#fail(c, 'Webhook: ' + e.message); }
        break;
      }
    }
    this.emit('contact', c);
  }

  // ---------- Salida ----------
  async send(contact, msg, ctx = {}, source = 'flow') {
    const s = this.store;
    const channel = s.get('channels', contact.channelId);
    if (!channel) return false;
    const row = { contactId: contact.id, dir: 'out', text: msg.text, image: msg.image, buttons: msg.buttons, at: Date.now(), source, flowId: ctx.flowId, nodeId: ctx.nodeId };
    try {
      if (!offline(channel)) {
        const r = await meta.sendMessage(channel, contact, msg, { commentId: ctx.commentId });
        row.mid = r?.id;
      }
      if (ctx.commentId) row.kind = 'private_reply';
      s.insert('messages', row);
      if (ctx.flowId) this.#event('sent', { flowId: ctx.flowId, nodeId: ctx.nodeId, contactId: contact.id });
      this.emit('message', contact);
      return true;
    } catch (e) {
      s.insert('messages', { ...row, error: e.message });
      this.emit('message', contact);
      console.error('[envío]', channel.type, e.message);
      return false;
    }
  }

  // tpl = { name, language, components, vars: [], headerVar, headerMedia }
  async sendTemplate(contact, tpl, ctx = {}, source = 'flow') {
    const s = this.store;
    const channel = s.get('channels', contact.channelId);
    if (!channel || !['whatsapp', 'sim'].includes(channel.type)) throw new Error('Las plantillas solo se pueden enviar por WhatsApp');
    const info = tplInfo(tpl.components);
    const val = (v) => render(v, contact).trim() || '-'; // Meta rechaza variables vacías
    const body = Array.from({ length: info.bodyVars }, (_, i) => val(tpl.vars?.[i] ?? ''));
    const headerText = info.header?.format === 'TEXT' && info.header.vars ? val(tpl.headerVar ?? '') : undefined;
    const media = info.header && info.header.format !== 'TEXT' ? { format: info.header.format, link: tpl.headerMedia } : undefined;
    const quick = info.buttons.filter((b) => b.type === 'QUICK_REPLY');
    const payloadFor = (b) => (ctx.flowId ? `n:${ctx.flowId}:${ctx.nodeId}:${b.index}` : b.text);
    const preview = [info.header?.format === 'TEXT' ? fillVars(info.header.text, [headerText]) : '', fillVars(info.body, body), info.footer]
      .filter(Boolean).join('\n\n');
    const row = {
      contactId: contact.id, dir: 'out', kind: 'template', template: tpl.name, text: preview, image: media?.format === 'IMAGE' ? media.link : undefined,
      buttons: info.buttons.map((b) => (b.type === 'URL' ? { title: b.text, url: b.url } : { title: b.text, payload: payloadFor(b) })),
      at: Date.now(), source, flowId: ctx.flowId, nodeId: ctx.nodeId,
    };
    try {
      if (media && !media.link) throw new Error(`La plantilla «${tpl.name}» necesita un enlace para su ${media.format === 'IMAGE' ? 'imagen' : media.format === 'VIDEO' ? 'vídeo' : 'documento'}`);
      if (channel.type === 'whatsapp' && !channel.demo) {
        const r = await meta.sendTemplate(channel, contact, {
          name: tpl.name, language: tpl.language, headerText, headerMedia: media, body,
          buttons: ctx.flowId ? quick.map((b) => ({ index: b.index, payload: payloadFor(b) })) : [],
        });
        row.mid = r?.id;
      }
      s.insert('messages', row);
      if (ctx.flowId) this.#event('sent', { flowId: ctx.flowId, nodeId: ctx.nodeId, contactId: contact.id });
      this.emit('message', contact);
      return true;
    } catch (e) {
      s.insert('messages', { ...row, error: e.message });
      this.emit('message', contact);
      console.error('[plantilla]', e.message);
      return false;
    }
  }

  #fail(contact, text) {
    this.store.insert('messages', { contactId: contact.id, dir: 'out', kind: 'system', text, error: text, at: Date.now() });
    this.emit('message', contact);
  }

  #event(type, data) { this.store.insert('events', { type, ...data, at: Date.now() }); }

  inWindow(contact) {
    const ch = this.store.get('channels', contact.channelId);
    return ch?.type === 'sim' || Date.now() - (contact.lastInboundAt || 0) < WINDOW_MS;
  }

  // ---------- Difusiones ----------
  audience(b) {
    const f = b.filter || {};
    const wa = b.template ? new Set(this.store.filter('channels', (ch) => ch.type === 'whatsapp' || ch.type === 'sim').map((ch) => ch.id)) : null;
    return this.store.filter('contacts', (c) =>
      c.subscribed &&
      (!wa || wa.has(c.channelId)) &&
      (!f.channelIds?.length || f.channelIds.includes(c.channelId)) &&
      (!f.tagsAny?.length || f.tagsAny.some((t) => c.tags.includes(t))) &&
      (!f.tagsNone?.length || !f.tagsNone.some((t) => c.tags.includes(t))));
  }

  async sendBroadcast(id) {
    const s = this.store;
    const b = s.get('broadcasts', id);
    if (!b || b.status === 'sending' || b.status === 'sent') return;
    if (this.plan && !this.plan.can('broadcasts')) {
      s.update('broadcasts', id, { status: 'draft', scheduledAt: null, error: 'Las difusiones son Premium' });
      this.emit('broadcast', s.get('broadcasts', id));
      return;
    }
    s.update('broadcasts', id, { status: 'sending', startedAt: Date.now() });
    const stats = { sent: 0, skipped: 0, failed: 0 };
    const flow = b.flowId ? s.get('flows', b.flowId) : null;
    for (const c of this.audience(b)) {
      if (b.template) {
        (await this.sendTemplate(c, b.template, {}, 'broadcast')) ? stats.sent++ : stats.failed++;
      } else if (!this.inWindow(c)) { stats.skipped++; continue; } else if (flow) {
        await this.run(c, flow, this.#next(flow, this.#start(flow)?.id, 'out'));
        stats.sent++;
      } else {
        (await this.send(c, { text: render(b.text, c) }, {}, 'broadcast')) ? stats.sent++ : stats.failed++;
      }
      s.update('broadcasts', id, { stats });
      await new Promise((r) => setTimeout(r, 120)); // no saturar la API
    }
    s.update('broadcasts', id, { status: 'sent', sentAt: Date.now(), stats });
    this.emit('broadcast', s.get('broadcasts', id));
  }

  // ---------- Tareas programadas (retrasos y difusiones) ----------
  startScheduler() {
    const tick = async () => {
      const s = this.store;
      const now = Date.now();
      const due = s.filter('jobs', (j) => j.runAt <= now);
      for (const j of due) {
        s.remove('jobs', j.id);
        const contact = s.get('contacts', j.contactId);
        const flow = s.get('flows', j.flowId);
        if (contact && flow) await this.run(contact, flow, j.nodeId).catch((e) => console.error('[retraso]', e));
      }
      for (const b of s.filter('broadcasts', (b) => b.status === 'scheduled' && b.scheduledAt <= now)) {
        this.sendBroadcast(b.id).catch((e) => console.error('[difusión]', e));
      }
    };
    this.interval = setInterval(tick, 5000);
    tick();
  }
}
