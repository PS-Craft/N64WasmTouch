'use strict';
// Bump CACHE_VERSION to invalidate all cached files on next activation.
const CACHE_VERSION = 'v2';
const CACHE_NAME = 'n64wasm-touch-' + CACHE_VERSION;
const CACHE_PREFIX = 'n64wasm-touch-';

const SHELL = [
  './',
  'index.html',
  'touch_controls.js',
  'touch_controls.css',
  'apple_ui.css',
  'script.js',
  'input_controller.js',
  'settings.js',
  'romlist.js',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png',
  'n64wasm.js',
  'n64wasm.wasm',
  'assets.zip'
];

const CDN_HOSTS = [
  'code.jquery.com',
  'cdnjs.cloudflare.com',
  'maxcdn.bootstrapcdn.com',
  'cdn.jsdelivr.net'
];

// Cache key: same-origin URLs lose their query string (script.js?v=<random>
// would otherwise create an unbounded number of entries) and hash.
function keyFor(url) {
  const u = new URL(url, self.location.href);
  if (u.origin === self.location.origin) { u.search = ''; }
  u.hash = '';
  return u.href;
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(SHELL.map(async (path) => {
      try {
        const res = await fetch(new Request(path, { cache: 'reload' }));
        if (res && res.ok) { await cache.put(keyFor(res.url || new URL(path, self.location.href).href), res); }
      } catch (e) { /* tolerate individual failures */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((n) => n.startsWith(CACHE_PREFIX) && n !== CACHE_NAME)
      .map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

function isRomPath(url) {
  return /(^|\/)roms(\/|$)/i.test(url.pathname);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  if (req.headers.has('range')) return;

  const url = new URL(req.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (isRomPath(url)) return;

  const sameOrigin = url.origin === self.location.origin;
  // Cross-origin: only the known CDN hosts; everything else (cloud save) passes through.
  if (!sameOrigin && !CDN_HOSTS.includes(url.hostname)) return;

  // The WASM core, its loader, assets and icons only change together with a CACHE_VERSION bump:
  // serve them cache-first so each launch does not re-download and re-write ~3 MB, and a
  // half-updated js/wasm pair can never be mixed.
  if (sameOrigin && /(n64wasm\.(js|wasm)|assets\.zip|\/icons\/)/.test(url.pathname)) {
    event.respondWith(cacheFirst(req));
    return;
  }

  event.respondWith(staleWhileRevalidate(event, req));
});

async function cacheFirst(req) {
  const cache = await caches.open(CACHE_NAME);
  const key = keyFor(req.url);
  const cached = await cache.match(key);
  if (cached) return cached;
  const res = await fetch(req);
  if (res && res.ok) { try { await cache.put(key, res.clone()); } catch (e) { } }
  return res;
}

async function staleWhileRevalidate(event, req) {
  const cache = await caches.open(CACHE_NAME);
  const key = keyFor(req.url);
  // Navigations: ignore any query string on the page itself via the normalised key.
  const cached = await cache.match(key);

  const network = fetch(req).then(async (res) => {
    // Cache ok responses and opaque (no-cors CDN) responses.
    if (res && (res.ok || res.type === 'opaque')) {
      try { await cache.put(key, res.clone()); } catch (e) { /* quota etc. */ }
    }
    return res;
  });

  if (cached) {
    event.waitUntil(network.catch(() => {}));
    return cached;
  }
  try {
    return await network;
  } catch (err) {
    if (req.mode === 'navigate') {
      const shell = await cache.match(keyFor('index.html')) || await cache.match(keyFor('./'));
      if (shell) return shell;
    }
    throw err;
  }
}
