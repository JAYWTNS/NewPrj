'use strict';
/* 화면 전체 흐름 테스트. Playwright가 설치된 환경에서 `npm run test:e2e`로 실행한다.
 * 지도 타일과 주소 검색 서버는 요청을 가로채 가짜 응답을 준다. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const PAGE = 'file://' + path.resolve(__dirname, '..', 'index.html');
const SHOTS = process.env.SHOTS_DIR;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mM88B8AAoUBwXkLr4UAAAAASUVORK5CYII=', 'base64');
const steps = [];
const step = async (name, fn) => { await fn(); steps.push(name); console.log('ok - ' + name); };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 860 }, deviceScaleFactor: SHOTS ? 2 : 1,
    permissions: ['clipboard-read', 'clipboard-write'], acceptDownloads: true,
  });
  await ctx.route(/tile\.openstreetmap\.org/, (r) => r.fulfill({ contentType: 'image/png', body: PNG }));
  await ctx.route(/nominatim\.openstreetmap\.org/, (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify([{ lat: '37.5512', lon: '126.9237' }]) }));
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_/.test(m.text())) errors.push(m.text()); });
  const shot = async (name) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, name + '.png') }); };
  const toast = () => p.locator('#toast').textContent();

  await p.goto(PAGE);
  await p.evaluate(() => document.fonts.ready);

  await step('첫 화면에 안내와 예시가 보인다', async () => {
    assert.equal(await p.locator('#home h1').isVisible(), true);
    assert.equal(await p.locator('.demo mark').count(), 4);
    await shot('home');
  });

  await step('샘플을 불러오면 주제에 맞는 보기 방식이 정해진다', async () => {
    await p.click('#btn-home-samples');
    const metas = await p.locator('.col-meta').allTextContents();
    assert.deepEqual(metas, ['지도, 4개', '시트, 3개', '배우기, 3개']);
    assert.equal(await p.locator('#col-title').textContent(), '성수 데이트 코스');
    assert.equal(await p.locator('[role=tab][aria-selected=true]').textContent(), '지도');
  });

  await step('지도: 핀 4개, 장소 이름·주소·시간·메뉴가 보인다', async () => {
    await p.waitForSelector('#map .pin');
    assert.equal(await p.locator('#map .pin').count(), 4);
    const first = await p.locator('.place').first().innerText();
    for (const t of ['카페 오롯', '서울 성동구 연무장길 41', '11:00 - 21:00', '7,000원']) assert.ok(first.includes(t), t);
  });

  await step('지도: 키보드로 장소를 고를 수 있다', async () => {
    await p.locator('.place-name').nth(1).focus();
    await p.keyboard.press('Enter');
    assert.equal(await p.locator('.place-name').nth(1).getAttribute('aria-pressed'), 'true');
    await p.waitForSelector('.leaflet-popup-content');
    assert.ok((await p.locator('.leaflet-popup-content').innerText()).includes('성수 화덕집'));
    await shot('map');
  });

  await step('보기 방식 탭: 화살표 키로 바꾸고 탭 패널과 이어져 있다', async () => {
    await p.focus('#tab-place');
    await p.keyboard.press('ArrowRight');
    assert.equal(await p.locator('[role=tab][aria-selected=true]').textContent(), '배우기');
    assert.equal(await p.evaluate(() => document.activeElement.id), 'tab-skill');
    assert.equal(await p.locator('#panel').getAttribute('aria-labelledby'), 'tab-skill');
    await p.keyboard.press('ArrowLeft');
    assert.equal(await p.locator('[role=tab][aria-selected=true]').textContent(), '지도');
  });

  await step('시트: 표, 복사, CSV 내려받기가 동작하고 수식이 무력화된다', async () => {
    await p.locator('.col-link').nth(2).click();
    await p.click('#tab-info');
    assert.equal(await p.locator('table.sheet tbody tr').count(), 3);
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('text=CSV 파일 내려받기')]);
    const csv = fs.readFileSync(await dl.path(), 'utf8');
    assert.equal(csv.charCodeAt(0), 0xfeff);
    assert.ok(csv.includes("'=VLOOKUP( 입력"), 'formula neutralized');
    assert.equal(/(^|,|")=/m.test(csv), false);
    await p.click('text=구글 시트용으로 복사');
    const clip = await p.evaluate(() => navigator.clipboard.readText());
    assert.equal(clip.split('\r\n')[0], '번호\t제목\t핵심 내용\t태그\t링크');
    await p.click('#tab-skill');
  });

  await step('배우기: 단계를 체크하면 진도가 오르고 포커스가 유지된다', async () => {
    assert.equal(await p.locator('.lesson').count(), 3);
    assert.ok((await p.locator('.progress h2').textContent()).includes('0%'));
    const box = p.locator('.lesson details[open] .steps input').first();
    const id = await box.getAttribute('id');
    await box.focus();
    await p.keyboard.press('Space');
    assert.ok((await p.locator('.progress h2').textContent()).includes('7%'));
    assert.equal(await p.evaluate(() => document.activeElement.id), id);
    await shot('learn');
  });

  await step('시트 화면 스크린샷용 컬렉션', async () => {
    await p.locator('.col-link').nth(1).click();
    assert.equal(await p.locator('[role=tab][aria-selected=true]').textContent(), '시트');
    await shot('sheet');
  });

  await step('새 컬렉션: 빈 이름은 막고, 이름으로 보기 방식을 정한다', async () => {
    await p.click('#btn-new');
    await p.click('#btn-name-save');
    assert.equal(await p.locator('#err-colname').textContent(), '컬렉션 이름을 입력해 주세요.');
    await p.fill('#in-colname', '홍대 맛집');
    await p.keyboard.press('Enter');
    assert.equal(await p.locator('#col-title').textContent(), '홍대 맛집');
    assert.equal(await p.locator('[role=tab][aria-selected=true]').textContent(), '지도');
    assert.ok(await p.locator('.blank').isVisible());
  });

  await step('게시물 추가: 위험한 링크와 빈 캡션을 설명과 함께 막는다', async () => {
    await p.click('#btn-add');
    await p.fill('#in-url', 'javascript:alert(document.domain)');
    await p.click('#btn-post-save');
    assert.equal(await p.locator('#err-url').textContent(), 'http 또는 https로 시작하는 주소만 넣을 수 있어요.');
    assert.equal(await p.locator('#in-url').getAttribute('aria-invalid'), 'true');
    await p.fill('#in-url', 'https://www.instagram.com/p/ABC123/');
    await p.click('#btn-post-save');
    assert.equal(await p.locator('#err-caption').textContent(), '캡션을 붙여 넣어 주세요.');
    await p.fill('#in-caption', '<img src=x onerror="window.__x=1">\n📍 서울 마포구 와우산로 21\n테스트 식당\n⏰ 오전 11시~오후 9시\n돈카츠 13,000원');
    await p.click('#btn-post-save');
    const text = await p.locator('.place').first().innerText();
    for (const t of ['서울 마포구 와우산로 21', '오전 11시~오후 9시', '돈카츠', '13,000원']) assert.ok(text.includes(t), t);
    assert.equal(await p.evaluate(() => !!window.__x), false);
    assert.equal(await p.locator('.place img').count(), 0);
    assert.equal(await p.locator('a.link[href^="javascript"]').count(), 0);
  });

  await step('고치기: 잘못 읽은 이름을 바로잡을 수 있다', async () => {
    await p.locator('[data-edit]').first().click();
    assert.equal(await p.locator('#edit-fields').isVisible(), true);
    assert.equal(await p.inputValue('#in-address'), '서울 마포구 와우산로 21');
    await p.fill('#in-name', '홍대 돈카츠집');
    await p.click('#btn-post-save');
    assert.ok((await p.locator('.place-name').first().innerText()).includes('홍대 돈카츠집'));
  });

  await step('위치: 주소 검색으로 핀을 놓는다', async () => {
    assert.equal(await p.locator('#map .pin').count(), 0);
    await p.click('text=주소로 위치 찾기');
    await p.waitForSelector('#map .pin');
    assert.equal(await toast(), '주소로 위치를 찾았어요.');
  });

  await step('위치: 키보드만으로 지도 가운데에 핀을 놓는다', async () => {
    await p.click('#btn-add');
    await p.fill('#in-caption', '이름만 있는 술집\n분위기 좋음');
    await p.click('#btn-post-save');
    await p.locator('text=지도에서 위치 정하기').focus();
    await p.keyboard.press('Enter');
    assert.equal(await p.evaluate(() => document.activeElement.id), 'btn-pin-center');
    await p.keyboard.press('Enter');
    assert.equal(await p.locator('#map .pin').count(), 2);
    assert.equal(await p.locator('.pick-banner').count(), 0);
  });

  await step('삭제: 확인 창에서 취소하면 남고, 확인하면 지워진다', async () => {
    const del = p.locator('.place').nth(1).locator('button', { hasText: '삭제' });
    await del.click();
    assert.ok((await p.locator('#dlg-confirm-text').textContent()).includes('이름만 있는 술집'));
    await p.keyboard.press('Escape');
    assert.equal(await p.locator('.place').count(), 2);
    await del.click();
    await p.click('#btn-confirm-ok');
    await p.waitForFunction(() => document.querySelectorAll('.place').length === 1);
  });

  await step('이름 바꾸기와 새로고침 뒤 유지', async () => {
    await p.click('#btn-rename');
    await p.fill('#in-colname', '홍대 맛집 모음');
    await p.click('#btn-name-save');
    await p.reload();
    assert.equal(await p.locator('#col-title').textContent(), '홍대 맛집 모음');
    assert.equal(await p.locator('.col-link').count(), 4);
    assert.ok((await p.locator('.place-name').first().innerText()).includes('홍대 돈카츠집'));
    assert.equal(await p.locator('#map .pin').count(), 1);
  });

  await step('백업: 내려받은 파일을 지운 뒤 다시 불러온다', async () => {
    await p.click('.tools summary');
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#btn-export')]);
    const file = await dl.path();
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).collections.length, 4);
    await p.click('#btn-reset');
    await p.click('#btn-confirm-ok');
    await p.waitForFunction(() => document.querySelectorAll('.col-link').length === 0);
    assert.ok(await p.locator('#home').isVisible());
    await p.setInputFiles('#file-import', { name: 'backup.json', mimeType: 'application/json', buffer: fs.readFileSync(file) });
    await p.waitForSelector('.col-link');
    assert.equal(await p.locator('.col-link').count(), 4);
    await p.setInputFiles('#file-import', { name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"a":1}') });
    await p.waitForFunction(() => document.querySelector('#toast').textContent.includes('백업 파일이 아니'));
  });

  await step('깨진 저장 데이터가 있어도 화면이 뜬다', async () => {
    await p.evaluate(() => localStorage.setItem('moabogi.v1', JSON.stringify({ collections: [{ id: 'a', name: 'x', posts: [{ id: 'b', caption: 'c' }] }], currentId: 'a' })));
    await p.reload();
    assert.equal(await p.locator('#col-title').textContent(), 'x');
    await p.evaluate(() => localStorage.setItem('moabogi.v1', '{{{'));
    await p.reload();
    assert.ok(await p.locator('#home').isVisible());
  });

  await step('휴대폰 폭: 가로 넘침이 없고 첫 장소가 첫 화면 근처에 있다', async () => {
    await p.setViewportSize({ width: 390, height: 800 });
    await p.click('#btn-home-samples');
    await p.waitForSelector('#map .pin');
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    const top = await p.locator('.place').first().evaluate((e) => e.getBoundingClientRect().top + scrollY);
    assert.ok(top < 700, 'first place at ' + top);
    await shot('mobile-map');
    await p.locator('.col-link').nth(2).click();
    await shot('mobile-learn');
  });

  await step('200% 확대(폭 640px)에서 가로 넘침이 없다', async () => {
    await p.setViewportSize({ width: 640, height: 430 });
    for (let i = 0; i < 3; i++) {
      await p.locator('.col-link').nth(i).click();
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, 'collection ' + i);
    }
  });

  assert.deepEqual(errors, [], 'page errors');
  await browser.close();
  console.log('\n# pass ' + steps.length);
})().catch((e) => { console.error('\nnot ok - after "' + steps[steps.length - 1] + '"\n', e); process.exit(1); });
