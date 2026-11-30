// Datos de ejemplo para el primer arranque: canal simulador y dos automatizaciones listas para probar.
import { uid } from './store.js';

export function seed(store) {
  if (store.all('channels').some((c) => c.type === 'sim')) return;
  store.insert('channels', { type: 'sim', name: 'Simulador', externalId: 'sim' });

  const leadFlow = {
    id: uid('f'),
    name: 'Guía gratis (comentario → DM)',
    nodes: [
      { id: 'start', type: 'start', x: 40, y: 160, data: {} },
      { id: 'm1', type: 'message', x: 300, y: 120, data: { text: '¡Hola {{first_name|crack}}! 👋 Gracias por comentar. ¿Te mando la guía gratis?', buttons: [{ title: 'Sí, ¡mándala!' }, { title: 'Ahora no' }] } },
      { id: 'q1', type: 'input', x: 620, y: 40, data: { text: 'Genial 🙌 ¿A qué email te la envío?', field: 'email', validate: 'email', retryText: 'Mmm, ese email no parece válido. ¿Lo revisas?' } },
      { id: 'a1', type: 'action', x: 920, y: 40, data: { actions: [{ type: 'add_tag', tag: 'lead' }] } },
      { id: 'm2', type: 'message', x: 1200, y: 40, data: { text: '¡Hecho! Aquí la tienes 👇 También te llegará a {{email}}.', buttons: [{ title: 'Abrir guía', url: 'https://example.com/guia' }] } },
      { id: 'm3', type: 'message', x: 620, y: 300, data: { text: 'Sin problema 😊 Si cambias de idea, escribe GUIA cuando quieras.' } },
    ],
    edges: [
      { from: 'start', port: 'out', to: 'm1' },
      { from: 'm1', port: 'b0', to: 'q1' },
      { from: 'm1', port: 'b1', to: 'm3' },
      { from: 'q1', port: 'out', to: 'a1' },
      { from: 'a1', port: 'out', to: 'm2' },
    ],
  };
  const welcomeFlow = {
    id: uid('f'),
    name: 'Bienvenida',
    nodes: [
      { id: 'start', type: 'start', x: 40, y: 140, data: {} },
      { id: 'm1', type: 'message', x: 300, y: 100, data: { text: '¡Hola {{first_name}}! Soy el asistente automático. ¿En qué te ayudo?', buttons: [{ title: 'Precios' }, { title: 'Hablar con alguien' }] } },
      { id: 'm2', type: 'message', x: 640, y: 20, data: { text: 'Nuestros planes empiezan en 19 €/mes. ¿Quieres la guía gratis? Escribe GUIA.' } },
      { id: 'a1', type: 'action', x: 640, y: 240, data: { actions: [{ type: 'add_tag', tag: 'quiere-humano' }, { type: 'pause' }] } },
      { id: 'm3', type: 'message', x: 920, y: 240, data: { text: 'Te paso con una persona del equipo, en breve te responde 🙂' } },
    ],
    edges: [
      { from: 'start', port: 'out', to: 'm1' },
      { from: 'm1', port: 'b0', to: 'm2' },
      { from: 'm1', port: 'b1', to: 'm3' },
      { from: 'm3', port: 'out', to: 'a1' },
    ],
  };
  store.insert('flows', leadFlow);
  store.insert('flows', welcomeFlow);

  store.insert('triggers', { name: 'Comentan «GUIA» en un post', type: 'comment', active: true, keywords: ['guia', 'guía'], match: 'contains', postIds: [], publicReplies: ['¡Te lo mando por DM! 📩', '¡Revisa tus mensajes! 😉', 'Enviado 🙌'], flowId: leadFlow.id, channels: [], runs: 0 });
  store.insert('triggers', { name: 'Palabra clave GUIA por DM', type: 'keyword', active: true, keywords: ['guia', 'guía'], match: 'contains', flowId: leadFlow.id, channels: [], runs: 0 });
  store.insert('triggers', { name: 'Mensaje de bienvenida', type: 'welcome', active: true, flowId: welcomeFlow.id, channels: [], runs: 0 });
  store.insert('triggers', { name: 'Respuesta por defecto', type: 'default', active: true, flowId: welcomeFlow.id, channels: [], runs: 0, cooldownHours: 12 });
}

// Flujo de ejemplo con IA (se añade una sola vez, también en instalaciones ya existentes)
export function seedAi(store) {
  if (store.settings.seededAi) return;
  store.settings.seededAi = true;
  const flow = store.insert('flows', {
    id: uid('f'),
    name: 'Asistente IA',
    nodes: [
      { id: 'start', type: 'start', x: 40, y: 140, data: {} },
      { id: 'ai1', type: 'ai', x: 300, y: 100, data: { instructions: 'Resuelve sus dudas sobre el negocio. Si muestra interés en comprar, invítale a dejar su email.', conversation: true, maxTurns: 10, fallbackText: '' } },
      { id: 'm1', type: 'message', x: 640, y: 220, data: { text: 'Te paso con una persona del equipo, en breve te responde 🙂' } },
      { id: 'a1', type: 'action', x: 940, y: 220, data: { actions: [{ type: 'add_tag', tag: 'quiere-humano' }, { type: 'pause' }] } },
    ],
    edges: [
      { from: 'start', port: 'out', to: 'ai1' },
      { from: 'ai1', port: 'human', to: 'm1' },
      { from: 'm1', port: 'out', to: 'a1' },
    ],
  });
  store.insert('triggers', { name: 'Asistente IA (responde lo que no encaje en otra automatización)', type: 'default', active: false, flowId: flow.id, channels: [], runs: 0, cooldownHours: 0 });
}
