import { openStore, isDemo, uid } from './store.js';
import { pushConfig } from './config.js';
import * as P from './planner.js';

const $ = (s, el = document) => el.querySelector(s);
const app = $('#app');
const COLORS = ['#2563eb', '#db2777', '#059669', '#d97706', '#7c3aed', '#dc2626', '#0891b2', '#4b5563'];
const DOW = ['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do'];
const DOW_LONG = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const TYPE = { bano: { label: 'Baño', icon: '🚽' }, pieza: { label: 'Pieza', icon: '🧹' } };
const money = (n) => { const v = Math.round((n || 0) * 100) / 100; return (v < 0 ? '-' : '') + 'US$' + new Intl.NumberFormat('es-CL', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(v)); };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- Estado ----------
const url = new URL(location.href);
let house = url.searchParams.get('casa') || localStorage.getItem('aseo:house');
if (url.searchParams.get('yo') && house) localStorage.setItem('aseo:me:' + house, url.searchParams.get('yo'));
if (house) localStorage.setItem('aseo:house', house);
if (url.searchParams.has('casa') || url.searchParams.has('yo')) history.replaceState(null, '', location.pathname);

const S = {
  store: null, me: house ? localStorage.getItem('aseo:me:' + house) : null,
  members: [], chores: [], supplies: [], purchases: [], suggestions: [], swaps: [], meta: {},
  loaded: new Set(), tab: 'home', month: P.today().slice(0, 7), wmonth: P.today().slice(0, 7),
};
const COLS = ['members', 'chores', 'supplies', 'purchases', 'suggestions', 'swaps', 'meta'];
const settings = () => { const { id, ...st } = S.meta.settings || {}; return { ...P.DEFAULTS, ...st }; };
const member = (id) => S.members.find((m) => m.id === id);
const me = () => member(S.me);
const active = () => S.members.filter((m) => m.active !== false);

// ---------- Utilidades UI ----------
function avatar(m, size = 32) {
  if (!m) return `<span class="av" style="width:${size}px;height:${size}px;background:#9ca3af">?</span>`;
  const inner = m.emoji ? `<span class="emo">${m.emoji}</span>` : m.photo ? `<img src="${m.photo}" alt="">` : esc((m.name || '?').trim()[0]?.toUpperCase());
  return `<span class="av" style="width:${size}px;height:${size}px;background:${m.color || '#6b7280'};font-size:${size * 0.45}px">${inner}</span>`;
}
const nameOf = (id) => esc(member(id)?.name || 'Ex-integrante');
function dayLabel(d) {
  const t = P.today();
  if (d === t) return 'Hoy';
  if (d === P.addDays(t, 1)) return 'Mañana';
  if (d === P.addDays(t, -1)) return 'Ayer';
  const x = P.parse(d);
  return `${DOW_LONG[x.getDay()][0].toUpperCase() + DOW_LONG[x.getDay()].slice(1)} ${x.getDate()}`;
}
function toast(msg) {
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), 2200);
}
function sheet(html, onMount) {
  closeSheet();
  const w = document.createElement('div'); w.className = 'sheet-wrap';
  w.innerHTML = `<div class="sheet"><div class="grab"></div>${html}</div>`;
  w.addEventListener('click', (e) => { if (e.target === w) closeSheet(); });
  document.body.appendChild(w);
  onMount && onMount(w);
  return w;
}
function closeSheet() { document.querySelectorAll('.sheet-wrap').forEach((e) => e.remove()); }
function qrSvg(text) {
  if (!window.qrcode) return '<p class="muted">No se pudo generar el QR.</p>';
  const q = window.qrcode(0, 'M'); q.addData(text); q.make();
  return q.createSvgTag({ cellSize: 5, margin: 2, scalable: true });
}
async function compress(file, max, q = 0.6) {
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
  const r = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * r); c.height = Math.round(img.height * r);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  URL.revokeObjectURL(img.src);
  return c.toDataURL('image/jpeg', q);
}
const baseUrl = () => location.origin + location.pathname;
const inviteUrl = () => `${baseUrl()}?casa=${encodeURIComponent(house)}`;
const personalUrl = () => `${inviteUrl()}&yo=${encodeURIComponent(S.me)}`;

// ---------- Arranque ----------
async function start() {
  if (!house) return renderWelcome();
  S.store = await openStore(house);
  S.store.registerHouse().catch(() => {});
  COLS.forEach((col) => S.store.subscribe(col, (rows) => {
    if (col === 'meta') S.meta = Object.fromEntries(rows.map((r) => [r.id, r]));
    else S[col] = rows;
    if (!S.loaded.has(col) && col === 'members') setTimeout(refreshPush, 2000);
    S.loaded.add(col);
    if (['members', 'chores', 'meta'].includes(col)) schedulePlan();
    render();
  }));
}

let planTimer = null;
function schedulePlan() {
  clearTimeout(planTimer);
  planTimer = setTimeout(async () => {
    if (!me() || !['members', 'chores', 'meta'].every((c) => S.loaded.has(c))) return;
    const st = settings();
    if (!st.startDate) { await S.store.set('meta', 'settings', { ...settings(), startDate: P.today() }); return; }
    const changes = P.plan(S.members, S.chores, st);
    if (changes.length) await S.store.batch(changes.map((c) => ({ col: 'chores', id: c.id, data: c.data })));
  }, 800);
}

