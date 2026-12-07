const C='facefit-v134',F=['./','./index.html','./manifest.json','./icon-180.png','./icon-512.png','./fp-coin.png','./fonts/barlow-700.woff2','./fonts/barlow-600.woff2'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(F)));self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))));self.clients.claim()});
self.addEventListener('fetch',e=>{const r=e.request;if(r.method!=='GET'||new URL(r.url).pathname.startsWith('/api/'))return;
  if(r.mode==='navigate'||r.url.endsWith('.html')){e.respondWith(fetch(r).then(res=>{const cp=res.clone();caches.open(C).then(c=>c.put('./index.html',cp));return res}).catch(()=>caches.match('./index.html',{ignoreSearch:true})));return}
  e.respondWith(caches.match(r,{ignoreSearch:true}).then(c=>c||fetch(r).then(res=>{if(res.ok&&new URL(r.url).origin===location.origin){const cp=res.clone();caches.open(C).then(x=>x.put(r,cp))}return res})))});
self.addEventListener('push',e=>{let d={};try{d=e.data.json()}catch(x){d={title:'FaceFit',body:e.data?e.data.text():''}}
  e.waitUntil(self.registration.showNotification(d.title||'FaceFit',{body:d.body||'',icon:'./icon-180.png',badge:'./icon-180.png',tag:d.tag,renotify:!!d.tag,data:{url:d.url||'/'}}))});
self.addEventListener('notificationclick',e=>{e.notification.close();const url=new URL((e.notification.data&&e.notification.data.url)||'/',self.location.origin).href;
  e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(L=>{for(const c of L){if('focus' in c){c.postMessage({nav:url});return c.focus()}}return clients.openWindow(url)}))});
