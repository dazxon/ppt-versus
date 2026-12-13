// Genera og.png (1200×630), apple-touch-icon.png, icon-512.png y favicon-32.png.
// Uso: PW=/ruta/a/node_modules node tools/og.mjs
import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(process.env.PW ? path.join(process.env.PW, 'x.js') : import.meta.url);
const { chromium } = require('playwright');
const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(raiz, 'index.html'), 'utf8');
const symbols = html.slice(html.indexOf('<svg width="0"'), html.indexOf('</svg>') + 6);
const font = f => 'data:font/woff2;base64,' + fs.readFileSync(path.join(raiz, 'fonts', f)).toString('base64');

const og = `<!doctype html><html><head><style>
@font-face { font-family: Anton; src: url(${font('anton.woff2')}); }
@font-face { font-family: SG; src: url(${font('space-grotesk.woff2')}); font-weight: 300 700; }
:root { --ink: #14111f; }
body { margin: 0; width: 1200px; height: 630px; overflow: hidden; position: relative; font-family: SG; color: #f4f0ff;
  background: linear-gradient(115deg, #ff4d5e 0 36%, #14111f 36% 64%, #29d3e8 64%); }
.franja { position: absolute; inset: 0; background: repeating-linear-gradient(115deg, transparent 0 26px, rgba(0,0,0,.06) 26px 28px); }
svg.i { position: absolute; width: 330px; height: 330px; top: 120px; filter: drop-shadow(10px 12px 0 rgba(0,0,0,.35)); }
.a { left: 40px; color: #fff; transform: rotate(-14deg); }
.b { right: 40px; color: #fff; transform: rotate(12deg); }
.vs { position: absolute; left: 50%; top: 150px; transform: translateX(-50%) skew(-8deg); font: 230px/1 Anton; color: #ffd23f; text-shadow: 8px 8px 0 #ff4d5e, -6px -6px 0 rgba(41,211,232,.7); }
.t { position: absolute; left: 0; right: 0; bottom: 34px; text-align: center; }
.t h1 { margin: 0; font: 74px/1 Anton; text-transform: uppercase; letter-spacing: .02em; text-shadow: 4px 4px 0 rgba(0,0,0,.45); }
.t h1 b { color: #ffd23f; font-weight: 400; }
.t p { margin: 10px 0 0; font-size: 28px; font-weight: 700; }
.t p span { background: #14111f; padding: 6px 16px; border-radius: 99px; }
</style></head><body>${symbols}<div class="franja"></div>
<svg class="i a" viewBox="0 0 100 100"><use href="#i-piedra"/></svg>
<svg class="i b" viewBox="0 0 100 100"><use href="#i-tijera"/></svg>
<div class="vs">VS</div>
<div class="t"><h1>PPT <b>Versus</b></h1><p><span>Piedra, papel o tijera · torneo o liga · entrá con el código</span></p></div>
</body></html>`;

const b = await chromium.launch({ chromiumSandbox: true });
const p = await b.newPage({ viewport: { width: 1200, height: 630 } });
await p.setContent(og.replaceAll('var(--ink)', '#14111f'));
await p.screenshot({ path: path.join(raiz, 'og.png') });

const svg = fs.readFileSync(path.join(raiz, 'favicon.svg'), 'utf8');
for (const [file, size] of [['apple-touch-icon.png', 180], ['icon-512.png', 512], ['favicon-32.png', 32]]) {
  await p.setViewportSize({ width: size, height: size });
  await p.setContent(`<body style="margin:0;background:#14111f">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body>`);
  await p.screenshot({ path: path.join(raiz, file), omitBackground: false });
}
await b.close();
console.log('listo');