let renderPending = false;
function render() {
  if (!COLS.every((c) => S.loaded.has(c))) { app.innerHTML = '<div class="center muted">Cargando…</div>'; return; }
  if (!me()) return renderJoin();
  // No re-dibujar mientras alguien escribe; se aplica al salir del campo.
  const ae = document.activeElement;
  if (ae && app.contains(ae) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(ae.tagName) && ae.type !== 'checkbox') {
    if (!renderPending) { renderPending = true; ae.addEventListener('blur', () => { renderPending = false; setTimeout(render, 0); }, { once: true }); }
    return;
  }
  const openDetails = [...app.querySelectorAll('details')].map((d) => d.open);
  const scroll = window.scrollY;
  const views = { home: viewHome, prof: viewSettings };
  if (!views[S.tab]) S.tab = 'home';
  const carX = $('#car')?.scrollLeft || 0;
  app.innerHTML = `
    <header class="top">
      <div><div class="h-title">${esc(S.meta.house?.name || 'Nuestra pieza')}</div>
      ${isDemo ? '<div class="demo">Modo demo: los datos quedan solo en este teléfono</div>' : ''}</div>
      <button class="ghost" data-act="tab" data-tab="prof" aria-label="Ajustes">${avatar(me(), 36)}</button>
    </header>
    <main>${views[S.tab]()}</main>
    <nav class="tabs">
      ${[['home', '🏠', 'Inicio'], ['prof', '⚙️', 'Ajustes']]
        .map(([k, i, l]) => `<button data-act="tab" data-tab="${k}" class="${S.tab === k ? 'on' : ''}"><span>${i}</span>${l}</button>`).join('')}
    </nav>`;
  app.querySelectorAll('details').forEach((d, i) => { if (openDetails[i]) d.open = true; });
  window.scrollTo(0, scroll);
  const car = $('#car');
  if (car) {
    car.scrollLeft = carX;
    const dots = [...document.querySelectorAll('#dots i')];
    const upd = () => { const i = Math.round(car.scrollLeft / (car.firstElementChild?.offsetWidth || 1)); dots.forEach((d, k) => d.classList.toggle('on', k === i)); };
    car.addEventListener('scroll', upd, { passive: true }); upd();
  }
}

// ---------- Bienvenida / unirse ----------
function renderWelcome() {
  app.innerHTML = `<div class="welcome">
    <div class="logo">🧽</div>
    <h1>Aseo e insumos</h1>
    <p class="muted">Turnos de aseo y compras compartidas para la pieza.</p>
    <p class="muted small">Si alguien ya creó la pieza, escanea su QR. Si eres el primero, créala:</p>
    <input id="hname" placeholder="Nombre de la pieza (ej. Pieza 12)" maxlength="40">
    <button class="primary" id="mk">Crear pieza</button></div>`;
  $('#mk').onclick = () => {
    house = uid() + uid();
    localStorage.setItem('aseo:house', house);
    sessionStorage.setItem('aseo:newHouseName', $('#hname').value.trim() || 'Nuestra pieza');
    start();
  };
}

function renderJoin() {
  const ms = S.members.filter((m) => m.active !== false);
  app.innerHTML = `<div class="welcome">
    <div class="logo">👋</div>
    <h1>${esc(S.meta.house?.name || sessionStorage.getItem('aseo:newHouseName') || 'Nuestra pieza')}</h1>
    ${ms.length ? `<p class="muted">¿Quién eres?</p><div class="list">${ms.map((m) => `
      <button class="row-btn" data-pick="${m.id}">${avatar(m)}<span>${esc(m.name)}</span></button>`).join('')}</div>
      <p class="muted small">¿No estás en la lista?</p>` : '<p class="muted">Eres el primero. Escribe tu nombre:</p>'}
    <input id="nm" placeholder="Tu nombre" maxlength="24">
    <button class="primary" id="join">Entrar</button></div>`;
  app.querySelectorAll('[data-pick]').forEach((b) => b.onclick = () => {
    const m = member(b.dataset.pick);
    if (confirm(`¿Entrar como ${m.name}? Si ya lo usas en otro teléfono, es mejor abrir tu link personal (Perfil → Usar en otro dispositivo).`)) setMe(m.id);
  });
  $('#join').onclick = async () => {
    const name = $('#nm').value.trim();
    if (!name) return toast('Escribe tu nombre');
    if (!S.meta.house) await S.store.set('meta', 'house', { name: sessionStorage.getItem('aseo:newHouseName') || 'Nuestra pieza', created: Date.now() });
    if (!S.meta.settings) await S.store.set('meta', 'settings', { ...P.DEFAULTS, startDate: P.today() });
    // Quien llega tarde parte con el puntaje promedio, para no cargarle todos los turnos.
    const sc = P.scores(active(), S.chores, settings());
    const tot = active().map((m) => sc[m.id].total);
    const offset = tot.length ? tot.reduce((a, b) => a + b, 0) / tot.length : 0;
    const used = S.members.map((m) => m.color);
    const color = COLORS.find((c) => !used.includes(c)) || COLORS[S.members.length % COLORS.length];
    const id = await S.store.add('members', { name, color, offset, active: true, work: {}, joined: Date.now() });
    setMe(id);
  };
}
function setMe(id) { S.me = id; localStorage.setItem('aseo:me:' + house, id); render(); schedulePlan(); refreshPush(); }

// ---------- Datos derivados ----------
const live = () => S.chores.filter((c) => c.status !== 'cancelled');
const LEVEL = { out: { label: 'Falta', cls: 'miss' }, low: { label: 'Queda poco', cls: 'low' }, ok: { label: 'Hay', cls: 'ok' } };
const levelOf = (s) => s.level || (s.missing ? 'out' : 'ok');
const NEXT_LEVEL = { ok: 'low', low: 'out', out: 'ok' };

// ---------- Inicio ----------
function choreChip(c) {
  const m = member(c.doneBy || c.assignee);
  const st = c.status === 'done' ? '<span class="st ok">✓</span>' : c.status === 'missed' ? '<span class="st bad">✗</span>' : '';
  return `<button class="chip ${c.assignee === S.me ? 'mine' : ''} ${c.status}" data-act="chore" data-id="${c.id}">
    <span class="ti">${TYPE[c.type].icon}</span>${avatar(m, 22)}<span class="cn">${TYPE[c.type].label} · ${esc(m?.name || '—')}</span>${st}</button>`;
}

