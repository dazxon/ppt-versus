import * as E from './engine.js';
import { hostRoom, findRoom, loadOrCreateIdentity, sharedKey, sealFor, openFrom } from './net.js';

const $app = document.getElementById('app');
const $red = document.getElementById('estado-red');
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const NOMBRES = { piedra: 'Piedra', papel: 'Papel', tijera: 'Tijera' };
const HOST_SAVE = code => 'ppt-host-' + code;

const S = {
  me: null, name: localStorage.getItem('ppt-name') || '',
  role: null, room: null, code: null, broker: 0,
  eng: null,          // estado completo (sólo host)
  st: null,           // vista pública (todos)
  offsets: [], offset: 0, lastMsgAt: 0,
  seen: {}, banned: [],
  pending: null,      // jugada propia a reintentar hasta que el host la confirme
  myPick: {},         // matchId:n -> jugada (para mostrarla)
  joinSentAt: 0,
  regions: {},
  hostKey: null,
};

// ---------- utilidades ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ico = (m, cls = '') => `<svg class="ico ${cls}" viewBox="0 0 100 100" aria-hidden="true"><use href="#i-${m}"/></svg>`;
const hostNow = () => Date.now() + S.offset;
const nameOf = id => S.st?.players.find(p => p.id === id)?.name ?? (id ? '—' : 'a definir');
const inRoom = () => S.st?.players.some(p => p.id === S.me.id);
const roomUrl = () => `${location.origin}${location.pathname}#${S.code}${S.broker ? '.' + S.broker : ''}`;

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 2200);
}

function newCode() {
  const r = crypto.getRandomValues(new Uint8Array(6));
  return [...r].map(x => ALPHA[x % ALPHA.length]).join('');
}

function parseHash() {
  const h = decodeURIComponent(location.hash.slice(1)).toUpperCase().replace(/[^A-Z0-9.]/g, '');
  const [code, b] = h.split('.');
  if (!code || code.length !== 6 || [...code].some(c => !ALPHA.includes(c))) return null;
  return { code, broker: b ? Number(b) || 0 : null };
}

function setRegion(id, html) {
  const el = document.getElementById(id);
  if (!el) return;
  if (S.regions[id] === html && el.dataset.filled) return;
  S.regions[id] = html; el.dataset.filled = '1';
  el.innerHTML = html;
}

function screen(key, html) {
  if ($app.dataset.screen !== key) {
    $app.dataset.screen = key;
    $app.innerHTML = html;
    S.regions = {};
    return true;
  }
  return false;
}

let wakeLock = null;
async function keepAwake() {
  try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch { /* sin permiso */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.role) keepAwake(); });

// ---------- inicio ----------
function renderHome(prefill = '') {
  $app.dataset.screen = 'home';
  $app.innerHTML = `
  <section class="portada">
    <h1>Piedra, papel o tijera <span>mano a mano</span></h1>
    <p class="bajada">Armá una sala, pasá el link y que se arme el <b>torneo</b> o la <b>liga</b>. Gana el que llega primero a las manos que pide la serie.</p>
    <div class="trio" aria-hidden="true">${ico('piedra', 'c-a')}${ico('papel', 'c-y')}${ico('tijera', 'c-b')}</div>
  </section>
  <section class="tarjeta inicio">
    <label class="campo">
      <span>Tu nombre</span>
      <input id="nombre" type="text" maxlength="${E.LIMITS.nameLen}" autocomplete="nickname" enterkeyhint="done" placeholder="Cómo te van a ver" value="${esc(S.name)}">
    </label>
    <div class="dos">
      <div class="bloque">
        <h2>Crear una sala</h2>
        <p>Vos organizás: elegís el modo, esperás a que entren y largás.</p>
        <button class="btn grande primario" data-act="crear">Crear sala</button>
      </div>
      <form class="bloque" data-form="unirse" autocomplete="off">
        <h2>Entrar a una sala</h2>
        <label class="campo">
          <span>Código de sala</span>
          <input id="codigo" class="codigo-in" type="text" inputmode="text" maxlength="6" autocapitalize="characters" spellcheck="false" placeholder="ABC123" value="${esc(prefill)}">
        </label>
        <button class="btn grande" type="submit">Entrar</button>
      </form>
    </div>
  </section>
  <section class="reglas">
    <h2>Cómo se juega</h2>
    <ol>
      <li><b>Mano a mano.</b> Los dos eligen a la vez y tienen unos segundos para hacerlo. Si alguien no elige, pierde la mano; si empatan, se repite.</li>
      <li><b>Torneo.</b> Se sortea el cuadro y el que gana la serie pasa de ronda. Si el número no cierra, algunos pasan directo en la primera.</li>
      <li><b>Liga.</b> Todos contra todos. Ganar la serie sin que el rival llegue a estar a una mano vale <b>3</b>; ganarla ajustada vale <b>2</b> y el que pierde se lleva <b>1</b>. Si hay empate arriba, se define con un mata-mata o por diferencia de manos.</li>
    </ol>
  </section>`;
  const nom = document.getElementById('nombre');
  if (!S.name) nom.focus(); else if (prefill) document.getElementById('codigo').focus();
}

