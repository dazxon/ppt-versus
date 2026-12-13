// Motor del juego. Corre SÓLO en el navegador del organizador (la sala vive ahí).
// Funciones puras sobre un objeto de estado serializable: se puede guardar en
// localStorage y retomar. `now` y `rng` entran como parámetros para poder testear.

export const MOVES = ['piedra', 'papel', 'tijera'];
const BEATS = { piedra: 'tijera', papel: 'piedra', tijera: 'papel' };

export const LIMITS = { maxPlayers: 64, nameLen: 20 };
export const TIMING = {
  grace: 800,        // ms extra que acepta el host después del deadline (latencia)
  reveal: 2600,      // ms mostrando las dos manos antes de la siguiente
  countdown: 15000,  // ms de cuenta regresiva al largar
  rest: 4000,        // liga: ms mínimos entre una pelea y la siguiente del mismo jugador
  roundBreak: 6000,  // ms entre ronda y ronda
  maxDoubleTimeouts: 2, // a la tercera mano en que nadie juega, se sortea
};

export const DEFAULT_CONFIG = {
  mode: 'torneo',      // 'torneo' | 'liga'
  bestOf: 3,           // 1 | 3 | 5
  turnSec: 10,         // segundos para elegir
  tiebreak: 'matamata',// liga: 'matamata' | 'diferencia'
  hostPlays: true,
};

export function winsNeeded(bestOf) { return Math.floor(bestOf / 2) + 1; }

export function handWinner(a, b) {
  if (!a && !b) return null;
  if (!a) return 'b';
  if (!b) return 'a';
  if (a === b) return 'draw';
  return BEATS[a] === b ? 'a' : 'b';
}

// Puntos de liga: 3 la victoria clara, 2–1 si el que perdió llegó a estar a una mano.
export function leaguePoints(bestOf, winnerScore, loserScore) {
  const need = winsNeeded(bestOf);
  if (bestOf === 1) return [3, 0];
  return loserScore === need - 1 ? [2, 1] : [3, 0];
}

export function sanitizeName(s) {
  return String(s ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.nameLen);
}

export function sanitizeConfig(c = {}) {
  const out = { ...DEFAULT_CONFIG };
  if (c.mode === 'torneo' || c.mode === 'liga') out.mode = c.mode;
  if ([1, 3, 5].includes(c.bestOf)) out.bestOf = c.bestOf;
  if ([5, 10, 15, 30].includes(c.turnSec)) out.turnSec = c.turnSec;
  if (c.tiebreak === 'matamata' || c.tiebreak === 'diferencia') out.tiebreak = c.tiebreak;
  if (typeof c.hostPlays === 'boolean') out.hostPlays = c.hostPlays;
  return out;
}

export function newRoom({ code, hostId, hostName, config, now }) {
  const st = {
    v: 1, code, hostId, createdAt: now, rev: 0,
    config: sanitizeConfig(config),
    phase: 'lobby',             // lobby | playing | finished
    players: [],                // {id, name, joinedAt}
    keys: {},                   // id -> jwk pública ECDH (privado del host, no se publica)
    secret: {},                 // matchId -> {a, b} jugadas aún no reveladas (privado)
    stages: [],                 // {kind: 'torneo'|'liga'|'desempate', label, rounds: [[mid]], cur}
    matches: {},
    breakUntil: null,
    champion: null,
    finishedAt: null,
    log: [],
  };
  if (st.config.hostPlays) addPlayer(st, hostId, hostName, null, now);
  return st;
}

export function addPlayer(st, id, name, pk, now) {
  name = sanitizeName(name) || 'Jugador';
  const existing = st.players.find(p => p.id === id);
  if (existing) {
    // Reconexión: sólo se acepta si trae la misma clave (si no, cualquiera podría
    // hacerse pasar por otro, porque los ids son públicos).
    if (pk && st.keys[id] && JSON.stringify(st.keys[id]) !== JSON.stringify(pk)) return { ok: false, why: 'clave' };
    if (st.phase === 'lobby') existing.name = uniqueName(st, name, id);
    return { ok: true };
  }
  if (st.phase !== 'lobby') return { ok: false, why: 'empezada' };
  if (st.players.length >= LIMITS.maxPlayers) return { ok: false, why: 'llena' };
  st.players.push({ id, name: uniqueName(st, name, id), joinedAt: now });
  if (pk) st.keys[id] = pk;
  return { ok: true };
}

