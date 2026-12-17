
'use strict';
let R=null, readerTick=0, resizeJob, speechToken=0, raf, wake;
const panel=$('#reader');
const playerModes=['auto','speed','audio'];
function indexText(b,text){
 const starts=new Uint32Array(b.count+1),newlines=new Uint8Array(b.count),chapters=[],headers=new Set(),known=new Set(classicsById.get(b.id)?.chapters);
 let i=0,prevEnd=0,lineStart=0,re=/\S+/gu,m;
 function finishLine(){
  let at=starts[lineStart];if(prevEnd-at>150||prevEnd<=at)return;
  let title=text.slice(at,prevEnd);
  if(known.has(title)||/^(?:глава|часть|предисловие|эпилог|пролог|введение|раздел|действие|заключение|chapter|part|prologue|epilogue|introduction)(?:[.:\s]|$)|^[IVXLCDM]{1,9}\.?$/iu.test(title)){
   headers.add(lineStart);chapters.push({at:lineStart,title})
  }
 }
 while(m=re.exec(text)){
  starts[i]=m.index;
  if(i&&m.index>prevEnd){
   let gap=text.slice(prevEnd,m.index);
   if(/[\r\n]/.test(gap)){newlines[i]=/\n\s*\n/.test(gap)?2:1;finishLine();lineStart=i}
  }
  prevEnd=re.lastIndex;i++
 }
 finishLine();starts[i]=text.length;
 return {starts,newlines,chapters,headers,text,n:i}
}
function word(at){return R.text.slice(R.starts[at],R.starts[at+1]).trim()}
function excerpt(at,n){return R.text.slice(R.starts[at],R.starts[Math.min(R.n,at+n)]).trim()}
function binSeek(offset){let l=0,h=R.n;while(l+1<h){let m=(l+h)>>1;if(R.starts[m]<=offset)l=m;else h=m}return l}
function bookHTML(from,to){
 let html='',i=from;
 while(i<to){
  let start=i,head=R.headers.has(i);
  html+='<div class="para'+(head?' heading':R.newlines[i]===1?' line':'')+'">';
  do{html+=(i>start?' ':'')+'<span data-w="'+i+'">'+esc(word(i))+'</span>';i++}while(i<to&&!R.newlines[i]&&i<start+180);
  html+='</div>';
 }
 return html
}
function daily(){
 const k=dayKey();
 return stats[k]??={seconds:0,words:0,training:0}
}
function persistReader(){
 if(!R)return;
 if(!R.training){if(R.b.pos!==R.pos||R.b.done!==R.finished){R.b.pos=R.pos;R.b.done=R.finished;saveB(R.b)}}
 saveSettings()
}
function readerStatus(){
 if(!R)return;
 const pc=R.finished?100:Math.min(99,Math.floor(R.pos/R.n*100)),at=$('#seek');
 if(!at)return;
 if(!R.drag)at.value=R.pos;
 $('#percent').textContent=pc+'%';
 let speed=R.mode==='speed'?R.speed:R.mode==='audio'?150*prefs.rate:220;
 $('#remaining').textContent=R.training?'Тренировка · '+formatSecs(R.left):R.finished?'Книга прочитана':'Осталось ≈ '+duration((R.n-R.pos)/speed);
 let mark=$('[data-a="mark"]');
 if(mark){let active=R.b.notes.some(n=>n.kind==='mark'&&n.at===R.pos);if(mark.classList.contains('marked')!==active)mark.classList.toggle('marked',active)}
 if($('#play')){
  let label=R.playing?'Пауза':R.finished?'Сначала':'Пуск';
  if($('#play').getAttribute('aria-label')!==label){$('#play').setAttribute('aria-label',label);el('#play',ic(R.playing?'Pause':R.finished?'RotateCcw':'Play',23))}
 }
 if($('#speedNum'))$('#speedNum').textContent=R.speed;
 if($('#prevPage'))$('#prevPage').disabled=R.pos<=0;
 if($('#nextPage'))$('#nextPage').disabled=R.finished
}
function formatSecs(s){return Math.floor(s/60)+':'+String(Math.ceil(s%60)).padStart(2,'0')}
async function openReader(b,mode,at,training=false){
 if(R)exitReader();
 let text=await getText(b.id);if(!text)throw Error('Не удалось открыть текст');
 const idx=indexText(b,text);
 let pos=at??(b.done?0:b.pos);
 if(training)pos=Math.floor(Math.random()*Math.max(1,idx.n-Math.ceil((prefs.wpm+prefs.step*prefs.train*1.5)*prefs.train)));
 else{b.opened=Date.now();b.done=false;b.pos=pos;saveB(b)}
 R={...idx,b,mode,pos:clamp(pos,0,idx.n-1),playing:false,finished:false,training,speed:prefs.wpm,left:prefs.train*60,elapsed:0,practiced:0,history:[],autoRest:0,lastUse:Date.now(),anchor:0};
 history.pushState({reading:true},'');$('#shell').hidden=true;panel.hidden=false;document.title=b.title+' · Лист';
 paintReader();
 const openedReader=R;
 if(document.fonts?.status==='loading')document.fonts.ready.then(()=>{if(R===openedReader&&!R.playing)onResize()});
 readerTick=setInterval(()=>{
  if(!R||document.hidden||modal.open)return;
  if(R.playing||(!playerModes.includes(R.mode)&&Date.now()-R.lastUse<150000))daily().seconds++;
  if(R.training&&R.playing){
   R.elapsed++;R.left--;
   if(R.left<=0)return finishTraining();
   if(R.elapsed%20===0)R.speed=Math.min(1500,R.speed+prefs.step);
   readerStatus()
  }
  if(Date.now()-(R.lastSave||0)>3200){R.lastSave=Date.now();persistReader()}
 },1000);
 if(training)play()
}
function exitReader(back=true){
 if(!R)return;pause();persistReader();clearInterval(readerTick);clearTimeout(resizeJob);
 if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});
 R=null;panel.hidden=true;panel.innerHTML='';panel.className='';$('#shell').hidden=false;document.title='Лист · Библиотека';paint();
 if(back&&history.state?.reading)history.back()
}
window.addEventListener('popstate',()=>{if(R){if(modal.open)closePop();exitReader(false)}})
function paintReader(){
 const m=R.mode,pager=m==='page',showPlayer=playerModes.includes(m),toc=R.training;
 panel.className='mode-'+m;
 panel.innerHTML=`<header class="readHead"><div class="row">
 ${ib('leave','ArrowLeft','К библиотеке')}<div class="rtitle"><b>${esc(R.b.title)}</b>${tag(R.b.author||R.b.format)}</div></div>
 <div class="row rtools">${toc?'':ib('find','Search','Поиск в книге')+ib('mark','Bookmark','Закладка')+ib('rNotes','NotebookPen','Заметки и цитаты','','','desk')}
 ${ib('readerSettings','Settings2','Настройки чтения')+ib('fullscreen','Maximize','На весь экран','','','desk')+ib('rMenu','Ellipsis','Меню чтения')}</div></header>
 <div id="reading" class="${m==='speed'?'speed':'prose'}">${m==='speed'?`<button class="stage" data-a="togglePlay" aria-label="Пуск или пауза"><div id="focusBox"><div id="focusText"></div></div></button>`:'<div id="paper"></div>'}</div>
 <footer class="readFoot">
 <div class="seekRow"><span id="percent"></span><input id="seek" aria-label="Место в книге" type="range" min="0" max="${R.n-1}" value="${R.pos}"><span id="remaining"></span></div>
 <div class="readBar">
 ${toc?'':`<button data-a="modes" aria-label="${modes[m][1]}" class="modeChoice">${ic(modes[m][0])}${tag(modes[m][1])}${ic('ChevronDown',16)}</button>`}
 ${showPlayer?`<div class="player">${ib('prev','SkipBack','Назад')}<button id="play" class="primary" data-a="togglePlay"></button>${ib('next','SkipForward','Вперёд')}</div>`:pager?`<div class="player"><button class="ib" data-a="prev" id="prevPage" aria-label="Предыдущая страница">${ic('ChevronLeft',25)}</button><button class="ib" data-a="next" id="nextPage" aria-label="Следующая страница">${ic('ChevronRight',25)}</button></div>`:''}
 ${m==='speed'?`<div class="meters"><button data-a="tuneSpeed"><b id="speedNum">${R.speed}</b> сл/мин</button><button data-a="tuneChunk">${tag(prefs.chunk,'chunkNum')} ${prefs.chunk===1?'слово':prefs.chunk<5?'слова':'слов'}</button></div>`:m==='auto'||m==='audio'?btn('readerSettings','SlidersHorizontal',m==='audio'?prefs.rate+'×':prefs.auto+' пкс/с','rateBtn'):btn('speedMode','Zap','Скорочтение','speedShortcut')}
 </div></footer>`;
 setReadingStyle();go(R.pos,false);
 let seek=$('#seek');
 seek.oninput=()=>{R.drag=true;pause();$('#percent').textContent=Math.floor(+seek.value/R.n*100)+'%';$('#remaining').textContent=excerpt(+seek.value,5)};
 seek.onchange=()=>{R.drag=false;go(+seek.value)};
 let view=$('#reading');
 if(m!=='speed'){
  view.addEventListener('scroll',trackScroll,{passive:true});
  view.addEventListener('click',e=>{
   if(getSelection()?.toString().trim())return;
   if(pager){let x=e.clientX/window.innerWidth;if(x<.31)turnPage(-1);else if(x>.69)turnPage(1)}
   else if(showPlayer)togglePlay()
  });
  let x,y;
  view.addEventListener('touchstart',e=>{x=e.touches[0].clientX;y=e.touches[0].clientY},{passive:true});
  view.addEventListener('touchend',e=>{let dx=e.changedTouches[0].clientX-x,dy=e.changedTouches[0].clientY-y;
   if(pager&&Math.abs(dx)>50&&Math.abs(dy)<Math.abs(dx)&&!getSelection()?.toString()){turnPage(dx<0?1:-1)}
  },{passive:true})
 }
}
function setReadingStyle(){
 panel.style.setProperty('--fontsize',prefs.size+'px');
 panel.style.setProperty('--leading',prefs.line);
 panel.style.setProperty('--font',prefs.font==='serif'?'var(--serif)':prefs.font==='sans'?'Manrope, sans-serif':'system-ui, sans-serif');
}
function moveTo(at,read=false){
 let next=clamp(at,0,R.n-1);
 if(read&&next>R.pos){daily().words+=next-R.pos;if(R.training)R.practiced+=next-R.pos}
 R.pos=next;R.finished=false
}
function go(at,stop=true){
 if(stop)pause();moveTo(at);R.lastUse=Date.now();
 if(R.mode==='speed'){R.deadline=0;focusWords(false)}
 else if(R.mode==='page'){R.history=[];drawPage()}
 else drawStream();
 readerStatus()
}
function wordTop(i){return $('#paper [data-w="'+i+'"]')?.getBoundingClientRect().top??0}
function drawStream(){
 R.start=Math.max(0,R.pos-260);R.end=Math.min(R.n,R.pos+780);
 renderAround(R.pos,0)
}
function renderAround(anchor,extra){
 let v=$('#reading'),p=$('#paper');
 p.innerHTML=bookHTML(R.start,R.end);
 p.style.paddingBottom=R.end===R.n?Math.floor(v.clientHeight*.68)+'px':'8px';
 v.scrollTop+=wordTop(anchor)-v.getBoundingClientRect().top-9-extra;
 R.anchor=v.scrollTop;R.ignorePos=anchor;R.lastScroll=performance.now();
 if(R.mode==='audio')highlight()
}
function trackScroll(){
 if(!R||R.mode==='page'||R.mode==='speed'||R.drag)return;
 let v=$('#reading');
 if(!v||Math.abs(v.scrollTop-R.anchor)<1)return;
 R.lastUse=Date.now();
 if(R.mode==='audio'&&R.playing)return;
 let l=R.start,h=R.end-1,top=v.getBoundingClientRect().top+9,threshold=top-prefs.size*.32;
 while(l<h){let m=Math.floor((l+h)/2);if(wordTop(m)<threshold)l=m+1;else h=m}
 let offset=wordTop(l)-top,delta=l-R.pos;
 if(delta!==0){moveTo(l,delta<160);readerStatus()}
 R.anchor=v.scrollTop;
 if((l<R.start+100&&R.start>0)||(l>R.end-360&&R.end<R.n)){
  R.start=Math.max(0,l-260);R.end=Math.min(R.n,l+780);renderAround(l,offset)
 }
 if(v.scrollHeight-v.scrollTop-v.clientHeight<2&&R.end===R.n&&v.scrollTop>1)finish()
}
function measurePage(base,limit,backward=false){
 const v=$('#reading'),p=$('#paper');
 let l=1,h=Math.min(700,limit),best=1;
 while(l<=h){
  let count=Math.floor((l+h)/2);
  p.innerHTML=backward?bookHTML(base-count,base):bookHTML(base,base+count);
  if(p.scrollHeight<=v.clientHeight-5){best=count;l=count+1}else h=count-1
 }
 return best
}
function drawPage(end){
 let v=$('#reading'),p=$('#paper');v.scrollTop=0;
 R.to=end??R.pos+measurePage(R.pos,R.n-R.pos);
 p.innerHTML=bookHTML(R.pos,R.to);v.scrollTop=0;
 if(!matchMedia('(prefers-reduced-motion: reduce)').matches)p.animate([{opacity:.55},{opacity:1}],{duration:160})
}
function turnPage(dir){
 if(dir>0){
 if(R.finished)return;
 if(R.to>=R.n){finish();return}
 R.history.push(R.pos);moveTo(R.to,true);drawPage()
 }else if(R.pos>0){
 let end=R.pos;moveTo(R.history.pop()??(end-measurePage(end,end,true)));drawPage(end)
 }
 R.lastUse=Date.now();readerStatus()
}
function focusWords(animate=true){
 let start=R.pos,end=start,seen=0;
 while(end<R.n&&seen<prefs.chunk){
  if(/[\p{L}\p{N}]/u.test(word(end))||end-start>10)seen++;
  end++;
 }
 while(end<R.n&&/^[.,?!…:;»]+$/u.test(word(end))&&end-start<15)end++;
 R.next=end;
 let line=excerpt(start,end-start).replace(/\s+/g,' '),box=$('#focusBox'),out=$('#focusText');
 let arr=Array.from(line),idx=Math.floor((arr.length-1)/2);
 if(prefs.focus){
  let matches=[...arr.keys()].filter(k=>/[\p{L}\p{N}]/u.test(arr[k]));
  if(matches.length)idx=matches.reduce((a,b)=>Math.abs(a-idx)<=Math.abs(b-idx)?a:b)
 }
 out.innerHTML=esc(arr.slice(0,idx).join(''))+'<span class="'+(prefs.focus?'pivot':'')+'">'+esc(arr[idx])+'</span>'+esc(arr.slice(idx+1).join(''));
 let max=box.clientWidth-18;
 let font=Math.min(100,prefs.size*2.7,Math.max(30,box.clientWidth*.126));
 out.style.fontSize=font+'px';out.style.left='50%';out.style.whiteSpace='nowrap';out.style.maxWidth='none';
 let w=out.scrollWidth;
 if(w>max){font=Math.max(18,Math.floor(font*max/w*.98));out.style.fontSize=font+'px'}
 if(out.scrollWidth>max){out.style.whiteSpace='normal';out.style.maxWidth=max+'px';out.style.textWrap='balance'}
 if(prefs.focus&&out.style.whiteSpace==='nowrap'){
 let center=out.firstElementChild.offsetLeft+out.firstElementChild.offsetWidth/2;
 let diff=out.offsetWidth/2-center,room=Math.max(0,(max-out.offsetWidth)/2);
 out.style.left='calc(50% + '+clamp(diff,-room,room)+'px)'
 }
 let delay=60000/R.speed*Math.max(1,seen);
 if(prefs.delays){
  if(/[.!?…][»"'”)]*$/u.test(line))delay+=60000/R.speed*.75;
  else if(/[,;:—][»"'”)]*$/u.test(line))delay+=60000/R.speed*.32;
  if(/\p{L}{10,}/u.test(line))delay+=60000/R.speed*.28
 }
 R.delay=delay;
 const fx={fade:{opacity:.12},slide:{opacity:0,transform:'translate(-50%,calc(-50% + .26em))'},zoom:{opacity:.17,transform:'translate(-50%,-50%) scale(.92)',filter:'blur(3px)'}};
 if(animate&&fx[prefs.animation]&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
  out.getAnimations().forEach(x=>x.cancel());
  out.animate([fx[prefs.animation],{opacity:1,transform:'translate(-50%,-50%) scale(1)',filter:'blur(0px)'}],{duration:Math.min(delay*.34,155),easing:'ease-out'})
 }
}
function speedLoop(){
 clearTimeout(R.timer);
 const now=performance.now();
 R.deadline=Math.max(R.deadline||now,now-0.4*R.delay)+R.delay;
 R.timer=setTimeout(()=>{
  if(!R?.playing||R.mode!=='speed')return;
  if(R.next>=R.n)return finish();
  moveTo(R.next,true);focusWords();readerStatus();speedLoop()
 },R.deadline-now)
}
function autoLoop(ts){
 if(!R?.playing||R.mode!=='auto')return;
 const view=$('#reading');let delta=Math.min(100,ts-(R.frame||ts));R.frame=ts;
 R.autoRest+=delta*prefs.auto/1000;let step=Math.floor(R.autoRest);R.autoRest-=step;
 if(step)view.scrollTop+=step;
 if(view.scrollHeight-view.scrollTop-view.clientHeight<1&&R.end===R.n)return finish();
 raf=requestAnimationFrame(autoLoop)
}
const voices=()=>window.speechSynthesis?.getVoices().filter(v=>v.localService)||[];
function highlight(){
 const last=$('#paper .spoken');if(last)last.classList.remove('spoken');
 if(R.pos<R.start||R.pos>=R.end){drawStream();return}
 let t=$('[data-w="'+R.pos+'"]');if(!t)return;t.classList.add('spoken');
 let view=$('#reading'),r=t.getBoundingClientRect(),box=view.getBoundingClientRect();
 if(r.top<box.top||r.bottom>box.bottom-30){view.scrollTop+=r.top-box.top-10;R.anchor=view.scrollTop}
}
function speakNext(){
 if(!R?.playing)return;
 let available=voices(),voice=available.find(v=>v.voiceURI===prefs.voice)||available.find(v=>/^ru/i.test(v.lang))||available[0];
 if(!voice){pause();popup('Голос недоступен','<p>Для чтения вслух нужен локальный голос. В настройках синтеза речи телефона скачайте голос для нужного языка и перезапустите браузер.</p>');return}
 let at=R.pos,end=Math.min(R.n,at+30);
 for(let i=at+1;i<end;i++)if(/[.!?…][»"”)]*$/u.test(word(i-1))||R.newlines[i]){end=i;break}
 let utter=new SpeechSynthesisUtterance(excerpt(at,end-at)),token=++speechToken;
 utter.voice=voice;utter.rate=prefs.rate;utter.lang=voice.lang;R.utter=utter;
 utter.onboundary=e=>{if(token!==speechToken||!R?.playing)return;moveTo(clamp(binSeek(R.starts[at]+e.charIndex),at,end-1),true);highlight();readerStatus()};
 utter.onend=()=>{if(token!==speechToken||!R?.playing)return;if(end>=R.n)return finish();moveTo(end,true);highlight();readerStatus();speakNext()};
 utter.onerror=e=>{if(speechToken!==token)return;pause();say('Сбой озвучивания. Проверьте голос в настройках.')};
 highlight();speechSynthesis.speak(utter)
}
async function keepScreen(){
 try{if(navigator.wakeLock){const lock=await navigator.wakeLock.request('screen');if(!R?.playing)await lock.release();else wake=lock}}catch{}
}
function play(){
 if(R.playing)return;
 if(R.finished)go(0);
 R.deadline=0;R.playing=true;R.lastUse=Date.now();readerStatus();keepScreen();
 if(R.mode==='speed'){focusWords();speedLoop()}
 if(R.mode==='auto'){R.frame=0;raf=requestAnimationFrame(autoLoop)}
 if(R.mode==='audio')speakNext()
}
function pause(){
 if(!R)return;
 R.playing=false;clearTimeout(R.timer);cancelAnimationFrame(raf);speechToken++;if(R.mode==='audio')window.speechSynthesis?.cancel();
 if(wake){wake.release().catch(()=>{});wake=null}
 readerStatus()
}
function togglePlay(){if(R.playing)pause();else play()}
function finish(){
 if(R.finished)return;
 if(R.training){daily().words+=R.n-R.pos;R.practiced+=R.n-R.pos;moveTo(0);focusWords();speedLoop();return}
 pause();daily().words+=R.n-R.pos;R.pos=R.n-1;R.finished=true;readerStatus();persistReader();say('Книга прочитана')
}
function finishTraining(){
 pause();daily().training++;persistReader();
 let report=`За ${duration(R.elapsed/60)} вы прошли ${nf(R.practiced)} слов. Итоговый темп — ${R.speed} сл/мин.`;
 exitReader();popup('Тренировка завершена',`<p>${report}</p>${btn('close','Check','Готово','primary block')}`)
}


document.addEventListener('selectionchange',()=>{
 let shortcut=$('#quoteShortcut'),sel=getSelection();
 if(!R||R.training||modal.open||sel?.isCollapsed||!sel?.toString().trim()||!$('#paper')?.contains(sel.anchorNode)){
  shortcut?.remove();return
 }
 let range=sel.getRangeAt(0),start=range.startContainer;
 if(start.nodeType===3)start=start.parentNode;
 R.clip={text:sel.toString().slice(0,6000),at:Number(start.closest('[data-w]')?.dataset.w??R.pos)};
 if(!shortcut){
  shortcut=document.createElement('button');shortcut.id='quoteShortcut';shortcut.className='primary';
  shortcut.innerHTML=ic('Quote',17)+'Сохранить цитату';shortcut.onpointerdown=e=>e.preventDefault();
  shortcut.onclick=()=>{let clip=R.clip;shortcut.remove();noteForm(R.b,undefined,clip)};panel.append(shortcut)
 }
});
function readerNotes(){
 let b=R.b;
 popup('Заметки и закладки',`<div class="actions">${btn('makeNote','NotebookPen','Записать','primary')}${btn('mark','Bookmark','Закладка','soft')}</div>
 ${b.notes.map(n=>noteCard(b,n)).join('')||'<p class="hint">Сохраните текущее место или выделите отрывок и нажмите «Записать».</p>'}`)
}
function findDialog(){
 popup('Поиск и главы',`<input type="search" class="field" placeholder="Найти в книге" id="inBook" autofocus><div id="results"></div>`);
 const t=$('#inBook'),book=R.b;
 function results(){
 const q=norm(t.value.trim());let s='';
 if(!q){
  s=menuRow('goto','BookOpen','Начало книги',book.id,'0');
  for(let ch of R.chapters.slice(0,600))s+=menuRow('goto','',ch.title,book.id,ch.at);
  if(!R.chapters.length)s+='<p class="hint">Заголовки глав в тексте не найдены.</p>'
 }else{
  R.searchText??=norm(R.text);
  let i=0,total=0;
  while((i=R.searchText.indexOf(q,i))!==-1){
   let at=binSeek(i);s+=`<button class="menuRow hit" data-a="goto" data-id="${book.id}" data-v="${at}"><span>${esc(R.text.slice(Math.max(0,i-34),i))}<mark>${esc(R.text.slice(i,i+q.length))}</mark>${esc(R.text.slice(i+q.length,i+q.length+48))}</span></button>`;
   i+=q.length;if(++total>=100)break
  }
  if(!total)s='<p class="hint">Совпадений нет.</p>';
  if(total>=100)s+='<p class="hint">Показаны первые 100 совпадений.</p>'
 }
 el('#results',s)
 }
 t.oninput=results;results()
}
function checkOpt(k,title){return `<label class="check">${esc(title)}<input type="checkbox" data-key="${k}" ${prefs[k]?'checked':''}></label>`}
function selectPref(k,title,list){
 return `<label>${esc(title)}<select data-key="${k}">${Object.entries(list).map(([v,t])=>`<option value="${esc(v)}" ${prefs[k]===v?'selected':''}>${esc(t)}</option>`).join('')}</select></label>`
}
function speedPrefs(){
 return (R.training?'':range('wpm','Скорость',50,1500,10,prefs.wpm,' сл/мин'))+range('chunk','Слов за показ',1,10,1,prefs.chunk)
}
function readerSettings(){
 let custom='';
 if(R.mode==='speed')custom=speedPrefs()+selectPref('animation','Смена слов',{fade:'Плавное появление',slide:'Сдвиг вверх',zoom:'Приближение с размытием',none:'Без анимации'})+checkOpt('focus','Выделить опорную букву')+checkOpt('delays','Паузы на знаках и длинных словах');
 if(R.mode==='auto')custom=range('auto','Скорость прокрутки',5,180,1,prefs.auto,' пкс/с');
 if(R.mode==='audio')custom=range('rate','Темп речи',.5,2,.1,prefs.rate,'×')+selectPref('voice','Голос',{'':'Системный · локальный',...Object.fromEntries(voices().map(v=>[v.voiceURI,v.name+' · '+v.lang]))})+'<p class="hint">Доступны голоса, установленные на устройстве.</p>';
 popup('Настройки чтения',custom+themeSwatches()+selectPref('font','Шрифт',{serif:'С засечками · PT Serif',sans:'Без засечек · Manrope',system:'Системный'})+range('size','Размер шрифта',14,40,1,prefs.size,'')+(R.mode==='speed'?'':range('line','Интервал строк',1.2,2.4,.05,prefs.line))+btn('close','Check','Готово','primary block'))
}
function changedPref(k){
 if(!R)return;
 setReadingStyle();
 if(k==='wpm')R.speed=prefs.wpm;
 if(k==='chunk')el('[data-a="tuneChunk"]',`<span class="chunkNum">${prefs.chunk}</span> ${prefs.chunk===1?'слово':prefs.chunk<5?'слова':'слов'}`);
 if(k==='auto'||k==='rate')el('.rateBtn',ic('SlidersHorizontal')+(k==='auto'?prefs.auto+' пкс/с':prefs.rate+'×'))
 if(R.mode==='speed')focusWords(false);
 else if(['line','size','font'].includes(k))go(R.pos);
 readerStatus()
}
function changeMode(m){
 pause();closePop();R.mode=m;
 if(m==='page'||m==='scroll')prefs.mode=m;
 R.speed=prefs.wpm;saveSettings();paintReader()
}
async function readerAction(a,id,v,target){
 let b=R.b;
 if(a==='leave'){closePop();exitReader()}
 else if(a==='speedMode')changeMode('speed');
 else if(a==='modes')popup('Режим чтения',Object.entries(modes).map(([k,[i,t]])=>menuRow('mode',i,t,k,'',R.mode===k)).join(''));
 else if(a==='mode')changeMode(id);
 else if(a==='find')findDialog();
 else if(a==='togglePlay')togglePlay();
 else if(a==='prev'||a==='next'){
  let dir=a==='prev'?-1:1;
  if(R.mode==='page')turnPage(dir);
  else{
   let playing=R.playing;
   let prev=R.pos;
   if(R.mode==='speed'&&dir<0){
    let seen=0;
    while(prev>0&&seen<prefs.chunk){prev--;if(/[\p{L}\p{N}]/u.test(word(prev)))seen++}
    while(prev>0&&/^[—–«“„"(]+$/u.test(word(prev-1)))prev--
   }
   if(R.mode==='speed'&&dir===1&&R.next>=R.n){
    if(R.training){go(0);if(playing)play();return}
    return finish()
   }
   go(R.mode==='speed'?(dir===1?R.next:prev):R.pos+dir*25);
   if(playing)play()
  }
 }else if(a==='readerSettings')readerSettings();
 else if(a==='tuneSpeed'||a==='tuneChunk')popup('Скорочтение',speedPrefs()+btn('close','Check','Готово','primary block'));
 else if(a==='fullscreen'){
  closePop();
  if(document.fullscreenElement){await document.exitFullscreen();panel.classList.remove('full')}
  else if(panel.classList.contains('full'))panel.classList.remove('full');
  else{try{await document.documentElement.requestFullscreen()}catch{}panel.classList.add('full')}
  setTimeout(()=>{if(R){if(R.mode==='speed')focusWords(false);else go(R.pos)}},150)
 }else if(a==='rNotes')readerNotes();
 else if(a==='makeNote')noteForm(b);
 else if(a==='mark'){
   const n=b.notes.find(n=>n.kind==='mark'&&n.at===R.pos);
   if(n)b.notes.splice(b.notes.indexOf(n),1);
   else b.notes.unshift({id:uid(),kind:'mark',at:R.pos,quote:excerpt(R.pos,12),body:'',date:Date.now()});
   saveB(b);readerStatus();if(modal.open)readerNotes();else say(n?'Закладка удалена':'Закладка добавлена')
 }else if(a==='rMenu'){
  popup('Чтение',(R.training?'':menuRow('modes','BookOpen','Режим чтения')+menuRow('find','List','Поиск и главы')+menuRow('rNotes','NotebookPen','Заметки и закладки')+menuRow('makeNote','Quote','Сохранить цитату')+menuRow('toStart','RotateCcw','К началу книги'))+menuRow('fullscreen',panel.classList.contains('full')?'Minimize':'Maximize',panel.classList.contains('full')?'Свернуть':'На весь экран')+menuRow('leave','LibraryBig','В библиотеку'))
 }else if(a==='toStart'){closePop();go(0)}
}
function onResize(){
 clearTimeout(resizeJob);
 if(!R)return;
 resizeJob=setTimeout(()=>{if(!R)return;
  if(R.mode==='speed')focusWords(false);
  else if(R.mode==='page'){R.history=[];drawPage()}
  else if(!R.playing)drawStream()
 },170)
}
window.addEventListener('resize',onResize);
document.addEventListener('fullscreenchange',()=>{if(!document.fullscreenElement)panel.classList.remove('full')});
window.addEventListener('pagehide',()=>{if(R){pause();persistReader()}});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&R){pause();persistReader()}});
document.addEventListener('pointerdown',()=>{if(R)R.lastUse=Date.now()},{passive:true});
document.addEventListener('keydown',e=>{
 if(!R||modal.open||['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName)||e.ctrlKey||e.altKey||e.metaKey)return;
 R.lastUse=Date.now();
 if(e.key==='Escape'){exitReader();return}
 if(e.key===' '&&playerModes.includes(R.mode)){e.preventDefault();togglePlay()}
 if(['ArrowRight','ArrowLeft'].includes(e.key)){e.preventDefault();act(e.key==='ArrowRight'?'next':'prev')}
});
window.speechSynthesis?.getVoices()

