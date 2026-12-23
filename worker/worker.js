// Cloudflare Worker que envía las notificaciones push de la app "Aseo e insumos".
// - Cada 15 minutos (cron) avisa a las 10:00, hora del teléfono, a quien le toca aseo ese día.
// - POST /supply: avisa a todos cuando alguien marca un insumo como "Queda poco" o "Falta".
// - POST /test: manda una notificación de prueba a un dispositivo.
// Secretos/variables (Cloudflare → Worker → Settings → Variables):
//   VAPID_PRIVATE_JWK (secreto): la clave privada en formato JWK.
//   VAPID_PUBLIC: la clave pública (la misma que va en config.js de la app).
// No usa librerías: Web Push (RFC 8291 / 8292) implementado con WebCrypto.

const FIREBASE_PROJECT = 'aseo-pieza';
const FIREBASE_KEY = 'AIzaSyBRU9N0AIP8t4hP2O5kG4G5E_q6mb_ghmU'; // pública, igual que en la app
const APP_URL = 'https://acunonem.github.io/aseo-pieza/';
const DAILY_HOUR = 10;           // hora local del aviso diario
const DAILY_WINDOW_HOURS = 3;    // si el cron se atrasa, igual avisa hasta las 13:00
const SUPPLY_COOLDOWN_MS = 6 * 3600 * 1000; // no repetir la misma alerta de un insumo en 6 h

