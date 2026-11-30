// Todo lo que habla con Meta: envío de mensajes (Messenger, Instagram, WhatsApp Cloud API),
// respuestas a comentarios y lectura de los webhooks en un formato común.
import crypto from 'node:crypto';

const V = process.env.GRAPH_VERSION || 'v23.0';
const FB = `https://graph.facebook.com/${V}`;
const IG = `https://graph.instagram.com/${V}`;

async function graph(url, { method = 'GET', token, body } = {}) {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    throw new Error(`No se pudo conectar con Meta (${e.cause?.code || e.name || e.message})`);
  }
  let data = null;
  try { data = await res.json(); } catch { /* sin cuerpo */ }
  if (!res.ok || data?.error) {
    const msg = data?.error?.error_user_msg || data?.error?.message || `HTTP ${res.status}`;
    const err = new Error(msg);
    err.graph = data?.error;
    throw err;
  }
  return data;
}

const base = (ch) => (ch.api === 'instagram' ? IG : FB);

// ---------- Firma de los webhooks ----------
export function verifySignature(rawBody, header, appSecret) {
  if (!appSecret) return true; // sin secreto configurado no se comprueba (avisamos en Ajustes)
  if (!header?.startsWith('sha256=')) return false;
  const expected = crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const got = header.slice(7);
  return got.length === expected.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}

// ---------- Envío ----------
// msg = { text, image, buttons: [{ title, payload } | { title, url }] }
// opts.commentId: respuesta privada a un comentario (primer mensaje tras un comentario)
export async function sendMessage(channel, contact, msg, opts = {}) {
  if (channel.type === 'whatsapp') return sendWhatsApp(channel, contact, msg);
  return sendMessengerLike(channel, contact, msg, opts);
}

async function sendMessengerLike(ch, contact, msg, { commentId } = {}) {
  const recipient = commentId ? { comment_id: commentId } : { id: contact.externalId };
  const url = `${base(ch)}/me/messages`;
  const send = (message) =>
    graph(url, { method: 'POST', token: ch.accessToken, body: { recipient, messaging_type: 'RESPONSE', message } });
  let last;
  if (msg.image) last = await send({ attachment: { type: 'image', payload: { url: msg.image, is_reusable: true } } });
  if (msg.text || msg.buttons?.length) {
    const text = (msg.text || ' ').slice(0, 640);
    if (msg.buttons?.length) {
      last = await send({
        attachment: {
          type: 'template',
          payload: {
            template_type: 'button',
            text,
            buttons: msg.buttons.slice(0, 3).map((b) =>
              b.url
                ? { type: 'web_url', url: b.url, title: b.title.slice(0, 20) }
                : { type: 'postback', title: b.title.slice(0, 20), payload: b.payload }),
          },
        },
      });
    } else {
      last = await send({ text });
    }
  }
  return { id: last?.message_id };
}

async function sendWhatsApp(ch, contact, msg) {
  const url = `${FB}/${ch.externalId}/messages`;
  const send = (body) =>
    graph(url, { method: 'POST', token: ch.accessToken, body: { messaging_product: 'whatsapp', to: contact.externalId, ...body } });
  let last;
  if (msg.image) last = await send({ type: 'image', image: { link: msg.image } });
  const replies = (msg.buttons || []).filter((b) => !b.url);
  const links = (msg.buttons || []).filter((b) => b.url);
  let text = msg.text || '';
  if (links.length) text += '\n\n' + links.map((b) => `${b.title}: ${b.url}`).join('\n');
  if (replies.length) {
    last = await send({
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: text.slice(0, 1024) || ' ' },
        action: { buttons: replies.slice(0, 3).map((b) => ({ type: 'reply', reply: { id: b.payload, title: b.title.slice(0, 20) } })) },
      },
    });
  } else if (text) {
    last = await send({ type: 'text', text: { body: text.slice(0, 4096) } });
  }
  return { id: last?.messages?.[0]?.id };
}

