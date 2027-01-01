// Iconos de la interfaz (trazo de 24×24) y un ayudante mínimo para crear elementos.

const P = {
  back: '<path d="M15 5l-7 7 7 7"/>', close: '<path d="M6 6l12 12M18 6L6 18"/>', check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  play: '<path d="M8 5.5v13l11-6.5z" fill="currentColor"/>', pause: '<path d="M8.5 5.5v13M15.5 5.5v13" stroke-width="3.6"/>',
  undo: '<path d="M8 5L4 9l4 4M4 9h10a5.5 5.5 0 0 1 0 11h-3"/>', redo: '<path d="M16 5l4 4-4 4M20 9H10a5.5 5.5 0 0 0 0 11h3"/>',
  full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>', key: '<path d="M12 4l8 8-8 8-8-8z"/>',
  split: '<path d="M12 3v18M8 7H4v10h4M16 7h4v10h-4"/>', speed: '<path d="M4 17a8.5 8.5 0 1 1 16 0M12 15l4-5"/>',
  volume: '<path d="M4 10v4h3.5L12 18V6L7.5 10zM15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>',
  anim: '<circle cx="14" cy="12" r="6"/><path d="M4 8h3M2.5 12H6M4 16h3"/>',
  filter: '<circle cx="9" cy="9.5" r="5.5"/><circle cx="15" cy="9.5" r="5.5"/><circle cx="12" cy="15" r="5.5"/>',
  adjust: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  frame: '<path d="M7 3v14h14M3 7h14v14"/>', freeze: '<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M9.5 4.5L12 7l2.5-2.5M9.5 19.5L12 17l2.5 2.5"/>',
  silence: '<path d="M3 12h2M7 8v8M11 5v14M15 12h.01M18 12h.01M21 12h.01"/>', takes: '<rect x="4" y="8" width="13" height="12" rx="2"/><path d="M8 4h10a2 2 0 0 1 2 2v9"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13M10 11v5M14 11v5"/>', layer: '<rect x="3" y="4" width="18" height="14" rx="2"/><rect x="11" y="10" width="7" height="5" rx="1" fill="currentColor"/>',
  down: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 20h14"/>', up: '<path d="M12 16V5M7.5 9.5L12 5l4.5 4.5M5 20h14"/>',
  cut: '<circle cx="6" cy="7" r="3"/><circle cx="6" cy="17" r="3"/><path d="M8.5 8.5L20 19M8.5 15.5L20 5"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>', text: '<path d="M5 7V4.5h14V7M12 4.5V20M9 20h6"/>',
  cc: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10.5 10.2a2.3 2.3 0 1 0 0 3.6M17 10.2a2.3 2.3 0 1 0 0 3.6"/>',
  sticker: '<path d="M20 12a8 8 0 1 1-8-8c0 5 3 8 8 8z"/><path d="M9 11h.01M8.5 15a4.5 4.5 0 0 0 6 0"/>',
  fx: '<path d="M11 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/>',
  ratio: '<rect x="4" y="3" width="9" height="16" rx="2"/><path d="M16 9h2a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9"/>',
  bg: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 14l11-11M3 20L20 3M10 21L21 10"/>', brand: '<path d="M12 3l7 3v5.5c0 4.5-3 8-7 9.5-4-1.5-7-5-7-9.5V6z"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>', prompter: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M7 8.5h10M7 12.5h6M8 21h8"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', flip: '<path d="M12 3v18M8 7L3 17h5zM16 7l5 10h-5z"/>', edit: '<path d="M4 20l1-4L16.5 4.5l3 3L8 19z"/>',
  style: '<path d="M4 18L9 6l5 12M6 14h6M16 18c-3-4 5-5 4-1-.6 2-4 2-4 0M20 12v6"/>', wave: '<path d="M4 10v4M8 6v12M12 9v6M16 4v16M20 10v4"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="M4 18l5.5-5 4 3.5 2.5-2 4 3.5"/>',
  dots: '<path d="M5.5 12h.01M12 12h.01M18.5 12h.01" stroke-width="3.4"/>', camera: '<rect x="3" y="6.5" width="13" height="11" rx="2.5"/><path d="M16 10.5l5-3v9l-5-3z"/>',
  doc: '<path d="M5 5h14M5 10h6M15 10h4M5 15h14M5 20h8"/><path d="M11.5 8l3.5 4M15 8l-3.5 4"/>', ai: '<path d="M4 5h16v11H9l-5 4zM9 8.5l1 2.2 2.2 1-2.2 1-1 2.2M15 9v4"/>', reset: '<path d="M4 5v5h5M4.6 10A8 8 0 1 1 4 13"/>', share: '<path d="M12 15V4M8 7.5L12 4l4 3.5M6 11H5v9h14v-9h-1"/>',
};

export const icon = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n] || ''}</svg>`;

/** Crea un elemento: h('button', { class: 'x', onclick }, 'texto', otroElemento). `html` pone HTML propio. */
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  if (tag === 'button' && !props.type) el.type = 'button';
  el.append(...kids.flat().filter((x) => x != null && x !== false));
  return el;
}
