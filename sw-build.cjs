
const fs=require('node:fs'),crypto=require('node:crypto')
const files=fs.readdirSync('dist',{recursive:true}).filter(p=>fs.statSync('dist/'+p).isFile()&&p!=='sw.js')
const hash=crypto.createHash('sha256');files.forEach(p=>hash.update(fs.readFileSync('dist/'+p)))
fs.writeFileSync('dist/sw.js',`const VERSION='list-${hash.digest('hex').slice(0,12)}',URLS=${JSON.stringify(files.map(p=>'./'+p))};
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
`)

