const cacheName = 'guardium-shell-v1'
self.addEventListener('install', event => event.waitUntil(caches.open(cacheName).then(async cache => {
  const response = await fetch('/')
  const html = await response.clone().text()
  const paths = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(x => x[1])
  await cache.addAll([...paths,'/manifest.webmanifest','/icon-192.png','/icon-512.png'])
  await cache.put('/', response)
})))
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('guardium-shell-') && key !== cacheName).map(key => caches.delete(key)))).then(() => self.clients.claim())))
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== location.origin) return
  if (event.request.mode === 'navigate' && !url.pathname.startsWith('/api/')) {
    event.respondWith(fetch(event.request).catch(() => caches.match('/')))
  } else if (url.pathname.startsWith('/assets/')) {
    event.respondWith(caches.match(event.request).then(hit => hit || fetch(event.request)))
  }
})
self.addEventListener('push', event => event.waitUntil(self.registration.showNotification('Guardium Inventory',{body:'Open the app to view an inventory update.',icon:'/icon-192.png'})))
self.addEventListener('notificationclick',event=>{event.notification.close();event.waitUntil(self.clients.openWindow('/'))})