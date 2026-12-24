// Freemium: qué incluye la versión gratuita y qué desbloquea Subti Pro.
//
// Cobro con Lemon Squeezy (comerciante registrado: cobra y declara el IVA de cada país por ti).
// Al suscribirse, el cliente recibe una CLAVE DE LICENCIA (en la página de confirmación y por email) y la
// pega en la app. La app la activa y la revisa con la License API pública de Lemon Squeezy, que no necesita
// ninguna clave secreta, así que funciona en una web estática como GitHub Pages.
// Si la suscripción se cancela o deja de pagarse, la licencia caduca y la app vuelve al plan gratis.
//
// Para configurarlo, rellena LEMON (ver subti/PAGOS.md).

import { prefs, setPrefs } from './db.js';

export const LEMON = {
  storeId: 0, // número de tu tienda (Settings → Stores)
  productIds: [], // ids de los productos Subti Pro; vacío = se acepta cualquier producto de la tienda
  checkout: {
    monthly: '', // enlace de compra de la variante mensual, p. ej. 'https://tutienda.lemonsqueezy.com/buy/…'
    yearly: '', // enlace de compra de la variante anual
  },
  portal: '', // portal de cliente para cancelar o cambiar tarjeta, p. ej. 'https://tutienda.lemonsqueezy.com/billing'
  // Solo si el navegador bloquea las llamadas directas (CORS): URL del proxy de subti/server/license-proxy.js
  proxy: '',
};

/**
 * Claves beta: gratis, para quien prueba la app. Aquí solo está la huella (SHA-256) de cada clave: el código es
 * público y las claves no deben poder leerse. Para anular una, se borra su huella. No tienen límite de móviles.
 */
export const BETA = {
  until: '2027-04-01T00:00:00+02:00',
  keys: [
    '8fe1adc3631f22d1a6672deef844771aac1cda9f429f943e52452b77e54b9858',
    '5aeb7682c51dc20b800c13dafa24f92c36712ced9597b8eb1abd28ee756f07e6',
    'cac3dca7778dceb3520cd9f121a8ec06ef949549ae9a1c6a705a296419fe9478',
    '686ae1e4e6ffa6393b204d823d0f9bd3daaee50d96127b3ab3353e4a4f10f883',
    '7ed2d8be3ca475cf0598e2178df3f93f1fa42f2776f3ca7732d3fa83eca7cba3',
    'fb9e944b36bfd3d091d1d965cf40bb72099cf4c62156e5bd729e62d13645926d',
    '6391bf0bdb32d7ee7fc30b80ab69c4c3e419cf277b870936dc3cde842ba066c5',
    'be3b81e49acab39a7e6885026db47eaae1943d47dc1af15c33732020c5baa5ec',
    '4e788bc4bbaba36a8e3412bb5599419eb2ad4f4642f499aea262ce6391a1ac70',
    'f2dfb113fad58793b7e5af0500a3a3c17e805c75a85f24f25da647c515b9a34d',
    '9c5f657701e5c8a8594152b17b75e6e7b55bc0cb6bc6e666a9af2c9b11e0e257',
    '6e8d6e9f007737a3c2f8b5d1bd80c10a9de4c3f8302919cdfdff6d1eb4a521ff',
    'e8dfdafeca86492095ddde4a118c2d949abc4ea687edbbfc20c6deade7b127ed',
    '284e102dcdbd3793fe53c6b53a78aa747be94c4cde9e7c2e5d4e8dde2b0002cd',
    'c064a3164fdb6cb3834ca07f1521871f0cb581d97c9294083bb93515132b5c4d',
    '8877c1d368dde95b07f22ec74a1a58f02d4ffe8d9f15315a5c8f698c086e1fa0',
    '9e02e0d1500eafec48c8190b7e3a8a45ec54f184255f62fd505bb51f4375fc20',
    '6c3a83b2c4856a2b7af8487d80767265b6ee89ef47062d033c264678a29e53d1',
    '0e2b1c8a4eb7233ef090a1a7b670b1effe208d1c01b7b5b5c358a9a06322b333',
    'd977b9acae3a43b83918978ab3287115d334d9d8a00b31f3482eb49eab03d4ff',
  ],
};

export const paymentsReady = () => !!(LEMON.storeId && (LEMON.checkout.monthly || LEMON.checkout.yearly));

export const PRICES = {
  monthly: { label: 'Mensual', price: '4,99 €', per: '/mes' },
  yearly: { label: 'Anual', price: '29,99 €', per: '/año', note: '2,50 €/mes · ahorra 50 %' },
};

export const FREE = {
  maxShort: 1080, // resolución máxima (lado corto)
  watermark: true,
};

const TRIAL_DAYS = 7;
const RECHECK_MS = 12 * 3600e3; // revisar la licencia cada 12 h
const OFFLINE_GRACE_MS = 10 * 864e5; // sin conexión, Pro sigue 10 días desde la última comprobación correcta

// ---------------------------------------------------------------- estado

