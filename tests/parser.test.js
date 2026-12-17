'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parsePost, detectTheme, findAddress } = require('../js/parser.js');

test('정돈된 장소 캡션에서 이름, 주소, 시간, 메뉴를 읽는다', () => {
  const d = parsePost('place', '📍 카페 오롯\n주소: 서울 성동구 연무장길 41\n영업시간 11:00 - 21:00 (월 휴무)\n- 창가 자리 추천\n크림라떼 7,000원\n#성수카페');
  assert.equal(d.name, '카페 오롯');
  assert.equal(d.address, '서울 성동구 연무장길 41');
  assert.equal(d.hours, '11:00 - 21:00 (월 휴무)');
  assert.deepEqual(d.menu, [{ name: '크림라떼', price: '7,000원' }]);
  assert.deepEqual(d.notes, ['창가 자리 추천']);
  assert.equal(d.category, '카페');
  assert.deepEqual(d.tags, ['성수카페']);
});

test('"매일"이 들어간 문장을 영업시간으로 오해하지 않는다', () => {
  const d = parsePost('place', '성수에서 매일 가고 싶은 카페 발견!\n분위기 미쳤음');
  assert.equal(d.hours, null);
  assert.equal(d.name, '성수에서 매일 가고 싶은 카페 발견!');
});

test('📍 뒤에 주소가 오면 이름은 다른 줄에서 찾는다', () => {
  const d = parsePost('place', '📍 서울 성동구 연무장길 41\n카페 오롯\n아메리카노 5000원');
  assert.equal(d.address, '서울 성동구 연무장길 41');
  assert.equal(d.name, '카페 오롯');
  assert.deepEqual(d.menu, [{ name: '아메리카노', price: '5000원' }]);
});

test('"가"로 끝나는 도로명과 번지를 끝까지 읽는다', () => {
  assert.equal(findAddress('주소: 서울특별시 중구 을지로3가 123-4'), '서울특별시 중구 을지로3가 123-4');
  assert.equal(findAddress('📍부산 해운대구 달맞이길62번길 5'), '부산 해운대구 달맞이길62번길 5');
  assert.equal(findAddress('경기 성남시 분당구 판교역로 235'), '경기 성남시 분당구 판교역로 235');
});

test('주소가 아닌 문장은 주소로 읽지 않는다', () => {
  assert.equal(findAddress('우리 친구 동네에서 만남'), null);
  assert.equal(findAddress('요즘 인기 메뉴 총정리'), null);
});

test('가격대 표현은 메뉴가 아니라 메모로 둔다', () => {
  const d = parsePost('place', '을지로 노포 맛집\n가격 1.5만원대');
  assert.deepEqual(d.menu, []);
  assert.deepEqual(d.notes, ['가격 1.5만원대']);
});

test('한글로 쓴 시간대도 영업시간으로 읽는다', () => {
  const d = parsePost('place', '부산 해운대 맛집 🌊\n⏰ 오전 11시~오후 9시\n물회 2만원');
  assert.equal(d.hours, '오전 11시~오후 9시');
  assert.equal(d.name, '부산 해운대 맛집');
  assert.deepEqual(d.menu, [{ name: '물회', price: '2만원' }]);
});

test('정보 캡션: 글머리표 줄을 핵심 내용으로 모은다', () => {
  const d = parsePost('info', '이사 전 체크리스트\n1. 등기부등본 확인\n2. 전입신고\n#이사');
  assert.equal(d.title, '이사 전 체크리스트');
  assert.deepEqual(d.points, ['등기부등본 확인', '전입신고']);
});

test('정보 캡션: 긴 제목 줄을 핵심 내용에 되풀이하지 않는다', () => {
  const d = parsePost('info', '요즘 핫한 청년 정책 알려드림!! 놓치면 손해인 것만 모았어요 저장 필수 꼭 확인하세요\n신청은 3월까지');
  assert.deepEqual(d.points, ['신청은 3월까지']);
});

test('소수점이 있는 숫자를 번호 목록으로 오해하지 않는다', () => {
  const d = parsePost('info', '금리 비교\n1.5퍼센트 예금 상품\n- 우대 조건 확인');
  assert.deepEqual(d.points, ['우대 조건 확인']);
});

test('스킬 캡션: 번호 단계와 팁, 난이도, 시간을 읽는다', () => {
  const d = parsePost('skill', 'VLOOKUP 3분 완성 (입문)\nstep 1. =VLOOKUP( 입력\nstep 2. 찾을 값 선택\n팁: 맨 왼쪽 열에 있어야 함\n#엑셀');
  assert.equal(d.title, 'VLOOKUP 3분 완성 (입문)');
  assert.deepEqual(d.steps, ['=VLOOKUP( 입력', '찾을 값 선택']);
  assert.deepEqual(d.tips, ['맨 왼쪽 열에 있어야 함']);
  assert.equal(d.level, 1);
  assert.equal(d.minutes, 3);
});

test('스킬 캡션: 번호가 없으면 짧은 줄을 단계로 쓴다', () => {
  const d = parsePost('skill', '홈트 15분 루틴\n스쿼트 20회\n플랭크 1분\n런지 15회\n#홈트');
  assert.deepEqual(d.steps, ['스쿼트 20회', '플랭크 1분', '런지 15회']);
  assert.equal(d.minutes, 15);
});

test('주제 추정', () => {
  assert.equal(detectTheme('성수 데이트 코스', []), 'place');
  assert.equal(detectTheme('엑셀 기초 배우기', []), 'skill');
  assert.equal(detectTheme('자취 생활 꿀팁 정리', []), 'info');
  assert.equal(detectTheme('저장됨', ['오늘의 운동 루틴 공유']), 'skill');
  assert.equal(detectTheme('저장됨', ['📍 서울 마포구 와우산로 21\n돈카츠 13,000원']), 'place');
  assert.equal(detectTheme('', []), 'info');
});