function renderJoin(code) {
  $app.dataset.screen = 'join';
  $app.innerHTML = `
  <section class="portada chica">
    <p class="kicker">Te invitaron a la sala</p>
    <h1 class="codigo-grande">${esc(code)}</h1>
  </section>
  <form class="tarjeta angosta" data-form="entrar" autocomplete="off">
    <label class="campo">
      <span>Tu nombre</span>
      <input id="nombre" type="text" maxlength="${E.LIMITS.nameLen}" autocomplete="nickname" enterkeyhint="go" placeholder="Cómo te van a ver" value="${esc(S.name)}" required>
    </label>
    <button class="btn grande primario" type="submit">Entrar a jugar</button>
    <a class="btn link" href="./">Volver al inicio</a>
  </form>`;
  document.getElementById('nombre').focus();
}

function renderMsg(title, text, back = true) {
  $app.dataset.screen = 'msg';
  // title y text vienen armados por el propio código; lo dinámico ya pasa por esc().
  $app.innerHTML = `<section class="tarjeta angosta centro"><h1 class="titulo">${title}</h1><p>${text}</p>${back ? '<a class="btn" href="./">Volver al inicio</a>' : ''}</section>`; // sec-guard: allow SEC-WEB-001 los llamadores escapan lo dinámico con esc()
}

function readName() {
  // Sin campo en pantalla (entrada directa por link con nombre ya guardado) vale el guardado.
  const input = document.getElementById('nombre');
  const v = E.sanitizeName(input ? input.value : S.name);
  if (!v) { toast('Poné tu nombre primero'); document.getElementById('nombre')?.focus(); return null; }
  S.name = v; localStorage.setItem('ppt-name', v);
  return v;
}

// ---------- organizador ----------
async function createRoom() {
  const name = readName(); if (!name) return;
  renderMsg('Armando la sala…', 'Conectando con el relay.', false);
  const code = newCode();
  try {
    const room = await hostRoom(code);
    S.code = code; S.broker = room.brokerIdx;
    S.eng = E.newRoom({ code, hostId: S.me.id, hostName: name, config: {}, now: Date.now() });
    S.eng.broker = room.brokerIdx;
    startHost(room);
    history.replaceState(null, '', '#' + code + (S.broker ? '.' + S.broker : ''));
  } catch (e) {
    renderMsg('No pudimos crear la sala', esc(e.message));
  }
}

async function resumeHost(code, saved) {
  renderMsg('Retomando tu sala…', 'Reconectando.', false);
  S.code = code; S.eng = saved;
  S.name = S.eng.players.find(p => p.id === S.me.id)?.name || S.name;
  try {
    const room = await hostRoom(code);
    S.broker = room.brokerIdx; S.eng.broker = room.brokerIdx;
    startHost(room);
  } catch (e) { renderMsg('No pudimos reconectar', esc(e.message)); }
}

function startHost(room) {
  S.role = 'host'; S.room = room;
  S.banned = S.eng.banned || [];
  room.addEventListener('input', e => onInput(e.detail));
  room.addEventListener('status', e => showNet(e.detail));
  showNet(room.status);
  publish(true);
  setInterval(() => { if (E.tick(S.eng, Date.now())) publish(); }, 150);
  setInterval(() => publish(true), 4000);
  keepAwake();
  window.addEventListener('beforeunload', ev => {
    if (S.eng.phase === 'playing') { ev.preventDefault(); ev.returnValue = ''; }
  });
}

let pubTimer = null, pubDirty = false;
// Publica el estado con un tope de ~8 por segundo; lo que llega en el medio sale al final.
function publish(force = false) {
  pubDirty = true;
  if (pubTimer && !force) return;
  doPublish();
}

function doPublish() {
  clearTimeout(pubTimer);
  pubDirty = false;
  pubTimer = setTimeout(() => { pubTimer = null; if (pubDirty) doPublish(); }, 120);
  S.eng.rev++;
  S.eng.banned = S.banned;
  localStorage.setItem(HOST_SAVE(S.code), JSON.stringify(S.eng));
  const now = Date.now();
  for (const id in S.seen) if (now - S.seen[id] > 120000) delete S.seen[id];
  const view = { ...E.publicView(S.eng, now), hostPk: S.me.pub, seen: { ...S.seen, [S.me.id]: now } };
  S.room.publishState(view);
  onState(view, true);
}

