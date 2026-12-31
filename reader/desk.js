(() => {
  'use strict';
  const local = window.LocalReading, tutor = window.ReaderTutor;
  const byId = id => document.getElementById(id);
  const open = byId('rd-open'), summary = byId('rd-resume');
  const esc = str => String(str ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const button = (id, label, primary=false, disabled=false) =>
    `<button type="button" class="rd-button ${primary?'rd-primary':''}" data-rd="${id}" ${disabled?'disabled':''}>${esc(label)}</button>`;
  const dialog = document.createElement('dialog');
  dialog.id='rd-panel';
  dialog.setAttribute('aria-labelledby','rd-title');
  dialog.innerHTML=`<header class="rd-header"><div><b id="rd-title">本机精读</b><div id="rd-meta"></div></div>
    <div class="rd-actions" id="rd-tools"></div></header>
    <div id="rd-status" aria-live="polite" hidden></div><main id="rd-main"></main>
    <input id="rd-file" type="file" hidden accept=".pdf,.txt,.epub,.md,.markdown">
    <input id="rd-restore" type="file" hidden accept=".json">`;
  document.body.appendChild(dialog);
  const main=byId('rd-main'), tools=byId('rd-tools'), status=byId('rd-status');
  let book, j, importBook, controller, busy=false, draftTimer, context='', dirty=false;
  const perDay = () => Math.floor(j.minutes/5);
  const day = () => Math.floor(j.pos/perDay());
  const start = () => day()*perDay();
  const end = () => Math.min(j.count,start()+perDay());
  const days = () => Math.ceil(j.count/perDay());
  const key = () => j.review ? 'r'+day() : 'p'+j.pos;
  const record = () => j.records[key()] ??= {turns:[],body:'',question:'',draft:'',done:false};
  const done = journal => Object.entries(journal.records).filter(([k,r])=>k[0]==='p' && r.done).length;
  const outputs = journal => Object.values(journal.records).reduce((n,r)=>n+r.turns.length,0);
  function showSummary(journal) {
    if (!journal) return;
    open.textContent='继续精读';
    summary.hidden=false;
    summary.dataset.count=String(outputs(journal));
    if(typeof renderIO==='function')renderIO();
    summary.textContent=`本机精读 · 《${journal.title}》 · 已读 ${done(journal)} / ${journal.count} 段 · 回答 ${outputs(journal)} 条`;
  }
  function notice(message='', error=false) {
    status.textContent=message;
    status.hidden=!message;
    status.classList.toggle('rd-error',error);
  }
  function header(title, subtitle, active=false) {
    byId('rd-title').textContent=title;
    byId('rd-meta').textContent=subtitle;
    tools.innerHTML=(active ? button('plan','阅读计划') + button('manage','备份与换书') : '') + button('close','关闭');
    main.scrollTop=0;
  }
  async function persist() {
    clearTimeout(draftTimer);
    dirty=true;
    const old=j, turn=record(), text=turn.draft;
    await local.save(old);
    if (old===j && text===turn.draft) dirty=false;
    showSummary(old);
  }
  async function flush() {
    if (dirty) await persist();
  }
  function setup() {
    importBook=null;
    dialog.classList.add('rd-small');
    header(j?'管理本机精读':'精读这本书','书和问答只保存在当前浏览器');
    main.innerHTML=`<div class="rd-setup">
      ${j?`<h2>${esc(j.title)}</h2><p>已读 ${done(j)} / ${j.count} 段，保留了 ${outputs(j)} 条回答。</p>
      <div class="rd-actions">${button('backup','导出精读备份',true)}${button('back','回到书中')}</div>
      <p class="rd-hint">备份包含提取的文字、阅读计划、原话和反馈。文件未加密，请妥善保管。换书或恢复会替换当前精读。</p><hr>`:
      `<div class="rd-symbol"><svg width="36" height="36" viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M20 10Q13 5 4 8V31Q13 28 20 33Q27 28 36 31V8Q27 5 20 10V33"/><path d="M9 15Q13 14 16 16M9 20Q13 19 16 21M24 16Q27 14 31 15"/></svg></div>
      <h2>每次读一段，想透一个问题</h2>
      <p>选一本书，按每天的时间分段。读完写下自己的判断，让 AI 和你一起找依据、试反例。</p>`}
      <div class="rd-actions">${button('file',j?'换一本书':'选择本机电子书',!j)}${button('restore','从备份恢复')}</div>
      <p class="rd-hint">支持 EPUB、文字版 PDF、TXT 和 Markdown。只提取文字，扫描件请先做文字识别。</p>
      <p class="rd-hint">精读不参加工作台云同步或常规备份。清除网站数据前，请单独导出精读备份。</p>
    </div>`;
  }
  function preview(parsed) {
    const chunks=local.split(parsed.sections);
    if (!chunks.length) throw new Error('没有找到可供阅读的文字。');
    importBook={chunks};
    header('安排精读','可在阅读计划里跳过封面和目录');
    main.innerHTML=`<div class="rd-setup">
      <label>书名<input id="rd-name" maxlength="120" value="${esc(parsed.title)}"></label>
      <label>每天的阅读时间<select id="rd-time">${[5,10,15,20,30,45,60,90,120].map(n=>`<option value="${n}" ${n===20?'selected':''}>${n} 分钟</option>`).join('')}</select></label>
      <label>这次想读懂什么<input id="rd-goal" maxlength="300" value="找出关键论点、依据与适用边界，练习用反例检验判断。"></label>
      <p id="rd-estimate"></p>
      <div class="rd-actions">${button('start','开始精读',true)}${button('manage','返回')}</div>
      <p class="rd-hint">导入仅在本机完成。使用 AI 时会发送当前片段、阅读目标及必要的讨论内容，可先查看或关闭个性化背景。</p>
    </div>`;
    const time=byId('rd-time');
    time.onchange=()=>{
      const n=Number(time.value)/5;
      byId('rd-estimate').textContent=`全文 ${chunks.length} 段，按每段约 5 分钟，每天最多 ${n} 段，预计 ${Math.ceil(chunks.length/n)} 天。`;
    };
    time.onchange();
  }
  async function replace(next) {
    if(j && !confirm('用《'+next.journal.title+'》替换《'+j.title+'》和它的全部本机精读记录？建议先导出精读备份。'))return;
    await local.save(next.journal,next.book);
    j=next.journal; book=next.book; importBook=null; dirty=false;
    showSummary(j); render();
  }
  function backup() {
    const url=URL.createObjectURL(new Blob([JSON.stringify({type:'wb-reading-v1',book,journal:j})],{type:'application/json'}));
    const a=document.createElement('a');
    a.href=url; a.download='本机精读-'+todayStr()+'.json'; a.click();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
  }

  function plan() {
    dialog.classList.add('rd-small');
    header('阅读计划',`每天 ${j.minutes} 分钟 · 预计 ${days()} 天 · 共 ${j.count} 段`);
    main.innerHTML=`<div class="rd-setup"><h2>${esc(j.title)}</h2><p>${esc(j.objective)}</p>
      <label>选择一天<select id="rd-days">${Array.from({length:days()},(_,d)=>{
        const from=d*perDay(), to=Math.min(j.count,from+perDay());
        return `<option value="${d}" ${d===day()?'selected':''}>第 ${d+1} 天 · 第 ${from+1}–${to} 段 · ${esc(book.chunks[from].label.slice(0,40))}</option>`;
      }).join('')}</select></label>
      <div id="rd-list"></div><div class="rd-actions">${button('back','返回当前位置')}</div></div>`;
    const select=byId('rd-days');
    select.onchange=()=>{
      const d=Number(select.value),first=d*perDay();
      byId('rd-list').innerHTML=book.chunks.slice(first,first+perDay()).map(({label,text},s)=>{
        const i=first+s, r=j.records['p'+i];
        return `<button type="button" class="rd-link" data-rd="jump" data-pos="${i}"><b>${r?.done?'✓ ':''}第 ${i+1} 段 · ${esc(label)}${r?.turns.length?' · '+r.turns.length+' 条回答':''}</b><span>${esc(text.slice(0,50))}</span></button>`;
      }).join('')+`<button class="rd-link" type="button" data-rd="stage" data-pos="${first}"><b>第 ${d+1} 天 · 阶段复盘</b></button>`;
    };
    select.onchange();
  }
  function studied() {
    const result=[];
    for(let i=start();i<end();i++){
      const r=j.records['p'+i];
      if(r && (r.done || r.turns.length)) result.push({i, r, chunk:book.chunks[i]});
    }
    return result;
  }
  function source() {
    if(!j.review)return book.chunks[j.pos].text;
    const rows=studied(), budget=Math.floor(3800/Math.max(1,rows.length));
    return rows.map(({i,chunk})=>'第 '+(i+1)+' 段摘录\n'+chunk.text.slice(0,budget)).join('\n\n');
  }
  function recap() {
    const rows=studied();
    return `<h2>第 ${day()+1} 天的思考</h2>
      ${rows.length?rows.map(({i,r,chunk})=>`<article class="rd-memory"><b>第 ${i+1} 段 · ${esc(chunk.label)}</b>
        <blockquote>${esc(chunk.text.slice(0,108))}${chunk.text.length>108?'…':''}</blockquote>
        ${r.turns.map(t=>`<p class="rd-text">${esc(t.answer)}</p>`).join('') || '<small>已读，暂未写下思考</small>'}</article>`).join(''):
        '<p>本阶段还没有读完的片段或回答。先读一段，留下你的思考。</p>'}`;
  }
  function discussion(r) {
    if(j.review && !studied().length)return '<h3>阶段复盘</h3><p>保存一条回答或标记一段已读后，可以在这里复盘。</p>';
    const question=r.question || (j.review?'今天读到的哪个观点，能帮你重新审视一个日常决定？':'你认为这段话最重要的判断，能从原文哪一句得到支持？');
    const history=r.turns.map((t,n)=>`<article class="rd-turn"><small>第 ${n+1} 轮 · ${esc(t.date)}</small><b>${esc(t.question)}</b>
      <span>我的原话</span><p class="rd-text">${esc(t.answer)}</p>
      ${t.body?`<span>AI 反馈</span><p class="rd-text">${esc(t.body)}</p>`:''}</article>`).join('');
    const pending=r.turns.length && !r.turns.at(-1).body && !r.question;
    const ready=tutor.ready();
    const allowAI=!j.review || studied().length;
    const proxy=byId('ai-proxy').value.trim();
    const privacy=`<details class="rd-privacy"><summary>发送范围 · ${j.personal?'已含个性化背景':'仅阅读内容'}</summary>
      <p>点 AI 按钮时，会向 DeepSeek 发送${j.review?'本阶段已读短摘、相关讨论节选':'当前段落、相关问答'}及阅读目标。${proxy?'请求经过你设置的代理。':''}请勿输入真实客户或案件信息。</p>
      <label><input type="checkbox" id="rd-personal" ${j.personal?'checked':''}>使用以下背景</label><p class="rd-text">${esc(context)||'本段没有匹配的目标、习惯或笔记。'}</p></details>`;
    const hint=ready?'':`<p class="rd-hint">可直接记下回答。AI 陪读需到「长期目标 → AI 拆解设置」填写 DeepSeek Key。</p>`;
    return `<div class="rd-coach-top"><h3>${j.review?'阶段复盘':'对话精读'}</h3><small>${r.turns.length} 轮</small></div>
      ${r.body?`<article class="rd-guide"><b>${j.review?'AI 复盘':'AI 导读'}</b><p class="rd-text">${esc(r.body)}</p></article>`:''}
      ${history}
      <div id="rd-current">
      ${!pending?`<label for="rd-answer" id="rd-question">${esc(question)}</label>`:'<p class="rd-hint">已保留原话，可补充依据，或请 AI 反馈。</p>'}
      <textarea id="rd-answer" maxlength="4000" rows="4" placeholder="${pending?'可选，补充你的想法':'写下你的判断和依据…'}"></textarea>
      <div class="rd-actions">
      ${((!history && !r.body) || j.review) && ready && allowAI ? button('prompt',j.review?(r.body?'更新复盘':'AI 复盘与实战题'):'AI 导读提问',!r.draft && !r.body):''}
      ${ready && allowAI ? button('feedback',pending?'请 AI 反馈':'回答并追问',!!history || !!r.body || !!r.draft):''}
      ${button('note','只保存回答',!ready)}</div>
      <div class="rd-hint" id="rd-saved">${r.draft?'草稿已存本机':'回答原文保存在本机'}</div>
      ${hint}${privacy}</div>`;
  }

  function nextPosition() {
    for(let offset=0;offset<j.count;offset++) {
      const i=(j.pos+offset)%j.count;
      if(!j.records['p'+i]?.done)return i;
    }
    return -1;
  }
  function render(keepPosition=false) {
    const top=keepPosition?main.querySelector('.rd-paper')?.scrollTop:0;
    const mobileTop=keepPosition?main.scrollTop:0;
    dialog.classList.remove('rd-small');
    const r=record(), chunk=book.chunks[j.pos], nDone=done(j);
    const paused=j.review, last=j.pos+1===end();
    const nextUnread=paused?nextPosition():-1;
    const lines=chunk.text.split('\n');
    if(lines[0].replace(/^#{1,6}\s+/, '').trim()===chunk.label) lines.shift();
    const prose=lines.join('\n').trimStart();
    header(j.title,`第 ${day()+1} / ${days()} 天 · 每天 ${j.minutes} 分钟 · 已读 ${nDone} / ${j.count} 段`,true);
    context=tutor.context(STATE, source()+' '+j.objective);
    const controls=paused ?
      button('return','回到原文') + (nextUnread<0 ? button('close','完成精读',true) : button('resume','继续未读段落',true)) :
      button('prev','上一段',false,!j.pos) + (!last?button('pause','阶段复盘'):'')+button('next',last?'读完并复盘':'读完，下一段',true);
    main.innerHTML=`<progress max="${j.count}" value="${nDone}" aria-label="全书进度"></progress>
      <div class="rd-split"><section class="rd-page">
        <div class="rd-paper">
          <div class="rd-location">${paused?'阶段回顾':`第 ${j.pos+1} 段 · 本日 ${j.pos-start()+1} / ${end()-start()}${r.done?' · 已读':''}`}</div>
          ${paused?recap():`<h2>${esc(chunk.label)}</h2><div class="rd-original">${esc(prose)}</div>`}
        </div>
        <div class="rd-foot rd-actions">${controls}</div></section>
        <aside class="rd-coach">${discussion(r)}</aside></div>`;
    if(byId('rd-answer'))byId('rd-answer').value=r.draft;
    main.querySelector('.rd-paper').scrollTop=top||0;
    main.scrollTop=mobileTop;
    const coach=main.querySelector('.rd-coach');
    if (r.turns.length && coach.scrollHeight>coach.clientHeight) coach.scrollTop=coach.scrollHeight;
  }

  async function move(pos,review=false) {
    j.pos=pos; j.review=review;
    await persist();
    render();
  }
  async function respond(action) {
    const r=record(), answer=r.draft, approved=j.personal?context:'';
    const asking=action==='prompt';
    if(asking && answer.trim())throw new Error('已有草稿。请先保存这条回答，或直接选择「回答并追问」。');
    if(!asking && answer.trim()) {
      const question=byId('rd-question')?.textContent || '补充思考';
      r.turns.push({question,answer,body:'',date:todayStr()});
      r.draft=''; r.question='';
      await persist();
      render(true);
      if(action==='note'){notice('回答原文已保存到本机。');return;}
    } else if(!asking && (action==='note' || !r.turns.length || r.turns.at(-1).body)) {
      throw new Error('先写下你的回答。');
    }
    const mode=asking?(j.review?'review':'prompt'):'feedback';
    const text=source();
    if (!text) throw new Error('请先读完一段，再开始复盘。');
    controller=new AbortController();
    notice('正在等待 DeepSeek…');
    const cancel=document.createElement('button');
    cancel.type='button'; cancel.className='rd-button'; cancel.textContent='取消请求';
    cancel.onclick=()=>controller?.abort();
    status.appendChild(cancel);
    main.inert=true; tools.inert=true;
    try {
      const turns=mode==='review'?studied().flatMap(({r})=>r.turns) : r.turns;
      const reply=await tutor.ask({mode,text,objective:j.objective,context:approved,turns,signal:controller.signal});
      if (asking) r.body=reply.body;
      else r.turns.at(-1).body=reply.body;
      r.question=reply.question;
      await persist();
      render(true); notice();
    } finally {controller=null; main.inert=false;tools.inert=false;}
  }
  async function action(id,pos) {
    if (id==='backup'){backup();return;}
    if (id==='close' && dirty) {
      try {await flush();} catch(err) {
        if(!confirm(err.message+' 关闭会丢失未保存的修改，仍要关闭吗？')) return;
        dirty=false;
      }
    }
    await flush();
    switch(id) {
      case 'close': dialog.close(); importBook=null; main.replaceChildren(); book=j=null;return;
      case 'manage': return setup();
      case 'back': return render();
      case 'plan': return plan();
      case 'file': case 'restore': byId('rd-'+id).click();return;
      case 'start': {
        const title=byId('rd-name').value.trim();
        if(!title)throw new Error('请填写书名。');
        return replace({book:importBook, journal:{rev:j?.rev || 0,title,objective:byId('rd-goal').value.trim(),
          minutes:Number(byId('rd-time').value),count:importBook.chunks.length,pos:0,review:false,personal:true,records:{}}});
      }
      case 'jump': case 'stage':return move(pos,id==='stage');
      case 'return': return move(j.pos);
      case 'resume': return move(nextPosition());
      case 'prev': return move(j.pos-1);
      case 'pause': return move(j.pos,true);
      case 'next':
        if(record().draft.trim() && !confirm('草稿会保留在本段。现在标为读完并继续吗？'))return;
        record().done=true;
        return j.pos+1===end()?move(j.pos,true):move(j.pos+1);
      case 'feedback': case 'prompt': case 'note': return respond(id);
    }
  }
  function report(e) {
    notice(e.name==='AbortError'?'已取消。':e.message || '操作未完成，请重试。',true);
    if (dirty && j) {
      const save=document.createElement('button'); save.className='rd-button';
      save.textContent='导出当前备份'; save.onclick=backup;
      status.appendChild(save);
    }
  }
  async function run(fn) {
    if (busy)return;
    busy=true;
    notice();
    try {await fn();} catch(e){report(e);} finally {busy=false;}
  }
  open.onclick=()=>run(async()=>{
    dialog.classList.add('rd-small');
    header('本机精读','正在读取本机记录…');
    dialog.showModal();
    ({book,journal:j}=await local.read());
    if(j) render(); else setup();
  });
  dialog.addEventListener('cancel',e=>{
    e.preventDefault();
    if(controller)controller.abort(); else run(()=>action('close'));
  });
  dialog.onclick=e=>{
    const el=e.target.closest('[data-rd]');
    if(el)run(()=>action(el.dataset.rd,Number(el.dataset.pos)));
  };
  for(const id of ['rd-file','rd-restore']) {
    byId(id).onchange=e=>run(async()=>{
      const file=e.target.files[0]; e.target.value='';
      if(!file)return;
      main.inert=true;
      try {
        if(id==='rd-file') {
          const parsed=await window.readLocalBook(file,message=>notice(message));
          notice();preview(parsed);
        } else {
          if(file.size>128*1024*1024)throw new Error('备份超过 128 MB，请检查文件。');
          await replace(local.restore(await file.text(), j?.rev || 0));
        }
      } finally {main.inert=false;}
    });
  }
  dialog.oninput=e=>{
    if(e.target.id!=='rd-answer')return;
    record().draft=e.target.value;
    dirty=true;
    byId('rd-saved').textContent='正在保存…';
    clearTimeout(draftTimer);
    draftTimer=setTimeout(()=>{
      persist().then(()=>{
        if(!dirty && byId('rd-saved'))byId('rd-saved').textContent='草稿已存本机';
      }).catch(report);
    },180);
  };
  dialog.onchange=e=>{
    if(e.target.id==='rd-personal') {
      j.personal=e.target.checked;
      e.target.closest('details').querySelector('summary').textContent='发送范围 · '+(j.personal?'已含个性化背景':'仅阅读内容');
      persist().catch(report);
    }
  };
  document.addEventListener('visibilitychange',()=>{if(document.hidden && dirty)flush().catch(report);});
  window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
  local.read(false).then(result=>showSummary(result.journal)).catch(()=>{});
})();
