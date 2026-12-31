(function (global) {
  'use strict';

  const STORE_KEY = 'c1';
  const ID_RE = /^[A-Za-z0-9_-]{10,200}$/;

  function hashOf(c) {
    return '#k=' + encodeURIComponent(c.k) + '&api=' + c.api;
  }

  function parseLink(hash) {
    if (!hash) return null;
    const p = new URLSearchParams(String(hash).replace(/^#/, ''));
    if (p.get('k') && ID_RE.test(p.get('api') || '')) return { k: p.get('k'), api: p.get('api') };
    return null;
  }

  function save(c) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(c)); } catch (e) { }
  }

  function load() {
    const fromHash = parseLink(location.hash);
    if (fromHash) { save(fromHash); return fromHash; }
    let c = null;
    try { c = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch (e) { c = null; }
    if (c && c.k && ID_RE.test(c.api || '')) {
      history.replaceState(null, '', location.pathname + location.search + hashOf(c));
      return c;
    }
    return null;
  }

  const conn = load();

  if (conn) {
    document.documentElement.classList.add('ok');
    const m = document.createElement('meta');
    m.name = 'apple-mobile-web-app-title';
    m.content = '採点';
    document.head.appendChild(m);
  }

  function apiUrl() {
    return 'https://script.google.com/macros/s/' + conn.api + '/exec';
  }

  async function call(method, action, params, ms) {
    if (!conn) throw new Error('接続先がわかりません');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms || 45000);
    try {
      let res;
      if (method === 'GET') {
        const q = new URLSearchParams(Object.assign({ action: action, t: conn.k }, params || {}));
        res = await fetch(apiUrl() + '?' + q.toString(), { signal: ctrl.signal });
      } else {
        res = await fetch(apiUrl(), {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(Object.assign({ action: action, t: conn.k }, params || {})),
          signal: ctrl.signal,
        });
      }
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); } catch (e) {
        throw new Error('想定外の返事がありました');
      }
      return data;
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('時間がかかりすぎたので中断しました。電波のよい所でもう一度お試しください');
      if (e instanceof TypeError) throw new Error('通信できませんでした。電波を確認して、もう一度お試しください');
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  function errorText(code) {
    const map = {
      unauthorized: '合言葉が違います。リンクから開き直してください',
      unknown_action: '更新が必要です',
      week_folder_not_found: 'この週の問題集がまだありません',
      spreadsheet_not_found: 'この週の記録が見つかりません',
      print_not_found: 'PDF が見つかりませんでした',
      invalid_print: 'PDF が見つかりませんでした',
    };
    return map[code] || String(code || '不明なエラー');
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function linkTo(page) {
    return page + (conn ? hashOf(conn) : '');
  }

  let toastTimer = null;
  function toast(text, kind, ms) {
    let el = document.getElementById('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    clearTimeout(toastTimer);
    if (!text) { el.className = ''; return; }
    el.textContent = text;
    el.className = 'show' + (kind ? ' ' + kind : '');
    if (ms) toastTimer = setTimeout(() => { el.className = ''; }, ms);
  }

  function pref(key, def) {
    try { return localStorage.getItem(key) || def; } catch (e) { return def; }
  }
  function setPref(key, v) {
    try { localStorage.setItem(key, v); } catch (e) { }
  }

  function weekStartOf(d) {
    const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    x.setDate(x.getDate() - ((x.getDay() + 1) % 7));
    return x;
  }
  function iso(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function mmdd(isoDate) {
    const [, m, d] = String(isoDate).split('-');
    return Number(m) + '/' + Number(d);
  }

  global.App = {
    conn: conn,
    get: (action, params, ms) => call('GET', action, params, ms),
    post: (action, params) => call('POST', action, params),
    errorText, escapeHtml, linkTo, toast, pref, setPref, weekStartOf, iso, mmdd,
  };
})(window);
