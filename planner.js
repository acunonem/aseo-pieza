// Lógica pura: fechas, puntajes, asignación de turnos y saldos de insumos.

export const DEFAULTS = { ptsBano: 2, ptsPieza: 1, banoEvery: 1, piezaEvery: 3, startDate: null, horizon: 21 };

export function ds(d) {
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}
export function parse(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
export function addDays(s, n) { const d = parse(s); d.setDate(d.getDate() + n); return ds(d); }
export function today() { return ds(new Date()); }
export function diffDays(a, b) { return Math.round((parse(b) - parse(a)) / 86400000); }

export function pointsOf(type, settings) {
  return type === 'bano' ? Number(settings.ptsBano) : Number(settings.ptsPieza);
}

// Puntaje = puntos de turnos hechos − puntos de turnos no cumplidos + ajuste inicial.
export function scores(members, chores, settings) {
  const s = {};
  members.forEach((m) => { s[m.id] = { done: 0, missed: 0, offset: Number(m.offset || 0), total: 0, nDone: 0, nMissed: 0 }; });
  chores.forEach((c) => {
    const p = pointsOf(c.type, settings);
    if (c.status === 'done' && s[c.doneBy || c.assignee]) { s[c.doneBy || c.assignee].done += p; s[c.doneBy || c.assignee].nDone++; }
    if (c.status === 'missed' && s[c.assignee]) { s[c.assignee].missed += p; s[c.assignee].nMissed++; }
  });
  Object.values(s).forEach((v) => { v.total = v.done - v.missed + v.offset; });
  return s;
}

export function isWorking(member, date) { return !!(member.work && member.work[date]); }

// Cada tarea se repite cada N días contando desde su ancla (la fecha en que se fijó la frecuencia).
function dueEvery(date, every, anchor) {
  const n = Math.max(1, Number(every) || 1);
  const k = diffDays(anchor || date, date);
  return ((k % n) + n) % n === 0;
}
export function typesDue(date, settings) {
  const t = [];
  if (dueEvery(date, settings.banoEvery, settings.banoAnchor || settings.startDate)) t.push('bano');
  if (dueEvery(date, settings.piezaEvery, settings.piezaAnchor || settings.startDate)) t.push('pieza');
  return t;
}

// Devuelve los cambios a escribir: [{id, data}] para turnos futuros no fijados.
// Determinista: dos dispositivos con los mismos datos llegan al mismo resultado.
export function plan(members, chores, settings, from = today()) {
  const active = members.filter((m) => m.active !== false).sort((a, b) => a.id.localeCompare(b.id));
  if (!active.length) return [];
  const byId = Object.fromEntries(chores.map((c) => [c.id, c]));
  const sc = scores(active, chores, settings);
  const proj = Object.fromEntries(active.map((m) => [m.id, sc[m.id].total]));
  // Hoy queda fijo, salvo que haya cambiado la cantidad de integrantes desde que se asignó.
  const isFixed = (c, date) => c && c.status !== 'cancelled' && (c.status !== 'pending' || c.locked || date < from || (date === from && c.n === active.length));
  const isActive = (id) => active.some((m) => m.id === id);

  // Los turnos pendientes fijos (hoy, cambiados, etc.) ya cuentan como carga proyectada.
  chores.forEach((c) => {
    if (c.status === 'pending' && c.date >= from && isActive(c.assignee) && isFixed(c, c.date)) {
      proj[c.assignee] += pointsOf(c.type, settings);
    }
  });

  const out = [];
  const lastTurn = {};
  const H = Number(settings.horizon || 21);
  for (let i = 0; i < H; i++) {
    const date = addDays(from, i);
    const dayAssigned = [];
    // Primero el baño (vale más), luego la pieza.
    for (const type of typesDue(date, settings)) {
      const id = `${date}_${type}`;
      const ex = byId[id];
      if (isFixed(ex, date) && isActive(ex.assignee)) { dayAssigned.push(ex.assignee); lastTurn[ex.assignee] = date; continue; }
      const pts = pointsOf(type, settings);
      let best = null, bestKey = Infinity;
      for (const m of active) {
        let key = proj[m.id];
        if (isWorking(m, date)) key += 1000;           // trabajar ese día = preferencia, no restricción
        if (dayAssigned.includes(m.id)) key += 0.5;      // evita dos tareas el mismo día
        if (lastTurn[m.id] === addDays(date, -1)) key += 0.25; // evita días seguidos
        if (key < bestKey - 1e-9) { bestKey = key; best = m; }
      }
      proj[best.id] += pts;
      dayAssigned.push(best.id);
      lastTurn[best.id] = date;
      if (!ex || ex.assignee !== best.id || ex.status !== 'pending' || ex.n !== active.length) {
        out.push({ id, data: { date, type, assignee: best.id, status: 'pending', locked: false, n: active.length } });
      }
    }
  }
  // Turnos planificados que ya no corresponden (cambió la frecuencia): se marcan cancelados, no se borran.
  const end = addDays(from, H - 1);
  chores.forEach((c) => {
    if (c.status === 'pending' && c.date >= from && c.date <= end && !isFixed(c, c.date) && !typesDue(c.date, settings).includes(c.type)) {
      out.push({ id: c.id, data: { status: 'cancelled' } });
    }
  });
  return out;
}

// Saldos tipo Tricount: positivo = le deben; negativo = debe.
export function balances(members, purchases) {
  const b = Object.fromEntries(members.map((m) => [m.id, 0]));
  purchases.forEach((p) => {
    const among = (p.among && p.among.length ? p.among : members.filter((m) => m.active !== false).map((m) => m.id))
      .filter((id) => id in b);
    if (!among.length || !(p.by in b)) return;
    const amt = Number(p.amount) || 0;
    b[p.by] += amt;
    among.forEach((id) => { b[id] -= amt / among.length; });
  });
  return b;
}

// Transferencias mínimas para dejar todos los saldos en cero (calcula en centavos).
export function settle(bal) {
  const deb = [], cred = [];
  Object.entries(bal).forEach(([id, v]) => {
    const c = Math.round(v * 100);
    if (c < 0) deb.push({ id, v: -c }); else if (c > 0) cred.push({ id, v: c });
  });
  deb.sort((a, b) => b.v - a.v); cred.sort((a, b) => b.v - a.v);
  const t = [];
  let i = 0, j = 0;
  while (i < deb.length && j < cred.length) {
    const x = Math.min(deb[i].v, cred[j].v);
    if (x > 1) t.push({ from: deb[i].id, to: cred[j].id, amount: x / 100 }); // ignora diferencias de 1 centavo por redondeo
    deb[i].v -= x; cred[j].v -= x;
    if (deb[i].v === 0) i++;
    if (cred[j].v === 0) j++;
  }
  return t;
}

// Quién debería comprar lo próximo: el que tiene el saldo más negativo.
export function nextBuyer(members, bal) {
  const act = members.filter((m) => m.active !== false);
  if (!act.length) return null;
  return act.slice().sort((a, b) => (bal[a.id] - bal[b.id]) || a.id.localeCompare(b.id))[0];
}
