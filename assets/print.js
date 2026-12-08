(function () {
  'use strict';
  const K = window.App;
  const esc = K.escapeHtml;
  const WD = ['日', '月', '火', '水', '木', '金', '土'];
  const LIB = 'assets/vendor/pdfjs/pdf.min.mjs';
  const WORKER = 'assets/vendor/pdfjs/pdf.worker.min.mjs';
  const KEEP = 3;

  const P = { el: null, weeks: [], wi: 0, chunk: 3 * 1024 * 1024, cache: new Map(), lib: null, view: null };

  function ymd(s) { return new Date(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)); }
  function md(d) { return (d.getMonth() + 1) + '/' + d.getDate(); }
  function mb(n) { return (n / 1048576).toFixed(1) + 'MB'; }
  function todayKey() {
    const d = new Date();
    return '' + d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  }
  function weekHas(w, key) {
    const [a, b] = w.week.split('-');
    return a <= key && key <= b;
  }

  function titleOf(f) {
    const c = f.color ? 'カラー ' : '';
    if (f.kind === 'week') {
      const [a, b] = f.name.slice(0, 17).split('-');
      return `${c}1週間分（${md(ymd(a))}〜${md(ymd(b))}）`;
    }
    const d = ymd(f.name);
    return `${c}${md(d)}（${WD[d.getDay()]}）`;
  }

  function note(text) {
    P.el.innerHTML = `<h2>印刷</h2><p class="sub">${esc(text)}</p>`;
  }

  async function start(el) {
    P.el = el;
    let r;
    try {
      r = await K.get('list_prints');
    } catch (e) {
      note('読み込めませんでした: ' + e.message);
      return;
    }
    if (!r || !r.ok) {
      note(r && r.error === 'unknown_action' ? '印刷を使うには更新が必要です' : '読み込めませんでした: ' + K.errorText(r && r.error));
      return;
    }
    if (r.chunk > 0) P.chunk = r.chunk;
    P.weeks = (r.weeks || []).filter(w => /^\d{8}-\d{8}$/.test(w.week) && Array.isArray(w.files) && w.files.length);
    if (!P.weeks.length) {
      note('印刷できる問題がまだありません');
      return;
    }
    const cur = P.weeks.findIndex(w => weekHas(w, todayKey()));
    P.wi = cur >= 0 ? cur : 0;
    render();
  }

  function render() {
    const w = P.weeks[P.wi];
    const today = todayKey();
    const days = w.files.filter(f => f.kind === 'day' && !f.color && /^\d{8}\.pdf$/.test(f.name))
      .sort((a, b) => (a.name < b.name ? -1 : 1));
    const whole = w.files.find(f => f.kind === 'week' && !f.color);
    const cdays = w.files.filter(f => f.kind === 'day' && f.color).sort((a, b) => (a.name < b.name ? -1 : 1));
    const cwhole = w.files.find(f => f.kind === 'week' && f.color);
    const cset = new Set(cdays.map(f => f.name.slice(0, 8)));

    const tabs = P.weeks.length < 2 ? '' : `<div class="pr-weeks" role="tablist" aria-label="週">${P.weeks.map((x, i) =>
      `<button type="button" role="tab" class="pr-wk${i === P.wi ? ' on' : ''}" aria-selected="${i === P.wi}" data-wi="${i}">
        ${md(ymd(x.week.slice(0, 8)))}〜${weekHas(x, today) ? '<small>今週</small>' : ''}</button>`).join('')}</div>`;

    const dayBtns = days.map(f => {
      const d = ymd(f.name);
      const isToday = f.name.slice(0, 8) === today;
      const extra = isToday ? '今日' : d.getDay() === 6 ? '表紙つき' : '';
      const hasC = cset.has(f.name.slice(0, 8));
      return `<button type="button" class="pr-day${isToday ? ' today' : ''}" data-name="${esc(f.name)}"
        aria-label="${esc(titleOf(f))}の問題を開く${hasC ? '（ほかにカラーのページあり）' : ''}">
        <b>${WD[d.getDay()]}</b><span>${md(d)}</span><small>${extra}</small>${hasC ? '<i class="pr-cdot" aria-hidden="true"></i>' : ''}</button>`;
    }).join('');

    const cBtns = cdays.map(f => {
      const d = ymd(f.name);
      const isToday = f.name.slice(0, 8) === today;
      return `<button type="button" class="pr-day pr-c${isToday ? ' today' : ''}" data-name="${esc(f.name)}"
        aria-label="${esc(titleOf(f))}のページを開く">
        <b>${WD[d.getDay()]}</b><span>${md(d)}</span><small>${isToday ? '今日' : ''}</small></button>`;
    }).join('');
    const colorHtml = (cdays.length || cwhole) ? `
      <div class="pr-color">
        <div class="pr-ctitle">カラー印刷 <small>白黒のファイルには入っていないページです。カラーで印刷してください</small></div>
        ${cdays.length ? `<div class="pr-days">${cBtns}</div>` : ''}
        ${cwhole ? `<button type="button" class="ghost pr-all pr-c" data-name="${esc(cwhole.name)}">カラーの1週間分まとめて
          <small>${mb(cwhole.size)}</small></button>` : ''}
      </div>` : '';

    P.el.innerHTML = `
      <h2>印刷</h2>
      <p class="sub">問題の PDF をこの画面に出して、そこから印刷できます。</p>
      ${tabs}
      ${days.length ? `<div class="pr-days">${dayBtns}</div>` : '<p class="note">この週は1日ずつの PDF がありません。下の「1週間分」を使ってください。</p>'}
      ${whole ? `<button type="button" class="ghost pr-all" data-name="${esc(whole.name)}">1週間分まとめて
        <small>${mb(whole.size)}${whole.size > 5 * 1048576 ? '・読み込みに時間がかかります' : ''}</small></button>` : ''}
      ${colorHtml}`;

    P.el.querySelectorAll('.pr-wk').forEach(b => {
      b.onclick = () => { P.wi = +b.dataset.wi; render(); };
    });
    P.el.querySelectorAll('[data-name]').forEach(b => {
      b.onclick = () => {
        const f = w.files.find(x => x.name === b.dataset.name);
        if (f) openViewer(w, f);
      };
    });
  }

  function openViewer(w, f) {
    if (P.view) closeViewer();
    const title = titleOf(f);
    const v = { w: w, f: f, alive: true, blob: null, task: null, doc: null, io: null, urls: [], queue: [], busy: false };
    P.view = v;
    const root = document.createElement('div');
    root.className = 'pv';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', title + 'の問題');
    root.innerHTML = `
      <div class="pv-bar">
        <button type="button" class="pv-close">‹ 閉じる</button>
        <div class="pv-title">${esc(title)}<small class="pv-count"></small></div>
        <button type="button" class="primary pv-print" disabled>印刷</button>
      </div>
      <div class="pv-prog" aria-hidden="true"><i></i></div>
      <div class="pv-body"><div class="pv-msg" role="status">読み込み中…</div></div>`;
    document.body.appendChild(root);
    document.documentElement.classList.add('pv-open');
    v.root = root;
    v.body = root.querySelector('.pv-body');
    root.querySelector('.pv-close').onclick = closeByUser;
    root.querySelector('.pv-print').onclick = () => sharePdf(v);
    root.addEventListener('keydown', e => { if (e.key === 'Escape') closeByUser(); });
    history.pushState({ pv: 1 }, '');
    root.querySelector('.pv-close').focus();
    load(v);
  }

  function closeByUser() {
    if (history.state && history.state.pv) history.back();
    else closeViewer();
  }

  function closeViewer() {
    const v = P.view;
    if (!v) return;
    P.view = null;
    v.alive = false;
    if (v.io) v.io.disconnect();
    if (v.task) v.task.destroy();
    v.urls.forEach(u => URL.revokeObjectURL(u));
    v.root.remove();
    document.documentElement.classList.remove('pv-open');
  }

  window.addEventListener('popstate', () => { if (P.view) closeViewer(); });

  function setMsg(v, html, cls) {
    v.body.innerHTML = `<div class="pv-msg${cls ? ' ' + cls : ''}" role="status">${html}</div>`;
  }

  function progress(v, done, total) {
    const bar = v.root.querySelector('.pv-prog');
    const r = total ? Math.min(1, done / total) : 0;
    bar.firstElementChild.style.width = (r * 100).toFixed(1) + '%';
    bar.classList.toggle('done', r >= 1);
  }

  async function load(v) {
    const key = v.w.week + '/' + v.f.name;
    try {
      let blob = P.cache.get(key);
      if (!blob) {
        blob = await download(v);
        if (!blob) return;
        P.cache.set(key, blob);
        while (P.cache.size > KEEP) P.cache.delete(P.cache.keys().next().value);
      }
      if (!v.alive) return;
      v.blob = blob;
      progress(v, 1, 1);
      v.root.querySelector('.pv-print').disabled = false;
      await show(v);
    } catch (e) {
      if (!v.alive) return;
      progress(v, 0, 1);
      setMsg(v, `読み込めませんでした（${esc(e.message)}）<br><button type="button" class="ghost pv-retry">もう一度</button>`, 'err');
      v.body.querySelector('.pv-retry').onclick = () => { setMsg(v, '読み込み中…'); load(v); };
    }
  }

  function fromBase64(s) {
    const bin = atob(s || '');
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function download(v) {
    const parts = [];
    let offset = 0;
    let size = v.f.size || 0;
    progress(v, 0, size);
    setMsg(v, `読み込み中… <span class="pv-num">0 / ${mb(size)}</span>`);
    for (;;) {
      const r = await K.get('get_print', { week: v.w.week, name: v.f.name, offset: offset, length: P.chunk }, 90000);
      if (!v.alive) return null;
      if (!r || !r.ok) throw new Error(K.errorText(r && r.error));
      if (r.offset !== offset) throw new Error('受け取りに失敗しました');
      size = r.size;
      const bytes = fromBase64(r.data);
      if (!bytes.length) break;
      parts.push(bytes);
      offset += bytes.length;
      progress(v, offset, size);
      const num = v.body.querySelector('.pv-num');
      if (num) num.textContent = `${mb(offset)} / ${mb(size)}`;
      if (offset >= size) break;
    }
    if (offset !== size) throw new Error('途中で切れました');
    return new Blob(parts, { type: 'application/pdf' });
  }

  function lib() {
    if (!P.lib) {
      P.lib = import(new URL(LIB, document.baseURI).href).then(m => {
        m.GlobalWorkerOptions.workerSrc = new URL(WORKER, document.baseURI).href;
        return m;
      });
      P.lib.catch(() => { P.lib = null; });
    }
    return P.lib;
  }

  async function show(v) {
    setMsg(v, '表示の準備中…');
    const pdfjs = await lib();
    if (!v.alive) return;
    const data = new Uint8Array(await v.blob.arrayBuffer());
    v.task = pdfjs.getDocument({ data: data, isEvalSupported: false });
    v.doc = await v.task.promise;
    if (!v.alive) return;
    const first = (await v.doc.getPage(1)).getViewport({ scale: 1 });
    if (!v.alive) return;
    const n = v.doc.numPages;
    v.root.querySelector('.pv-count').textContent = `${n}ページ`;
    let html = '<p class="pv-hint">右上の「印刷」を押し、出てきたメニューの「プリント」を選ぶと印刷できます。</p>';
    for (let i = 1; i <= n; i++) {
      html += `<figure class="pv-page" data-n="${i}" style="aspect-ratio:${first.width} / ${first.height}">
        <span class="pv-no">${i} / ${n}</span></figure>`;
    }
    v.body.innerHTML = html;
    v.io = new IntersectionObserver(entries => {
      for (const e of entries) {
        if (e.isIntersecting) { v.io.unobserve(e.target); v.queue.push(e.target); }
      }
      pump(v);
    }, { root: v.body, rootMargin: '1200px 0px' });
    v.body.querySelectorAll('.pv-page').forEach(p => v.io.observe(p));
  }

  async function pump(v) {
    if (v.busy) return;
    v.busy = true;
    while (v.alive && v.queue.length) {
      const mid = window.innerHeight / 2;
      let bi = 0;
      let bd = Infinity;
      v.queue.forEach((el, i) => {
        const r = el.getBoundingClientRect();
        const d = Math.abs(r.top + r.height / 2 - mid);
        if (d < bd) { bd = d; bi = i; }
      });
      const el = v.queue.splice(bi, 1)[0];
      try {
        await renderPage(v, el);
      } catch (e) {
        if (v.alive) el.insertAdjacentHTML('beforeend', '<span class="pv-err">表示できませんでした</span>');
      }
    }
    v.busy = false;
  }

  async function renderPage(v, el) {
    const n = +el.dataset.n;
    const page = await v.doc.getPage(n);
    if (!v.alive) return;
    const base = page.getViewport({ scale: 1 });
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const px = Math.min(Math.max(el.clientWidth, 320) * dpr * 1.25, 2200);
    const vp = page.getViewport({ scale: px / base.width });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    await page.render({ canvas: canvas, viewport: vp }).promise;
    page.cleanup();
    const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.85));
    canvas.width = 0;
    canvas.height = 0;
    if (!v.alive || !blob) return;
    const url = URL.createObjectURL(blob);
    v.urls.push(url);
    const img = new Image();
    img.alt = `${n}ページ目`;
    img.src = url;
    el.style.aspectRatio = `${base.width} / ${base.height}`;
    el.prepend(img);
    el.classList.add('done');
  }

  function sharePdf(v) {
    if (!v.blob) return;
    const name = v.f.name;
    const file = new File([v.blob], name, { type: 'application/pdf' });
    const touch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    if (touch && navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file] }).catch(e => {
        if (!e || e.name !== 'AbortError') saveFile(v.blob, name);
      });
      return;
    }
    const url = URL.createObjectURL(v.blob);
    const win = window.open(url, '_blank');
    if (!win) saveFile(v.blob, name);
    setTimeout(() => URL.revokeObjectURL(url), 120000);
  }

  function saveFile(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 120000);
  }

  window.Prints = { start: start };
})();