// Respuesta pública a un comentario
export async function replyToComment(ch, commentId, text) {
  if (ch.type === 'messenger') {
    return graph(`${FB}/${commentId}/comments`, { method: 'POST', token: ch.accessToken, body: { message: text } });
  }
  return graph(`${base(ch)}/${commentId}/replies`, { method: 'POST', token: ch.accessToken, body: { message: text } });
}

// Nombre y foto del contacto (si Meta lo permite; si no, seguimos sin ello)
export async function fetchProfile(ch, externalId) {
  try {
    if (ch.type === 'messenger') {
      const p = await graph(`${FB}/${externalId}?fields=first_name,last_name,profile_pic`, { token: ch.accessToken });
      return { name: [p.first_name, p.last_name].filter(Boolean).join(' '), avatar: p.profile_pic };
    }
    if (ch.type === 'instagram') {
      const p = await graph(`${base(ch)}/${externalId}?fields=name,username,profile_pic`, { token: ch.accessToken });
      return { name: p.name || p.username, username: p.username, avatar: p.profile_pic };
    }
  } catch { /* sin permiso para el perfil */ }
  return {};
}

// Páginas (y sus cuentas de Instagram) a las que da acceso un token de usuario
export async function listPages(userToken) {
  const data = await graph(
    `${FB}/me/accounts?fields=id,name,access_token,instagram_business_account{id,username}&limit=100`,
    { token: userToken });
  return data.data || [];
}

// Suscribe la página a los eventos de la app (mensajes, botones, comentarios...)
export async function subscribePage(pageId, pageToken) {
  return graph(
    `${FB}/${pageId}/subscribed_apps?subscribed_fields=messages,messaging_postbacks,messaging_referrals,feed`,
    { method: 'POST', token: pageToken });
}

export async function listMedia(ch) {
  if (ch.type !== 'instagram') return [];
  const data = await graph(`${base(ch)}/${ch.externalId}/media?fields=id,caption,media_type,media_url,thumbnail_url,permalink,timestamp&limit=30`, { token: ch.accessToken });
  return data.data || [];
}

// ---------- Lectura de webhooks ----------
// Devuelve una lista de eventos normalizados:
// { type, account, kind, from: { id, name, username }, text, payload, commentId, mediaId, ref, mid }
export function parseWebhook(body) {
  const out = [];
  const object = body?.object;
  for (const entry of body?.entry || []) {
    if (object === 'whatsapp_business_account') {
      for (const ch of entry.changes || []) {
        const v = ch.value || {};
        const account = v.metadata?.phone_number_id;
        const names = Object.fromEntries((v.contacts || []).map((c) => [c.wa_id, c.profile?.name]));
        for (const m of v.messages || []) {
          const from = { id: m.from, name: names[m.from] };
          const base = { type: 'whatsapp', account, from, mid: m.id };
          if (m.type === 'interactive' && m.interactive?.button_reply) {
            out.push({ ...base, kind: 'postback', payload: m.interactive.button_reply.id, text: m.interactive.button_reply.title });
          } else if (m.type === 'button') {
            out.push({ ...base, kind: 'postback', payload: m.button?.payload, text: m.button?.text });
          } else {
            out.push({ ...base, kind: 'message', text: m.text?.body || m.caption || `[${m.type}]` });
          }
        }
      }
      continue;
    }

    const type = object === 'instagram' ? 'instagram' : 'messenger';
    const account = entry.id;

    for (const m of entry.messaging || []) {
      if (m.message?.is_echo || m.read || m.delivery || m.reaction) continue;
      if (m.sender?.id === account) continue;
      const base = { type, account, from: { id: m.sender?.id }, mid: m.message?.mid };
      if (m.postback) {
        const ref = m.postback.referral?.ref;
        if (m.postback.payload && !m.postback.payload.startsWith('GET_STARTED')) {
          out.push({ ...base, kind: 'postback', payload: m.postback.payload, text: m.postback.title });
        } else {
          out.push({ ...base, kind: ref ? 'referral' : 'message', ref, text: m.postback.title || '' });
        }
      } else if (m.referral) {
        out.push({ ...base, kind: 'referral', ref: m.referral.ref });
      } else if (m.message?.quick_reply) {
        out.push({ ...base, kind: 'postback', payload: m.message.quick_reply.payload, text: m.message.text });
      } else if (m.message) {
        const atts = m.message.attachments || [];
        if (atts.some((a) => a.type === 'story_mention')) {
          out.push({ ...base, kind: 'story_mention', text: m.message.text || '' });
        } else if (m.message.reply_to?.story) {
          out.push({ ...base, kind: 'story_reply', text: m.message.text || '', mediaId: m.message.reply_to.story.id });
        } else {
          const text = m.message.text || (atts[0] ? `[${atts[0].type}]` : '');
          out.push({ ...base, kind: 'message', text });
        }
      }
    }

    for (const ch of entry.changes || []) {
      const v = ch.value || {};
      if (type === 'instagram' && ch.field === 'comments') {
        if (v.from?.id === account) continue; // nuestros propios comentarios
        out.push({
          type, account, kind: 'comment', text: v.text || '', commentId: v.id, mediaId: v.media?.id,
          from: { id: v.from?.id, username: v.from?.username, name: v.from?.username },
        });
      } else if (type === 'instagram' && ch.field === 'mentions') {
        // mención en un comentario o pie de foto
        out.push({ type, account, kind: 'mention', commentId: v.comment_id, mediaId: v.media_id, from: {} });
      } else if (type === 'messenger' && ch.field === 'feed' && v.item === 'comment' && v.verb === 'add') {
        if (v.from?.id === account) continue;
        out.push({
          type, account, kind: 'comment', text: v.message || '', commentId: v.comment_id, mediaId: v.post_id,
          from: { id: v.from?.id, name: v.from?.name },
        });
      }
    }
  }
  return out;
}