async function onInput(msg) {
  if (!msg || typeof msg.id !== 'string' || msg.id.length > 40) return;
  const now = Date.now();
  S.seen[msg.id] = now;
  if (msg.t === 'join') {
    if (S.banned.includes(msg.id)) return;
    const pk = msg.pk && typeof msg.pk.x === 'string' && typeof msg.pk.y === 'string' ? { kty: 'EC', crv: 'P-256', x: msg.pk.x, y: msg.pk.y } : null;
    if (!pk) return;
    const r = E.addPlayer(S.eng, msg.id, msg.name, pk, now);
    if (r.ok) publish();
  } else if (msg.t === 'move' && typeof msg.c === 'string') {
    const pk = S.eng.keys[msg.id];
    if (!pk) return;
    try {
      const k = await sharedKey(S.me.priv, pk);
      const mv = await openFrom(k, msg.c);
      if (E.pick(S.eng, msg.id, mv.m, mv.n, mv.mv, Date.now())) { E.tick(S.eng, Date.now()); publish(); }
    } catch { /* clave equivocada */ }
  } else if (msg.t === 'leave') {
    if (E.removePlayer(S.eng, msg.id)) publish();
  }
}

// ---------- invitado ----------
async function joinRoom(code, brokerHint) {
  const name = readName(); if (!name) return;
  renderMsg('Buscando la sala…', `Entrando a <b>${esc(code)}</b>.`, false);
  const found = await findRoom(code, brokerHint);
  if (!found) {
    renderMsg('No encontramos esa sala', `No hay ninguna sala abierta con el código <b>${esc(code)}</b>. Revisá el código: la sala existe mientras quien la creó la tenga abierta.`);
    return;
  }
  S.role = 'guest'; S.room = found.room; S.code = code; S.broker = found.room.brokerIdx;
  history.replaceState(null, '', '#' + code + (S.broker ? '.' + S.broker : ''));
  found.room.addEventListener('state', e => onState(e.detail));
  found.room.addEventListener('status', e => showNet(e.detail));
  showNet(found.room.status);
  onState(found.state);
  setInterval(guestTick, 1200);
  keepAwake();
}

async function guestTick() {
  if (!S.st) return;
  S.room.send({ t: 'ping', id: S.me.id });
  if (S.st.phase === 'lobby' && !inRoom() && !(S.st.banned || []).includes(S.me.id)) sendJoin();
  if (S.pending) await sendMove();
}

function sendJoin() {
  S.room.send({ t: 'join', id: S.me.id, name: S.name, pk: S.me.pub });
}

async function sendMove() {
  const p = S.pending;
  if (!S.hostKey) S.hostKey = await sharedKey(S.me.priv, S.st.hostPk);
  const c = await sealFor(S.hostKey, { m: p.m, n: p.n, mv: p.mv });
  S.room.send({ t: 'move', id: S.me.id, c });
}

// ---------- estado ----------
function onState(st, local = false) {
  if (!st || st.code !== S.code) return;
  if (!local && S.st && st.rev < S.st.rev && st.createdAt === S.st.createdAt) return;
  if (st.phase === 'lobby') S.myPick = {};
  S.st = st;
  S.lastMsgAt = Date.now();
  if (local) S.offset = 0;
  else {
    S.offsets.push(st.now - Date.now());
    if (S.offsets.length > 12) S.offsets.shift();
    S.offset = Math.max(...S.offsets);
  }
  if (S.role === 'guest') {
    if (S.st.phase === 'lobby' && !inRoom() && Date.now() - S.joinSentAt > 1500) { S.joinSentAt = Date.now(); sendJoin(); }
    if (S.pending) {
      const m = st.matches[S.pending.m];
      const side = m && E.sideOf(m, S.me.id);
      if (!m || !m.hand || m.hand.n !== S.pending.n || m.hand.picked[side]) S.pending = null;
    }
  }
  render();
}

function showNet(s) {
  $red.textContent = s === 'conectado' ? '' : s;
  $red.dataset.s = s;
}

// ---------- render ----------
function render() {
  const st = S.st; if (!st) return;
  if ((st.banned || []).includes(S.me.id) && S.role === 'guest') { renderMsg('Te sacaron de la sala', 'El organizador te sacó de esta sala.'); return; }
  if (st.phase === 'lobby') renderLobby();
  else renderGame();
}

const cfgText = c => `${c.mode === 'torneo' ? 'Torneo' : 'Liga'} · al mejor de ${c.bestOf} · ${c.turnSec} s por mano${c.mode === 'liga' ? (c.tiebreak === 'matamata' ? ' · empate: mata-mata' : ' · empate: diferencia de manos') : ''}`;

