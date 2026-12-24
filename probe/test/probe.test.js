import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifySignature, verifyChallenge, incomingMessages, hmacHex, splitMessage, subscribeBot } from '../src/meta.js';
import { analyze, scheduleChecks, replyText, findUrls } from '../src/analyze.js';
import worker, { processMessage, runDueChecks, runMessageLookups, loadReport } from '../src/index.js';
import { renderHtml } from '../src/report.js';
import { fakeD1 } from './fake-d1.js';
import * as fx from './fixtures.js';

const SECRET = 'test-app-secret';
const ADMIN = 'admin-key-1234567890';

/** 가짜 Meta API와 CDN: 호출을 기록하고 정해 둔 답을 준다. */
function fakeFetch() {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET', body: init.body });
    const u = new URL(url);
    if (u.hostname === 'lookaside.fbsbx.com') return new Response('x'.repeat(10), { status: 200, headers: { 'content-type': 'image/jpeg', 'content-length': '10' } });
    if (u.pathname.endsWith('/messages')) return new Response('{"message_id":"m"}', { status: 200 });
    if (u.searchParams.get('fields')?.includes('is_user_follow_business')) return Response.json({ username: 'tester', is_user_follow_business: true });
    if (u.searchParams.get('fields')?.includes('permalink')) return Response.json({ error: { message: 'Unsupported get request' } }, { status: 400 });
    return new Response('not found', { status: 404 });
  };
  fn.calls = calls;
  return fn;
}
const env = (extra = {}) => ({ DB: fakeD1(), IG_APP_SECRET: SECRET, IG_VERIFY_TOKEN: 'verify-me', IG_ACCESS_TOKEN: 'tok', ADMIN_KEY: ADMIN, ...extra });
const ctx = () => { const p = []; return { waitUntil: (x) => p.push(x), done: () => Promise.all(p) }; };

test('서명: 맞는 서명만 통과한다', async () => {
  const body = JSON.stringify(fx.igPost);
  const sig = 'sha256=' + (await hmacHex(SECRET, body));
  assert.equal(await verifySignature(SECRET, body, sig), true);
  assert.equal(await verifySignature(SECRET, body + ' ', sig), false);
  assert.equal(await verifySignature(SECRET, body, 'sha256=00'), false);
  assert.equal(await verifySignature('', body, sig), false);
  assert.equal(await verifySignature(SECRET, body, undefined), false);
});

test('웹훅 등록 확인: verify token이 맞을 때만 challenge를 돌려준다', () => {
  const u = (t) => new URL(`https://x/webhook?hub.mode=subscribe&hub.verify_token=${t}&hub.challenge=123`);
  assert.equal(verifyChallenge(u('verify-me'), 'verify-me'), '123');
  assert.equal(verifyChallenge(u('wrong'), 'verify-me'), null);
  assert.equal(verifyChallenge(u('verify-me'), ''), null);
});

test('봇이 보낸 메시지(is_echo)는 처리하지 않는다', () => {
  assert.equal(incomingMessages(fx.echo).length, 0);
  assert.equal(incomingMessages(fx.igPost).length, 1);
  assert.equal(incomingMessages({}).length, 0);
});

test('요약: 첨부 유형, payload 키, 캡션 길이, 주소를 남긴다', () => {
  const s = analyze(incomingMessages(fx.igPost)[0]);
  assert.equal(s.kind, 'ig_post');
  assert.deepEqual(s.attachments[0].payloadKeys, ['ig_post_media_id', 'title', 'url']);
  assert.equal(s.attachments[0].mediaId, '18000000000000001');
  assert.ok(s.attachments[0].captionLength > 10);
  assert.equal(s.attachments[0].urls[0].host, 'lookaside.fbsbx.com');
  const r = analyze(incomingMessages(fx.igReel)[0]);
  assert.equal(r.kind, 'ig_reel');
  assert.equal(r.attachments[0].captionLength, 0);
});

test('문서에 없는 깊은 필드의 주소도 찾는다', () => {
  const urls = findUrls({ a: { b: [{ video_url: 'https://v.example/1.mp4' }] } });
  assert.deepEqual(urls, [{ path: 'a.b[0].video_url', url: 'https://v.example/1.mp4' }]);
});

test('주소 확인 일정은 0분부터 72시간까지 5번이다', () => {
  const s = analyze(incomingMessages(fx.igPost)[0]);
  const rows = scheduleChecks(s, 1000);
  assert.equal(rows.length, 5);
  assert.deepEqual(rows.map((r) => r.due_at - 1000), [0, 3600e3, 6 * 3600e3, 24 * 3600e3, 72 * 3600e3]);
});

test('답장은 1000바이트씩 나눈다', () => {
  const parts = splitMessage('가'.repeat(800));
  assert.ok(parts.every((p) => new TextEncoder().encode(p).length <= 1000));
  assert.equal(parts.join(''), '가'.repeat(800));
  assert.match(replyText(analyze(incomingMessages(fx.igPost)[0]), { ok: true, data: { is_user_follow_business: true } }), /팔로우 중/);
});

test('처리: 팔로우 확인, 미디어 조회, 즉시 주소 확인, 답장까지 하고 중복은 건너뛴다', async () => {
  const e = env();
  const f = fakeFetch();
  const m = incomingMessages(fx.igPost)[0];
  assert.equal(await processMessage(e, m, f, 1000), 'processed');
  assert.equal(await processMessage(e, m, f, 2000), 'duplicate');
  const row = await e.DB.prepare('SELECT * FROM messages WHERE mid = ?').bind('mid.post1').first();
  assert.equal(JSON.parse(row.profile).data.is_user_follow_business, true);
  assert.equal(JSON.parse(row.media_lookup).ok, false);
  assert.equal(row.reply_status, 'ok');
  const done = await e.DB.prepare('SELECT COUNT(*) n FROM url_checks WHERE checked_at IS NOT NULL').first();
  assert.equal(done.n, 1, '0분 확인만 바로 실행');
  const reply = f.calls.find((c) => c.url.endsWith(`/${fx.BOT_ID}/messages`));
  assert.equal(JSON.parse(reply.body).recipient.id, fx.USER_ID);
});