function dayCard(d) {
  const t = P.today();
  const cs = live().filter((c) => c.date === d).sort((a, b) => a.type.localeCompare(b.type));
  const x = P.parse(d);
  const rows = cs.map((c) => {
    const m = member(c.doneBy || c.assignee);
    const mine = c.assignee === S.me;
    let right = '';
    if (c.status === 'done') right = '<span class="pill ok">Hecho ✓</span>';
    else if (c.status === 'missed') right = '<span class="pill miss">No se hizo</span>';
    else if (mine && d <= t) right = `<button class="primary sm" data-act="done" data-id="${c.id}">Listo</button>`;
    else if (d < t) right = '<span class="pill low">¿Se hizo?</span>';
    return `<button class="task ${mine ? 'mine' : ''}" data-act="chore" data-id="${c.id}">
      <span class="ticon">${TYPE[c.type].icon}</span>
      <span class="tmain"><b>${TYPE[c.type].label}</b><span class="tw">${avatar(m, 22)} ${mine ? 'Tú' : esc(m?.name || '—')}</span></span>
      ${right}</button>`;
  }).join('');
  return `<div class="slide"><div class="daycard ${d === t ? 'today' : ''}">
    <div class="dhead"><b>${dayLabel(d)}</b><span class="muted">${x.getDate()} de ${MONTHS[x.getMonth()]}</span></div>
    ${rows || '<p class="muted empty-day">Sin aseo este día ✨</p>'}
  </div></div>`;
}

function viewHome() {
  const t = P.today();
  const days = Array.from({ length: 7 }, (_, i) => P.addDays(t, i));
  const unmarked = live().filter((c) => c.status === 'pending' && c.date < t && c.date >= P.addDays(t, -7)).sort((a, b) => a.date.localeCompare(b.date));
  const swapsIn = S.swaps.filter((s) => s.status === 'pending' && s.to === S.me);
  const bal = P.balances(S.members, S.purchases);
  const buyer = P.nextBuyer(S.members, bal);
  const sup = S.supplies.filter((x) => !x.archived).sort((a, b) => ['out', 'low', 'ok'].indexOf(levelOf(a)) - ['out', 'low', 'ok'].indexOf(levelOf(b)) || a.name.localeCompare(b.name));
  const nAlert = sup.filter((s) => levelOf(s) !== 'ok').length;

  return `
  ${swapsIn.map((s) => { const a = S.chores.find((c) => c.id === s.fromChore), b = S.chores.find((c) => c.id === s.toChore); return a && b ? `
    <section class="card alert"><b>${nameOf(s.from)}</b> te propone cambiar su <b>${TYPE[a.type].label.toLowerCase()} del ${dayLabel(a.date).toLowerCase()}</b> por tu <b>${TYPE[b.type].label.toLowerCase()} del ${dayLabel(b.date).toLowerCase()}</b>.
    <div class="btns"><button class="primary sm" data-act="swap-ok" data-id="${s.id}">Aceptar</button><button class="sm" data-act="swap-no" data-id="${s.id}">Rechazar</button></div></section>` : ''; }).join('')}
  ${unmarked.length ? `<section class="card warn"><b>¿Se hicieron estos turnos?</b>
    ${unmarked.map((c) => `<div class="um"><span>${TYPE[c.type].icon} ${dayLabel(c.date)} · ${nameOf(c.assignee)}</span>
    <span><button class="sm primary" data-act="done-by" data-id="${c.id}">Sí</button><button class="sm" data-act="miss" data-id="${c.id}">No</button></span></div>`).join('')}
  </section>` : ''}

  <h2 class="sec">Aseo</h2>
  <div class="carousel" id="car">${days.map(dayCard).join('')}
    <div class="slide"><button class="daycard monthcta" data-act="month-open"><span class="big">📅</span><b>Ver mes completo</b></button></div>
  </div>
  <div class="dots" id="dots">${days.map((_, i) => `<i class="${i === 0 ? 'on' : ''}"></i>`).join('')}<i class="m"></i></div>

  <h2 class="sec">Insumos ${nAlert ? `<span class="badge">${nAlert}</span>` : ''}</h2>
  <section class="card">
    ${buyer ? `<p class="buyer">${avatar(buyer, 26)}<span>Le toca comprar a <b>${buyer.id === S.me ? 'ti' : esc(buyer.name)}</b></span></p>` : ''}
    ${sup.map((s) => { const L = LEVEL[levelOf(s)]; return `<div class="sup">
      <button class="sn" data-act="sup-open" data-id="${s.id}">${esc(s.name)}</button>
      <button class="tog ${L.cls}" data-act="sup-tog" data-id="${s.id}">${L.label}</button></div>`; }).join('') || '<p class="muted small">Agrega lo que compran en común: papel higiénico, cloro, bolsas de basura…</p>'}
    <form class="addrow" data-form="sup"><input name="n" placeholder="Agregar insumo" maxlength="40"><button class="sm primary">+</button></form>
    <p class="muted small">Toca el estado para avisar: Hay → Queda poco → Falta. Toca el nombre para registrar que lo compraste.</p>
    <button class="link-row" data-act="accounts">Cuentas y saldos <span>›</span></button>
  </section>`;
}

