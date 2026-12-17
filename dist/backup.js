/* Лист · .list v1. Manifest and then one metadata/text pair per book.
   Each UTF-8 frame has a 12-byte little-endian prefix (compressed length,
   uncompressed length, CRC32) and a raw DEFLATE payload. */
(() => {
  'use strict';
  const enc = new TextEncoder();
  const dec = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const MAGIC = enc.encode('LIST-1\r\n'), MB = 1024 * 1024;
  const MAX_TOTAL = 512 * MB, MAX_META = 16 * MB, MAX_TEXT = 40 * MB;
  const MAX_BOOKS = 10000;
  const BROKEN = 'Копия повреждена или имеет неподходящий формат.';
  const LARGE = 'Слишком большая копия. Предел для распакованных данных — 512 МБ, для текста одной книги — 40 МБ.';
  class ArchiveError extends Error {}
  function check(valid, error = BROKEN) { if (!valid) throw new ArchiveError(error); }
  const dict = o => !!o && typeof o === 'object' && !Array.isArray(o);
  function list(value, limit) {
    check(Array.isArray(value) && value.length <= limit);
    return value;
  }
  function string(value, limit, required = false) {
    check(typeof value === 'string' && value.length <= limit && (!required || value.trim()));
    return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
  }
  function identifier(value) {
    check(typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,127}$/i.test(value)
      && !(value in Object.prototype) && value !== 'prototype');
    return value;
  }
  function number(value, max = Number.MAX_SAFE_INTEGER) {
    check(Number.isFinite(value) && value >= 0 && value <= max);
    return value;
  }
  function index(value, max) {
    check(Number.isSafeInteger(value));
    return Math.min(max, Math.max(0, value));
  }
  function image(value) {
    if (!value) return '';
    check(typeof value === 'string' && value.length <= 12 * MB);
    const m = /^data:image\/(jpeg|png|webp|gif);base64,/i.exec(value);
    check(m);
    const data = value.slice(m[0].length);
    check(data.length >= 16 && data.length % 4 === 0 && /^[a-z0-9+/]+={0,2}$/i.test(data));
    const head = atob(data.slice(0,16));
    const mime = m[1].toLowerCase();
    check((mime === 'jpeg' && head.startsWith('\xff\xd8\xff')) ||
      (mime === 'png' && head.startsWith('\x89PNG\r\n\x1a\n')) ||
      (mime === 'webp' && head.startsWith('RIFF') && head.slice(8) === 'WEBP') ||
      (mime === 'gif' && /^GIF8[79]a/.test(head)));
    return value;
  }
  function manifest({prefs, stats, shelves}) {
    check(dict(prefs) && dict(stats));
    const clean = { prefs: {}, stats: {}, shelves: [] }, used = new Set();
    for (const shelf of list(shelves, MAX_BOOKS)) {
      check(dict(shelf));
      const id = identifier(shelf.id);
      check(!used.has(id)); used.add(id);
      clean.shelves.push({ id, name:string(shelf.name,512,true) });
    }
    for (const [k,v] of Object.entries(prefs)) {
      if (!/^[a-z][a-z0-9_-]{0,63}$/i.test(k) || k in Object.prototype || k === 'prototype') continue;
      if (typeof v === 'string') clean.prefs[k] = string(v,2048);
      else if (typeof v === 'boolean' || Number.isFinite(v) || v === null) clean.prefs[k] = v;
    }
    for (const [day,s] of Object.entries(stats)) {
      check(/^\d{4}-\d{2}-\d{2}$/.test(day) && dict(s));
      const date = new Date(day+'T00:00:00Z');
      check(Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === day);
      clean.stats[day] = { seconds:number(s.seconds ?? 0), words:number(s.words ?? 0), training:number(s.training ?? 0) };
    }
    return clean;
  }
  function bookInfo(b, text, shelfIds) {
    check(dict(b) && typeof text === 'string' && text.length > 0, 'Не удалось прочитать текст одной из книг.');
    const id = identifier(b.id), re = /\S+/gu;
    let count = 0;
    while (re.test(text)) ++count;
    check(count && b.count === count, 'Текст книги не совпадает с данными библиотеки.');
    const seen = new Set(), notes = [];
    for (const n of list(b.notes ?? [], 100000)) {
      check(dict(n) && ['mark','quote','note'].includes(n.kind));
      const noteId = identifier(n.id);
      check(!seen.has(noteId)); seen.add(noteId);
      notes.push({ id:noteId, kind:n.kind, at:index(n.at, count-1),
        quote:string(n.quote ?? '', 1000000), body:string(n.body ?? '', 1000000),
        date:number(n.date ?? 0, 8640000000000000) });
    }
    const shelves = [...new Set(list(b.shelves ?? [], MAX_BOOKS).map(identifier))].filter(key=>shelfIds.has(key));
    const cover = image(b.cover);
    const format = string(b.format, 36, true);
    check(/^[\p{L}\p{N} ._+-]+$/u.test(format));
    return { id, title:string(b.title,1024,true), author:string(b.author ?? '',1024), format,
      ...(cover ? {cover} : {}), added:number(b.added ?? 0, 8640000000000000),
      opened:number(b.opened ?? 0, 8640000000000000), pos:index(b.pos ?? 0,count-1), count,
      done:b.done === true, fav:b.fav === true, shelves, notes };
  }
  const table = Uint32Array.from({ length:256 }, (_, x) => {
    for (let i=0;i<8;i++) x = (x>>>1) ^ (x&1 ? 0xedb88320 : 0);
    return x;
  });
  function crc(bytes) {
    let c = -1;
    for (let i=0;i<bytes.length;i++) c = (c>>>8) ^ table[(c^bytes[i]) & 255];
    return (c^-1)>>>0;
  }
  const pause = () => new Promise(resolve=>setTimeout(resolve, 0));
  function today() {
    const d = new Date();
    return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  }
  window.saveArchive = async function({books,prefs,stats,shelves,getText}) {
    try {
      const library = list(books, MAX_BOOKS), meta = manifest({prefs, stats, shelves});
      const ids = new Set(), shelfIds = new Set(meta.shelves.map(s=>s.id)), chunks = [MAGIC];
      let total = 0;
      function frame(str, max) {
        const bytes = enc.encode(str);
        total += bytes.length;
        check(bytes.length <= max && total <= MAX_TOTAL, LARGE);
        const packed = window.fflate.deflateSync(bytes,{level:4});
        const head = new DataView(new ArrayBuffer(12));
        head.setUint32(0,packed.length,true);
        head.setUint32(4,bytes.length,true);
        head.setUint32(8,crc(bytes),true);
        chunks.push(head.buffer,packed);
      }
      frame(JSON.stringify({...meta,count:library.length}),MAX_META);
      for (const raw of library) {
        const text = await getText(raw.id);
        const b = bookInfo(raw,text,shelfIds);
        check(!ids.has(b.id)); ids.add(b.id);
        frame(JSON.stringify(b),MAX_META);
        frame(text,MAX_TEXT);
        await pause();
      }
      const blob = new Blob(chunks,{type:'application/octet-stream'});
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'Лист-'+today()+'.list';
      a.hidden = true;
      document.body.append(a);
      try { a.click(); } finally {
        a.remove();
        setTimeout(()=>URL.revokeObjectURL(a.href),60000);
      }
    } catch (e) {
      if (e instanceof ArchiveError) throw e;
      throw new ArchiveError('Не удалось создать копию. Проверьте доступ к книгам и свободное место.');
    }
  };
  window.loadArchive = async function(file) {
    try {
      check(file && Number.isSafeInteger(file.size) && file.size >= MAGIC.length);
      check(file.size <= MAX_TOTAL + 16*MB, LARGE);
      let offset = 0, total = 0;
      async function take(size) {
        check(offset+size <= file.size);
        const part = file.slice(offset,offset+size);
        offset += size;
        return new Uint8Array(await part.arrayBuffer());
      }
      const magic = await take(MAGIC.length);
      check(MAGIC.every((v,i)=>v===magic[i]),'Выберите файл .list, сохранённый в читалке «Лист».');
      async function frame(max) {
        const head = new DataView((await take(12)).buffer);
        const length = head.getUint32(0,true), size = head.getUint32(4,true);
        total += size;
        check(length > 0 && size > 0);
        check(size <= max && total <= MAX_TOTAL && length <= size * 1.1 + 256, LARGE);
        const bytes = window.fflate.inflateSync(await take(length),{out:new Uint8Array(size+1)});
        check(bytes.length === size && crc(bytes) === head.getUint32(8,true));
        return dec.decode(bytes);
      }
      const raw = JSON.parse(await frame(MAX_META)), meta = manifest(raw);
      check(Number.isInteger(raw.count) && raw.count >= 0 && raw.count <= MAX_BOOKS);
      const shelfIds = new Set(meta.shelves.map(s=>s.id)), texts = {}, books = [];
      for (let i=0;i<raw.count;i++) {
        const details = JSON.parse(await frame(MAX_META));
        const text = await frame(MAX_TEXT), book = bookInfo(details,text,shelfIds);
        check(!(book.id in texts));
        texts[book.id] = text;
        books.push(book);
      }
      check(offset === file.size);
      return {books,texts,...meta};
    } catch (e) {
      if (e instanceof ArchiveError) throw e;
      throw new ArchiveError(BROKEN);
    }
  };
})();