test('크론: 시간이 된 주소 확인만 실행한다', async () => {
  const e = env();
  const f = fakeFetch();
  await processMessage(e, incomingMessages(fx.igPost)[0], f, 1000);
  assert.equal(await runDueChecks(e, f, 1000 + 3600e3), 1);
  assert.equal(await runDueChecks(e, f, 1000 + 3600e3), 0);
  assert.equal(await runDueChecks(e, f, 1000 + 100 * 3600e3), 3);
});

test('결과표: 이름표를 다음 공유에 붙이고, 항목별로 정리한다', async () => {
  const e = env({ REPLY: 'off' });
  const f = fakeFetch();
  await processMessage(e, incomingMessages(fx.label)[0], f, 1000);
  await processMessage(e, incomingMessages(fx.igReel)[0], f, 2000);
  await processMessage(e, incomingMessages(fx.igPost)[0], f, 3000);
  const r = await loadReport(e);
  assert.equal(r.findings.q1_multiImage.length, 2);
  assert.equal(r.findings.q1_multiImage[0].label, '릴스-끝자막');
  assert.equal(r.findings.q1_multiImage[1].label, '', '이름표는 한 번만 쓴다');
  assert.equal(r.findings.q3_permalink[0].ok, false);
  assert.equal(r.findings.q5_follow.length, 2);
  assert.deepEqual(r.payloadKeysByType.ig_reel, ['reel_video_id', 'title', 'url']);
  const html = renderHtml(r);
  assert.match(html, /릴스-끝자막/);
  assert.doesNotMatch(html, /<script/);
});

test('결과표 HTML은 받은 글자를 이스케이프한다', async () => {
  const e = env({ REPLY: 'off' });
  const f = fakeFetch();
  const evil = JSON.parse(JSON.stringify(fx.label));
  evil.entry[0].messaging[0].message = { mid: 'mid.x', text: '#<script>alert(1)</script>' };
  await processMessage(e, incomingMessages(evil)[0], f, 1000);
  await processMessage(e, incomingMessages(fx.igPost)[0], f, 2000);
  const html = renderHtml(await loadReport(e));
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /&lt;script&gt;/);
});

test('HTTP: 서명 없는 POST는 401, 서명 맞으면 200 후 처리', async () => {
  const e = env({ REPLY: 'off' });
  const body = JSON.stringify(fx.igPost);
  const bad = await worker.fetch(new Request('https://p/webhook', { method: 'POST', body }), e, ctx());
  assert.equal(bad.status, 401);
  const c = ctx();
  const sig = 'sha256=' + (await hmacHex(SECRET, body));
  globalThis.fetch = fakeFetch();
  const ok = await worker.fetch(new Request('https://p/webhook', { method: 'POST', body, headers: { 'X-Hub-Signature-256': sig } }), e, c);
  assert.equal(ok.status, 200);
  await c.done();
  const n = await e.DB.prepare('SELECT COUNT(*) n FROM messages').first();
  assert.equal(n.n, 1);
});

test('HTTP: 결과표는 로그인 없이 볼 수 없다', async () => {
  const e = env();
  const no = await worker.fetch(new Request('https://p/report'), e, ctx());
  assert.equal(no.status, 401);
  const wrong = await worker.fetch(new Request('https://p/report', { headers: { Authorization: 'Basic ' + btoa('admin:nope') } }), e, ctx());
  assert.equal(wrong.status, 401);
  const ok = await worker.fetch(new Request('https://p/report', { headers: { Authorization: 'Basic ' + btoa('admin:' + ADMIN) } }), e, ctx());
  assert.equal(ok.status, 200);
  const short = await worker.fetch(new Request('https://p/report', { headers: { Authorization: 'Basic ' + btoa('admin:short') } }), env({ ADMIN_KEY: 'short' }), ctx());
  assert.equal(short.status, 401, '짧은 비밀번호는 거부');
});

test('연결: 봇 계정만 구독하고, 없으면 구독하지 않는다', async () => {
  const calls = [];
  const f = async (url, init) => {
    calls.push(`${init.method} ${new URL(url).pathname}`);
    if (url.includes('assigned_instagram_accounts')) return Response.json({ data: [{ id: '1', username: 'personal' }, { id: '2', username: 'galpi.official' }] });
    return Response.json({ success: true });
  };
  assert.equal((await subscribeBot(env({ BOT_USERNAME: 'galpi.official' }), f)).ok, true);
  assert.deepEqual(calls, ['GET /v27.0/me/assigned_instagram_accounts', 'POST /v27.0/2/subscribed_apps']);
  assert.equal((await subscribeBot(env({ BOT_USERNAME: 'other' }), f)).ok, false);
  assert.equal(calls.length, 3);
});

test('메시지 조회: 공유 메시지마다 한 번만 조회한다', async () => {
  const e = env({ REPLY: 'off' });
  await processMessage(e, incomingMessages(fx.igPost)[0], fakeFetch(), 1000);
  assert.equal(await runMessageLookups(e, fakeFetch()), 1);
  assert.equal(await runMessageLookups(e, fakeFetch()), 0);
});
