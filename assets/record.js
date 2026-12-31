(function () {
  'use strict';
  const K = window.App;
  const $ = id => document.getElementById(id);

  const state = {
    week: '',
    spreadsheetId: '',
    resultCol: 0,
    items: [],
    days: [],
    dateIdx: 0,
    loadedAt: 0,
    history: null,
    saves: new Map(),
    timeCol: 0,
    sw: null,
    tick: 0,
    explain: null,
    expOpen: new Set(),
    books: [],
    extraBooks: [],
    bookOf: new Map(),
    booksOpen: false,
    kanji: {},
    reports: null,
  };

  const SW_KEY = 'sw1';
  const RS_KEY = 'rs1';
  const RS = ['m', 'l', 'xl'];
  const WR_KEY = 'wr1';
  const KJ_KEY = 'kj1';
  const FLIP_KEY = 'fl1';
  const REASONS = ['印字ミス', 'スキャン不良', '答えの間違い', 'その他'];
  try { state.kanji = JSON.parse(localStorage.getItem(KJ_KEY) || '{}') || {}; } catch (e) { state.kanji = {}; }

  function keyOf(it) { return it.unit + '|' + it.page; }

  const TODAY_ISO = K.iso(new Date());

  function groupByDate(items) {
    const days = [], map = {};
    for (const it of items) {
      if (!map[it.date]) {
        map[it.date] = { date: it.date, weekday: it.weekday, items: [] };
        days.push(map[it.date]);
      }
      map[it.date].items.push(it);
    }
    return days;
  }

  async function loadWeek(week, keepDay) {
    if (!keepDay) $('main').innerHTML = '<div class="loading">読み込み中…</div>';
    let r;
    try {
      r = await K.get('load_week', { week: week || '' });
    } catch (e) {
      $('main').innerHTML = `<div class="error-box">読み込めませんでした: ${K.escapeHtml(e.message)}</div>`;
      return;
    }
    if (!r || !r.ok || !Array.isArray(r.items)) {
      $('main').innerHTML = `<div class="error-box">読み込めませんでした: ${K.escapeHtml(K.errorText(r && r.error))}</div>`;
      return;
    }
    const prevDate = keepDay && state.days[state.dateIdx] ? state.days[state.dateIdx].date : null;
    state.week = r.week;
    state.spreadsheetId = r.spreadsheet_id;
    state.resultCol = r.result_col;
    state.timeCol = Number(r.time_col) || 0;
    state.items = r.items;
    restoreSw();
    state.days = groupByDate(r.items);
    state.loadedAt = Date.now();
    let idx = prevDate ? state.days.findIndex(d => d.date === prevDate) : -1;
    if (idx < 0) idx = state.days.findIndex(d => d.date === TODAY_ISO);
    if (idx < 0) idx = state.days.findIndex(d => d.items.some(i => !i.result));
    state.dateIdx = Math.max(0, idx);
    render();
  }

  async function loadHistory() {
    try {
      const r = await K.get('get_history');
      state.history = (r && r.ok && r.history) ? r.history : 'error';
    } catch (e) {
      state.history = 'error';
    }
    refreshPast();
  }

  function dayStats(day) {
    const cnt = { '○': 0, '△': 0, '×': 0, non: 0 };
    for (const it of day.items) {
      if (it.result === '○' || it.result === '△' || it.result === '×') cnt[it.result]++;
      else cnt.non++;
    }
    cnt.done = day.items.length - cnt.non;
    return cnt;
  }

  function renderTabs() {
    $('tabs').innerHTML = state.days.map((d, i) => {
      const st = dayStats(d);
      const cls = ['tab', i === state.dateIdx ? 'active' : '', st.non === 0 ? 'done' : '',
                   d.date === TODAY_ISO ? 'today' : ''].filter(Boolean).join(' ');
      const pct = (st.done / d.items.length * 100).toFixed(0);
      return `<button class="${cls}" data-i="${i}" aria-label="${K.mmdd(d.date)}（${d.weekday}） ${st.done}/${d.items.length}">
        <span class="wd">${d.weekday}</span><span class="dd">${Number(d.date.slice(8))}</span>
        <span class="line"><i style="width:${pct}%"></i></span>
      </button>`;
    }).join('');
    document.querySelectorAll('.tab').forEach(t => {
      t.onclick = () => { state.dateIdx = +t.dataset.i; renderDay(); renderTabs(); window.scrollTo({ top: 0 }); };
    });
  }

  function thumbHtml(thumbId) {
    if (!thumbId) return '<div class="placeholder">(サムネ未生成)</div>';
    return `<img src="https://drive.google.com/thumbnail?id=${encodeURIComponent(thumbId)}&sz=w800" alt="問題の画像" loading="lazy">`;
  }

  function answerHtml(it) {
    if (it.answer === null || it.answer === undefined) return '';
    const isNone = !it.answer || it.answer.indexOf('回答なし') === 0;
    if (isNone) {
      const why = (it.answer || '').replace(/^回答なし[:：]?\s*/, '');
      return `<div class="ans none">
        <div class="ans-head"><span class="ans-label">答え</span></div>
        <div class="none-body"><div class="big">回答なし</div>${why ? `<div class="why">${K.escapeHtml(why)}</div>` : ''}</div>
      </div>`;
    }
    const src = `https://drive.google.com/thumbnail?id=${encodeURIComponent(it.answer)}&sz=w1200`;
    return `<div class="ans">
      <div class="ans-head"><span class="ans-label">答え</span><span class="ans-src">P.${K.escapeHtml(it.page)}・タップで拡大</span><button class="flip-btn" type="button">${flipInner()}</button></div>
      <div class="ans-img"><img src="${src}" alt="P.${K.escapeHtml(it.page)} の答え" loading="lazy"></div>
    </div>`;
  }

  function flipOn() { return K.pref(FLIP_KEY, '0') === '1'; }
  function flipInner() {
    return `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 20V5M4 9l4-4 4 4M16 4v15M12 15l4 4 4-4"/></svg>${flipOn() ? '元に戻す' : '上下反転'}`;
  }
  function flipApply() {
    const on = flipOn();
    document.body.classList.toggle('flip', on);
    document.querySelectorAll('.flip-btn').forEach(b => { b.innerHTML = flipInner(); b.setAttribute('aria-pressed', String(on)); });
  }
  function flipNext() {
    K.setPref(FLIP_KEY, flipOn() ? '0' : '1');
    flipApply();
  }

  function pastAll(it) {
    const key = it.unit + '|' + it.page;
    const byDate = new Map();
    const add = (d, r, sec) => {
      if (!d || d >= it.date) return;
      const prev = byDate.get(d);
      if (prev === undefined || (!prev.r && r)) byDate.set(d, { r: r || '', sec: sec || (prev && prev.sec) || null });
      else if (!prev.sec && sec) prev.sec = sec;
    };
    if (state.history && state.history !== 'error') {
      (state.history[key] || []).forEach(([d, r, sec]) => add(d, r, sec));
    }
    for (const x of state.items) {
      if (x !== it && x.unit === it.unit && String(x.page) === String(it.page)) add(x.date, x.result, x.time);
    }
    return [...byDate.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([d, v]) => [d, v.r, v.sec]);
  }

  function pastList(it) { return pastAll(it).slice(0, 4); }

  function lastTime(it) {
    const hit = pastAll(it).find(([, , sec]) => sec > 0);
    return hit ? { date: hit[0], sec: hit[2] } : null;
  }

  function fmtSec(sec) {
    sec = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(sec / 60), s2 = sec % 60;
    return m + ':' + String(s2).padStart(2, '0');
  }

  function masteryHtml(it) {
    const need = Number(it.need) || 0;
    if (!need || state.history === null) return '';
    const before = pastAll(it).filter(([, r]) => r === '○').length;
    if (before >= need) return '<span class="mst done">習得済み</span>';
    const left = need - before - (it.result === '○' ? 1 : 0);
    if (left <= 0) return '<span class="mst done">習得！</span>';
    return `<span class="mst">習得まで ○あと${left}</span>`;
  }

  function pastHtml(it) {
    const id = `<span class="id">${K.escapeHtml(it.id)}</span>`;
    if (state.history === null) return `<span class="lbl">これまで</span><span class="first">読み込み中…</span>${id}`;
    const list = pastList(it);
    if (!list.length) {
      const msg = state.history === 'error' ? '記録を読み込めませんでした' : 'はじめて';
      return `<span class="first">${msg}</span>${masteryHtml(it)}${id}`;
    }
    const cls = { '○': 'o', '△': 'tri', '×': 'x' };
    const chips = list.map(([d, r, sec]) =>
      `<span class="h ${cls[r] || 'none'}" title="${r ? '' : '出題したが記録なし'}">${K.mmdd(d)} <b>${r || '－'}</b>${sec ? `<i>${fmtSec(sec)}</i>` : ''}</span>`).join('');
    return `<span class="lbl">これまで</span>${chips}${masteryHtml(it)}${id}`;
  }

  function refreshPast() {
    const day = state.days[state.dateIdx];
    if (!day) return;
    for (const it of day.items) {
      const el = document.getElementById('past-' + it.id);
      if (el) el.innerHTML = pastHtml(it);
    }
  }

  function catCls(c) { return c === '新' ? 'shin' : c === '復' ? 'fuku' : 'ho'; }

  function readText(it) {
    const raw = String(it.read || '').trim();
    if (!raw || K.pref(WR_KEY, 'k') === 'h') return raw;
    return String(state.kanji[keyOf(it)] || raw).trim();
  }

  function refreshRead() {
    const day = state.days[state.dateIdx];
    if (!day) return;
    for (const it of day.items) {
      const el = document.getElementById('read-' + it.id);
      const t = readText(it);
      if (el && el.textContent !== t) el.textContent = t;
    }
  }

  function setKanji(ad) {
    if (!ad.read_kanji || typeof ad.read_kanji !== 'object') return;
    state.kanji = ad.read_kanji;
    K.setPref(KJ_KEY, JSON.stringify(state.kanji));
    refreshRead();
  }

  function readHtml(it) {
    const read = readText(it);
    const memo = String(it.memo || '').trim();
    if (!read && !memo) return '';
    return `<div class="read">
      <div class="read-head"><span class="read-label">読み上げ</span><button class="rs-btn" type="button" aria-label="文字の大きさを変える">文字 ${rsLabel()}</button></div>
      ${read ? `<div class="read-body" id="read-${K.escapeHtml(it.id)}">${K.escapeHtml(read)}</div>` : ''}
      ${memo ? `<div class="read-memo">${K.escapeHtml(memo)}</div>` : ''}
    </div>`;
  }

  function rsGet() {
    let v = 'l';
    try { v = localStorage.getItem(RS_KEY) || 'l'; } catch (e) { }
    return RS.includes(v) ? v : 'l';
  }
  function rsLabel() { return { m: 'ふつう', l: '大', xl: '特大' }[rsGet()]; }
  function rsApply() {
    document.body.classList.remove('rs-m', 'rs-l', 'rs-xl');
    document.body.classList.add('rs-' + rsGet());
    document.querySelectorAll('.rs-btn').forEach(b => { b.textContent = '文字 ' + rsLabel(); });
  }
  function rsNext() {
    const v = RS[(RS.indexOf(rsGet()) + 1) % RS.length];
    try { localStorage.setItem(RS_KEY, v); } catch (e) { }
    rsApply();
  }

  function swElapsed(it) {
    const base = Number(it.time) || 0;
    if (state.sw && state.sw.id === it.id) return state.sw.base + Math.floor((Date.now() - state.sw.start) / 1000);
    return base;
  }

  function swHtml(it) {
    if (!state.timeCol) return '';
    const id = K.escapeHtml(it.id);
    return `<div class="sw" id="sw-${id}">${swInner(it)}</div>`;
  }

  function swInner(it) {
    const id = K.escapeHtml(it.id);
    const run = !!(state.sw && state.sw.id === it.id);
    const sec = swElapsed(it);
    const lim = Number(it.limit) || 0;
    const over = lim && sec > lim;
    const prev = lastTime(it);
    const info = [];
    if (prev) info.push(`前回 <b>${fmtSec(prev.sec)}</b><small>（${K.mmdd(prev.date)}）</small>`);
    if (lim) info.push(`制限 <b>${fmtSec(lim)}</b>`);
    return `<button class="sw-btn ${run ? 'run' : ''}" type="button" data-sw="${id}" aria-label="${run ? 'ストップ' : 'スタート'}">${run ? '■ ストップ' : (sec ? '▶ つづき' : '▶ スタート')}</button>
      <span class="sw-time ${run ? 'run' : ''} ${over ? 'over' : (lim && sec ? 'in' : '')}" id="swt-${id}">${fmtSec(sec)}</span>
      ${sec && !run ? `<button class="sw-reset" type="button" data-swr="${id}" aria-label="時間を消す">↺</button>` : ''}
      <span class="sw-info">${info.join('<span class="sep">・</span>')}</span>`;
  }

  function swRefresh(it) {
    const el = document.getElementById('sw-' + it.id);
    if (el) { el.innerHTML = swInner(it); bindSw(el); }
    swBar();
  }

  function bindSw(root) {
    root.querySelectorAll('[data-sw]').forEach(b => { b.onclick = () => swToggle(b.dataset.sw); });
    root.querySelectorAll('[data-swr]').forEach(b => { b.onclick = () => swReset(b.dataset.swr); });
  }

  function swSaveLocal() {
    try {
      if (state.sw) localStorage.setItem(SW_KEY, JSON.stringify(Object.assign({ week: state.week }, state.sw)));
      else localStorage.removeItem(SW_KEY);
    } catch (e) { }
  }

  function restoreSw() {
    let v = null;
    try { v = JSON.parse(localStorage.getItem(SW_KEY) || 'null'); } catch (e) { v = null; }
    state.sw = null;
    if (v && v.week === state.week && state.timeCol && state.items.some(x => x.id === v.id && !x.result)) {
      state.sw = { id: v.id, start: Number(v.start), base: Number(v.base) || 0 };
    }
    swSaveLocal();
    swTicker();
  }

  function swTicker() {
    clearInterval(state.tick);
    if (!state.sw) { swBar(); return; }
    state.tick = setInterval(() => {
      const it = state.items.find(x => state.sw && x.id === state.sw.id);
      if (!it) return;
      const el = document.getElementById('swt-' + it.id);
      const sec = swElapsed(it);
      if (el) {
        el.textContent = fmtSec(sec);
        const lim = Number(it.limit) || 0;
        el.classList.toggle('over', !!(lim && sec > lim));
      }
      const bt = document.getElementById('swbar-t');
      if (bt) bt.textContent = fmtSec(sec);
    }, 250);
    swBar();
  }

  function swBar() {
    let bar = document.getElementById('swbar');
    const it = state.sw && state.items.find(x => x.id === state.sw.id);
    document.body.classList.toggle('has-swbar', !!it);
    if (!it) { if (bar) bar.remove(); return; }
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'swbar';
      document.body.appendChild(bar);
    }
    bar.innerHTML = `<button class="swbar-go" type="button">${K.escapeHtml(it.weekday)} ${it.slot}番 <span id="swbar-t">${fmtSec(swElapsed(it))}</span></button>
      <button class="swbar-stop" type="button">■ ストップ</button>`;
    bar.querySelector('.swbar-stop').onclick = () => swStop(it.id);
    bar.querySelector('.swbar-go').onclick = () => {
      const i = state.days.findIndex(d => d.date === it.date);
      if (i >= 0 && i !== state.dateIdx) { state.dateIdx = i; render(); }
      const card = document.getElementById('card-' + it.id);
      if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
  }

  function swToggle(id) {
    if (state.sw && state.sw.id === id) swStop(id);
    else swStart(id);
  }

  function swStart(id) {
    const it = state.items.find(x => x.id === id);
    if (!it) return;
    if (state.sw) swStop(state.sw.id);
    state.sw = { id: id, start: Date.now(), base: Number(it.time) || 0 };
    swSaveLocal();
    swRefresh(it);
    swTicker();
  }

  function swStop(id) {
    if (!state.sw || state.sw.id !== id) return;
    const it = state.items.find(x => x.id === id);
    const sec = it ? swElapsed(it) : 0;
    state.sw = null;
    swSaveLocal();
    swTicker();
    if (!it) return;
    it.time = sec;
    swRefresh(it);
    queueSave(it, 'time');
  }

  function swReset(id) {
    const it = state.items.find(x => x.id === id);
    if (!it || !confirm('この問題の時間を消しますか？')) return;
    it.time = null;
    swRefresh(it);
    queueSave(it, 'time');
  }

  async function loadExplain() {
    try {
      const r = await K.get('get_admin');
      const ad = (r && r.ok && r.admin_data) || {};
      setBooks(ad);
      setKanji(ad);
      setReports(r && r.reports);
      const ex = ad.explain;
      state.explain = (ex && ex.genres) ? ex : 'none';
    } catch (e) {
      state.explain = 'none';
    }
    refreshExplain();
    refreshBooks();
  }

  function setBooks(ad) {
    state.books = (Array.isArray(ad.books) ? ad.books : []).filter(b => b.owned);
    state.extraBooks = Array.isArray(ad.extra_books) ? ad.extra_books : [];
    state.bookOf = new Map();
    for (const b of state.books) (b.units || []).forEach((u, i) => state.bookOf.set(u, { no: b.no, title: i ? u : b.title }));
  }

  function unitHtml(it) {
    const b = state.bookOf.get(it.unit);
    if (!b) return `<span class="unit">${K.escapeHtml(it.unit)}</span>`;
    return `<span class="unit">${K.escapeHtml(b.title)}</span><span class="pageno">冊子${K.escapeHtml(b.no)}</span>`;
  }

  function booksInner() {
    const n = state.books.length + state.extraBooks.length;
    if (!n) return '';
    const count = {};
    for (const it of state.items) count[it.unit] = (count[it.unit] || 0) + 1;
    const row = (no, title, sub, b, units) => {
      const wk = units.reduce((a, u) => a + (count[u] || 0), 0);
      return `<li class="${wk ? 'on' : ''}"><span class="tb-no">${no}</span><span class="tb-t">${K.escapeHtml(title)}${sub ? `<small>${K.escapeHtml(sub)}</small>` : ''}</span><span class="tb-wk">${wk ? `今週${wk}問` : ''}</span><span class="tb-n">${Number(b.shown) || 0}/${Number(b.problems) || 0}</span></li>`;
    };
    const rows = state.books.map(b => row(Number(b.no), b.title, `${b.area} ${b.age}`, b, b.units || []))
      .concat(state.extraBooks.map(b => row('', b.title, '', b, [b.title])));
    return `<details class="tb" ${state.booksOpen ? 'open' : ''}>
      <summary>手持ちテキスト ${n}冊</summary>
      <div class="tb-note">右の数字は、出した問題 / 全部の問題</div>
      <ul>${rows.join('')}</ul>
    </details>`;
  }

  function bindBooks() {
    const d = document.querySelector('details.tb');
    if (d) d.ontoggle = () => { state.booksOpen = d.open; };
  }

  function refreshBooks() {
    const day = state.days[state.dateIdx];
    if (!day) return;
    for (const it of day.items) {
      const el = document.getElementById('unit-' + it.id);
      if (el) el.innerHTML = unitHtml(it);
    }
    const box = $('books');
    if (box) { box.innerHTML = booksInner(); bindBooks(); }
  }

  function explainFor(it) {
    const ex = state.explain;
    if (!ex || ex === 'none') return null;
    const key = it.unit + '|' + it.page;
    const genre = (ex.page_genre || {})[key] || (ex.unit_genre || {})[it.unit] || '';
    const g = (ex.genres || {})[genre] || null;
    const pid = (ex.pages || {})[key];
    const p = pid ? ((ex.page_items || {})[pid] || null) : null;
    if (!g && !p) return null;
    return { genre, g: g || {}, p: p || {} };
  }

  function figSvg(id) { return ((state.explain && state.explain.figs) || {})[id] || ''; }

  const svgCache = {};
  function svgNode(id) {
    if (!(id in svgCache)) {
      let out = null;
      try {
        const doc = new DOMParser().parseFromString(figSvg(id), 'image/svg+xml');
        const svg = doc.documentElement;
        if (svg && svg.nodeName.toLowerCase() === 'svg' && !doc.getElementsByTagName('parsererror').length) {
          svg.querySelectorAll('script,foreignObject,iframe,image,use,a,style,feImage').forEach(n => n.remove());
          svg.querySelectorAll('animate,set,animateMotion,animateTransform').forEach(n => {
            const at = (n.getAttribute('attributeName') || '').toLowerCase();
            if (at.startsWith('on') || at.endsWith('href')) n.remove();
          });
          [svg, ...svg.querySelectorAll('*')].forEach(n => {
            for (const a of [...n.attributes]) {
              const nm = a.name.toLowerCase();
              if (nm.startsWith('on') || (nm.endsWith('href') && !a.value.trim().startsWith('#'))) n.removeAttribute(a.name);
            }
          });
          svg.removeAttribute('width');
          svg.removeAttribute('height');
          svg.setAttribute('role', 'img');
          out = svg;
        }
      } catch (_) { out = null; }
      svgCache[id] = out;
    }
    return svgCache[id] ? document.importNode(svgCache[id], true) : null;
  }

  function mountFigs(root) {
    root.querySelectorAll('.fig-svg[data-fig]').forEach(el => {
      const n = svgNode(el.dataset.fig);
      if (n) {
        el.replaceChildren(n);
        if (n.setCurrentTime) n.setCurrentTime(0);
      }
    });
  }

  function restartFigs(root) {
    root.querySelectorAll('.fig-svg svg').forEach(n => { if (n.setCurrentTime) n.setCurrentTime(0); });
  }

  function kidFigs(e) {
    const out = [];
    if (e.p.fig && figSvg(e.p.fig)) out.push({ id: e.p.fig, caption: e.p.point || '' });
    for (const f of e.g.figs || []) {
      if (f.kid && figSvg(f.id) && !(e.p.fig === f.id)) out.push({ id: f.id, caption: f.caption || '' });
    }
    return out;
  }

  function expList(title, arr, cls) {
    if (!arr || !arr.length) return '';
    return `<div class="exp-sec ${cls}"><div class="exp-h">${title}</div><ul>${arr.map(t => `<li>${K.escapeHtml(t)}</li>`).join('')}</ul></div>`;
  }

  function expBlock(o) {
    return `${o.point ? `<div class="exp-point">${K.escapeHtml(o.point)}</div>` : ''}
      ${expList('こう いって みる', o.say, 'say')}
      ${expList('ものを つかって たしかめる', o.try, 'try')}
      ${expList('つまずきやすい ところ', o.watch, 'watch')}`;
  }

  function figHtml(id, caption) {
    if (!figSvg(id)) return '';
    return `<figure><div class="fig-svg" data-fig="${K.escapeHtml(id)}" aria-label="${K.escapeHtml(caption || '')}"></div>${caption ? `<figcaption>${K.escapeHtml(caption)}</figcaption>` : ''}</figure>`;
  }

  function explainInner(it) {
    const e = explainFor(it);
    if (!e) return '';
    const ex = state.explain;
    const id = K.escapeHtml(it.id);
    const kids = kidFigs(e);
    const vids = [...(e.p.videos || []), ...(e.g.videos || [])].filter(v => /^https:\/\//.test(v.url || ''));
    const hasPage = e.p.point || (e.p.say || []).length || (e.p.try || []).length || (e.p.watch || []).length;
    const hasGenre = e.g.point || (e.g.say || []).length;
    const show = (kids.length || vids.length) ? `<div class="exp-show">
        ${kids.length ? `<button class="kv-open" type="button" data-id="${id}">▶ みせる</button>` : ''}
        ${vids.map(v => `<a class="exp-vid" href="${K.escapeHtml(v.url)}" target="_blank" rel="noopener noreferrer">▶ ${K.escapeHtml(v.title || 'どうが')}</a>`).join('')}
      </div>` : '';
    const gFigs = (e.g.figs || []).filter(f => f.id !== e.p.fig).map(f => figHtml(f.id, f.caption)).join('');
    const genreBody = `${expBlock(e.g)}${gFigs ? `<div class="exp-figs">${gFigs}</div>` : ''}`;
    return `<details class="exp" data-id="${id}" ${state.expOpen.has(it.id) ? 'open' : ''}>
      <summary><span class="exp-label">${K.escapeHtml(ex.label || 'せつめい')}</span><span class="exp-genre">${K.escapeHtml(e.genre)}</span></summary>
      <div class="exp-body">
        ${show}
        ${hasPage ? `<div class="exp-page"><div class="exp-ph">この もんだい</div>${expBlock(e.p)}${e.p.fig ? `<div class="exp-figs">${figHtml(e.p.fig, '')}</div>` : ''}</div>` : ''}
        ${hasGenre ? (hasPage
          ? `<details class="exp-g"><summary>${K.escapeHtml(e.genre)} ぜんたいの コツ</summary><div class="exp-gbody">${genreBody}</div></details>`
          : `<div class="exp-gbody">${genreBody}</div>`) : ''}
      </div>
    </details>`;
  }

  function explainHtml(it) {
    return `<div class="exp-wrap" id="exp-${K.escapeHtml(it.id)}">${explainInner(it)}</div>`;
  }

  function bindExplain(root) {
    root.querySelectorAll('details.exp').forEach(d => {
      d.ontoggle = () => {
        if (d.open) { state.expOpen.add(d.dataset.id); restartFigs(d); } else state.expOpen.delete(d.dataset.id);
      };
    });
    root.querySelectorAll('details.exp-g').forEach(d => { d.ontoggle = () => { if (d.open) restartFigs(d); }; });
    mountFigs(root);
    root.querySelectorAll('.kv-open').forEach(b => { b.onclick = () => openKid(b.dataset.id); });
  }

  function refreshExplain() {
    const day = state.days[state.dateIdx];
    if (!day) return;
    for (const it of day.items) {
      const el = document.getElementById('exp-' + it.id);
      if (el) { el.innerHTML = explainInner(it); bindExplain(el); }
    }
  }

  function setReports(v) {
    state.reports = v && typeof v === 'object' ? v : null;
    refreshReports();
  }

  function reportInner(it) {
    if (!state.reports) return '';
    const id = K.escapeHtml(it.id);
    const rp = state.reports[keyOf(it)];
    if (!rp) return `<div class="rp-row"><button class="rp-ask" type="button" data-rp="${id}"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 21V4h13l-3 4.5L18 13H5"/></svg>問題の不備を報告</button></div>`;
    return `<div class="rp-done"><span>報告済み${rp.reason ? `（${K.escapeHtml(rp.reason)}）` : ''}。次に作る週から出ません</span><button class="rp-undo" type="button" data-rpu="${id}">取り消す</button></div>`;
  }

  function bindReports(root) {
    root.querySelectorAll('[data-rp]').forEach(b => { b.onclick = () => openReport(b.dataset.rp); });
    root.querySelectorAll('[data-rpu]').forEach(b => { b.onclick = () => undoReport(b); });
  }

  function refreshReports() {
    const day = state.days[state.dateIdx];
    if (!day) return;
    for (const it of day.items) {
      const el = document.getElementById('rp-' + it.id);
      if (el) { el.innerHTML = reportInner(it); bindReports(el); }
    }
  }

  async function sendReport(it, on, reason) {
    const r = await K.post('save_report', { key: keyOf(it), on: on, reason: reason || '' });
    if (!r || !r.ok) throw new Error(K.errorText(r && r.error));
    setReports(r.reports || {});
  }

  async function undoReport(btn) {
    const it = state.items.find(x => x.id === btn.dataset.rpu);
    if (!it) return;
    btn.disabled = true;
    K.toast('保存中…');
    try {
      await sendReport(it, false);
      K.toast('取り消しました', 'ok', 1500);
    } catch (e) {
      btn.disabled = false;
      K.toast(`取り消せませんでした（${e.message}）`, 'err', 6000);
    }
  }

  function openReport(id) {
    const it = state.items.find(x => x.id === id);
    if (!it) return;
    const b = state.bookOf.get(it.unit);
    const back = document.activeElement;
    let why = '';
    let busy = false;
    const box = document.createElement('div');
    box.className = 'rp-back';
    box.innerHTML = `<div class="rp-box" role="dialog" aria-modal="true" aria-label="報告の確認">
        <div class="rp-q">この問題を今後の出題から除きますか？</div>
        <div class="rp-what">${b ? `冊子${K.escapeHtml(b.no)} ${K.escapeHtml(b.title)}` : K.escapeHtml(it.unit)} P.${K.escapeHtml(it.page)}</div>
        <div class="rp-lbl">理由（選ばなくても報告できます）</div>
        <div class="rp-whys">${REASONS.map(n => `<button type="button" class="rp-why" aria-pressed="false">${n}</button>`).join('')}</div>
        <div class="rp-note">次に作る週から出なくなります。今週の問題集はそのままです。設定画面でいつでも戻せます。</div>
        <div class="rp-err" role="alert"></div>
        <div class="rp-act"><button type="button" class="rp-no">やめる</button><button type="button" class="rp-yes">報告して除く</button></div>
      </div>`;
    const yes = box.querySelector('.rp-yes');
    const whys = [...box.querySelectorAll('.rp-why')];
    whys.forEach(w => {
      w.onclick = () => {
        why = why === w.textContent ? '' : w.textContent;
        whys.forEach(x => x.setAttribute('aria-pressed', String(x.textContent === why)));
      };
    });
    const onKey = ev => {
      if (ev.key === 'Escape') { close(); return; }
      if (ev.key !== 'Tab') return;
      const f = [...box.querySelectorAll('button:not(:disabled)')];
      const first = f[0], last = f[f.length - 1];
      if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
      else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
    };
    const onPop = () => close(true);
    function close(fromPop) {
      if (!box.isConnected) return;
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('popstate', onPop);
      box.remove();
      document.body.classList.remove('kv-on');
      if (fromPop !== true && history.state && history.state.rp) history.back();
      if (back && back.isConnected) back.focus({ preventScroll: true });
    }
    box.onclick = ev => { if (ev.target === box && !busy) close(); };
    box.querySelector('.rp-no').onclick = () => close();
    yes.onclick = async () => {
      if (busy) return;
      busy = true;
      yes.disabled = true;
      yes.textContent = '保存中…';
      try {
        await sendReport(it, true, why);
        close();
        K.toast('報告しました', 'ok', 1500);
      } catch (e) {
        busy = false;
        yes.disabled = false;
        yes.textContent = '報告して除く';
        const msg = `報告できませんでした（${e.message}）`;
        if (box.isConnected) box.querySelector('.rp-err').textContent = msg;
        else K.toast(msg, 'err', 6000);
      }
    };
    document.body.appendChild(box);
    document.body.classList.add('kv-on');
    document.addEventListener('keydown', onKey);
    history.pushState({ rp: 1 }, '');
    window.addEventListener('popstate', onPop);
    box.querySelector('.rp-no').focus();
  }

  function openKid(id) {
    const it = state.items.find(x => x.id === id);
    const e = it && explainFor(it);
    const figs = e ? kidFigs(e) : [];
    if (!figs.length) return;
    let i = 0;
    const box = document.createElement('div');
    box.className = 'kv';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    const draw = () => {
      const f = figs[i];
      box.innerHTML = `<div class="kv-bar">
          <button class="kv-close" type="button">‹ とじる</button>
          <span class="kv-n">${figs.length > 1 ? `${i + 1} / ${figs.length}` : ''}</span>
          <button class="kv-again" type="button">↺ もういちど</button>
        </div>
        <div class="kv-stage"><div class="fig-svg" data-fig="${K.escapeHtml(f.id)}" aria-label="${K.escapeHtml(f.caption || '')}"></div></div>
        ${f.caption ? `<div class="kv-cap">${K.escapeHtml(f.caption)}</div>` : ''}
        ${figs.length > 1 ? `<div class="kv-nav"><button class="kv-prev" type="button" ${i === 0 ? 'disabled' : ''}>‹ まえ</button><button class="kv-next" type="button" ${i === figs.length - 1 ? 'disabled' : ''}>つぎ ›</button></div>` : ''}`;
      mountFigs(box);
      box.querySelector('.kv-close').onclick = close;
      box.querySelector('.kv-again').onclick = draw;
      const pv = box.querySelector('.kv-prev'), nx = box.querySelector('.kv-next');
      if (pv) pv.onclick = () => { i = Math.max(0, i - 1); draw(); };
      if (nx) nx.onclick = () => { i = Math.min(figs.length - 1, i + 1); draw(); };
    };
    const onKey = ev => { if (ev.key === 'Escape') close(); };
    const onPop = () => close(true);
    function close(fromPop) {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('popstate', onPop);
      box.remove();
      document.body.classList.remove('kv-on');
      if (fromPop !== true && history.state && history.state.kv) history.back();
    }
    draw();
    document.body.appendChild(box);
    document.body.classList.add('kv-on');
    document.addEventListener('keydown', onKey);
    history.pushState({ kv: 1 }, '');
    window.addEventListener('popstate', onPop);
  }

  function renderDay() {
    const day = state.days[state.dateIdx];
    if (!day) return;
    let html = '';
    for (const it of day.items) {
      const r = it.result || '';
      const cls = r === '○' ? 'r-o' : r === '△' ? 'r-tri' : r === '×' ? 'r-x' : '';
      const id = K.escapeHtml(it.id);
      html += `
        <div class="card ${cls}" id="card-${id}">
          <div class="meta">
            <div class="num">${it.slot}</div>
            <span class="badge ${catCls(it.cat)}">${K.escapeHtml(it.cat || '')}</span>
            <span class="uw" id="unit-${id}">${unitHtml(it)}</span>
            <span class="pageno">P.${K.escapeHtml(it.page)}</span>
          </div>
          <div class="past" id="past-${id}">${pastHtml(it)}</div>
          ${readHtml(it)}
          <div class="thumb">${thumbHtml(it.thumb)}</div>
          ${answerHtml(it)}
          ${explainHtml(it)}
          ${swHtml(it)}
          <div class="answers">
            ${['○', '△', '×'].map((m, i) => `<button class="btn ${['btn-o', 'btn-tri', 'btn-x'][i]} ${r === m ? 'selected' : ''}"
               data-id="${id}" data-r="${m}" aria-label="${['まる', 'さんかく', 'ばつ'][i]}">${m}</button>`).join('')}
          </div>
          <div id="rp-${id}">${reportInner(it)}</div>
        </div>`;
    }
    html += `<div class="day-summary"><div>${K.mmdd(day.date)}（${day.weekday}）の結果</div><div class="stats" id="day-stats"></div></div><div id="books">${booksInner()}</div>`;
    $('main').innerHTML = html;
    renderDayStats();

    document.querySelectorAll('.btn[data-r]').forEach(b => {
      b.onclick = () => onAnswer(b.dataset.id, b.dataset.r);
    });
    document.querySelectorAll('.rs-btn').forEach(b => { b.onclick = rsNext; });
    bindSw($('main'));
    bindExplain($('main'));
    bindBooks();
    bindReports($('main'));
    document.querySelectorAll('.flip-btn').forEach(b => { b.onclick = flipNext; });
    flipApply();
    document.querySelectorAll('.ans-img img').forEach(img => {
      img.onclick = () => img.parentElement.classList.toggle('zoom');
      img.onerror = () => { img.parentElement.innerHTML = '<div class="placeholder">(答えの画像を読み込めませんでした)</div>'; };
    });
  }

  function renderDayStats() {
    const day = state.days[state.dateIdx];
    const el = $('day-stats');
    if (!day || !el) return;
    const st = dayStats(day);
    el.innerHTML = `
      <span style="color:var(--ok)">○ <b>${st['○']}</b></span>
      <span style="color:#9a7c00">△ <b>${st['△']}</b></span>
      <span style="color:var(--ng)">× <b>${st['×']}</b></span>
      <span style="color:var(--sub)">未 <b>${st.non}</b></span>`;
  }

  function render() {
    renderTabs();
    renderDay();
  }

  function onAnswer(id, r) {
    const item = state.items.find(x => x.id === id);
    if (!item) return;
    const newR = (item.result === r) ? '' : r;
    item.result = newR;
    if (newR && state.sw && state.sw.id === id) swStop(id);
    const past = document.getElementById('past-' + id);
    if (past) past.innerHTML = pastHtml(item);

    const card = document.getElementById('card-' + id);
    if (card) {
      card.classList.remove('r-o', 'r-tri', 'r-x');
      if (newR) card.classList.add(newR === '○' ? 'r-o' : newR === '△' ? 'r-tri' : 'r-x');
      card.querySelectorAll('.btn').forEach(x => x.classList.toggle('selected', x.dataset.r === newR));
    }
    renderTabs();
    renderDayStats();
    queueSave(item);
  }

  function queueSave(item, kind) {
    kind = kind || 'result';
    const key = kind + ':' + item.id;
    const q = state.saves.get(key) || { busy: false, want: null };
    q.want = kind === 'time' ? (item.time == null ? '' : item.time) : item.result;
    state.saves.set(key, q);
    if (!q.busy) pump(item, q, kind);
    updateSaveToast();
  }

  function send(item, v, kind) {
    if (kind === 'time') {
      return K.post('save_time', {
        spreadsheet_id: state.spreadsheetId, row: item.row, time_col: state.timeCol, seconds: v,
      });
    }
    return K.post('save_result', {
      spreadsheet_id: state.spreadsheetId, row: item.row, result_col: state.resultCol, result: v,
    });
  }

  async function pump(item, q, kind) {
    q.busy = true;
    const card = () => document.getElementById('card-' + item.id);
    while (q.want !== null) {
      const v = q.want;
      q.want = null;
      try {
        const r = await send(item, v, kind);
        if (!r || !r.ok) throw new Error(K.errorText(r && r.error));
        if (card()) card().classList.remove('unsaved');
      } catch (e) {
        q.busy = false;
        q.want = null;
        if (card()) card().classList.add('unsaved');
        K.toast(`保存できませんでした（${e.message}）。もう一度押してください`, 'err', 6000);
        return;
      }
    }
    q.busy = false;
    updateSaveToast(true);
  }

  function updateSaveToast(justSaved) {
    const busy = [...state.saves.values()].some(q => q.busy);
    if (busy) K.toast('保存中…');
    else if (justSaved) K.toast('保存しました ✓', 'ok', 1200);
  }

  window.addEventListener('beforeunload', e => {
    if ([...state.saves.values()].some(q => q.busy)) { e.preventDefault(); e.returnValue = ''; }
  });

  if (!K.conn) return;
  document.title = '採点';
  rsApply();
  $('gear').href = K.linkTo('admin.html');
  document.addEventListener('visibilitychange', () => {
    const busy = [...state.saves.values()].some(q => q.busy);
    if (document.visibilityState === 'visible' && !busy && !state.sw && state.loadedAt && Date.now() - state.loadedAt > 30 * 60 * 1000) {
      loadWeek(state.week, true);
    }
  });
  window.addEventListener('pageshow', e => { if (e.persisted) refreshRead(); });
  const initialWeek = new URLSearchParams(location.search).get('week') || '';
  loadWeek(initialWeek);
  loadHistory();
  loadExplain();
})();
