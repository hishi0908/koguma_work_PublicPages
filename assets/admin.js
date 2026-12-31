(function () {
  'use strict';
  const K = window.App;
  const $ = id => document.getElementById(id);
  const esc = K.escapeHtml;
  const SCORE = { '○': 1, '△': 0.5, '×': 0 };

  const S = { week: null, admin: null, pending: null, form: null, bk: { view: 'owned', sort: 'no', ageOff: {} } };

  function pct(x) { return x == null ? '—' : Math.round(x * 100) + '%'; }

  function meterRow(nameHtml, ratio, valText, opt) {
    opt = opt || {};
    const has = ratio != null && !isNaN(ratio);
    const w = has ? Math.max(0, Math.min(1, ratio)) * 100 : 0;
    return `<div class="m-name">${nameHtml}</div>
      <div class="m-track ${has ? '' : 'empty'}" role="img" aria-label="${esc(opt.aria || valText)}">
        <div class="m-fill ${w === 0 ? 'zero' : ''}" style="width:${w.toFixed(1)}%"></div></div>
      <div class="m-val ${has ? '' : 'dim'}">${esc(valText)}</div>`;
  }

  function weekStats(items) {
    const rec = items.filter(i => SCORE[i.result] !== undefined);
    return {
      total: items.length, done: rec.length,
      o: rec.filter(i => i.result === '○').length,
      tri: rec.filter(i => i.result === '△').length,
      x: rec.filter(i => i.result === '×').length,
      rate: rec.length ? rec.reduce((s, i) => s + SCORE[i.result], 0) / rec.length : null,
    };
  }

  function renderThisWeek() {
    const el = $('sec-week');
    const w = S.week;
    if (!w || !w.ok || !Array.isArray(w.items)) {
      el.innerHTML = `<h2>今週</h2><p class="sub">今週の記録を読み込めませんでした（${esc(K.errorText(w && w.error))}）</p>`;
      return;
    }
    if (!w.items.length) {
      el.innerHTML = '<h2>今週</h2><p class="sub">今週の問題がまだありません</p>';
      return;
    }
    const st = weekStats(w.items);
    const today = K.iso(new Date());
    const days = [];
    for (const it of w.items) {
      let d = days.find(x => x.date === it.date);
      if (!d) { d = { date: it.date, weekday: it.weekday, items: [] }; days.push(d); }
      d.items.push(it);
    }
    const target = S.admin && S.admin.targets && S.admin.targets.find(t => t.week === (days[0] && days[0].date));
    let rows = '';
    for (const d of days) {
      const s = weekStats(d.items);
      const name = `${d.weekday} ${K.mmdd(d.date)}${d.date === today ? '<span class="today-mark">今日</span>' : ''}
        <small>${s.done ? `○${s.o} △${s.tri} ×${s.x}・正答率 ${pct(s.rate)}` : '未入力'}</small>`;
      rows += meterRow(name, s.done / s.total, `${s.done}/${s.total}`, { aria: `${K.mmdd(d.date)} ${s.done}/${s.total}問 記録済み` });
    }
    el.innerHTML = `
      <h2>今週（${K.mmdd(days[0].date)}〜${K.mmdd(days[days.length - 1].date)}）</h2>
      <p class="sub">今の記録です。棒は、その日の問題のうち ○△× を入れた割合。</p>
      <div class="kpis">
        <div class="kpi"><div class="k">記録した問題</div><div class="v">${st.done}<small> / ${st.total}</small></div></div>
        <div class="kpi"><div class="k">正答率</div><div class="v">${pct(st.rate)}</div></div>
        <div class="kpi"><div class="k">目標難易度</div><div class="v">${target && target.target != null ? Number(target.target).toFixed(2) : '—'}</div></div>
      </div>
      <div class="meters">${rows}</div>`;
  }

  function mergedWeeks() {
    let weeks = (S.admin.weeks || []).slice();
    if (S.week && S.week.ok && Array.isArray(S.week.items) && S.week.items.length) {
      const wk = S.week.items[0].date;
      const st = weekStats(S.week.items);
      const old = weeks.find(w => w.week === wk);
      const live = {
        week: wk, planned: st.total, recorded: st.done, o: st.o, tri: st.tri, x: st.x, rate: st.rate,
        avg_difficulty: old ? old.avg_difficulty : null, live: true,
      };
      weeks = weeks.filter(w => w.week !== wk).concat([live]);
    }
    return weeks.sort((x, y) => (x.week < y.week ? -1 : 1));
  }

  const DAY = 86400000;
  const GC = { left: 34, right: 40, top: 16, plot: 112, axis: 22 };
  const G = { weeks: [], xs: [], step: 0, gaps: [], charts: [], sel: -1, docBound: false };

  function weekEnd(isoDate) {
    const d = new Date(isoDate + 'T00:00:00');
    d.setDate(d.getDate() + 6);
    return K.iso(d);
  }

  function gy(c, v) {
    const y0 = GC.top, y1 = GC.top + GC.plot;
    const t = (Math.max(c.min, Math.min(c.max, v)) - c.min) / (c.max - c.min);
    return y1 - t * (y1 - y0);
  }

  function chartSvg(c, w, withAxis) {
    const x0 = GC.left, x1 = w - GC.right, y0 = GC.top, y1 = GC.top + GC.plot;
    const h = y1 + (withAxis ? GC.axis : 6);
    const xs = G.xs;
    const vals = G.weeks.map(wk => (wk[c.key] == null ? null : Number(wk[c.key])));
    const idx = vals.map((v, i) => (v == null ? -1 : i)).filter(i => i >= 0);
    const f = idx[0], l = idx[idx.length - 1];
    const aria = idx.length
      ? `${c.name}の推移: ${K.mmdd(G.weeks[f].week)}の週 ${c.fmt(vals[f])} から ${K.mmdd(G.weeks[l].week)}の週 ${c.fmt(vals[l])}`
      : `${c.name}: 記録なし`;
    let s = `<svg class="g-svg" data-key="${c.key}" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(aria)}">`;
    for (const i of G.gaps) {
      const a = xs[i - 1] + 9, b = xs[i] - 9;
      if (b <= a) continue;
      s += `<rect class="g-gap" x="${a.toFixed(1)}" y="${y0}" width="${(b - a).toFixed(1)}" height="${y1 - y0}" rx="3"/>`;
      if (!withAxis && b - a >= 34) s += `<text class="g-gaplabel" x="${((a + b) / 2).toFixed(1)}" y="${y0 + 12}" text-anchor="middle">お休み</text>`;
    }
    for (const v of c.ticks) {
      const yy = gy(c, v).toFixed(1);
      s += `<line class="g-grid" x1="${x0}" x2="${x1}" y1="${yy}" y2="${yy}"/>`;
      s += `<text class="g-tick" x="${x0 - 6}" y="${(Number(yy) + 3.5).toFixed(1)}" text-anchor="end">${c.tick(v)}</text>`;
    }
    let d = '', pen = false;
    vals.forEach((v, i) => {
      if (G.gaps.includes(i)) pen = false;
      if (v == null) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${xs[i].toFixed(1)} ${gy(c, v).toFixed(1)}`;
      pen = true;
    });
    if (d) s += `<path class="g-line" d="${d}"/>`;
    const showAll = G.step >= 14;
    for (const i of idx) {
      if (!showAll && i !== f && i !== l) continue;
      const part = c.key === 'rate' && G.weeks[i].live && G.weeks[i].recorded < G.weeks[i].planned;
      s += `<circle class="g-dot${part ? ' part' : ''}" cx="${xs[i].toFixed(1)}" cy="${gy(c, vals[i]).toFixed(1)}" r="4"/>`;
    }
    if (idx.length) {
      s += `<text class="g-end" x="${(xs[l] + 8).toFixed(1)}" y="${(gy(c, vals[l]) + 4).toFixed(1)}">${c.fmt(vals[l])}</text>`;
      if (f !== l) s += `<text class="g-start" x="${(xs[f] + 2).toFixed(1)}" y="${(gy(c, vals[f]) - 9).toFixed(1)}">${c.fmt(vals[f])}</text>`;
    }
    s += `<line class="g-xh" x1="0" x2="0" y1="${y0 - 6}" y2="${y1}" visibility="hidden"/>`;
    s += `<circle class="g-hl" r="5" cx="0" cy="0" visibility="hidden"/>`;
    if (withAxis) {
      let lastX = -99, lastM = '';
      G.weeks.forEach((wk, i) => {
        const m = String(Number(wk.week.slice(5, 7)));
        if (m === lastM || xs[i] - lastX < 30) return;
        s += `<text class="g-tick" x="${xs[i].toFixed(1)}" y="${y1 + 16}" text-anchor="middle">${m}月</text>`;
        lastX = xs[i];
        lastM = m;
      });
    }
    return s + '</svg>';
  }

  function growthLayout(w) {
    const x0 = GC.left, x1 = w - GC.right;
    let slot = 0;
    const slots = [], gaps = [];
    G.weeks.forEach((wk, i) => {
      if (i > 0) {
        const days = (Date.parse(wk.week) - Date.parse(G.weeks[i - 1].week)) / DAY;
        if (days > 7.5) { gaps.push(i); slot += 1; }
        slot += 1;
      }
      slots.push(slot);
    });
    G.step = slot > 0 ? (x1 - x0) / slot : x1 - x0;
    G.xs = slots.map(v => (slot > 0 ? x0 + v * G.step : (x0 + x1) / 2));
    G.gaps = gaps;
  }

  function renderGrowthCharts() {
    const root = $('growth');
    if (!root) return;
    const w = Math.max(240, Math.floor(root.clientWidth));
    growthLayout(w);
    G.charts = [
      { key: 'avg_difficulty', name: '難しさ', desc: 'その週に出した問題の平均', min: 0.2, max: 1.0,
        ticks: [0.2, 0.4, 0.6, 0.8, 1.0], tick: v => v.toFixed(1), fmt: v => v.toFixed(2) },
      { key: 'rate', name: '正答率', desc: '○=1・△=0.5・×=0 の平均', min: 0, max: 1,
        ticks: [0, 0.25, 0.5, 0.75, 1], tick: v => Math.round(v * 100) + '%', fmt: v => Math.round(v * 100) + '%' },
    ];
    root.innerHTML = G.charts.map((c, k) => `
      <div class="g-head"><span class="g-name">${c.name}</span><span class="g-desc">${c.desc}</span></div>
      ${chartSvg(c, w, k === G.charts.length - 1)}`).join('') + '<div class="g-tip" id="g-tip" hidden></div>';
    if (G.sel >= G.weeks.length) G.sel = -1;
    if (G.sel >= 0) growthSelect(G.sel, true);
  }

  function growthSelect(i, show) {
    const root = $('growth');
    if (!root) return;
    const tip = $('g-tip');
    const svgs = [...root.querySelectorAll('svg.g-svg')];
    if (!show || i < 0 || i >= G.weeks.length) {
      svgs.forEach(sv => {
        sv.querySelector('.g-xh').setAttribute('visibility', 'hidden');
        sv.querySelector('.g-hl').setAttribute('visibility', 'hidden');
      });
      if (tip) tip.hidden = true;
      return;
    }
    G.sel = i;
    const wk = G.weeks[i];
    const x = G.xs[i];
    svgs.forEach(sv => {
      const c = G.charts.find(cc => cc.key === sv.dataset.key);
      const xh = sv.querySelector('.g-xh');
      xh.setAttribute('x1', x.toFixed(1));
      xh.setAttribute('x2', x.toFixed(1));
      xh.setAttribute('visibility', 'visible');
      const hl = sv.querySelector('.g-hl');
      const v = wk[c.key];
      if (v == null) { hl.setAttribute('visibility', 'hidden'); return; }
      hl.setAttribute('cx', x.toFixed(1));
      hl.setAttribute('cy', gy(c, Number(v)).toFixed(1));
      hl.setAttribute('visibility', 'visible');
    });
    tip.textContent = '';
    const head = document.createElement('div');
    head.className = 'g-tip-h';
    head.textContent = `${K.mmdd(wk.week)}〜${K.mmdd(weekEnd(wk.week))}${wk.live ? '（今週）' : ''}`;
    tip.appendChild(head);
    for (const c of G.charts) {
      const row = document.createElement('div');
      row.className = 'g-tip-r';
      const b = document.createElement('b');
      b.textContent = wk[c.key] == null ? '—' : c.fmt(Number(wk[c.key]));
      const span = document.createElement('span');
      span.textContent = c.name;
      row.append(b, span);
      tip.appendChild(row);
    }
    const foot = document.createElement('div');
    foot.className = 'g-tip-f';
    foot.textContent = (wk.recorded ? `○${wk.o} △${wk.tri} ×${wk.x}・` : '') + `記録 ${wk.recorded}/${wk.planned}問`;
    tip.appendChild(foot);
    tip.hidden = false;
    const rw = root.clientWidth, tw = tip.offsetWidth;
    let left = x + 12;
    if (left + tw > rw) left = x - 12 - tw;
    tip.style.left = Math.max(0, left) + 'px';
    tip.style.top = (svgs[0] ? svgs[0].getBoundingClientRect().top - root.getBoundingClientRect().top : 0) + 'px';
  }

  function bindGrowth() {
    const root = $('growth');
    if (!root) return;
    const pick = ev => {
      const sv = root.querySelector('svg.g-svg');
      if (!sv || !G.xs.length) return -1;
      const px = ev.clientX - sv.getBoundingClientRect().left;
      let best = 0, bd = Infinity;
      G.xs.forEach((x, i) => { const dd = Math.abs(x - px); if (dd < bd) { bd = dd; best = i; } });
      return best;
    };
    root.addEventListener('pointerdown', ev => growthSelect(pick(ev), true));
    root.addEventListener('pointermove', ev => { if (ev.pointerType === 'mouse' || ev.buttons) growthSelect(pick(ev), true); });
    root.addEventListener('pointerleave', ev => { if (ev.pointerType === 'mouse') growthSelect(-1, false); });
    root.addEventListener('focus', () => growthSelect(G.sel >= 0 ? G.sel : G.weeks.length - 1, true));
    root.addEventListener('blur', () => growthSelect(-1, false));
    root.addEventListener('keydown', ev => {
      if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
      ev.preventDefault();
      const cur = G.sel >= 0 ? G.sel : G.weeks.length - 1;
      growthSelect(Math.max(0, Math.min(G.weeks.length - 1, cur + (ev.key === 'ArrowRight' ? 1 : -1))), true);
    });
    if (!G.docBound) {
      G.docBound = true;
      document.addEventListener('pointerdown', ev => {
        const r = $('growth');
        if (r && !r.contains(ev.target)) growthSelect(-1, false);
      });
      let t = null;
      window.addEventListener('resize', () => {
        clearTimeout(t);
        t = setTimeout(renderGrowthCharts, 150);
      });
    }
  }

  function renderWeeks() {
    const el = $('sec-weeks');
    const hint = S.admin.difficulty_scale;
    G.weeks = mergedWeeks();
    G.sel = -1;
    const weeks = G.weeks.slice().reverse();
    const row = w => meterRow(
      `${K.mmdd(w.week)}〜${w.live ? '<span class="today-mark">今週</span>' : ''}
       <small>${w.recorded}/${w.planned}問・難しさ${w.avg_difficulty != null ? Number(w.avg_difficulty).toFixed(2) : '—'}</small>`,
      w.rate, w.recorded ? pct(w.rate) : '—', { aria: `${K.mmdd(w.week)}の週 正答率 ${pct(w.rate)}` });
    if (!weeks.length) {
      el.innerHTML = '<h2>成長の推移</h2><p class="sub">まだ記録がありません</p>';
      return;
    }
    const hasPart = G.weeks.some(w => w.live && w.recorded < w.planned && w.rate != null);
    const hasGap = G.weeks.some((w, i) => i > 0 && (Date.parse(w.week) - Date.parse(G.weeks[i - 1].week)) / DAY > 7.5);
    const notes = [];
    if (hasPart) notes.push('白抜きの点は今週（記録の途中）です。');
    if (hasGap) notes.push('灰色の帯は、問題を出していない期間です。');
    if (hint) notes.push(`難しさの目盛り: ${esc(hint)}。`);
    el.innerHTML = `
      <h2>成長の推移</h2>
      <p class="sub">週ごとの変化です。難しさ（上）が上がっていても正答率（下）が大きく下がっていなければ、力がついています。点をさわると、その週の数字が出ます。</p>
      <div class="growth" id="growth" tabindex="0" aria-label="成長の推移のグラフ。左右の矢印キーで週を選べます"></div>
      ${notes.length ? `<p class="note">${notes.join('<br>')}</p>` : ''}
      <details class="more"><summary>数字で見る（${weeks.length}週・新しい週が上）</summary><div class="meters">${weeks.map(row).join('')}</div></details>`;
    renderGrowthCharts();
    bindGrowth();
  }

  function progress(b) {
    const total = b.problems || 0;
    const mst = b.mastered || 0;
    const done = Math.max(mst, b.tried == null ? b.shown || 0 : b.tried);
    return { total: total, mst: mst, prac: done - mst, none: Math.max(0, total - done) };
  }
  function progressText(p) { return `習得 ${p.mst}・練習中 ${p.prac}・まだ ${p.none}`; }
  function stackBar(p, name) {
    const seg = (cls, n) => (n ? `<i class="${cls}" style="flex-grow:${n}"></i>` : '');
    const t = `${name} 全${p.total}問: ${progressText(p)}`;
    return `<div class="st-bar" role="img" aria-label="${esc(t)}" title="${esc(t)}">${seg('st-m', p.mst)}${seg('st-p', p.prac)}${seg('st-n', p.none)}</div>`;
  }

  function renderUnits() {
    const el = $('sec-units');
    const a = S.admin;
    const items = (a.books || []).filter(b => b.owned).concat(a.extra_books || [])
      .map((b, i) => ({ i: i, no: b.no, title: b.title, p: progress(b) }));
    if (!items.length) { el.hidden = true; return; }
    const last = (a.units || []).reduce((m, u) => (u.last_date > m ? u.last_date : m), '');
    const sum = items.reduce((s, x) => {
      ['total', 'mst', 'prac', 'none'].forEach(k => { s[k] += x.p[k]; });
      return s;
    }, { total: 0, mst: 0, prac: 0, none: 0 });
    const r = (x, k) => x.p[k] / (x.p.total || 1);
    const started = items.filter(x => x.p.mst + x.p.prac > 0);
    const yet = items.filter(x => x.p.mst + x.p.prac === 0);
    if (S.pgSort !== 'no') started.sort((x, y) => r(y, 'mst') - r(x, 'mst') || r(y, 'prac') - r(x, 'prac') || x.i - y.i);
    const row = x => `<div class="st-name ${x.no ? 'st-ind' : ''}">${x.no ? `<span class="st-no">${x.no}</span>` : ''}${esc(x.title)}</div>${stackBar(x.p, x.title)}
      <span class="st-v">${x.p.mst}</span><span class="st-v">${x.p.prac}</span><span class="st-v">${x.p.none}</span>`;
    const head = `<div></div><div></div><span class="st-h"><i class="st-m"></i>習得</span><span class="st-h"><i class="st-p"></i>練習中</span><span class="st-h"><i class="st-n"></i>まだ</span>`;
    const tab = (v, t) => `<label class="chip"><input type="radio" name="pgsort" data-pgsort="${v}" ${(S.pgSort || 'rate') === v ? 'checked' : ''}><span>${t}</span></label>`;
    const weakNext = a.weak.next_week || [];
    el.innerHTML = `
      <h2>冊子ごとの習得状況</h2>
      <p class="sub">これまでの全期間${last ? `（${K.mmdd(last)} までの記録）` : ''}。数字は問題数。<br>
        練習中 = 採点したが、まだ習得していない問題。${a.mastery_text ? `<br>${esc(a.mastery_text)}。` : ''}</p>
      <div class="st-grid st-sum">${head}<div class="st-name">全${items.length}冊</div>${stackBar(sum, '全体')}
        <span class="st-v">${sum.mst}</span><span class="st-v">${sum.prac}</span><span class="st-v">${sum.none}</span></div>
      <div class="f-row st-sort"><span class="lbl">並び</span><div class="chips">${tab('rate', '習得の多い順')}${tab('no', '番号')}</div></div>
      <div class="st-grid">${started.map(row).join('')}</div>
      ${yet.length ? `<details class="more" ${S.pgOpen ? 'open' : ''}><summary>まだ始めていない冊子（${yet.length}冊）</summary><div class="st-grid">${yet.map(row).join('')}</div></details>` : ''}
      ${weakNext.length ? `<div class="weak-line st-weak">次の週に多めに出す苦手な単元: ${weakNext.map(w => `${esc(w.unit)}（${w.rate_pct}%・${w.n}問）`).join('、')}</div>` : ''}`;
    el.querySelectorAll('input[data-pgsort]').forEach(x => { x.onchange = () => { S.pgSort = x.dataset.pgsort; renderUnits(); }; });
    const d = el.querySelector('details');
    if (d) d.ontoggle = () => { S.pgOpen = d.open; };
  }

  const NUM_FIELDS = {
    target_difficulty:   { min: 0.2, max: 1.0, step: 0.01, digits: 2 },
    weekly_increase:     { min: 0, max: 0.05, step: 0.005, digits: 3 },
    easy_per_day:        { min: 0, max: 5, step: 1, digits: 0 },
    weak_units_count:    { min: 0, max: 5, step: 1, digits: 0 },
    weak_extra_per_week: { min: 0, max: 7, step: 1, digits: 0 },
    review_min_gap_days: { min: 1, max: 28, step: 1, digits: 0 },
    'mix.weekday.new':   { min: 0, max: 30, step: 1, digits: 0 },
    'mix.weekday.review':{ min: 0, max: 30, step: 1, digits: 0 },
    'mix.weekend.new':   { min: 0, max: 30, step: 1, digits: 0 },
    'mix.weekend.review':{ min: 0, max: 30, step: 1, digits: 0 },
    extra_per_day:       { min: 0, max: 5, step: 1, digits: 0 },
  };

  function hasExtra() { return !!(S.admin.extra_label && 'extra_per_day' in S.admin.settings); }
  function hasBooks() { return Array.isArray(S.admin.books) && S.admin.books.length > 0; }
  const LV = ['often', 'normal', 'off'];
  const LV_LABEL = { often: 'よく出す', normal: '出す', off: '出さない' };
  function cleanLevels(o) {
    const r = {};
    Object.keys(o || {}).forEach(k => { if (o[k] === 'often' || o[k] === 'off') r[k] = o[k]; });
    return r;
  }

  function baseValues() {
    const s = S.admin.settings;
    const next = (S.admin.targets || [])[1];
    const v = {
      target_difficulty: next ? Number(next.target) : Number(s.difficulty.base),
      weekly_increase: Number(s.weekly_increase || 0),
      daily_mix: JSON.parse(JSON.stringify(s.daily_mix)),
      easy_per_day: s.easy_per_day,
      required_genres: (s.required_genres || []).slice(),
      weak_units_count: s.weak_units_count,
      weak_extra_per_week: s.weak_extra_per_week,
      review_min_gap_days: s.review_min_gap_days,
    };
    if (hasExtra()) {
      v.extra_per_day = Number(s.extra_per_day) || 0;
      v.extra_mode = s.extra_mode === 'replace' ? 'replace' : 'add';
      v.extra_stars = (s.extra_stars || [1]).map(Number);
    }
    if (hasBooks()) v.book_levels = cleanLevels(s.book_levels);
    return v;
  }

  function same(key, x, y) {
    if (key === 'required_genres') return x.length === y.length && [...x].sort().join('|') === [...y].sort().join('|');
    if (key === 'extra_stars') return x.length === y.length && [...x].sort().join('|') === [...y].sort().join('|');
    if (key === 'extra_mode') return x === y;
    if (key === 'book_levels') {
      const a = cleanLevels(x), b = cleanLevels(y);
      const ks = Object.keys(a);
      return ks.length === Object.keys(b).length && ks.every(k => a[k] === b[k]);
    }
    if (key === 'daily_mix') return ['weekday', 'weekend'].every(d => x[d].new === y[d].new && x[d].review === y[d].review);
    return Math.abs(Number(x) - Number(y)) < 1e-9;
  }

  function diffChanges(form) {
    const base = baseValues();
    const ch = {};
    for (const k of Object.keys(base)) if (!same(k, form[k], base[k])) ch[k] = form[k];
    return ch;
  }

  function getVal(form, key) {
    if (key.startsWith('mix.')) { const [, d, t] = key.split('.'); return form.daily_mix[d][t]; }
    return form[key];
  }
  function setVal(form, key, v) {
    if (key.startsWith('mix.')) { const [, d, t] = key.split('.'); form.daily_mix[d][t] = v; return; }
    form[key] = v;
  }

  function stepper(key) {
    const f = NUM_FIELDS[key];
    const v = getVal(S.form, key);
    return `<span class="stepper">
      <button type="button" data-k="${key}" data-d="-1" aria-label="減らす">−</button>
      <input type="number" inputmode="decimal" data-k="${key}" value="${Number(v).toFixed(f.digits)}"
             min="${f.min}" max="${f.max}" step="${f.step}">
      <button type="button" data-k="${key}" data-d="1" aria-label="増やす">＋</button></span>`;
  }

  function fieldHtml(key, label, help, body) {
    return `<div class="field" data-field="${key}"><div class="f-head"><span class="f-label">${label}</span></div>
      ${body}<div class="f-help">${help}</div></div>`;
  }

  function renderSettings() {
    const el = $('sec-settings');
    const a = S.admin;
    if (!S.form) {
      S.form = Object.assign(baseValues(), JSON.parse(JSON.stringify((S.pending && S.pending.changes) || {})));
    }
    const t = a.targets || [];
    const hint = a.difficulty_scale;
    const genres = (a.genres || []);
    const known = new Set(genres.map(g => g.name));
    const extra = S.form.required_genres.filter(g => !known.has(g)).map(g => ({ name: g, has_material: false, units: [] }));
    const chips = genres.concat(extra).map(g => `
      <label class="chip ${g.has_material ? '' : 'nomat'}" title="${esc((g.units || []).join('・'))}">
        <input type="checkbox" data-genre="${esc(g.name)}" ${S.form.required_genres.includes(g.name) ? 'checked' : ''}>
        <span>${esc(g.name)}${g.has_material ? '' : '（教材なし）'}</span></label>`).join('');

    const pend = S.pending && S.pending.changes && Object.keys(S.pending.changes).length;
    const applied = a.admin_sync && a.admin_sync.log && a.admin_sync.log[0];
    el.innerHTML = `
      <h2>問題の出し方</h2>
      <p class="sub">ここで保存した設定は、<b>次の土曜の朝に作る問題集から</b>使われます（今週の問題は変わりません）。</p>
      ${pend ? `<div class="pending-box"><b>反映待ちの変更があります</b>（${esc(fmtTime(S.pending.updated_at))} 保存）<br>次の土曜の朝の問題作成で使われます。</div>` : ''}
      ${applied ? `<div class="applied-box">前回の反映: ${esc(applied)}</div>` : ''}
      ${fieldHtml('target_difficulty', '目標難易度',
        `次に作る週の難しさの目安です。今週 ${t[0] && t[0].target != null ? Number(t[0].target).toFixed(2) : '—'}、
         何も変えなければ次の週は ${t[1] ? Number(t[1].target).toFixed(2) : '—'}。${hint ? `目盛りは ${esc(hint)}。` : ''}`,
        `<div class="f-row">${stepper('target_difficulty')}</div>`)}
      ${fieldHtml('weekly_increase', '毎週の上がり幅',
        '目標難易度を毎週どれだけ上げるか。0 にすると上がらずに同じ難しさが続きます。',
        `<div class="f-row">${stepper('weekly_increase')}</div>`)}
      ${fieldHtml('daily_mix', '1日の枚数',
        '新規 = はじめての問題、復習 = 前にやった問題。復習が足りない日は新規で補います。',
        `<div class="f-row"><span class="lbl">平日</span>新規 ${stepper('mix.weekday.new')}</div>
         <div class="f-row"><span class="lbl"></span>復習 ${stepper('mix.weekday.review')} <span class="sum" id="sum-weekday"></span></div>
         <div class="f-row"><span class="lbl">土日</span>新規 ${stepper('mix.weekend.new')}</div>
         <div class="f-row"><span class="lbl"></span>復習 ${stepper('mix.weekend.review')} <span class="sum" id="sum-weekend"></span></div>`)}
      ${fieldHtml('easy_per_day', 'やさしめの問題（1日）',
        '目標よりやさしい問題を毎日何枚まぜるか。最初の方に出ます。',
        `<div class="f-row">${stepper('easy_per_day')}<span class="sum">枚</span></div>`)}
      ${fieldHtml('required_genres', '毎日必ず入れるジャンル',
        '選んだジャンルは毎日1問ずつ入ります。「教材なし」は教材を追加すると入るようになります。',
        `<div class="chips">${chips}</div>`)}
      ${fieldHtml('weak', '苦手な単元を多めに',
        '直近4週間で正答率が低い単元を選び、週に何日か「いつもの1問に +1問」します。単元の数を 0 にすると止まります。',
        `<div class="f-row"><span class="lbl">単元</span>${stepper('weak_units_count')}<span class="sum">つまで</span></div>
         <div class="f-row"><span class="lbl">追加</span>${stepper('weak_extra_per_week')}<span class="sum">日／週</span></div>`)}
      ${fieldHtml('review_min_gap_days', '復習に出すまでの日数',
        '前に出してからこの日数がたつまで、同じ問題は復習に出しません。',
        `<div class="f-row">${stepper('review_min_gap_days')}<span class="sum">日</span></div>`)}
      ${hasExtra() ? extraHtml() : ''}
      <div class="actions">
        <button class="primary" id="save-btn">保存する（次の土曜から）</button>
        ${pend ? '<button class="ghost" id="cancel-btn">反映待ちの変更をやめる</button>' : ''}
      </div>
      <div class="msg" id="save-msg"></div>`;

    el.querySelectorAll('.stepper button').forEach(b => {
      b.onclick = () => {
        const key = b.dataset.k, f = NUM_FIELDS[key];
        const v = clamp(key, Number(getVal(S.form, key)) + Number(b.dataset.d) * f.step);
        setVal(S.form, key, v);
        el.querySelector(`input[data-k="${key}"]`).value = v.toFixed(f.digits);
        updateMarks();
      };
    });
    el.querySelectorAll('.stepper input').forEach(inp => {
      inp.onchange = () => {
        const key = inp.dataset.k, f = NUM_FIELDS[key];
        const n = Number(inp.value);
        const v = clamp(key, isNaN(n) ? getVal(S.form, key) : n);
        setVal(S.form, key, v);
        inp.value = v.toFixed(f.digits);
        updateMarks();
      };
    });
    el.querySelectorAll('input[data-genre]').forEach(cb => {
      cb.onchange = () => {
        const g = cb.dataset.genre;
        S.form.required_genres = S.form.required_genres.filter(x => x !== g);
        if (cb.checked) S.form.required_genres.push(g);
        updateMarks();
      };
    });
    el.querySelectorAll('input[data-xmode]').forEach(rb => {
      rb.onchange = () => { if (rb.checked) { S.form.extra_mode = rb.dataset.xmode; updateMarks(); } };
    });
    el.querySelectorAll('input[data-xstar]').forEach(cb => {
      cb.onchange = () => {
        const n = Number(cb.dataset.xstar);
        S.form.extra_stars = S.form.extra_stars.filter(x => x !== n);
        if (cb.checked) S.form.extra_stars.push(n);
        S.form.extra_stars.sort();
        updateMarks();
      };
    });
    $('save-btn').onclick = () => save(diffChanges(S.form));
    if ($('cancel-btn')) $('cancel-btn').onclick = () => {
      S.form = baseValues();
      save({}, '反映待ちの変更をやめました');
    };
    updateMarks();
  }

  function extraHtml() {
    const a = S.admin;
    const name = esc(a.extra_label);
    const pool = a.extra_pool || {};
    const stars = [1, 2, 3].map(n => {
      const p = pool[String(n)];
      const cnt = p ? `（${p.problems}問${p.mastered ? `・習得 ${p.mastered}` : ''}）` : '';
      return `<label class="chip"><input type="checkbox" data-xstar="${n}" ${S.form.extra_stars.includes(n) ? 'checked' : ''}>
        <span>${'★'.repeat(n)}${cnt}</span></label>`;
    }).join('');
    const modes = [['add', 'いつもの枚数に足す'], ['replace', 'いつもの枚数の中に入れる']].map(([k, t]) =>
      `<label class="chip"><input type="radio" name="xmode" data-xmode="${k}" ${S.form.extra_mode === k ? 'checked' : ''}><span>${t}</span></label>`).join('');
    return fieldHtml('extra', `${name}の問題`,
      `毎日、${name}の問題を何枚入れるか。0 にすると入りません。<br>
       「足す」は 1日の枚数がその分ふえます。「中に入れる」は 1日の枚数は変えずに、復習（足りなければ新規）を減らして入れます。<br>
       ★は難しさ（★1 がやさしい）。選んだ★の中から、まだ出していない問題を中心に、前に出した問題の復習もまぜます（習得した問題は出ません）。`,
      `<div class="f-row"><span class="lbl">1日</span>${stepper('extra_per_day')}<span class="sum">枚</span></div>
       <div class="f-row"><span class="lbl">入れ方</span><div class="chips">${modes}</div></div>
       <div class="f-row"><span class="lbl">★</span><div class="chips">${stars}</div><span class="sum" id="sum-xstar"></span></div>`);
  }

  function bookRow(b) {
    const base = baseValues().book_levels || {};
    const cur = S.form.book_levels[String(b.no)] || 'normal';
    const was = base[String(b.no)] || 'normal';
    const cls = ['bk-row', b.owned ? '' : 'nown', cur === 'off' ? 'off' : '', cur === 'often' ? 'often' : '',
      cur !== was ? 'changed' : ''].filter(Boolean).join(' ');
    const head = `<div class="bk-head"><span class="bk-no">${b.no}</span><span class="bk-title">${esc(b.title)}</span>
      ${b.weak ? '<span class="tag-weak">⚠ 苦手</span>' : ''}${b.owned ? '' : '<span class="tag-nown">未所持</span>'}</div>`;
    const meta = `${esc(b.area)}・${esc(b.age)}`;
    if (!b.owned) return `<div class="${cls}" data-no="${b.no}">${head}<div class="bk-sub">${meta}</div></div>`;
    const pg = progress(b);
    const rate = b.n_recent ? `直近 ${pct(b.rate_recent)}（${b.n_recent}問）` : b.n_all ? `累計 ${pct(b.rate_all)}` : '記録なし';
    const wp = b.weak_page_count
      ? `・<span class="bk-weak">苦手頁 ${b.weak_pages.map(p => 'p' + p).join(' ')}</span>` : '';
    const seg = LV.map(l => `<label class="seg-i"><input type="radio" name="bk${b.no}" data-bk="${b.no}" value="${l}" ${cur === l ? 'checked' : ''}>
      <span>${LV_LABEL[l]}</span></label>`).join('');
    return `<div class="${cls}" data-no="${b.no}">${head}
      <div class="bk-sub">${meta}・習得 ${pg.mst}/${pg.total}・${rate}${wp}</div>
      <div class="bk-line">${stackBar(pg, b.title)}
      <div class="seg" role="radiogroup" aria-label="${esc(b.title)}の出し方">${seg}</div></div></div>`;
  }

  function renderBooks() {
    const el = $('sec-books');
    const all = S.admin.books;
    const owned = all.filter(b => b.owned);
    const lv = S.form.book_levels;
    const nOften = owned.filter(b => lv[String(b.no)] === 'often').length;
    const nOff = owned.filter(b => lv[String(b.no)] === 'off').length;
    let list = S.bk.view === 'owned' ? owned : S.bk.view === 'nown' ? all.filter(b => !b.owned) : all.slice();
    const ages = [...new Set(list.map(b => b.age).filter(Boolean))].sort();
    list = list.filter(b => !S.bk.ageOff[b.age]);
    const rk = b => (b.n_recent ? b.rate_recent : b.n_all ? b.rate_all : 9);
    const pr = b => { if (!b.owned) return 9; const p = progress(b); return (p.mst + p.prac) / (p.total || 1); };
    if (S.bk.sort === 'weak') list.sort((x, y) => (y.weak - x.weak) || (rk(x) - rk(y)) || (x.no - y.no));
    else if (S.bk.sort === 'progress') list.sort((x, y) => pr(x) - pr(y) || (x.no - y.no));
    else list.sort((x, y) => x.no - y.no);
    const tab = (k, t, v) => `<label class="chip"><input type="radio" name="${k}" data-${k}="${v}" ${S.bk[k] === v ? 'checked' : ''}><span>${t}</span></label>`;
    const pendBk = S.pending && S.pending.changes && 'book_levels' in S.pending.changes;
    el.innerHTML = `
      <h2>冊子（全${all.length}冊）</h2>
      <p class="sub">冊子毎に出題方法を選択。「よく出す」は週に数日1問追加（同じジャンル内でも優先）、「出す」は通常通り、「出さない」は出題対象外。
        保存した設定は次の土曜朝の問題集から反映。<br>
        棒の色は「冊子ごとの習得状況」と同じ。<span class="tag-weak">⚠ 苦手</span> は直近4週間の正答率が低い冊子、苦手頁は最後の結果が △× の頁。</p>
      <div class="bk-kpi">手持ち ${owned.length} / ${all.length}冊・よく出す ${nOften}・出さない ${nOff}</div>
      ${pendBk ? '<div class="pending-box">冊子の出題方法に反映待ちの変更あり（次の土曜朝から反映）</div>' : ''}
      <div class="f-row"><span class="lbl">表示</span><div class="chips">${tab('view', '手持ち', 'owned')}${tab('view', '未所持', 'nown')}${tab('view', '全部', 'all')}</div></div>
      <div class="f-row"><span class="lbl">対象</span><div class="chips">${ages.map(g => `<label class="chip"><input type="checkbox" data-age="${esc(g)}" ${S.bk.ageOff[g] ? '' : 'checked'}><span>${esc(g)}</span></label>`).join('')}</div><span class="sum">${list.length}冊</span></div>
      <div class="f-row"><span class="lbl">並び</span><div class="chips">${tab('sort', '番号', 'no')}${tab('sort', '苦手順', 'weak')}${tab('sort', '進捗の少ない順', 'progress')}</div></div>
      <div class="bk-list">${list.map(bookRow).join('') || '<p class="sub">ありません</p>'}</div>
      <div class="actions"><button class="primary" id="bk-save-btn">冊子の出題方法を保存（次の土曜から）</button></div>
      <div class="msg" id="bk-save-msg"></div>`;
    el.querySelectorAll('input[data-view]').forEach(r => { r.onchange = () => { S.bk.view = r.dataset.view; renderBooks(); }; });
    el.querySelectorAll('input[data-age]').forEach(r => { r.onchange = () => { S.bk.ageOff[r.dataset.age] = !r.checked; renderBooks(); }; });
    el.querySelectorAll('input[data-sort]').forEach(r => { r.onchange = () => { S.bk.sort = r.dataset.sort; renderBooks(); }; });
    renderBooksBind();
    $('bk-save-btn').onclick = () => save(diffChanges(S.form), null, 'bk');
    updateMarks();
  }

  function renderBooksBind() {
    const el = $('sec-books');
    el.querySelectorAll('input[data-bk]').forEach(r => {
      if (r.onchange) return;
      r.onchange = () => {
        if (!r.checked) return;
        const k = r.dataset.bk;
        if (r.value === 'normal') delete S.form.book_levels[k]; else S.form.book_levels[k] = r.value;
        r.closest('.bk-row').outerHTML = bookRow(S.admin.books.find(b => String(b.no) === k));
        renderBooksBind();
        updateMarks();
      };
    });
  }

  function updateBookMarks() {
    const el = $('sec-books');
    if (!el || el.hidden || !S.form || !S.form.book_levels) return;
    const owned = S.admin.books.filter(b => b.owned);
    const lv = S.form.book_levels;
    const k = el.querySelector('.bk-kpi');
    if (k) k.textContent = `手持ち ${owned.length} / ${S.admin.books.length}冊・よく出す ${owned.filter(b => lv[String(b.no)] === 'often').length}・出さない ${owned.filter(b => lv[String(b.no)] === 'off').length}`;
  }

  function clamp(key, v) {
    const f = NUM_FIELDS[key];
    const r = Math.round(v / f.step) * f.step;
    return Number(Math.min(f.max, Math.max(f.min, r)).toFixed(f.digits + 1));
  }

  function updateMarks() {
    const ch = diffChanges(S.form);
    document.querySelectorAll('.field').forEach(f => {
      const k = f.dataset.field;
      const on = k === 'weak' ? ('weak_units_count' in ch || 'weak_extra_per_week' in ch)
        : k === 'extra' ? ('extra_per_day' in ch || 'extra_mode' in ch || 'extra_stars' in ch) : (k in ch);
      f.classList.toggle('changed', on);
    });
    let ok = true;
    for (const d of ['weekday', 'weekend']) {
      const m = S.form.daily_mix[d], sum = m.new + m.review;
      const el = $('sum-' + d);
      const bad = sum < 1 || sum > 30;
      if (bad) ok = false;
      let add = '';
      if (hasExtra() && S.form.extra_per_day > 0) {
        add = S.form.extra_mode === 'add'
          ? `（＋${esc(S.admin.extra_label)} ${S.form.extra_per_day}枚 = ${sum + S.form.extra_per_day}枚）`
          : `（うち${esc(S.admin.extra_label)} ${S.form.extra_per_day}枚）`;
      }
      if (el) { el.innerHTML = `= 1日 ${sum}枚${bad ? '（1〜30枚にしてください）' : add}`; el.classList.toggle('bad', bad); }
    }
    if (hasExtra()) {
      const xs = $('sum-xstar');
      const none = S.form.extra_stars.length === 0;
      if (none) ok = false;
      if (xs) { xs.textContent = none ? '1つ以上えらんでください' : ''; xs.classList.toggle('bad', none); }
    }
    $('save-btn').disabled = !ok;
    if ($('bk-save-btn')) $('bk-save-btn').disabled = !ok || !('book_levels' in ch);
    updateBookMarks();
  }

  function fmtTime(isoStr) {
    const m = String(isoStr || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    return m ? `${Number(m[2])}/${Number(m[3])} ${m[4]}:${m[5]}` : String(isoStr || '');
  }

  async function save(changes, okText, where) {
    const pre = where === 'bk' ? 'bk-' : '';
    const msg = $(pre + 'save-msg');
    const btn = $(pre + 'save-btn');
    btn.disabled = true;
    msg.className = 'msg';
    msg.textContent = '保存中…';
    try {
      const r = await K.post('save_settings', { changes: changes });
      if (!r || !r.ok) throw new Error(K.errorText(r && r.error) + (r && r.key ? `（${r.key}）` : ''));
      S.pending = r.pending;
      S.form = null;
      renderSettings();
      if (hasBooks()) renderBooks();
      const m = $(pre + 'save-msg');
      m.className = 'msg ok';
      m.textContent = okText || (r.pending ? '保存しました。次の土曜の朝の問題作成から使われます' : '変更はありませんでした');
    } catch (e) {
      msg.className = 'msg err';
      msg.textContent = '保存できませんでした: ' + e.message;
      btn.disabled = false;
    }
  }

  function layout() {
    $('main').innerHTML = `
      <section class="sec" id="sec-view"></section>
      <section class="sec" id="sec-rep" hidden></section>
      <section class="sec" id="sec-week"><h2>今週</h2><p class="sub">読み込み中…</p></section>
      <section class="sec" id="sec-print"><h2>印刷</h2><p class="sub">読み込み中…</p></section>
      <section class="sec" id="sec-weeks"><h2>成長の推移</h2><p class="sub">読み込み中…</p></section>
      <section class="sec" id="sec-units"><h2>冊子ごとの習得状況</h2><p class="sub">読み込み中…</p></section>
      <section class="sec" id="sec-books" hidden><h2>冊子</h2><p class="sub">読み込み中…</p></section>
      <section class="sec" id="sec-settings"><h2>問題の出し方</h2><p class="sub">読み込み中…</p></section>`;
  }

  function renderView() {
    const el = $('sec-view');
    const v = K.pref('wr1', 'k') === 'h' ? 'h' : 'k';
    const opt = (val, name) => `<label class="seg-i"><input type="radio" name="wr" value="${val}" ${v === val ? 'checked' : ''}><span>${name}</span></label>`;
    el.innerHTML = `<h2>採点画面の表示</h2>
      <div class="vw-row"><span>問題文</span><div class="seg" role="radiogroup" aria-label="問題文">${opt('k', '漢字')}${opt('h', 'ひらがな')}</div></div>
      <div class="vw-ex">${v === 'k' ? '例：左の絵と同じものに○をつけてください。' : '例：ひだりのえとおなじものに○をつけてください。'}</div>
      <p class="note">押すとすぐ変わります。このスマホだけの設定です。</p>`;
    el.querySelectorAll('input[name="wr"]').forEach(i => {
      i.onchange = () => {
        K.setPref('wr1', i.value);
        renderView();
        const on = el.querySelector('input:checked');
        if (on) on.focus({ preventScroll: true });
      };
    });
  }

  function renderReports(reports) {
    const el = $('sec-rep');
    if (!reports || typeof reports !== 'object') { el.hidden = true; return; }
    const bookOf = new Map();
    for (const b of (S.admin && S.admin.books) || []) (b.units || []).forEach((u, i) => bookOf.set(u, `冊子${b.no} ${i ? u : b.title}`));
    const keys = Object.keys(reports).sort((a, b) => String(reports[b].at || '').localeCompare(String(reports[a].at || '')));
    el.hidden = false;
    el.innerHTML = `<h2>出題から除いた問題（${keys.length}問）</h2>` + (keys.length
      ? `<ul class="rep-list">${keys.map((k, i) => {
        const at = k.lastIndexOf('|');
        const unit = k.slice(0, at);
        const why = reports[k].reason;
        return `<li><span>${esc(bookOf.get(unit) || unit)} P.${esc(k.slice(at + 1))}${why ? `（${esc(why)}）` : ''}</span><button type="button" data-i="${i}">出題に戻す</button></li>`;
      }).join('')}</ul>`
      : '<p class="note">採点画面で報告した問題がここに並びます。</p>');
    el.querySelectorAll('button[data-i]').forEach(b => {
      b.onclick = async () => {
        b.disabled = true;
        K.toast('保存中…');
        try {
          const r = await K.post('save_report', { key: keys[Number(b.dataset.i)], on: false });
          if (!r || !r.ok) throw new Error(K.errorText(r && r.error));
          renderReports(r.reports || {});
          K.toast('出題に戻しました', 'ok', 1500);
        } catch (e) {
          b.disabled = false;
          K.toast(`戻せませんでした（${e.message}）`, 'err', 6000);
        }
      };
    });
  }

  async function start() {
    if (!K.conn) return;
    document.title = '管理';
    $('back').href = K.linkTo('./');
    layout();
    renderView();
    if (window.Prints) window.Prints.start($('sec-print'));
    const [wk, ad] = await Promise.allSettled([K.get('load_week', {}), K.get('get_admin')]);
    S.week = wk.status === 'fulfilled' ? wk.value : { ok: false, error: wk.reason && wk.reason.message };
    const adm = ad.status === 'fulfilled' ? ad.value : { ok: false, error: ad.reason && ad.reason.message };
    renderThisWeekSafe();
    S.admin = adm.admin_data || null;
    renderReports(adm.reports);
    if (!adm.ok || !adm.admin_data) {
      const why = !adm.ok ? K.errorText(adm.error)
        : 'まだデータがありません。毎週土曜の朝に作られます';
      for (const id of ['sec-weeks', 'sec-units', 'sec-settings']) {
        $(id).querySelector('.sub').textContent = why;
      }
      return;
    }
    S.admin = adm.admin_data;
    S.pending = adm.pending;
    $('stamp').textContent = `データ ${fmtTime(S.admin.generated_at)} 時点`;
    renderThisWeekSafe();
    renderWeeks();
    renderUnits();
    renderSettings();
    if (hasBooks()) { $('sec-books').hidden = false; renderBooks(); }
  }

  function renderThisWeekSafe() {
    try { renderThisWeek(); } catch (e) { $('sec-week').innerHTML = `<h2>今週</h2><p class="sub">表示できませんでした: ${esc(e.message)}</p>`; }
  }

  start();
})();