function seg(name, value, opts) {
  return `<div class="seg" role="radiogroup" aria-label="${esc(name)}">${opts.map(([v, l]) => `<button type="button" role="radio" aria-checked="${v === value}" data-cfg="${name}" data-v="${v}">${l}</button>`).join('')}</div>`;
}

function renderLobby() {
  const st = S.st, host = S.role === 'host';
  screen('lobby', `
  <section class="lobby">
    <div class="tarjeta sala">
      <p class="kicker">Código de sala</p>
      <p class="codigo-grande" aria-label="Código ${[...S.code].join(' ')}">${esc(S.code)}</p>
      <div class="acciones">
        <button class="btn" data-act="copiar">Copiar link</button>
        ${navigator.share ? '<button class="btn" data-act="compartir">Compartir</button>' : ''}
        <button class="btn" data-act="qr" aria-expanded="false">QR</button>
      </div>
      <div id="qr" class="qr" hidden></div>
      <p class="chico">Pasales el link o el código. Entran desde <b>${esc(location.host + location.pathname)}</b>.</p>
    </div>
    <div class="tarjeta">
      <div id="r-config"></div>
    </div>
    <div class="tarjeta">
      <div id="r-jugadores"></div>
    </div>
    <div id="r-arrancar" class="arrancar"></div>
  </section>`);
  const c = st.config;
  setRegion('r-config', host ? `
    <h2>Configuración</h2>
    <div class="cfg"><span>Modo</span>${seg('mode', c.mode, [['torneo', 'Torneo'], ['liga', 'Liga']])}</div>
    <p class="chico">${c.mode === 'torneo' ? 'Eliminación directa: el cuadro se sortea al largar.' : 'Todos contra todos. 3 puntos la victoria clara; 2–1 si fue ajustada.'}</p>
    <div class="cfg"><span>Serie</span>${seg('bestOf', c.bestOf, [[1, 'A 1'], [3, 'Al mejor de 3'], [5, 'De 5']])}</div>
    <div class="cfg"><span>Tiempo por mano</span>${seg('turnSec', c.turnSec, [[5, '5 s'], [10, '10 s'], [15, '15 s'], [30, '30 s']])}</div>
    ${c.mode === 'liga' ? `<div class="cfg"><span>Empate en la punta</span>${seg('tiebreak', c.tiebreak, [['matamata', 'Mata-mata'], ['diferencia', 'Diferencia de manos']])}</div>` : ''}
    <div class="cfg"><span>¿Jugás vos también?</span>${seg('hostPlays', c.hostPlays, [[true, 'Sí'], [false, 'Sólo organizo']])}</div>
  ` : `
    <h2>Configuración</h2>
    <p class="cfg-txt">${esc(cfgText(c))}</p>
    <p class="chico">La elige ${esc(nameOf(st.hostId) === '—' ? 'el organizador' : nameOf(st.hostId))}.</p>
  `);
  const now = hostNow();
  setRegion('r-jugadores', `
    <h2>Jugadores <span class="cuenta">${st.players.length}</span></h2>
    ${st.players.length ? `<ul class="jugadores">${st.players.map(p => {
      const on = p.id === st.hostId || (st.seen?.[p.id] && now - st.seen[p.id] < 9000);
      return `<li class="${p.id === S.me.id ? 'yo' : ''}"><i class="dot ${on ? 'on' : ''}" title="${on ? 'conectado' : 'sin señal'}"></i><span>${esc(p.name)}</span>${p.id === st.hostId ? '<em>organiza</em>' : ''}${p.id === S.me.id ? '<em>vos</em>' : ''}${host && p.id !== S.me.id ? `<button class="x" data-act="sacar" data-id="${esc(p.id)}" aria-label="Sacar a ${esc(p.name)}">✕</button>` : ''}</li>`;
    }).join('')}</ul>` : '<p class="vacio">Todavía no entró nadie. Pasá el link.</p>'}
    ${S.role === 'guest' && !inRoom() ? '<p class="chico">Entrando a la sala…</p>' : ''}
  `);
  const n = st.players.length;
  setRegion('r-arrancar', host
    ? `<button class="btn grande primario" data-act="arrancar" ${n < 2 ? 'disabled' : ''}>Largar ${c.mode === 'torneo' ? 'el torneo' : 'la liga'}</button>
       <p class="chico">${n < 2 ? 'Hacen falta al menos 2 jugadores.' : `${n} jugadores · ${c.mode === 'torneo' ? `${Math.ceil(Math.log2(n))} rondas` : `${n * (n - 1) / 2} partidos en ${n % 2 ? n : n - 1} jornadas`}`}<br>No cierres esta pestaña: la sala vive en tu navegador.</p>`
    : `<p class="espera"><span class="latido"></span>Esperando que ${esc(nameOf(st.hostId) === '—' ? 'el organizador' : nameOf(st.hostId))} largue</p><button class="btn link" data-act="salir">Salir de la sala</button>`);
}

