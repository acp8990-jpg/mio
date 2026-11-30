// Planes Gratis y Premium.
// Premium se activa con un código firmado por el dueño de Respondo (ver scripts/licencias.js) o, en el servidor del
// propio dueño, con la variable RESPONDO_PLAN=premium. Los códigos llevan nombre y caducidad; al caducar se vuelve
// solo al plan Gratis. Más adelante los códigos de pago (Lemon Squeezy) entrarán por aquí mismo.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const LIMITS = {
  free: { contacts: 500, triggers: 3, ai: false, templates: false, broadcasts: false },
  premium: { contacts: Infinity, triggers: Infinity, ai: true, templates: true, broadcasts: true },
};
export const FEATURE_NAMES = { ai: 'Respuestas con IA', templates: 'Plantillas de WhatsApp', broadcasts: 'Difusiones' };

const KEY_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'license-public.pem');
let publicKey = null;
function key() {
  if (publicKey) return publicKey;
  const pem = process.env.RESPONDO_LICENSE_PUBKEY?.replace(/\\n/g, '\n') || (fs.existsSync(KEY_FILE) ? fs.readFileSync(KEY_FILE, 'utf8') : '');
  if (pem.trim()) publicKey = crypto.createPublicKey(pem);
  return publicKey;
}

const b64 = (buf) => Buffer.from(buf).toString('base64url');

// Firma un código (solo en el ordenador del dueño, con su clave privada)
export function signCode(privateKeyPem, { name, days }) {
  const payload = { n: String(name || '').slice(0, 80), p: 'premium', i: crypto.randomBytes(4).toString('hex'), e: days > 0 ? Date.now() + days * 86_400_000 : 0 };
  const data = b64(JSON.stringify(payload));
  const sig = crypto.sign(null, Buffer.from(data), crypto.createPrivateKey(privateKeyPem));
  return `RSP-${data}.${b64(sig)}`;
}

// Devuelve los datos del código si es auténtico, o lanza un Error que se puede mostrar
export function verifyCode(code, pubKey = key()) {
  const m = /^RSP-([\w-]+)\.([\w-]+)$/.exec(String(code || '').trim());
  if (!m) throw new Error('Ese código no tiene el formato correcto');
  if (!pubKey) throw new Error('Este servidor no tiene configurada la clave para comprobar códigos (ver README → Planes)');
  if (!crypto.verify(null, Buffer.from(m[1]), pubKey, Buffer.from(m[2], 'base64url'))) throw new Error('El código no es válido');
  const p = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
  if (p.e && p.e < Date.now()) throw new Error('El código ha caducado');
  return p;
}

export class Plan {
  constructor(store) { this.store = store; }

  get info() {
    if (process.env.RESPONDO_PLAN === 'premium') return { id: 'premium', source: 'server', name: 'Servidor propio' };
    const code = this.store.settings.licenseCode;
    if (code) {
      try {
        const p = verifyCode(code);
        return { id: 'premium', source: 'code', name: p.n, expiresAt: p.e || null };
      } catch (e) {
        return { id: 'free', expired: e.message };
      }
    }
    return { id: 'free' };
  }

  get limits() { return LIMITS[this.info.id]; }
  can(feature) { return !!this.limits[feature]; }

  // Error para la API (402 = hace falta Premium)
  require(feature) {
    if (!this.can(feature)) throw Object.assign(new Error(`${FEATURE_NAMES[feature]} es una función Premium`), { status: 402, premium: feature });
  }

  usage() {
    const s = this.store;
    return {
      contacts: s.filter('contacts', (c) => !this.isSim(c)).length,
      triggers: s.filter('triggers', (t) => t.active).length,
    };
  }

  isSim(contact) { return this.store.get('channels', contact.channelId)?.type === 'sim'; }

  // ¿Puede el bot atender a este contacto? En Gratis, solo a los primeros N contactos reales
  canServe(contact) {
    const max = this.limits.contacts;
    if (max === Infinity || this.isSim(contact)) return true;
    let n = 0;
    for (const c of this.store.all('contacts')) {
      if (this.isSim(c)) continue;
      if (c.id === contact.id) return n < max;
      n++;
    }
    return true;
  }

  // Automatizaciones que funcionan: en Gratis, las N activas más antiguas
  activeTriggers(list) {
    const max = this.limits.triggers;
    return max === Infinity ? list : [...list].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)).slice(0, max);
  }
}
