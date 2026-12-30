/* Entschlüsselt die Vorschau im Browser. Auf dem Server liegen nur verschlüsselte Dateien ohne lesbare Namen.
   Eine Anfrage nach s/<Seite> wird zu d/<Prüfwert>, mit dem Schlüssel aus dem Link geöffnet und als normale Seite geliefert. */
const W = new URL('./', location.href).pathname, INNEN = W + 's/';
const ART = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', json: 'application/json', svg: 'image/svg+xml', jpg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif', woff2: 'font/woff2', txt: 'text/plain; charset=utf-8' };
let schluessel = null;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('message', e => { if (e.data === 'neu') schluessel = null; });

function hole() {
  return schluessel || (schluessel = new Promise((ja, nein) => {
    const r = indexedDB.open('vorschau', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('s');
    r.onerror = () => nein(r.error);
    r.onsuccess = () => { const q = r.result.transaction('s').objectStore('s').get('k'); q.onsuccess = () => { r.result.close(); q.result ? ja(q.result) : nein(new Error('kein Schlüssel')); }; q.onerror = () => nein(q.error); };
  }).then(async k => ({ name: await crypto.subtle.importKey('raw', k.name, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), inhalt: await crypto.subtle.importKey('raw', k.inhalt, 'AES-GCM', false, ['decrypt']) }))
    .catch(f => { schluessel = null; throw f; }));
}
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');

// Bricht die Verbindung kurz ab, zweimal nachfassen, damit kein Foto fehlt
async function geduldig(url, wie, mal = 0) {
  try { return await fetch(url, wie); } catch (e) { if (mal > 1) throw e; await new Promise(r => setTimeout(r, 400 * (mal + 1))); return geduldig(url, wie, mal + 1); }
}

async function antwort(anfrage, url) {
  const pfad = decodeURIComponent(url.pathname.slice(INNEN.length)) || 'index.html', seite = anfrage.mode === 'navigate';
  if (anfrage.method === 'POST') return new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json' } }); // Formular: Vorschau verschickt nichts
  let k;
  try { k = await hole(); } catch (e) { return seite ? Response.redirect(W, 302) : new Response('', { status: 403 }); }
  const endung = pfad.split('.').pop().toLowerCase(), klar = new TextEncoder().encode(pfad);
  try {
    const name = hex(await crypto.subtle.sign('HMAC', k.name, klar)).slice(0, 40);
    const r = await geduldig(W + 'd/' + name, { cache: /^(html|js|css)$/.test(endung) ? 'no-cache' : 'default' });
    if (!r.ok) return new Response(seite ? '<!doctype html><meta charset="utf-8"><title>Nicht gefunden</title><p style="font:18px system-ui;padding:40px">Diese Seite gibt es in der Vorschau nicht. <a href="index.html">Zur Startseite</a>' : '', { status: 404, headers: { 'Content-Type': ART.html } });
    const b = new Uint8Array(await r.arrayBuffer());
    const t = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12), additionalData: klar }, k.inhalt, b.subarray(12));
    return new Response(t, { headers: { 'Content-Type': ART[endung] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'" } });
  } catch (e) { return new Response(seite ? '<!doctype html><meta charset="utf-8"><title>Keine Verbindung</title><p style="font:18px system-ui;padding:40px">Die Vorschau lädt gerade nicht. Prüfe die Verbindung und lade die Seite neu.' : '', { status: 503, headers: { 'Content-Type': ART.html } }); }
}
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.origin === location.origin && url.pathname.startsWith(INNEN)) e.respondWith(antwort(e.request, url));
});
