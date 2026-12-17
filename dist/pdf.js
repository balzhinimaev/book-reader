/* PDF.js and local Russian/English OCR. Nothing is fetched off-device. */
(() => {
  'use strict';
  function asset(name) {
    const path = 'pdf/' + name;
    return new URL(window.assetURL ? window.assetURL(path) : path, document.baseURI).href;
  }

  const cancelled = () => new DOMException('Импорт отменён', 'AbortError');
  class ReadError extends Error {}
  const ocrError = () => new ReadError(
    'Не запустилось распознавание сканов. Откройте полную версию в обновлённом браузере и проверьте доступность офлайн-файлов.'
  );
  const check = signal => { if (signal?.aborted) throw cancelled(); };
  const clean = value => String(value || '').replace(/[\x00-\x1f]+/g, ' ').trim().slice(0, 512);

  // The text layer sometimes uses one object per glyph. Infer a space from
  // a gap between adjacent fragments, then reflow PDF lines for small screens.
  function getLines(items) {
    const lines = [];
    let line;
    const finish = () => {
      if (line && line.text.trim()) {
        line.text = line.text.trim();
        lines.push(line);
      }
      line = null;
    };
    for (const item of items) {
      if (typeof item.str !== 'string') continue;
      const [, , , , x, y] = item.transform;
      const size = item.height || 11;
      if (line && Math.abs(y - line.y) > 0.6 * Math.max(size, line.size)) finish();
      if (!line) line = { x, y, size, end: x, text: '' };
      if (line.text && x - line.end > size * .2 && !/\s$/.test(line.text)) line.text += ' ';
      line.text += item.str;
      line.end = x + item.width;
      if (item.hasEOL) finish();
    }
    finish();
    const parts = [];
    let prev;
    for (const line of lines) {
      if (prev) {
        const size = Math.max(prev.size, line.size);
        const paragraph = Math.abs(prev.y - line.y) > 1.65 * size ||
          line.x - prev.x > .95 * size || Math.abs(prev.size - line.size) > size * .18 ||
          /^(?:[—–•]|[0-9]{1,3}[.)])\s/u.test(line.text) ||
          (/[.!?…][»”"]?$/.test(prev.text) && /^\p{Lu}/u.test(line.text));
        parts.push(paragraph ? '\n' : ' ');
        if (/[\p{L}][-\u00ad]$/u.test(prev.text) && /^\p{Ll}/u.test(line.text)) {
          parts.pop();
          parts[parts.length - 1] = prev.text.slice(0, -1);
        }
      }
      parts.push(line.text);
      prev = line;
    }
    return parts.join('').replace(/[ \t]+/g, ' ').trim();
  }

  // The worker is started lazily, once per PDF, and released when done.
  // All model bytes are transferred, never copied with a page bitmap.
  function createOCR(signal) {
    let worker, pending, status;
    const stop = error => {
      worker?.terminate();
      worker = null;
      pending?.reject(error || cancelled());
      pending = null;
    };
    const send = (payload, transfer) => new Promise((resolve, reject) => {
      pending = { resolve, reject };
      worker.postMessage(payload, transfer);
    });
    async function recognize(png, update) {
      check(signal);
      status = update;
      if (!worker) {
        update('Подготовка русского и английского словарей');
        check(signal);
        let models;
        try {
          models = await Promise.all(['engine.bin', 'rus.bin', 'eng.bin'].map(async name => {
            const response = await fetch(asset(name), { signal });
            if (!response.ok) throw ocrError();
            return response.arrayBuffer();
          }));
          check(signal);
          worker = new Worker(asset('ocr-worker.js'));
          worker.onerror = () => stop(ocrError());
          worker.onmessageerror = () => stop(ocrError());
          worker.onmessage = ({ data }) => {
            if (data.percent != null) {
              status('Распознавание · ' + data.percent + '%');
              return;
            }
            if (data.error) {
              stop(data.error === 'model' ? ocrError() : new ReadError('Не удалось распознать изображение в PDF.'));
              return;
            }
            const request = pending;
            pending = null;
            request?.resolve(data.text);
          };
          await send({ models }, models);
        } catch {
          check(signal);
          throw ocrError();
        }
      }
      check(signal);
      update('Распознавание');
      check(signal);
      const raw = await send({ png }, [png]);
      return raw.replace(/(\p{L})[-\u00ad]\s*\n\s*(?=\p{Ll})/gu, '$1')
        .replace(/([^\n.!?…:;])\n(?=\p{Ll})/gu, '$1 ').trim();
    }
    return { stop, recognize };
  }

  window.readPDF = async function readPDF(file, progress = () => {}, signal) {
    check(signal);
    const ocr = createOCR(signal);
    let loading, rendering, disposing;
    const close = () => {
      ocr.stop();
      rendering?.cancel();
      if (loading) disposing ??= loading.destroy().catch(() => {});
      return disposing;
    };
    signal?.addEventListener('abort', close, { once: true });
    async function render(page, cover) {
      const { width, height } = page.getViewport({ scale: 1 });
      if (!(width > 0 && height > 0)) throw new ReadError('Неверные размеры страницы PDF.');
      const scale = cover ? 450 / Math.max(width, height)
        : Math.min(3.2, 2900 / Math.max(width, height), Math.sqrt(4200000 / (width * height)));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      try {
        rendering = page.render({ canvasContext: canvas.getContext('2d'), viewport,
          background: '#ffffff', annotationMode: 0 });
        await rendering.promise;
        check(signal);
        if (cover) return canvas.toDataURL('image/jpeg', 0.82);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        if (!blob) throw new ReadError('Недостаточно памяти для распознавания страницы PDF.');
        return await blob.arrayBuffer();
      } finally {
        rendering = null;
        canvas.width = canvas.height = 1;
      }
    }

    try {
      progress('Открываю PDF');
      check(signal);
      let pdf;
      try {
        pdf = await import(asset('pdf.min.js'));
        pdf.GlobalWorkerOptions.workerSrc = asset('pdf.worker.min.js');
      } catch {
        throw new ReadError('Модуль PDF недоступен. Проверьте офлайн-файлы приложения.');
      }
      check(signal);
      const data = await file.arrayBuffer();
      check(signal);
      loading = pdf.getDocument({
        data, isEvalSupported: false, useWorkerFetch: false, useSystemFonts: true,
        enableXfa: false, canvasMaxAreaInBytes: 24000000, verbosity: 0
      });
      const doc = await loading.promise;
      const meta = await doc.getMetadata().catch(() => null);
      const title = clean(meta?.info?.Title).replace(/^(?:untitled|без названия)$/i, '') ||
        (file.name || '').replace(/\.pdf$/i, '') || 'Книга PDF';
      const author = clean(meta?.info?.Author).replace(/^(?:anonymous|unknown)$/i, '');
      const pages = [];
      let cover, length = 0;
      const imageOps = new Set(Object.entries(pdf.OPS)
        .filter(([operation]) => /^paint(?:Inline)?Image/.test(operation)).map(([, id]) => id));
      for (let i = 1; i <= doc.numPages; i++) {
        check(signal);
        const update = text => progress(text + ' · ' + i + ' из ' + doc.numPages);
        update('Страница PDF');
        check(signal);
        const page = await doc.getPage(i);
        try {
          const content = await page.getTextContent().catch(() => null);
          let text = getLines(content?.items || []);
          check(signal);
          const letters = text.replace(/[^\p{L}]/gu, '').length;
          const badEncoding = (text.match(/[\ufffd\ue000-\uf8ff]/g) || []).length > letters / 3;
          // Treat a lone page number or header on top of a scan as a scan.
          let images = false, drawing = false;
          if (letters < 32 || i === 1) {
            const ops = await page.getOperatorList().catch(() => null);
            images = ops?.fnArray.some(op => imageOps.has(op));
            drawing = !ops || ops.fnArray.includes(pdf.OPS.constructPath);
          }
          if (i === 1 && images) {
            cover = await render(page, true).catch(() => undefined);
            check(signal);
          }
          if (!content || badEncoding || (images && letters < 32) || (drawing && !text)) {
            update('Подготовка скана');
            check(signal);
            const png = await render(page, false);
            const scan = await ocr.recognize(png, update);
            check(signal);
            if (scan && (badEncoding || scan.length > text.length)) text = scan;
          }
          if (text) {
            length += text.length;
            if (length > 12000000) throw new ReadError('Текст PDF слишком велик. Разделите книгу на несколько файлов.');
            pages.push(text);
          }
        } finally {
          page.cleanup();
        }
      }
      check(signal);
      if (!pages.length) throw new ReadError('Не удалось найти или распознать текст в PDF.');
      return { title, author, text: pages.join('\n\n'), cover };
    } catch (error) {
      if (signal?.aborted || error.name === 'AbortError') throw cancelled();
      if (error instanceof ReadError) throw error;
      if (error.name === 'PasswordException') throw new ReadError('Этот PDF требует пароля. Выберите копию без пароля.');
      if (error.name === 'InvalidPDFException') throw new ReadError('Файл PDF повреждён или имеет другой формат.');
      throw new ReadError('Не удалось прочитать PDF. Проверьте файл и свободную память устройства.');
    } finally {
      signal?.removeEventListener('abort', close);
      await close();
    }
  };
})();