function stageLabel(st) {
  const stage = st.stages.at(-1);
  if (!stage) return '';
  if (stage.kind === 'liga') return `Liga · Jornada ${stage.cur + 1} de ${stage.rounds.length}`;
  return `${stage.kind === 'desempate' ? 'Desempate' : 'Torneo'} · ${E.roundName(stage.rounds.length, stage.cur)}`;
}

function myMatchNow(st) {
  const stage = st.stages.at(-1);
  if (!stage) return null;
  const ids = stage.rounds[stage.cur] || [];
  return ids.map(id => st.matches[id]).find(m => m.a === S.me.id || m.b === S.me.id) || null;
}

function pips(n, won, cls) {
  return `<span class="pips ${cls}" aria-label="${won} de ${n}">${Array.from({ length: n }, (_, i) => `<i class="${i < won ? 'on' : ''}"></i>`).join('')}</span>`;
}

function resultLine(h, side) {
  const other = side === 'a' ? 'b' : 'a';
  if (h.how === 'nadie') return 'Nadie eligió a tiempo. Se repite.';
  if (h.w === 'draw') return 'Empate. Se repite la mano.';
  const won = h.w === side;
  const why = h.how === 'tiempo' ? (h[side] ? 'Tu rival no eligió a tiempo' : 'No elegiste a tiempo') : h.how === 'sorteo' ? 'Nadie eligió tres veces: se sorteó' : `${NOMBRES[h[won ? side : other]]} le gana a ${NOMBRES[h[won ? other : side]].toLowerCase()}`;
  return `<b>${won ? 'Ganaste la mano' : 'Perdiste la mano'}</b> · ${why}`;
}

function arena(st, m) {
  const side = E.sideOf(m, S.me.id), other = side === 'a' ? 'b' : 'a';
  const need = E.winsNeeded(st.config.bestOf);
  const rival = m[other];
  const myS = side === 'a' ? m.sa : m.sb, rvS = side === 'a' ? m.sb : m.sa;
  const head = `
    <div class="vs-head">
      <div class="lado yo"><span class="quien">Vos</span><span class="nom">${esc(nameOf(S.me.id))}</span>${pips(need, myS, 'a')}</div>
      <div class="vs-mid"><span class="vs">VS</span><span class="mano">${m.status === 'live' ? `Mano ${m.hand ? m.hand.n : m.hands.length}` : 'Final'}</span></div>
      <div class="lado rival"><span class="quien">Rival</span><span class="nom">${esc(nameOf(rival))}</span>${pips(need, rvS, 'b')}</div>
    </div>`;
  const last = m.hands.at(-1);
  if (m.status === 'live' && m.hand) {
    const mine = S.myPick[`${m.id}:${m.hand.n}`];
    const picked = m.hand.picked[side] || mine;
    return head + `
      <div class="reloj"><div class="barra" data-deadline="${m.hand.deadline}" data-total="${st.config.turnSec * 1000}"></div><span class="seg-num" data-deadline="${m.hand.deadline}"></span></div>
      ${picked ? `
        <div class="elegido">
          ${mine ? ico(mine, 'c-a grande late') : ''}
          <p>Elegiste <b>${mine ? NOMBRES[mine] : '…'}</b>. ${m.hand.picked[other] ? 'Tu rival ya eligió.' : `Esperando a ${esc(nameOf(rival))}…`}</p>
        </div>` : `
        <p class="consigna">¡Elegí! <span class="chico">${m.hand.picked[other] ? 'Tu rival ya eligió.' : 'Tu rival está pensando.'}</span></p>
        <div class="jugadas">${E.MOVES.map((mv, i) => `<button class="jugada" data-act="jugar" data-m="${m.id}" data-n="${m.hand.n}" data-mv="${mv}">${ico(mv)}<span>${NOMBRES[mv]}</span><kbd>${i + 1}</kbd></button>`).join('')}</div>`}`;
  }
  if (last) {
    const done = m.status === 'done';
    const iWon = m.winner === S.me.id;
    return head + `
      <div class="revela ${last.w === side ? 'gane' : last.w === other ? 'perdi' : 'empate'}" data-key="${m.id}:${last.n}">
        <div class="mano-rev a">${last[side] ? ico(last[side], 'c-a') : '<span class="nada">—</span>'}<span>${last[side] ? NOMBRES[last[side]] : 'Nada'}</span></div>
        <div class="mano-rev b">${last[other] ? ico(last[other], 'c-b') : '<span class="nada">—</span>'}<span>${last[other] ? NOMBRES[last[other]] : 'Nada'}</span></div>
      </div>
      <p class="resultado">${resultLine(last, side)}</p>
      ${done ? `<p class="serie ${iWon ? 'gane' : 'perdi'}">${iWon ? `¡Ganaste la serie ${myS}–${rvS}!` : `Perdiste la serie ${myS}–${rvS}.`} ${afterText(st, iWon)}</p>` : ''}`;
  }
  return head;
}