function monthGridHtml(month, kind) {
  const [y, m] = month.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const pad = (first.getDay() + 6) % 7;
  const nd = new Date(y, m, 0).getDate();
  const t = P.today();
  const cells = [];
  for (let i = 0; i < pad; i++) cells.push('<div class="cell empty"></div>');
  for (let d = 1; d <= nd; d++) {
    const date = P.ds(new Date(y, m - 1, d));
    let body = '';
    if (kind === 'aseo') {
      body = live().filter((c) => c.date === date).sort((a, b) => a.type.localeCompare(b.type)).map((c) => {
        const mm = member(c.doneBy || c.assignee);
        return `<span class="dot ${c.status}" style="background:${mm?.color || '#9ca3af'}">${c.type === 'bano' ? 'B' : 'P'}</span>`;
      }).join('');
    } else if (me() && P.isWorking(me(), date)) body = '<span class="myw">💼</span>';
    const on = kind === 'work' && me() && P.isWorking(me(), date);
    cells.push(`<button class="cell ${date === t ? 'today' : ''} ${date < t ? 'past' : ''} ${on ? 'work-on' : ''}" data-act="${kind === 'aseo' ? 'day' : 'work'}" data-date="${date}"><span class="dn">${d}</span><span class="cb">${body}</span></button>`);
  }
  return `<div class="mnav"><button data-act="month" data-kind="${kind}" data-d="-1">‹</button><b>${MONTHS[m - 1]} ${y}</b><button data-act="month" data-kind="${kind}" data-d="1">›</button></div>
    <div class="grid">${DOW.map((d) => `<div class="dh">${d}</div>`).join('')}${cells.join('')}</div>`;
}

function monthSheet() {
  const legend = active().map((mm) => `<span class="lg"><i style="background:${mm.color}"></i>${mm.emoji ? mm.emoji + ' ' : ''}${esc(mm.name)}</span>`).join('');
  sheet(`<h3>Turnos del mes</h3><div id="mgrid">${monthGridHtml(S.month, 'aseo')}</div><div class="legend">${legend}</div>
    <p class="muted small">B = baño, P = pieza, con el color de cada uno. Toca un día para ver o marcar sus turnos.</p>`);
}

function accountsSheet() {
  const bal = P.balances(S.members, S.purchases);
  const hist = S.purchases.slice().sort((a, b) => (b.ts || 0) - (a.ts || 0));
  sheet(`<h3>Cuentas y saldos</h3>
    ${active().map((m) => `<div class="bal">${avatar(m, 24)}<span class="bn">${esc(m.name)}</span><b class="${bal[m.id] < -0.005 ? 'neg' : bal[m.id] > 0.005 ? 'pos' : ''}">${bal[m.id] > 0.005 ? '+' : ''}${money(bal[m.id])}</b></div>`).join('')}
    <p class="muted small">Positivo: le deben. Negativo: debe.</p>
    <div class="btns"><button class="primary" data-act="buy">Registrar compra</button><button data-act="settle">Liquidar cuentas</button></div>
    <h4>Historial</h4>
    ${hist.map((p) => `<div class="pur"><div><b>${p.kind === 'transfer' ? `💸 ${nameOf(p.by)} → ${nameOf(p.among?.[0])}` : esc(p.desc)}</b>
      <div class="muted small">${p.kind === 'transfer' ? 'Pago de deuda' : nameOf(p.by)} · ${p.date ? dayLabel(p.date) : ''}</div></div>
      <div class="pr"><b>${money(p.amount)}</b>${p.hasReceipt ? `<button class="link" data-act="receipt" data-id="${p.id}">Boleta</button>` : ''}
      <button class="link" data-act="pur-del" data-id="${p.id}">Borrar</button></div></div>`).join('') || '<p class="muted small">Sin compras todavía.</p>'}`);
}

function supplySheet(id) {
  const s = S.supplies.find((x) => x.id === id); if (!s) return;
  const lv = levelOf(s);
  sheet(`<h3>${esc(s.name)}</h3>
    <div class="seg">${['ok', 'low', 'out'].map((k) => `<button class="${lv === k ? 'on' : ''}" data-act="sup-level" data-id="${id}" data-v="${k}">${LEVEL[k].label}</button>`).join('')}</div>
    <button class="primary block" data-act="buy" data-supply="${id}">Lo compré: registrar compra</button>
    <button class="block danger" data-act="sup-del" data-id="${id}">Quitar de la lista</button>`);
}

// ---------- Ajustes ----------
const EMOJIS = ['🐻', '🦊', '🐼', '🐸', '🐧', '🦁', '🐯', '🐨', '🐙', '🦄', '🐶', '🐱', '🏂', '⛷️', '🏔️', '❄️', '🌵', '🍕', '🔥', '⚡', '🎸', '🌈', '👽', '🤖'];

