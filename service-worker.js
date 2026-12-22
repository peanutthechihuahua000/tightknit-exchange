// Tightknit Exchange — service worker
// Bump CACHE_NAME whenever site files change, so phones pick up the
// new version instead of serving the old cached shell.
const CACHE_NAME = 'tightknit-shell-v113';
const SHELL_FILES = [
  '/',
  '/index.html',
  '/styles.css',
  '/app.js',
  '/ads.js',
  '/auth.js',
  '/profile.js',
  '/map.js', '/neighbor.js', '/deals.js','/payments.js','/push.js','/holiday.js','/translate.js',
  '/market.js',
  '/jobs.js',
  '/board.js',
  '/alerts.js',
  '/config.js',
  '/supabaseClient.js',
  '/moderation.js',
  '/reports.js',
  '/contacts.js',
  '/admin.js',
  '/manifest.json',
  '/icon-180.png',
  '/icon-192.png',
  '/icon-512.png'
];

self.addEventListener('install', event=>{
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache=>cache.addAll(SHELL_FILES))
      .then(()=>self.skipWaiting())
  );
});

self.addEventListener('activate', event=>{
  event.waitUntil(
    caches.keys()
      .then(keys=>Promise.all(keys.filter(k=>k!==CACHE_NAME).map(k=>caches.delete(k))))
      .then(()=>self.clients.claim())
  );
});

self.addEventListener('fetch', event=>{
  const url = new URL(event.request.url);
  // Only handle our own site's GET requests. Supabase, map tiles, and
  // ad scripts always go straight to the network.
  if(event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  event.respondWith(
    caches.match(event.request).then(cached=>{
      const network = fetch(event.request).then(res=>{
        if(res.ok){
          const copy = res.clone();
          caches.open(CACHE_NAME).then(cache=>cache.put(event.request, copy));
        }
        return res;
      }).catch(()=>cached);
      return cached || network;
    })
  );
});

self.addEventListener('push', event=>{
  let d={title:'Tightknit Exchange',body:'You have new activity.',url:'/'};
  try{ d={...d,...event.data.json()}; }catch(e){}
  event.waitUntil(self.registration.showNotification(d.title,{body:d.body,icon:'/icon-192.png',badge:'/icon-192.png',data:{url:d.url||'/'}}));
});
self.addEventListener('notificationclick', event=>{
  event.notification.close();
  const url=(event.notification.data&&event.notification.data.url)||'/';
  event.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(cs=>{
    for(const c of cs){ if('focus' in c){ c.navigate(url); return c.focus(); } }
    return clients.openWindow(url);
  }));
});
