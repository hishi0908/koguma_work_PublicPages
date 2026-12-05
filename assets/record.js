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
  };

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
    state.items = r.items;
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
        <div class="ans-head"><span class="ans-label">こたえ</span></div>
        <div class="none-body"><div class="big">回答なし</div>${why ? `<div class="why">${K.escapeHtml(why)}</div>` : ''}</div>
      </div>`;
    }
    const src = `https://drive.google.com/thumbnail?id=${encodeURIComponent(it.answer)}&sz=w1200`;
    return `<div class="ans">
      <div class="ans-head"><span class="ans-label">こたえ</span><span class="ans-src">回答ページ P.${K.escapeHtml(it.page)}・タップで拡大</span></div>
      <div class="ans-img"><img src="${src}" alt="P.${K.escapeHtml(it.page)} のこたえ" loading="lazy"></div>
    </div>`;
  }

  function pastList(it) {
    const key = it.unit + '|' + it.page;
    const byDate = new Map();
    const add = (d, r) => {
      if (!d || d >= it.date) return;
      const prev = byDate.get(d);
      if (prev === undefined || (!prev && r)) byDate.set(d, r || '');
    };
    if (state.history && state.history !== 'error') {
      (state.history[key] || []).forEach(([d, r]) => add(d, r));
    }
    for (const x of state.items) {
      if (x !== it && x.unit === it.unit && String(x.page) === String(it.page)) add(x.date, x.result);
    }
    return [...byDate.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 4);
  }

  function pastHtml(it) {
    const id = `<span class="id">${K.escapeHtml(it.id)}</span>`;
    if (state.history === null) return `<span class="lbl">これまで</span><span class="first">読み込み中…</span>${id}`;
    const list = pastList(it);
    if (!list.length) {
      const msg = state.history === 'error' ? '記録を読み込めませんでした' : 'はじめて';
      return `<span class="first">${msg}</span>${id}`;
    }
    const cls = { '○': 'o', '△': 'tri', '×': 'x' };
    const chips = list.map(([d, r]) =>
      `<span class="h ${cls[r] || 'none'}" title="${r ? '' : '出題したが記録なし'}">${K.mmdd(d)} <b>${r || '－'}</b></span>`).join('');
    return `<span class="lbl">これまで</span>${chips}${id}`;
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
            <span class="unit">${K.escapeHtml(it.unit)}</span>
            <span class="pageno">P.${K.escapeHtml(it.page)}</span>
          </div>
          <div class="past" id="past-${id}">${pastHtml(it)}</div>
          <div class="thumb">${thumbHtml(it.thumb)}</div>
          ${answerHtml(it)}
          <div class="answers">
            ${['○', '△', '×'].map((m, i) => `<button class="btn ${['btn-o', 'btn-tri', 'btn-x'][i]} ${r === m ? 'selected' : ''}"
               data-id="${id}" data-r="${m}" aria-label="${['まる', 'さんかく', 'ばつ'][i]}">${m}</button>`).join('')}
          </div>
        </div>`;
    }
    html += `<div class="day-summary"><div>${K.mmdd(day.date)}（${day.weekday}）の結果</div><div class="stats" id="day-stats"></div></div>`;
    $('main').innerHTML = html;
    renderDayStats();

    document.querySelectorAll('.btn[data-r]').forEach(b => {
      b.onclick = () => onAnswer(b.dataset.id, b.dataset.r);
    });
    document.querySelectorAll('.ans-img img').forEach(img => {
      img.onclick = () => img.parentElement.classList.toggle('zoom');
      img.onerror = () => { img.parentElement.innerHTML = '<div class="placeholder">(こたえ画像を読み込めませんでした)</div>'; };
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

  function queueSave(item) {
    const q = state.saves.get(item.id) || { busy: false, want: null };
    q.want = item.result;
    state.saves.set(item.id, q);
    if (!q.busy) pump(item, q);
    updateSaveToast();
  }

  async function pump(item, q) {
    q.busy = true;
    const card = () => document.getElementById('card-' + item.id);
    while (q.want !== null) {
      const v = q.want;
      q.want = null;
      try {
        const r = await K.post('save_result', {
          spreadsheet_id: state.spreadsheetId, row: item.row, result_col: state.resultCol, result: v,
        });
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
  $('gear').href = K.linkTo('admin.html');
  document.addEventListener('visibilitychange', () => {
    const busy = [...state.saves.values()].some(q => q.busy);
    if (document.visibilityState === 'visible' && !busy && state.loadedAt && Date.now() - state.loadedAt > 30 * 60 * 1000) {
      loadWeek(state.week, true);
    }
  });
  const initialWeek = new URLSearchParams(location.search).get('week') || '';
  loadWeek(initialWeek);
  loadHistory();
})();
