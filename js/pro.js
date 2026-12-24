// Takevo Pro: un solo plan para toda la app. La licencia se comprueba en subti/js/plan.js.
// Mientras no haya tienda configurada (LEMON en plan.js) se entra con una clave beta o con la prueba de 7 días.

import {
  isPro, proStatus, startTrial, trialUsed, markTrialUsed, PRICES, LEMON, paymentsReady, checkoutUrl, activateLicense, refreshLicense, unlinkLicense,
} from '../subti/js/plan.js';
import { prefs, setPrefs } from '../subti/js/db.js';
import { h } from './icons.js';

export { refreshLicense, paymentsReady };
/** ¿Hay que aplicar los límites del plan gratis? */
export const limited = () => !isPro();
export const FREE_STYLES = new Set(['a-pop', 'a-karaoke', 'a-minimal']);
export const FREE_MAX = 1080;

export function proLabel() {
  const st = proStatus();
  return st.kind === 'trial' && st.pro ? `Pro · ${Math.max(1, Math.ceil((st.until - Date.now()) / 864e5))} d` : 'Pro';
}

export function openPro({ reason, keyMode = false, toast, onChange }) {
  const btn = (label, onclick, cls = '') => h('button', { type: 'button', class: `sf-btn ${cls}`, onclick }, label);
  const dlg = h('dialog', { class: 'sf-dlg', 'aria-label': 'Takevo Pro' });
  const finish = (msg) => {
    dlg.close();
    toast(msg);
    onChange();
  };
  const st = proStatus();
  const x = btn('Cerrar', () => dlg.close(), 'plain');
  if (st.kind === 'license' || st.kind === 'beta') {
    const beta = st.kind === 'beta';
    dlg.append(h('h2', {}, 'Ya tienes Takevo Pro'), h('p', {}, beta
      ? `Clave beta activa hasta el ${new Date(st.until).toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' })}. ¡Gracias por probar Takevo!`
      : st.email || 'Licencia activa en este dispositivo.'));
    if (!beta && LEMON.portal) dlg.append(h('a', { class: 'sf-btn sf-a', href: LEMON.portal, target: '_blank', rel: 'noopener' }, 'Gestionar suscripción'));
    dlg.append(btn('Quitar Pro de este dispositivo', async () => {
      if (!confirm('¿Quitar Pro de este dispositivo? Podrás volver a activarlo con tu clave.')) return;
      await unlinkLicense();
      finish('Pro quitado de este dispositivo');
    }), x);
  } else {
    const ready = paymentsReady();
    if (!ready) keyMode = true;
    let plan = LEMON.checkout.yearly ? 'yearly' : 'monthly';
    const go = btn('', () => {
      const w = window.open(checkoutUrl(plan), '_blank');
      setPrefs('pendingCheckout', Date.now());
      if (w) w.opener = null;
      else location.href = checkoutUrl(plan);
      form.hidden = false;
    }, 'main');
    const plans = h('div', { class: 'pro-plans' }, Object.entries(PRICES).filter(([k]) => LEMON.checkout[k]).map(([k, p]) =>
      h('button', { type: 'button', 'data-plan': k, onclick: () => {
        plan = k;
        paint();
      } }, h('b', {}, `${p.price}${p.per}`), h('span', {}, p.note ? `${p.label} · ${p.note}` : p.label))));
    const paint = () => {
      plans.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.plan === plan)));
      if (ready) go.textContent = `Suscribirme · ${PRICES[plan].price}${PRICES[plan].per}`;
    };
    paint();
    const err = h('p', { class: 'sf-err', role: 'alert', hidden: true });
    const key = h('input', { type: 'text', autocomplete: 'off', spellcheck: false, 'aria-label': 'Clave de licencia', placeholder: ready ? 'XXXXXXXX-XXXX-…' : 'TAKEVO-XXXX-XXXX-XXXX' });
    const send = h('button', { type: 'submit', class: `sf-btn ${ready ? '' : 'main'}` }, 'Activar');
    const form = h('form', { class: 'pro-key', hidden: !keyMode, onsubmit: async (e) => {
      e.preventDefault();
      err.hidden = true;
      send.disabled = true;
      send.textContent = 'Comprobando…';
      const r = await activateLicense(key.value);
      send.disabled = false;
      send.textContent = 'Activar';
      if (r.ok) {
        setPrefs('pendingCheckout', null);
        return finish('¡Bienvenido a Takevo Pro!');
      }
      err.textContent = r.error;
      err.hidden = false;
    } }, h('p', {}, ready ? 'Pega tu clave: la del email de compra o la de la beta.' : 'Estamos en beta. Si tienes una clave de invitación, pégala aquí:'), key, err, send);
    dlg.append(...[
      h('h2', {}, 'Takevo Pro'), h('p', {}, reason || 'Saca todo el partido a tus vídeos.'),
      h('ul', {}, ['Los 8 estilos de subtítulos animados', 'Sin marca de agua', 'Exportación en 2K y 4K', 'Transcripción de máxima precisión'].map((t) => h('li', {}, t))),
      ...(ready ? [plans, go] : [form]),
      !trialUsed() && btn('Probar 7 días gratis, sin tarjeta', () => {
        startTrial();
        markTrialUsed();
        finish('Takevo Pro activado durante 7 días');
      }),
      ready && h('p', { class: 'sf-dim' }, 'Pago seguro con Lemon Squeezy. IVA incluido. Cancela cuando quieras.'),
      !keyMode && btn('Ya tengo una clave', () => {
        form.hidden = false;
        key.focus();
      }, 'plain'), ready && form, x,
    ].filter(Boolean));
  }
  dlg.addEventListener('close', () => dlg.remove());
  dlg.addEventListener('click', (e) => e.target === dlg && dlg.close());
  document.body.append(dlg);
  dlg.showModal();
}

/** Vuelve de pagar en otra pestaña y aún no ha pegado la clave. */
export const pendingKey = () => {
  const t = prefs('pendingCheckout', null);
  return !!t && Date.now() - t < 3600e3 && !isPro();
};
