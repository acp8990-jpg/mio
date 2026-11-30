// Almacén en un fichero JSON (data/db.json). Suficiente para una cuenta personal o un negocio pequeño.
// Se guarda con escritura atómica (fichero temporal + rename) y agrupando cambios para no escribir a cada mensaje.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const COLLECTIONS = ['channels', 'contacts', 'messages', 'flows', 'triggers', 'broadcasts', 'jobs', 'waits', 'events'];
const MAX_MESSAGES = 50000;
const MAX_EVENTS = 20000;

export function uid(prefix = '') {
  return prefix + crypto.randomBytes(8).toString('hex');
}

export class Store {
  constructor(file) {
    this.file = file;
    this.data = { settings: {} };
    for (const c of COLLECTIONS) this.data[c] = [];
    this.timer = null;
    if (fs.existsSync(file)) {
      const loaded = JSON.parse(fs.readFileSync(file, 'utf8'));
      Object.assign(this.data, loaded);
      for (const c of COLLECTIONS) this.data[c] ||= [];
      this.data.settings ||= {};
    } else {
      fs.mkdirSync(path.dirname(file), { recursive: true });
    }
  }

  get settings() { return this.data.settings; }

  all(col) { return this.data[col]; }
  get(col, id) { return this.data[col].find((x) => x.id === id) || null; }
  find(col, fn) { return this.data[col].find(fn) || null; }
  filter(col, fn) { return this.data[col].filter(fn); }

  insert(col, obj) {
    const row = { id: obj.id || uid(col[0]), createdAt: Date.now(), ...obj };
    this.data[col].push(row);
    if (col === 'messages' && this.data.messages.length > MAX_MESSAGES) this.data.messages.splice(0, 1000);
    if (col === 'events' && this.data.events.length > MAX_EVENTS) this.data.events.splice(0, 1000);
    this.save();
    return row;
  }

  update(col, id, patch) {
    const row = this.get(col, id);
    if (!row) return null;
    Object.assign(row, patch, { updatedAt: Date.now() });
    this.save();
    return row;
  }

  remove(col, id) {
    const i = this.data[col].findIndex((x) => x.id === id);
    if (i >= 0) this.data[col].splice(i, 1);
    this.save();
    return i >= 0;
  }

  removeWhere(col, fn) {
    const before = this.data[col].length;
    this.data[col] = this.data[col].filter((x) => !fn(x));
    if (this.data[col].length !== before) this.save();
  }

  save() {
    if (this.timer) return;
    this.timer = setTimeout(() => this.flush(), 300);
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file);
  }
}
