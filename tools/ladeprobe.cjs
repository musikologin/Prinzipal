// Lädt die gebaute Seite (public/) einmal im Browser, am Handy (390 px) und am Tablet (1100 px),
// und meldet Skriptfehler. Wird von veroeffentlichen.sh vor dem Veröffentlichen aufgerufen.
//   node tools/ladeprobe.cjs public
// Ende 0: in Ordnung, 1: Skriptfehler oder leere Seite, 2: Probe selbst nicht möglich.
// Geprüft wird nur, ob die App ohne Anmeldung startet – nicht, ob einzelne Bereiche richtig arbeiten.
const http = require('node:http');
const { readFileSync, existsSync, statSync } = require('node:fs');
const { resolve, join, extname, normalize } = require('node:path');

let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('Ladeprobe ausgelassen: Hier gibt es keinen Testbrowser.'); process.exit(2); }

const dir = resolve(process.argv[2] || 'public');
const TYP = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.mp3': 'audio/mpeg' };

(async () => {
  const srv = http.createServer((q, s) => {
    let p = normalize(decodeURIComponent(q.url.split('?')[0])); if (p.endsWith('/')) p += 'index.html';
    const f = join(dir, p);
    if (!f.startsWith(dir) || !existsSync(f) || statSync(f).isDirectory()) { s.writeHead(404); s.end(); return; }
    s.writeHead(200, { 'content-type': TYP[extname(f)] || 'application/octet-stream' }); s.end(readFileSync(f));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + srv.address().port + '/';
  const b = await chromium.launch();
  let schlecht = false;
  for (const [name, vp] of [['Handy', { width: 390, height: 844 }], ['Tablet', { width: 1100, height: 800 }]]) {
    const pg = await b.newPage({ viewport: vp });
    const fehler = [], hinweise = [];
    pg.on('pageerror', (e) => fehler.push(e.message));
    pg.on('console', (m) => { if (m.type() === 'error') hinweise.push(m.text().slice(0, 200)); });
    await pg.goto(url, { waitUntil: 'load', timeout: 30000 });
    await pg.waitForTimeout(4000);
    const zeichen = ((await pg.evaluate(() => document.body.innerText || '')) || '').trim().length;
    await pg.close();
    if (zeichen < 50) fehler.push('Die Seite bleibt leer.');
    console.log((fehler.length ? 'FEHLER  ' : 'ok      ') + name + (hinweise.length ? ' (' + hinweise.length + ' Meldungen in der Konsole)' : ''));
    for (const f of fehler) console.log('          Skriptfehler: ' + f);
    for (const h of hinweise.slice(0, 5)) console.log('          Konsole: ' + h);
    if (fehler.length) schlecht = true;
  }
  await b.close(); srv.close();
  process.exit(schlecht ? 1 : 0);
})().catch((e) => { console.log('Ladeprobe nicht möglich: ' + e.message); process.exit(2); });