const FS = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT}/databases/(default)/documents`;
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
const TYPE = { bano: '🚽 Baño', pieza: '🧹 Pieza' };

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const url = new URL(req.url);
    try {
      if (req.method === 'POST' && url.pathname === '/supply') return json(await onSupply(await req.json(), env));
      if (req.method === 'POST' && url.pathname === '/test') return json(await onTest(await req.json(), env));
      return json({ ok: true, service: 'aseo-push' });
    } catch (e) {
      return json({ ok: false, error: String(e && e.message || e) }, 500);
    }
  },
  async scheduled(_ev, env, ctx) { ctx.waitUntil(daily(env)); },
};

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', ...CORS } });
const validId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(s);

// ---------- Lógica ----------
async function onSupply(body, env) {
  const { house, supply, by } = body || {};
  if (!validId(house) || !validId(supply)) return { ok: false, error: 'bad request' };
  const s = await fsGet(`houses/${house}/supplies/${supply}`);
  if (!s) return { ok: false, error: 'not found' };
  const level = s.level || (s.missing ? 'out' : 'ok');
  if (level === 'ok' || s.archived) return { ok: true, sent: 0, reason: 'ok level' };
  if (s.notifiedLevel === level && Date.now() - Number(s.notifiedAt || 0) < SUPPLY_COOLDOWN_MS) return { ok: true, sent: 0, reason: 'cooldown' };
  await fsPatch(`houses/${house}/supplies/${supply}`, { notifiedLevel: level, notifiedAt: Date.now() });

  const [members, purchases, subs] = await Promise.all([fsList(`houses/${house}/members`), fsList(`houses/${house}/purchases`), fsList(`houses/${house}/push`)]);
  const buyer = nextBuyer(members, purchases);
  const reporter = members.find((m) => m.id === by);
  const title = level === 'low' ? `Queda poco: ${s.name}` : `Falta: ${s.name}`;
  const body2 = [reporter ? `Avisó ${reporter.name}.` : '', buyer ? `Le toca comprar a ${buyer.name}.` : ''].filter(Boolean).join(' ');
  let sent = 0;
  for (const sub of subs) {
    if (sub.member === by) continue;
    if (await deliver(house, sub, { title, body: body2, tag: 'supply-' + supply }, env)) sent++;
  }
  return { ok: true, sent };
}

async function onTest(body, env) {
  const { house, id } = body || {};
  if (!validId(house) || !validId(id)) return { ok: false, error: 'bad request' };
  const sub = await fsGet(`houses/${house}/push/${id}`);
  if (!sub) return { ok: false, error: 'not found' };
  sub.id = id;
  const ok = await deliver(house, sub, { title: 'Notificaciones activadas ✅', body: 'Así te avisaremos de tus turnos y de los insumos.', tag: 'test' }, env);
  return { ok };
}

async function daily(env) {
  const reg = await fsList('houses/registry/houses');
  for (const h of reg) {
    const house = h.id;
    if (!validId(house)) continue;
    const subs = await fsList(`houses/${house}/push`);
    for (const sub of subs) {
      const { date, hour } = localNow(sub.tz || 'UTC');
      if (hour < DAILY_HOUR || hour >= DAILY_HOUR + DAILY_WINDOW_HOURS || sub.lastDaily === date) continue;
      const chores = (await Promise.all(['bano', 'pieza'].map((t) => fsGet(`houses/${house}/chores/${date}_${t}`))))
        .filter((c) => c && c.status === 'pending' && c.assignee === sub.member);
      await fsPatch(`houses/${house}/push/${sub.id}`, { lastDaily: date });
      if (!chores.length) continue;
      await deliver(house, sub, {
        title: 'Hoy te toca aseo',
        body: chores.map((c) => TYPE[c.type] || c.type).join(' y ') + '. Márcalo como listo en la app.',
        tag: 'daily-' + date,
      }, env);
    }
  }
}

function localNow(tz) {
  let parts;
  try { parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()); }
  catch { return localNow('UTC'); }
  const g = (t) => parts.find((p) => p.type === t).value;
  return { date: `${g('year')}-${g('month')}-${g('day')}`, hour: Number(g('hour')) };
}

// Igual que en la app: compra quien tiene el saldo más negativo.
function nextBuyer(members, purchases) {
  const act = members.filter((m) => m.active !== false);
  const b = Object.fromEntries(members.map((m) => [m.id, 0]));
  for (const p of purchases) {
    const among = (p.among && p.among.length ? p.among : act.map((m) => m.id)).filter((id) => id in b);
    if (!among.length || !(p.by in b)) continue;
    const amt = Number(p.amount) || 0;
    b[p.by] += amt;
    among.forEach((id) => { b[id] -= amt / among.length; });
  }
  return act.sort((x, y) => (b[x.id] - b[y.id]) || x.id.localeCompare(y.id))[0] || null;
}

async function deliver(house, sub, msg, env) {
  let s;
  try { s = JSON.parse(sub.sub); } catch { return false; }
  const res = await sendPush(s, JSON.stringify({ ...msg, url: APP_URL }), env);
  if (res.status === 404 || res.status === 410) { await fsDelete(`houses/${house}/push/${sub.id}`); return false; }
  return res.status >= 200 && res.status < 300;
}

// ---------- Firestore REST ----------
function decode(v) {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('mapValue' in v) return decodeFields(v.mapValue.fields || {});
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(decode);
  return null;
}
function decodeFields(f) { return Object.fromEntries(Object.entries(f).map(([k, v]) => [k, decode(v)])); }
function encode(x) {
  if (x === null || x === undefined) return { nullValue: null };
  if (typeof x === 'boolean') return { booleanValue: x };
  if (typeof x === 'number') return Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x };
  return { stringValue: String(x) };
}
const docOut = (d) => ({ id: d.name.split('/').pop(), ...decodeFields(d.fields || {}) });

async function fsGet(path) {
  const r = await fetch(`${FS}/${path}?key=${FIREBASE_KEY}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('firestore get ' + r.status);
  return docOut(await r.json());
}
async function fsList(path) {
  const out = [];
  let token = '';
  do {
    const r = await fetch(`${FS}/${path}?key=${FIREBASE_KEY}&pageSize=300${token ? '&pageToken=' + encodeURIComponent(token) : ''}`);
    if (!r.ok) throw new Error('firestore list ' + r.status);
    const j = await r.json();
    (j.documents || []).forEach((d) => out.push(docOut(d)));
    token = j.nextPageToken || '';
  } while (token);
  return out;
}
async function fsPatch(path, data) {
  const mask = Object.keys(data).map((k) => 'updateMask.fieldPaths=' + encodeURIComponent(k)).join('&');
  const fields = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, encode(v)]));
  const r = await fetch(`${FS}/${path}?key=${FIREBASE_KEY}&${mask}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fields }) });
  if (!r.ok) throw new Error('firestore patch ' + r.status);
}
async function fsDelete(path) { await fetch(`${FS}/${path}?key=${FIREBASE_KEY}`, { method: 'DELETE' }); }

// ---------- Web Push (RFC 8291 aes128gcm + VAPID RFC 8292) ----------
const enc = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const concat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; a.forEach((x) => { o.set(x, i); i += x.length; }); return o; };
async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

async function vapidHeader(endpoint, env) {
  const aud = new URL(endpoint).origin;
  const header = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: APP_URL })));
  const key = await crypto.subtle.importKey('jwk', JSON.parse(env.VAPID_PRIVATE_JWK), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${header}.${claims}`));
  return `vapid t=${header}.${claims}.${b64u(sig)}, k=${env.VAPID_PUBLIC}`;
}

export async function encryptPayload(sub, payload) {
  const uaPublic = unb64u(sub.keys.p256dh);
  const authSecret = unb64u(sub.keys.auth);
  const as = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));
  const prkKey = await hmac(authSecret, shared);
  const ikm = (await hmac(prkKey, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic, new Uint8Array([1])))).slice(0, 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concat(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, concat(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);
  const key = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const plain = concat(enc.encode(payload), new Uint8Array([2]));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, plain));
  const rs = new Uint8Array([0, 0, 16, 0]); // 4096
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}

async function sendPush(sub, payload, env) {
  const body = await encryptPayload(sub, payload);
  return fetch(sub.endpoint, {
    method: 'POST',
    headers: { Authorization: await vapidHeader(sub.endpoint, env), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '43200', Urgency: 'normal' },
    body,
  });
}
