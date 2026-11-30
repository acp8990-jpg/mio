// Utilidades de plantillas de WhatsApp: leer sus partes, rellenar variables y preparar las de nueva creación.

const varCount = (text = '') => {
  const nums = [...String(text).matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1]));
  return nums.length ? Math.max(...nums) : 0;
};

// components de Meta → partes con nombre
export function tplInfo(components = []) {
  const get = (type) => components.find((c) => c.type?.toUpperCase() === type);
  const header = get('HEADER');
  const body = get('BODY');
  const footer = get('FOOTER');
  const buttons = (get('BUTTONS')?.buttons || []).map((b, index) => ({ type: b.type, text: b.text, url: b.url, index }));
  return {
    header: header ? { format: header.format || 'TEXT', text: header.text || '', vars: varCount(header.text) } : null,
    body: body?.text || '',
    bodyVars: varCount(body?.text),
    footer: footer?.text || '',
    buttons,
  };
}

export const fillVars = (text, values) =>
  String(text || '').replace(/\{\{\s*(\d+)\s*\}\}/g, (_, n) => values[Number(n) - 1] ?? `{{${n}}}`);

// Formulario simplificado del panel → cuerpo para crear la plantilla en Meta
export function buildTemplate(f) {
  const name = String(f.name || '').trim().toLowerCase();
  if (!/^[a-z0-9_]{1,512}$/.test(name)) throw new Error('El nombre solo puede tener minúsculas, números y guiones bajos (ej. aviso_directo)');
  if (!['MARKETING', 'UTILITY'].includes(f.category)) throw new Error('Elige la categoría');
  const body = String(f.body || '').trim();
  if (!body) throw new Error('Escribe el texto del mensaje');
  if (body.length > 1024) throw new Error('El texto puede tener como máximo 1024 caracteres');
  const n = varCount(body);
  for (let i = 1; i <= n; i++) {
    if (!body.includes(`{{${i}}}`)) throw new Error(`Las variables deben ir seguidas: falta {{${i}}}`);
  }
  const examples = (f.bodyExamples || []).slice(0, n).map((x) => String(x || '').trim());
  if (examples.length < n || examples.some((x) => !x)) throw new Error('Pon un ejemplo para cada variable (Meta lo exige para aprobarla)');

  const components = [];
  const headerText = String(f.headerText || '').trim();
  if (headerText) {
    if (headerText.length > 60) throw new Error('El encabezado puede tener como máximo 60 caracteres');
    const hv = varCount(headerText);
    if (hv > 1) throw new Error('El encabezado admite como mucho una variable: {{1}}');
    const h = { type: 'HEADER', format: 'TEXT', text: headerText };
    if (hv) {
      if (!String(f.headerExample || '').trim()) throw new Error('Pon un ejemplo para la variable del encabezado');
      h.example = { header_text: [String(f.headerExample).trim()] };
    }
    components.push(h);
  }
  components.push({ type: 'BODY', text: body, ...(n ? { example: { body_text: [examples] } } : {}) });
  const footer = String(f.footer || '').trim();
  if (footer) components.push({ type: 'FOOTER', text: footer.slice(0, 60) });
  const buttons = (f.buttons || []).filter((b) => String(b.text || '').trim()).slice(0, 3).map((b) => {
    const text = String(b.text).trim().slice(0, 25);
    if (b.type === 'URL') {
      if (!/^https:\/\/\S+$/.test(b.url || '')) throw new Error(`El botón «${text}» necesita un enlace https://`);
      return { type: 'URL', text, url: b.url };
    }
    return { type: 'QUICK_REPLY', text };
  });
  if (buttons.length) components.push({ type: 'BUTTONS', buttons });
  return { name, language: f.language || 'es', category: f.category, components };
}
