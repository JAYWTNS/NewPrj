(function () {
  'use strict';

  const { THEMES, detectTheme, parsePost } = window.Parser;
  const Store = window.Store;
  const $ = (sel) => document.querySelector(sel);

  let state = load();
  let map = null;
  let markers = {};
  const ui = { activePlaceId: null, pickingId: null, openLessons: new Map() };

  /* ---------- 저장 ---------- */
  function load() {
    try {
      const s = Store.normalize(JSON.parse(localStorage.getItem(Store.STORE_KEY)));
      if (s) return s;
    } catch (e) { /* 저장소를 못 쓰거나 내용이 깨졌으면 빈 상태로 시작 */ }
    return Store.emptyState();
  }
  function save() {
    try {
      localStorage.setItem(Store.STORE_KEY, JSON.stringify(state));
    } catch (e) {
      toast('이 브라우저에 저장하지 못했어요. 백업 파일로 내려받아 두세요.');
    }
  }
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
    for (const c of children.flat(Infinity)) {
      if (c == null || c === false) continue;
      el.append(c.nodeType ? c : document.createTextNode(String(c)));
    }
    return el;
  }
  const sr = (text) => h('span', { class: 'sr-only' }, text);

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.classList.remove('show'); t.textContent = ''; }, 3500);
  }
  function focusOn(selector) {
    const el = (selector && document.querySelector(selector)) || $('#panel');
    if (el) el.focus({ preventScroll: false });
  }
  function download(filename, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = h('a', { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /* ---------- 대화상자 ---------- */
  document.querySelectorAll('dialog [data-close]').forEach((b) =>
    b.addEventListener('click', () => b.closest('dialog').close('cancel')));

  function confirmDialog({ title, text, ok }) {
    const dlg = $('#dlg-confirm');
    $('#dlg-confirm-title').textContent = title;
    $('#dlg-confirm-text').textContent = text;
    $('#btn-confirm-ok').textContent = ok;
    dlg.returnValue = 'cancel';
    dlg.showModal();
    return new Promise((resolve) => {
      dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok'), { once: true });
    });
  }
  function setError(inputId, errId, message) {
    const err = $(errId);
    err.textContent = message || '';
    err.hidden = !message;
    $(inputId).setAttribute('aria-invalid', message ? 'true' : 'false');
  }

  /* ---------- 컬렉션 ---------- */
  function autoTheme(col) {
    if (col.themeAuto) col.theme = detectTheme(col.name, col.posts.map((p) => p.caption));
  }
  function addCollection(name, posts) {
    const col = {
      id: Store.uid(), name, theme: 'info', themeAuto: true,
      posts: (posts || []).map((p) => ({
        id: Store.uid(), url: Store.safeUrl(p.url), caption: p.caption, coords: p.coords || null, edits: {}, checked: [],
      })),
    };
    autoTheme(col);
    state.collections.push(col);
    return col;
  }
  function selectCollection(id) {
    state.currentId = id;
    ui.activePlaceId = null;
    ui.pickingId = null;
    save();
    render();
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
    toast(first ? '샘플 컬렉션을 불러왔어요.' : '샘플 컬렉션이 이미 있어요.');
    focusOn('#col-title');
  }

  let nameMode = 'create';
  function openNameDialog(mode) {
    nameMode = mode;
    const col = current();
    const renaming = mode === 'rename' && col;
    $('#dlg-name-title').textContent = renaming ? '컬렉션 이름 바꾸기' : '새 컬렉션 만들기';
    $('#btn-name-save').textContent = renaming ? '이름 바꾸기' : '컬렉션 만들기';
    $('#in-colname').value = renaming ? col.name : '';
    setError('#in-colname', '#err-colname', '');
    $('#dlg-name').showModal();
  }
  $('#form-name').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#in-colname').value.trim();
    if (!name) {
      setError('#in-colname', '#err-colname', '컬렉션 이름을 입력해 주세요.');
      $('#in-colname').focus();
      return;
    }
    const col = current();
    if (nameMode === 'rename' && col) {
      col.name = name;
      autoTheme(col);
      toast('이름을 바꿨어요.');
    } else {
      state.currentId = addCollection(name, []).id;
      toast('컬렉션을 만들었어요.');
    }
    $('#dlg-name').close('ok');
    save();
    render();
    focusOn(nameMode === 'rename' ? '#btn-rename' : '#btn-add');
  });

  /* ---------- 게시물 추가·수정 ---------- */
  const EDIT_INPUTS = { title: '#in-title', name: '#in-name', address: '#in-address', hours: '#in-hours' };
  const EDIT_KEYS_BY_THEME = { info: ['title'], skill: ['title'], place: ['name', 'address', 'hours'] };
  let editingPostId = null;

  function viewOf(theme, post) {
    const d = parsePost(theme, post.caption);
    for (const k of EDIT_KEYS_BY_THEME[theme]) if (post.edits && post.edits[k]) d[k] = post.edits[k];
    return d;
  }

  function openPostDialog(post) {
    const col = current();
    if (!col) return;
    editingPostId = post ? post.id : null;
    $('#dlg-post-title').textContent = post ? '게시물 고치기' : '게시물 추가';
    $('#btn-post-save').textContent = post ? '고친 내용 저장' : '게시물 추가';
    $('#in-url').value = post ? post.url : '';
    $('#in-caption').value = post ? post.caption : '';
    setError('#in-url', '#err-url', '');
    setError('#in-caption', '#err-caption', '');

    const fields = $('#edit-fields');
    fields.hidden = !post;
    if (post) {
      const d = viewOf(col.theme, post);
      fields.querySelectorAll('[data-for]').forEach((f) => { f.hidden = !f.dataset.for.split(' ').includes(col.theme); });
      for (const k of EDIT_KEYS_BY_THEME[col.theme]) $(EDIT_INPUTS[k]).value = d[k] || '';
    }
    $('#dlg-post').showModal();
    $('#in-caption').focus();
  }

  $('#form-post').addEventListener('submit', (e) => {
    e.preventDefault();
    const col = current();
    if (!col) return;
    const rawUrl = $('#in-url').value.trim();
    const url = Store.safeUrl(rawUrl);
    const caption = $('#in-caption').value.trim();
    const urlError = rawUrl && !url ? 'http 또는 https로 시작하는 주소만 넣을 수 있어요.' : '';
    const captionError = caption ? '' : '캡션을 붙여 넣어 주세요.';
    setError('#in-url', '#err-url', urlError);
    setError('#in-caption', '#err-caption', captionError);
    if (urlError) { $('#in-url').focus(); return; }
    if (captionError) { $('#in-caption').focus(); return; }

    const post = editingPostId && col.posts.find((p) => p.id === editingPostId);
    let focusSel;
    if (post) {
      const before = viewOf('place', post).address;
      post.url = url;
      post.caption = caption;
      const fresh = parsePost(col.theme, caption);
      for (const k of EDIT_KEYS_BY_THEME[col.theme]) {
        const v = $(EDIT_INPUTS[k]).value.trim();
        if (v && v !== (fresh[k] || '')) post.edits[k] = v;
        else delete post.edits[k];
      }
      // 주소가 달라졌으면 예전 좌표는 믿을 수 없다.
      if (post.coords && viewOf('place', post).address !== before) post.coords = null;
      toast('고친 내용을 저장했어요.');
      focusSel = '[data-edit="' + post.id + '"]';
    } else {
      col.posts.push({ id: Store.uid(), url, caption, coords: null, edits: {}, checked: [] });
      const was = col.theme;
      autoTheme(col);
      toast(col.theme !== was ? '게시물을 추가하고 보기 방식을 ' + THEMES[col.theme].label + '(으)로 바꿨어요.' : '게시물을 추가했어요.');
      focusSel = '#btn-add';
    }
    $('#dlg-post').close('ok');
    save();
    render();
    focusOn(focusSel);
  });

  async function removePost(col, post, label) {
    const ok = await confirmDialog({
      title: '게시물을 삭제할까요?',
      text: '"' + label + '" 게시물을 이 컬렉션에서 지웁니다. 되돌릴 수 없습니다.',
      ok: '게시물 삭제',
    });
    if (!ok) return;
    col.posts = col.posts.filter((p) => p.id !== post.id);
    autoTheme(col);
    save();
    render();
    toast('게시물을 삭제했어요.');
    focusOn('#panel');
  }

  function postActions(col, post, label) {
    return [
      post.url
        ? h('a', { class: 'link', href: post.url, target: '_blank', rel: 'noopener noreferrer' }, '원본 게시물', sr(' (새 창)'))
        : null,
      h('button', { class: 'btn btn-quiet', type: 'button', 'data-edit': post.id, onclick: () => openPostDialog(post) },
        '고치기', sr(': ' + label)),
      h('button', { class: 'btn btn-quiet', type: 'button', onclick: () => removePost(col, post, label) },
        '삭제', sr(': ' + label)),
    ];
  }
  const tagList = (tags) => (tags.length ? h('ul', { class: 'tags', 'aria-label': '태그' }, tags.map((t) => h('li', null, '#' + t))) : null);

  /* ---------- 전체 렌더 ---------- */
  function render() {
    renderRail();
    const col = current();
    $('#home').hidden = !!col;
    $('#workspace').hidden = !col;
    document.title = col ? col.name + ' | 모아보기' : '모아보기';
    if (!col) { destroyMap(); return; }
    $('#col-title').textContent = col.name;
    renderTabs(col);
    renderPanel(col);
  }

  function renderRail() {
    $('#collection-list').replaceChildren(...state.collections.map((c) =>
      h('li', null,
        h('button', {
          type: 'button', class: 'col-link theme-' + c.theme, 'aria-current': c.id === state.currentId ? 'true' : null,
          onclick: () => { selectCollection(c.id); focusOn('#col-title'); },
        },
          h('span', { class: 'col-name' }, c.name),
          h('span', { class: 'col-meta' }, THEMES[c.theme].label + ', ' + c.posts.length + '개')))),
      h('li', null, h('button', { id: 'btn-new', class: 'rail-btn', type: 'button', onclick: () => openNameDialog('create') }, '새 컬렉션 만들기')));
  }

  function renderTabs(col) {
    const keys = Object.keys(THEMES);
    const setTheme = (key, focus) => {
      col.theme = key;
      col.themeAuto = false;
      save();
      render();
      if (focus) $('#tab-' + key).focus();
    };
    $('#mode-tabs').replaceChildren(...keys.map((key, i) =>
      h('button', {
        type: 'button', role: 'tab', id: 'tab-' + key, class: 'mode-tab theme-' + key,
        'aria-selected': String(col.theme === key), 'aria-controls': 'panel',
        tabindex: col.theme === key ? '0' : '-1', title: THEMES[key].desc,
        onclick: () => setTheme(key, true),
        onkeydown: (e) => {
          const move = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
          let next = null;
          if (move) next = keys[(i + move + keys.length) % keys.length];
          else if (e.key === 'Home') next = keys[0];
          else if (e.key === 'End') next = keys[keys.length - 1];
          if (next) { e.preventDefault(); setTheme(next, true); }
        },
      }, THEMES[key].label)));
    $('#panel').setAttribute('aria-labelledby', 'tab-' + col.theme);
    $('#panel').className = 'panel theme-' + col.theme;
    $('#mode-hint').textContent = col.themeAuto
      ? '컬렉션 이름과 내용을 보고 고른 보기 방식입니다. 다른 방식을 눌러 바꿀 수 있습니다.'
      : '직접 고른 보기 방식입니다.';
  }

  function renderPanel(col) {
    const panel = $('#panel');
    if (col.theme !== 'place' || !col.posts.length) destroyMap();
    if (!col.posts.length) {
      panel.replaceChildren(h('div', { class: 'blank' },
        h('h2', null, '아직 게시물이 없습니다'),
        h('p', null, '인스타그램에서 게시물 링크와 캡션을 복사해 넣으면 여기에 정리됩니다.'),
        h('button', { class: 'btn btn-primary', type: 'button', onclick: () => openPostDialog(null) }, '첫 게시물 추가')));
      return;
    }
    if (col.theme === 'place') renderMapView(col, panel);
    else if (col.theme === 'skill') renderSkillView(col, panel);
    else renderSheetView(col, panel);
  }

  /* ---------- 시트 ---------- */
  function renderSheetView(col, panel) {
    const rows = col.posts.map((p, i) => ({ no: i + 1, post: p, d: viewOf('info', p) }));
    const header = ['번호', '제목', '핵심 내용', '태그', '링크'];
    const data = () => rows.map((r) => [r.no, r.d.title, r.d.points.join('\n'), r.d.tags.map((t) => '#' + t).join(' '), r.post.url]);

    const bar = h('div', { class: 'panel-bar' },
      h('h2', null, '표로 정리한 게시물 ' + rows.length + '개'),
      h('div', { class: 'panel-actions' },
        h('button', {
          class: 'btn', type: 'button',
          onclick: async () => {
            try {
              await navigator.clipboard.writeText(Store.toDelimited(header, data(), '\t'));
              toast('복사했어요. 구글 시트에 붙여 넣으세요.');
            } catch (e) {
              toast('복사 권한이 없어요. CSV 파일 내려받기를 써 주세요.');
            }
          },
        }, '구글 시트용으로 복사'),
        h('button', {
          class: 'btn', type: 'button',
          onclick: () => {
            download(col.name + '.csv', '\ufeff' + Store.toDelimited(header, data(), ','), 'text/csv;charset=utf-8');
            toast('CSV 파일을 내려받았어요.');
          },
        }, 'CSV 파일 내려받기')));

    const table = h('table', { class: 'sheet' },
      h('caption', { class: 'sr-only' }, col.name + ' 정보 시트'),
      h('thead', null, h('tr', null,
        h('th', { scope: 'col', class: 'no' }, sr('번호')),
        ['제목', '핵심 내용', '태그', '관리'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', null, rows.map((r) => h('tr', null,
        h('td', { class: 'no' }, r.no),
        h('th', { scope: 'row', class: 'title' }, r.d.title),
        h('td', null, r.d.points.length
          ? h('ul', { class: 'points' }, r.d.points.map((p) => h('li', null, p)))
          : h('span', { class: 'dim' }, '읽어 낸 내용이 없습니다')),
        h('td', null, tagList(r.d.tags)),
        h('td', { class: 'manage' }, postActions(col, r.post, r.d.title))))));
    panel.replaceChildren(bar, h('div', { class: 'sheet-wrap' }, table));
  }

  /* ---------- 지도 ---------- */
  function destroyMap() {
    if (!map) return;
    // 확대 애니메이션 도중에 지도를 없애면 Leaflet이 오류를 내므로 먼저 끝낸다.
    map.stop();
    if (map._animatingZoom && map._onZoomTransitionEnd) map._onZoomTransitionEnd();
    map.off();
    map.remove();
    map = null;
    markers = {};
  }
  function pinIcon(n) {
    return L.divIcon({
      className: '', iconSize: [32, 40], iconAnchor: [16, 40], popupAnchor: [0, -38],
      html: '<div class="pin"><span>' + Number(n) + '</span></div>',
    });
  }
  let lastGeocode = 0;
  async function geocode(query) {
    const wait = lastGeocode + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastGeocode = Date.now();
    const url = 'https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=ko&countrycodes=kr&q=' +
      encodeURIComponent(query);
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error('geocode ' + res.status);
    const hit = (await res.json())[0];
    return hit ? [Number(hit.lat), Number(hit.lon)] : null;
  }
  function setCoords(col, post, coords, message) {
    post.coords = coords;
    ui.activePlaceId = post.id;
    ui.pickingId = null;
    save();
    render();
    toast(message);
    focusOn('[data-place="' + post.id + '"]');
  }

  function renderMapView(col, panel) {
    const places = col.posts.map((p, i) => ({ post: p, no: i + 1, d: viewOf('place', p) }));
    const located = places.filter((x) => x.post.coords);
    const missing = places.length - located.length;
    const picking = places.find((x) => x.post.id === ui.pickingId) || null;

    const list = h('ol', { class: 'places' }, places.map(({ post, no, d }) => {
      const active = ui.activePlaceId === post.id;
      const facts = [];
      if (d.address) facts.push(h('dt', null, '주소'), h('dd', null, d.address));
      if (d.hours) facts.push(h('dt', null, '시간'), h('dd', null, d.hours));
      if (d.menu.length) {
        facts.push(h('dt', null, '메뉴'), h('dd', null, h('ul', { class: 'menu' },
          d.menu.map((m) => h('li', null, h('span', null, m.name), h('span', { class: 'price' }, m.price))))));
      }
      if (d.notes.length) facts.push(h('dt', null, '메모'), h('dd', null, h('ul', { class: 'notes' }, d.notes.map((n) => h('li', null, n)))));

      const locate = [];
      if (!post.coords) {
        locate.push(h('p', { class: 'warn' }, '지도에 아직 표시하지 못한 장소입니다.'));
        if (d.address) {
          locate.push(h('button', {
            class: 'btn', type: 'button',
            onclick: async (e) => {
              const btn = e.currentTarget;
              btn.disabled = true;
              btn.textContent = '주소를 찾는 중';
              try {
                const hit = await geocode(d.address);
                if (hit) { setCoords(col, post, hit, '주소로 위치를 찾았어요.'); return; }
                toast('이 주소로는 위치를 찾지 못했어요. 지도에서 위치를 정해 주세요.');
              } catch (err) {
                toast('위치 검색 서버에 연결하지 못했어요. 지도에서 위치를 정해 주세요.');
              }
              btn.disabled = false;
              btn.textContent = '주소로 위치 찾기';
            },
          }, '주소로 위치 찾기'));
        }
        locate.push(h('button', {
          class: 'btn', type: 'button',
          onclick: () => { ui.pickingId = post.id; render(); focusOn('#btn-pin-center'); },
        }, '지도에서 위치 정하기'));
      }

      return h('li', { class: 'place' + (active ? ' active' : '') + (post.coords ? '' : ' unplaced'), 'data-id': post.id },
        h('div', { class: 'place-head' },
          h('span', { class: 'place-no', 'aria-hidden': 'true' }, h('span', null, no)),
          h('div', null,
            h('h3', null, h('button', {
              class: 'place-name', type: 'button', 'data-place': post.id, 'aria-pressed': String(active),
              onclick: () => { ui.activePlaceId = post.id; markActive(); focusPlace(post); },
            }, sr(no + '번 '), d.name)),
            h('p', { class: 'place-cat' }, d.category))),
        facts.length ? h('dl', { class: 'facts' }, facts) : null,
        tagList(d.tags),
        locate.length ? h('div', { class: 'locate' }, locate) : null,
        h('div', { class: 'row-actions' },
          h('a', {
            class: 'link', target: '_blank', rel: 'noopener noreferrer',
            href: 'https://map.kakao.com/?q=' + encodeURIComponent(d.address || d.name),
          }, '카카오맵에서 찾기', sr(' (새 창)')),
          postActions(col, post, d.name)));
    }));

    const banner = picking && h('div', { class: 'pick-banner', role: 'group', 'aria-label': '위치 정하기' },
      h('p', null, '"' + picking.d.name + '"의 위치를 지도에서 누르세요. 키보드로는 지도를 방향키로 옮긴 다음 가운데에 놓으면 됩니다.'),
      h('div', { class: 'panel-actions' },
        h('button', {
          id: 'btn-pin-center', class: 'btn btn-primary', type: 'button',
          onclick: () => { const c = map.getCenter(); setCoords(col, picking.post, [c.lat, c.lng], '지도 가운데에 위치를 정했어요.'); },
        }, '지도 가운데에 놓기'),
        h('button', { class: 'btn', type: 'button', onclick: () => { ui.pickingId = null; render(); focusOn('[data-place="' + picking.post.id + '"]'); } }, '취소')));

    const mapEl = h('div', { id: 'map', class: picking ? 'picking' : '', 'aria-label': '장소 지도' });
    const center = map ? { c: map.getCenter(), z: map.getZoom() } : null;
    destroyMap();
    panel.replaceChildren(h('div', { class: 'map-layout' },
      h('div', { class: 'place-col' },
        h('div', { class: 'panel-bar' },
          h('h2', null, '장소 ' + places.length + '곳'),
          h('p', { class: 'dim' }, missing
            ? located.length + '곳을 지도에 표시했고 ' + missing + '곳은 위치를 정해야 합니다.'
            : '모두 지도에 표시했습니다.')),
        list),
      h('div', { class: 'map-col' }, banner, mapEl)));

    map = L.map(mapEl, { scrollWheelZoom: true }).setView([37.5665, 126.978], 12);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> 기여자',
    }).addTo(map);
    for (const { post, no, d } of located) {
      const popup = h('div', null, h('strong', null, d.name), d.address ? h('div', null, d.address) : null);
      markers[post.id] = L.marker(post.coords, { icon: pinIcon(no), title: no + '번 ' + d.name, alt: no + '번 ' + d.name })
        .addTo(map).bindPopup(popup)
        .on('click', () => { ui.activePlaceId = post.id; markActive(true); });
    }
    if (picking && center) map.setView(center.c, center.z, { animate: false });
    else if (located.length) map.fitBounds(L.latLngBounds(located.map((x) => x.post.coords)).pad(0.25), { maxZoom: 16, animate: false });
    map.on('click', (e) => {
      if (!ui.pickingId) return;
      const post = col.posts.find((p) => p.id === ui.pickingId);
      if (post) setCoords(col, post, [e.latlng.lat, e.latlng.lng], '누른 곳에 위치를 정했어요.');
    });
    const active = col.posts.find((p) => p.id === ui.activePlaceId);
    if (active && markers[active.id] && !picking) markers[active.id].openPopup();
  }
  function focusPlace(post) {
    if (!map || !post.coords) return;
    map.setView(post.coords, Math.max(map.getZoom(), 16), { animate: false });
    if (markers[post.id]) markers[post.id].openPopup();
  }
  function markActive(scroll) {
    document.querySelectorAll('.place').forEach((el) => {
      const on = el.dataset.id === ui.activePlaceId;
      el.classList.toggle('active', on);
      const btn = el.querySelector('.place-name');
      if (btn) btn.setAttribute('aria-pressed', String(on));
      if (on && scroll) el.scrollIntoView({ block: 'nearest' });
    });
  }

  /* ---------- 배우기 ---------- */
  const LEVELS = { 1: '입문', 2: '기본', 3: '심화' };
  function renderSkillView(col, panel) {
    const lessons = col.posts
      .map((p, i) => ({ post: p, order: i, d: viewOf('skill', p) }))
      .sort((a, b) => a.d.level - b.d.level || a.order - b.order)
      .map((x) => {
        const steps = x.d.steps.length ? x.d.steps : ['원본 게시물을 보고 따라 해 보기'];
        const checked = x.post.checked.filter((n) => n < steps.length);
        return { ...x, steps, checked, done: checked.length === steps.length };
      });

    const totalSteps = lessons.reduce((n, l) => n + l.steps.length, 0);
    const doneSteps = lessons.reduce((n, l) => n + l.checked.length, 0);
    const pct = totalSteps ? Math.round((doneSteps / totalSteps) * 100) : 0;
    const minutes = lessons.reduce((n, l) => n + l.d.minutes, 0);
    const doneLessons = lessons.filter((l) => l.done).length;
    const next = lessons.find((l) => !l.done);

    if (!ui.openLessons.has(col.id)) ui.openLessons.set(col.id, new Set(next ? [next.post.id] : []));
    const open = ui.openLessons.get(col.id);

    const progress = h('div', { class: 'progress' },
      h('h2', null, '진도 ' + pct + '%'),
      h('div', { class: 'bar', role: 'progressbar', 'aria-label': '전체 진도', 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100 },
        h('i', { style: 'width:' + pct + '%' })),
      h('p', null, '레슨 ' + lessons.length + '개 가운데 ' + doneLessons + '개를 마쳤습니다. 전체 분량은 약 ' + minutes + '분입니다.'),
      h('p', { class: 'next' }, next ? '다음에 배울 것: ' + next.d.title : '코스를 모두 마쳤습니다.'));

    const cards = lessons.map((l, i) => h('li', { class: 'lesson' + (l.done ? ' done' : '') },
      h('details', {
        open: open.has(l.post.id),
        ontoggle: (e) => { if (e.target.open) open.add(l.post.id); else open.delete(l.post.id); },
      },
        h('summary', null,
          h('span', { class: 'lesson-no', 'aria-hidden': 'true' }, i + 1),
          h('span', { class: 'lesson-title' },
            h('h3', null, l.d.title),
            h('span', { class: 'lesson-meta' },
              h('span', { class: 'level level-' + l.d.level }, LEVELS[l.d.level]),
              h('span', null, '약 ' + l.d.minutes + '분'),
              h('span', null, l.done ? '완료' : l.steps.length + '단계 중 ' + l.checked.length + '단계 완료')))),
        h('div', { class: 'lesson-body' },
          h('ol', { class: 'steps' }, l.steps.map((s, n) => {
            const id = 'step-' + l.post.id + '-' + n;
            return h('li', null,
              h('input', {
                type: 'checkbox', id, checked: l.checked.includes(n),
                onchange: (e) => {
                  const set = new Set(l.post.checked);
                  if (e.target.checked) set.add(n); else set.delete(n);
                  l.post.checked = Array.from(set).sort((a, b) => a - b);
                  save();
                  render();
                  focusOn('#' + id);
                },
              }),
              h('label', { for: id }, s));
          })),
          l.d.tips.map((t) => h('p', { class: 'tip' }, h('strong', null, '참고'), ' ' + t)),
          tagList(l.d.tags),
          h('div', { class: 'row-actions' }, postActions(col, l.post, l.d.title))))));

    panel.replaceChildren(progress, h('ol', { class: 'lessons' }, cards));
  }

  /* ---------- 이벤트 ---------- */
  $('#brand').addEventListener('click', (e) => { e.preventDefault(); selectCollection(null); focusOn('#main'); });
  $('#btn-home-new').addEventListener('click', () => openNameDialog('create'));
  $('#btn-rename').addEventListener('click', () => openNameDialog('rename'));
  $('#btn-samples').addEventListener('click', loadSamples);
  $('#btn-home-samples').addEventListener('click', loadSamples);
  $('#btn-add').addEventListener('click', () => openPostDialog(null));

  $('#btn-delete-col').addEventListener('click', async () => {
    const col = current();
    if (!col) return;
    const ok = await confirmDialog({
      title: '컬렉션을 삭제할까요?',
      text: '"' + col.name + '" 컬렉션과 그 안의 게시물 ' + col.posts.length + '개를 지웁니다. 되돌릴 수 없습니다.',
      ok: '컬렉션 삭제',
    });
    if (!ok) return;
    state.collections = state.collections.filter((c) => c.id !== col.id);
    state.currentId = state.collections[0] ? state.collections[0].id : null;
    ui.openLessons.delete(col.id);
    save();
    render();
    toast('컬렉션을 삭제했어요.');
    focusOn(state.currentId ? '#col-title' : '#main');
  });

  $('#btn-reset').addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: '모든 데이터를 지울까요?',
      text: '이 브라우저에 저장된 컬렉션 ' + state.collections.length + '개를 모두 지웁니다. 백업 파일을 내려받지 않았다면 되돌릴 수 없습니다.',
      ok: '모두 지우기',
    });
    if (!ok) return;
    state = Store.emptyState();
    ui.openLessons.clear();
    save();
    render();
    toast('모든 데이터를 지웠어요.');
    focusOn('#main');
  });

  $('#btn-export').addEventListener('click', () => {
    if (!state.collections.length) { toast('내려받을 컬렉션이 없어요.'); return; }
    download('moabogi-backup-' + new Date().toISOString().slice(0, 10) + '.json', Store.exportData(state), 'application/json');
    toast('백업 파일을 내려받았어요.');
  });
  $('#btn-import').addEventListener('click', () => $('#file-import').click());
  $('#file-import').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const incoming = Store.importData(await file.text());
      const ids = new Set(state.collections.map((c) => c.id));
      for (const c of incoming.collections) {
        while (ids.has(c.id)) c.id = Store.uid();
        ids.add(c.id);
        state.collections.push(c);
      }
      if (incoming.collections[0]) state.currentId = incoming.collections[0].id;
      save();
      render();
      toast('백업에서 컬렉션 ' + incoming.collections.length + '개를 불러왔어요.');
      focusOn(state.currentId ? '#col-title' : '#main');
    } catch (err) {
      toast('불러오지 못했어요. ' + err.message);
    }
  });

  render();
})();
