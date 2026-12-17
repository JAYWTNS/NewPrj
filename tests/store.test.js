'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Store = require('../js/store.js');

test('safeUrl은 http와 https만 통과시킨다', () => {
  assert.equal(Store.safeUrl('https://www.instagram.com/p/ABC/'), 'https://www.instagram.com/p/ABC/');
  assert.equal(Store.safeUrl('  http://example.com  '), 'http://example.com/');
  assert.equal(Store.safeUrl('javascript:alert(1)'), '');
  assert.equal(Store.safeUrl('JaVaScRiPt:alert(1)'), '');
  assert.equal(Store.safeUrl('data:text/html,<script>1</script>'), '');
  assert.equal(Store.safeUrl('그냥 글자'), '');
  assert.equal(Store.safeUrl(''), '');
  assert.equal(Store.safeUrl(null), '');
});

test('수식으로 시작하는 셀을 무력화한다', () => {
  assert.equal(Store.cell('=VLOOKUP( 입력'), "'=VLOOKUP( 입력");
  assert.equal(Store.cell('+82 10'), "'+82 10");
  assert.equal(Store.cell('-할인'), "'-할인");
  assert.equal(Store.cell('@계정'), "'@계정");
  assert.equal(Store.cell('보통 글자'), '보통 글자');
  assert.equal(Store.cell(3), '3');
});

test('toDelimited는 따옴표, 줄바꿈, 구분자를 감싼다', () => {
  const out = Store.toDelimited(['a', 'b'], [['1', '줄1\n줄2'], ['말 "따옴표"', 'x,y']], ',');
  assert.equal(out, 'a,b\r\n1,"줄1\n줄2"\r\n"말 ""따옴표""","x,y"');
});

test('normalize는 모양이 다른 옛 데이터를 고쳐서 쓴다', () => {
  const s = Store.normalize({ collections: [{ id: 'a', name: 'x', posts: [{ id: 'b', caption: 'c' }] }], currentId: 'a' });
  assert.equal(s.version, Store.VERSION);
  assert.equal(s.collections[0].theme, 'info');
  assert.equal(s.collections[0].themeAuto, true);
  assert.deepEqual(s.collections[0].posts[0], { id: 'b', url: '', caption: 'c', coords: null, edits: {}, checked: [] });
});

test('normalize는 위험하거나 잘못된 값을 버린다', () => {
  const s = Store.normalize({
    currentId: '없는것',
    collections: [
      null,
      { id: 'a', name: '', theme: '이상함', posts: [
        { caption: '  ' },
        { id: 'p', caption: '본문', url: 'javascript:alert(1)', coords: [999, 1], checked: [2, 2, -1, 'x', 0], edits: { name: ' 가게 ', evil: 'x' } },
        { id: 'p', caption: '같은 id' },
      ] },
    ],
  });
  assert.equal(s.collections.length, 1);
  assert.equal(s.currentId, 'a');
  const c = s.collections[0];
  assert.equal(c.name, '이름 없는 컬렉션');
  assert.equal(c.posts.length, 2);
  assert.equal(c.posts[0].url, '');
  assert.equal(c.posts[0].coords, null);
  assert.deepEqual(c.posts[0].checked, [0, 2]);
  assert.deepEqual(c.posts[0].edits, { name: '가게' });
  assert.notEqual(c.posts[0].id, c.posts[1].id);
});

test('normalize는 쓸 수 없는 값에 null을 돌려준다', () => {
  assert.equal(Store.normalize(null), null);
  assert.equal(Store.normalize('글자'), null);
  assert.equal(Store.normalize({ collections: '배열 아님' }), null);
});

test('내보낸 백업을 다시 가져오면 같은 내용이다', () => {
  const state = Store.normalize({ collections: [{ id: 'a', name: '맛집', theme: 'place', themeAuto: false, posts: [{ id: 'p', caption: '본문', url: 'https://a.b/', coords: [37.5, 127], checked: [1], edits: { name: '가게' } }] }], currentId: 'a' });
  const back = Store.importData(Store.exportData(state));
  assert.deepEqual(back, state);
});

test('importData는 잘못된 파일을 설명과 함께 거부한다', () => {
  assert.throws(() => Store.importData('{{{'), /JSON 형식이 아닌/);
  assert.throws(() => Store.importData('{"a":1}'), /백업 파일이 아니/);
});