function viewSettings() {
  const m = me(), st = settings();
  const sugg = S.suggestions.slice().sort((a, b) => (a.resolved - b.resolved) || (b.ts - a.ts));
  return `
  <h2 class="sec">Mi perfil</h2>
  <section class="card">
    <div class="prof">${avatar(m, 64)}
    <form data-form="name" class="grow"><input name="n" value="${esc(m.name)}" maxlength="24" aria-label="Nombre"><button class="sm">Guardar</button></form></div>
    <div class="lbl">Ícono</div>
    <div class="emojis">${EMOJIS.map((e) => `<button class="em ${m.emoji === e ? 'on' : ''}" data-act="emoji" data-v="${e}">${e}</button>`).join('')}</div>
    <div class="lbl">Color de fondo</div>
    <div class="colors">${COLORS.map((c) => `<button class="cdot ${m.color === c ? 'on' : ''}" style="background:${c}" data-act="color" data-c="${c}" aria-label="Color"></button>`).join('')}</div>
  </section>

  <h2 class="sec">Mis días de trabajo</h2>
  <section class="card">
    <div id="wgrid">${monthGridHtml(S.wmonth, 'work')}</div>
    <p class="muted small">Toca los días que trabajas. Los demás no los ven en la app; solo se usan para repartir el aseo dando prioridad a quien está libre.</p>
    <button class="block" data-act="week-pattern">Repetir mis días por semana…</button>
  </section>

  <h2 class="sec">Reglas de la pieza</h2>
  <section class="card">
    <form data-form="rules" class="stack">
      <label>Nombre de la pieza <input name="hname" value="${esc(S.meta.house?.name || '')}" maxlength="40"></label>
      <label>🚽 Aseo del baño cada <span class="inl"><input name="banoEvery" type="number" inputmode="numeric" min="1" max="14" value="${st.banoEvery}"> día(s)</span></label>
      <label>🧹 Aseo de la pieza cada <span class="inl"><input name="piezaEvery" type="number" inputmode="numeric" min="1" max="14" value="${st.piezaEvery}"> día(s)</span></label>
      <button class="primary block">Guardar reglas</button></form>
    <p class="muted small">Los cambios de frecuencia corren desde mañana y no tocan los turnos ya hechos.</p>
  </section>

  ${notifCard()}

  <h2 class="sec">Sugerencias</h2>
  <section class="card">
    <p class="muted small">Anónimas. Cualquiera puede reaccionar o marcarlas como resueltas.</p>
    <form data-form="sugg"><textarea name="t" rows="2" maxlength="300" placeholder="Ej: ¿Compramos un mejor trapero?"></textarea><button class="primary block">Publicar</button></form>
    ${sugg.map((s) => { const r = s.reactions || {}; const up = Object.values(r).filter((v) => v === 'up').length, dn = Object.values(r).filter((v) => v === 'down').length;
      return `<div class="sug ${s.resolved ? 'res' : ''}"><p>${esc(s.text)}</p><div class="sa">
        <button class="sm ${r[S.me] === 'up' ? 'on' : ''}" data-act="react" data-id="${s.id}" data-v="up">👍 ${up}</button>
        <button class="sm ${r[S.me] === 'down' ? 'on' : ''}" data-act="react" data-id="${s.id}" data-v="down">👎 ${dn}</button>
        <button class="sm" data-act="resolve" data-id="${s.id}">${s.resolved ? '↩ Reabrir' : '✓ Resuelta'}</button></div></div>`; }).join('')}
  </section>

  <h2 class="sec">Compartir</h2>
  <section class="card">
    <details><summary>Invitar a alguien a la pieza</summary>
      <div class="qr">${qrSvg(inviteUrl())}</div><button class="block" data-act="copy" data-v="${esc(inviteUrl())}">Copiar link de invitación</button></details>
    <details><summary>Usar mi cuenta en otro dispositivo</summary>
      <p class="muted small">Escanea este QR desde tu otro dispositivo. No lo compartas: entra como tú.</p>
      <div class="qr">${qrSvg(personalUrl())}</div><button class="block" data-act="copy" data-v="${esc(personalUrl())}">Copiar mi link</button></details>
    <details><summary>Instalar como app</summary>
      <p class="muted small">iPhone: Safari → Compartir → "Agregar a inicio". Android: Chrome → menú ⋮ → "Instalar app".</p>
      ${installPrompt ? '<button class="primary block" data-act="install">Instalar app</button>' : ''}</details>
    <details><summary>Integrantes</summary>
      ${S.members.map((x) => `<div class="bal">${avatar(x, 24)}<span class="bn">${esc(x.name)}</span><button class="sm" data-act="toggle-member" data-id="${x.id}">${x.active === false ? 'Reactivar' : 'Se fue'}</button></div>`).join('')}
      <p class="muted small">"Se fue" saca a alguien de los turnos futuros sin borrar su historial ni sus cuentas.</p></details>
  </section>
  <button class="block danger" data-act="logout">Salir en este dispositivo</button>`;
}