function uniqueName(st, name, id) {
  const taken = new Set(st.players.filter(p => p.id !== id).map(p => p.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let i = 2; ; i++) {
    const n = `${name.slice(0, LIMITS.nameLen - 3)} ${i}`;
    if (!taken.has(n.toLowerCase())) return n;
  }
}

export function removePlayer(st, id) {
  if (st.phase !== 'lobby') return false;
  const n = st.players.length;
  st.players = st.players.filter(p => p.id !== id);
  delete st.keys[id];
  return st.players.length !== n;
}

export function setConfig(st, cfg, hostName, now) {
  if (st.phase !== 'lobby') return;
  st.config = sanitizeConfig({ ...st.config, ...cfg });
  const hostIn = st.players.some(p => p.id === st.hostId);
  if (st.config.hostPlays && !hostIn) addPlayer(st, st.hostId, hostName, null, now);
  if (!st.config.hostPlays && hostIn) removePlayer(st, st.hostId);
}

function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Orden de siembra estándar: 1 vs P, 2 vs P-1… así los byes nunca se cruzan entre sí.
function seedOrder(P) {
  let order = [0];
  while (order.length < P) {
    const n = order.length * 2;
    order = order.flatMap(x => [x, n - 1 - x]);
  }
  return order;
}

export function roundName(roundsTotal, r) {
  const left = roundsTotal - r; // 1 = final
  if (left === 1) return 'Final';
  if (left === 2) return 'Semifinal';
  if (left === 3) return 'Cuartos de final';
  if (left === 4) return 'Octavos de final';
  return `Ronda ${r + 1}`;
}

function mkMatch(st, id, stageIdx, round, a, b) {
  st.matches[id] = {
    id, stage: stageIdx, round, a, b,
    status: 'pending', // pending | live | done | bye
    sa: 0, sb: 0, hands: [], hand: null, doubleTO: 0,
    winner: null, endedAt: null, next: null,
  };
  return st.matches[id];
}

function buildBracket(st, ids, kind, label, prefix, rng) {
  const stageIdx = st.stages.length;
  const seeds = shuffle(ids, rng);
  let P = 1; while (P < seeds.length) P *= 2;
  const order = seedOrder(P);
  const slots = new Array(P).fill(null);
  order.forEach((seed, pos) => { slots[pos] = seed < seeds.length ? seeds[seed] : null; });
  const R = Math.log2(P);
  const rounds = [];
  for (let r = 0; r < R; r++) {
    const count = P >> (r + 1);
    const ids_r = [];
    for (let i = 0; i < count; i++) {
      const id = `${prefix}${r}-${i}`;
      const m = r === 0 ? mkMatch(st, id, stageIdx, r, slots[2 * i], slots[2 * i + 1]) : mkMatch(st, id, stageIdx, r, null, null);
      if (r < R - 1) m.next = { id: `${prefix}${r + 1}-${i >> 1}`, slot: i % 2 === 0 ? 'a' : 'b' };
      ids_r.push(id);
    }
    rounds.push(ids_r);
  }
  st.stages.push({ kind, label, bracket: true, rounds, cur: 0, players: ids.slice() });
  // Byes de la primera ronda: pasan directo.
  for (const id of rounds[0]) {
    const m = st.matches[id];
    if (!m.a || !m.b) { m.status = 'bye'; m.winner = m.a || m.b; m.endedAt = 0; propagate(st, m); }
  }
}

// Método del círculo: todos contra todos, cada jugador a lo sumo un partido por jornada.
function buildLeague(st, ids, rng) {
  const stageIdx = st.stages.length;
  const list = shuffle(ids, rng);
  if (list.length % 2) list.push(null);
  const n = list.length;
  const rounds = [];
  const rest = [];
  let arr = list.slice();
  for (let r = 0; r < n - 1; r++) {
    const ids_r = [];
    let resting = null;
    for (let i = 0; i < n / 2; i++) {
      let a = arr[i], b = arr[n - 1 - i];
      if (r % 2 === 1 && i === 0) [a, b] = [b, a];
      if (!a || !b) { resting = a || b; continue; }
      const id = `l${r}-${i}`;
      mkMatch(st, id, stageIdx, r, a, b);
      ids_r.push(id);
    }
    rounds.push(ids_r);
    rest.push(resting);
    arr = [arr[0], arr[n - 1], ...arr.slice(1, n - 1)];
  }
  st.stages.push({ kind: 'liga', label: 'Liga', bracket: false, rounds, rest, cur: 0, players: ids.slice() });
}

export function start(st, now, rng = Math.random) {
  if (st.phase !== 'lobby' || st.players.length < 2) return false;
  st.phase = 'playing';
  const ids = st.players.map(p => p.id);
  if (st.config.mode === 'torneo') buildBracket(st, ids, 'torneo', 'Torneo', 't', rng);
  else buildLeague(st, ids, rng);
  st.startAt = now + TIMING.countdown;
  return true;
}

function curStage(st) { return st.stages[st.stages.length - 1]; }

function startRound(st, now, available = null) {
  const stage = curStage(st);
  st.breakUntil = null;
  if (!stage.bracket) { scheduleLeague(st, stage, now, available); return; }
  for (const id of stage.rounds[stage.cur]) {
    const m = st.matches[id];
    if (m.status === 'pending' && m.a && m.b) startMatch(st, m, now);
  }
}

function startMatch(st, m, now) {
  m.status = 'live';
  newHand(st, m, now);
}

function newHand(st, m, now) {
  const n = m.hands.length + 1;
  m.hand = { n, startedAt: now, deadline: now + st.config.turnSec * 1000, picked: { a: false, b: false } };
  st.secret[m.id] = {};
}

export function sideOf(m, pid) { return m.a === pid ? 'a' : m.b === pid ? 'b' : null; }

export function liveMatchOf(st, pid) {
  return Object.values(st.matches).find(m => m.status === 'live' && (m.a === pid || m.b === pid)) || null;
}

export function pick(st, pid, matchId, handN, move, now) {
  const m = st.matches[matchId];
  if (!m || m.status !== 'live' || !m.hand || m.hand.n !== handN) return false;
  if (!MOVES.includes(move)) return false;
  const side = sideOf(m, pid);
  if (!side || m.hand.picked[side]) return false;
  if (now > m.hand.deadline + TIMING.grace) return false;
  st.secret[m.id][side] = move;
  m.hand.picked[side] = true;
  return true;
}

function resolveHand(st, m, now, rng) {
  const sec = st.secret[m.id] || {};
  let w = handWinner(sec.a, sec.b);
  let how = 'normal';
  if (!sec.a && !sec.b) {
    m.doubleTO++;
    if (m.doubleTO > TIMING.maxDoubleTimeouts) { w = rng() < 0.5 ? 'a' : 'b'; how = 'sorteo'; m.doubleTO = 0; }
    else how = 'nadie';
  } else {
    m.doubleTO = 0;
    if (!sec.a || !sec.b) how = 'tiempo';
  }
  m.hands.push({ n: m.hand.n, a: sec.a || null, b: sec.b || null, w: w === null ? 'none' : w, how, at: now });
  if (w === 'a') m.sa++;
  if (w === 'b') m.sb++;
  m.hand = null;
  delete st.secret[m.id];
  const need = winsNeeded(st.config.bestOf);
  if (m.sa >= need || m.sb >= need) {
    m.status = 'done';
    m.winner = m.sa > m.sb ? m.a : m.b;
    m.endedAt = now;
    propagate(st, m);
  } else {
    m.revealUntil = now + TIMING.reveal;
  }
}

function propagate(st, m) {
  if (!m.next) return;
  const nx = st.matches[m.next.id];
  nx[m.next.slot] = m.winner;
}

// Avanza el reloj. Devuelve true si cambió algo (hay que publicar).
export function tick(st, now, rng = Math.random, available = null) {
  if (st.phase !== 'playing') return false;
  if (st.startAt) {
    if (now < st.startAt) return false;
    st.startAt = null;
    startRound(st, now, available);
    return true;
  }
  let changed = false;
  for (const m of Object.values(st.matches)) {
    if (m.status !== 'live') continue;
    if (m.hand) {
      const both = m.hand.picked.a && m.hand.picked.b;
      if (both || now > m.hand.deadline + TIMING.grace) { resolveHand(st, m, now, rng); changed = true; }
    } else if (m.revealUntil && now >= m.revealUntil) {
      m.revealUntil = null;
      newHand(st, m, now);
      changed = true;
    }
  }
  const stage = curStage(st);
  let stageDone;
  if (stage.bracket) {
    stageDone = stage.rounds[stage.cur].every(id => ['done', 'bye'].includes(st.matches[id].status));
  } else {
    if (scheduleLeague(st, stage, now, available)) changed = true;
    stageDone = stage.rounds.every(r => r.every(id => st.matches[id].status === 'done'));
    if (stageDone) stage.cur = stage.rounds.length - 1;
  }
  if (stageDone) {
    if (st.breakUntil === null) {
      st.breakUntil = now + (isLastRound(st) ? 2500 : TIMING.roundBreak);
      changed = true;
    } else if (now >= st.breakUntil) {
      advance(st, now, rng, available);
      changed = true;
    }
  }
  return changed;
}

// Liga sin esperar la fecha: cada pelea arranca apenas sus dos jugadores están libres
// (y conectados, si se sabe). Se respeta el orden del fixture como prioridad.
function scheduleLeague(st, stage, now, available) {
  const all = stage.rounds.flat().map(id => st.matches[id]);
  const busy = new Set();
  for (const m of all) {
    if (m.status === 'live') { busy.add(m.a); busy.add(m.b); }
    if (m.status === 'done' && now - m.endedAt < TIMING.rest) { busy.add(m.a); busy.add(m.b); }
  }
  const pending = all.filter(m => m.status === 'pending');
  let started = false;
  const tryStart = strict => {
    for (const m of pending) {
      if (m.status !== 'pending' || busy.has(m.a) || busy.has(m.b)) continue;
      if (strict && available && !(available.has(m.a) && available.has(m.b))) continue;
      startMatch(st, m, now);
      busy.add(m.a); busy.add(m.b);
      started = true;
    }
  };
  tryStart(true);
  // Si nadie está jugando y lo que queda es de gente desconectada, se juega igual (pierden por tiempo).
  if (!started && pending.length && !all.some(m => m.status === 'live') && busy.size === 0) tryStart(false);
  // Fecha "actual" = la más atrasada que todavía tiene peleas sin terminar.
  const idx = stage.rounds.findIndex(r => r.some(id => st.matches[id].status !== 'done'));
  if (idx >= 0) stage.cur = idx;
  return started;
}

function isLastRound(st) {
  const stage = curStage(st);
  return stage.cur === stage.rounds.length - 1;
}

function advance(st, now, rng, available) {
  const stage = curStage(st);
  if (stage.cur < stage.rounds.length - 1) {
    stage.cur++;
    startRound(st, now, available);
    return;
  }
  // Terminó la etapa.
  if (stage.bracket) {
    const fin = st.matches[stage.rounds[stage.rounds.length - 1][0]];
    finish(st, fin.winner, now);
    return;
  }
  // Liga: ver si hay empate en la punta.
  const table = standings(st, st.stages.indexOf(stage));
  const top = table[0];
  let tied = table.filter(r => r.pts === top.pts);
  if (st.config.tiebreak === 'diferencia') {
    tied = tied.filter(r => r.dif === top.dif && r.hf === top.hf && r.pg === top.pg);
  }
  if (tied.length === 1) { finish(st, top.id, now); return; }
  buildBracket(st, tied.map(r => r.id), 'desempate', 'Desempate', `d${st.stages.length}-`, rng);
  startRound(st, now, available);
}

function finish(st, champion, now) {
  st.phase = 'finished';
  st.champion = champion;
  st.finishedAt = now;
  st.breakUntil = null;
}

export function standings(st, stageIdx = 0) {
  const stage = st.stages[stageIdx];
  if (!stage) return [];
  const rows = {};
  for (const id of stage.players) rows[id] = { id, pj: 0, pg: 0, pp: 0, pts: 0, hf: 0, hc: 0, dif: 0 };
  for (const m of Object.values(st.matches)) {
    if (m.stage !== stageIdx || m.status !== 'done') continue;
    const A = rows[m.a], B = rows[m.b];
    A.pj++; B.pj++;
    A.hf += m.sa; A.hc += m.sb; B.hf += m.sb; B.hc += m.sa;
    const aWon = m.winner === m.a;
    const [pw, pl] = leaguePoints(st.config.bestOf, Math.max(m.sa, m.sb), Math.min(m.sa, m.sb));
    if (aWon) { A.pg++; B.pp++; A.pts += pw; B.pts += pl; } else { B.pg++; A.pp++; B.pts += pw; A.pts += pl; }
  }
  const out = Object.values(rows);
  out.forEach(r => { r.dif = r.hf - r.hc; });
  out.sort((x, y) => y.pts - x.pts || y.pg - x.pg || y.dif - x.dif || y.hf - x.hf);
  return out;
}

// Lo que se publica: sin jugadas secretas ni claves.
export function publicView(st, now) {
  const { secret, keys, log, ...rest } = st;
  return { ...rest, now };
}

// Revancha: vuelve al lobby con los mismos jugadores.
export function rematch(st) {
  st.phase = 'lobby';
  st.stages = []; st.matches = {}; st.secret = {};
  st.breakUntil = null; st.champion = null; st.finishedAt = null; st.startAt = null;
}
