// Prueba punta a punta con navegadores reales y el relay MQTT de verdad:
// 1 organizador + 3 invitados juegan un torneo y después una liga (revancha).
// Uso: PW=/ruta/a/node_modules/ node tools/prueba.mjs [url]   (sin url sirve el repo local)
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(process.env.PW ? path.join(process.env.PW, 'x.js') : import.meta.url);
const { chromium } = require('playwright');
const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = process.env.SHOTS || '/tmp/ppt-shots';
fs.mkdirSync(shots, { recursive: true });

let url = process.argv[2];
let server;
if (!url) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
  server = http.createServer((req, res) => {
    const p = path.join(raiz, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
    if (!p.startsWith(raiz) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream' });
    fs.createReadStream(p).pipe(res);
  }).listen(0, '127.0.0.1');
  await new Promise(r => server.on('listening', r));
  url = `http://127.0.0.1:${server.address().port}/`;
}
console.log('probando', url);

const browser = await chromium.launch({ chromiumSandbox: true });
const errors = [];
async function newPlayer(label, mobile) {
  const ctx = await browser.newContext(mobile ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1100, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(`${label}: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') errors.push(`${label} console: ${m.text()}`); });
  page.label = label;
  return page;
}

const host = await newPlayer('Ana');
await host.goto(url);
await host.fill('#nombre', 'Ana');
await host.click('[data-act=crear]');
await host.waitForSelector('.lobby .codigo-grande', { timeout: 20000 });
const code = (await host.textContent('.lobby .codigo-grande')).trim();
console.log('sala', code);
await host.screenshot({ path: `${shots}/1-lobby-host.png` });

const names = ['Beto', 'Caro', 'Dani']; // Dani entra con el nombre ya guardado (camino del link directo)
const guests = [];
for (const [i, n] of names.entries()) {
  const g = await newPlayer(n, i === 0);
  if (n === 'Dani') await g.context().addInitScript(() => localStorage.setItem('ppt-name', 'Dani'));
  await g.goto(url + '#' + code);
  if (n !== 'Dani') {
    await g.fill('#nombre', n);
    await g.click('[data-form=entrar] button[type=submit]');
  }
  guests.push(g);
}
await host.waitForFunction(() => document.querySelectorAll('.jugadores li').length === 4, null, { timeout: 30000 });
await guests[0].waitForFunction(() => document.querySelectorAll('.jugadores li').length === 4, null, { timeout: 30000 });
await guests[0].screenshot({ path: `${shots}/2-lobby-invitado.png` });

async function config(cfg) {
  for (const [k, v] of Object.entries(cfg)) {
    await host.click(`[data-cfg=${k}][data-v="${v}"]`);
    await host.waitForSelector(`[data-cfg=${k}][data-v="${v}"][aria-checked=true]`);
  }
}

const all = [host, ...guests];
async function playUntilDone(tag, afk = null) {
  const t0 = Date.now();
  let shotArena = false, shotReveal = false, shotSpect = false, shotCount = false;
  while (true) {
    if (Date.now() - t0 > 240000) throw new Error('no terminó ' + tag);
    const done = await Promise.all(all.map(p => p.evaluate(() => window.__ppt.st?.phase === 'finished')));
    if (done.every(Boolean)) break;
    if (!shotCount && await guests[0].$('.estado-mio.cuenta')) { await guests[0].screenshot({ path: `${shots}/2b-${tag}-cuenta.png` }); shotCount = true; }
    if (!shotSpect && afk && await afk.$('.estado-mio.mal') && await afk.$('#r-foco:not([hidden]) .carta, #r-foco:not([hidden]) .mano-rev')) {
      await afk.screenshot({ path: `${shots}/7-${tag}-espectador.png` }); shotSpect = true;
    }
    for (const p of all) {
      if (p === afk) continue;
      const btns = await p.$$('.jugada');
      if (btns.length === 3) {
        if (!shotArena && p === guests[0]) { await p.screenshot({ path: `${shots}/3-${tag}-elegir.png` }); shotArena = true; }
        await btns[Math.floor(Math.random() * 3)].click().catch(() => {});
      }
      if (!shotReveal && p === guests[0] && await p.$('.revela')) { await p.waitForTimeout(600); await p.screenshot({ path: `${shots}/4-${tag}-revela.png` }); shotReveal = true; }
    }
    await host.waitForTimeout(300);
  }
  console.log(`${tag}: terminó en ${Math.round((Date.now() - t0) / 1000)} s`);
}

// --- Torneo al mejor de 3 ---
await config({ mode: 'torneo', bestOf: 3, turnSec: 5 });
await guests[1].waitForFunction(() => window.__ppt.st?.config.turnSec === 5);
await host.click('[data-act=arrancar]');
await playUntilDone('torneo', guests[2]); // Dani no juega nunca: debe perder por tiempo
const st = await host.evaluate(() => window.__ppt.st);
const champ = st.players.find(p => p.id === st.champion).name;
console.log('campeón torneo:', champ);
if (champ === 'Dani') throw new Error('el ausente no puede ganar');
const champs = await Promise.all(all.map(p => p.textContent('.campeon-nom')));
if (new Set(champs.map(s => s.trim())).size !== 1) throw new Error('campeón distinto entre pantallas: ' + champs);
await guests[0].screenshot({ path: `${shots}/5-torneo-final.png`, fullPage: true });
await host.screenshot({ path: `${shots}/5-torneo-final-host.png`, fullPage: true });

// Las jugadas del rival nunca viajan legibles: el estado publicado no trae jugadas de la mano en curso.
// --- Revancha en liga al mejor de 1 ---
await host.click('[data-act=revancha]');
await host.waitForSelector('.lobby');
await config({ mode: 'liga', bestOf: 1, turnSec: 5, tiebreak: 'matamata' });
await guests[0].waitForSelector('.lobby');
await host.click('[data-act=arrancar]');
await playUntilDone('liga');
const st2 = await host.evaluate(() => window.__ppt.st);
const liga = Object.values(st2.matches).filter(m => m.stage === 0);
if (liga.length !== 6) throw new Error('la liga de 4 tiene 6 partidos, hubo ' + liga.length);
console.log('campeón liga:', st2.players.find(p => p.id === st2.champion).name, '· etapas:', st2.stages.map(s => s.kind).join('+'));
await guests[0].screenshot({ path: `${shots}/6-liga-final.png`, fullPage: true });
await host.screenshot({ path: `${shots}/6-liga-final-host.png`, fullPage: true });

// --- Recarga del organizador: la sala sigue ---
await host.reload();
await host.waitForSelector('.campeon-nom', { timeout: 20000 });
console.log('recarga del organizador: OK');

await browser.close();
server?.close();
if (errors.length) { console.log('ERRORES:\n' + errors.join('\n')); process.exit(1); }
console.log('todo OK');
