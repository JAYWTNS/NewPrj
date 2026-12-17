/* 저장 데이터의 검증·변환과 내보내기 형식. 화면과 무관한 순수 함수만 둔다. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Store = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const VERSION = 2;
  const STORE_KEY = 'moabogi.v1';
  const THEME_KEYS = ['info', 'place', 'skill'];
  const EDIT_KEYS = ['name', 'address', 'hours', 'title'];

  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

  /** http, https 주소만 통과시킨다. 그 밖의 형식(javascript: 등)은 빈 문자열로 바꾼다. */
  function safeUrl(value) {
    const s = String(value == null ? '' : value).trim();
    if (!s) return '';
    try {
      const u = new URL(s);
      return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : '';
    } catch (e) {
      return '';
    }
  }

  function normalizePost(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const caption = str(raw.caption, 5000).trim();
    if (!caption) return null;
    let coords = null;
    if (Array.isArray(raw.coords) && raw.coords.length === 2) {
      const [lat, lng] = raw.coords.map(Number);
      if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) coords = [lat, lng];
    }
    const edits = {};
    if (raw.edits && typeof raw.edits === 'object') {
      for (const k of EDIT_KEYS) if (typeof raw.edits[k] === 'string' && raw.edits[k].trim()) edits[k] = raw.edits[k].trim().slice(0, 200);
    }
    const checked = Array.isArray(raw.checked)
      ? Array.from(new Set(raw.checked.filter((n) => Number.isInteger(n) && n >= 0 && n < 500))).sort((a, b) => a - b)
      : [];
    return { id: str(raw.id, 40) || uid(), url: safeUrl(raw.url), caption, coords, edits, checked };
  }

  function normalizeCollection(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const themeOk = THEME_KEYS.includes(raw.theme);
    return {
      id: str(raw.id, 40) || uid(),
      name: str(raw.name, 60).trim() || '이름 없는 컬렉션',
      theme: themeOk ? raw.theme : 'info',
      themeAuto: themeOk ? raw.themeAuto !== false : true,
      posts: (Array.isArray(raw.posts) ? raw.posts : []).map(normalizePost).filter(Boolean),
    };
  }

  /** 어떤 모양의 값이 들어와도 화면이 쓸 수 있는 상태로 바꾼다. 쓸 수 없으면 null. */
  function normalize(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.collections)) return null;
    const seen = new Set();
    const collections = raw.collections.map(normalizeCollection).filter(Boolean);
    for (const c of collections) {
      while (seen.has(c.id)) c.id = uid();
      seen.add(c.id);
      const postIds = new Set();
      for (const p of c.posts) {
        while (postIds.has(p.id)) p.id = uid();
        postIds.add(p.id);
      }
    }
    const currentId = collections.some((c) => c.id === raw.currentId) ? raw.currentId : (collections[0] ? collections[0].id : null);
    return { version: VERSION, collections, currentId };
  }

  const emptyState = () => ({ version: VERSION, collections: [], currentId: null });

  function exportData(state) {
    return JSON.stringify({ app: 'moabogi', version: VERSION, exportedAt: new Date().toISOString(), collections: state.collections }, null, 2);
  }
  function importData(text) {
    let raw;
    try { raw = JSON.parse(text); } catch (e) { throw new Error('JSON 형식이 아닌 파일이에요.'); }
    const state = normalize(raw);
    if (!state) throw new Error('모아보기 백업 파일이 아니에요.');
    return state;
  }

  /** 엑셀·구글 시트가 수식으로 실행하지 않도록 =, +, -, @ 로 시작하는 값 앞에 작은따옴표를 붙인다. */
  function cell(value) {
    const s = String(value == null ? '' : value);
    return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
  }
  function toDelimited(header, rows, sep) {
    const esc = (v) => {
      const s = cell(v);
      return /["\n\r\t,]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    return [header, ...rows].map((row) => row.map(esc).join(sep)).join('\r\n');
  }

  return { VERSION, STORE_KEY, uid, safeUrl, normalize, emptyState, exportData, importData, cell, toDelimited };
});
