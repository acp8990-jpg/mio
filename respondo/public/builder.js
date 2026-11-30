import { tplInfo, fillVars, tplSelect, tplVarFields, tplKey } from './templates.js';
// Constructor visual de flujos: lienzo con nodos arrastrables, conexiones entre salidas y entradas,
// zoom y desplazamiento, panel de edición del paso seleccionado y guardado automático.

const TYPES = {
  message: { name: 'Mensaje', ico: '💬', color: 'var(--n-message)', data: () => ({ text: '', buttons: [] }) },
  ai: { name: 'Respuesta IA', ico: '✨', color: 'var(--n-ai)', data: () => ({ instructions: '', conversation: true, maxTurns: 10, fallbackText: '' }) },
  template: { name: 'Plantilla WhatsApp', ico: '📋', color: 'var(--n-tpl)', data: () => ({ template: null }) },
  input: { name: 'Pregunta', ico: '❓', color: 'var(--n-input)', data: () => ({ text: '¿Me dejas tu email?', field: 'email', validate: 'email', retryText: '' }) },
  delay: { name: 'Esperar', ico: '⏱', color: 'var(--n-delay)', data: () => ({ amount: 5, unit: 'm' }) },
  condition: { name: 'Condición', ico: '🔀', color: 'var(--n-condition)', data: () => ({ kind: 'tag', op: 'has', tag: '' }) },
  action: { name: 'Acciones', ico: '⚙️', color: 'var(--n-action)', data: () => ({ actions: [{ type: 'add_tag', tag: '' }] }) },
  random: { name: 'Aleatorio A/B', ico: '🎲', color: 'var(--n-random)', data: () => ({ paths: [{ weight: 50 }, { weight: 50 }] }) },
  goto: { name: 'Ir a otro flujo', ico: '↪️', color: 'var(--n-goto)', data: () => ({ flowId: '' }) },
};
const UNITS = { s: 'segundos', m: 'minutos', h: 'horas', d: 'días' };
const VALID = { any: 'Cualquier texto', email: 'Email', phone: 'Teléfono', number: 'Número' };
const ACTIONS = {
  add_tag: 'Añadir etiqueta', remove_tag: 'Quitar etiqueta', set_field: 'Guardar en un campo', clear_field: 'Vaciar un campo',
  pause: 'Pasar a una persona (pausar bot)', subscribe: 'Suscribir', unsubscribe: 'Dar de baja', webhook: 'Enviar a un webhook (Zapier, Make…)',
};
const OPS = { eq: 'es igual a', neq: 'no es igual a', contains: 'contiene', set: 'tiene valor', unset: 'está vacío', gt: 'es mayor que', lt: 'es menor que' };
const NODE_W = 260;

