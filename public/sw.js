const cacheName = 'guardium-shell-v8'
const brandFiles = ['/brand/g-mark.png', '/brand/guardium-wordmark.png', '/brand/signin-photo.webp', '/brand/request-photo.webp']
const iconFiles = ['/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png', '/apple-touch-icon.png', '/favicon-32.png']
self.addEventListener('install', event => event.waitUntil(caches.open(cacheName).then(async cache => {
  const response = await fetch('/')
  const html = await response.clone().text()
  const paths = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(x => x[1])
  // Self-hosted brand fonts are referenced from the bundled CSS, not index.html. Precache the Latin files so
  // the app keeps its typography offline from the first install.
  const fonts = []
  for (const css of paths.filter(p => p.endsWith('.css'))) {
    const text = await fetch(css).then(r => r.text()).catch(() => '')
    for (const [, url] of text.matchAll(/url\(["']?(\/assets\/[^"')]+\.woff2)["']?\)/g)) if (/-latin-(?!ext)/.test(url)) fonts.push(url)
  }
  await cache.addAll([...new Set([...paths, ...fonts, ...brandFiles, ...iconFiles])])
  await cache.put('/', response)
})))
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('guardium-shell-') && key !== cacheName).map(key => caches.delete(key)))).then(() => self.clients.claim())))
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== location.origin) return
  if (event.request.mode === 'navigate' && !url.pathname.startsWith('/api/')) {
    event.respondWith(fetch(event.request).catch(() => caches.match('/')))
  } else if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/brand/')) {
    // Hashed bundles never change, so cache-first is safe. Store anything fetched later (lazy chunks, other font subsets).
    event.respondWith(caches.match(event.request).then(hit => hit || fetch(event.request).then(response => {
      if (response.ok && !(response.headers.get('content-type') || '').includes('text/html')) { const copy = response.clone(); event.waitUntil(caches.open(cacheName).then(cache => cache.put(event.request, copy))) }
      return response
    })))
  }
})
self.addEventListener('push', event => event.waitUntil(self.registration.showNotification('Guardium Inventory',{body:'Open the app to view an inventory update.',icon:'/icon-192.png'})))
self.addEventListener('notificationclick',event=>{event.notification.close();event.waitUntil(self.clients.openWindow('/'))})
