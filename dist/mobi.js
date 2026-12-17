/*! MOBI and KF8 decoding adapted from foliate-js 1.0.1 (mobi.js).
MIT License

Copyright (c) 2022 John Factotum

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
(() => {
  'use strict';
  const MB = 1024 * 1024, MAX_TEXT = 32 * MB;
  class BookError extends Error {}
  const check = (ok, message) => {
    if (!ok) throw new BookError(message || 'Некорректная структура книги MOBI/AZW3.');
  };
  const decimal = b => new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u16 = (b, p) => decimal(b).getUint16(p);
  const u32 = (b, p) => decimal(b).getUint32(p);
  const ascii = (b, p, n) => String.fromCharCode(...b.subarray(p,p+n));
  const requireTag = (b, s, p=0) => check(ascii(b, p, s.length) === s);
  const pause = () => new Promise(r => setTimeout(r,0));
  const entities = s => {
    const t = document.createElement('textarea');
    t.innerHTML = s.replace(/</g,'&lt;').replaceAll('\0','');
    return t.value.trim();
  };

  function headers(b, legacyName) {
    if(legacyName) {
      // Early PalmDOC containers use a database name and a 16-byte header.
      return {compression:u16(b,0), size:u32(b,4), count:u16(b,8), version:0,
        authors:[], trailing:0, legacyName};
    }
    requireTag(b, 'MOBI', 16);
    const length = u32(b,20);
    check(length>=96 && length+16<=b.length);
    check(!u16(b,12), 'Книга защищена DRM. Выберите файл без защиты.');
    const enc = u32(b,28);
    const decoder = new TextDecoder(({1252:'windows-1252',1251:'windows-1251',65001:'utf-8',1200:'utf-16le',1201:'utf-16be'})[enc]||'utf-8');
    const decode = x => entities(decoder.decode(x.subarray(0,4096)));
    const titleAt = u32(b,84);
    const h = {
      compression:u16(b,0), size:u32(b,4), count:u16(b,8), version:u32(b,36),
      title:decode(b.subarray(titleAt,titleAt+u32(b,88))), decoder,
      authors:[], resources:u32(b,108), trailing:length>=228 ? u16(b,242) : 0,
    };
    if (length>=116 && (u32(b,128) & 64)) {
      let p = 16+length;
      requireTag(b,'EXTH',p);
      const end=p+u32(b,p+4), count=u32(b,p+8);
      check(end<=b.length && count<=65535);
      p+=12;
      for(let i=0;i<count;i++) {
        const key=u32(b,p), n=u32(b,p+4);
        check(n>=8 && p+n<=end);
        const value = b.subarray(p+8,p+n);
        if (key===503) h.title=decode(value)||h.title;
        if (key===100 && h.authors.length<32) h.authors.push(decode(value));
        if (n>=12) {
          if (key===121) h.boundary=u32(value,0);
          if (key===201) h.cover=u32(value,0);
          if (key===202) h.thumb=u32(value,0);
        }
        p+=n;
      }
    }
    return h;
  }

  // Remove per-record auxiliary data and UTF-8 overlap bytes before inflation.
  function strip(b, flags) {
    let end=b.length;
    for(let n=flags>>>1;n;n>>>=1) {
      if (!(n&1)) continue;
      let size=0;
      for(let p=Math.max(end-4,0);p<end;p++){
        if(b[p]&128) size=0;
        size=size*128+(b[p]&127);
      }
      check(size>0 && size<=end);
      end-=size;
    }
    if(flags&1) end-=1+(b[end-1]&3);
    check(end>=0);
    return b.subarray(0,end);
  }

  function inflatePalm(input, out) {
    let p=0, len=0;
    while(p<input.length){
      const c=input[p++];
      if(c>=192){ out[len++]=32; out[len++]=c^128; }
      else if(c>=128) {
        check(p<input.length);
        const x=((c&63)<<8)|input[p++], dist=x>>>3;
        check(dist>0 && dist<=len);
        for(let i=3+(x&7);i>0;i--,len++) out[len]=out[len-dist];
      }
      else if(!c||c>=9) out[len++]=c;
      else {
        check(p+c<=input.length);
        out.set(input.subarray(p,p+c),len);
        len+=c; p+=c;
      }
      check(len<=out.length);
    }
    return len;
  }

  // HUFF/CDIC can use nested dictionary entries. Bound recursive expansion and cache.
  function huffman(record) {
    const index=u32(record(0),112), count=u32(record(0),116);
    check(count>1 && count<4096);
    const header=record(index);
    requireTag(header,'HUFF');
    const fast=Array.from({length:256},(_,i)=>u32(header,u32(header,8)+i*4));
    const min=[0], max=[0];
    for(let i=0;i<32;i++){
      const p=u32(header,12)+8*i;
      min.push(u32(header,p)); max.push(u32(header,p+4));
    }
    const dict=[];
    for(let i=1;i<count;i++) {
      const cd=record(index+i);
      requireTag(cd,'CDIC');
      const base=u32(cd,4), total=u32(cd,8), bits=u32(cd,12);
      check(bits<=24 && total<=262144);
      const n=Math.min(total-dict.length,2**bits);
      for(let j=0;j<n;j++){
        const pos=base+u16(cd,base+2*j), x=u16(cd,pos);
        check(pos+2+(x&32767)<=cd.length);
        dict.push({b:cd.subarray(pos+2,pos+2+(x&32767)), plain:!!(x&32768)});
      }
    }
    let cached=0, operations=0;
    function inflate(input, out, level=0) {
      check(level<32);
      let len=0;
      for(let i=0;i<input.length*8;){
        check(++operations<64*MB);
        const p=i>>>3, shift=i&7;
        const word=(input[p]<<24)|(input[p+1]<<16)|(input[p+2]<<8)|input[p+3];
        const bits=((word<<shift)|((input[p+4]||0)>>>(8-shift)))>>>0;
        const hit=fast[bits>>>24];
        let n=hit&31, value=hit>>>8;
        check(n>0);
        if(!(hit&128)){
          while(n<=32 && (bits>>>(32-n))<min[n])n++;
          check(n<=32);
          value=max[n];
        }
        i+=n;
        if(i>input.length*8) break;
        const e=dict[value-(bits>>>(32-n))];
        check(e && !e.lock);
        if(!e.plain){
          e.lock=true;
          const start=len;
          len+=inflate(e.b,out.subarray(len),level+1);
          cached+=len-start;
          check(cached<=16*MB);
          e.b=out.slice(start,len);
          e.lock=false; e.plain=true;
        }else{
          check(len+e.b.length<=out.length);
          out.set(e.b,len); len+=e.b.length;
        }
      }
      return len;
    }
    return inflate;
  }
  // Decode just the KF8 skeleton and fragment indices. Link destinations, images
  // and presentation metadata have no bearing on the order of the words.
  function readIndex(record, index) {
    const header=record(index);
    requireTag(header,'INDX');
    const count=u32(header,24), tag=header.subarray(u32(header,4));
    requireTag(tag,'TAGX');
    const controls=u32(tag,8), end=u32(tag,4);
    check(count<4096 && controls<=32 && end<=tag.length && end<=512);
    const entries=[];
    for(let i=1;i<=count;i++) {
      const row=record(index+i);
      requireTag(row,'INDX');
      const idxt=u32(row,20), num=u32(row,24);
      requireTag(row,'IDXT',idxt);
      check(num+entries.length<=100000);
      for(let j=0;j<num;j++) {
        const pos=u16(row,idxt+4+j*2), ctrl=pos+1+row[pos];
        check(ctrl+controls<=idxt);
        let cursor=ctrl+controls;
        function take() {
          let v=0;
          for(let k=0;k<5 && cursor<idxt;k++) {
            const b=row[cursor++];
            v=v*128+(b&127);
            if(b&128) return v;
          }
          check(false);
        }
        let c=0;
        const plan=[], data={};
        for(let k=12;k+4<=end;k+=4){
          if(tag[k+3]&1){c++;continue;}
          const key=tag[k], per=tag[k+1], mask=tag[k+2];
          if (!mask || c>=controls) continue;
          const val=(row[ctrl+c]&mask);
          if(!val) continue;
          if(val===mask && (mask&(mask-1)))plan.push([key,0,take()]);
          else plan.push([key,per*(val/(mask&-mask)),0]);
        }
        for(const [key,n,bytes] of plan){
          const vals=[];
          check(n<=256 && bytes<=1024);
          const stop=cursor+bytes;
          for(let k=0;k<n || cursor<stop;k++) vals.push(take());
          data[key]=vals;
        }
        entries.push({name:ascii(row,pos+1,row[pos]),data});
      }
    }
    return entries;
  }

  function *sections(record,h,body) {
    if(h.version<8){yield body;return;}
    const b=record(0), fd=u32(b,192);
    if(fd && fd!==0xffffffff && u32(b,196)>1){
      const directory=record(fd);
      requireTag(directory,'FDST');
      body=body.subarray(u32(directory,12),u32(directory,16));
    }
    const skeletons=u32(b,252), frags=u32(b,248);
    if(!skeletons || skeletons===0xffffffff){yield body;return;}
    const skel=readIndex(record,skeletons);
    const fragments=frags && frags!==0xffffffff ? readIndex(record,frags) : [];
    let f=0, total=0;
    for(const {data} of skel) {
      const [start,len]=data[6], count=data[1]?.[0]||0;
      check(f+count<=fragments.length);
      let size=len;
      for(let i=f;i<f+count;i++)size+=fragments[i].data[6][1];
      total+=size;
      check(start+size<=body.length && total<=body.length);
      const full=new Uint8Array(size);
      let p=0, s=0;
      for(let i=0;i<count;i++){
        const frag=fragments[f++], [off,n]=frag.data[6];
        const at=parseInt(frag.name,10)-start;
        const fixed=at-p;
        check(fixed>=0 && s+fixed<=len && off+len+n<=size);
        full.set(body.subarray(start+s,start+s+fixed),p);
        s+=fixed;
        full.set(body.subarray(start+len+off,start+len+off+n),at);
        p=at+n;
      }
      full.set(body.subarray(start+s,start+len),p);
      yield full;
    }
  }

  function plainText(markup) {
    const raw=markup.replace(/[\u0000\u00AD]/g,'');
    if(!/<[a-z][^<>]*>/i.test(raw)) return entities(raw);
    // Detached template contents are inert. Never adopt any book nodes into the
    // app document, activate an event handler or follow a subresource URL.
    let tags=0;
    for(let i=raw.indexOf('<');i>=0;i=raw.indexOf('<',i+1)) {
      check(++tags<480000,'Слишком много элементов разметки в одном разделе книги.');
    }
    const t=document.createElement('template');
    t.innerHTML=raw;
    const skip=/^(?:script|style|title|template|iframe|object|svg|math|noscript|head|metadata|guide|video|audio|canvas)$/i;
    const block=/^(?:article|section|h[1-6]|p|br|div|hr|pre|blockquote|li|tr|caption|dt|dd|(?:mbp:)?pagebreak)$/i;
    const items=[];
    let node=t.content.firstChild, pre=0;
    while(node){
      if(node.nodeType===3)items.push(pre ? node.nodeValue : node.nodeValue.replace(/\s+/gu,' '));
      else if(node.nodeType===1 && !skip.test(node.localName) && !node.hasAttribute('hidden')) {
        if(block.test(node.localName)) items.push('\n');
        if(node.firstChild){if(node.localName==='pre') pre++; node=node.firstChild; continue;}
      }
      while(node && !node.nextSibling){
        node=node.parentNode;
        if(!node || node===t.content) break;
        if(block.test(node.localName)) items.push('\n');
        if(node.localName==='pre') pre--;
        if(node.localName==='td'||node.localName==='th') items.push(' ');
      }
      node=node?.nextSibling;
    }
    return items.join('').replace(/[ \t]+/g,' ').replace(/ *\n[ \n]*/g,'\n').trim();
  }

  function coverData(data) {
    if(!data || data.length>2*MB || data.length<16)return;
    const sig=ascii(data,0,12);
    const type=sig.startsWith('\xff\xd8\xff')?'jpeg':
      sig.startsWith('\x89PNG\r\n\x1a\n')?'png':
      sig.startsWith('RIFF') && sig.endsWith('WEBP')?'webp':'';
    if(!type)return;
    let out='';
    for(let p=0;p<data.length;p+=8192)out+=ascii(data,p,8192);
    return 'data:image/'+type+';base64,'+btoa(out);
  }

  async function read(file){
    check(file.size<=128*MB,'MOBI/AZW3 превышает 128 МБ. Выберите книгу меньшего размера.');
    const bytes=new Uint8Array(await file.arrayBuffer());
    const signature=ascii(bytes,60,8);
    check(bytes.length>=86 && ['BOOKMOBI','TEXtREAd'].includes(signature),'Файл не является книгой MOBI или AZW3.');
    const count=u16(bytes,76);
    const offsets=[];
    let last=78+8*count;
    for(let i=0;i<count;i++) {
      const off=u32(bytes,78+8*i);
      check(off>=last && off<=bytes.length);
      offsets.push(off); last=off;
    }
    offsets.push(bytes.length);
    const get=i=>{
      check(i>=0 && i<count);
      return bytes.subarray(offsets[i],offsets[i+1]);
    };
    // Dual-format files already have a complete MOBI6 rendition at offset 0.
    // Prefer it to avoid expanding the same work twice.
    const h=headers(get(0), signature==='TEXtREAd' ? bytes.subarray(0,32) : null);
    check(h.size<=MAX_TEXT,'После распаковки объём текста превышает 32 МБ.');
    check(h.count>0 && h.count<count && h.size>0);
    check([1,2,17480].includes(h.compression),'Неизвестный тип сжатия MOBI/AZW3.');
    const decode=h.compression===2 ? inflatePalm : h.compression===17480 ? huffman(get) : null;
    const body=new Uint8Array(h.size);
    const temp=new Uint8Array(65536);
    let at=0;
    for(let i=1;i<=h.count;i++) {
      if(i%128===0) await pause();
      const chunk=strip(get(i),h.trailing);
      check(chunk.length<=128*1024);
      const out=decode?temp.subarray(0,decode(chunk,temp)):chunk;
      const n=Math.min(out.length,h.size-at);
      body.set(out.subarray(0,n),at);
      at+=n;
      if(at===h.size)break;
    }
    check(at===h.size,'В файле MOBI/AZW3 не хватает части текста.');
    if(h.legacyName) {
      try { h.decoder=new TextDecoder('utf-8',{fatal:true}); h.decoder.decode(body); }
      catch { h.decoder=new TextDecoder('windows-1252'); }
      const zero=h.legacyName.indexOf(0);
      h.title=h.decoder.decode(zero<0?h.legacyName:h.legacyName.subarray(0,zero));
    }
    const pieces=[];
    let i=0;
    for(const section of sections(get,h,body)){
      if(i++%32===0)await pause();
      let html=h.decoder.decode(section);
      if(h.legacyName) {
        const creator=/<dc:creator[^>]*>([^<]{1,256})<\/dc:creator>/i.exec(html);
        if(creator)h.authors.push(entities(creator[1]));
        const bodyTag=/<body\b[^<>]*>/i.exec(html);
        if(bodyTag)html=html.slice(bodyTag.index+bodyTag[0].length).split(/<\/body\s*>/i,1)[0];
      }
      if(html.length<1500000 || h.version>=8) {
        const text=plainText(html);
        if(text) pieces.push(text);
      } else {
        // Split large legacy HTML streams at the format's page separators.
        const pattern=/<(?:mbp:)?pagebreak\b[^<>]{0,256}>/gi;
        let pos=0, m;
        while((m=pattern.exec(html))) {
          if(m.index-pos<1000000) continue;
          const text=plainText(html.slice(pos,m.index));
          if(text)pieces.push(text);
          pos=pattern.lastIndex;
          await pause();
        }
        const text=plainText(html.slice(pos));
        if(text)pieces.push(text);
      }
    }
    check(pieces.length,'В MOBI/AZW3 нет текста для чтения.');
    const result={title:h.title||file.name?.replace(/\.[^.]*$/,'')||'Без названия',
      author:h.authors.filter(Boolean).join(', '),text:pieces.join('\n\n')};
    for(const item of [h.cover,h.thumb]) {
      if(h.resources+item<count) {
        const cover=coverData(get(h.resources+item));
        if(cover){ result.cover=cover;break; }
      }
    }
    return result;
  }

  window.readMobi=async file=>{
    try{return await read(file);}
    catch(e){
      if(e instanceof BookError)throw e;
      throw new BookError('Не удалось прочитать MOBI/AZW3. Проверьте файл или выберите другое издание.');
    }
  };
})();
