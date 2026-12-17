
function updateOffline(text){
 offline=text;let el=$('#offlineInfo');if(el)el.textContent=text
}
async function startOffline(){
 if(window.standaloneFile){updateOffline('Все необходимые файлы встроены в приложение.');return}
 if(!('serviceWorker' in navigator)){updateOffline('Офлайн-режим недоступен. Откройте приложение в Chrome через HTTPS.');return}
 try{
 const reg=await navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'});
 const timeout=new Promise((_,fail)=>setTimeout(()=>fail(Error()),90000));
 await Promise.race([navigator.serviceWorker.ready,timeout]);
 updateOffline('Готово к работе без интернета. Все файлы сохранены.');
 if(reg.waiting)reg.waiting.postMessage('activate')
 }catch{updateOffline('Не все файлы сохранены. Проверьте подключение и перезагрузите страницу перед уходом в офлайн.')}
}
boot().catch(e=>{el('#main',empty('HardDrive','Хранилище недоступно','Откройте «Лист» в обычном окне Chrome и разрешите хранение данных сайтов.'));console.error(e)});
startOffline();

