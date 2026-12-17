
const fs=require('node:fs'),path=require('node:path');
const read=f=>fs.readFileSync('dist/'+f,'utf8');
const b64=f=>fs.readFileSync('dist/'+f).toString('base64');
const data=f=>'data:'+({svg:'image/svg+xml',webp:'image/webp',png:'image/png',woff2:'font/woff2'}[f.split('.').at(-1)])+';base64,'+b64(f)
let resources=fs.readdirSync('dist/pdf').filter(f=>!f.endsWith('.txt')).map(f=>'pdf/'+f)
let extra=`window.standaloneFile=true;
window.embeddedCredits=${JSON.stringify(['credits.txt','pdf/NOTICE.txt','pdf/LICENSE-PDFJS.txt','pdf/LICENSE-TESSERACT.txt'].map(read))};
window.assetURL=(function(){
 let store=${JSON.stringify(Object.fromEntries(resources.map(f=>[f,b64(f)])))},out={};
 return function(f){
  if(out[f])return out[f];
  const bytes=Uint8Array.from(atob(store[f]),c=>c.charCodeAt(0));
  delete store[f];
  return out[f]=URL.createObjectURL(new Blob([bytes],{type:f.endsWith('.js')?'text/javascript':'application/octet-stream'}))
 }
})();`;
function script(s){return '<script>'+s.replace(/<\/script/ig,'<\\/script')+'</script>'}
let src=read('index.html').replace('<link rel="manifest" href="app.webmanifest">','').replaceAll('assets/icon-192.png',data('assets/icon-192.png'))
 .replace(/<link rel="stylesheet" href="([^"]+)">/g,(_,p)=>'<style>'+read(p).replace(/url\((assets\/.+?)\)/g,(_,asset)=>'url('+data(asset)+')')+'</style>')
 .replace(/<script src="([^"]+)"><\/script>/g,(_,p)=>(p==='icons.js'?script(extra):'')+script(read(p).replaceAll('assets/mark.svg',data('assets/mark.svg'))));
fs.writeFileSync('../List.html',src);
console.log('bytes',fs.statSync('../List.html').size);

