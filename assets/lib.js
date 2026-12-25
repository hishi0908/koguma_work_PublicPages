(function () {
  'use strict';

  const A = window.App;
  if (!A || !A.conn) return;
  if (!document.getElementById('tsz')) {
    if (sessionStorage.getItem('ps1_rl') !== '1') {
      sessionStorage.setItem('ps1_rl', '1');
      fetch(location.pathname, { cache: 'reload' }).catch(() => {}).then(() => location.reload());
    }
    return;
  }
  sessionStorage.removeItem('ps1_rl');
  const $ = s => document.querySelector(s);
  const esc = A.escapeHtml;
  const TITLE = '今日のプリント';
  document.title = TITLE;
  $('#ttl').textContent = TITLE;
  const appTitle = document.querySelector('meta[name="apple-mobile-web-app-title"]');
  if (appTitle) appTitle.content = 'プリント';

  const STORE = 'ps1';
  const CACHE_NAME = 'lib1';
  const PER_ANS_SHEET = 6;
  const PRINTED_DAYS = 60;
  let cache = null, LIB = null, CAT = null, HIST = {}, thumbBlob = null;
  let C = [], byId = {}, B = [], P = [], LV = {};

  const todayIso = () => A.iso(new Date());
  const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return A.iso(d); };

  async function openCache() {
    try { if (window.caches) cache = await caches.open(CACHE_NAME); } catch (e) { cache = null; }
  }
  const ckey = k => new URL('_lib/' + encodeURIComponent(k), location.href).href;
  async function cget(k) {
    if (!cache) return null;
    try { const r = await cache.match(ckey(k)); return r ? new Uint8Array(await r.arrayBuffer()) : null; } catch (e) { return null; }
  }
  function cput(k, bytes) {
    if (!cache) return;
    cache.put(ckey(k), new Response(bytes)).catch(() => {});
  }
  async function cclean(keep) {
    if (!cache) return;
    try {
      for (const req of await cache.keys()) {
        const name = decodeURIComponent(new URL(req.url).pathname.split('/_lib/')[1] || '').split('/')[0];
        if (!keep.has(name)) await cache.delete(req);
      }
    } catch (e) { }
  }

  function b64(s) {
    const bin = atob(s), u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }
  async function call(action, params, ms) {
    let r;
    for (let k = 0; ; k++) {
      try { r = await A.get(action, params, ms); break; } catch (e) {
        if (k >= 3) throw e;
        await new Promise(ok => setTimeout(ok, 1500 * (k + 1)));
      }
    }
    if (!r || !r.ok) throw new Error(A.errorText(r && r.error));
    return r;
  }
  async function pool(list, n, fn) {
    let i = 0;
    const work = async () => { while (i < list.length) { const k = i++; await fn(list[k], k); } };
    await Promise.all(Array.from({ length: Math.min(n, list.length) }, work));
  }

  async function fetchRanges(name, ranges) {
    const out = new Array(ranges.length), need = [];
    await Promise.all(ranges.map(async (r, i) => {
      const c = await cget(name + '/' + r[0] + '-' + r[1]);
      if (c) out[i] = c; else need.push(i);
    }));
    const groups = [];
    let g = [], size = 0;
    for (const i of need) {
      const l = ranges[i][1];
      if (g.length && (size + l > LIB.chunk || g.length >= 50)) { groups.push(g); g = []; size = 0; }
      g.push(i); size += l;
    }
    if (g.length) groups.push(g);
    await pool(groups, 4, async grp => {
      const r = await call('get_library', { name: name, ranges: grp.map(i => ranges[i][0] + ':' + ranges[i][1]).join(',') }, 90000);
      grp.forEach((i, j) => { out[i] = b64(r.data[j]); cput(name + '/' + ranges[i][0] + '-' + ranges[i][1], out[i]); });
    });
    return out;
  }

  async function fetchWhole(name, onProgress) {
    const hit = await cget(name + '/all');
    if (hit) return hit;
    const size = LIB.files[name];
    if (!size) throw new Error('教材データが見つかりません');
    const parts = [];
    for (let o = 0; o < size; o += LIB.chunk) parts.push([o, Math.min(LIB.chunk, size - o)]);
    const got = new Array(parts.length);
    let done = 0;
    await pool(parts, 3, async (p, k) => {
      const r = await call('get_library', { name: name, ranges: p[0] + ':' + p[1] }, 90000);
      got[k] = b64(r.data[0]);
      done += p[1];
      if (onProgress) onProgress(done / size);
    });
    const all = new Uint8Array(size);
    let at = 0;
    for (const u of got) { all.set(u, at); at += u.length; }
    cput(name + '/all', all);
    return all;
  }

  const hiMemo = new Map();
  async function hiMany(ids) {
    const byFile = new Map();
    for (const id of ids) {
      if (hiMemo.has(id)) continue;
      const c = byId[id], f = B[c.b].file;
      if (!byFile.has(f)) byFile.set(f, []);
      byFile.get(f).push(c);
    }
    const jobs = [];
    for (const [file, list] of byFile) {
      const ranges = [];
      for (const c of list) { c.p.forEach(r => ranges.push(r)); if (c.a) ranges.push(c.a); }
      const p = fetchRanges(file, ranges).then(bytes => {
        let k = 0;
        const res = {};
        for (const c of list) {
          const pages = c.p.map(() => bytes[k++]);
          res[c.id] = { p: pages, a: c.a ? bytes[k++] : null };
        }
        return res;
      });
      for (const c of list) hiMemo.set(c.id, p.then(res => res[c.id]));
      jobs.push(p);
    }
    for (const id of ids) {
      const p = hiMemo.get(id);
      p.catch(() => hiMemo.delete(id));
    }
    await Promise.all(jobs);
    const out = {};
    for (const id of ids) out[id] = await hiMemo.get(id);
    return out;
  }

  const thumbUrls = new Map();
  function thumb(c) {
    if (!thumbUrls.has(c.id)) thumbUrls.set(c.id, URL.createObjectURL(thumbBlob.slice(c.t[0], c.t[0] + c.t[1], 'image/jpeg')));
    return thumbUrls.get(c.id);
  }
  const mime = c => c.pt === 'png' ? 'image/png' : 'image/jpeg';

  function progress(msg, frac, sub) {
    $('#ld-msg').textContent = msg;
    $('#ld-bar').style.width = Math.round((frac || 0) * 100) + '%';
    $('#ld-sub').textContent = sub || '';
  }

  async function boot() {
    $('#ld-retry').hidden = true;
    progress('読み込み中…', 0.03);
    await openCache();
    const [lst, hist] = await Promise.all([
      call('list_library'),
      call('get_history').catch(() => null),
    ]);
    if (!lst.catalog) throw new Error('教材データがまだありません');
    LIB = { files: lst.files || {}, chunk: lst.chunk || 3000000 };
    HIST = (hist && hist.history) || {};
    progress('教材の一覧を読み込み中…', 0.08);
    CAT = JSON.parse(new TextDecoder().decode(await fetchWhole(lst.catalog)));
    const cached = await cget(CAT.thumbs + '/all');
    const mb = ((LIB.files[CAT.thumbs] || 0) / 1e6).toFixed(1);
    progress('ページの絵を読み込み中…', 0.12, cached ? '' : `初めて開いた時だけ時間がかかります（約${mb}MB。次からはすぐに開きます）`);
    const tb = await fetchWhole(CAT.thumbs, f => progress('ページの絵を読み込み中… ' + Math.round(f * 100) + '%', 0.12 + 0.86 * f, `初めて開いた時だけ時間がかかります（約${mb}MB。次からはすぐに開きます）`));
    thumbBlob = new Blob([tb]);
    cclean(new Set([lst.catalog, CAT.thumbs].concat(CAT.books.map(b => b.file))));
    setup();
  }

  function start() {
    boot().catch(e => {
      const at = ($('#ld-msg').textContent || '').replace(/[…\s\d%]+$/, '');
      progress('読み込めませんでした', 0, String(e && e.message || e) + (at ? '（' + at + '）' : ''));
      $('#ld-retry').hidden = false;
    });
  }
  $('#ld-retry').onclick = start;

  const SPLIT = 'ps1_split', bd = $('#build'), sp = $('#split');
  function setSplit(f) {
    f = Math.min(0.8, Math.max(0.2, f || 0.5));
    bd.style.setProperty('--lw', f.toFixed(3));
    return f;
  }
  let split = setSplit(parseFloat(localStorage.getItem(SPLIT)));
  sp.addEventListener('pointerdown', e => {
    e.preventDefault();
    sp.setPointerCapture(e.pointerId);
    sp.classList.add('on');
    const box = bd.getBoundingClientRect();
    const sw = $('#side').getBoundingClientRect().width;
    const mv = ev => { split = setSplit((ev.clientX - box.left - sw) / (box.width - sw)); };
    const up = () => {
      sp.removeEventListener('pointermove', mv);
      sp.removeEventListener('pointerup', up);
      sp.removeEventListener('pointercancel', up);
      sp.classList.remove('on');
      try { localStorage.setItem(SPLIT, String(split)); } catch (err) { }
    };
    sp.addEventListener('pointermove', mv);
    sp.addEventListener('pointerup', up);
    sp.addEventListener('pointercancel', up);
  });
  sp.addEventListener('dblclick', () => {
    split = setSplit(0.5);
    try { localStorage.removeItem(SPLIT); } catch (err) { }
  });
  sp.addEventListener('keydown', e => {
    const d = e.key === 'ArrowLeft' ? -0.05 : e.key === 'ArrowRight' ? 0.05 : 0;
    if (!d) return;
    e.preventDefault();
    split = setSplit(split + d);
    try { localStorage.setItem(SPLIT, String(split)); } catch (err) { }
  });
  start();

  const hist = c => HIST[c.hk] || [];
  const doneN = c => hist(c).length;
  const okN = c => hist(c).filter(h => h[1] === '○').length;
  const pubOf = c => P[B[c.b].pub] || {};
  function short(c) {
    const b = B[c.b], p = pubOf(c);
    if (p.unit === 'problem') return `${p.name} ${b.title} 問${c.n}`;
    return `${b.no != null ? b.no + ' ' : ''}${b.title} p${c.n}`;
  }
  function long(c) {
    const b = B[c.b], p = pubOf(c);
    if (p.unit === 'problem') return `${p.name} ${b.title}　問題${c.n}`;
    return `${p.name} ${b.no != null ? b.no + ' ' : ''}${b.title}　${c.n}ページ`;
  }
  const lvShort = c => String((LV[c.lv] || {}).label || '').replace(/（.*）/, '');

  const S = { day: '', items: [], ans: {}, printed: {} };
  const save = () => { try { localStorage.setItem(STORE, JSON.stringify(S)); } catch (e) { } };
  const ansOn = id => !!byId[id].a && S.ans[id] !== false;
  let F = { pub: -1, area: 'すべて', books: new Set(), ages: new Set(), lv: '', q: '', ans: false, nw: false }, shown = 60, cur = null, showAns = false, viewSeq = 0;

  function setup() {
    B = CAT.books; P = CAT.pubs;
    for (const l of CAT.levels) l.label = String(l.label).replace('やさしめ', '易しめ').replace('中くらい', '普通');
    LV = Object.fromEntries(CAT.levels.map(l => [l.key, l]));
    C = CAT.items.slice().sort((a, b) => a.b - b.b || a.n - b.n);
    byId = Object.fromEntries(C.map(c => [c.id, c]));
    try { Object.assign(S, JSON.parse(localStorage.getItem(STORE) || 'null') || {}); } catch (e) { }
    S.items = (S.items || []).filter(id => byId[id]);
    const old = daysAgo(PRINTED_DAYS);
    for (const k of Object.keys(S.printed || {})) if (S.printed[k] < old) delete S.printed[k];

    $('#loading').hidden = true;
    pubChips(); areaChips();
    F.books = new Set(B.map((b, i) => i));
    AGES = [...new Set(B.map(b => b.age).filter(Boolean))].sort();
    F.ages = new Set(AGES);
    ageBoxes();
    if (matchMedia('(max-width:860px)').matches) $('#bk').open = false;
    bookList();
    $('#f-lv').innerHTML = '<option value="">難しさ: すべて</option>' +
      CAT.levels.map(l => `<option value="${esc(l.key)}">${esc((P[l.pub] || {}).name + ' ' + l.label)}</option>`).join('');
    const d = new Date();
    $('#day').value = A.iso(d);
    $('#dayw').textContent = wd();
    if (S.day !== todayIso() || !S.items.length) {
      S.day = todayIso();
      S.ans = {};
      autoPick(Number(document.querySelector('[name=qn]:checked').value), true);
    }
    renderGrid(); renderSet(); renderList();
    tab('build');
    show(S.items[0] || C[0].id, true);
    if (window.Sortable) {
      new Sortable($('#grid'), { group: { name: 'p', pull: 'clone', put: false }, sort: false, delay: 150, delayOnTouchOnly: true, animation: 120 });
      new Sortable($('#set'), {
        group: { name: 'p', pull: false, put: true }, animation: 150, delay: 120, delayOnTouchOnly: true,
        onAdd: ev => { const id = ev.item.dataset.id, at = ev.newIndex; ev.item.remove(); add(id, at); },
        onUpdate: () => { S.items = [...$('#set').children].map(li => li.dataset.id); renderSet(); },
      });
    }
  }

  function pubChips() {
    const el = $('#f-pub');
    const list = [{ i: -1, n: 'すべて' }].concat(P.map((p, i) => ({ i: i, n: p.name })));
    el.innerHTML = list.map(x => `<button class="chip" aria-pressed="${F.pub === x.i}" data-v="${x.i}">${esc(x.n)}</button>`).join('');
    el.onclick = e => { const b = e.target.closest('button'); if (!b) return; F.pub = Number(b.dataset.v); shown = 60; pubChips(); bookList(); renderGrid(); };
  }
  function bookList() {
    const cnt = new Array(B.length).fill(0);
    for (const c of C) cnt[c.b]++;
    const idx = B.map((b, i) => i).filter(i => (F.pub < 0 || B[i].pub === F.pub) && (!B[i].age || F.ages.has(B[i].age)));
    const on = idx.filter(i => F.books.has(i)).length;
    $('#bk-n').textContent = on === idx.length ? `全部（${idx.length}冊）` : `${on} / ${idx.length}冊`;
    let html = '', lastPub = null;
    for (const i of idx) {
      const b = B[i];
      if (b.pub !== lastPub) { html += `<div class="bk-pub">${esc((P[b.pub] || {}).name || '')}</div>`; lastPub = b.pub; }
      html += `<div class="bk-row"><label><input type="checkbox" data-i="${i}"${F.books.has(i) ? ' checked' : ''}><span>${esc((b.no != null ? b.no + ' ' : '') + b.title)}</span><small class="age">${esc(b.age || '')}</small><small>${cnt[i]}</small></label><button class="only" data-i="${i}" title="この教材だけ">これだけ</button></div>`;
    }
    $('#books').innerHTML = html;
  }
  const booksChanged = () => { shown = 60; bookList(); renderGrid(); };
  $('#books').addEventListener('change', e => {
    const i = Number(e.target.dataset.i);
    if (e.target.checked) F.books.add(i); else F.books.delete(i);
    booksChanged();
  });
  $('#books').addEventListener('click', e => {
    const b = e.target.closest('button.only'); if (!b) return;
    F.books = new Set([Number(b.dataset.i)]);
    booksChanged();
  });
  $('#bk-all').onclick = () => { B.forEach((b, i) => { if (F.pub < 0 || b.pub === F.pub) F.books.add(i); }); booksChanged(); };
  $('#bk-none').onclick = () => { B.forEach((b, i) => { if (F.pub < 0 || b.pub === F.pub) F.books.delete(i); }); booksChanged(); };

  let AGES = [];
  function ageBoxes() {
    $('#f-age').innerHTML = '<span class="sl">対象</span>' + AGES.map(a => `<label class="tg"><input type="checkbox" data-a="${esc(a)}"${F.ages.has(a) ? ' checked' : ''}>${esc(a)}</label>`).join('');
  }
  $('#f-age').addEventListener('change', e => {
    const a = e.target.dataset.a; if (!a) return;
    if (e.target.checked) F.ages.add(a); else F.ages.delete(a);
    shown = 60; bookList(); renderGrid();
  });

  const TSZ = 'ps1_tsz';
  function setTsz(v) {
    v = Math.min(260, Math.max(80, Number(v) || 100));
    $('#grid').style.setProperty('--tw', v + 'px');
    $('#tsz').value = v;
    return v;
  }
  setTsz(localStorage.getItem(TSZ));
  $('#tsz').addEventListener('input', e => {
    const v = setTsz(e.target.value);
    try { localStorage.setItem(TSZ, String(v)); } catch (err) { }
  });

  function areaChips() {
    const el = $('#f-area');
    const used = new Set(C.map(c => c.ar));
    const list = ['すべて'].concat(CAT.areas.filter(a => used.has(a)));
    el.innerHTML = list.map(v => `<button class="chip" aria-pressed="${F.area === v}" data-v="${esc(v)}">${esc(v)}</button>`).join('');
    el.onclick = e => { const b = e.target.closest('button'); if (!b) return; F.area = b.dataset.v; shown = 60; areaChips(); renderGrid(); };
  }

  function filtered() {
    const q = F.q.trim();
    return C.filter(c => (F.pub < 0 || B[c.b].pub === F.pub) && (F.area === 'すべて' || c.ar === F.area)
      && F.books.has(c.b) && (!B[c.b].age || F.ages.has(B[c.b].age)) && (!F.lv || c.lv === F.lv) && (!F.ans || c.a) && (!F.nw || !doneN(c))
      && (!q || (B[c.b].title + c.gn + c.rd).includes(q)));
  }
  function badges(c, full) {
    const d = doneN(c), o = okN(c);
    return `<span class="b p${B[c.b].pub}">${esc(lvShort(c))}</span>${full ? `<span class="b">${esc(c.ar)}</span>` : ''}<span class="b">${esc(c.gn)}</span>` +
      (c.a ? '' : '<span class="b">答えなし</span>') +
      (full ? (d ? '<span class="b ok">実施済み</span>' : '<span class="b">未実施</span>') : '') +
      (c.co ? '<span class="b">カラー</span>' : '') +
      (S.printed[c.id] ? `<span class="b">印刷 ${esc(A.mmdd(S.printed[c.id]))}</span>` : '');
  }
  function card(c) {
    const inSet = S.items.includes(c.id);
    return `<div class="pc${inSet ? ' in' : ''}${c.id === cur ? ' cur' : ''}" tabindex="0" data-id="${esc(c.id)}" title="${esc(c.rd)}">
      <img src="${thumb(c)}" alt="" loading="lazy">
      <button class="add" aria-label="セットに入れる">${inSet ? '✓' : '+'}</button>
      <div class="nm" title="${esc(short(c) + '　' + lvShort(c))}"><span>${esc(short(c).replace(/ (p|問)\d+$/, ''))}</span><div class="pg"><em>${esc((short(c).match(/(p|問)\d+$/) || [''])[0])}</em><i class="lv p${B[c.b].pub}">${esc(lvShort(c).slice(0, 2))}</i></div></div></div>`;
  }
  function renderGrid() {
    const list = filtered();
    $('#cnt').textContent = `${list.length}ページ（全${C.length}ページ）`;
    $('#grid').innerHTML = list.slice(0, shown).map(card).join('');
    $('#more').hidden = list.length <= shown;
  }
  const radio = n => document.querySelector(`[name=${n}]:checked`).value === 'on';
  function plan(items, am, ra) {
    items = items || S.items;
    if (am == null) am = radio('am');
    if (ra == null) ra = radio('ra');
    const ans = am ? items.filter(ansOn) : [];
    const reads = ra ? items.filter(id => pubOf(byId[id]).read && (byId[id].rd || byId[id].mm)) : [];
    const probPages = items.reduce((n, id) => n + byId[id].p.length, 0);
    return { ans: ans, reads: reads, probPages: probPages, ansSheets: Math.ceil(ans.length / PER_ANS_SHEET) };
  }
  function renderSet() {
    $('#set').innerHTML = S.items.map((id, i) => {
      const c = byId[id];
      return `<li class="sc${id === cur ? ' cur' : ''}" data-id="${esc(id)}" title="${esc(c.gn)}・${esc(lvShort(c))}"><span class="no">${i + 1}</span><img src="${thumb(c)}" alt="">
        <span class="nm">${esc(short(c))}</span>
        <span class="ac"><button class="ib ${c.a ? (ansOn(id) ? 'on' : 'off') : ''}" data-a="ans" ${c.a ? '' : 'disabled'} aria-label="答え">答え</button><button class="ib" data-a="rm" aria-label="外す">✕</button></span></li>`;
    }).join('');
    const pl = plan();
    const hasRead = S.items.some(id => pubOf(byId[id]).read);
    $('#ra-seg').hidden = !hasRead;
    const readSheet = pl.reads.length ? 1 : 0;
    $('#sum').innerHTML = `<b>${S.items.length}</b>ページ ＋ 答え ${pl.ansSheets}枚${readSheet ? ' ＋ 読み上げ文' : ''}<br><small>（A4で${readSheet ? '約' : ''} ${pl.probPages + pl.ansSheets + readSheet}枚）</small>`;
    for (const el of document.querySelectorAll('#grid .pc')) {
      const on = S.items.includes(el.dataset.id);
      el.classList.toggle('in', on);
      el.querySelector('.add').textContent = on ? '✓' : '+';
    }
    $('#go').disabled = !S.items.length;
    renderView();
    save();
  }
  function add(id, at) {
    if (S.items.includes(id)) return A.toast('既にセットに入っています', '', 2500);
    if (at == null) S.items.push(id); else S.items.splice(at, 0, id);
    renderSet();
  }
  function toggle(id) {
    if (S.items.includes(id)) { S.items = S.items.filter(x => x !== id); renderSet(); } else add(id);
  }

  function autoPick(n, quiet) {
    const recentFrom = daysAgo(35), byHk = {};
    for (const c of C) byHk[c.hk] = c;
    const dfs = [];
    for (const [hk, hs] of Object.entries(HIST)) {
      const c = byHk[hk];
      if (c && c.df != null && hs.some(h => h[0] >= recentFrom)) dfs.push(c.df);
    }
    const target = dfs.length ? dfs.reduce((s, x) => s + x, 0) / dfs.length : 0.4;
    const weight = c => Math.exp(-Math.pow(((c.df == null ? target : c.df) - target) / 0.12, 2));
    const order = list => list.map(c => ({ c: c, k: Math.random() * weight(c) })).sort((a, b) => b.k - a.k).map(x => x.c);
    const ok = c => c.a && !B[c.b].off;
    const pools = [
      C.filter(c => ok(c) && !doneN(c) && !S.printed[c.id]),
      C.filter(c => ok(c) && !S.printed[c.id]),
      C.filter(ok),
    ];
    const pick = [], used = new Set(), readMax = Math.ceil(n / 3);
    let reads = 0;
    for (const pl of pools) {
      for (const c of order(pl)) {
        if (pick.length >= n) break;
        if (pick.includes(c.id) || used.has(c.gn)) continue;
        if (pubOf(c).read && reads >= readMax) continue;
        if (pubOf(c).read) reads++;
        used.add(c.gn); pick.push(c.id);
      }
      if (pick.length >= n) break;
    }
    S.items = pick;
    S.ans = {};
    if (!quiet) A.toast('未実施のページから選び直しました', 'ok', 3000);
  }
  $('#auto').onclick = () => { autoPick(Number(document.querySelector('[name=qn]:checked').value)); renderSet(); renderGrid(); show(S.items[0]); };
  for (const r of document.querySelectorAll('[name=qn]')) r.onchange = () => $('#auto').click();

  $('#grid').addEventListener('click', e => {
    const p = e.target.closest('.pc'); if (!p) return;
    if (e.target.closest('.add')) toggle(p.dataset.id); else show(p.dataset.id);
  });
  $('#grid').addEventListener('keydown', e => {
    const p = e.target.closest('.pc');
    if (p && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); show(p.dataset.id); }
  });

  function show(id, still) {
    if (!id) return;
    cur = id;
    renderView();
    if (!still && matchMedia('(max-width:860px)').matches && !$('#build').hidden) $('#view').scrollIntoView({ block: 'start' });
    for (const el of document.querySelectorAll('.pc,.sc')) el.classList.toggle('cur', el.dataset.id === id);
  }
  const viewUrls = [];
  function renderView() {
    if (!cur || !byId[cur]) return;
    const c = byId[cur], inSet = S.items.includes(cur), seq = ++viewSeq;
    $('#vtitle').textContent = long(c);
    $('#vmeta').innerHTML = `<div class="mt">${badges(c, true)}</div>${esc(c.rd)}${c.mm ? '\n' + esc(c.mm) : ''}`;
    const vi = $('#vimg'), va = $('#vans');
    if (vi.dataset.id !== cur) { vi.dataset.id = cur; vi.src = thumb(c); vi.classList.add('lo'); va.removeAttribute('src'); va.dataset.id = ''; }
    va.hidden = !(showAns && c.a);
    fitView();
    $('#vansb').disabled = !c.a;
    $('#vansb').setAttribute('aria-pressed', String(showAns && !!c.a));
    $('#vadd').textContent = inSet ? `セットから外す（${S.items.indexOf(cur) + 1}番目）` : 'セットに入れる';
    $('#vadd').classList.toggle('in', inSet);
    hiMany([cur]).then(h => {
      if (seq !== viewSeq) return;
      const x = h[cur];
      while (viewUrls.length > 6) URL.revokeObjectURL(viewUrls.shift());
      if (vi.dataset.id === cur && vi.classList.contains('lo')) {
        const u = URL.createObjectURL(new Blob([x.p[0]], { type: mime(c) }));
        viewUrls.push(u); vi.src = u; vi.classList.remove('lo');
      }
      if (!va.hidden && x.a && va.dataset.id !== cur) {
        const u = URL.createObjectURL(new Blob([x.a], { type: 'image/jpeg' }));
        viewUrls.push(u); va.src = u; va.dataset.id = cur;
      }
    }).catch(() => {});
  }
  const visible = () => { const l = filtered().map(c => c.id); return l.includes(cur) ? l : S.items.includes(cur) ? S.items : l; };
  const step = d => {
    const l = visible(), i = l.indexOf(cur); if (!l.length) return;
    show(l[(i + d + l.length) % l.length]);
    const el = document.querySelector('.pc.cur,.sc.cur'); if (el) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  $('#prev').onclick = () => step(-1);
  $('#next').onclick = () => step(1);
  $('#vadd').onclick = () => toggle(cur);
  $('#vansb').onclick = () => { showAns = !showAns; renderView(); };
  function fitView() {
    const box = $('#vbox'), vi = $('#vimg'), va = $('#vans');
    const wide = matchMedia('(min-width:861px)').matches, view = $('#view');
    const W = box.clientWidth, H = wide ? view.clientHeight - $('.vbar').offsetHeight - 150 - 30 : box.clientHeight - 8, two = !va.hidden && va.naturalWidth, pad = 24, gap = 10;
    const put = (im, w, h) => {
      if (!im.naturalWidth || w <= pad || h <= pad) return;
      const s = Math.min((w - pad) / im.naturalWidth, (h - pad) / im.naturalHeight);
      im.style.width = Math.floor(im.naturalWidth * s + pad) + 'px';
      im.style.height = Math.floor(im.naturalHeight * s + pad) + 'px';
    };
    if (two) { put(vi, (W - gap) * 0.66, H); put(va, (W - gap) * 0.34, H * 0.6); } else put(vi, W, H);
    const nt = wide ? Math.round($('.vbar').offsetHeight + 8 + H / 2) + 'px' : '';
    $('#prev').style.top = nt; $('#next').style.top = nt;
  }
  $('#vimg').addEventListener('load', fitView);
  $('#vans').addEventListener('load', fitView);
  if (window.ResizeObserver) { const ro = new ResizeObserver(fitView); ro.observe($('#view')); ro.observe($('#vbox')); } else window.addEventListener('resize', fitView);
  document.addEventListener('keydown', e => {
    if (!$('#done').hidden || !$('#busy').hidden || $('#build').hidden || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'ArrowRight') step(1);
  });
  $('#set').addEventListener('click', e => {
    const sc = e.target.closest('.sc'); if (!sc) return;
    const id = sc.dataset.id, b = e.target.closest('button');
    if (!b) return show(id);
    if (b.dataset.a === 'rm') S.items = S.items.filter(x => x !== id); else S.ans[id] = !ansOn(id);
    renderSet();
  });
  $('#set').addEventListener('wheel', e => {
    const el = e.currentTarget;
    if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    e.preventDefault();
    el.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 30 : 1);
  }, { passive: false });
  $('#more').onclick = () => { shown += 60; renderGrid(); };
  $('#f-lv').onchange = e => { F.lv = e.target.value; shown = 60; renderGrid(); };
  $('#f-q').oninput = e => { F.q = e.target.value; shown = 60; renderGrid(); };
  $('#f-ans').onchange = e => { F.ans = e.target.checked; renderGrid(); };
  $('#f-new').onchange = e => { F.nw = e.target.checked; renderGrid(); };
  for (const r of document.querySelectorAll('[name=am],[name=ra]')) r.onchange = renderSet;
  $('#clear').onclick = () => { S.items = []; renderSet(); };

  function wd() {
    const [y, m, d] = ($('#day').value || '').split('-').map(Number);
    if (!y) return '';
    return `${m}月${d}日（${'日月火水木金土'[new Date(y, m - 1, d).getDay()]}）`;
  }
  $('#day').onchange = () => { $('#dayw').textContent = wd(); };

  const MM = 150 / 25.4, PT = 72 / 25.4, FONT = '-apple-system,"Hiragino Sans","Hiragino Maru Gothic ProN","Yu Gothic","Meiryo","Noto Sans JP",sans-serif';
  function canvasA4() {
    const c = document.createElement('canvas');
    c.width = Math.round(210 * MM); c.height = Math.round(297 * MM);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#000'; g.strokeStyle = '#000';
    return [c, g];
  }
  function fit(g, im, x, y, w, h) {
    const r = Math.min(w / im.width, h / im.height), dw = im.width * r, dh = im.height * r;
    g.drawImage(im, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  }
  function sheetHeader(g, c, text) {
    const m = 10 * MM;
    g.font = `700 ${4.2 * MM}px ${FONT}`; g.textBaseline = 'alphabetic';
    g.fillText(text, m, m + 4 * MM);
    g.lineWidth = 0.3 * MM; g.beginPath(); g.moveTo(m, m + 6.5 * MM); g.lineTo(c.width - m, m + 6.5 * MM); g.stroke();
    return m + 9 * MM;
  }
  function wrap(g, text, w) {
    const out = [];
    let line = '';
    for (const ch of String(text)) {
      if (ch === '\n') { out.push(line); line = ''; continue; }
      if (g.measureText(line + ch).width > w && line) { out.push(line); line = ch; } else line += ch;
    }
    if (line) out.push(line);
    return out;
  }
  const toJpeg = c => new Promise((ok, ng) => c.toBlob(b => b ? b.arrayBuffer().then(x => ok(new Uint8Array(x))) : ng(new Error('画像を作れませんでした')), 'image/jpeg', 0.88));
  const toPng = c => new Promise((ok, ng) => c.toBlob(b => b ? b.arrayBuffer().then(x => ok(new Uint8Array(x))) : ng(new Error('画像を作れませんでした')), 'image/png'));
  async function bitmap(bytes, type) {
    const blob = new Blob([bytes], { type: type });
    if (window.createImageBitmap) return createImageBitmap(blob);
    const u = URL.createObjectURL(blob);
    try {
      return await new Promise((ok, ng) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ng(new Error('画像を読めませんでした')); i.src = u; });
    } finally { setTimeout(() => URL.revokeObjectURL(u), 1000); }
  }
  async function labelPng(text) {
    const c = document.createElement('canvas'), g = c.getContext('2d'), px = 28;
    g.font = `500 ${px}px ${FONT}`;
    c.width = Math.ceil(g.measureText(text).width) + 8; c.height = Math.round(px * 1.4);
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#333'; g.font = `500 ${px}px ${FONT}`; g.textBaseline = 'middle';
    g.fillText(text, 4, c.height / 2);
    return { bytes: await toPng(c), w: c.width, h: c.height };
  }

  async function buildPdf(onStep, items, am, ra) {
    const pl = plan(items, am, ra), day = wd(), lib = window.PDFLib, pv = [];
    if (!lib) throw new Error('PDFの部品が読み込めませんでした。ページを開き直してください');
    onStep('ページを受け取っています…', 0.05);
    const hi = await hiMany(items.slice());
    const pdf = await lib.PDFDocument.create();
    const total = pl.probPages + pl.ansSheets + (pl.reads.length ? 1 : 0);
    let made = 0;
    const tick = () => onStep(`PDFを作っています… ${++made}/${total}枚`, 0.1 + 0.85 * Math.min(1, made / total));
    for (const [i, id] of items.entries()) {
      const c = byId[id], h = hi[id];
      for (const [j, bytes] of h.p.entries()) {
        const img = c.pt === 'png' ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
        const land = img.width > img.height, W = land ? 842 : 595, H = land ? 595 : 842;
        const page = pdf.addPage([W, H]);
        const m = 10 * PT, top = 14 * PT;
        const r = Math.min((W - 2 * m) / img.width, (H - m - top) / img.height), dw = img.width * r, dh = img.height * r;
        page.drawImage(img, { x: (W - dw) / 2, y: m + (H - m - top - dh) / 2, width: dw, height: dh });
        const lab = await labelPng(`${i + 1}. ${short(c)}${h.p.length > 1 ? `（${j + 1}/${h.p.length}）` : ''}　${day}`);
        const li = await pdf.embedPng(lab.bytes), lh = 3.6 * PT, lw = lab.w * lh / lab.h;
        page.drawImage(li, { x: W - m - lw, y: H - lh - 7 * PT, width: lw, height: lh });
        pv.push({ land: land, url: URL.createObjectURL(new Blob([bytes], { type: c.pt === 'png' ? 'image/png' : 'image/jpeg' })), label: `${i + 1}. ${short(c)}` });
        tick();
      }
    }
    const no = id => items.indexOf(id) + 1;
    for (let s = 0; s < pl.ans.length; s += PER_ANS_SHEET) {
      const ids = pl.ans.slice(s, s + PER_ANS_SHEET), [c, g] = canvasA4(), m = 10 * MM;
      const top = sheetHeader(g, c, `答え　${day}`), cw = c.width - 2 * m, gap = 4 * MM;
      const ch = (c.height - top - m - gap * (PER_ANS_SHEET - 1)) / PER_ANS_SHEET;
      for (const [k, id] of ids.entries()) {
        const x = m, y = top + k * (ch + gap);
        g.lineWidth = 0.25 * MM; g.strokeRect(x, y, cw, ch);
        g.font = `700 ${3.6 * MM}px ${FONT}`; g.fillText(`${no(id)}. ${short(byId[id])}`, x + 2 * MM, y + 5 * MM);
        if (hi[id].a) fit(g, await bitmap(hi[id].a, 'image/jpeg'), x + 2 * MM, y + 7 * MM, cw - 4 * MM, ch - 9 * MM);
      }
      const jb = await toJpeg(c), img = await pdf.embedJpg(jb);
      pdf.addPage([595, 842]).drawImage(img, { x: 0, y: 0, width: 595, height: 842 });
      pv.push({ sheet: true, url: URL.createObjectURL(new Blob([jb], { type: 'image/jpeg' })) });
      tick();
    }
    if (pl.reads.length) {
      const pages = [], m = 10 * MM, Wt = 210 * MM - 2 * m, L = 6.4 * MM;
      let c, g, y;
      const newPage = () => { [c, g] = canvasA4(); y = sheetHeader(g, c, `読み上げ文　${day}`) + 2 * MM; pages.push(c); };
      newPage();
      for (const id of pl.reads) {
        const it = byId[id];
        g.font = `500 ${4.2 * MM}px ${FONT}`;
        const lines = [[`${no(id)}. ${short(it)}`, 700]]
          .concat(wrap(g, it.rd, Wt).map(t => [t, 500]))
          .concat(it.mm ? wrap(g, it.mm, Wt).map(t => [t, 400]) : []);
        if (y + lines.length * L > c.height - m && y > 40 * MM) newPage();
        for (const [t, w] of lines) {
          if (y + L > c.height - m) newPage();
          g.font = `${w} ${4.2 * MM}px ${FONT}`; g.fillStyle = w === 400 ? '#555' : '#000';
          g.fillText(t, m, y + 4.2 * MM); y += L;
        }
        g.fillStyle = '#000';
        y += 3 * MM;
      }
      for (const pc of pages) {
        const jb = await toJpeg(pc), img = await pdf.embedJpg(jb);
        pdf.addPage([595, 842]).drawImage(img, { x: 0, y: 0, width: 595, height: 842 });
        pv.push({ sheet: true, url: URL.createObjectURL(new Blob([jb], { type: 'image/jpeg' })) });
      }
      tick();
    }
    onStep('仕上げています…', 0.97);
    const bytes = await pdf.save();
    return { blob: new Blob([bytes], { type: 'application/pdf' }), pages: pdf.getPageCount(), pl: pl, pv: pv };
  }

  let last = null, ctx = null, pvUrls = [];
  function openPreview(items, fromSet) {
    if (!items.length) return;
    ctx = { items: items.slice(), fromSet: !!fromSet };
    const hasAns = items.some(id => byId[id].a), hasRead = items.some(id => pubOf(byId[id]).read && (byId[id].rd || byId[id].mm));
    const am = fromSet ? radio('am') : true, ra = fromSet ? radio('ra') : true;
    document.querySelector(`[name=pam][value=${am ? 'on' : 'off'}]`).checked = true;
    document.querySelector(`[name=pra][value=${ra ? 'on' : 'off'}]`).checked = true;
    $('#pv-am').hidden = !hasAns;
    $('#pv-ra').hidden = !hasRead;
    $('#pv-pages').innerHTML = '';
    $('#done').hidden = false;
    rebuild();
  }
  let building = false;
  async function rebuild() {
    if (!ctx || building) return;
    building = true;
    $('#busy').hidden = false;
    for (const b of document.querySelectorAll('#done button,#done input')) b.disabled = true;
    const step = (t, f) => { $('#busy-t').textContent = t; $('#busy-bar').style.width = Math.round(f * 100) + '%'; };
    try {
      const r = await buildPdf(step, ctx.items, radio('pam'), radio('pra'));
      if (last && last.url) URL.revokeObjectURL(last.url);
      for (const u of pvUrls) URL.revokeObjectURL(u);
      pvUrls = r.pv.map(x => x.url);
      last = { blob: r.blob, url: URL.createObjectURL(r.blob), name: `プリント_${$('#day').value || todayIso()}.pdf`, ids: ctx.items.slice() };
      const parts = [`問題 ${r.pl.probPages}枚`];
      if (r.pl.ansSheets) parts.push(`答え ${r.pl.ansSheets}枚`);
      if (r.pl.reads.length) parts.push('読み上げ文');
      $('#done-s').textContent = `A4 で ${r.pages}枚（${parts.join('・')}）`;
      $('#pv-pages').innerHTML = r.pv.map((x, i) => x.sheet
        ? `<div class="pvp"><img src="${x.url}" alt=""><span class="pvn">${i + 1}</span></div>`
        : `<div class="pvp${x.land ? ' land' : ''}"><div class="pvi"><img src="${x.url}" alt=""></div><span class="pvl">${esc(x.label)}</span><span class="pvn">${i + 1}</span></div>`).join('');
    } catch (e) {
      A.toast('PDFを作れませんでした: ' + (e && e.message || e), 'err', 6000);
      if (!last || !pvUrls.length) $('#done').hidden = true;
    } finally {
      building = false;
      $('#busy').hidden = true;
      for (const b of document.querySelectorAll('#done button,#done input')) b.disabled = false;
    }
  }
  for (const r of document.querySelectorAll('[name=pam],[name=pra]')) r.onchange = () => {
    if (ctx && ctx.fromSet) {
      document.querySelector(`[name=am][value=${radio('pam') ? 'on' : 'off'}]`).checked = true;
      document.querySelector(`[name=ra][value=${radio('pra') ? 'on' : 'off'}]`).checked = true;
      renderSet();
    }
    rebuild();
  };
  $('#go').onclick = () => {
    if ($('#go').disabled || !S.items.length) return;
    openPreview(S.items, true);
  };
  function markPrinted() {
    if (!last) return;
    const d = todayIso();
    for (const id of last.ids) S.printed[id] = d;
    save();
    renderGrid();
  }
  function saveFile() {
    const a = document.createElement('a');
    a.href = last.url; a.download = last.name;
    document.body.appendChild(a); a.click(); a.remove();
  }
  const touch = () => window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  const safari = () => /^((?!chrome|chromium|crios|android|edg).)*safari/i.test(navigator.userAgent);
  $('#d-print').onclick = () => {
    if (!last) return;
    markPrinted();
    const file = new File([last.blob], last.name, { type: 'application/pdf' });
    if (touch() && navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file] }).catch(e => { if (!e || e.name !== 'AbortError') saveFile(); });
      return;
    }
    if (!safari()) {
      const f = $('#pframe');
      f.onload = () => {
        try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { if (!window.open(last.url, '_blank')) saveFile(); }
      };
      f.hidden = false;
      f.src = last.url;
      A.toast('印刷の画面を開いています…', '', 3000);
      return;
    }
    if (!window.open(last.url, '_blank')) saveFile();
  };
  $('#d-save').onclick = () => { if (!last) return; markPrinted(); saveFile(); };
  $('#d-close').onclick = () => { $('#done').hidden = true; };
  document.addEventListener('keydown', e => { if (e.key === 'Escape') $('#done').hidden = true; });

  function renderList() {
    const g = {};
    for (const c of C) {
      const x = g[c.b] || (g[c.b] = { bi: c.b, b: B[c.b], n: 0, a: 0, done: 0, ok: 0, genres: new Set(), areas: new Set() });
      x.n++; x.a += c.a ? 1 : 0; x.done += doneN(c) > 0 ? 1 : 0; x.ok += okN(c) > 0 ? 1 : 0; x.genres.add(c.gn); x.areas.add(c.ar);
    }
    const rows = Object.values(g), tot = k => rows.reduce((s, r) => s + r[k], 0);
    const miss = CAT.missing || [];
    const missRow = m => `<tr class="miss"><td data-l="教材"><b>${esc(m.no + ' ' + m.title)}</b><span class="mtag">未所持</span></td>
        <td data-l="分野">${esc(m.area || '')}</td><td data-l="ジャンル"></td><td data-l="対象">${esc(m.age || '')}</td>
        <td class="n" data-l="ページ">—</td><td class="n" data-l="答え">—</td><td class="n" data-l="実施">—</td></tr>`;
    const sec = pi => {
      const rs = rows.filter(r => r.b.pub === pi);
      if (!rs.length) return '';
      const ms = pi === 0 ? miss : [];
      const all = rs.map(r => ({ no: r.b.no, r })).concat(ms.map(m => ({ no: m.no, m })));
      if (ms.length) all.sort((x, y) => (x.no || 0) - (y.no || 0));
      const head = `<tr class="pub"><td colspan="7">${esc(P[pi].name)}（${rs.length}冊・${rs.reduce((s, r) => s + r.n, 0)}ページ${ms.length ? `。全${rs.length + ms.length}冊のうち、未所持 ${ms.length}冊` : ''}）</td></tr>`;
      return head + all.map(x => x.m ? missRow(x.m) : rowOf(x.r)).join('');
    };
    const rowOf = r => `<tr class="blink" data-b="${r.bi}" tabindex="0" title="ページの一覧を開く">
        <td data-l="教材"><b>${esc((r.b.no != null ? r.b.no + ' ' : '') + r.b.title)}</b></td><td data-l="分野">${esc([...r.areas].join('・'))}</td>
        <td data-l="ジャンル">${esc([...r.genres].slice(0, 4).join('・'))}${r.genres.size > 4 ? ' ほか' : ''}</td>
        <td data-l="対象">${esc(r.b.age)}</td><td class="n" data-l="ページ">${r.n}</td>
        <td class="n" data-l="答え">${r.a === r.n ? '全部' : r.a ? r.a + '/' + r.n : '無し'}</td>
        <td class="n" data-l="実施">${r.done}/${r.n}<span class="bar"><i style="width:${Math.round(r.done / r.n * 100)}%"></i></span></td></tr>`;
    $('#list').innerHTML = `<h2>教材は ${rows.length}冊・${C.length}ページ。答え付きは ${tot('a')}ページ</h2>
      <p class="note">教材の行を押すと、その教材のページの一覧が開き、ページを選んで印刷できます。「実施」は、毎週の問題集で1回以上出たページの数です。</p>
      <div class="kpi">${P.map((p, i) => `<div><b>${rows.filter(r => r.b.pub === i).length}冊</b>${esc(p.name)}</div>`).join('')}${miss.length ? `<div class="kmiss"><b>${miss.length}冊</b>未所持</div>` : ''}<div><b>${tot('done')}</b>実施済みページ</div><div><b>${C.length - tot('done')}</b>未実施のページ</div></div>
      <div class="scroll"><table class="stack"><thead><tr><th>教材</th><th>分野</th><th>ジャンル</th><th>対象</th><th>ページ</th><th>答え</th><th>実施</th></tr></thead><tbody>${P.map((p, i) => sec(i)).join('')}</tbody></table></div>`;
  }

  let BV = null;
  function openBook(bi) {
    const b = B[bi], items = C.filter(c => c.b === bi);
    BV = { bi: bi, sel: new Set() };
    $('#list').innerHTML = `<div class="bv">
      <button class="ghost bv-back" id="bv-back">‹ 教材の一覧へ戻る</button>
      <h2>${esc((P[b.pub] || {}).name + ' ' + (b.no != null ? b.no + ' ' : '') + b.title)}</h2>
      <p class="note">${esc([b.age, items.length + 'ページ', items.filter(c => c.a).length ? '答えあり' : '答え無し'].filter(Boolean).join('・'))}。印刷したいページに印を付けてください。</p>
      <div class="bv-bar"><button class="ghost" id="bv-all">全部選ぶ</button><button class="ghost" id="bv-none">全部外す</button>
        <span id="bv-n"></span><span class="sp"></span>
        <button class="ghost" id="bv-add">今日のセットに入れる</button><button class="go" id="bv-print">選んだページを印刷</button></div>
      <div class="bv-grid" id="bv-grid">${items.map(c => `<label class="bvc" data-id="${esc(c.id)}" title="${esc(c.rd)}"><input type="checkbox" data-id="${esc(c.id)}"><img src="${thumb(c)}" alt="" loading="lazy"><span>${esc(short(c).replace(/^.* (?=(p|問)\d+$)/, ''))}<i class="lv p${b.pub}">${esc(lvShort(c).slice(0, 2))}</i>${doneN(c) ? '<i class="dn">実施済み</i>' : ''}</span></label>`).join('')}</div></div>`;
    bvCount();
    $('#list').scrollTop = 0;
    window.scrollTo(0, 0);
  }
  function bvCount() {
    const n = BV ? BV.sel.size : 0;
    $('#bv-n').textContent = n ? `${n}ページ選択中` : 'まだ選んでいません';
    $('#bv-print').disabled = !n;
    $('#bv-add').disabled = !n;
    for (const el of document.querySelectorAll('#bv-grid .bvc')) {
      const on = BV.sel.has(el.dataset.id);
      el.classList.toggle('on', on);
      el.querySelector('input').checked = on;
    }
  }
  const bvIds = () => C.filter(c => c.b === BV.bi && BV.sel.has(c.id)).map(c => c.id);
  $('#list').addEventListener('click', e => {
    const row = e.target.closest('tr.blink');
    if (row) return openBook(Number(row.dataset.b));
    if (!BV) return;
    const id = e.target.id;
    if (id === 'bv-back') { BV = null; renderList(); return; }
    if (id === 'bv-all') { C.filter(c => c.b === BV.bi).forEach(c => BV.sel.add(c.id)); return bvCount(); }
    if (id === 'bv-none') { BV.sel.clear(); return bvCount(); }
    if (id === 'bv-print') return openPreview(bvIds(), false);
    if (id === 'bv-add') {
      const add = bvIds().filter(x => !S.items.includes(x));
      S.items = S.items.concat(add);
      renderSet(); renderGrid();
      A.toast(add.length ? `今日のセットに ${add.length}ページ入れました` : '既にセットに入っています', 'ok', 3000);
    }
  });
  $('#list').addEventListener('change', e => {
    const id = e.target.dataset && e.target.dataset.id;
    if (!BV || !id) return;
    if (e.target.checked) BV.sel.add(id); else BV.sel.delete(id);
    bvCount();
  });
  $('#list').addEventListener('keydown', e => {
    const row = e.target.closest && e.target.closest('tr.blink');
    if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openBook(Number(row.dataset.b)); }
  });

  function tab(t) {
    $('#t-build').setAttribute('aria-selected', String(t === 'build'));
    $('#t-list').setAttribute('aria-selected', String(t === 'list'));
    $('#build').hidden = t !== 'build';
    $('#list').hidden = t !== 'list';
  }
  $('#t-build').onclick = () => tab('build');
  $('#t-list').onclick = () => tab('list');
})();
