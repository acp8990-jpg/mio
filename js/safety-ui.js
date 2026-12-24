// Avisos y panel «Copia de seguridad», comunes a Takevo y Subti (estilos en css/safety.css).

import { packBackup, unpackBackup, isIOS, isStandalone, isPersisted, freeSpace } from './safety.js';

let installPrompt = null;
let refreshBanner = () => {};
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  refreshBanner();
});
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  refreshBanner();
});

const n = (tag, props = {}, ...kids) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...kids.filter((k) => k != null && k !== false));
  return el;
};
const btn = (label, onclick, cls = '') => n('button', { type: 'button', className: `sf-btn ${cls}`, onclick }, label);
const gb = (b) => (b >= 1e9 ? `${(b / 1e9).toLocaleString('es', { maximumFractionDigits: 1 })} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);

export function saveFile(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = n('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 120_000);
}

function dialog(title, ...kids) {
  const dlg = n('dialog', { className: 'sf-dlg' }, n('h2', {}, title), ...kids);
  dlg.setAttribute('aria-label', title);
  dlg.addEventListener('click', (e) => e.target === dlg && dlg.close());
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  return dlg;
}

/** Última red: la toma no cabe (o no se puede leer) y se ofrece guardarla fuera de la app. */
export function rescueDialog(title, text, blob, name) {
  const dlg = dialog(title, n('p', {}, text), btn('Guardar en mi dispositivo', () => {
    saveFile(blob, name);
    dlg.close();
  }, 'main'), btn('Cerrar', () => dlg.close()));
}

/**
 * @param {{ name: string, ext: string, key: string, count: () => Promise<number>, collect: () => Promise<object>,
 *   restore: (data: object) => Promise<number>, toast: (m: string) => void, changed: () => void }} app
 */
export function safetyPanel(app) {
  const stamp = () => new Date().toLocaleDateString('sv');

  async function backup(button, close) {
    button.disabled = true;
    button.textContent = 'Preparando la copia…';
    try {
      const blob = packBackup(await app.collect());
      saveFile(blob, `${app.name} copia ${stamp()}.${app.ext}`);
      close(); // los avisos quedarían detrás del panel
      app.toast(`Copia de ${gb(blob.size)} lista. Guárdala en Archivos o en tu nube.`);
    } catch (err) {
      console.error(err);
      close();
      app.toast('No se pudo crear la copia');
    }
  }

  function pick(close) {
    const input = n('input', { type: 'file', className: 'sf-file' });
    input.onchange = async () => {
      const f = input.files[0];
      input.remove();
      if (!f) return;
      close();
      const wait = dialog('Abriendo la copia…', n('p', {}, 'No cierres la app.'));
      try {
        const data = await unpackBackup(f);
        if (data.app !== app.key && !app.accepts?.includes(data.app)) throw Object.assign(new Error(`Esa copia es de otra app (${data.app === 'teleclip' ? 'Takevo' : 'Subti'}).`), { friendly: true });
        const total = await app.restore(data);
        app.toast(total === 1 ? 'Recuperado 1 proyecto' : `Recuperados ${total} proyectos`);
      } catch (err) {
        console.error(err);
        app.toast(err.friendly ? err.message : err?.name === 'QuotaExceededError' ? 'No hay espacio para abrir la copia' : 'No se pudo abrir la copia');
      }
      wait.close();
      app.changed();
    };
    document.body.append(input);
    input.click();
  }

  async function openPanel() {
    const [count, persisted, free] = await Promise.all([app.count().catch(() => 0), isPersisted(), freeSpace()]);
    const web = !isStandalone();
    const kids = [];
    if (isIOS() && web) {
      kids.push(
        n('p', {}, `En iPhone, Safari puede borrar tus vídeos si pasas 7 días sin abrir ${app.name}. Instalada en la pantalla de inicio, no.`),
        n('ol', {},
          count ? n('li', {}, 'Guarda una copia con el botón de abajo: la app instalada empieza vacía.') : null,
          n('li', {}, 'Toca Compartir en Safari y elige «Añadir a pantalla de inicio».'),
          n('li', {}, count ? `Abre ${app.name} desde el icono nuevo, entra aquí y toca «Abrir una copia».` : `Usa siempre ${app.name} desde el icono nuevo.`)),
      );
    } else {
      kids.push(n('p', {}, `Tus vídeos se guardan solo en este dispositivo. ${persisted
        ? 'El navegador no los borrará por falta de espacio, pero si pierdes el dispositivo o borras los datos de navegación, se pierden.'
        : 'Si se queda sin espacio, el navegador podría borrarlos.'} Con una copia los tienes a salvo.`));
      if (web && installPrompt) kids.push(btn(`Instalar ${app.name}`, async () => {
        const p = installPrompt;
        installPrompt = null;
        dlg.close();
        await p.prompt();
        app.changed();
      }));
    }
    if (free != null) kids.push(n('p', { className: 'sf-dim' }, `Espacio libre para la app: ${gb(free)}`));
    if (count) kids.push(btn('Guardar una copia de todo', (e) => backup(e.currentTarget, () => dlg.close()), 'main'));
    kids.push(btn('Abrir una copia', () => pick(() => dlg.close())));
    kids.push(btn('Cerrar', () => dlg.close(), 'plain'));
    const dlg = dialog('Copia de seguridad', ...kids);
  }

  // ---- aviso en la pantalla de inicio
  const hideKey = `${app.key}.safety.hide`;
  const snoozed = () => {
    try {
      return Date.now() - Number(localStorage.getItem(hideKey) || 0) < 7 * 864e5;
    } catch {
      return false;
    }
  };
  const recovered = [];

  async function banner(el) {
    const show = (title, text, action, close) => {
      el.replaceChildren(n('button', { type: 'button', className: 'sf-main', onclick: action }, n('b', {}, title), n('span', {}, text)),
        n('button', { type: 'button', className: 'sf-x', ariaLabel: 'Cerrar aviso', onclick: close }, '×'));
      el.hidden = false;
    };
    if (recovered.length) {
      const r = recovered[0];
      return show(r.title, r.text, () => {
        recovered.shift();
        banner(el);
        r.open();
      }, () => {
        recovered.shift();
        banner(el);
      });
    }
    const web = !isStandalone();
    const need = web && !snoozed() && (isIOS() || (!(await isPersisted()) && (await app.count().catch(() => 0)) > 0));
    if (recovered.length) return banner(el); // ha llegado mientras se comprobaba
    if (!need) {
      el.hidden = true;
      return;
    }
    show(isIOS() ? `Instala ${app.name} para no perder tus vídeos` : 'Pon a salvo tus vídeos',
      isIOS() ? 'Safari puede borrarlos si pasas 7 días sin entrar. Mira cómo.' : 'Guarda una copia o instala la app.', openPanel, () => {
        try {
          localStorage.setItem(hideKey, String(Date.now()));
        } catch {
          /* sin almacenamiento */
        }
        el.hidden = true;
      });
  }

  return {
    open: openPanel,
    mount(el) {
      refreshBanner = () => banner(el);
      return banner(el);
    },
    refresh: () => refreshBanner(),
    /** Aviso de grabación recuperada: { title, text, open } */
    recovered(r) {
      recovered.push(r);
      refreshBanner();
    },
  };
}
