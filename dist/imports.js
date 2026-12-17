/* Local imports. Only plain strings and verified raster thumbnails leave this module. */
(() => {
  'use strict';
  const MiB = 1024 * 1024, MAX_FILE = 150 * MiB, MAX_TEXT = 12_000_000;
  const MAX_DOCUMENT = 40 * MiB, MAX_COVER = 8 * MiB;
  const types = /\.(?:txt|text|fb2|epub|pdf|docx|rtf|html?|xhtml|md|markdown|odt|mobi|azw3?|zip)$/i;
  const ext = name => name.match(/\.([^.\/]+)$/)?.[1].toLowerCase() || '';
  const base = name => name.split(/[\\/]/).pop().replace(/\.[^.]+$/, '').trim() || 'Без названия';
  const wait = () => new Promise(resolve => setTimeout(resolve, 0));
  const fail = message => { throw new Error(message); };
  function check(signal) {
    if (signal?.aborted) throw new DOMException('Импорт остановлен', 'AbortError');
  }
  const compact = str => String(str || '').replace(/\s+/gu, ' ').trim();
  const clean = str => String(str || '')
    .replace(/[\x00-\x08\x0B\x0E-\x1F\u007F\u00AD\u200B\uFEFF]/gu, '')
    .replace(/\r\n?|[\f\u2028\u2029]/gu, '\n')
    .replace(/[^\S\n]+/gu, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();

  // Legacy Russian editions often have no charset declaration.
  function legacy(bytes) {
    const sample = bytes.subarray(0, 16384);
    let best = -Infinity, encoding = 'windows-1251';
    for (const enc of ['windows-1251','ibm866','koi8-r','iso-8859-5','windows-1252']) {
      let text;
      try { text = new TextDecoder(enc).decode(sample); } catch { continue; }
      const count = re => (text.match(re) || []).length;
      const score = count(/[а-яё]/gi) + 3 * count(/ст|но|то|на|ен|ра|ов|ни|ко|ал|пр|ет|во|ро|ос|по|ер|ве|го|ри|ор|не|та|ть|ли|ла|ан|ел|от|ол|ка|де|од|ле|за|ес|ир|ый|ит|ил|т[аи]|ло|ие|ин|ат|ив|ск|аж|чт|ос|сл|ой|ру|ли|за|ия/gi)
        + 2 * count(/[А-ЯЁ][а-яё]{2}/g) - 5 * count(/[а-яё][А-ЯЁ]|[ъьы][ъьы]|[\u2500-\u259F\u0080-\u009F\uFFFD]/g)
        - 3 * count(/[\u0400-\u040F\u0450-\u045F]/g) + 4 * count(/[a-z][À-ÿ][a-z]/gi);
      if (score > best) { best = score; encoding = enc; }
    }
    return new TextDecoder(encoding).decode(bytes);
  }
  function decode(bytes, markup = false) {
    if (bytes[0] === 255 && bytes[1] === 254) return new TextDecoder('utf-16le').decode(bytes);
    if (bytes[0] === 254 && bytes[1] === 255) return new TextDecoder('utf-16be').decode(bytes);
    const n = Math.min(2048, bytes.length >> 1);
    let le = 0, be = 0;
    for (let i = 0; i < n; i++) {
      if (bytes[2*i+1] === 0 || bytes[2*i+1] === 4) le++;
      if (bytes[2*i] === 0 || bytes[2*i] === 4) be++;
    }
    if (n && Math.max(le,be) > .67*n && Math.abs(le-be) > .42*n)
      return new TextDecoder(le > be ? 'utf-16le' : 'utf-16be').decode(bytes);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch {}
    if (markup) {
      const prefix = new TextDecoder().decode(bytes.subarray(0,2048));
      const enc = prefix.match(/(?:charset|encoding)\s*=\s*["']?([\w-]+)/i)?.[1];
      if (enc) try { return new TextDecoder(enc, { fatal:true }).decode(bytes); } catch {}
    }
    return legacy(bytes);
  }
  function plainText(bytes) {
    const raw = decode(bytes);
    const sample = raw.slice(0,16384);
    if (/\0/.test(sample) || (sample.match(/[\x01-\x08\x0B\x0E-\x1F]/g) || []).length > sample.length / 80)
      fail('Это двоичный файл. Сохраните книгу в текстовом формате.');
    return raw;
  }

  // Load only referenced ZIP members. Reserve the entire decompressed size
  // before allocation, including files nested inside another ZIP.
  const crcTable = Uint32Array.from({ length:256 }, (_, value) => {
    for (let i=0; i<8; i++) value = (value >>> 1) ^ ((value & 1) ? 0xEDB88320 : 0);
    return value;
  });
  function crc32(data) {
    let c = -1;
    for (let i=0; i<data.length; ++i) c = (c >>> 8) ^ crcTable[(c ^ data[i]) & 255];
    return (c ^ -1) >>> 0;
  }
  function normalize(path) {
    const parts = [];
    for (const part of path.replace(/\\/g,'/').split('/')) {
      if (part === '..') { if (!parts.length) return ''; parts.pop(); }
      else if (part && part !== '.') parts.push(part);
    }
    return parts.join('/');
  }
  function resolve(basePath, ref) {
    if (!ref || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(ref)) return '';
    ref = ref.split(/[?#]/)[0];
    try { ref = decodeURIComponent(ref); } catch {}
    return normalize((ref.startsWith('/') ? '' : basePath.slice(0,basePath.lastIndexOf('/')+1)) + ref);
  }
  function zipArchive(bytes, budget) {
    const invalid = () => fail('Не удалось открыть ZIP. Проверьте целостность архива.');
    const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const u16 = i => d.getUint16(i,true), u32 = i => d.getUint32(i,true);
    let end = bytes.length - 22;
    const min = Math.max(0, end - 65535);
    while (end >= min && (u32(end) !== 0x06054b50 || end + 22 + u16(end+20) !== bytes.length)) end--;
    if (end < min) invalid();
    const count = u16(end+10);
    if (u16(end+4) || u16(end+6) || u16(end+8) !== count || count === 65535)
      fail('ZIP64 и составные ZIP-архивы не поддерживаются.');
    if (count > 16000) fail('В архиве слишком много файлов.');
    let p = u32(end+16);
    if (u32(end+12) > 12*MiB || end-p > 12*MiB) fail('Слишком большой каталог файлов в ZIP.');
    const entries = new Map(), lower = new Map();
    for (let i=0; i<count; i++) {
      if (p+46 > end || u32(p) !== 0x02014b50) invalid();
      const l = u16(p+28), next = p+46+l+u16(p+30)+u16(p+32);
      if (next > end || l > 4096) invalid();
      const name = decode(bytes.subarray(p+46,p+46+l));
      if (!name.endsWith('/') && !name.includes('\0')) {
        const path = normalize(name);
        if (path) {
          entries.set(path, { flags:u16(p+8), method:u16(p+10), crc:u32(p+16),
            compressed:u32(p+20), size:u32(p+24), offset:u32(p+42) });
          lower.set(path.toLowerCase(),path);
        }
      }
      p = next;
    }
    const match = name => entries.has(name) ? name : lower.get(name.toLowerCase());
    function get(path, limit = MAX_DOCUMENT) {
      const entry = entries.get(match(path));
      if (!entry) fail('В архиве не найден файл «' + path + '».');
      const {flags,method,crc,compressed,size,offset} = entry;
      if (flags & 1) fail('Файл защищён паролем.');
      if (size > limit) fail('Слишком большой файл внутри архива (предел ' + (limit/MiB) + ' МБ).');
      if (size > budget.remaining) fail('После распаковки объём архива превышает 256 МБ.');
      if (offset+30 > end || u32(offset) !== 0x04034b50) invalid();
      const start = offset+30+u16(offset+26)+u16(offset+28);
      if (start+compressed > end) invalid();
      budget.remaining -= size;
      let output = bytes.subarray(start, start+compressed);
      if (method === 8) {
        try { output = window.fflate.inflateSync(output,{out:new Uint8Array(size+1)}); }
        catch { invalid(); }
      } else if (method !== 0) fail('Поддерживается ZIP со сжатием Deflate или без сжатия.');
      if (output.length !== size || crc32(output) !== crc) invalid();
      return output;
    }
    return {get, match, names:[...entries.keys()]};
  }

  function binaryCover(str) {
    if (typeof str !== 'string' || str.length > 12*MiB) return;
    if (/^data:/i.test(str)) {
      if (!/^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(str)) return;
      str = str.slice(str.indexOf(',')+1);
    }
    try {
      const raw = atob(str.replace(/\s+/g,''));
      if (raw.length > MAX_COVER) return;
      const bytes = new Uint8Array(raw.length);
      for (let i=0; i<raw.length; i++) bytes[i] = raw.charCodeAt(i);
      return bytes;
    } catch {}
  }
  // Avoid allocating full-sized bitmaps for unusually large or invalid covers.
  function safeCoverSize(bytes,mime) {
    const d = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    let w, h;
    if (mime === 'image/png' && bytes.length >= 24) {
      w = d.getUint32(16); h = d.getUint32(20);
    } else if (mime === 'image/gif') {
      w = d.getUint16(6,true); h = d.getUint16(8,true);
    } else if (mime === 'image/webp' && bytes.length >= 30) {
      const code = String.fromCharCode(...bytes.subarray(12,16));
      if (code === 'VP8X') {
        w = (d.getUint32(24,true) & 0xffffff) + 1;
        h = (d.getUint32(26,true) >>> 8) + 1;
      } else if (code === 'VP8L') {
        w = (d.getUint32(21,true) & 16383) + 1;
        h = ((d.getUint32(21,true) >>> 14) & 16383) + 1;
      } else if (code === 'VP8 ') {
        w = d.getUint16(26,true) & 16383; h = d.getUint16(28,true) & 16383;
      }
    } else if (mime === 'image/jpeg') {
      let i=2;
      while (i+8 < bytes.length && bytes[i++] === 255) {
        while (bytes[i] === 255) ++i;
        if (i+7 >= bytes.length) break;
        const code = bytes[i++];
        if (code === 218 || code === 217) break;
        if (code >= 192 && code <= 207 && ![196,200,204].includes(code)) {
          h = d.getUint16(i+3); w = d.getUint16(i+5); break;
        }
        const length = d.getUint16(i);
        if (length < 2) break;
        i += length;
      }
    }
    return w > 0 && h > 0 && w * h <= 24_000_000 && Math.max(w,h) <= 12000;
  }
  async function thumbnail(source) {
    const bytes = typeof source === 'string' ? binaryCover(source) : source;
    if (!bytes || bytes.length < 12 || bytes.length > MAX_COVER) return;
    const marker = String.fromCharCode(...bytes.subarray(0,12));
    let mime;
    if (marker.startsWith('\xff\xd8\xff')) mime = 'image/jpeg';
    else if (marker.startsWith('\x89PNG\r\n\x1a\n')) mime = 'image/png';
    else if (/^GIF8[79]a/.test(marker)) mime = 'image/gif';
    else if (/^RIFF[\s\S]{4}WEBP/.test(marker)) mime = 'image/webp';
    else return;
    if (!safeCoverSize(bytes,mime)) return;
    if (window.createImageBitmap) {
      let bitmap;
      try {
        bitmap = await window.createImageBitmap(new Blob([bytes],{type:mime}));
        const scale = Math.min(1,520/bitmap.width,780/bitmap.height);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1,Math.round(bitmap.width*scale));
        canvas.height = Math.max(1,Math.round(bitmap.height*scale));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
        return canvas.toDataURL('image/jpeg',.85);
      } catch { return; }
      finally { bitmap?.close(); }
    }
    if (bytes.length > 2*MiB) return;
    let str = '';
    for (let i=0; i<bytes.length; i+=8192) str += String.fromCharCode(...bytes.subarray(i,i+8192));
    return 'data:' + mime + ';base64,' + btoa(str);
  }

  function xml(bytes, label) {
    const source = decode(bytes,true);
    if (/<!ENTITY/i.test(source)) fail('Пользовательские XML-сущности не поддерживаются.');
    const doc = new DOMParser().parseFromString(source.replace(/<!DOCTYPE[^>]*>|<\?xml-stylesheet[^>]*>/gi,''),'application/xml');
    if (!doc.documentElement || doc.getElementsByTagNameNS('*','parsererror').length)
      fail('Нарушена структура ' + label + '. Проверьте исходную книгу.');
    return doc;
  }
  const all = (node,name) => node ? Array.from(node.getElementsByTagNameNS('*',name)) : [];
  const first = (node,name) => node?.getElementsByTagNameNS('*',name)[0];
  const value = (node,name) => compact(first(node,name)?.textContent);
  const attr = (node,name) => node?.getAttribute?.(name) || '';
  const link = node => attr(node,'href') || node?.getAttributeNS('http://www.w3.org/1999/xlink','href') || attr(node,'xlink:href') || attr(node,'l:href');
  function rendered(root, mode) {
    const result = [];
    let length = 0;
    function put(str) {
      if (str) {
        length += str.length;
        if (length > MAX_DOCUMENT) fail('Слишком много текста в документе.');
        result.push(str);
      }
    }
    function walk(node,depth = 0,pre = false) {
      if (depth > 256) fail('В документе слишком много уровней вложенности.');
      if (node.nodeType === 3 || node.nodeType === 4) {
        if (mode !== 'docx') put(pre ? node.nodeValue : node.nodeValue.replace(/\s+/g,' '));
        return;
      }
      if (node.nodeType !== 1 && node !== root) return;
      const tag = node.localName?.toLowerCase() || '';
      if (mode === 'docx') {
        if (/^(del|movefrom|instrtext|deltext|sdtpr|flddata|drawing|pict|commentreference|altchunk)$/.test(tag)) return;
        if (tag === 't') return put(node.textContent);
        if (tag === 'tab') return put(' ');
        if (tag === 'br' || tag === 'cr') return put('\n');
        if (tag === 'nobreakhyphen') return put('‑');
      } else if (mode === 'odt') {
        if (/^(annotation|tracked-changes|deletion|forms|image|binary-data|scripts|sequence-decls)$/.test(tag)) return;
        if (tag === 's' || tag === 'tab') return put(' ');
        if (tag === 'line-break') return put('\n');
      } else {
        if (/^(script|noscript|style|template|svg|math|canvas|iframe|object|embed|applet|video|audio|nav|input|button|select|textarea|binary|image)$/.test(tag)) return;
        if (mode === 'html' && (/^(head|title|meta|base|link)$/.test(tag) || node.hasAttribute?.('hidden') ||
          attr(node,'aria-hidden') === 'true' || /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(attr(node,'style')))) return;
        if (tag === 'br' || tag === 'hr' || tag === 'empty-line') return put('\n');
        if (tag === 'pre') pre = true;
      }
      const block = /^(p|h|h[1-6]|pre|div|ul|ol|li|blockquote|section|article|address|aside|table|tr|caption|figcaption|dt|dd|subtitle|title|stanza|v|poem|epigraph|text-author|cite|date)$/.test(tag);
      if (block) put('\n');
      for (let child=node.firstChild; child; child=child.nextSibling) walk(child,depth+1,pre);
      if (tag === 'td' || tag === 'th' || tag === 'tc') put(' ');
      if (block) put('\n');
    }
    walk(root);
    return clean(result.join(''));
  }
  function html(bytes) {
    // An inert template never loads remote images or runs scripts. Never attach it.
    const host = document.implementation.createHTMLDocument('').createElement('template');
    host.innerHTML = decode(bytes,true);
    const root = host.content;
    const meta = name => root.querySelector('meta[name="'+name+'" i]')?.getAttribute('content');
    const img = root.querySelector('img, image');
    const ref = img?.getAttribute('src') || link(img);
    return {title:compact(root.querySelector('title')?.textContent || meta('title') || root.querySelector('h1')?.textContent),
      author:compact(meta('author') || meta('dc.creator')), text:rendered(root,'html'),
      cover:/^data:image\//i.test(ref) ? ref : null, ref};
  }
  function fb2(bytes) {
    const doc = xml(bytes,'FB2');
    const meta = first(doc,'title-info');
    const authors = all(meta,'author').map(a => ['first-name','middle-name','last-name']
      .map(k => value(a,k)).filter(Boolean).join(' ') || value(a,'nickname')).filter(Boolean);
    const bodies = all(doc,'body');
    if (!bodies.length) fail('В FB2 отсутствует раздел с текстом.');
    const id = link(first(first(meta,'coverpage'),'image')).replace(/^#/,'');
    const cover = id ? all(doc,'binary').find(n => attr(n,'id') === id)?.textContent : null;
    return {title:value(meta,'book-title'),author:authors.join(', '),cover,
      text:bodies.map(body => rendered(body,'fb2')).join('\n\n')};
  }
  function optionalImage(archive,path) {
    try { if (path && archive.match(path)) return archive.get(path,MAX_COVER); } catch {}
  }
  function office(archive,odt) {
    const titlePath = odt ? 'meta.xml' : 'docProps/core.xml';
    const meta = archive.match(titlePath) ? xml(archive.get(titlePath),'метаданных') : null;
    const main = xml(archive.get(odt ? 'content.xml' : 'word/document.xml'),odt ? 'ODT' : 'DOCX');
    const body = first(main,'body');
    if (!body) fail('В документе нет основного текста.');
    const image = archive.names.find(n => /^(?:docProps\/thumbnail|Thumbnails\/thumbnail)\.(?:png|jpe?g)$/i.test(n));
    return {title:value(meta,'title'),author:value(meta,'creator') || value(meta,'initial-creator'),
      cover:optionalImage(archive,image),text:rendered(body,odt ? 'odt' : 'docx')};
  }
  async function epub(archive,progress,signal) {
    let opfPath;
    if (archive.match('META-INF/container.xml')) {
      const container = xml(archive.get('META-INF/container.xml'),'контейнера EPUB');
      const files = all(container,'rootfile');
      opfPath = resolve('',attr(files.find(n=>attr(n,'media-type')==='application/oebps-package+xml') || files[0],'full-path'));
    }
    if (!opfPath) opfPath = archive.names.find(n => /\.opf$/i.test(n));
    if (!opfPath) fail('В EPUB не найдено описание книги.');
    const opf = xml(archive.get(opfPath),'EPUB');
    const meta = first(opf,'metadata'), manifest = first(opf,'manifest');
    const author = all(meta,'creator').map(node=>compact(node.textContent)).filter(Boolean).join(', ');
    const title = value(meta,'title');
    const items = new Map();
    let coverPath, coverPage;
    const coverId = attr(all(meta,'meta').find(n => attr(n,'name').toLowerCase() === 'cover'),'content');
    for (const node of all(manifest,'item')) {
      const id = attr(node,'id'), path = resolve(opfPath,attr(node,'href'));
      const mime = attr(node,'media-type');
      if (!id || !path) continue;
      items.set(id,{path,mime});
      if (id === coverId || /\bcover-image\b/.test(attr(node,'properties'))) {
        if (/html/.test(mime)) coverPage = path; else coverPath = path;
      }
    }
    coverPage ||= resolve(opfPath,attr(all(opf,'reference').find(n=>attr(n,'type')==='cover'),'href'));
    coverPath ||= archive.names.find(n=>/(?:^|\/)cover(?:[-_]image)?\.(?:jpe?g|png|gif|webp)$/i.test(n));
    let cover = optionalImage(archive,coverPath);
    if (!cover && coverPage && archive.match(coverPage)) {
      try {
        if (/\.(png|jpe?g|gif|webp)$/i.test(coverPage)) cover = optionalImage(archive,coverPage);
        else {
          const info = html(archive.get(coverPage));
          cover = info.cover || optionalImage(archive,resolve(coverPage,info.ref));
        }
      } catch {}
    }
    const refs = all(first(opf,'spine'),'itemref');
    if (!refs.length) fail('В EPUB нет списка глав (spine).');
    const chapters = [], used = new Set();
    let chars = 0;
    for (let i=0; i<refs.length; ++i) {
      const item = items.get(attr(refs[i],'idref'));
      if (!item || used.has(item.path)) continue;
      if (!/html|text\/plain/i.test(item.mime) && !/\.(?:x?html?|xml|txt)$/i.test(item.path)) continue;
      used.add(item.path);
      if (i%10 === 0) {
        progress('EPUB · раздел ' + (i+1) + ' из ' + refs.length);
        await wait();
        check(signal);
      }
      const bytes = archive.get(item.path);
      const raw = item.mime === 'text/plain' ? plainText(bytes) : html(bytes).text;
      chars += raw.length;
      if (chars > MAX_TEXT) fail('В книге больше 12 млн знаков.');
      if (raw) chapters.push(raw);
    }
    if (!chapters.length) fail('В EPUB нет доступного текста. Проверьте, нет ли защиты DRM или страниц в виде изображений.');
    return {title,author,cover,text:chapters.join('\n\n')};
  }
  function readRTF(bytes) {
    if (bytes.length > 64 * 1024 * 1024) throw Error('Размер файла RTF превышает 64 МБ');
    const malformed = () => { throw Error('Повреждённый или неполный файл RTF'); };
    let i = (bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191) ? 3 : 0;
    while (bytes[i] <= 32) i++;
    if (!/^\{\\rtf\d/.test(String.fromCharCode(...bytes.subarray(i, i + 6)))) malformed();
  
    const skipGroup = new Set(('stylesheet filetbl colortbl listtable listoverridetable listtext pntext pn ' +
      'generator xmlnstbl rsidtbl latentstyles datastore themedata colorschememapping docvar ' +
      'header headerf headerl headerr footer footerf footerl footerr footnote annotation atnauthor ' +
      'pict nonshppict shppict shp object objdata result fldinst datafield formfield private ' +
      'bkmkstart bkmkend xe tc index entry revtbl protusertbl userprops').split(' '));
    const controls = new Map(Object.entries({
      par: '\n', line: '\n', page: '\n\n', sect: '\n\n', column: '\n', row: '\n', cell: '\t',
      tab: '\t', emdash: '—', endash: '–', bullet: '•', lquote: '‘', rquote: '’',
      ldblquote: '“', rdblquote: '”', emspace: ' ', enspace: ' ', qmspace: ' ',
      '\\': '\\', '{': '{', '}': '}', '~': ' ', '_': '‑', '\r': '\n', '\n': '\n'
    }));
    const charsets = { 77:'macintosh', 128:'shift_jis', 129:'euc-kr', 134:'gbk', 136:'big5',
      161:1253, 162:1254, 163:1258, 177:1255, 178:1256, 186:1257, 204:1251, 222:874, 238:1250, 255:866 };
    const labels = { 65001:'utf-8', 866:'ibm866', 932:'shift_jis', 936:'gbk', 949:'euc-kr', 950:'big5', 10000:'macintosh' };
    const fonts = new Map(), decoders = new Map(), stack = [];
    let defaultFont = 0, page = 1252, declared = false, skip = 0;
    let state = { dest:'text', uc:1, font:null, v:false, webhidden:false, deleted:false };
    const out = { text:'', title:'', author:'' };
    const buffer = new Uint8Array(32768);
    let length = 0;
    function visible() {
      return (state.dest === 'text' || state.dest === 'title' || state.dest === 'author')
        && !state.v && !state.webhidden && !state.deleted;
    }
    function emit(value) {
      if (!visible()) return;
      if (state.dest === 'text') {
        if (out.text.length + value.length > 16 * 1024 * 1024) throw Error('В RTF слишком много текста. Разделите книгу на части.');
        out.text += value;
      } else if (out[state.dest].length < 2048) out[state.dest] += value.slice(0, 2048);
    }
    function flush() {
      if (!length) return;
      const code = fonts.get(state.font ?? defaultFont) || page;
      if (!decoders.has(code)) {
        const label = typeof code === 'string' ? code : labels[code] || 'windows-' + code;
        try { decoders.set(code, new TextDecoder(label)); }
        catch { throw Error('Не поддерживается кодировка RTF ' + label); }
      }
      const chunk = buffer.subarray(0, length);
      let text;
      // Some plain-text editors write UTF-8 bytes under an unqualified ANSI header.
      if (!declared && code === 1252 && chunk.some(b => b >= 128)) {
        try { text = new TextDecoder('utf-8',{fatal:true}).decode(chunk); } catch {}
      }
      emit(text ?? decoders.get(code).decode(chunk));
      length = 0;
    }
    function byte(c) {
      if (skip) { skip--; return; }
      if (!visible()) return;
      if (length === buffer.length) flush();
      buffer[length++] = c;
    }
    const alpha = n => (n >= 65 && n <= 90) || (n >= 97 && n <= 122);
    const digit = n => n >= 48 && n <= 57;
    const hex = n => digit(n) ? n - 48 : (n | 32) >= 97 && (n | 32) <= 102 ? (n | 32) - 87 : -1;
    let closed = false;
    while (i < bytes.length) {
      const c = bytes[i++];
      if (c === 13 || c === 10) continue;
      if (c === 123 || c === 125) {
        flush();
        skip = 0;
        if (c === 123) {
          if (stack.length > 512) malformed();
          const ignoreAnsi = state.upr;
          state.upr = false;
          stack.push(state);
          state = { ...state, star:false };
          if (ignoreAnsi) state.dest = 'skip';
        } else {
          state = stack.pop();
          if (!state) malformed();
          if (!stack.length) { closed = true; break; }
        }
        continue;
      }
      if (c !== 92) { byte(c); continue; }
      if (bytes[i] === 39) {
        const hi = hex(bytes[i + 1]), lo = hex(bytes[i + 2]);
        if (hi < 0 || lo < 0) malformed();
        byte(hi * 16 + lo);
        i += 3;
        continue;
      }
      flush();
      const start = i;
      let arg = null;
      while (alpha(bytes[i])) i++;
      if (i - start > 64 || i >= bytes.length) malformed();
      if (i === start) i++;
      const word = String.fromCharCode(...bytes.subarray(start, i));
      if (alpha(bytes[start])) {
        const neg = bytes[i] === 45 && digit(bytes[i + 1]);
        if (neg) i++;
        if (digit(bytes[i])) {
          arg = 0;
          while (digit(bytes[i])) {
            arg = arg * 10 + bytes[i++] - 48;
            if (arg > 4294967295) malformed();
          }
          if (neg) arg = -arg;
        }
        if (bytes[i] === 32) i++;
      }
      if (word === 'bin') {
        if (arg === null || arg < 0 || i + arg > bytes.length) malformed();
        i += arg;
      }
      if (skip) { skip--; continue; }
      if (state.dest === 'skip') continue;
      if (word === '*') { state.star = true; continue; }
      if (skipGroup.has(word) || (state.star && word !== 'ud')) { state.dest = 'skip'; continue; }
      state.star = false;
      if (word === 'fonttbl') state.dest = 'fonts';
      else if (word === 'info') state.dest = 'info';
      else if (state.dest === 'info' && (word === 'title' || word === 'author')) state.dest = word;
      else if (word === 'upr') state.upr = true;
      else if (word === 'ansicpg' && arg > 0) { page = arg; declared = true; }
      else if (word === 'mac') page = 'macintosh';
      else if (word === 'pc' || word === 'pca') page = 866;
      else if (!declared && (word === 'deflang' || word === 'lang') && arg === 1049) page = 1251;
      else if (word === 'deff') defaultFont = arg;
      else if (word === 'f') state.font = arg;
      else if (state.dest === 'fonts' && (word === 'fcharset' || word === 'cpg')) {
        if (fonts.size > 4096) malformed();
        fonts.set(state.font, word === 'cpg' ? arg : charsets[arg]);
      } else if (word === 'plain') Object.assign(state, { font:null, v:false, webhidden:false, deleted:false });
      else if (word === 'v' || word === 'webhidden' || word === 'deleted') state[word] = arg !== 0;
      else if (word === 'uc' && arg !== null) state.uc = Math.min(256, Math.max(0, arg));
      else if (word === 'u' && arg !== null) { emit(String.fromCharCode(arg)); skip = state.uc; }
      else if (controls.has(word)) emit(controls.get(word));
    }
    if (!closed) malformed();
    out.text = out.text.trim();
    out.title = out.title.trim();
    out.author = out.author.trim();
    if (!out.text) throw Error('В документе RTF нет доступного текста');
    return out;
  }

  function markdown(source) {
    let title, author, fenced = false;
    let lines = source.split(/\r?\n/);
    if (lines[0]?.trim() === '---') {
      const end = lines.slice(1,100).findIndex(line => /^(?:---|\.\.\.)\s*$/.test(line));
      if (end >= 0) {
        const headers = lines.splice(0,end+2);
        const field = key => headers.find(line=>line.toLowerCase().startsWith(key+':'))
          ?.slice(key.length+1).trim().replace(/^['"]|['"]$/g,'');
        title = field('title');
        author = field('author');
      }
    }
    const text = lines.map(line => {
      if (/^\s*(?:```|~~~)/.test(line)) { fenced = !fenced; return ''; }
      if (fenced || line.length > 65536) return line;
      line = line.replace(/\s+/g,' ');
      if (/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(line) || /^\s*\[[^\]]+\]:\s/.test(line)) return '';
      const content = line.replace(/^\s*(?:#{1,6}|>|[-+*])\s+/,'').replace(/\s+#+$/,'')
        .replace(/!?\[([^\]]{0,1024})\]\([^)]{0,4096}\)/g,'$1').replace(/\[([^\]]{1,1024})\]\[[^\]]{0,1024}\]/g,'$1')
        .replace(/(\*\*|__|~~|`|\*|_)([^\s*_~`][^*_~`]{0,2048}?)\1/g,'$2')
        .replace(/<\/?(?:br|p|div|span|b|i|em|strong|a|small|h[1-6])(?:\s[^>]{0,2048})?\s*\/?>/gi,' ');
      if (!title && /^#\s+/.test(line)) title = content;
      return content;
    }).join('\n');
    return {title, author, text};
  }

  async function importBooks(file, progress = () => {}, signal) {
    const budget = {remaining:256*MiB, chars:30_000_000, entries:200};
    const output = [];
    function reportError(name,err) {
      check(signal);
      if (err?.name === 'AbortError') throw err;
      const message = /[А-Яа-яЁё]/.test(err?.message) ? err.message : 'Не удалось прочитать файл. Проверьте формат и целостность.';
      output.push({error:name + ' · ' + message});
    }
    async function unpack(archive,depth) {
      if (depth >= 2) fail('Слишком много вложенных ZIP-архивов. Распакуйте их отдельно.');
      const paths = archive.names.filter(n => types.test(n) && !/(^|\/)(?:__MACOSX|\.)/.test(n));
      if (!paths.length) fail('В ZIP нет книг поддерживаемых форматов.');
      for (let i=0; i<paths.length; ++i) {
        check(signal);
        if (budget.entries <= 0) fail('Достигнут предел 200 файлов в одном архиве.');
        budget.entries--;
        const path = paths[i];
        progress('ZIP · ' + (i+1) + ' из ' + paths.length + ' · ' + path);
        await wait();
        try {
          const member = archive.get(path,MAX_FILE);
          const name = path.split('/').pop();
          const input = /\.(pdf|mobi|azw3?)$/i.test(name)
            ? new File([member],name) : {name,size:member.byteLength};
          await read(input,depth+1,member);
        } catch (err) { reportError(path,err); }
      }
    }
    async function read(input,depth,bytes) {
      check(signal);
      if (!input.size) fail('Пустой файл.');
      if (input.size > MAX_FILE) fail('Максимальный размер файла — 150 МБ.');
      let kind = ext(input.name);
      let raw;
      if (kind === 'pdf') raw = await window.readPDF(input,progress,signal);
      else if (/^(mobi|azw|azw3)$/.test(kind)) raw = await window.readMobi(input);
      else {
        bytes ||= new Uint8Array(await input.arrayBuffer());
        check(signal);
        if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0)
          fail('Старый DOC или зашифрованный документ. Сохраните его как открытый DOCX.');
        if (/^(docx|zip|odt|epub)$/.test(kind) || bytes[0] === 80 && bytes[1] === 75 && bytes[2] === 3 && bytes[3] === 4) {
          const archive = zipArchive(bytes,budget);
          if (archive.match('word/document.xml')) kind = 'docx';
          else if (archive.match('META-INF/container.xml')) kind = 'epub';
          else if (archive.match('content.xml') && archive.match('META-INF/manifest.xml')) kind = 'odt';
          if (kind === 'epub') raw = await epub(archive,progress,signal);
          else if (kind === 'docx' || kind === 'odt') raw = office(archive,kind === 'odt');
          else return unpack(archive,depth);
        } else if (kind === 'rtf') raw = readRTF(bytes);
        else {
          if (bytes.length > MAX_DOCUMENT) fail('Текстовый документ больше 40 МБ. Разделите его на части.');
          if (kind === 'fb2') raw = fb2(bytes);
          else if (/^(html?|xhtml)$/.test(kind)) { kind = 'html'; raw = html(bytes); }
          else if (kind === 'md' || kind === 'markdown') { kind = 'md'; raw = markdown(plainText(bytes)); }
          else { kind = 'txt'; raw = {text:plainText(bytes)}; }
        }
      }
      check(signal);
      const text = clean(raw?.text);
      if (!text) fail('В документе нет доступного текста.');
      if (text.length > MAX_TEXT) fail('В книге больше 12 млн знаков. Разделите её на части.');
      if (text.length > budget.chars) fail('В архиве больше 30 млн знаков. Загрузите файлы по отдельности.');
      budget.chars -= text.length;
      const book = {title:(compact(raw.title) || base(input.name)).slice(0,512),
        author:compact(raw.author).slice(0,512),text,format:kind.toUpperCase()};
      const cover = await thumbnail(raw.cover);
      if (cover) book.cover = cover;
      check(signal);
      output.push(book);
    }
    try { await read(file,0); } catch (err) { reportError(file.name,err); }
    return output;
  }
  window.importBooks = importBooks;
})();
