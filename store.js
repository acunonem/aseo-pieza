// Capa de datos: Firestore (tiempo real, compartido) o localStorage (modo demo).
import { firebaseConfig } from './config.js';

const FB = './vendor/'; // SDK Firebase 10.12.2 copiado localmente (funciona sin CDN)

function uid() {
  return Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
}

class LocalStore {
  constructor(house) {
    this.house = house;
    this.key = 'aseo:' + house;
    this.subs = {};
    this.bc = 'BroadcastChannel' in window ? new BroadcastChannel(this.key) : null;
    if (this.bc) this.bc.onmessage = (e) => this._emit(e.data);
    window.addEventListener('storage', (e) => { if (e.key === this.key) Object.keys(this.subs).forEach((c) => this._emit(c)); });
  }
  _db() { try { return JSON.parse(localStorage.getItem(this.key)) || {}; } catch { return {}; } }
  _save(db, col) { localStorage.setItem(this.key, JSON.stringify(db)); this._emit(col); if (this.bc) this.bc.postMessage(col); }
  _emit(col) {
    const rows = Object.entries(this._db()[col] || {}).map(([id, v]) => ({ id, ...v }));
    (this.subs[col] || []).forEach((cb) => cb(rows));
  }
  subscribe(col, cb) {
    (this.subs[col] ||= []).push(cb);
    setTimeout(() => this._emit(col), 0);
    return () => { this.subs[col] = this.subs[col].filter((f) => f !== cb); };
  }
  async get(col, id) { const v = (this._db()[col] || {})[id]; return v ? { id, ...v } : null; }
  async set(col, id, data, merge = true) {
    const db = this._db(); db[col] ||= {};
    db[col][id] = merge ? { ...(db[col][id] || {}), ...data } : data;
    this._save(db, col);
  }
  async add(col, data) { const id = uid(); await this.set(col, id, data, false); return id; }
  async update(col, id, data) { await this.set(col, id, data, true); }
  async remove(col, id) { const db = this._db(); if (db[col]) delete db[col][id]; this._save(db, col); }
  async batch(ops) { for (const o of ops) await this.set(o.col, o.id, o.data, true); }
  async registerHouse() {}
}

class FirebaseStore {
  async init(house) {
    const app = await import(FB + 'firebase-app.js');
    const fs = await import(FB + 'firebase-firestore.js');
    this.fs = fs;
    const a = app.initializeApp(firebaseConfig);
    try {
      this.db = fs.initializeFirestore(a, { localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }) });
    } catch { this.db = fs.getFirestore(a); }
    this.base = ['houses', house];
    return this;
  }
  _col(col) { return this.fs.collection(this.db, ...this.base, col); }
  _doc(col, id) { return this.fs.doc(this.db, ...this.base, col, id); }
  subscribe(col, cb) {
    return this.fs.onSnapshot(this._col(col), (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      (err) => console.error('onSnapshot', col, err));
  }
  async get(col, id) { const d = await this.fs.getDoc(this._doc(col, id)); return d.exists() ? { id: d.id, ...d.data() } : null; }
  async set(col, id, data, merge = true) { await this.fs.setDoc(this._doc(col, id), data, { merge }); }
  async add(col, data) { const id = uid(); await this.set(col, id, data, false); return id; }
  // update reemplaza campos completos (incluidos mapas), a diferencia de set con merge.
  async update(col, id, data) { await this.fs.updateDoc(this._doc(col, id), data); }
  async remove(col, id) { await this.fs.deleteDoc(this._doc(col, id)); }
  // Registro de piezas para que el emisor de notificaciones sepa cuáles revisar.
  async registerHouse() { await this.fs.setDoc(this.fs.doc(this.db, 'houses', 'registry', 'houses', this.base[1]), { ts: Date.now() }, { merge: true }); }
  async batch(ops) {
    for (let i = 0; i < ops.length; i += 400) {
      const b = this.fs.writeBatch(this.db);
      ops.slice(i, i + 400).forEach((o) => b.set(this._doc(o.col, o.id), o.data, { merge: true }));
      await b.commit();
    }
  }
}

export const isDemo = !firebaseConfig;
export async function openStore(house) {
  if (isDemo) return new LocalStore(house);
  return new FirebaseStore().init(house);
}
export { uid };