export function proStatus() {
  const lic = prefs('license', null);
  if (lic?.beta) {
    const until = Date.parse(BETA.until);
    if (BETA.keys.includes(lic.beta) && Date.now() < until) return { pro: true, kind: 'beta', until };
  } else if (lic?.status === 'active' && Date.now() - lic.checked < OFFLINE_GRACE_MS) {
    return { pro: true, kind: 'license', plan: lic.variant, email: lic.email };
  }
  const st = prefs('pro', null);
  if (st?.kind === 'trial' && st.until && Date.now() < st.until) return { pro: true, kind: 'trial', until: st.until };
  return { pro: false, expired: !!(st?.until || lic) };
}

export const isPro = () => proStatus().pro;

export function startTrial() {
  const until = Date.now() + TRIAL_DAYS * 864e5;
  setPrefs('pro', { kind: 'trial', until });
  return until;
}

export const trialUsed = () => !!prefs('trialUsed', false);
export const markTrialUsed = () => setPrefs('trialUsed', true);

export function checkoutUrl(plan) {
  const base = LEMON.checkout[plan];
  if (!base) return '';
  const u = new URL(base);
  u.searchParams.set('checkout[custom][app]', 'takevo');
  return u.toString();
}

// ---------------------------------------------------------------- License API

const API = 'https://api.lemonsqueezy.com/v1/licenses/';

async function call(action, params) {
  const body = new URLSearchParams(params);
  const url = LEMON.proxy ? `${LEMON.proxy.replace(/\/$/, '')}/${action}` : API + action;
  const res = await fetch(url, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    /* respuesta vacía */
  }
  return data;
}

function belongsToUs(meta) {
  if (!meta) return false;
  if (LEMON.storeId && Number(meta.store_id) !== Number(LEMON.storeId)) return false;
  if (LEMON.productIds.length && !LEMON.productIds.map(Number).includes(Number(meta.product_id))) return false;
  return true;
}

function deviceName() {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Navegador';
  return `Takevo · ${os} · ${new Date().toLocaleDateString('es')}`;
}

const MESSAGES = {
  'license_key not found.': 'Esa clave no existe. Cópiala tal cual del email de compra.',
  'This license key has reached the activation limit.': 'Esta clave ya está activada en el máximo de dispositivos. Quítala de otro dispositivo en el portal de cliente.',
  'This license key is expired.': 'Esta suscripción ha terminado. Renuévala para volver a Pro.',
  'This license key is disabled.': 'Esta clave está desactivada.',
};
const human = (err) => MESSAGES[err] || err || 'No se pudo comprobar la clave. Inténtalo de nuevo.';

/** Activa una clave en este dispositivo. Devuelve { ok, error }. */
export async function activateLicense(rawKey) {
  const key = rawKey.trim();
  if (/^takevo/i.test(key)) {
    const clean = key.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const sum = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(clean));
    const hash = [...new Uint8Array(sum)].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (!BETA.keys.includes(hash)) return { ok: false, error: 'Esa clave beta no existe. Revisa que esté completa.' };
    if (Date.now() >= Date.parse(BETA.until)) return { ok: false, error: 'La beta ya ha terminado.' };
    setPrefs('license', { beta: hash });
    return { ok: true };
  }
  if (!/^[A-Za-z0-9-]{16,}$/.test(key)) return { ok: false, error: 'Eso no parece una clave de licencia.' };
  let data;
  try {
    data = await call('activate', { license_key: key, instance_name: deviceName() });
  } catch {
    return { ok: false, error: 'Sin conexión con el servidor de pagos. Revisa tu internet.' };
  }
  if (!data.activated) return { ok: false, error: human(data.error) };
  if (!belongsToUs(data.meta)) {
    // no es de Subti: liberamos la activación que acabamos de gastar
    call('deactivate', { license_key: key, instance_id: data.instance?.id }).catch(() => {});
    return { ok: false, error: 'Esa clave no es de Takevo Pro.' };
  }
  save(key, data.instance?.id, data);
  return { ok: true };
}

function save(key, instanceId, data) {
  setPrefs('license', {
    key,
    instanceId,
    status: data.license_key?.status === 'expired' || data.license_key?.status === 'disabled' ? data.license_key.status : 'active',
    variant: data.meta?.variant_name || '',
    email: data.meta?.customer_email || '',
    checked: Date.now(),
  });
}

/**
 * Revisa la licencia guardada (como mucho cada 12 h, salvo force). Si la suscripción terminó, quita Pro.
 * Sin conexión no cambia nada (hay 10 días de margen).
 */
export async function refreshLicense(force = false) {
  const lic = prefs('license', null);
  if (!lic?.key) return proStatus();
  if (!force && Date.now() - lic.checked < RECHECK_MS) return proStatus();
  try {
    const data = await call('validate', { license_key: lic.key, instance_id: lic.instanceId || '' });
    if (data.valid && belongsToUs(data.meta)) save(lic.key, lic.instanceId, data);
    else if (data.error || data.valid === false) setPrefs('license', { ...lic, status: data.license_key?.status || 'invalid', checked: Date.now() });
  } catch {
    /* sin conexión: se mantiene el estado */
  }
  return proStatus();
}

/** Quita la licencia de este dispositivo (libera la activación para otro). */
export async function unlinkLicense() {
  const lic = prefs('license', null);
  if (lic?.key && lic.instanceId) await call('deactivate', { license_key: lic.key, instance_id: lic.instanceId }).catch(() => {});
  setPrefs('license', null);
}

export const licenseInfo = () => prefs('license', null);
