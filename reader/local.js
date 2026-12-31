(() => {
  'use strict';
  // The public workbench sync and backup code only handles STATE. Keep both
  // the source and the journal outside that object and outside localStorage.
  let connection;
  async function db() {
    if (connection) return connection;
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('my-workbench-local-reading', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('desk');
      req.onsuccess = () => {
        connection = req.result;
        connection.onversionchange = () => { connection.close(); connection = null; };
        resolve(connection);
      };
      req.onerror = () => reject(new Error('无法打开本机书库，请允许此网站存储数据。'));
    });
  }
  async function read(full = true) {
    const conn = await db();
    return new Promise((resolve, reject) => {
      const tx = conn.transaction('desk');
      const journal = tx.objectStore('desk').get('journal');
      const book = full && tx.objectStore('desk').get('book');
      tx.oncomplete = () => resolve({journal: journal.result, book: book && book.result});
      tx.onabort = () => reject(new Error('读取失败，请重新打开工作台。'));
    });
  }
  // Serialize writes. Check the revision in the same transaction to protect
  // a newer answer in another tab. Draft edits only write the journal.
  let pending = Promise.resolve();
  function save(journal, book) {
    const run = async () => {
      const conn = await db();
      return new Promise((resolve, reject) => {
        const tx = conn.transaction('desk', 'readwrite');
        const store = tx.objectStore('desk');
        const req = store.get('rev');
        let conflict = false;
        const next = (journal.rev || 0) + 1;
        req.onsuccess = () => {
          if ((req.result || 0) !== next - 1) {
            conflict = true;
            tx.abort();
            return;
          }
          store.put(next, 'rev');
          store.put({...journal, rev:next}, 'journal');
          if (book) store.put(book, 'book');
        };
        tx.oncomplete = () => { journal.rev = next; resolve(); };
        tx.onabort = () => reject(new Error(conflict
          ? '另一个窗口已修改进度。请备份未保存内容，再重新打开。'
          : '本机保存失败，请先导出备份并检查浏览器可用空间。'));
      });
    };
    const write = pending.then(run);
    pending = write.catch(() => {});
    return write;
  }
  function split(sections) {
    const chunks = [];
    for (const {label,text} of sections) {
      // Keep page/section labels and prefer paragraph and sentence endings.
      const size = /[\u3400-\u9fff]/.test(text) ? 760 : 1600;
      let offset = 0;
      while (offset < text.length) {
        let end = Math.min(offset + size, text.length);
        if (text.length - end < size * .22) end = text.length;
        else {
          const part = text.slice(offset, end);
          const line = part.lastIndexOf('\n');
          const stops = [...part.matchAll(/[。！？；…]|[.!?]\s/g)];
          const stop = stops.at(-1)?.index ?? -1;
          const space = part.lastIndexOf(' ');
          const cut = [line,stop,space].find(n => n >= size * .62);
          if (cut != null) end = offset + cut + 1;
          if (/[\uD800-\uDBFF]/.test(text[end-1])) end--;
        }
        const value = text.slice(offset,end).trim();
        if (value) chunks.push({label,text:value});
        offset = end;
      }
    }
    return chunks;
  }

  // Import only the known schema. Never restore a key, proxy or workbench
  // records from a file. Imported plain text is rendered with HTML escaping.
  function restore(raw, rev) {
    function check(ok) { if (!ok) throw new Error('这不是有效的精读备份。原有精读未更改。'); }
    const string = (s,limit) => { check(typeof s === 'string' && s.length <= limit); return s; };
    const integer = (x,lo,hi) => { check(Number.isInteger(x) && x>=lo && x<=hi); return x; };
    const array = (a,max) => { check(Array.isArray(a) && a.length <= max); return a; };
    let data;
    try { data = JSON.parse(raw); } catch { check(false); }
    check(data?.type==='wb-reading-v1' && data.book && data.journal);
    const j=data.journal, chunks=array(data.book.chunks,30000).map(c => {
      check(c && c.text && c.label);
      return {label:string(c.label,200), text:string(c.text,2500)};
    });
    check(chunks.length && chunks.reduce((n,c)=>n+c.text.length,0)<=8000000);
    const pos = n => integer(n,0,chunks.length-1);
    const records={};
    check(j.records && typeof j.records==='object');
    const minutes = integer(j.minutes,5,120);
    const perDay = Math.max(1, Math.floor(minutes/5));
    const days = Math.ceil(chunks.length/perDay);
    for (const [key,r] of Object.entries(j.records)) {
      check(/^[pr](0|[1-9]\d*)$/.test(key) && +key.slice(1) < (key[0]==='r' ? days : chunks.length));
      check(r && typeof r.done==='boolean');
      records[key]={
        done:r.done, draft:string(r.draft,4000), body:string(r.body,1500), question:string(r.question,300),
        turns:array(r.turns,10000).map(t=>{
          check(t);
          return {question:string(t.question,300),answer:string(t.answer,4000),body:string(t.body,1500),date:string(t.date,32)};
        })
      };
    }
    return {book:{chunks}, journal:{
      rev, title:string(j.title,120), objective:string(j.objective,300), minutes,
      pos:pos(j.pos), review:j.review===true, personal:j.personal===true, records, count:chunks.length
    }};
  }
  window.LocalReading = Object.freeze({read,save,split,restore});
})();
