/* Switch Game Hub offline snapshot worker. Keep identical in participating games. */
'use strict';
const scope = new URL(self.registration.scope);
const META = 'switch-hub-offline-meta-v1';
const pointerUrl = new URL('offline-installed.json', scope).href;
const hex = /^[0-9a-f]{64}$/;
const gameIdPattern = /^[a-z0-9][a-z0-9-]{0,79}$/;
const opted = url => {
  try { const u = new URL(url); return u.origin === scope.origin && u.pathname.startsWith(scope.pathname) && u.searchParams.get('hubOffline') === '1'; }
  catch { return false; }
};
const requests = new Map();
function unavailable() {
  return new Response('The downloaded game is incomplete or has changed. Return to the Switch Game Hub and download it again when connected.', {
    status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}
function snapshotPath(url, entry) {
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return null;
  const rel = url.pathname.slice(scope.pathname.length);
  if (!rel || rel === 'index.html') return new URL(entry, scope).href;
  // Encoded separators or dots cannot alias a verified path.
  let parts;
  try { parts = rel.split('/').map(decodeURIComponent); } catch { return null; }
  if (!parts.every(s => /^[A-Za-z0-9_. -]+$/.test(s) && s !== '.' && s !== '..' && !s.startsWith('.'))) return null;
  return new URL(parts.map(encodeURIComponent).join('/'), scope).href;
}
async function pointer() {
  if (!(await caches.has(META))) return null;
  const response = await (await caches.open(META)).match(pointerUrl);
  if (!response) return null;
  const p = await response.json();
  if (p.schemaVersion !== 1 || !gameIdPattern.test(p.gameId) || !hex.test(p.version) ||
      p.entry !== 'index.html' || p.cacheName !== 'switch-hub-offline-v1:' + p.gameId + ':' + p.version ||
      !Number.isSafeInteger(p.totalBytes) || p.totalBytes <= 0 || !Array.isArray(p.files)) return null;
  return p;
}
async function offline(request, pinned) {
  try {
    const p = await pointer();
    if (!p || !hex.test(pinned) || pinned !== p.version || !(await caches.has(p.cacheName))) return unavailable();
    const url = snapshotPath(new URL(request.url), p.entry);
    if (!url || !p.files.some(f => f && typeof f.path === 'string' && new URL(f.path.split('/').map(encodeURIComponent).join('/'), scope).href === url)) return unavailable();
    return await (await caches.open(p.cacheName)).match(url) || unavailable();
  } catch { return unavailable(); }
}
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate') {
    if (!opted(request.url)) return;
    const pin = new URL(request.url).searchParams.get('hubOfflineVersion');
    // Track the initial document before its client has appeared in clients.get.
    // The explicit URL pin survives worker restart and is used by the Hub.
    const result = (async () => {
      try {
        const p = await pointer();
        if (!p || !hex.test(pin) || pin !== p.version) return unavailable();
        if (event.resultingClientId) requests.set(event.resultingClientId, p.version);
        return offline(request, p.version);
      } catch { return unavailable(); }
    })();
    event.respondWith(result);
    return;
  }
  if (!event.clientId) return;
  event.respondWith((async () => {
    const client = await self.clients.get(event.clientId);
    if (client && !opted(client.url)) { requests.delete(event.clientId); return fetch(request); }
    if (!client && !requests.has(event.clientId)) return fetch(request);
    const pin = client ? new URL(client.url).searchParams.get('hubOfflineVersion') : null;
    if (client && !hex.test(pin)) return unavailable();
    // Requests for online clients are passed through; offline clients get
    // only their verified snapshot. A missing resource never falls back.
    return offline(request, pin || requests.get(event.clientId));
  })());
});
