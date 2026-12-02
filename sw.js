const C='bothoor-v2',LIBC='bothoor-lib-v1',F=['./','index.html','manifest.json','icon.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(F)));self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C&&x!==LIBC&&x.startsWith('bothoor')).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const r=e.request,u=new URL(r.url);
  if(r.method!=='GET')return;
  // ملفات النموذج: مكتبة الذكاء تحفظها بنفسها
  if(/huggingface\.co$|hf\.co$/.test(u.hostname))return;
  if(u.origin===location.origin){
    // ملفات التطبيق: من النت أول (عشان التحديثات)، ومن الجهاز لو ما في نت
    e.respondWith(fetch(r).then(res=>{if(res.ok){const cp=res.clone();caches.open(C).then(c=>c.put(r,cp))}return res})
      .catch(()=>caches.match(r,{ignoreSearch:true}).then(x=>x||caches.match('index.html'))));
    return;
  }
  if(u.hostname==='cdn.jsdelivr.net'){
    // محرك الذكاء: من الجهاز أول
    e.respondWith(caches.open(LIBC).then(c=>c.match(r).then(x=>x||fetch(r).then(res=>{if(res.ok)c.put(r,res.clone());return res}))));
  }
});
