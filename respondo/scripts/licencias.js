// Códigos Premium para la beta. Se usa solo en TU ordenador:
//   npm run claves                       → crea tu par de claves (una sola vez)
//   npm run codigo -- "Ana López" 90     → código Premium para Ana, válido 90 días (0 = sin caducidad)
// La clave privada se queda en respondo/keys/ (no se sube a git). La pública va en server/license-public.pem
// y sí se sube: es la que usan los servidores para comprobar que un código lo has firmado tú.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { signCode, verifyCode } from '../server/plan.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PRIV = path.join(ROOT, 'keys', 'licencia-privada.pem');
const PUB = path.join(ROOT, 'server', 'license-public.pem');
const [cmd, name, days] = process.argv.slice(2);

if (cmd === 'claves') {
  if (fs.existsSync(PRIV)) {
    console.log(`Ya tienes claves en ${PRIV}. Si las cambias, todos los códigos que hayas dado dejarán de valer.`);
    process.exit(0);
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  fs.mkdirSync(path.dirname(PRIV), { recursive: true });
  fs.writeFileSync(PRIV, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  fs.writeFileSync(PUB, publicKey.export({ type: 'spki', format: 'pem' }));
  console.log(`Clave privada: ${PRIV}\n  Guárdala a salvo (gestor de contraseñas). Nunca la subas ni la compartas.`);
  console.log(`Clave pública: ${PUB}\n  Súbela al repositorio (git add + commit) y vuelve a desplegar.`);
} else if (cmd === 'codigo') {
  if (!name) { console.error('Uso: npm run codigo -- "Nombre de la persona" [días, 0 = sin caducidad]'); process.exit(1); }
  if (!fs.existsSync(PRIV)) { console.error('Primero crea tus claves: npm run claves'); process.exit(1); }
  const d = days === undefined ? 90 : Number(days);
  const code = signCode(fs.readFileSync(PRIV, 'utf8'), { name, days: d });
  verifyCode(code, crypto.createPublicKey(fs.readFileSync(PUB, 'utf8'))); // comprobación
  console.log(`\nCódigo Premium para ${name} (${d > 0 ? `${d} días` : 'sin caducidad'}):\n\n${code}\n\nSe pega en Canales y ajustes → Plan → Activar Premium.`);
} else {
  console.log('Uso:\n  npm run claves\n  npm run codigo -- "Nombre" [días]');
}
