// Keeps the app itself (and the 3D hotel's models) on the computer or phone,
// so it opens fast and can be installed. Only this site's own files are kept;
// the API (names, rooms) is never stored here.
const VERSION = 'rooming-v2'
const SHELL = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/logo-96.png']

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

function keep(request, response) {
  if (response.ok) {
    const copy = response.clone()
    caches.open(VERSION).then((cache) => cache.put(request, copy))
  }
  return response
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== location.origin) return

  // Pages: the newest from the network, the kept copy when offline
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => keep('/', response))
        .catch(() => caches.match('/')),
    )
    return
  }

  // Built files have a fingerprint in their name and never change: keep them
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(caches.match(request).then((kept) => kept || fetch(request).then((response) => keep(request, response))))
    return
  }

  // Models, icons, the manifest: the kept copy at once, refreshed in the background
  event.respondWith(
    caches.match(request).then((kept) => {
      const fresh = fetch(request).then((response) => keep(request, response)).catch(() => kept)
      return kept || fresh
    }),
  )
})