// ---------- Notificaciones ----------
const pushReady = () => !isDemo && !!(pushConfig && pushConfig.workerUrl);
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
const pushKey = () => 'aseo:push:' + house;
const tz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };
function b64uToBytes(s) { const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)); return Uint8Array.from(b, (c) => c.charCodeAt(0)); }
async function subId(endpoint) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
  return [...new Uint8Array(h)].slice(0, 12).map((x) => x.toString(16).padStart(2, '0')).join('');
}
async function saveSub(sub) {
  const id = await subId(sub.endpoint);
  await S.store.set('push', id, { member: S.me, sub: JSON.stringify(sub), tz: tz(), ts: Date.now() }, true);
  localStorage.setItem(pushKey(), id);
  return id;
}
// Al abrir la app, actualiza la suscripción (por si cambió la zona horaria o quién usa el teléfono).
async function refreshPush() {
  if (!S.me || !pushReady() || !pushSupported() || Notification.permission !== 'granted' || !localStorage.getItem(pushKey())) return;
  try { const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription(); if (sub) await saveSub(sub); else localStorage.removeItem(pushKey()); } catch {}
}
async function pushSubscribe(btn) {
  btn.disabled = true;
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { toast('Permiso denegado'); render(); return; }
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(pushConfig.vapidPublicKey) });
    await saveSub(sub);
    await pushTest();
  } catch (e) { console.error(e); toast('No se pudo activar en este dispositivo'); }
  render();
}
async function pushUnsubscribe() {
  try { const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription(); if (sub) await sub.unsubscribe(); } catch {}
  const id = localStorage.getItem(pushKey()); if (id) await S.store.remove('push', id).catch(() => {});
  localStorage.removeItem(pushKey()); toast('Notificaciones desactivadas'); render();
}
async function pushTest() {
  const id = localStorage.getItem(pushKey()); if (!id) return;
  try {
    const r = await fetch(pushConfig.workerUrl + '/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ house, id }) });
    const j = await r.json(); toast(j.ok ? 'Te enviamos una notificación de prueba' : 'La prueba no llegó al servidor');
  } catch { toast('No se pudo contactar al servidor'); }
}
function notifCard() {
  if (!pushReady()) return '';
  let inner;
  if (!pushSupported() || (isIOS() && !isStandalone())) {
    inner = `<p class="small">Para recibir avisos, primero instala la app en tu pantalla de inicio${isIOS() ? ' (Safari → Compartir → "Agregar a inicio", iOS 16.4 o más nuevo)' : ''} y ábrela desde ahí.</p>`;
  } else if (Notification.permission === 'denied') {
    inner = '<p class="small">Bloqueaste las notificaciones. Actívalas en los ajustes del teléfono para esta app y vuelve aquí.</p>';
  } else if (Notification.permission === 'granted' && localStorage.getItem(pushKey())) {
    inner = `<p class="small">✅ Activadas en este dispositivo.</p>
      <div class="btns"><button class="sm" data-act="push-test">Enviar prueba</button><button class="sm" data-act="push-off">Desactivar</button></div>`;
  } else {
    inner = '<button class="primary block" data-act="push-on">Activar notificaciones</button>';
  }
  return `<h2 class="sec">Notificaciones</h2><section class="card">
    <p class="muted small">Te avisamos a las 10:00 (hora de tu teléfono) cuando te toca aseo, y cuando alguien marca que queda poco o falta un insumo.</p>
    ${inner}</section>`;
}

// ---------- Acciones ----------
async function setChore(id, data) { await S.store.set('chores', id, data); }
// 'missing' se mantiene para compatibilidad con versiones anteriores de la app.
async function setLevel(id, v) {
  await S.store.set('supplies', id, { level: v, missing: v !== 'ok' });
  if (v !== 'ok' && pushReady()) fetch(pushConfig.workerUrl + '/supply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ house, supply: id, by: S.me }) }).catch(() => {});
}

function choreSheet(id) {
  const c = S.chores.find((x) => x.id === id); if (!c) return;
  const t = P.today();
  const mine = c.assignee === S.me;
  const canMark = c.date <= t;
  const statusTxt = c.status === 'done' ? `✓ Hecho por ${nameOf(c.doneBy || c.assignee)}` : c.status === 'missed' ? '✗ No se hizo' : c.locked ? 'Pendiente (cambiado)' : 'Pendiente';
  sheet(`<h3>${TYPE[c.type].icon} ${TYPE[c.type].label} · ${dayLabel(c.date)}</h3>
    <p>${avatar(member(c.assignee), 28)} Turno de <b>${nameOf(c.assignee)}</b></p>
    <p class="muted">${statusTxt}</p>
    <div class="stack">
    ${c.status === 'pending' && canMark ? `<button class="primary block" data-act="done" data-id="${c.id}">${mine ? 'Listo, lo hice ✓' : 'Lo hice yo en su lugar'}</button>
      ${!mine ? `<button class="block" data-act="done-by" data-id="${c.id}">Lo hizo ${nameOf(c.assignee)} ✓</button>` : ''}
      <button class="block" data-act="miss" data-id="${c.id}">No se hizo ✗</button>` : ''}
    ${c.status === 'pending' && mine && c.date >= t ? `<button class="block" data-act="swap" data-id="${c.id}">Proponer cambio</button>` : ''}
    ${c.status !== 'pending' ? `<button class="block" data-act="undo" data-id="${c.id}">Deshacer</button>` : ''}
    </div>`);
}

function swapSheet(id) {
  const c = S.chores.find((x) => x.id === id);
  const t = P.today();
  const opts = live().filter((x) => x.status === 'pending' && x.assignee !== S.me && x.date >= t && x.date <= P.addDays(t, 20) && member(x.assignee))
    .sort((a, b) => a.date.localeCompare(b.date));
  sheet(`<h3>Cambiar tu ${TYPE[c.type].label.toLowerCase()} del ${dayLabel(c.date).toLowerCase()}</h3>
    <p class="muted small">Elige el turno que tomarías a cambio. La otra persona debe aceptar.</p>
    <div class="list">${opts.map((o) => `<button class="row-btn" data-act="swap-pick" data-a="${c.id}" data-b="${o.id}">${TYPE[o.type].icon} ${dayLabel(o.date)} · ${avatar(member(o.assignee), 22)} ${nameOf(o.assignee)}</button>`).join('') || '<p class="muted">No hay turnos disponibles para cambiar.</p>'}</div>`);
}

function purchaseSheet(supplyId) {
  const t = P.today();
  const ms = active();
  sheet(`<h3>Registrar compra</h3>
    <form data-form="buy" class="stack">
      <label>¿Qué compraste?<input name="desc" list="suplist" required maxlength="60" value="${esc(S.supplies.find((s) => s.id === supplyId)?.name || '')}" placeholder="Ej: Papel higiénico x12"></label>
      <datalist id="suplist">${S.supplies.filter((x) => !x.archived).map((s) => `<option value="${esc(s.name)}">`).join('')}</datalist>
      <label>Monto (USD)<input name="amount" type="text" inputmode="decimal" autocomplete="off" required pattern="\\s*\\d+([.,]\\d{1,2})?\\s*" title="Ej: 12,50" placeholder="12,50"></label>
      <label>Pagó<select name="by">${ms.map((m) => `<option value="${m.id}" ${m.id === S.me ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>
      <fieldset><legend>Dividir entre</legend>${ms.map((m) => `<label class="ck"><input type="checkbox" name="among" value="${m.id}" checked> ${esc(m.name)}</label>`).join('')}</fieldset>
      <label>Fecha<input name="date" type="date" value="${t}" max="${t}"></label>
      <label class="file">📷 Foto de la boleta (opcional)<input name="receipt" type="file" accept="image/*"></label>
      <button class="primary block">Guardar</button>
    </form>`);
}

function settleSheet() {
  const bal = P.balances(S.members, S.purchases);
  const tr = P.settle(bal);
  sheet(`<h3>Liquidar cuentas</h3>
    ${tr.length ? `<p class="muted small">Con estas transferencias todos quedan en cero. Marca cada una cuando se pague.</p>
    ${tr.map((x) => `<div class="pur"><div>${avatar(member(x.from), 24)} <b>${nameOf(x.from)}</b> → ${avatar(member(x.to), 24)} <b>${nameOf(x.to)}</b></div>
      <div class="pr"><b>${money(x.amount)}</b><button class="sm primary" data-act="paid" data-from="${x.from}" data-to="${x.to}" data-amount="${x.amount}">Pagado</button></div></div>`).join('')}`
    : '<p>Están todos a mano 👌</p>'}`);
}

function weekPatternSheet() {
  const t = P.today();
  sheet(`<h3>Mis días de trabajo fijos</h3>
    <p class="muted small">Marca los días que trabajas cada semana. Se aplicará a las próximas semanas; después puedes ajustar días sueltos en el calendario.</p>
    <form data-form="pattern" class="stack">
      <div class="wkpick">${DOW.map((d, i) => `<label class="ck"><input type="checkbox" name="d" value="${(i + 1) % 7}"> ${d}</label>`).join('')}</div>
      <label>Hasta<input type="date" name="until" value="${P.addDays(t, 56)}" min="${t}"></label>
      <button class="primary block">Aplicar</button></form>`);
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]'); if (!b || b.tagName === 'INPUT') return;
  const a = b.dataset.act, id = b.dataset.id;
  if (b.tagName === 'A') e.preventDefault();
  const t = P.today();
  switch (a) {
    case 'tab': S.tab = b.dataset.tab; window.scrollTo(0, 0); render(); break;
    case 'month': { const k = b.dataset.kind === 'work' ? 'wmonth' : 'month'; const [y, m] = S[k].split('-').map(Number);
      S[k] = P.ds(new Date(y, m - 1 + Number(b.dataset.d), 1)).slice(0, 7);
      const box = $(k === 'wmonth' ? '#wgrid' : '#mgrid'); if (box) box.innerHTML = monthGridHtml(S[k], b.dataset.kind); break; }
    case 'month-open': monthSheet(); break;
    case 'accounts': accountsSheet(); break;
    case 'sup-open': supplySheet(id); break;
    case 'sup-level': await setLevel(id, b.dataset.v); closeSheet(); break;
    case 'push-on': await pushSubscribe(b); break;
    case 'push-off': await pushUnsubscribe(); break;
    case 'push-test': await pushTest(); break;
    case 'emoji': await S.store.set('members', S.me, { emoji: b.dataset.v }); break;
    case 'chore': choreSheet(id); break;
    case 'day': { const cs = live().filter((c) => c.date === b.dataset.date);
      if (cs.length === 1) choreSheet(cs[0].id);
      else if (cs.length) sheet(`<h3>${dayLabel(b.dataset.date)}</h3><div class="list">${cs.map((c) => choreChip(c)).join('')}</div>`);
      else toast('Sin turnos ese día'); break; }
    case 'done': { const c = S.chores.find((x) => x.id === id); await setChore(id, { status: 'done', doneBy: S.me, doneAt: Date.now(), locked: true }); closeSheet(); toast(c.assignee === S.me ? '¡Bien hecho! ✨' : 'Registrado: lo hiciste tú'); break; }
    case 'done-by': { const c = S.chores.find((x) => x.id === id); await setChore(id, { status: 'done', doneBy: c.assignee, doneAt: Date.now(), locked: true }); closeSheet(); break; }
    case 'miss': await setChore(id, { status: 'missed', locked: true, missedAt: Date.now() }); closeSheet(); toast('Marcado como no cumplido'); break;
    case 'undo': await setChore(id, { status: 'pending', doneBy: null }); closeSheet(); break;
    case 'swap': swapSheet(id); break;
    case 'swap-pick': { const other = S.chores.find((x) => x.id === b.dataset.b);
      await S.store.add('swaps', { from: S.me, to: other.assignee, fromChore: b.dataset.a, toChore: b.dataset.b, status: 'pending', ts: Date.now() });
      closeSheet(); toast('Propuesta enviada'); break; }
    case 'swap-ok': { const s = S.swaps.find((x) => x.id === id);
      const A = S.chores.find((c) => c.id === s.fromChore), B = S.chores.find((c) => c.id === s.toChore);
      if (!A || !B || A.assignee !== s.from || B.assignee !== s.to || A.status !== 'pending' || B.status !== 'pending') { await S.store.set('swaps', id, { status: 'expired' }); toast('Ese cambio ya no es válido'); break; }
      await S.store.batch([{ col: 'chores', id: A.id, data: { assignee: s.to, locked: true } }, { col: 'chores', id: B.id, data: { assignee: s.from, locked: true } }, { col: 'swaps', id, data: { status: 'accepted' } }]);
      toast('Cambio hecho'); break; }
    case 'swap-no': await S.store.set('swaps', id, { status: 'rejected' }); break;
    case 'swap-cancel': for (const s of S.swaps.filter((x) => x.status === 'pending' && x.from === S.me)) await S.store.set('swaps', s.id, { status: 'cancelled' }); break;
    case 'work': { const d = b.dataset.date; if (d < t) { toast('Ese día ya pasó'); break; }
      const w = { ...(me().work || {}) }; const on = !w[d]; if (on) w[d] = true; else delete w[d];
      await S.store.update('members', S.me, { work: w });
      const box = $('#wgrid'); if (box) box.innerHTML = monthGridHtml(S.wmonth, 'work');
      toast(on ? 'Trabajas ese día' : 'Día libre'); break; }
    case 'week-pattern': weekPatternSheet(); break;
    case 'buy': purchaseSheet(b.dataset.supply); break;
    case 'sup-tog': { const s = S.supplies.find((x) => x.id === id); const v = NEXT_LEVEL[levelOf(s)]; await setLevel(id, v);
      if (v !== 'ok') toast(v === 'low' ? 'Avisado: queda poco' : 'Avisado: falta'); break; }
    case 'sup-del': if (confirm('¿Quitar este insumo de la lista?')) { await S.store.set('supplies', id, { archived: true }); closeSheet(); } break;
    case 'settle': settleSheet(); break;
    case 'paid': await S.store.add('purchases', { kind: 'transfer', by: b.dataset.from, among: [b.dataset.to], amount: Number(b.dataset.amount), date: t, ts: Date.now(), desc: 'Pago' });
      settleSheet(); toast('Pago registrado'); break;
    case 'receipt': { const r = await S.store.get('receipts', id); if (r) sheet(`<h3>Boleta</h3><img class="rimg" src="${r.data}" alt="Boleta">`); else toast('No se encontró la foto'); break; }
    case 'pur-del': if (confirm('¿Borrar este registro?')) { await S.store.remove('purchases', id); await S.store.remove('receipts', id).catch(() => {}); } break;
    case 'react': { const s = S.suggestions.find((x) => x.id === id); const r = { ...(s.reactions || {}) };
      if (r[S.me] === b.dataset.v) delete r[S.me]; else r[S.me] = b.dataset.v;
      await S.store.update('suggestions', id, { reactions: r }); break; }
    case 'resolve': { const s = S.suggestions.find((x) => x.id === id); await S.store.set('suggestions', id, { resolved: !s.resolved }); break; }
    case 'color': await S.store.set('members', S.me, { color: b.dataset.c }); break;
    case 'copy': try { await navigator.clipboard.writeText(b.dataset.v); toast('Link copiado'); } catch { prompt('Copia el link:', b.dataset.v); } break;
    case 'install': if (installPrompt) { installPrompt.prompt(); installPrompt = null; } break;
    case 'toggle-member': { const x = member(id); if (x.active !== false && !confirm(`¿${x.name} ya no vive en la pieza? Saldrá de los turnos futuros.`)) break;
      await S.store.set('members', id, { active: x.active === false }); break; }
    case 'logout': if (confirm('¿Salir en este dispositivo? Podrás volver a entrar eligiendo tu nombre.')) { localStorage.removeItem('aseo:me:' + house); S.me = null; render(); } break;
  }
});

document.addEventListener('change', async (e) => {
  if (e.target.dataset.act === 'photo' && e.target.files[0]) {
    const photo = await compress(e.target.files[0], 128, 0.75);
    await S.store.set('members', S.me, { photo }); toast('Foto actualizada');
  }
});

document.addEventListener('submit', async (e) => {
  const f = e.target.closest('[data-form]'); if (!f) return;
  e.preventDefault();
  const fd = new FormData(f);
  switch (f.dataset.form) {
    case 'sup': { const n = fd.get('n').trim(); if (!n) return; await S.store.add('supplies', { name: n, level: 'ok', missing: false, ts: Date.now() }); break; }
    case 'sugg': { const tx = fd.get('t').trim(); if (!tx) return; await S.store.add('suggestions', { text: tx, ts: Date.now(), reactions: {}, resolved: false }); toast('Publicada'); break; }
    case 'name': { const n = fd.get('n').trim(); if (n) { await S.store.set('members', S.me, { name: n }); toast('Guardado'); } break; }
    case 'rules': {
      const cur = settings(), tm = P.addDays(P.today(), 1);
      const banoEvery = Math.min(14, Math.max(1, Math.round(Number(fd.get('banoEvery')) || 1)));
      const piezaEvery = Math.min(14, Math.max(1, Math.round(Number(fd.get('piezaEvery')) || 1)));
      const st = { ...cur, banoEvery, piezaEvery };
      // Al cambiar una frecuencia, el nuevo ritmo parte mañana; el historial no se toca.
      if (banoEvery !== Number(cur.banoEvery)) st.banoAnchor = tm;
      if (piezaEvery !== Number(cur.piezaEvery)) st.piezaAnchor = tm;
      await S.store.set('meta', 'settings', st);
      if (fd.get('hname').trim()) await S.store.set('meta', 'house', { name: fd.get('hname').trim() });
      toast('Reglas guardadas'); break; }
    case 'buy': {
      const btn = f.querySelector('button'); btn.disabled = true; btn.textContent = 'Guardando…';
      const among = fd.getAll('among'); if (!among.length) { toast('Elige al menos una persona'); btn.disabled = false; btn.textContent = 'Guardar'; return; }
      const file = fd.get('receipt');
      const desc = fd.get('desc').trim();
      const id = await S.store.add('purchases', { kind: 'purchase', desc, amount: Math.round(Number(String(fd.get('amount')).trim().replace(',', '.')) * 100) / 100, by: fd.get('by'), among, date: fd.get('date') || P.today(), ts: Date.now(), hasReceipt: !!(file && file.size) });
      if (file && file.size) await S.store.set('receipts', id, { data: await compress(file, 1100, 0.6) }, false);
      const sup = S.supplies.find((s) => !s.archived && s.name.toLowerCase() === desc.toLowerCase());
      if (sup) await setLevel(sup.id, 'ok');
      closeSheet(); toast('Compra registrada'); break; }
    case 'pattern': {
      const dows = fd.getAll('d').map(Number); const until = fd.get('until');
      const w = { ...(me().work || {}) };
      for (let d = P.today(); d <= until; d = P.addDays(d, 1)) { if (dows.includes(P.parse(d).getDay())) w[d] = true; else delete w[d]; }
      await S.store.update('members', S.me, { work: w });
      closeSheet(); toast('Días de trabajo aplicados'); break; }
  }
});

let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; if (S.tab === 'prof') render(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

start();
