'use strict';
const $=q=>document.querySelector(q), $$=q=>[...document.querySelectorAll(q)];
const esc=v=>String(v??'').replace(/[<>"'&]/g,k=>({'<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;','&':'&amp;'}[k]));
const el=(s,html)=>{const a=$(s);if(a)a.innerHTML=html};
const uid=()=>crypto.randomUUID?.()||'u'+Date.now().toString(36)+Math.random().toString(36).slice(2);
const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
function ic(k,s=20){return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${glyphs[k]||''}</svg>`}
function btn(a,icon,t,c='',id='',v=''){return `<button class="${c}" data-a="${a}" data-id="${esc(id)}" data-v="${esc(v)}">${icon?ic(icon):''}${esc(t)}</button>`}
const ib=(a,i,t,id='',v='',c='')=>`<button class="ib ${c}" aria-label="${esc(t)}" title="${esc(t)}" data-a="${a}" data-id="${esc(id)}" data-v="${esc(v)}">${ic(i)}</button>`
const tag=(t,c='')=>`<span class="${c}">${esc(t)}</span>`;
const nf=n=>Math.round(n).toLocaleString('ru');
const duration=mins=>{let m=Math.ceil(mins);return m>=60?Math.floor(m/60)+' ч'+(m%60?' '+m%60+' мин':''):m+' мин'};
const dayKey=(day=new Date())=>[day.getFullYear(),String(day.getMonth()+1).padStart(2,'0'),String(day.getDate()).padStart(2,'0')].join('-');
const wordsN=s=>s.match(/\S+/gu)?.length||0;
const percent=b=>b.done?100:Math.min(99,Math.floor(b.pos/Math.max(1,b.count)*100))
const findBook=id=>books.find(b=>b.id===id);
const byName=id=>shelves.find(s=>s.id===id);
const classicsById=new Map(classics.map(b=>[b.id,b]))
const defaults={theme:'light',view:'grid',sort:'added',goal:20,font:'serif',size:22,line:1.75,mode:'scroll',wpm:300,chunk:1,animation:'fade',focus:true,delays:true,auto:34,rate:1,voice:'',train:1,step:25};
const themes={light:'Светлая',paper:'Бумага',silver:'Платина',black:'OLED',dark:'Тёмная'};
const modes={scroll:['ScrollText','Прокрутка'],page:['BookOpen','Страницы'],auto:['Rows3','Автопрокрутка'],audio:['Headphones','Озвучивание'],speed:['Zap','Скорочтение']};
const sorts={added:'Сначала новые',opened:'Недавно открыты',title:'По названию',author:'По автору',progress:'По прогрессу'};
const filters={all:'Все книги',current:'Читаю',later:'В планах',done:'Прочитано'};
const navigation={home:['LibraryBig','Библиотека'],fav:['Heart','Избранное'],notes:['NotebookPen','Заметки'],stats:['ChartColumn','Статистика'],train:['Zap','Тренировка']};
let books=[],shelves=[],stats={},prefs={...defaults},page='home',term='',filter='all',noteFilter='all',db,toastTimeout,importing=null,offline='Подготовка файлов…',installPrompt;
const modal=$('#modal');
function say(msg){clearTimeout(toastTimeout);$('#toast').textContent=msg;$('#toast').className='show';toastTimeout=setTimeout(()=>$('#toast').className='',3500)}
function popup(title,body,wide=false){
 if(R)pause();
 modal.className=wide?'wide':'';
 modal.innerHTML=`<header><h2>${esc(title)}</h2>${ib('close','X','Закрыть')}</header><div class="content">${body}</div>`;
 if(!modal.open)modal.showModal();modal.scrollTop=0
}
function closePop(){if(importing)importing.abort();modal.close()}
function dialogAction(t,msg,a,id,label,del=false){popup(t,`<p>${esc(msg)}</p><div class="row end">${btn('close','','Отмена','soft')}${btn(a,'',label,del?'danger':'primary',id)}</div>`)}
function errorMsg(e){return e.name==='QuotaExceededError'?'На устройстве недостаточно места':e.message||'Не удалось сохранить данные'}
function transaction(names,fn){
 return new Promise((ok,fail)=>{let tx=db.transaction(names,'readwrite');tx.oncomplete=ok;tx.onabort=()=>fail(tx.error||new Error('Сохранение прервано'));try{fn(k=>tx.objectStore(k))}catch(e){tx.abort();fail(e)}})
}
function readDb(k,id){return new Promise((ok,err)=>{let st=db.transaction(k).objectStore(k),r=id===undefined?st.getAll():st.get(id);r.onsuccess=()=>ok(r.result);r.onerror=()=>err(r.error)})}
const getText=id=>readDb('texts',id)
const saveB=b=>transaction(['books'],st=>st('books').put(b,b.id)).catch(e=>say(errorMsg(e)));
const saveSettings=()=>transaction(['config'],st=>st('config').put({shelves,prefs,stats},'all')).catch(e=>say(errorMsg(e)));
const setTheme=()=>{document.documentElement.dataset.theme=prefs.theme;document.querySelector('meta[name=theme-color]').content=getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()}
function newBook(b,id=uid()){return {id,title:b.title||'Без названия',author:b.author||'',format:b.format||'Текст',cover:b.cover||'',count:wordsN(b.text),added:Date.now(),opened:0,pos:0,done:false,fav:false,shelves:[],notes:[]}}
async function seed(onlyMissing=false){
 let seeded=[],ids=['nights','sails','mtsyri','cherry','garnet','captain','heart'];
 if(!onlyMissing)shelves=[{id:'classic',name:'Классика'},{id:'fiction',name:'Повести'},{id:'poems',name:'Поэзия'}];
 for(let id of ids){if(findBook(id))continue;let b=newBook(classicsById.get(id),id);b.added=100-ids.indexOf(id);b.shelves=['classic',...(id==='mtsyri'?['poems']:['cherry','heart'].includes(id)?[]:['fiction'])].filter(byName);seeded.push(b)}
 await transaction(['books','texts','config'],st=>{
 for(let b of seeded){st('books').put(b,b.id);st('texts').put(classicsById.get(b.id).text,b.id)}
 st('config').put({shelves,prefs,stats},'all')});books.push(...seeded)
}
async function boot(){
 db=await new Promise((ok,err)=>{let req=indexedDB.open('list-local',1);req.onupgradeneeded=()=>['books','texts','config'].forEach(n=>req.result.createObjectStore(n));req.onsuccess=()=>ok(req.result);req.onerror=()=>err(req.error)});
 let [cfg,loaded]=await Promise.all([readDb('config','all'),readDb('books')]);books=loaded;
 if(cfg){shelves=cfg.shelves;prefs={...defaults,...cfg.prefs};stats=cfg.stats}else await seed();
 setTheme();paint()
}
function navBtn(k,mini=false){let [i,t]=navigation[k]||['Settings','Настройки'];return btn('page',i,mini&&k==='train'?'Тренировка':t,'navbtn '+(page===k?'active':''),k)}
const logo='<div class="logo"><img alt="" src="assets/mark.svg">Лист</div>';
function side(){
 let mins=Math.floor((stats[dayKey()]?.seconds||0)/60);
 el('aside',`${logo}<nav>${Object.keys(navigation).map(k=>navBtn(k)).join('')}</nav>
 <div class="shelfTitle">Мои полки${ib('shelfAdd','Plus','Создать полку')}</div>
 <div class="shelfNav">${shelves.map(s=>`<button data-a="page" data-id="${s.id}" class="navbtn ${page===s.id?'active':''}">${ic('Folder',19)}<span>${esc(s.name)}</span><small>${books.filter(b=>b.shelves.includes(s.id)).length}</small></button>`).join('')}</div>
 <div class="lower"><button class="goal" data-a="goal"><span class="ring" style="--pct:${clamp(mins*100/prefs.goal,0,100)}%">${ic(mins>=prefs.goal?'Check':'Target',20)}</span><span>Цель на день<small>${mins} из ${prefs.goal} мин</small></span></button>
 ${btn('settings','Settings','Настройки','navbtn')}</div>`);
 el('#mobile',Object.keys(navigation).map(k=>navBtn(k,true)).join(''))
}
function paint(){
 side();let shelf=byName(page),library=page==='home'||page==='fav'||shelf;
 let title=navigation[page]?.[1]||shelf?.name||'Библиотека';
 el('#main',`<div class="topbar"><div class="row title">${page==='home'?'<img class="mobile-logo" src="assets/mark.svg" alt="Лист">':''}${shelf?ib('page','ChevronLeft','Все книги','home'):''}<h1>${esc(title)}</h1>${shelf?ib('shelfEdit','Pencil','Изменить полку',shelf.id):''}</div>
 <div class="row tools">${library?`<label class="search">${ic('Search',19)}<input type="search" placeholder="Поиск книг" aria-label="Поиск книг" value="${esc(term)}" id="search"></label>${ib('searchToggle','Search','Поиск','','','onlyMobile')}${btn('add','Plus','Добавить книгу','primary addBtn')}`:''}${ib('settings','Settings','Настройки','','','onlyMobile')}</div></div>
 <div id="body"></div>`);
 if(library)libraryView();else if(page==='notes')notesView();else if(page==='stats')statsView();else trainView()
}
function cover(b){
 let i=['captain','nights','sails','cherry','mtsyri','garnet'].indexOf(b.id);
 if(i>=0)return `<div class="cover artwork" style="background-position:${i%3*50}% ${i>2?100:0}%" role="img" aria-label="${esc(b.title)}"></div>`
 if(/^data:image\/(?:png|webp|jpeg|gif|jpg);base64,[A-Za-z0-9+/=\s]+$/i.test(b.cover))return `<div class="cover"><img loading="lazy" src="${b.cover}" alt=""></div>`;
 let colors=['#295764','#86523e','#404060','#824248','#284c40','#7a673b'];
 return `<div class="cover generic" style="background-color:${colors[(b.title.length+b.author.length)%6]}">${tag(b.author)}<b>${esc(b.title)}</b>${ic('Feather',30)}</div>`
}
function feature(b){
 const started=!!b.opened&&!b.done;
 return `<article class="feature"><button class="featuredBook" data-a="read" data-id="${b.id}" aria-label="Читать ${esc(b.title)}">${cover(b)}</button>
 <div class="desc"><div class="eyebrow">${ic(started?'Bookmark':'BookOpen',16)}${started?'Продолжить чтение':'Книга дня'}</div>
 <h2>${esc(b.title)}</h2>${tag(b.author||b.format,'author')}
 <div class="details">${started?`<progress value="${percent(b)}" max="100"></progress>${percent(b)}%`:ic('Clock',16)} ${started?'· Осталось ':''}${duration((b.count-(started?b.pos:0))/220)}${started?'':`<span>·</span>${nf(b.count)} слов`}</div></div>
 <div class="actions">${btn('read','BookOpen',started?'Продолжить':'Читать','primary',b.id)}${btn('speed','Zap','Скорочтение','glass',b.id)}</div></article>`
}
function card(b){return `<article class="book"><button class="front" data-a="read" data-id="${b.id}" aria-label="Открыть ${esc(b.title)}">${cover(b)}${b.fav?`<span class="heart">${ic('Heart',14)}</span>`:''}</button>
 <div class="bookText"><button class="bookName" data-a="read" data-id="${b.id}">${esc(b.title)}</button><div class="sub">${esc(b.author||b.format)}</div>${b.done?`<div class="bookDone">${ic('Check',14)}Прочитано</div>`:b.opened?`<div class="pbar"><progress max="100" value="${percent(b)}"></progress>${percent(b)}%</div>`:''}</div>${ib('bookMenu','Ellipsis','Действия · '+b.title,b.id,'','bookActions')}</article>`}
function empty(icon,title,detail,action=''){return `<div class="empty">${ic(icon,36)}<h2>${esc(title)}</h2><p>${esc(detail)}</p>${action}</div>`}
function libraryView(){
 let shelf=byName(page),subset=books.filter(b=>shelf?b.shelves.includes(page):page==='fav'?b.fav:true);
 let list=subset.filter(b=>(filter==='all'||(b.done?'done':b.opened?'current':'later')===filter)&&norm(b.title+' '+b.author).includes(norm(term.trim())));
 list.sort((a,b)=>(['title','author'].includes(prefs.sort)?a[prefs.sort].localeCompare(b[prefs.sort],'ru'):prefs.sort==='progress'?percent(b)-percent(a):b[prefs.sort]-a[prefs.sort])||b.added-a.added)
 const recent=books.filter(b=>b.opened&&!b.done).sort((a,b)=>b.opened-a.opened)[0],pick=recent||(!findBook('captain')?.done&&findBook('captain'))||list.find(b=>!b.done);
 let none=term||filter!=='all'?empty('Search','Ничего не найдено','Измените запрос или выберите другой фильтр.',btn('reset','','Сбросить фильтры','soft')):shelf?empty('Folder','Полка пока пуста','Добавьте на неё книги из библиотеки.',btn('fillShelf','Plus','Выбрать книги','primary',shelf.id)):page==='fav'?empty('Heart','Здесь будет избранное','Нажмите на три точки у книги и добавьте её в избранное.'):empty('Library','Добавьте первую книгу','Откройте файл с устройства или вставьте текст.',btn('add','Plus','Добавить книгу','primary'));
 el('#body',`${page==='home'&&!term&&filter==='all'&&pick?feature(pick):''}
 <div class="toolbar"><div class="row"><button class="filter" data-a="filters">${filters[filter]}${ic('ChevronDown',19)}</button>${tag(list.length,'badge')}${shelf?ib('fillShelf','FolderPlus','Наполнить полку',shelf.id):''}</div>
 <div class="row tools">${ib('shelves','Folder','Мои полки','','','onlyMobile')}<button class="sort" data-a="sort" aria-label="Сортировка">${ic('ArrowDownWideNarrow',19)}${tag(sorts[prefs.sort])}</button>
 <div class="toggle">${ib('view','LayoutGrid','Плитка','grid','',prefs.view==='grid'?'sel':'')}${ib('view','List','Список','list','',prefs.view==='list'?'sel':'')}</div></div></div>
 ${list.length?`<div class="books ${prefs.view}">${list.map(card).join('')}</div>`:none}`)
}
function norm(s){return s.toLowerCase().replace(/ё/g,'е')}
function menuRow(action,icon,title,id='',v='',selected=false){return `<button data-a="${action}" data-id="${esc(id)}" data-v="${esc(v)}" class="menuRow ${selected?'chosen':''}">${icon?ic(icon):''}${tag(title)}${selected?ic('Check'):''}</button>`}
function bookMenu(b){
 popup('О книге',`<div class="info">${cover(b)}<div><h3>${esc(b.title)}</h3><p>${esc(b.author)}<br>${esc(b.format)} · ${nf(b.count)} слов<br>${duration(b.count/220)} чтения</p></div></div>
 <div class="actions">${btn('read','BookOpen','Читать','primary',b.id)}${btn('speed','Zap','Скорочтение','soft',b.id)}</div>
 ${menuRow('fav','Heart',b.fav?'Убрать из избранного':'В избранное',b.id,'',b.fav)}
 ${menuRow('assign','Folder','Добавить на полку',b.id)}
 ${menuRow('edit','Pencil','Название и автор',b.id)}
 ${menuRow('done','CircleCheck',b.done?'Вернуть в планы':'Отметить прочитанной',b.id)}
 ${b.pos||b.opened?menuRow('restart','RotateCcw','Начать заново',b.id):''}
 ${menuRow('delete','Trash2','Удалить книгу',b.id)}
 ${classicsById.has(b.id)?`<a class="source" href="${esc(classicsById.get(b.id).source)}" target="_blank" rel="noopener noreferrer">Источник · Викитека ${ic('ExternalLink',14)}</a>`:''}`)
}
function optionsMap(map,active,action){return Object.entries(map).map(([k,t])=>menuRow(action,'',t,k,'',active===k)).join('')}
function shelfForm(id,bookId=''){
 let cur=byName(id);
 popup(cur?'Изменить полку':'Новая полка',`<form id="shelfForm" data-id="${id}" data-book="${bookId}"><label>Название<input name="title" value="${esc(cur?.name)}" required maxlength="45" autofocus></label><div class="row end">${cur?btn('delShelf','Trash2','Удалить','danger',id):''}<button class="primary">Сохранить</button></div></form>`)
}
function fillShelf(s){popup(s.name,`${books.map(b=>menuRow('inShelf','BookOpen',b.title,b.id,s.id,b.shelves.includes(s.id))).join('')||'<p>Сначала добавьте книги в библиотеку.</p>'}${btn('close','','Готово','primary block')}`)}
function assignShelf(b){popup('Мои полки',`${shelves.map(s=>menuRow('inShelf','Folder',s.name,b.id,s.id,b.shelves.includes(s.id))).join('')}${menuRow('shelfAdd','Plus','Новая полка',b.id)}${btn('close','','Готово','primary block')}`)}
function addDialog(){
 popup('Добавить книгу',`<button class="filebox" data-a="pick">${ic('FileUp',34)}<b>Выбрать файлы</b><span>Можно выбрать сразу несколько книг</span></button>
 <p class="hint">FB2, EPUB, TXT, PDF, DOCX, ODT, RTF, HTML, Markdown, MOBI, AZW3 без DRM и ZIP с книгами.</p>
 ${menuRow('paste','ClipboardPaste','Вставить текст')}
 <p class="hint">Сканы в PDF распознаются на устройстве на русском и английском языках. Это может занять несколько минут.</p>`)
}
async function addBook(b){
 if(!b.text.trim())throw Error('В книге нет текста');
 let meta=newBook(b);
 if(byName(page))meta.shelves.push(page);
 if(page==='fav')meta.fav=true;
 await transaction(['books','texts'],s=>{s('books').put(meta,meta.id);s('texts').put(b.text,meta.id)});
 books.push(meta);return meta
}
async function addFiles(files){
 if(importing||!files.length||R)return;
 navigator.storage?.persist?.().catch(()=>{});
 let added=0,problems=[],ctrl=new AbortController();importing=ctrl;
 popup('Добавление книг',`<div class="loading">${ic('LoaderCircle',30)}<p id="status"></p></div>${btn('close','','Остановить','soft block')}`);
 for(let [i,f] of [...files].entries()){
  if(ctrl.signal.aborted)break;
  let update=t=>{if($('#status'))$('#status').textContent=(files.length>1?`${i+1}/${files.length} · `:'')+f.name+' — '+t};update('Загрузка');
  try{for(let parsed of await importBooks(f,update,ctrl.signal)){
   if(ctrl.signal.aborted)break;
   if(parsed.error)problems.push(parsed.error);
   else {await addBook(parsed);added++}
  }}catch(e){if(!ctrl.signal.aborted)problems.push(f.name+' · '+errorMsg(e))}
 }
 importing=null;closePop();if(added){if(!byName(page)&&page!=='fav')page='home';filter='all';term='';prefs.sort='added';saveSettings();paint()}
 const result='Добавлено книг · '+added;
 if(problems.length)popup(result,`<p>${problems.map(esc).join('<br>')}</p>${btn('close','','Понятно','primary block')}`);else say(ctrl.signal.aborted?'Импорт остановлен. '+result:result)
}

function range(key,title,min,max,step,value,unit=''){
 return `<label class="range">${esc(title)}<output>${esc(value)}${unit}</output><input type="range" min="${min}" max="${max}" step="${step}" value="${value}" data-unit="${unit}" data-key="${key}"></label>`
}
const themeSwatches=()=>`<div class="themes">${Object.entries(themes).map(([k,t])=>`<button data-theme="${k}" data-a="theme" data-id="${k}" class="${k===prefs.theme?'selected':''}"><span>Аа</span>${t}</button>`).join('')}</div>`
function settings(){
 popup('Настройки',`<h4>Оформление</h4>${themeSwatches()}
 ${range('goal','Цель на день',5,180,5,prefs.goal,' мин')}
 <h4>На этом устройстве</h4>
 <p class="hint" id="offlineInfo">${esc(offline)}</p>
 ${window.standaloneFile?'':menuRow('install','Smartphone','Как установить')}
 ${menuRow('export','Download','Сохранить резервную копию')}
 ${menuRow('restore','Upload','Восстановить из копии')}
 ${menuRow('classic','Library','Вернуть книги из подборки')}
 <p class="hint">Книги и история хранятся в этом браузере. Перед очисткой данных сайта или сменой устройства сохраните копию.</p>
 ${menuRow('about','Info','О приложении')}`)
}
function noteCard(b,n){return `<article class="note"><div class="row"><button data-a="goto" data-id="${b.id}" data-v="${n.at}">${ic(n.kind==='mark'?'Bookmark':n.kind==='quote'?'Quote':'NotebookPen',18)}${esc(b.title)}</button><div class="row">${ib('editNote','Pencil','Изменить',b.id,n.id)}${ib('removeNote','Trash2','Удалить',b.id,n.id)}</div></div>
 <button data-a="goto" data-id="${b.id}" data-v="${n.at}"><blockquote>${esc(n.quote)}</blockquote>${n.body?tag(n.body,'body'):''}</button>
 <small>${new Date(n.date).toLocaleDateString('ru')} · ${Math.floor(n.at/b.count*100)}%</small></article>`}
function notesView(){
 let list=books.flatMap(b=>b.notes.filter(n=>noteFilter==='all'||n.kind===noteFilter).map(n=>({b,n}))).sort((a,b)=>b.n.date-a.n.date)
 el('#body',`<div class="chips">${Object.entries({all:'Все',mark:'Закладки',quote:'Цитаты',note:'Заметки'}).map(([k,t])=>btn('noteFilter','',t,k===noteFilter?'active':'',k)).join('')}</div>
 <div class="noteList">${list.map(({b,n})=>noteCard(b,n)).join('')||empty('NotebookPen','Пока нет записей','Откройте книгу и нажмите на значок закладки. Чтобы записать мысль, откройте заметки в меню чтения.')}</div>`)
}
function noteForm(b,n,clip){
 let sel=getSelection(),at=n?.at??R?.pos??0,q=n?.quote??'';
 if(!n&&sel&&!sel.isCollapsed&&$('#reader').contains(sel.anchorNode)){
   q=sel.toString().slice(0,6000);let r=sel.getRangeAt(0).startContainer;if(r.nodeType===3)r=r.parentNode;
   at=Number(r.closest('[data-w]')?.dataset.w??at)
 }
 if(clip){q=clip.text;at=clip.at}
 if(!q&&R)q=excerpt(at,18);
 popup(n?'Изменить запись':'Сохранить отрывок',`<form id="noteForm" data-id="${b.id}" data-at="${at}" data-note="${n?.id||''}">
 <label>Цитата<textarea name="quote" rows="4" required maxlength="20000">${esc(q)}</textarea></label>
 <label>Заметка<textarea name="body" rows="3" placeholder="Напишите свою мысль" maxlength="20000">${esc(n?.body)}</textarea></label>
 <button class="primary block">Сохранить</button></form>`)
}
function statsView(){
 let days=Array.from({length:7},(_,i)=>{let d=new Date();d.setDate(d.getDate()-6+i);return {label:d.toLocaleString('ru',{weekday:'short'}),v:(stats[dayKey(d)]?.seconds||0)/60}})
 let max=Math.max(prefs.goal,...days.map(d=>d.v)),total=Object.values(stats).reduce((a,d)=>({seconds:a.seconds+d.seconds,words:a.words+d.words,training:a.training+d.training}),{words:0,seconds:0,training:0});
 el('#body',`<section class="panel"><div class="row split"><h2>Последние 7 дней</h2>${btn('goal','Target',prefs.goal+' мин','soft')}</div>
 <div class="chart">${days.map(d=>`<div><div style="height:${d.v/max*100}%"><span>${Math.floor(d.v)}</span></div>${d.label}</div>`).join('')}</div>
 <p class="hint">Минуты чтения за день</p></section>
 <div class="tiles">${[['Clock','Время чтения',duration(Math.floor(total.seconds/60))],['BookOpen','Прочитано книг',books.filter(b=>b.done).length],['BookText','Слов пройдено',nf(total.words)],['Zap','Тренировок',total.training]].map(([i,t,v])=>`<div class="panel">${ic(i,24)}<h2>${v}</h2>${esc(t)}</div>`).join('')}</div>
 <p class="hint">Количество слов оценивается по продвижению в тексте. Переходы через поиск и ползунок не учитываются.</p>
 <h2>История чтения</h2><div class="books list">${books.filter(b=>b.opened).sort((a,b)=>b.opened-a.opened).map(card).join('')||'<p class="hint">Здесь появятся открытые книги.</p>'}</div>`)
}
function trainView(){
 let list=[...books].sort((a,b)=>b.count-a.count);
 el('#body',`<div class="train panel"><div class="eyebrow">${ic('Zap',16)} Скорочтение</div><h2>Набирайте темп</h2>
 <p>Каждые 20 секунд скорость будет расти. Для тренировки берётся отрывок из выбранной книги. Закладка останется на месте.</p>
 ${!list.length?btn('add','Plus','Добавить книгу','primary'):`<label>Книга<select id="trainBook">${list.map(b=>`<option value="${b.id}">${esc(b.title)}</option>`).join('')}</select></label>
 ${range('train','Время',1,10,1,prefs.train,' мин')}
 ${range('wpm','Начальная скорость',50,1500,10,prefs.wpm,' сл/мин')}
 ${range('step','Ускорение',0,100,5,prefs.step,' сл/мин')}
 ${range('chunk','Слов за показ',1,10,1,prefs.chunk)}
 ${btn('trainStart','Play','Начать тренировку','primary block')}`}</div>`)
}
function navigate(id){
 if(R)exitReader();closePop();page=id;filter='all';term='';paint();window.scrollTo(0,0)
}
let pendingBackup;
async function restoreArchive(){
 if(!pendingBackup)return;
 let {books:list,texts,prefs:p,shelves:s,stats:d}=pendingBackup,clean={...defaults};
 const options={theme:Object.keys(themes),view:['grid','list'],sort:Object.keys(sorts),mode:Object.keys(modes),animation:['fade','slide','zoom','none'],font:['serif','sans','system']};
 const limits={wpm:[50,1500],chunk:[1,10],size:[14,40],line:[1.2,2.4],auto:[5,180],rate:[.5,2],step:[0,100],train:[1,10],goal:[1,360]};
 for(let k in defaults){
 if(typeof p[k]!==typeof defaults[k])continue;
 if(options[k]&&!options[k].includes(p[k]))continue;
 if(limits[k]){p[k]=clamp(p[k],...limits[k]);if(!['rate','line'].includes(k))p[k]=Math.round(p[k])}
 clean[k]=p[k]
 }
 await transaction(['books','texts','config'],st=>{
 st('books').clear();st('texts').clear();
 list.forEach(b=>{st('books').put(b,b.id);st('texts').put(texts[b.id],b.id)});
 st('config').put({shelves:s,prefs:clean,stats:d},'all')
 })
 pendingBackup=null;books=list;shelves=s;prefs=clean;stats=d;setTheme();navigate('home');say('Библиотека восстановлена')
}
async function act(a,id='',v='',target){
 let b=findBook(id);
 if(a==='close')closePop();
 else if(a==='page')navigate(id);
 else if(a==='add')addDialog();
 else if(a==='pick')$('#files').click();
 else if(a==='paste')popup('Вставить текст','<form id="pasteForm"><label>Название<input name="title" placeholder="Новый текст" maxlength="200"></label><label>Автор<input name="author" maxlength="150"></label><label>Текст<textarea name="text" rows="8" required maxlength="12000000"></textarea></label><button class="primary block">Добавить в библиотеку</button></form>');
 else if(a==='searchToggle'){$('.topbar').classList.toggle('searching');if($('.topbar').classList.contains('searching'))$('#search').focus();else{$('#search').value=term='';libraryView()}}
 else if(a==='reset'){term='';filter='all';paint()}
 else if(a==='view'){prefs.view=id;saveSettings();libraryView()}
 else if(a==='sort')popup('Сортировка',optionsMap(sorts,prefs.sort,'order'));
 else if(a==='filters')popup('Показать',optionsMap(filters,filter,'filter'));
 else if(a==='order'||a==='filter'){closePop();if(a==='order'){prefs.sort=id;saveSettings()}else filter=id;libraryView()}
 else if(a==='shelves')popup('Мои полки',shelves.map(s=>menuRow('page','Folder',s.name,s.id)).join('')+menuRow('shelfAdd','Plus','Новая полка'));
 else if(a==='shelfAdd')shelfForm('',id);
 else if(a==='shelfEdit')shelfForm(id);
 else if(a==='delShelf')dialogAction('Удалить полку?','Книги останутся в библиотеке.','delShelfYes',id,'Удалить',true);
 else if(a==='delShelfYes'){
  shelves=shelves.filter(s=>s.id!==id);for(let b of books.filter(b=>b.shelves.includes(id))){b.shelves=b.shelves.filter(s=>s!==id);saveB(b)}
  saveSettings();navigate('home')
 }else if(a==='fillShelf')fillShelf(byName(id));
 else if(a==='assign')assignShelf(b);
 else if(a==='inShelf'){
  const joined=b.shelves.includes(v);b.shelves=joined?b.shelves.filter(s=>s!==v):[...b.shelves,v];saveB(b);target.classList.toggle('chosen',!joined);if(joined)target.lastElementChild.remove();else target.insertAdjacentHTML('beforeend',ic('Check'));paint()
 }else if(a==='bookMenu')bookMenu(b);
 else if(a==='read'||a==='speed'||a==='goto'){
   closePop();if(R&&R.b===b){go(+v);return}
   await openReader(b,a==='speed'?'speed':a==='goto'?'scroll':prefs.mode,a==='goto'?+v:undefined)
 }else if(a==='fav'||a==='done'||a==='restart'){
  if(a==='fav')b.fav=!b.fav;
  else if(a==='done'&&!b.done)b.done=true;
  else{b.done=false;b.pos=0;b.opened=0}
  saveB(b);closePop();paint();if(a==='restart')await openReader(b,prefs.mode,0)
 }else if(a==='edit')popup('Название и автор',`<form id="editForm" data-id="${id}"><label>Название<input name="title" value="${esc(b.title)}" maxlength="500" required></label><label>Автор<input name="author" value="${esc(b.author)}" maxlength="500"></label><button class="primary block">Сохранить</button></form>`);
 else if(a==='delete')dialogAction('Удалить книгу?',`«${b.title}» и все её заметки будут удалены с этого устройства.`,'deleteYes',id,'Удалить',true);
 else if(a==='deleteYes'){
  await transaction(['books','texts'],s=>{s('books').delete(id);s('texts').delete(id)});books=books.filter(b=>b.id!==id);closePop();paint()
 }else if(a==='noteFilter'){noteFilter=id;notesView()}
 else if(a==='editNote')noteForm(b,b.notes.find(n=>n.id===v));
 else if(a==='removeNote'){b.notes=b.notes.filter(n=>n.id!==v);saveB(b);if(R){readerNotes();readerStatus()}else notesView()}
 else if(a==='settings')settings();
 else if(a==='goal')popup('Цель на день',range('goal','Время чтения',5,180,5,prefs.goal,' мин')+btn('close','Check','Готово','primary block'));
 else if(a==='theme'){prefs.theme=id;setTheme();saveSettings();el('.themes',themeSwatches().replace(/^<div[^>]*>|<\/div>$/g,''))}
 else if(a==='trainStart')await openReader(findBook($('#trainBook').value),'speed',undefined,true);
 else if(a==='restore')$('#restore').click();
 else if(a==='restoreYes')await restoreArchive();
 else if(a==='export'){
  popup('Резервная копия','<p>Собираем книги, настройки и заметки…</p>');await saveArchive({books,prefs,stats,shelves,getText});closePop();say('Файл подготовлен. Сохраните его в надёжном месте.')
 }else if(a==='classic'){await seed(true);navigate('home');say('Подборка классики доступна')}
 else if(a==='about')popup('Лист',`${logo}<p>Версия 1.0 · Личная библиотека для чтения без интернета.</p><p class="hint">Русская классика из Викитеки. Оформление текстов упрощено. В меню каждой книги есть ссылка на источник.</p><p class="hint">Текстовые форматы преобразуются в текст с абзацами. Таблицы, рисунки и вёрстка могут не сохраниться. Скорость чтения по умолчанию для оценки времени — 220 слов в минуту.</p>${menuRow('credits','Info','Компоненты и лицензии')}`);
 else if(a==='credits'){
 const docs=window.embeddedCredits||await Promise.all(['credits.txt','pdf/NOTICE.txt','pdf/LICENSE-PDFJS.txt','pdf/LICENSE-TESSERACT.txt'].map(p=>fetch(p).then(r=>r.text())));popup('Лицензии','<pre>'+esc(docs.join('\n'))+'</pre>')
 }else if(a==='install'){
  if(installPrompt){await installPrompt.prompt();installPrompt=null;closePop()}
  else popup('Установить «Лист»','<p>Откройте ссылку в Chrome на Android. В меню ⋮ выберите «Добавить на главный экран» и «Установить».</p><p>На iPhone откройте страницу в Safari и выберите «Поделиться» → «На экран Домой».</p><p class="hint">Для первого запуска нужен интернет. Перед отключением проверьте готовность файлов в настройках. Если приложение уже установлено, запускайте его с иконки.</p>')
 }else if(R)await readerAction(a,id,v,target)
}
document.addEventListener('click',e=>{
 let target=e.target.closest('button[data-a]');if(!target)return;
 e.preventDefault();let {a,id,v}=target.dataset;
 act(a,id,v,target).catch(showError)
})
function showError(e){console.error(e);let msg=errorMsg(e);if(modal.open)popup('Не удалось выполнить действие',tag(msg));else say(msg)}
document.addEventListener('submit',async e=>{
 e.preventDefault();let f=e.target,data=new FormData(f),t=String(data.get('title')||'').trim(),id=f.dataset.id,b=findBook(id);
 try{
 if(f.id==='pasteForm'){
  await addBook({title:t||'Новый текст',author:data.get('author').trim(),text:data.get('text').trim(),format:'TXT'});prefs.sort='added';saveSettings();navigate(byName(page)||page==='fav'?page:'home');say('Книга добавлена')
 }else if(f.id==='shelfForm'){
  if(!t)return;
  if(id)byName(id).name=t;else{shelves.push({id:uid(),name:t});if(f.dataset.book){let bb=findBook(f.dataset.book);bb.shelves.push(shelves.at(-1).id);saveB(bb)}}
  await saveSettings();closePop();paint();if(!id&&!f.dataset.book)navigate(shelves.at(-1).id)
 }else if(f.id==='editForm'){if(!t)return;b.title=t;b.author=data.get('author').trim();saveB(b);closePop();paint()}
 else if(f.id==='noteForm'){
  if(!data.get('quote').trim()){f.elements.quote.focus();return}let n=b.notes.find(n=>n.id===f.dataset.note);
  if(!n){n={id:uid(),at:+f.dataset.at,date:Date.now()};b.notes.unshift(n)}
  n.quote=data.get('quote').trim();n.body=data.get('body').trim();n.kind=n.body?'note':'quote';saveB(b);closePop();if(!R)notesView();else readerStatus();say('Запись сохранена')
 }
 }catch(err){showError(err)}
})
document.addEventListener('input',e=>{
 let t=e.target,k=t.dataset.key;
 if(t.id==='search'){term=t.value;libraryView()}
 if(k){
 prefs[k]=t.type==='checkbox'?t.checked:t.type==='range'?+t.value:t.value;
 if(t.type==='range')t.parentNode.querySelector('output').textContent=t.value+t.dataset.unit;
 if(k==='goal'){side();if(page==='stats')statsView()}
 if(R)changedPref(k);saveSettings()
 }
})
$('#files').onchange=e=>{let files=Array.from(e.target.files);e.target.value='';addFiles(files).catch(showError)};
$('#restore').onchange=async e=>{
 let file=e.target.files[0];e.target.value='';if(!file)return;
 try{pendingBackup=await loadArchive(file);dialogAction('Восстановить библиотеку?',`В копии книг — ${pendingBackup.books.length}. Она полностью заменит текущие книги, заметки, полки и статистику.`,'restoreYes','','Заменить',true)}catch(e){showError(e)}
}
modal.addEventListener('cancel',()=>{if(importing)importing.abort()});
modal.addEventListener('click',e=>{if(e.target===modal){let r=modal.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closePop()}})
window.addEventListener('dragover',e=>e.preventDefault());
window.addEventListener('drop',e=>{e.preventDefault();if(!R)addFiles(e.dataTransfer.files).catch(showError)})
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e})

