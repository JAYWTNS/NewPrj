(function () {
  'use strict';

  const STORE_KEY = 'moabogi.v1';
  const { THEMES, detectTheme, parsePost, isInstagramUrl } = window.Parser;
  const $ = (sel) => document.querySelector(sel);

  let state = load();
  let map = null;
  let markers = {};
  let activePlaceId = null;
  let pickingId = null;
  const openLessons = new Set();

  /* ---------- 저장 ---------- */
  function load() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORE_KEY));
      if (raw && Array.isArray(raw.collections)) return raw;
    } catch (e) { /* 저장소를 못 쓰는 환경이면 메모리로만 동작 */ }
    return { collections: [], currentId: null };
  }
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* 무시 */ }
  }
  const uid = () => Math.random().toString(36).slice(2, 10);
  const current = () => state.collections.find((c) => c.id === state.currentId) || null;

  /* ---------- DOM 도우미 ---------- */
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
    for (const c of children.flat()) {
      if (c == null || c === false) continue;
      el.append(c.nodeType ? c : document.createTextNode(String(c)));
    }
    return el;
  }

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2400);
  }

  /** 확인 창 대신 두 번 눌러 확정하는 버튼. */
  function confirmable(btn, label, action) {
    let armed = false;
    let timer;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!armed) {
        armed = true;
        btn.dataset.label = btn.textContent;
        btn.textContent = label;
        timer = setTimeout(() => { armed = false; btn.textContent = btn.dataset.label; }, 3000);
        return;
      }
      clearTimeout(timer);
      armed = false;
      btn.textContent = btn.dataset.label;
      action();
    });
  }

  function sourceLink(post) {
    if (!post.url) return h('span', { class: 'form-msg' }, '링크 없음');
    return h('a', { class: 'src', href: post.url, target: '_blank', rel: 'noopener noreferrer' }, '원본 보기 ↗');
  }
  function tagsOf(tags) {
    return tags.map((t) => h('span', { class: 'tag' }, '#' + t));
  }
  function removeBtn(col, post) {
    const b = h('button', { class: 'x', type: 'button', title: '게시물 삭제', 'aria-label': '게시물 삭제' }, '×');
    confirmable(b, '삭제?', () => {
      col.posts = col.posts.filter((p) => p.id !== post.id);
      autoTheme(col);
      save();
      render();
    });
    return b;
  }

  /* ---------- 컬렉션 조작 ---------- */
  function autoTheme(col) {
    if (col.themeAuto) col.theme = detectTheme(col.name, col.posts.map((p) => p.caption));
  }
  function addCollection(name, posts) {
    const col = {
      id: uid(), name, theme: 'info', themeAuto: true,
      posts: (posts || []).map((p) => ({ id: uid(), url: p.url || '', caption: p.caption, coords: p.coords || null, checked: [] })),
    };
    autoTheme(col);
    state.collections.push(col);
    return col;
  }
  function loadSamples() {
    const have = new Set(state.collections.map((c) => c.name));
    let first = null;
    for (const s of window.SAMPLES) {
      if (have.has(s.name)) continue;
      const col = addCollection(s.name, s.posts);
      first = first || col;
    }
    if (first) state.currentId = first.id;
    else if (!current() && state.collections[0]) state.currentId = state.collections[0].id;
    save();
    render();
    toast(first ? '샘플 컬렉션을 불러왔어요' : '샘플이 이미 들어 있어요');
  }
  function newCollection() {
    const col = addCollection('새 컬렉션', []);
    state.currentId = col.id;
    save();
    render();
    const input = $('#col-name');
    input.focus();
    input.select();
    $('#add-panel').open = true;
  }

  /* ---------- 전체 렌더 ---------- */
  function render() {
    renderSidebar();
    const col = current();
    $('#empty').hidden = !!col;
    $('#workspace').hidden = !col;
    if (!col) { destroyMap(); return; }

    const nameInput = $('#col-name');
    if (document.activeElement !== nameInput) nameInput.value = col.name;
    renderThemeSwitch(col);
    renderView(col);
  }

  function renderSidebar() {
    const list = $('#collection-list');
    list.replaceChildren(...state.collections.map((c) =>
      h('li', null,
        h('button', {
          type: 'button', 'aria-current': c.id === state.currentId ? 'true' : null,
          onclick: () => { state.currentId = c.id; activePlaceId = null; pickingId = null; save(); render(); },
        },
          h('span', { class: 'ico' }, THEMES[c.theme].icon),
          h('span', { class: 'nm' }, c.name || '이름 없음'),
          h('span', { class: 'cnt' }, c.posts.length))
      )));
  }

  function renderThemeSwitch(col) {
    $('#theme-switch').replaceChildren(...Object.entries(THEMES).map(([key, t]) =>
      h('button', {
        type: 'button', role: 'tab', 'aria-selected': String(col.theme === key), title: t.desc,
        onclick: () => { col.theme = key; col.themeAuto = false; save(); render(); },
      }, t.icon + ' ' + t.label)));
    $('#theme-hint').textContent = col.themeAuto
      ? '이름과 내용을 보고 자동으로 골랐어요'
      : '직접 고른 보기 방식이에요';
  }

  function renderView(col) {
    const view = $('#view');
    if (col.theme !== 'place') destroyMap();
    if (!col.posts.length) {
      destroyMap();
      view.replaceChildren(h('div', { class: 'view-empty' },
        '아직 게시물이 없어요. 위의 "+ 게시물 추가"에서 링크와 캡션을 붙여 넣어 보세요.'));
      return;
    }
    if (col.theme === 'place') renderMapView(col, view);
    else if (col.theme === 'skill') renderSkillView(col, view);
    else renderSheetView(col, view);
  }

  /* ---------- 시트 ---------- */
  function sheetRows(col) {
    return col.posts.map((p, i) => {
      const d = parsePost('info', p.caption);
      return { no: i + 1, title: d.title, points: d.points, tags: d.tags, url: p.url, post: p };
    });
  }
  function toDelimited(rows, sep) {
    const esc = (v) => {
      const s = String(v == null ? '' : v);
      return /["\n\r\t,]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const head = ['번호', '제목', '핵심 내용', '태그', '링크'];
    const body = rows.map((r) => [r.no, r.title, r.points.join('\n'), r.tags.map((t) => '#' + t).join(' '), r.url]);
    return [head, ...body].map((row) => row.map(esc).join(sep)).join('\r\n');
  }
  function renderSheetView(col, view) {
    const rows = sheetRows(col);
    const bar = h('div', { class: 'view-bar' },
      h('span', { class: 'meta' }, '게시물 ' + rows.length + '개를 표로 정리했어요'),
      h('div', { class: 'actions' },
        h('button', {
          class: 'btn btn-sm', type: 'button',
          onclick: async () => {
            try {
              await navigator.clipboard.writeText(toDelimited(rows, '\t'));
              toast('복사했어요. 구글 시트에 붙여 넣으세요');
            } catch (e) { toast('복사하지 못했어요. CSV 내려받기를 써 주세요'); }
          },
        }, '시트용 복사'),
        h('button', {
          class: 'btn btn-sm', type: 'button',
          onclick: () => {
            const blob = new Blob(['\ufeff' + toDelimited(rows, ',')], { type: 'text/csv;charset=utf-8' });
            const a = h('a', { href: URL.createObjectURL(blob), download: (col.name || 'collection') + '.csv' });
            document.body.append(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(a.href), 1000);
          },
        }, 'CSV 내려받기')));

    const table = h('table', { class: 'sheet' },
      h('thead', null, h('tr', null,
        ['#', '제목', '핵심 내용', '태그', '원본', ''].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', null, rows.map((r) => h('tr', null,
        h('td', { class: 'no' }, r.no),
        h('td', { class: 'title' }, r.title),
        h('td', null, r.points.length ? h('ul', null, r.points.map((p) => h('li', null, p))) : '—'),
        h('td', null, tagsOf(r.tags)),
        h('td', null, sourceLink(r.post)),
        h('td', null, removeBtn(col, r.post))))));
    view.replaceChildren(bar, h('div', { class: 'sheet-wrap' }, table));
  }

  /* ---------- 지도 ---------- */
  function destroyMap() {
    if (map) { map.stop(); map.off(); map.remove(); map = null; markers = {}; }
    document.body.classList.remove('picking');
  }
  function pinIcon(n) {
    return L.divIcon({
      className: '', iconSize: [28, 28], iconAnchor: [14, 28], popupAnchor: [0, -26],
      html: '<div class="num-pin"><span>' + Number(n) + '</span></div>',
    });
  }
  async function geocode(query) {
    const url = 'https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=ko&countrycodes=kr&q=' +
      encodeURIComponent(query);
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error('geocode ' + res.status);
    const hit = (await res.json())[0];
    return hit ? [Number(hit.lat), Number(hit.lon)] : null;
  }

  function renderMapView(col, view) {
    const places = col.posts.map((p, i) => ({ post: p, no: i + 1, d: parsePost('place', p.caption) }));
    const located = places.filter((x) => x.post.coords);

    const bar = h('div', { class: 'view-bar' },
      h('span', { class: 'meta' },
        '장소 ' + places.length + '곳 중 ' + located.length + '곳을 지도에 표시했어요' +
        (pickingId ? ' · 지도에서 위치를 눌러 주세요' : '')),
      h('div', { class: 'actions' },
        pickingId && h('button', { class: 'btn btn-sm', type: 'button', onclick: () => { pickingId = null; render(); } }, '위치 찍기 취소')));

    const list = h('div', { class: 'place-list' }, places.map(({ post, no, d }) => {
      const rowsDl = [];
      if (d.address) rowsDl.push(h('dt', null, '📍'), h('dd', null, d.address));
      if (d.hours) rowsDl.push(h('dt', null, '🕒'), h('dd', null, d.hours));
      if (d.menu.length) {
        rowsDl.push(h('dt', null, '🍽'), h('dd', null, h('ul', { class: 'menu' },
          d.menu.map((m) => h('li', null, h('span', null, m.name), h('b', null, m.price))))));
      }
      if (d.notes.length) rowsDl.push(h('dt', null, '📝'), h('dd', null, d.notes.join(' · ')));

      const foot = h('div', { class: 'place-foot' }, sourceLink(post),
        h('a', {
          class: 'src', target: '_blank', rel: 'noopener noreferrer',
          href: 'https://map.kakao.com/?q=' + encodeURIComponent(d.address || d.name),
          onclick: (e) => e.stopPropagation(),
        }, '카카오맵 ↗'));
      if (!post.coords) {
        foot.append(h('span', { class: 'warn' }, '위치 미확인'));
        if (d.address) {
          foot.append(h('button', {
            class: 'btn btn-sm', type: 'button',
            onclick: async (e) => {
              e.stopPropagation();
              e.currentTarget.disabled = true;
              e.currentTarget.textContent = '찾는 중…';
              try {
                const hit = await geocode(d.address);
                if (hit) { post.coords = hit; activePlaceId = post.id; save(); toast('위치를 찾았어요'); }
                else toast('주소로 찾지 못했어요. 지도에서 직접 찍어 주세요');
              } catch (err) { toast('위치 검색에 연결하지 못했어요. 지도에서 직접 찍어 주세요'); }
              render();
            },
          }, '주소로 위치 찾기'));
        }
        foot.append(h('button', {
          class: 'btn btn-sm', type: 'button',
          onclick: (e) => { e.stopPropagation(); pickingId = post.id; render(); },
        }, pickingId === post.id ? '지도를 눌러 주세요' : '지도에서 직접 찍기'));
      }

      return h('article', {
        class: 'place' + (activePlaceId === post.id ? ' active' : ''),
        onclick: () => { activePlaceId = post.id; focusPlace(post); markActive(); },
        'data-id': post.id,
      },
        h('div', { class: 'place-top' },
          h('span', { class: 'pin-no' + (post.coords ? '' : ' off') }, no),
          h('div', { style: 'flex:1;min-width:0' }, h('h3', null, d.name), h('span', { class: 'cat' }, d.category)),
          removeBtn(col, post)),
        rowsDl.length ? h('dl', null, rowsDl) : null,
        d.tags.length ? h('div', { style: 'margin-top:8px' }, tagsOf(d.tags)) : null,
        foot);
    }));

    const mapEl = h('div', { id: 'map', role: 'application', 'aria-label': '장소 지도' });
    destroyMap();
    view.replaceChildren(bar, h('div', { class: 'map-layout' }, list, mapEl));
    document.body.classList.toggle('picking', !!pickingId);

    map = L.map(mapEl, { scrollWheelZoom: true }).setView([37.5665, 126.978], 12);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> 기여자',
    }).addTo(map);

    for (const { post, no, d } of located) {
      const popup = h('div', null, h('strong', null, d.name), d.address ? h('div', null, d.address) : null);
      markers[post.id] = L.marker(post.coords, { icon: pinIcon(no), title: d.name })
        .addTo(map).bindPopup(popup)
        .on('click', () => { activePlaceId = post.id; markActive(true); });
    }
    if (located.length) {
      map.fitBounds(L.latLngBounds(located.map((x) => x.post.coords)).pad(0.25), { maxZoom: 16, animate: false });
    }
    map.on('click', (e) => {
      if (!pickingId) return;
      const post = col.posts.find((p) => p.id === pickingId);
      if (post) { post.coords = [e.latlng.lat, e.latlng.lng]; activePlaceId = post.id; }
      pickingId = null;
      save();
      render();
    });
    const active = col.posts.find((p) => p.id === activePlaceId);
    if (active && markers[active.id]) markers[active.id].openPopup();
  }
  function focusPlace(post) {
    if (!map || !post.coords) return;
    map.flyTo(post.coords, Math.max(map.getZoom(), 16), { duration: 0.5 });
    if (markers[post.id]) markers[post.id].openPopup();
  }
  function markActive(scroll) {
    document.querySelectorAll('.place').forEach((el) => {
      const on = el.dataset.id === activePlaceId;
      el.classList.toggle('active', on);
      if (on && scroll) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  }

  /* ---------- 배우기 ---------- */
  const LEVELS = { 1: '입문', 2: '기본', 3: '심화' };
  function renderSkillView(col, view) {
    const lessons = col.posts
      .map((p, i) => ({ post: p, order: i, d: parsePost('skill', p.caption) }))
      .sort((a, b) => a.d.level - b.d.level || a.order - b.order)
      .map((x) => {
        const steps = x.d.steps.length ? x.d.steps : ['원본 게시물을 보고 따라 해 보기'];
        const checked = (x.post.checked || []).filter((n) => n < steps.length);
        return { ...x, steps, checked, done: checked.length === steps.length };
      });

    const totalSteps = lessons.reduce((n, l) => n + l.steps.length, 0);
    const doneSteps = lessons.reduce((n, l) => n + l.checked.length, 0);
    const pct = totalSteps ? Math.round((doneSteps / totalSteps) * 100) : 0;
    const minutes = lessons.reduce((n, l) => n + l.d.minutes, 0);
    const next = lessons.find((l) => !l.done);

    const progress = h('div', { class: 'progress-card' },
      h('div', { class: 'row' },
        h('strong', null, '진도 ' + pct + '%'),
        h('span', { class: 'form-msg' },
          '레슨 ' + lessons.filter((l) => l.done).length + '/' + lessons.length + ' 완료 · 전체 약 ' + minutes + '분')),
      h('div', { class: 'bar', role: 'progressbar', 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100 },
        h('i', { style: 'width:' + pct + '%' })),
      h('div', { class: 'form-msg', style: 'margin-top:8px' },
        next ? '다음에 배울 것: ' + next.d.title : '코스를 모두 마쳤어요 🎉'));

    if (next && !openLessons.size) openLessons.add(next.post.id);

    const cards = lessons.map((l, i) => {
      const body = h('div', { class: 'lesson-body' },
        h('ul', { class: 'steps' }, l.steps.map((s, n) => h('li', null, h('label', null,
          h('input', {
            type: 'checkbox', checked: l.checked.includes(n),
            onchange: (e) => {
              const set = new Set(l.post.checked || []);
              if (e.target.checked) set.add(n); else set.delete(n);
              l.post.checked = Array.from(set).sort((a, b) => a - b);
              save();
              render();
            },
          }),
          h('span', null, s))))),
        l.d.tips.map((t) => h('p', { class: 'tip' }, '💡 ' + t)),
        h('div', { class: 'lesson-foot' }, sourceLink(l.post), tagsOf(l.d.tags), removeBtn(col, l.post)));

      return h('details', {
        class: 'lesson' + (l.done ? ' done' : ''), open: openLessons.has(l.post.id),
        ontoggle: (e) => { if (e.target.open) openLessons.add(l.post.id); else openLessons.delete(l.post.id); },
      },
        h('summary', null,
          h('span', { class: 'n' }, l.done ? '✓' : i + 1),
          h('span', { class: 't' },
            h('b', null, l.d.title),
            h('small', null, h('span', { class: 'lv l' + l.d.level }, LEVELS[l.d.level]), '약 ' + l.d.minutes + '분 · ' + l.steps.length + '단계')),
          h('span', { class: 'pct' }, l.checked.length + '/' + l.steps.length)),
        body);
    });

    view.replaceChildren(progress, h('div', { class: 'lessons' }, cards));
  }

  /* ---------- 이벤트 ---------- */
  $('#btn-new').addEventListener('click', newCollection);
  $('#btn-empty-new').addEventListener('click', newCollection);
  $('#btn-samples').addEventListener('click', loadSamples);
  $('#btn-empty-samples').addEventListener('click', loadSamples);
  confirmable($('#btn-reset'), '정말 초기화?', () => {
    state = { collections: [], currentId: null };
    openLessons.clear();
    save();
    render();
  });
  confirmable($('#btn-delete-col'), '정말 삭제?', () => {
    state.collections = state.collections.filter((c) => c.id !== state.currentId);
    state.currentId = state.collections[0] ? state.collections[0].id : null;
    save();
    render();
  });

  $('#col-name').addEventListener('input', (e) => {
    const col = current();
    if (!col) return;
    col.name = e.target.value;
    const before = col.theme;
    autoTheme(col);
    save();
    renderSidebar();
    if (col.theme !== before) { renderThemeSwitch(col); renderView(col); }
  });

  $('#add-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const col = current();
    if (!col) return;
    const url = $('#in-url').value.trim();
    const caption = $('#in-caption').value.trim();
    const msg = $('#form-msg');
    if (!caption) { msg.textContent = '캡션을 붙여 넣어 주세요.'; return; }
    col.posts.push({ id: uid(), url, caption, coords: null, checked: [] });
    autoTheme(col);
    save();
    $('#in-url').value = '';
    $('#in-caption').value = '';
    msg.textContent = url && !isInstagramUrl(url)
      ? '추가했어요. 인스타그램 게시물 링크가 아닌 것 같아요.'
      : '추가했어요.';
    render();
  });

  render();
})();