function afterText(st, iWon) {
  const stage = st.stages.at(-1);
  if (!stage.bracket) return st.breakUntil ? '' : 'Esperá a que termine la jornada.';
  const last = stage.cur === stage.rounds.length - 1;
  if (!iWon) return stage.kind === 'desempate' ? 'Quedaste fuera del desempate.' : 'Quedaste eliminado.';
  return last ? '' : 'Pasás a la siguiente ronda.';
}

function breakBanner(st) {
  if (!st.breakUntil) return '';
  const stage = st.stages.at(-1);
  const lastRound = stage.cur === stage.rounds.length - 1;
  return `<p class="pausa">${lastRound ? 'Terminando…' : stage.bracket ? 'La próxima ronda arranca en' : 'La próxima jornada arranca en'} <b data-deadline="${st.breakUntil}" class="seg-num"></b></p>`;
}

function myZone(st) {
  const stage = st.stages.at(-1);
  const playing = inRoom();
  if (!playing) return `<div class="tarjeta centro"><p class="kicker">Estás mirando</p><p>La ${st.config.mode === 'torneo' ? 'competencia' : 'liga'} ya arrancó. Mirá los cruces en vivo.</p></div>${breakBanner(st)}`;
  const m = myMatchNow(st);
  if (m && m.status === 'bye') return `<div class="tarjeta centro"><p class="kicker">${esc(E.roundName(stage.rounds.length, stage.cur))}</p><p class="grande-txt">Pasás directo</p><p>El sorteo te dejó sin rival en esta ronda.</p></div>${breakBanner(st)}`;
  if (m) return `<div class="tarjeta arena">${arena(st, m)}</div>${breakBanner(st)}`;
  if (stage.kind === 'liga') return `<div class="tarjeta centro"><p class="kicker">Jornada ${stage.cur + 1}</p><p class="grande-txt">Te toca descansar</p><p>Mirá cómo les va a los demás.</p></div>${breakBanner(st)}`;
  if (stage.kind === 'desempate') return `<div class="tarjeta centro"><p class="kicker">Desempate</p><p>Se define el primer puesto entre los que quedaron igualados en la punta.</p></div>${breakBanner(st)}`;
  return `<div class="tarjeta centro"><p class="kicker">Afuera</p><p class="grande-txt">Quedaste eliminado</p><p>Seguí mirando quién se lo lleva.</p></div>${breakBanner(st)}`;
}

function matchCard(st, m) {
  const need = E.winsNeeded(st.config.bestOf);
  const cls = m.status === 'live' ? 'vivo' : m.status;
  const row = (id, s, side) => `<div class="fila ${m.winner && m.winner === id ? 'gano' : ''} ${m.winner && id && m.winner !== id ? 'cayo' : ''} ${id === S.me.id ? 'yo' : ''}"><span class="n">${id ? esc(nameOf(id)) : (m.status === 'bye' ? '<i>libre</i>' : '<i>a definir</i>')}</span>${m.status !== 'bye' && m.a && m.b ? `<span class="s">${s}</span>` : ''}${m.status === 'live' && m.hand?.picked[side] ? '<span class="ok" title="ya eligió">•</span>' : ''}</div>`;
  return `<div class="cruce ${cls}">${row(m.a, m.sa, 'a')}${row(m.b, m.sb, 'b')}${m.status === 'live' ? `<span class="tag">en vivo · a ${need}</span>` : ''}</div>`;
}

function roundList(st) {
  const stage = st.stages.at(-1);
  const ms = (stage.rounds[stage.cur] || []).map(id => st.matches[id]);
  const rest = stage.rest?.[stage.cur];
  return `<h2>${stage.kind === 'liga' ? `Partidos de la jornada ${stage.cur + 1}` : `Cruces · ${esc(E.roundName(stage.rounds.length, stage.cur))}`}</h2>
    <div class="cruces">${ms.map(m => matchCard(st, m)).join('')}</div>
    ${rest ? `<p class="chico">Descansa: ${esc(nameOf(rest))}</p>` : ''}`;
}

