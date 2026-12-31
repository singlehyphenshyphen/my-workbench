/* 本机精读：只提取文字与位置，不把书籍的 HTML 插入工作台。 */
(() => {
  'use strict';
  const MB = 1024 * 1024;
  const textTypes = new Set(['txt', 'md', 'markdown']);
  const clean = s => s.replace(/\r\n?/g, '\n').replace(/[\0-\x08\x0b\x0c\x0e-\x1f]/g, '').trim();
  const label = s => clean(s).replace(/\s+/g, ' ').slice(0, 120);
  const fail = message => { throw new Error(message); };

  function decode(bytes) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
    try { return new TextDecoder('utf-8', {fatal: true}).decode(bytes); }
    catch {
      try { return new TextDecoder('gb18030', {fatal: true}).decode(bytes); }
      catch { fail('文字编码无法识别，请另存为 UTF-8 后导入。'); }
    }
  }

  function parseText(bytes, add) {
    const text = decode(bytes);
    if (text.includes('\0')) fail('这份文件不像纯文本，请另存为 UTF-8 后重试。');
    const titlePattern = /^(?:第[〇零一二三四五六七八九十百千万两壹贰叁肆伍陆柒捌玖拾\d０-９]+[卷章节篇回部讲]|(?:chapter|part|book)\s+(?:\d+|[ivxlcdm]+)\b|(?:前言|序言|序章|导言|引言|绪论|后记|结语|尾声|附录)(?:$|[\s：:]))/i;
    let start = 0, heading = '正文', fence = '';
    // Keep the original heading and Markdown formatting in the text.
    for (const m of text.matchAll(/[^\r\n]+/g)) {
      const line = m[0].trim();
      if (/^(?:~~~|```)/.test(line)) {
        const marker = line.slice(0, 3);
        if (!fence) fence = marker;
        else if (fence === marker) fence = '';
        continue;
      }
      if (fence || !line || line.length > 120) continue;
      const h = line.match(/^#{1,6}\s+(.+?)\s*#*$/);
      if (!(h || titlePattern.test(line))) continue;
      add(heading, text.slice(start, m.index));
      start = m.index;
      heading = h ? h[1] : line;
    }
    add(heading, text.slice(start));
  }

  function metadataXml(source) {
    // EPUB package metadata never needs custom DTDs or external resources.
    if (/<!ENTITY|<!DOCTYPE[^>]*\[/i.test(source)) fail('这本 EPUB 的目录格式不受支持。');
    const xml = new DOMParser().parseFromString(source.replace(/<!DOCTYPE[^>]*>/gi, ''), 'application/xml');
    if (xml.getElementsByTagNameNS('*', 'parsererror').length) fail('EPUB 目录损坏，请换一份文件。');
    return name => Array.from(xml.getElementsByTagNameNS('*', name));
  }

  function zipPath(href, base = '') {
    if (!href || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(href.trim())) return '';
    try {
      const url = new URL(href, 'https://book.invalid/' + base.split('/').map(encodeURIComponent).join('/'));
      if (url.origin !== 'https://book.invalid') return '';
      return decodeURIComponent(url.pathname.slice(1));
    } catch { return ''; }
  }

  function chapterText(markup) {
    // Inert template contents remain disconnected, including scripts and remote images.
    const tpl = document.implementation.createHTMLDocument('').createElement('template');
    tpl.innerHTML = markup;
    const body = tpl.content;
    const fallback = body.querySelector('title')?.textContent || '';
    for (const node of body.querySelectorAll('head,title,script,style,link,iframe,object,embed,svg,template,rt,rp,noscript,[hidden]')) node.remove();
    const heading = body.querySelector('h1,h2,h3,h4,h5,h6')?.textContent || fallback;
    const parts = [];
    const walk = document.createTreeWalker(body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    const block = /^(?:address|article|aside|blockquote|br|dd|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|li|main|ol|p|pre|section|tr|ul)$/;
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (n.nodeType === 3) parts.push(n.data.replace(/[\t\r\n ]+/g, ' '));
      else if (block.test(n.localName)) parts.push('\n');
      else if (n.localName === 'td' || n.localName === 'th') parts.push('\t');
    }
    return {heading: label(heading), text: parts.join('').replace(/ *\n(?:[ \n]*)/g, '\n')};
  }

  async function parseEpub(bytes, add, progress) {
    if (!window.JSZip) fail('EPUB 组件未能载入，请联网刷新工作台后重试。');
    let zip;
    try { zip = await window.JSZip.loadAsync(bytes); }
    catch { fail('无法打开 EPUB，请检查文件是否完整并确认未加密。'); }
    if (Object.keys(zip.files).length > 25000) fail('这本 EPUB 文件过多，请分卷导入。');
    // Only inflate metadata and spine text. Enforce a bound on actual output, too.
    let total = 0;
    function read(path, limit = 8 * MB) {
      const entry = path && zip.file(path);
      if (!entry) fail('EPUB 中缺少目录或正文文件，请检查文件是否完整。');
      return new Promise((resolve, reject) => {
        const parts = [];
        let size = 0;
        const stream = entry.internalStream('uint8array');
        stream.on('data', part => {
          total += part.length;
          size += part.length;
          if (size > limit || total > 64 * MB) {
            stream.pause();
            reject(new Error('EPUB 解压后的文字过大，请分卷导入。'));
            return;
          }
          parts.push(part);
        }).on('error', () => reject(new Error('EPUB 正文解压失败，请换一份未加密的文件。')))
          .on('end', () => {
            const data = new Uint8Array(size);
            let offset = 0;
            for (const part of parts) { data.set(part, offset); offset += part.length; }
            resolve(data);
          }).resume();
      }).then(decode);
    }
    const container = metadataXml(await read('META-INF/container.xml', MB));
    const root = container('rootfile')[0]?.getAttribute('full-path');
    const opf = zipPath(root);
    const metadata = metadataXml(await read(opf, 4 * MB));
    const manifest = new Map(metadata('item').map(n => [n.getAttribute('id'), n]));
    const spine = metadata('itemref');
    if (!spine.length) fail('EPUB 找不到阅读顺序，请检查目录。');
    if (spine.length > 5000) fail('EPUB 章节过多，请分卷导入。');
    for (let i = 0; i < spine.length; i++) {
      const item = manifest.get(spine[i].getAttribute('idref'));
      if (!item || !/html/i.test(item.getAttribute('media-type') || item.getAttribute('href')) ||
          /\bnav\b/.test(item.getAttribute('properties') || '')) continue;
      const path = zipPath(item.getAttribute('href'), opf);
      if (!path) continue;
      progress('正在提取 EPUB 正文 ' + (i + 1) + ' / ' + spine.length);
      const {heading, text} = chapterText(await read(path));
      add(heading || '第 ' + (i + 1) + ' 节', text);
    }
    return metadata('title')[0]?.textContent;
  }

  function pageText(items) {
    const lines = [];
    let line = '', prev;
    for (const item of items) {
      if (typeof item.str !== 'string') continue;
      if (line && prev && Math.abs(item.transform[5] - prev.transform[5]) > Math.max(2, prev.height * 0.6)) {
        lines.push(line.trim());
        line = '';
      }
      if (line && prev && /[\da-z]$/i.test(line) && /^[\da-z]/i.test(item.str) &&
          item.transform[4] - prev.transform[4] - prev.width > prev.height * 0.15) line += ' ';
      line += item.str;
      if (item.hasEOL) { lines.push(line.trim()); line = ''; }
      prev = item;
    }
    lines.push(line.trim());
    return lines.filter(Boolean).join('\n');
  }

  async function parsePdf(bytes, add, progress) {
    const vendor = new URL('./reader/vendor/', document.baseURI).href;
    let pdfjs;
    try { pdfjs = await import(vendor + 'pdf.min.mjs'); }
    catch { fail('PDF 组件未能载入，请用新版浏览器联网刷新工作台后重试。'); }
    pdfjs.GlobalWorkerOptions.workerSrc = vendor + 'pdf.worker.min.mjs';
    const task = pdfjs.getDocument({
      data: bytes, cMapUrl: vendor + 'cmaps/', cMapPacked: true, standardFontDataUrl: vendor + 'standard_fonts/',
      isEvalSupported: false, enableXfa: false, useWasm: false, disableFontFace: true
    });
    try {
      const pdf = await task.promise;
      if (pdf.numPages > 5000) fail('PDF 超过 5000 页，请分卷导入。');
      let hasText = false;
      for (let i = 1; i <= pdf.numPages; i++) {
        progress('正在提取 PDF 文字 ' + i + ' / ' + pdf.numPages + ' 页');
        const page = await pdf.getPage(i);
        const {items} = await page.getTextContent();
        const text = pageText(items);
        if (/\p{L}/u.test(text)) hasText = true;
        add('第 ' + i + ' 页', text);
        page.cleanup();
      }
      if (!hasText) fail('没有提取到正文。这可能是扫描版 PDF，请先进行文字识别（OCR），再导入文字版。');
      const meta = await pdf.getMetadata().catch(() => null);
      const title = meta?.info?.Title;
      return typeof title === 'string' && !/^(?:untitled|未命名)$/i.test(title) ? title : '';
    } catch (err) {
      if (err.name === 'PasswordException') fail('此 PDF 需要密码，请选择一份可直接阅读的文字版。');
      if (err.name === 'InvalidPDFException') fail('无法读取 PDF，请检查文件是否完整。');
      throw err;
    } finally { await task.destroy(); }
  }

  window.readLocalBook = async (file, onProgress) => {
    const progress = typeof onProgress === 'function' ? onProgress : () => {};
    const ext = file?.name.match(/\.([^.]+)$/)?.[1].toLowerCase();
    if (!textTypes.has(ext) && ext !== 'epub' && ext !== 'pdf') fail('请选择 EPUB、文字版 PDF、TXT 或 Markdown 文件。');
    const maxMB = textTypes.has(ext) ? 16 : 100;
    if (!file.size) fail('这是空文件，请选择有正文的文件。');
    if (file.size > maxMB * MB) fail('文件超过 ' + maxMB + ' MB，请分卷导入。');
    const sections = [];
    let length = 0;
    function add(name, raw) {
      const text = clean(raw);
      if (!text) return;
      length += text.length;
      if (length > 8000000 || sections.length >= 10000) fail('正文过长，请把书分成几部分再导入。');
      sections.push({label: label(name) || '正文', text});
    }
    progress('正在本机读取文件…');
    const bytes = new Uint8Array(await file.arrayBuffer());
    let title;
    if (ext === 'pdf') title = await parsePdf(bytes, add, progress);
    else if (ext === 'epub') title = await parseEpub(bytes, add, progress);
    else parseText(bytes, add);
    if (!sections.length) fail('没有找到可阅读的正文，请检查文件是否为空、加密或仅包含图片。');
    return {title: label(title || '') || label(file.name.replace(/\.[^.]+$/, '')) || '未命名', sections};
  };
})();
