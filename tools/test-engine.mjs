// Prueba del motor: simula salas completas con jugadas al azar, timeouts y ausentes.
// Uso: node tools/test-engine.mjs
import * as E from '../js/engine.js';
import assert from 'node:assert/strict';

function seeded(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

function simulate({ n, mode, bestOf, tiebreak = 'matamata', seed, afk = 0, hostPlays = true }) {
  const rng = seeded(seed);
  let now = 1_000_000;
  const st = E.newRoom({ code: 'TEST01', hostId: 'p0', hostName: 'Host', config: { mode, bestOf, tiebreak, hostPlays, turnSec: 5 }, now });
  for (let i = 1; i < n + (hostPlays ? 0 : 1); i++) E.addPlayer(st, 'p' + i, 'J' + i, { k: i }, now);
  assert.equal(st.players.length, n);
  assert.ok(E.start(st, now, rng));
  const afkSet = new Set(st.players.slice(0, afk).map(p => p.id));
  assert.equal(Object.values(st.matches).filter(m => m.status === 'live').length, 0, 'nada arranca durante la cuenta regresiva');
  E.tick(st, now + E.TIMING.countdown - 1, rng);
  assert.equal(Object.values(st.matches).filter(m => m.status === 'live').length, 0);
  now += E.TIMING.countdown;
  const online = new Set(st.players.map(p => p.id).filter(id => !afkSet.has(id)));
  let steps = 0, adelanto = false;
  while (st.phase === 'playing') {
    assert.ok(++steps < 200000, 'no termina');
    for (const m of Object.values(st.matches)) {
      if (m.status !== 'live' || !m.hand) continue;
      for (const side of ['a', 'b']) {
        const pid = m[side];
        if (afkSet.has(pid) || m.hand.picked[side]) continue;
        if (rng() < 0.3) E.pick(st, pid, m.id, m.hand.n, E.MOVES[Math.floor(rng() * 3)], now);
      }
    }
    now += 500;
    E.tick(st, now, rng, online);
    const live = Object.values(st.matches).filter(m => m.status === 'live');
    const seen = live.flatMap(m => [m.a, m.b]);
    assert.equal(new Set(seen).size, seen.length, 'nadie juega dos peleas a la vez');
    if (mode === 'liga' && st.stages.length === 1) {
      const st0 = st.stages[0];
      if (live.some(m => m.round > st0.cur)) adelanto = true;
    }
  }
  if (mode === 'liga' && n >= 5 && !afk) assert.ok(adelanto, 'en liga se adelantan peleas de fechas siguientes');
  assert.equal(st.phase, 'finished');
  assert.ok(st.players.some(p => p.id === st.champion), 'campeón válido');
  const need = E.winsNeeded(bestOf);
  for (const m of Object.values(st.matches)) {
    if (m.status === 'done') {
      assert.equal(Math.max(m.sa, m.sb), need);
      assert.ok(Math.min(m.sa, m.sb) < need);
      assert.ok(m.winner === m.a || m.winner === m.b);
    } else assert.ok(m.status === 'bye', `partido ${m.id} quedó ${m.status}`);
  }
  if (mode === 'liga') {
    const lg = Object.values(st.matches).filter(m => m.stage === 0);
    assert.equal(lg.length, n * (n - 1) / 2, 'todos contra todos');
    const pairs = new Set(lg.map(m => [m.a, m.b].sort().join('|')));
    assert.equal(pairs.size, lg.length, 'sin cruces repetidos');
    for (const r of st.stages[0].rounds) {
      const seen = r.flatMap(id => [st.matches[id].a, st.matches[id].b]);
      assert.equal(new Set(seen).size, seen.length, 'nadie juega dos veces por jornada');
    }
    const table = E.standings(st, 0);
    const tied = table.filter(r => r.pts === table[0].pts);
    if (tiebreak === 'matamata') assert.equal(st.stages.length, tied.length > 1 ? 2 : 1);
    if (st.stages.length === 1) assert.equal(st.champion, table[0].id);
  } else {
    const rounds = st.stages[0].rounds.length;
    assert.equal(2 ** rounds >= n && 2 ** (rounds - 1) < n, true);
  }
  // La vista pública nunca lleva jugadas secretas ni claves.
  const pub = JSON.stringify(E.publicView(st, now));
  assert.ok(!pub.includes('"secret"') && !pub.includes('"keys"'));
  return st;
}

let count = 0;
for (const mode of ['torneo', 'liga'])
  for (const bestOf of [1, 3, 5])
    for (const n of [2, 3, 4, 5, 7, 8, 9, 13, 16])
      for (const seed of [1, 2, 3]) {
        simulate({ n, mode, bestOf, seed, tiebreak: seed === 3 ? 'diferencia' : 'matamata', afk: seed === 2 ? 1 : 0, hostPlays: seed !== 1 });
        count++;
      }

// Reglas puntuales.
assert.equal(E.handWinner('piedra', 'tijera'), 'a');
assert.equal(E.handWinner('papel', 'tijera'), 'b');
assert.equal(E.handWinner('papel', 'papel'), 'draw');
assert.equal(E.handWinner(null, 'papel'), 'b');
assert.equal(E.handWinner(null, null), null);
assert.deepEqual(E.leaguePoints(3, 2, 0), [3, 0]);
assert.deepEqual(E.leaguePoints(3, 2, 1), [2, 1]);
assert.deepEqual(E.leaguePoints(1, 1, 0), [3, 0]);
assert.deepEqual(E.leaguePoints(5, 3, 1), [3, 0]);
assert.deepEqual(E.leaguePoints(5, 3, 2), [2, 1]);

// Nadie juega nunca: se sortea a la tercera y el partido termina igual.
{
  let now = 0;
  const st = E.newRoom({ code: 'X', hostId: 'h', hostName: 'H', config: { bestOf: 1 }, now });
  E.addPlayer(st, 'z', 'Z', { k: 1 }, now);
  E.start(st, now, Math.random);
  while (st.phase === 'playing') { now += 1000; E.tick(st, now, Math.random, new Set()); }
  const m = Object.values(st.matches)[0];
  assert.equal(m.hands.at(-1).how, 'sorteo');
}

// Seguridad básica de identidad.
{
  const st = E.newRoom({ code: 'X', hostId: 'h', hostName: 'H', config: {}, now: 0 });
  assert.ok(E.addPlayer(st, 'z', 'Z', { k: 1 }, 0).ok);
  assert.equal(E.addPlayer(st, 'z', 'Impostor', { k: 2 }, 0).ok, false, 'no se cambia la clave');
  assert.equal(E.addPlayer(st, 'y', '<b>Z</b>', { k: 3 }, 0).ok, true);
  assert.equal(st.players.at(-1).name, 'bZ/b');
  assert.ok(!E.pick(st, 'y', 'nada', 1, 'piedra', 0));
}

console.log(`ok: ${count} salas simuladas + casos puntuales`);