// ---------- Plantillas de WhatsApp ----------
// Necesitan el ID de la cuenta de WhatsApp Business (WABA) del canal.
function waba(ch) {
  if (ch?.type !== 'whatsapp') throw new Error('Las plantillas solo existen en canales de WhatsApp');
  if (!ch.wabaId) throw new Error('Falta el ID de la cuenta de WhatsApp Business en el canal (Canales y ajustes → editar)');
  return ch.wabaId;
}

export async function listTemplates(ch) {
  const out = [];
  let url = `${FB}/${waba(ch)}/message_templates?fields=id,name,status,language,category,components,rejected_reason&limit=100`;
  while (url && out.length < 1000) {
    const data = await graph(url, { token: ch.accessToken });
    out.push(...(data.data || []));
    url = data.paging?.next || null;
  }
  return out;
}

export async function createTemplate(ch, body) {
  return graph(`${FB}/${waba(ch)}/message_templates`, { method: 'POST', token: ch.accessToken, body });
}

export async function deleteTemplate(ch, name) {
  return graph(`${FB}/${waba(ch)}/message_templates?name=${encodeURIComponent(name)}`, { method: 'DELETE', token: ch.accessToken });
}

// t = { name, language, headerText?, headerMedia?: { format, link }, body: [textos], buttons: [{ index, payload }] }
export async function sendTemplate(ch, contact, t) {
  const components = [];
  if (t.headerText !== undefined) components.push({ type: 'header', parameters: [{ type: 'text', text: t.headerText }] });
  if (t.headerMedia?.link) {
    const kind = t.headerMedia.format.toLowerCase(); // image | video | document
    components.push({ type: 'header', parameters: [{ type: kind, [kind]: { link: t.headerMedia.link } }] });
  }
  if (t.body?.length) components.push({ type: 'body', parameters: t.body.map((text) => ({ type: 'text', text })) });
  for (const b of t.buttons || []) {
    components.push({ type: 'button', sub_type: 'quick_reply', index: String(b.index), parameters: [{ type: 'payload', payload: b.payload }] });
  }
  const r = await graph(`${FB}/${ch.externalId}/messages`, {
    method: 'POST', token: ch.accessToken,
    body: { messaging_product: 'whatsapp', to: contact.externalId, type: 'template', template: { name: t.name, language: { code: t.language }, ...(components.length ? { components } : {}) } },
  });
  return { id: r?.messages?.[0]?.id };
}