function bracket(st, stageIdx) {
  const stage = st.stages[stageIdx];
  return `<div class="cuadro" style="--cols:${stage.rounds.length}">${stage.rounds.map((r, i) => `
    <div class="col ${stageIdx === st.stages.length - 1 && i === stage.cur && st.phase === 'playing' ? 'actual' : ''}"><h3>${esc(E.roundName(stage.rounds.length, i))}</h3>${r.map(id => matchCard(st, st.matches[id])).join('')}</div>`).join('')}</div>`;
}

function table(st, stageIdx = 0) {
  const rows = E.standings(st, stageIdx);
  const top = rows[0]?.pts;
  return `<div class="tabla-wrap"><table class="tabla">
    <thead><tr><th>#</th><th class="izq">Jugador</th><th title="Partidos jugados">PJ</th><th title="Ganados">G</th><th title="Perdidos">P</th><th title="Manos a favor y en contra">Manos</th><th title="Diferencia de manos">Dif</th><th>Pts</th></tr></thead>
    <tbody>${rows.map((r, i) => `<tr class="${r.id === S.me.id ? 'yo' : ''} ${r.pts === top && rows.filter(x => x.pts === top).length > 1 ? 'empatado' : ''} ${r.id === st.champion ? 'campeon' : ''}">
      <td>${i + 1}</td><td class="izq">${esc(nameOf(r.id))}</td><td>${r.pj}</td><td>${r.pg}</td><td>${r.pp}</td><td>${r.hf}–${r.hc}</td><td>${r.dif > 0 ? '+' : ''}${r.dif}</td><td class="pts">${r.pts}</td></tr>`).join('')}</tbody>
  </table></div>`;
}

function overview(st) {
  const parts = [];
  st.stages.forEach((stage, i) => {
    if (stage.kind === 'liga') parts.push(`<h2>Tabla de la liga</h2>${table(st, i)}<p class="chico">3 pts la victoria clara · 2–1 si fue ajustada · desempata: ganados, diferencia y manos a favor.</p>`);
    else parts.push(`<h2>${stage.kind === 'desempate' ? 'Desempate por el primer puesto' : 'Cuadro'}</h2>${bracket(st, i)}`);
  });
  return parts.join('');
}

function renderGame() {
  const st = S.st;
  const fin = st.phase === 'finished';
  if (screen('game', `
    <section class="juego">
      <div class="franja"><span id="r-etapa"></span><span class="chip">${esc(S.code)}</span></div>
      <div id="r-aviso"></div>
      <div id="r-mio"></div>
      <div id="r-ronda" class="tarjeta"></div>
      <div id="r-resumen" class="tarjeta"></div>
    </section>`)) S.regions = {};
  setRegion('r-etapa', fin ? 'Terminado' : esc(stageLabel(st)));
  if (fin) {
    const me = st.champion === S.me.id;
    setRegion('r-mio', `
      <div class="tarjeta campeon-box">
        <div class="confeti" aria-hidden="true">${Array.from({ length: 24 }, (_, i) => `<i style="--i:${i}"></i>`).join('')}</div>
        <p class="kicker">${me ? '¡Sos el campeón!' : 'Campeón'}</p>
        <p class="campeon-nom">${esc(nameOf(st.champion))}</p>
        <p>${st.config.mode === 'torneo' ? 'Ganó el torneo' : 'Ganó la liga'} · ${esc(cfgText(st.config))}</p>
        ${S.role === 'host' ? `<div class="acciones"><button class="btn primario" data-act="revancha">Revancha con los mismos</button><button class="btn" data-act="nueva">Sala nueva</button></div>` : `<p class="chico">Si ${esc(nameOf(st.hostId) === '—' ? 'el organizador' : nameOf(st.hostId))} arma la revancha, entrás solo.</p>`}
      </div>`);
    setRegion('r-ronda', '');
    document.getElementById('r-ronda').hidden = true;
  } else {
    document.getElementById('r-ronda').hidden = false;
    setRegion('r-mio', myZone(st));
    setRegion('r-ronda', roundList(st));
  }
  setRegion('r-resumen', overview(st));
  checkHost();
}

function checkHost() {
  if (S.role !== 'guest') return setRegion('r-aviso', S.role === 'host' && S.st.phase === 'playing' ? '<p class="aviso-host">Organizás vos: no cierres ni recargues esta pestaña hasta que termine.</p>' : '');
  const gone = Date.now() - S.lastMsgAt > 12000;
  setRegion('r-aviso', gone ? '<p class="alerta">Se perdió contacto con el organizador. Si volvió a abrir la sala, esto sigue solo.</p>' : '');
}

// relojes
function frame() {
  const now = hostNow();
  document.querySelectorAll('[data-deadline]').forEach(el => {
    const left = Math.max(0, Number(el.dataset.deadline) - now);
    if (el.classList.contains('barra')) {
      el.style.transform = `scaleX(${Math.min(1, left / Number(el.dataset.total))})`;
      el.classList.toggle('apurado', left < 3000);
    } else el.textContent = Math.ceil(left / 1000);
  });
  requestAnimationFrame(frame);
}