export function openBuilder(flowId, { api, toast, modal, esc, confirmBox, openSimulator, onExit, isFree = () => false }) {
  let flow = null, stats = {}, triggers = [], flows = [], fields = [], templates = [];
  let sel = null; // { kind: 'node'|'edge', id | index }
  const view = { x: 0, y: 0, z: 1 };
  let saveTimer = null, dirty = false;

  const root = document.createElement('div');
  root.className = 'builder';
  root.innerHTML = `
    <div class="b-top">
      <button class="btn ghost icon" data-a="back" title="Volver">←</button>
      <input class="title" id="bTitle" aria-label="Nombre del flujo">
      <span class="saved" id="bSaved"></span>
      <span class="hide-m small muted" id="bTrig"></span>
      <button class="btn" data-a="test">▶ Probar</button>
    </div>
    <div class="b-body">
      <div class="canvas-wrap" id="wrap">
        <div class="palette" id="palette"><div class="ttl">Añadir paso</div>
          ${Object.entries(TYPES).map(([k, t]) => `<button data-add="${k}" title="${t.name}"><span class="ico" style="background:${t.color}">${t.ico}</span><span class="lbl">${t.name}</span>${isFree() && ['ai', 'template'].includes(k) ? '<span class="pro-tag">PRO</span>' : ''}</button>`).join('')}</div>
        <div class="zoombar"><button class="btn sm ghost icon" data-a="zout">−</button><span id="zl">100%</span><button class="btn sm ghost icon" data-a="zin">+</button><button class="btn sm ghost" data-a="fit">Encajar</button></div>
        <div class="canvas" id="canvas"></div>
      </div>
      <aside class="inspector hidden" id="ins"></aside>
    </div>`;
  document.body.append(root);
  const $ = (s) => root.querySelector(s);
  const wrap = $('#wrap'), canvas = $('#canvas'), ins = $('#ins');

  // ---------- Carga y guardado ----------
  (async () => {
    try {
      [flow, triggers, flows, fields, templates] = await Promise.all([api('GET', '/flows/' + flowId), api('GET', '/triggers'), api('GET', '/flows'), api('GET', '/fields'), api('GET', '/templates').catch(() => [])]);
    } catch (e) { toast(e.message, true); onExit(); return; }
    stats = flow.stats || {};
    triggers = triggers.filter((t) => t.flowId === flow.id);
    $('#bTitle').value = flow.name;
    $('#bTrig').textContent = triggers.length ? 'Se activa con: ' + triggers.map((t) => t.name).join(', ') : 'Ninguna automatización usa este flujo';
    render();
    fit();
  })();

  const save = () => {
    dirty = true;
    $('#bSaved').textContent = 'Guardando…';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 600);
  };
  async function flush() {
    clearTimeout(saveTimer);
    if (!dirty || !flow) return;
    dirty = false;
    try {
      await api('PUT', '/flows/' + flow.id, { name: flow.name, nodes: flow.nodes, edges: flow.edges });
      $('#bSaved') && ($('#bSaved').textContent = 'Guardado ✓');
    } catch (e) { dirty = true; $('#bSaved').textContent = 'Sin guardar'; toast(e.message, true); }
  }
  const onUnload = (e) => { if (dirty) { flush(); e.preventDefault(); } };
  window.addEventListener('beforeunload', onUnload);
  $('#bTitle').oninput = (e) => { flow.name = e.target.value || 'Sin nombre'; save(); };

  // ---------- Dibujo ----------
  const node = (id) => flow.nodes.find((n) => n.id === id);
  const edgeFrom = (id, port) => flow.edges.find((e) => e.from === id && (e.port || 'out') === port);
  const port = (id, p, cls = '') => `<span class="port ${edgeFrom(id, p) ? 'linked' : ''} ${cls}" data-node="${id}" data-port="${p}"></span>`;
  const preview = (t) => (t ? esc(t).replace(/\{\{([^}]+)\}\}/g, '<b style="color:var(--accent)">{{$1}}</b>') : '');

  function body(n) {
    const d = n.data || {};
    const st = stats[n.id] || {};
    switch (n.type) {
      case 'start':
        return `<div class="node-body">${triggers.length ? triggers.map((t) => `<div class="trg">⚡ ${esc(t.name)}</div>`).join('') : '<div class="small muted">Elige en Automatizaciones qué lo pone en marcha.</div>'}</div>
          <div class="port-row">Empezar${port(n.id, 'out')}</div>`;
      case 'message':
        return `<div class="node-body">${d.image ? `<img src="${esc(d.image)}" alt="">` : ''}
          <div class="txt ${d.text ? '' : 'empty'}">${d.text ? preview(d.text) : 'Escribe el mensaje…'}</div>
          ${(d.buttons || []).map((b, i) => `<div class="nbtn">${b.url ? '↗ ' : ''}${esc(b.title || 'Botón')}${!b.url && st.clicks?.['b' + i] ? `<span class="cnt">${st.clicks['b' + i]} clics</span>` : ''}${b.url ? '' : port(n.id, 'b' + i)}</div>`).join('')}</div>
          <div class="port-row">Después${port(n.id, 'out')}</div>`;
      case 'template': {
        const t = d.template;
        if (!t) return '<div class="node-body"><div class="txt empty">Elige una plantilla aprobada</div></div><div class="port-row">Después' + port(n.id, 'out') + '</div>';
        const i = tplInfo(t.components);
        return `<div class="node-body"><div class="line small"><b>${esc(t.name)}</b> · solo WhatsApp</div>
          <div class="txt">${preview(fillVars(i.body, t.vars || []))}</div>
          ${i.buttons.map((b) => `<div class="nbtn">${b.type === 'URL' ? '↗ ' : ''}${esc(b.text)}${b.type === 'QUICK_REPLY' && st.clicks?.['b' + b.index] ? `<span class="cnt">${st.clicks['b' + b.index]} clics</span>` : ''}${b.type === 'QUICK_REPLY' ? port(n.id, 'b' + b.index) : ''}</div>`).join('')}</div>
          <div class="port-row">Después${port(n.id, 'out')}</div>`;
      }
      case 'ai':
        return `<div class="node-body"><div class="txt ${d.instructions ? '' : 'empty'}">${d.instructions ? esc(d.instructions) : 'Responde con la información de tu negocio'}</div>
          <div class="line small">${d.conversation ? `Sigue conversando (hasta ${esc(d.maxTurns || 10)} mensajes)` : 'Responde una vez'}</div></div>
          <div class="port-row">Al terminar${port(n.id, 'out')}</div><div class="port-row no">Necesita una persona${port(n.id, 'human')}</div>`;
      case 'input':
        return `<div class="node-body"><div class="txt">${preview(d.text)}</div>
          <div class="line small">Guarda la respuesta en <b>${esc(d.field || '—')}</b> · ${VALID[d.validate] || ''}</div></div>
          <div class="port-row">Al responder${port(n.id, 'out')}</div>`;
      case 'delay':
        return `<div class="node-body"><div class="line">Espera <b>${esc(d.amount)} ${UNITS[d.unit]}</b> y sigue</div></div><div class="port-row">Después${port(n.id, 'out')}</div>`;
      case 'condition': {
        const txt = d.kind === 'tag' ? `${d.op === 'not' ? 'No tiene' : 'Tiene'} la etiqueta <b>${esc(d.tag || '—')}</b>`
          : d.kind === 'subscribed' ? 'Está suscrito' : d.kind === 'window' ? 'Escribió en las últimas 24 h'
          : `<b>${esc(d.field || '—')}</b> ${OPS[d.op] || ''} ${['set', 'unset'].includes(d.op) ? '' : '<b>' + esc(d.value ?? '') + '</b>'}`;
        return `<div class="node-body"><div class="line">${txt}</div></div>
          <div class="port-row yes">Sí${port(n.id, 'yes')}</div><div class="port-row no">No${port(n.id, 'no')}</div>`;
      }
      case 'action':
        return `<div class="node-body">${(d.actions || []).map((a) => `<div class="line">• ${ACTIONS[a.type] || a.type}${a.tag ? ': <b>' + esc(a.tag) + '</b>' : ''}${a.field ? ': <b>' + esc(a.field) + '</b>' : ''}${a.type === 'set_field' ? ' = ' + esc(a.value || '') : ''}</div>`).join('') || '<div class="small muted">Sin acciones</div>'}</div>
          <div class="port-row">Después${port(n.id, 'out')}</div>`;
      case 'random': {
        const total = (d.paths || []).reduce((t, p) => t + (Number(p.weight) || 0), 0) || 1;
        return `<div class="node-body small muted">Reparte a la gente al azar</div>${(d.paths || []).map((p, i) => `<div class="port-row">Camino ${'ABCDE'[i]} · ${Math.round((Number(p.weight) || 0) / total * 100)}%${port(n.id, 'p' + i)}</div>`).join('')}`;
      }
      case 'goto':
        return `<div class="node-body"><div class="line">Continúa en <b>${esc(flows.find((f) => f.id === d.flowId)?.name || '— elige un flujo —')}</b></div></div>`;
    }
    return '';
  }

  function render() {
    if (!flow) return;
    const html = flow.nodes.map((n) => {
      const t = TYPES[n.type];
      const st = stats[n.id];
      const meta = n.type === 'message' && st?.sent ? `${st.sent} env.` : n.type !== 'start' && st?.passed ? `${st.passed}` : '';
      return `<div class="node ${n.type === 'start' ? 'start' : ''} ${sel?.kind === 'node' && sel.id === n.id ? 'sel' : ''}" data-id="${n.id}" style="left:${n.x}px;top:${n.y}px">
        ${n.type === 'start' ? '' : '<span class="port-in"></span>'}
        <div class="node-head"><span class="ico" style="background:${n.type === 'start' ? 'var(--ok)' : t.color}">${n.type === 'start' ? '⚡' : t.ico}</span>
          <b>${n.type === 'start' ? 'Inicio' : esc(n.data?.label || t.name)}</b>${meta ? `<span class="st">${meta}</span>` : ''}</div>${body(n)}</div>`;
    }).join('');
    canvas.innerHTML = `<svg class="edges" width="1" height="1" id="edges"></svg>${html}`;
    applyView();
    drawEdges();
  }

  const toCanvas = (cx, cy) => {
    const r = wrap.getBoundingClientRect();
    return { x: (cx - r.left - view.x) / view.z, y: (cy - r.top - view.y) / view.z };
  };
  function portPos(id, p) {
    const el = canvas.querySelector(`.port[data-node="${id}"][data-port="${p}"]`);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return toCanvas(r.left + r.width / 2, r.top + r.height / 2);
  }
  const inPos = (id) => { const n = node(id); return n && { x: n.x, y: n.y + 25 }; };
  const curve = (a, b) => {
    const dx = Math.max(50, Math.abs(b.x - a.x) / 2);
    return `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`;
  };
  function drawEdges(temp) {
    const svg = canvas.querySelector('#edges');
    if (!svg) return;
    svg.innerHTML = flow.edges.map((e, i) => {
      const a = portPos(e.from, e.port || 'out'), b = inPos(e.to);
      if (!a || !b) return '';
      const d = curve(a, b);
      const on = sel?.kind === 'edge' && sel.index === i;
      return `<path d="${d}" class="${on ? 'sel' : ''}"/><path d="${d}" class="hit" data-edge="${i}"/><circle cx="${b.x}" cy="${b.y}" r="4" fill="${on ? 'var(--accent)' : 'var(--ink-3)'}"/>`;
    }).join('') + (temp ? `<path d="${curve(temp.a, temp.b)}" class="temp"/>` : '');
  }
  function applyView() {
    canvas.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.z})`;
    $('#zl').textContent = Math.round(view.z * 100) + '%';
  }
  function zoomAt(z, cx, cy) {
    const r = wrap.getBoundingClientRect();
    const px = cx ?? r.left + r.width / 2, py = cy ?? r.top + r.height / 2;
    const before = toCanvas(px, py);
    view.z = Math.min(1.8, Math.max(0.25, z));
    view.x = px - r.left - before.x * view.z;
    view.y = py - r.top - before.y * view.z;
    applyView();
  }
  function fit() {
    if (!flow?.nodes.length) return;
    const r = wrap.getBoundingClientRect();
    const xs = flow.nodes.map((n) => n.x), ys = flow.nodes.map((n) => n.y);
    const minX = Math.min(...xs), minY = Math.min(...ys), maxX = Math.max(...xs) + NODE_W, maxY = Math.max(...ys) + 220;
    const padL = r.width > 700 ? 200 : 20;
    view.z = Math.min(1, Math.max(0.3, Math.min((r.width - padL - 40) / (maxX - minX), (r.height - 60) / (maxY - minY))));
    view.x = padL + (r.width - padL - (maxX - minX) * view.z) / 2 - minX * view.z;
    view.y = 30 + Math.max(0, (r.height - 60 - (maxY - minY) * view.z) / 2) - minY * view.z;
    applyView();
    drawEdges();
  }

  // ---------- Edición ----------
  const newId = () => 'n' + Math.random().toString(36).slice(2, 9);
  function addNode(type, at, from) {
    const pos = at || (() => {
      const r = wrap.getBoundingClientRect();
      const c = toCanvas(r.left + r.width / 2, r.top + r.height / 2);
      return { x: c.x - NODE_W / 2 + (Math.random() * 40 - 20), y: c.y - 60 + (Math.random() * 40 - 20) };
    })();
    const n = { id: newId(), type, x: Math.round(pos.x), y: Math.round(pos.y), data: TYPES[type].data() };
    flow.nodes.push(n);
    if (from) connect(from.node, from.port, n.id);
    select({ kind: 'node', id: n.id });
    reveal(n);
    save();
  }
  // Si el paso nuevo queda fuera de la vista (o bajo el panel lateral), desplaza el lienzo hasta él
  function reveal(n) {
    const r = wrap.getBoundingClientRect();
    const visibleW = r.width; // el panel lateral ya ocupa su propia columna
    const sx = view.x + n.x * view.z, sy = view.y + n.y * view.z;
    const w = NODE_W * view.z;
    if (sx + w > visibleW - 30) view.x -= sx + w - visibleW + 60;
    if (sx < 20) view.x += 20 - sx;
    if (sy > r.height - 120) view.y -= sy - r.height + 200;
    if (sy < 20) view.y += 20 - sy;
    applyView(); drawEdges();
  }
  function connect(fromId, p, toId) {
    if (fromId === toId || node(toId)?.type === 'start') return;
    flow.edges = flow.edges.filter((e) => !(e.from === fromId && (e.port || 'out') === p));
    flow.edges.push({ from: fromId, port: p, to: toId });
    save();
  }
  function removeNode(id) {
    if (node(id)?.type === 'start') return toast('El inicio no se puede borrar', true);
    flow.nodes = flow.nodes.filter((n) => n.id !== id);
    flow.edges = flow.edges.filter((e) => e.from !== id && e.to !== id);
    select(null); save();
  }
  function duplicateNode(id) {
    const n = node(id);
    const c = { ...structuredClone(n), id: newId(), x: n.x + 40, y: n.y + 40 };
    flow.nodes.push(c);
    select({ kind: 'node', id: c.id }); save();
  }
  // Al quitar el botón/camino i, las conexiones de los siguientes se renumeran
  function shiftPorts(id, prefix, removed) {
    flow.edges = flow.edges.filter((e) => !(e.from === id && e.port === prefix + removed)).map((e) => {
      if (e.from !== id || !e.port?.startsWith(prefix)) return e;
      const i = Number(e.port.slice(prefix.length));
      return i > removed ? { ...e, port: prefix + (i - 1) } : e;
    });
  }
  function select(s) {
    sel = s;
    render();
    inspector();
  }

  // ---------- Panel lateral ----------
  const vars = () => `<div class="var-hint">Variables: ${['first_name', 'name', 'username', ...fields].map((f) => `<code data-var="${esc(f)}">{{${esc(f)}}}</code>`).join(' ')}<br>Valor por defecto si está vacío: <code>{{first_name|amigo}}</code></div>`;
  const fieldList = () => `<datalist id="fieldsDl">${fields.map((f) => `<option value="${esc(f)}">`).join('')}</datalist>`;

  function inspector() {
    if (!sel) { ins.classList.add('hidden'); return; }
    ins.classList.remove('hidden');
    if (sel.kind === 'edge') {
      ins.innerHTML = `<div class="ins-head"><h2>Conexión</h2><button class="btn ghost icon" data-a="close">✕</button></div>
        <div class="ins-body"><p class="muted" style="margin-top:0">Une un paso con el siguiente.</p><button class="btn danger" data-a="delEdge">Borrar conexión</button></div>`;
      return;
    }
    const n = node(sel.id);
    if (!n) return;
    const d = n.data;
    const t = TYPES[n.type];
    let html = '';
    if (n.type === 'start') {
      html = `<p class="muted" style="margin-top:0">Aquí empieza el flujo. Lo ponen en marcha estas automatizaciones:</p>
        ${triggers.map((x) => `<div class="btn-edit">⚡ ${esc(x.name)}</div>`).join('') || '<p>Ninguna todavía.</p>'}
        <a class="btn" href="#/automatizaciones">Ir a Automatizaciones</a>`;
    } else {
      html += `<div class="field"><label>Nombre del paso (opcional)</label><input class="input" data-k="label" value="${esc(d.label || '')}" placeholder="${t.name}"></div>`;
      if (n.type === 'message') {
        html += `<div class="field"><label>Texto</label><textarea class="input" data-k="text" maxlength="1000" rows="5" placeholder="Hola {{first_name}} 👋">${esc(d.text)}</textarea></div>${vars()}
          <div class="field"><label>Imagen (URL, opcional)</label><input class="input" data-k="image" value="${esc(d.image || '')}" placeholder="https://…/foto.jpg"></div>
          <div class="label" style="margin-bottom:8px">Botones <span class="muted small">(máx. 3)</span></div>
          ${(d.buttons || []).map((b, i) => `<div class="btn-edit">
            <div class="row" style="margin-bottom:6px"><input class="input grow" data-btn="${i}" data-bk="title" value="${esc(b.title)}" placeholder="Texto del botón" maxlength="20">
              <button class="btn sm ghost icon danger" data-delbtn="${i}" title="Quitar">✕</button></div>
            <select class="input" data-btn="${i}" data-bk="kind"><option value="next" ${b.url === undefined ? 'selected' : ''}>Lleva a otro paso</option><option value="url" ${b.url !== undefined ? 'selected' : ''}>Abre un enlace</option></select>
            ${b.url !== undefined ? `<input class="input" style="margin-top:6px" data-btn="${i}" data-bk="url" value="${esc(b.url)}" placeholder="https://…">` : '<div class="small muted" style="margin-top:6px">Arrastra el punto del botón hasta el paso siguiente.</div>'}
          </div>`).join('')}
          ${(d.buttons || []).length < 3 ? '<button class="btn sm" data-a="addBtn">＋ Botón</button>' : ''}
          <label class="row small" style="margin-top:14px"><input type="checkbox" data-k="typing" ${d.typing ? 'checked' : ''}> Pausa breve antes del siguiente mensaje (parece más humano)</label>
          <p class="small muted">Instagram/Messenger: máx. 640 caracteres con botones y 20 por botón. En comentarios, este primer mensaje va como respuesta privada.</p>`;
      } else if (n.type === 'template') {
        html += `<div class="field"><label>Plantilla</label>${tplSelect(templates, d.template)}</div>
          ${d.template ? `<div id="tplFields">${tplVarFields(d.template.components, d.template)}</div>` : ''}${vars()}
          <p class="small muted">Se envía aunque la persona lleve más de 24 h sin escribirte (ideal tras una espera larga). En Instagram y Messenger este paso se salta. Une los botones de respuesta rápida con el paso siguiente como en un mensaje.</p>`;
      } else if (n.type === 'ai') {
        html += `<div class="field"><label>Indicaciones para este paso (opcional)</label><textarea class="input" data-k="instructions" rows="4" placeholder="ej. Ayúdale a elegir talla y, si le interesa, pídele el email">${esc(d.instructions || '')}</textarea>
            <div class="hint">La información de tu negocio, el tono y la clave se configuran en Canales y ajustes → Respuestas con IA.</div></div>
          <label class="row small" style="margin-bottom:12px"><input type="checkbox" data-k="conversation" data-rerender ${d.conversation ? 'checked' : ''}> Seguir conversando: cada mensaje nuevo lo responde la IA</label>
          ${d.conversation ? `<div class="field"><label>Máximo de respuestas seguidas</label><input class="input" type="number" min="1" max="50" data-k="maxTurns" value="${esc(d.maxTurns || 10)}" style="width:100px"><div class="hint">Al llegar al máximo, o cuando la persona ya tiene lo que buscaba, sigue por «Al terminar». Una palabra clave de otra automatización también corta la conversación.</div></div>` : ''}
          <div class="field"><label>Si la IA falla, enviar</label><input class="input" data-k="fallbackText" value="${esc(d.fallbackText || '')}" placeholder="(nada; pasa directamente a una persona)"></div>
          <p class="small muted">Cuando no sabe algo, la persona pide hablar con alguien o está molesta, sigue por «Necesita una persona». Si esa salida no está conectada, el bot se pausa solo para que respondas tú.</p>`;
      } else if (n.type === 'input') {
        html += `<div class="field"><label>Pregunta</label><textarea class="input" data-k="text" rows="3">${esc(d.text)}</textarea></div>${vars()}
          <div class="field"><label>Guardar la respuesta en el campo</label><input class="input" data-k="field" list="fieldsDl" value="${esc(d.field || '')}">${fieldList()}</div>
          <div class="field"><label>Tipo de respuesta</label><select class="input" data-k="validate">${Object.entries(VALID).map(([k, v]) => `<option value="${k}" ${d.validate === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
          <div class="field"><label>Si no es válida, responder</label><input class="input" data-k="retryText" value="${esc(d.retryText || '')}" placeholder="Eso no parece válido, ¿lo intentas otra vez?"></div>`;
      } else if (n.type === 'delay') {
        html += `<div class="field"><label>Esperar</label><div class="row"><input class="input" type="number" min="1" data-k="amount" value="${esc(d.amount)}" style="width:100px">
          <select class="input grow" data-k="unit">${Object.entries(UNITS).map(([k, v]) => `<option value="${k}" ${d.unit === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
          <div class="hint">Recuerda: pasadas 24 h desde su último mensaje, Meta no deja escribirle.</div></div>`;
      } else if (n.type === 'condition') {
        html += `<div class="field"><label>Comprobar</label><select class="input" data-k="kind" data-rerender>
            <option value="tag" ${d.kind === 'tag' ? 'selected' : ''}>Una etiqueta</option><option value="field" ${d.kind === 'field' ? 'selected' : ''}>Un campo</option>
            <option value="subscribed" ${d.kind === 'subscribed' ? 'selected' : ''}>Si está suscrito</option><option value="window" ${d.kind === 'window' ? 'selected' : ''}>Si escribió en las últimas 24 h</option></select></div>`;
        if (d.kind === 'tag') {
          html += `<div class="row"><select class="input" data-k="op" style="width:auto"><option value="has" ${d.op !== 'not' ? 'selected' : ''}>Tiene</option><option value="not" ${d.op === 'not' ? 'selected' : ''}>No tiene</option></select>
            <input class="input grow" data-k="tag" value="${esc(d.tag || '')}" placeholder="etiqueta"></div>`;
        } else if (d.kind === 'field') {
          html += `<div class="field"><label>Campo</label><input class="input" data-k="field" list="fieldsDl" value="${esc(d.field || '')}">${fieldList()}</div>
            <div class="field"><select class="input" data-k="op" data-rerender>${Object.entries(OPS).map(([k, v]) => `<option value="${k}" ${(d.op || 'eq') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
            ${['set', 'unset'].includes(d.op) ? '' : `<div class="field"><input class="input" data-k="value" value="${esc(d.value ?? '')}" placeholder="valor"></div>`}`;
        }
      } else if (n.type === 'action') {
        html += (d.actions || []).map((a, i) => `<div class="act-row"><select class="input" data-act="${i}" data-ak="type">${Object.entries(ACTIONS).map(([k, v]) => `<option value="${k}" ${a.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
          <button class="btn sm ghost icon danger" data-delact="${i}">✕</button>
          ${['add_tag', 'remove_tag'].includes(a.type) ? `<input class="input" style="grid-column:1/-1" data-act="${i}" data-ak="tag" value="${esc(a.tag || '')}" placeholder="etiqueta">` : ''}
          ${['set_field', 'clear_field'].includes(a.type) ? `<input class="input" style="grid-column:1/-1" data-act="${i}" data-ak="field" list="fieldsDl" value="${esc(a.field || '')}" placeholder="campo">` : ''}
          ${a.type === 'set_field' ? `<input class="input" style="grid-column:1/-1" data-act="${i}" data-ak="value" value="${esc(a.value || '')}" placeholder="valor (admite {{variables}})">` : ''}
          ${a.type === 'webhook' ? `<input class="input" style="grid-column:1/-1" data-act="${i}" data-ak="url" value="${esc(a.url || '')}" placeholder="https://hooks.zapier.com/…">
            <input class="input" style="grid-column:1/-1" data-act="${i}" data-ak="field" value="${esc(a.field || '')}" placeholder="guardar respuesta en campo (opcional)">` : ''}
          </div>`).join('') + fieldList() + '<button class="btn sm" data-a="addAct">＋ Acción</button>';
      } else if (n.type === 'random') {
        html += (d.paths || []).map((p, i) => `<div class="row" style="margin-bottom:8px"><b style="width:80px">Camino ${'ABCDE'[i]}</b><input class="input" type="number" min="0" data-path="${i}" value="${esc(p.weight)}" style="width:90px"><span class="muted">peso</span>
          ${d.paths.length > 2 ? `<button class="btn sm ghost icon danger" data-delpath="${i}">✕</button>` : ''}</div>`).join('') + (d.paths.length < 5 ? '<button class="btn sm" data-a="addPath">＋ Camino</button>' : '')
          + '<p class="small muted">Útil para probar dos mensajes y quedarte con el que mejor funciona.</p>';
      } else if (n.type === 'goto') {
        html += `<div class="field"><label>Flujo</label><select class="input" data-k="flowId" data-rerender><option value="">— Elige —</option>${flows.filter((f) => f.id !== flow.id).map((f) => `<option value="${f.id}" ${d.flowId === f.id ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select></div>`;
      }
      html += `<div class="row" style="margin-top:20px;border-top:1px solid var(--line);padding-top:14px"><button class="btn sm" data-a="dup">Duplicar</button><button class="btn sm danger" data-a="delNode">Borrar paso</button></div>`;
    }
    ins.innerHTML = `<div class="ins-head"><span class="ico" style="width:26px;height:26px;border-radius:7px;display:grid;place-items:center;color:#fff;background:${n.type === 'start' ? 'var(--ok)' : t.color}">${n.type === 'start' ? '⚡' : t.ico}</span>
      <h2>${n.type === 'start' ? 'Inicio' : t.name}</h2><button class="btn ghost icon" data-a="close">✕</button></div><div class="ins-body">${html}</div>`;
  }

  ins.addEventListener('input', (e) => {
    const n = sel?.kind === 'node' && node(sel.id);
    if (!n) return;
    const el = e.target;
    const val = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value;
    if (el.dataset.k) n.data[el.dataset.k] = val;
    else if (el.dataset.btn) {
      const b = n.data.buttons[Number(el.dataset.btn)];
      if (el.dataset.bk === 'kind') {
        if (val === 'url') { b.url = b.url || 'https://'; shiftPortsKeep(n.id, Number(el.dataset.btn)); } else delete b.url;
        inspector();
      } else b[el.dataset.bk] = val;
    } else if (el.dataset.act) n.data.actions[Number(el.dataset.act)][el.dataset.ak] = val;
    else if (el.dataset.path) n.data.paths[Number(el.dataset.path)].weight = val;
    else if (el.matches('[data-tsel]')) {
      const t = templates.find((x) => tplKey(x) === val);
      n.data.template = t ? { channelId: t.channelId, name: t.name, language: t.language, components: t.components, vars: [], headerVar: '', headerMedia: '' } : null;
      flow.edges = flow.edges.filter((e) => !(e.from === n.id && e.port?.startsWith('b')));
      inspector();
    } else if (el.dataset.tv !== undefined) (n.data.template.vars ||= [])[Number(el.dataset.tv)] = val;
    else if (el.dataset.th !== undefined) n.data.template.headerVar = val;
    else if (el.dataset.tm !== undefined) n.data.template.headerMedia = val;
    else return;
    if (el.dataset.rerender !== undefined || el.dataset.ak === 'type') inspector();
    render(); save();
  });
  // Un botón que pasa a ser enlace deja de tener salida
  function shiftPortsKeep(id, i) { flow.edges = flow.edges.filter((e) => !(e.from === id && e.port === 'b' + i)); }

  let lastField = null;
  ins.addEventListener('focusin', (e) => { if (e.target.matches('textarea, input:not([type]), input[type=text]')) lastField = e.target; });
  ins.addEventListener('click', async (e) => {
    const v = e.target.closest('[data-var]');
    if (v) {
      const ta = (lastField?.isConnected && lastField) || ins.querySelector('textarea[data-k]');
      if (ta) {
        const s = ta.selectionStart ?? ta.value.length;
        ta.value = ta.value.slice(0, s) + `{{${v.dataset.var}}}` + ta.value.slice(ta.selectionEnd ?? s);
        ta.dispatchEvent(new Event('input', { bubbles: true })); ta.focus();
      }
      return;
    }
    const n = sel?.kind === 'node' && node(sel.id);
    const b = e.target.closest('[data-a], [data-delbtn], [data-delact], [data-delpath]');
    if (!b) return;
    const a = b.dataset.a;
    if (a === 'close') return select(null);
    if (a === 'delEdge') { flow.edges.splice(sel.index, 1); select(null); save(); return; }
    if (!n) return;
    if (a === 'addBtn') n.data.buttons.push({ title: 'Opción ' + (n.data.buttons.length + 1) });
    else if (a === 'addAct') n.data.actions.push({ type: 'add_tag', tag: '' });
    else if (a === 'addPath') n.data.paths.push({ weight: 50 });
    else if (a === 'dup') return duplicateNode(n.id);
    else if (a === 'delNode') { if (await confirmBox('¿Borrar este paso?')) removeNode(n.id); return; }
    else if (b.dataset.delbtn) { const i = Number(b.dataset.delbtn); n.data.buttons.splice(i, 1); shiftPorts(n.id, 'b', i); }
    else if (b.dataset.delact) n.data.actions.splice(Number(b.dataset.delact), 1);
    else if (b.dataset.delpath) { const i = Number(b.dataset.delpath); n.data.paths.splice(i, 1); shiftPorts(n.id, 'p', i); }
    inspector(); render(); save();
  });

  // ---------- Ratón y táctil ----------
  let drag = null;
  wrap.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('.palette, .zoombar, .add-menu')) return;
    closeAddMenu();
    const p = e.target.closest('.port');
    const nEl = e.target.closest('.node');
    const edge = e.target.closest('[data-edge]');
    if (p) {
      drag = { kind: 'link', node: p.dataset.node, port: p.dataset.port, a: portPos(p.dataset.node, p.dataset.port) };
    } else if (nEl) {
      const n = node(nEl.dataset.id);
      drag = { kind: 'node', n, el: nEl, sx: e.clientX, sy: e.clientY, ox: n.x, oy: n.y, moved: false };
    } else if (edge) {
      select({ kind: 'edge', index: Number(edge.dataset.edge) });
      return;
    } else {
      drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y, moved: false };
      wrap.classList.add('panning');
    }
    wrap.setPointerCapture(e.pointerId);
  });
  wrap.addEventListener('pointermove', (e) => {
    if (!drag) return;
    if (drag.kind === 'pan') {
      view.x = drag.ox + e.clientX - drag.sx; view.y = drag.oy + e.clientY - drag.sy;
      if (Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) > 4) drag.moved = true;
      applyView();
    } else if (drag.kind === 'node') {
      const dx = (e.clientX - drag.sx) / view.z, dy = (e.clientY - drag.sy) / view.z;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      drag.n.x = Math.round(drag.ox + dx); drag.n.y = Math.round(drag.oy + dy);
      drag.el.style.left = drag.n.x + 'px'; drag.el.style.top = drag.n.y + 'px';
      drawEdges();
    } else if (drag.kind === 'link') {
      drawEdges({ a: drag.a, b: toCanvas(e.clientX, e.clientY) });
      canvas.querySelectorAll('.node.drop').forEach((x) => x.classList.remove('drop'));
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest('.node');
      if (over && over.dataset.id !== drag.node) over.classList.add('drop');
    }
  });
  wrap.addEventListener('pointerup', (e) => {
    if (!drag) return;
    const d = drag; drag = null;
    wrap.classList.remove('panning');
    if (d.kind === 'pan' && !d.moved) select(null);
    else if (d.kind === 'node') { if (d.moved) save(); if (!d.moved || sel?.id !== d.n.id) select({ kind: 'node', id: d.n.id }); }
    else if (d.kind === 'link') {
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest('.node');
      if (over && over.dataset.id !== d.node) { connect(d.node, d.port, over.dataset.id); render(); }
      else if (!over) openAddMenu(e.clientX, e.clientY, { node: d.node, port: d.port });
      else drawEdges();
    }
  });
  wrap.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey || !e.deltaX && Math.abs(e.deltaY) >= 50 && !e.shiftKey && e.deltaMode !== 0) {
      zoomAt(view.z * Math.exp(-e.deltaY * 0.0025), e.clientX, e.clientY);
    } else if (e.shiftKey || e.deltaX || Math.abs(e.deltaY) < 50) {
      view.x -= e.deltaX; view.y -= e.deltaY; applyView();
    } else {
      zoomAt(view.z * Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
    }
  }, { passive: false });

  // Soltar una conexión en el vacío: menú para crear ahí el siguiente paso
  let addMenu = null;
  function openAddMenu(cx, cy, from) {
    const r = wrap.getBoundingClientRect();
    addMenu = document.createElement('div');
    addMenu.className = 'palette add-menu';
    addMenu.style.left = Math.min(cx - r.left, r.width - 200) + 'px';
    addMenu.style.top = Math.min(cy - r.top, r.height - 300) + 'px';
    addMenu.innerHTML = '<div class="ttl">Siguiente paso</div>' + Object.entries(TYPES).map(([k, t]) => `<button data-new="${k}"><span class="ico" style="background:${t.color}">${t.ico}</span><span>${t.name}</span></button>`).join('');
    wrap.append(addMenu);
    const at = toCanvas(cx, cy);
    addMenu.onclick = (e) => {
      const b = e.target.closest('[data-new]');
      if (!b) return;
      closeAddMenu();
      addNode(b.dataset.new, { x: at.x + 20, y: at.y - 25 }, from);
    };
    drawEdges();
  }
  function closeAddMenu() { addMenu?.remove(); addMenu = null; }

  root.addEventListener('click', (e) => {
    const add = e.target.closest('[data-add]');
    if (add) {
      const from = sel?.kind === 'node' && node(sel.id);
      const free = from && from.type !== 'goto' && !edgeFrom(from.id, 'out') && ['start', 'message', 'input', 'delay', 'action', 'ai', 'template'].includes(from.type);
      addNode(add.dataset.add, free ? { x: from.x + 340, y: from.y } : null, free ? { node: from.id, port: 'out' } : null);
      return;
    }
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'back') { close(); onExit(); }
    else if (a === 'test') { flush(); openSimulator(); toast(triggers.length ? `Escribe lo que active «${triggers[0].name}»` : 'Este flujo no tiene automatización: créala para probarlo'); }
    else if (a === 'zin') zoomAt(view.z * 1.2);
    else if (a === 'zout') zoomAt(view.z / 1.2);
    else if (a === 'fit') fit();
  });

  const onKey = (e) => {
    if (e.target.closest('input, textarea, select, [contenteditable]')) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && sel) {
      e.preventDefault();
      if (sel.kind === 'edge') { flow.edges.splice(sel.index, 1); select(null); save(); } else removeNode(sel.id);
    } else if (e.key === 'Escape') { closeAddMenu(); select(null); }
    else if ((e.ctrlKey || e.metaKey) && e.key === 'd' && sel?.kind === 'node') { e.preventDefault(); duplicateNode(sel.id); }
  };
  document.addEventListener('keydown', onKey);
  const onResize = () => drawEdges();
  window.addEventListener('resize', onResize);

  function close() {
    flush();
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('beforeunload', onUnload);
    root.remove();
  }
  return close;
}
