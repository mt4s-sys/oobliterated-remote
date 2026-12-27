/* Oobliterated Remote — service worker (shell offline; NUNCA cacheia /api/*). */
const CACHE = 'oob-remote-static-v7';
const ASSETS = [
  '/',
  '/index.html',
  '/styles.css',
  '/app.js',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
  '/icons/badge-96.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

function putInCache(request, response) {
  if (!response || !response.ok || response.type !== 'basic') return;
  const copy = response.clone();
  caches
    .open(CACHE)
    .then((cache) => cache.put(request, copy))
    .catch(() => {});
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;
  // A API da ponte (incluindo SSE e pareamento) nunca passa pelo cache.
  if (url.pathname.startsWith('/api/')) return;
  // O próprio service worker sempre vem da rede (atualização).
  if (url.pathname === '/sw.js') return;

  // Shell: rede primeiro (atualiza o cache), cache como reserva offline.
  event.respondWith(
    fetch(request)
      .then((response) => {
        putInCache(request, response);
        return response;
      })
      .catch(() =>
        caches
          .match(request, { ignoreSearch: request.mode === 'navigate' })
          .then((cached) => cached || (request.mode === 'navigate' ? caches.match('/index.html') : null))
          .then((cached) => cached || offlineFallback()),
      ),
  );
});

function offlineFallback() {
  return new Response(
    '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline</title><body style="background:#09090B;color:#F5F5F7;font-family:system-ui;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;text-align:center;box-sizing:border-box"><div style="max-width:360px"><p>Sem conexão com a ponte.</p><p style="color:#8d8f9c;font-size:14px">Verifique se o PC está ligado e na mesma rede — ou peça pro Oobliterated fazer tudo por você. No PC, abra o chat do Oobliterated (OpenCode) e cole:</p><p style="padding:12px;border-radius:12px;border:1px solid rgba(255,255,255,.14);background:rgba(0,0,0,.35);color:#c3c5cf;font-family:ui-monospace,Consolas,monospace;font-size:12px;line-height:1.55;text-align:left">Eu não consegui conectar no Oobliterated Remote. Então faz aí pra mim e me diz o código. Siga o AGENTS.md em https://github.com/mt4s-sys/oobliterated-remote: deixe a ponte rodando e acessível no celular e me diga o endereço e o código de pareamento.</p></div></body></html>',
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
  );
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const target = typeof data.url === 'string' && data.url.startsWith('#') ? data.url : '#/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.focus();
          try {
            client.postMessage({ type: 'notification-click', url: target });
          } catch {}
          return undefined;
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow('/' + target);
      return undefined;
    }),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'skip-waiting') self.skipWaiting();
});
