const VERSION='list-a829528f053b',URLS=["./app.js","./app.webmanifest","./backup.js","./classics.js","./credits.txt","./fflate.js","./icons.js","./imports.js","./index.html","./mobi.js","./pdf.js","./reader.css","./reader.js","./start.js","./style.css","./assets/books.webp","./assets/icon-192.png","./assets/icon-512.png","./assets/icon.svg","./assets/lake.webp","./assets/manrope-cyrillic-wght-normal.woff2","./assets/manrope-latin-wght-normal.woff2","./assets/mark.svg","./assets/pt-serif-cyrillic-400-normal.woff2","./assets/pt-serif-cyrillic-700-normal.woff2","./assets/pt-serif-latin-400-normal.woff2","./assets/pt-serif-latin-700-normal.woff2","./pdf/LICENSE-PDFJS.txt","./pdf/LICENSE-TESSERACT.txt","./pdf/NOTICE.txt","./pdf/eng.bin","./pdf/engine.bin","./pdf/ocr-worker.js","./pdf/pdf.min.js","./pdf/pdf.worker.min.js","./pdf/rus.bin"];
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(VERSION);
 try{
  for(let i=0;i<URLS.length;i+=6)await cache.addAll(URLS.slice(i,i+6).map(url=>new Request(url,{cache:'reload',credentials:'same-origin'})));
  await self.skipWaiting();
 }catch(e){await caches.delete(VERSION);throw e}
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 for(let k of await caches.keys())if(k.startsWith('list-')&&k!==VERSION)await caches.delete(k);
 await self.clients.claim()
})()));
self.addEventListener('fetch',event=>{
 if(event.request.method!=='GET'||new URL(event.request.url).origin!==location.origin)return;
 event.respondWith((async()=>{
 const cache=await caches.open(VERSION);
 const r=await cache.match(event.request,{ignoreSearch:true});
 if(r)return r;
 if(event.request.mode==='navigate' && new URL(event.request.url).pathname===new URL(self.registration.scope).pathname)return (await cache.match('./index.html'))||fetch(event.request);
 return fetch(event.request)
 })())
});
