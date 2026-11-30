// Datos de demostración (RESPONDO_DEMO=1): una tienda ficticia con canales, contactos y conversaciones de los
// últimos 14 días, para ver cómo queda el panel con uso real. Los canales llevan demo: true y nunca envían nada a Meta.
import { uid } from './store.js';

const H = 3_600_000, D = 24 * H;

export function seedDemo(store) {
  const S = store.settings;
  if (S.seededDemo) return;
  S.seededDemo = true;
  const now = Date.now();
  const ago = (ms) => now - ms;

  // ---------- Canales ----------
  const ig = store.insert('channels', { type: 'instagram', name: '@lumen.moda', username: 'lumen.moda', externalId: 'demo-ig', accessToken: 'demo', demo: true, createdAt: ago(20 * D) });
  const fb = store.insert('channels', { type: 'messenger', name: 'Lumen Moda', externalId: 'demo-fb', accessToken: 'demo', demo: true, createdAt: ago(20 * D) });
  const wa = store.insert('channels', {
    type: 'whatsapp', name: 'WhatsApp Lumen', externalId: 'demo-wa', wabaId: 'demo', accessToken: 'demo', demo: true, createdAt: ago(20 * D), templatesAt: now,
    templates: [
      { id: 't1', name: 'aviso_directo', language: 'es', status: 'APPROVED', category: 'MARKETING', components: [
        { type: 'HEADER', format: 'TEXT', text: '¡Directo mañana! 🎥' },
        { type: 'BODY', text: 'Hola {{1}}, mañana a las {{2}} presentamos la nueva colección en directo. ¿Te apuntas?' },
        { type: 'FOOTER', text: 'Responde BAJA para no recibir avisos' },
        { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Me apunto' }, { type: 'URL', text: 'Ver la tienda', url: 'https://example.com' }] }] },
      { id: 't2', name: 'pedido_enviado', language: 'es', status: 'APPROVED', category: 'UTILITY', components: [
        { type: 'BODY', text: 'Hola {{1}}, tu pedido {{2}} ya va de camino 🚚 Llegará en 24-48 h.' },
        { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Gracias' }] }] },
      { id: 't3', name: 'oferta_flash', language: 'es', status: 'PENDING', category: 'MARKETING', components: [
        { type: 'BODY', text: '⚡ Solo hoy: 20% en toda la tienda con el código {{1}}' }] },
    ],
  });
  ig.media = [];

  // ---------- Flujos y disparadores de ejemplo ----------
  const lead = store.find('flows', (f) => f.name.startsWith('Guía gratis'));
  const welcome = store.find('flows', (f) => f.name === 'Bienvenida');
  const aiFlow = store.find('flows', (f) => f.name === 'Asistente IA');
  const trig = (name) => store.find('triggers', (t) => t.name.startsWith(name));
  Object.assign(trig('Comentan') || {}, { runs: 47, lastRunAt: ago(2 * H) });
  Object.assign(trig('Palabra clave GUIA') || {}, { runs: 18, lastRunAt: ago(5 * H) });
  Object.assign(trig('Mensaje de bienvenida') || {}, { runs: 31, lastRunAt: ago(1 * H) });
  Object.assign(trig('Respuesta por defecto') || {}, { runs: 12, lastRunAt: ago(9 * H) });
  store.insert('triggers', { name: 'Sorteo de diciembre (enlace en la bio)', type: 'ref', ref: 'sorteo', active: true, flowId: lead?.id, channels: [], runs: 9, createdAt: ago(6 * D) });
  store.insert('triggers', { name: 'Responden a la historia con «talla»', type: 'story_reply', keywords: ['talla', 'tallas'], match: 'contains', active: true, flowId: aiFlow?.id, channels: [], runs: 6, createdAt: ago(4 * D) });

  // Información del negocio para la IA (sin clave: se ve configurada, la clave la pone cada uno)
  Object.assign(S, {
    aiName: 'Lucía, de Lumen',
    aiTone: 'cercano, tuteando, con algún emoji',
    aiKnowledge: 'Lumen Moda: ropa sostenible hecha en España.\nEnvíos a toda España en 24-48 h; gratis desde 50 €. Canarias y Baleares 3-5 días.\nDevoluciones gratis en 30 días.\nTallas de la XS a la XL; la guía de tallas está en lumen.example/tallas.\nAtención: L-V de 9 a 18 h.',
  });

  // ---------- Contactos y conversaciones ----------
  const people = [
    { ch: ig, name: 'Marta Gil', user: 'marta.gil', tags: ['lead'], fields: { email: 'marta@example.com' }, seen: 2 * H, since: 2 * D, story: 'lead' },
    { ch: ig, name: 'Carlos Ruiz', user: 'carlosruiz', tags: ['quiere-humano'], fields: {}, seen: 35 * 60_000, since: 1 * D, story: 'human', unread: 2 },
    { ch: wa, name: 'Lucía Moreno', user: '', tags: ['cliente', 'vip'], fields: { phone: '+34 600 111 222', email: 'lucia@example.com' }, seen: 3 * H, since: 9 * D, story: 'wa' },
    { ch: fb, name: 'Javier Torres', user: '', tags: [], fields: {}, seen: 6 * H, since: 6 * H, story: 'welcome' },
    { ch: ig, name: 'Sofía Navarro', user: 'sofi.nav', tags: ['lead'], fields: { email: 'sofia@example.com', talla: 'M' }, seen: 26 * H, since: 3 * D, story: 'ai' },
    { ch: ig, name: 'Pablo Serrano', user: 'pablo.s', tags: [], fields: {}, seen: 3 * D, since: 3 * D, story: 'nope' },
    { ch: wa, name: 'Elena Castro', user: '', tags: ['cliente'], fields: { phone: '+34 611 333 444' }, seen: 5 * D, since: 12 * D, story: 'tpl' },
    { ch: ig, name: 'Andrea López', user: 'andrealopez_', tags: ['lead', 'sorteo'], fields: { email: 'andrea@example.com' }, seen: 50 * 60_000, since: 50 * 60_000, story: 'ref', unread: 1 },
    { ch: fb, name: 'Raúl Martín', user: '', tags: ['cliente'], fields: { email: 'raul@example.com' }, seen: 8 * D, since: 13 * D, story: 'agent' },
    { ch: ig, name: 'Nuria Vidal', user: 'nuriavidal', tags: ['lead'], fields: { email: 'nuria@example.com' }, seen: 4 * D, since: 4 * D, story: 'lead' },
    { ch: ig, name: 'Diego Romero', user: 'diegorom', tags: [], fields: {}, seen: 7 * D, since: 7 * D, story: 'nope' },
    { ch: wa, name: 'Irene Blanco', user: '', tags: ['lead'], fields: { phone: '+34 622 555 666', email: 'irene@example.com' }, seen: 10 * D, since: 10 * D, story: 'lead' },
  ];
  // Más contactos sin conversación para que la lista y las cifras se vean llenas
  const extra = ['Alba Ortiz', 'Hugo Ramos', 'Paula Suárez', 'Marcos Gómez', 'Laura Peña', 'Iván Molina', 'Clara Rubio', 'Óscar Delgado', 'Celia Vega', 'Álvaro Prieto'];
  extra.forEach((n, i) => people.push({ ch: [ig, ig, fb, wa][i % 4], name: n, user: n.toLowerCase().replace(/[^a-z]/g, ''), tags: i % 3 ? ['lead'] : [], fields: {}, seen: (i + 2) * D * 0.9, since: (i + 2) * D, story: 'lead' }));

  const leadNode = (id) => lead?.nodes.find((n) => n.id === id);
  const first = (n) => n.split(' ')[0];

  for (const p of people) {
    const c = store.insert('contacts', {
      channelId: p.ch.id, externalId: 'demo-' + uid(), name: p.name, username: p.user, avatar: '', tags: p.tags, fields: p.fields,
      subscribed: true, paused: p.story === 'human', needsHuman: p.story === 'human', unread: p.unread || 0,
      createdAt: ago(p.since), lastSeenAt: ago(p.seen), lastInboundAt: ago(p.seen),
    });
    let t = ago(p.since);
    const step = (p.since - p.seen) / 8 || 60_000;
    const msg = (dir, text, extraFields = {}) => { store.insert('messages', { contactId: c.id, dir, text, at: t, source: dir === 'out' ? 'flow' : undefined, ...extraFields }); t += Math.max(20_000, step); };
    const ev = (type, nodeId, port) => store.insert('events', { type, flowId: lead?.id, nodeId, port, contactId: c.id, at: t });
    const buttons = (leadNode('m1')?.data.buttons || []).map((b, i) => ({ title: b.title, payload: `n:${lead?.id}:m1:${i}` }));

    const startIdx = store.all('messages').length;
    switch (p.story) {
      case 'lead':
        msg('in', '💬 Comentó: GUIA 🙌', { kind: 'comment' });
        msg('out', '💬 Respuesta pública: ¡Te lo mando por DM! 📩', { kind: 'comment_reply' });
        msg('out', `¡Hola ${first(p.name)}! 👋 Gracias por comentar. ¿Te mando la guía gratis?`, { kind: 'private_reply', buttons, flowId: lead?.id, nodeId: 'm1' }); ev('sent', 'm1');
        if (p.fields.email) {
          msg('in', 'Sí, ¡mándala!', { kind: 'postback' }); ev('click', 'm1', 'b0');
          msg('out', 'Genial 🙌 ¿A qué email te la envío?'); ev('sent', 'q1');
          msg('in', p.fields.email);
          msg('out', `¡Hecho! Aquí la tienes 👇 También te llegará a ${p.fields.email}.`, { buttons: [{ title: 'Abrir guía', url: 'https://example.com/guia' }] }); ev('sent', 'm2');
        }
        break;
      case 'nope':
        msg('in', '💬 Comentó: guia porfa', { kind: 'comment' });
        msg('out', '💬 Respuesta pública: Enviado 🙌', { kind: 'comment_reply' });
        msg('out', `¡Hola ${first(p.name)}! 👋 Gracias por comentar. ¿Te mando la guía gratis?`, { kind: 'private_reply', buttons }); ev('sent', 'm1');
        msg('in', 'Ahora no', { kind: 'postback' }); ev('click', 'm1', 'b1');
        msg('out', 'Sin problema 😊 Si cambias de idea, escribe GUIA cuando quieras.'); ev('sent', 'm3');
        break;
      case 'ref':
        msg('in', '🔗 Entró por enlace sorteo', { kind: 'referral' });
        msg('out', `¡Hola ${first(p.name)}! 👋 Gracias por comentar. ¿Te mando la guía gratis?`, { buttons }); ev('sent', 'm1');
        msg('in', 'Sí, ¡mándala!', { kind: 'postback' }); ev('click', 'm1', 'b0');
        msg('out', 'Genial 🙌 ¿A qué email te la envío?');
        msg('in', p.fields.email);
        msg('out', `¡Hecho! Aquí la tienes 👇 También te llegará a ${p.fields.email}.`, { buttons: [{ title: 'Abrir guía', url: 'https://example.com/guia' }] });
        msg('in', '¿Y el sorteo cuándo es? 😍');
        break;
      case 'welcome':
        msg('in', 'Hola! tenéis la chaqueta verde en talla S?');
        msg('out', `¡Hola ${first(p.name)}! Soy el asistente automático. ¿En qué te ayudo?`, { buttons: (welcome?.nodes.find((n) => n.id === 'm1')?.data.buttons || []).map((b, i) => ({ title: b.title, payload: `n:${welcome.id}:m1:${i}` })) });
        msg('in', 'Precios', { kind: 'postback' });
        msg('out', 'Nuestros planes empiezan en 19 €/mes. ¿Quieres la guía gratis? Escribe GUIA.');
        break;
      case 'human':
        msg('in', 'Hola, me ha llegado el pedido con una talla que no es 😕');
        msg('out', `¡Hola ${first(p.name)}! Siento mucho el lío. Te paso con una persona del equipo para cambiártelo cuanto antes.`, { source: 'ai' });
        msg('out', 'Te paso con una persona del equipo, en breve te responde 🙂');
        msg('in', 'Vale, gracias. El pedido es el #4821');
        msg('in', 'Necesitaría la M en vez de la S');
        break;
      case 'ai':
        msg('in', '↩️ Respondió a tu historia: ¿qué talla me pido? mido 1,65', { kind: 'story_reply' });
        msg('out', '¡Hola Sofía! 😊 Con 1,65 normalmente va bien la M. Si te gusta más holgado, la L. Aquí tienes la guía: lumen.example/tallas', { source: 'ai' });
        msg('in', 'Genial, ¿y los envíos a Canarias?');
        msg('out', 'Sí enviamos 🙌 A Canarias tarda 3-5 días. Y si no te queda bien, la devolución es gratis en 30 días.', { source: 'ai' });
        msg('in', 'Perfecto, gracias!!');
        msg('out', '¡A ti! Cualquier cosa me dices 💛', { source: 'ai' });
        break;
      case 'wa':
        msg('in', 'Buenas! ¿Ha salido ya mi pedido?');
        msg('out', 'Hola Lucía, sí: salió esta mañana. Te paso el seguimiento en un momento 🙂', { source: 'agent' });
        msg('out', 'Hola Lucía, tu pedido #4790 ya va de camino 🚚 Llegará en 24-48 h.', { kind: 'template', template: 'pedido_enviado', source: 'agent', buttons: [{ title: 'Gracias', payload: 'Gracias' }] });
        msg('in', 'Gracias', { kind: 'postback' });
        break;
      case 'tpl':
        msg('in', '¿Cuándo sacáis la colección de invierno?');
        msg('out', 'Muy pronto, ¡te avisamos! 😉', { source: 'agent' });
        t = ago(1 * D);
        msg('out', '¡Directo mañana! 🎥\n\nHola Elena, mañana a las 19 h presentamos la nueva colección en directo. ¿Te apuntas?\n\nResponde BAJA para no recibir avisos',
          { kind: 'template', template: 'aviso_directo', source: 'broadcast', buttons: [{ title: 'Me apunto', payload: 'Me apunto' }, { title: 'Ver la tienda', url: 'https://example.com' }] });
        break;
      case 'agent':
        msg('in', 'Hola, ¿hacéis factura para empresa?');
        msg('out', '¡Hola Raúl! Sí, claro. Pásame el CIF y la razón social y te la preparo.', { source: 'agent' });
        msg('in', 'B12345678 - Estudio Martín SL');
        msg('out', 'Perfecto, te la envío a raul@example.com hoy mismo 👍', { source: 'agent' });
        break;
    }
    // Reparte los mensajes entre el alta del contacto y su último mensaje (las difusiones conservan su fecha)
    const rows = store.all('messages').slice(startIdx).filter((m) => m.source !== 'broadcast');
    rows.forEach((m, i) => { m.at = Math.round(ago(p.since) + ((p.since - p.seen) * i) / Math.max(1, rows.length - 1)); });
  }
  // Las conversaciones se insertan por contacto: se ordenan por fecha para la bandeja y las estadísticas
  store.all('messages').sort((a, b) => a.at - b.at);
  store.all('events').sort((a, b) => a.at - b.at);

  // ---------- Difusiones ----------
  store.insert('broadcasts', { name: 'Directo nueva colección', status: 'sent', template: { channelId: wa.id, name: 'aviso_directo', language: 'es', components: wa.templates[0].components, vars: ['{{first_name}}', '19 h'] }, filter: { channelIds: [wa.id] }, sentAt: ago(1 * D), stats: { sent: 4, skipped: 0, failed: 0 }, createdAt: ago(1 * D) });
  store.insert('broadcasts', { name: 'Black Friday: aviso a leads', status: 'sent', text: 'Hola {{first_name}} 🖤 Este finde 30% en toda la tienda. ¿Te paso el código?', filter: { tagsAny: ['lead'] }, sentAt: ago(4 * D), stats: { sent: 6, skipped: 5, failed: 0 }, createdAt: ago(5 * D) });
  store.insert('broadcasts', { name: 'Recordatorio sorteo', status: 'scheduled', text: '¡Mañana anunciamos el ganador del sorteo, {{first_name}}! 🍀', filter: { tagsAny: ['sorteo'] }, scheduledAt: now + 2 * D, createdAt: ago(2 * H) });
  store.flush();
}
