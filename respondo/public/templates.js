// Plantillas de WhatsApp en el panel: leer sus partes, vista previa y campos para rellenar sus variables.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const varCount = (text = '') => {
  const nums = [...String(text).matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1]));
  return nums.length ? Math.max(...nums) : 0;
};

export function tplInfo(components = []) {
  const get = (type) => components.find((c) => c.type?.toUpperCase() === type);
  const header = get('HEADER'), body = get('BODY'), footer = get('FOOTER');
  return {
    header: header ? { format: header.format || 'TEXT', text: header.text || '', vars: varCount(header.text) } : null,
    body: body?.text || '',
    bodyVars: varCount(body?.text),
    footer: footer?.text || '',
    buttons: (get('BUTTONS')?.buttons || []).map((b, index) => ({ type: b.type, text: b.text, url: b.url, index })),
  };
}

export const fillVars = (text, values) =>
  String(text || '').replace(/\{\{\s*(\d+)\s*\}\}/g, (_, n) => values[Number(n) - 1] || `{{${n}}}`);

export const STATUS = {
  APPROVED: ['Aprobada', 'ok'], PENDING: ['En revisión', 'warn'], REJECTED: ['Rechazada', 'bad'],
  PAUSED: ['En pausa', 'warn'], DISABLED: ['Desactivada', 'bad'], IN_APPEAL: ['En apelación', 'warn'],
};
export const CATEGORY = { MARKETING: 'Marketing', UTILITY: 'Utilidad', AUTHENTICATION: 'Autenticación' };
export const LANGS = { es: 'Español', es_ES: 'Español (España)', es_MX: 'Español (México)', es_AR: 'Español (Argentina)', en: 'Inglés', en_US: 'Inglés (EE. UU.)', pt_BR: 'Portugués (Brasil)', ca: 'Catalán', fr: 'Francés', it: 'Italiano', de: 'Alemán' };
export const tplKey = (t) => `${t.channelId}|${t.name}|${t.language}`;

// Burbuja tipo WhatsApp con la plantilla rellenada (v = { vars, headerVar, headerMedia })
export function tplPreview(components, v = {}) {
  const i = tplInfo(components);
  const media = i.header && i.header.format !== 'TEXT';
  return `<div class="wa-bubble">
    ${media ? (v.headerMedia && i.header.format === 'IMAGE' ? `<img src="${esc(v.headerMedia)}" alt="">` : `<div class="wa-media">${{ IMAGE: '🖼 Imagen', VIDEO: '🎬 Vídeo', DOCUMENT: '📄 Documento' }[i.header.format] || i.header.format}</div>`) : ''}
    ${i.header?.format === 'TEXT' ? `<b>${esc(fillVars(i.header.text, [v.headerVar]))}</b>` : ''}
    <div>${esc(fillVars(i.body, v.vars || []))}</div>
    ${i.footer ? `<small>${esc(i.footer)}</small>` : ''}
    ${i.buttons.map((b) => `<span class="wa-btn">${b.type === 'URL' ? '↗ ' : '↩ '}${esc(b.text)}</span>`).join('')}
  </div>`;
}

// Campos para rellenar las variables. Atributos: data-th (encabezado), data-tm (archivo), data-tv="n" (cuerpo)
export function tplVarFields(components, v = {}) {
  const i = tplInfo(components);
  let html = '';
  if (i.header?.format === 'TEXT' && i.header.vars) {
    html += `<div class="field"><label>Encabezado {{1}}</label><input class="input" data-th value="${esc(v.headerVar || '')}" placeholder="ej. {{first_name}}"></div>`;
  }
  if (i.header && i.header.format !== 'TEXT') {
    html += `<div class="field"><label>Enlace ${i.header.format === 'IMAGE' ? 'de la imagen' : i.header.format === 'VIDEO' ? 'del vídeo' : 'del documento'}</label><input class="input" data-tm value="${esc(v.headerMedia || '')}" placeholder="https://…"></div>`;
  }
  for (let n = 1; n <= i.bodyVars; n++) {
    html += `<div class="field"><label>Variable {{${n}}}</label><input class="input" data-tv="${n - 1}" value="${esc(v.vars?.[n - 1] || '')}" placeholder="texto fijo o {{first_name}}, {{email}}…"></div>`;
  }
  return html || '<p class="small muted">Esta plantilla no tiene variables.</p>';
}

export function readVarFields(root) {
  const vars = [];
  root.querySelectorAll('[data-tv]').forEach((el) => { vars[Number(el.dataset.tv)] = el.value; });
  return { vars, headerVar: root.querySelector('[data-th]')?.value, headerMedia: root.querySelector('[data-tm]')?.value };
}

// Selector de plantillas aprobadas
export function tplSelect(templates, selected) {
  const ok = templates.filter((t) => t.status === 'APPROVED');
  return `<select class="input" data-tsel><option value="">— Elige una plantilla aprobada —</option>${ok.map((t) =>
    `<option value="${esc(tplKey(t))}" ${selected && tplKey(selected) === tplKey(t) ? 'selected' : ''}>${esc(t.name)} · ${esc(LANGS[t.language] || t.language)}${new Set(ok.map((x) => x.channelId)).size > 1 ? ' · ' + esc(t.channelName) : ''}</option>`).join('')}</select>
    ${ok.length ? '' : '<div class="hint">No hay plantillas aprobadas. Créalas en Plantillas (Meta tarda de minutos a un día en aprobarlas).</div>'}`;
}
