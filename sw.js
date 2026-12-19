// Fauna & Flora Census service worker: keeps the app shell on the device so the field
// book opens on a weak signal. Census data itself always comes from the live
// database, never from this cache.
//
// The cached HTML and the scripts it references must belong to the same
// deployment, otherwise an offline or stale load shows a page whose buttons
// never become interactive. So the shell precache stores the page together
// with every assets/ file that page references.
const CACHE = 'fieldcount-shell-v6'
const BASE = new URL('./', self.location.href).pathname
const SHELL = [
  BASE + 'manifest.json',
  BASE + 'favicon.svg',
  BASE + 'logo192.png',
  BASE + 'logo512.png',
  BASE + 'gannet-fieldbook.jpg',
  BASE + 'og-fieldcount.jpg',
]

async function cachePageAndAssets(request, response) {
  const cache = await caches.open(CACHE)
  const copy = response.clone()
  await cache.put(request, copy)
  const html = await response.text()
  const assets = Array.from(
    html.matchAll(/(?:src|href)="([^"]*(?:\/assets\/|\.(?:css|js|jpg|jpeg|png|svg|webp))[^"]*)"/g),
    (match) => match[1],
  )
  await Promise.all(
    [...new Set(assets)].map((url) => cache.add(url).catch(() => undefined)),
  )
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE)
      await cache.addAll(SHELL).catch(() => undefined)
      try {
        const response = await fetch(BASE, { cache: 'reload' })
        if (response.ok) await cachePageAndAssets(BASE, response)
      } catch {
        // Offline during install: the runtime fetch handler fills the cache.
      }
      await self.skipWaiting()
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith(BASE + 'api/')) return

  // Pages: fresh copy when online, cached shell when the signal drops.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            event.waitUntil(
              cachePageAndAssets(request, response.clone()).catch(() => undefined),
            )
          }
          return response
        })
        .catch(() =>
          caches
            .match(request)
            .then((cached) => cached || caches.match(BASE))
            .then((cached) => cached || Response.error()),
        ),
    )
    return
  }

  // Build assets and images: serve the stored copy straight away and refresh
  // it in the background.
  if (
    url.pathname.startsWith(BASE + 'assets/') ||
    url.pathname.startsWith(BASE + 'icons/') ||
    /\.(?:css|js|png|jpg|jpeg|svg|webp|woff2?)$/.test(url.pathname)
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const network = fetch(request)
          .then((response) => {
            if (response.ok) {
              const copy = response.clone()
              caches
                .open(CACHE)
                .then((cache) => cache.put(request, copy))
                .catch(() => undefined)
            }
            return response
          })
          .catch(() => undefined)
        if (cached) {
          event.waitUntil(network)
          return cached
        }
        return network.then((response) => response || Response.error())
      }),
    )
  }
})