setInterval(() => {
  if (!S.st) return;
  if (S.role === 'guest') {
    if (S.st.phase === 'lobby') S.regions['r-jugadores'] = null;
    S.st.phase === 'lobby' ? renderLobby() : checkHost();
  }
}, 3000);

// ---------- acciones ----------
async function play(mId, n, mv) {
  const key = `${mId}:${n}`;
  if (S.myPick[key]) return;
  S.myPick[key] = mv;
  navigator.vibrate?.(15);
  if (S.role === 'host') {
    if (E.pick(S.eng, S.me.id, mId, n, mv, Date.now())) { E.tick(S.eng, Date.now()); publish(); }
  } else {
    S.pending = { m: mId, n, mv };
    await sendMove();
  }
  render();
}

$app.addEventListener('click', async ev => {
  const b = ev.target.closest('button,[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (b.dataset.cfg && S.role === 'host') {
    let v = b.dataset.v;
    if (v === 'true' || v === 'false') v = v === 'true'; else if (/^\d+$/.test(v)) v = Number(v);
    E.setConfig(S.eng, { [b.dataset.cfg]: v }, S.name, Date.now());
    publish();
    return;
  }
  if (act === 'crear') createRoom();
  else if (act === 'copiar') { await navigator.clipboard?.writeText(roomUrl()).then(() => toast('Link copiado'), () => toast(roomUrl())); }
  else if (act === 'compartir') navigator.share({ title: 'PPT Versus', text: `Sumate a mi sala de piedra, papel o tijera: código ${S.code}`, url: roomUrl() }).catch(() => {});
  else if (act === 'qr') {
    const q = document.getElementById('qr');
    const open = q.hidden;
    q.hidden = !open; b.setAttribute('aria-expanded', String(open));
    if (open && window.qrcode) { const g = window.qrcode(0, 'M'); g.addData(roomUrl()); g.make(); q.innerHTML = g.createSvgTag({ cellSize: 6, margin: 2, scalable: true, alt: 'QR con el link de la sala' }); }
  }
  else if (act === 'sacar' && S.role === 'host') { const id = b.dataset.id; S.banned.push(id); E.removePlayer(S.eng, id); publish(); }
  else if (act === 'arrancar' && S.role === 'host') { if (E.start(S.eng, Date.now())) { publish(); keepAwake(); } }
  else if (act === 'jugar') play(b.dataset.m, Number(b.dataset.n), b.dataset.mv);
  else if (act === 'salir') { S.room.send({ t: 'leave', id: S.me.id }); setTimeout(() => { location.href = './'; }, 300); }
  else if (act === 'revancha' && S.role === 'host') { E.rematch(S.eng); S.myPick = {}; publish(); }
  else if (act === 'nueva' && S.role === 'host') { localStorage.removeItem(HOST_SAVE(S.code)); S.room.clearRetained(); setTimeout(() => { location.href = './'; }, 300); }
});

$app.addEventListener('submit', ev => {
  ev.preventDefault();
  const f = ev.target.dataset.form;
  if (f === 'unirse') {
    const code = (document.getElementById('codigo').value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 6) { toast('El código tiene 6 caracteres'); return; }
    if (!readName()) return;
    history.replaceState(null, '', '#' + code);
    joinRoom(code, null);
  } else if (f === 'entrar') {
    const h = parseHash();
    if (h) joinRoom(h.code, h.broker);
  }
});

$app.addEventListener('input', ev => {
  if (ev.target.id === 'codigo') ev.target.value = ev.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
});

document.addEventListener('keydown', ev => {
  if (ev.target.matches('input,textarea') || ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const i = ['1', '2', '3'].indexOf(ev.key);
  if (i < 0) return;
  const btn = document.querySelectorAll('.jugada')[i];
  if (btn) { ev.preventDefault(); btn.click(); }
});

window.addEventListener('hashchange', () => location.reload());

// ---------- arranque ----------
(async function init() {
  if (!window.crypto?.subtle) { renderMsg('Navegador no compatible', 'Abrí la página por https en un navegador actualizado.'); return; }
  S.me = await loadOrCreateIdentity();
  requestAnimationFrame(frame);
  const h = parseHash();
  if (!h) { renderHome(); return; }
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(HOST_SAVE(h.code)) || 'null'); } catch { saved = null; }
  if (saved && saved.hostId === S.me.id) { resumeHost(h.code, saved); return; }
  if (S.name) { joinRoom(h.code, h.broker); return; }
  renderJoin(h.code);
})();

// Para las pruebas automáticas.
window.__ppt = S;
