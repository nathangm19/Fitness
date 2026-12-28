// Files are stored scrambled. This opens them on a phone that holds the key and keeps them there for offline use.
const SHELL_V = 'lift-shell-a2ba9676c0', IMG_V = 'lift-img-v1';
const SHELL = ['index.html', 'app.css', 'core.js', 'exercises.js', 'app.js'], OPEN = ['manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
const TYPE = { html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript', webp: 'image/webp', mp4: 'video/mp4' };
const url = p => new URL(p, self.registration.scope).href;
async function key() {
  const r = await caches.match(url('key'), { cacheName: 'lift-key' }); if (!r) return null;
  const raw = Uint8Array.from(atob((await r.text()).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
}
async function unseal(k, f, how) {
  const r = await fetch(url('p/' + f), how); if (!r.ok) throw new Error(f);
  const b = await r.arrayBuffer(); return crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(b, 0, 12) }, k, new Uint8Array(b, 12));
}
let list; // which scrambled file is which; itself scrambled
async function open(p) {
  const k = await key(); if (!k) return null;
  list = list || JSON.parse(new TextDecoder().decode(await unseal(k, 'list', { cache: 'no-store' }))); if (!list[p]) return null;
  return new Response(await unseal(k, list[p], { cache: 'reload' }), { headers: { 'content-type': TYPE[p.split('.').pop()] } });
}
self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(SHELL_V); await c.addAll(OPEN.map(p => new Request(url(p), { cache: 'reload' })));
  if (await key()) await Promise.all(SHELL.map(async p => { const r = await open(p); if (!r) throw new Error(p); await c.put(url(p), r); }));
  await self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('lift-') && ![SHELL_V, IMG_V, 'lift-key'].includes(k)).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url), base = new URL(self.registration.scope).pathname;
  if (e.request.method !== 'GET' || u.origin !== location.origin || !u.pathname.startsWith(base)) return;
  const p = u.pathname.slice(base.length) || 'index.html';
  if (p.startsWith('p/') || p === 'sw.js') return;
  e.respondWith((async () => {
    const c = await caches.open(p.startsWith('img/') ? IMG_V : SHELL_V), hit = await c.match(url(p)); if (hit) return hit;
    const r = await open(p).catch(() => null); if (!r) return fetch(e.request);
    await c.put(url(p), r.clone()); return r;
  })());
});
