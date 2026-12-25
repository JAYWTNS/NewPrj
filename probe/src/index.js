/* 갈피 0단계 검증봇. 인스타 DM 웹훅을 받아 무엇이 오는지 기록하고 결과표를 보여 준다. */
import { verifyChallenge, verifySignature, incomingMessages, fetchProfile, fetchMedia, fetchMessage, sendText, subscribeBot, safeEqual } from './meta.js';
import { analyze, scheduleChecks, replyText } from './analyze.js';
import { buildReport, renderHtml } from './report.js';

const MAX_BODY = 256 * 1024;

const text = (body, status = 200, type = 'text/plain; charset=utf-8') =>
  new Response(body, { status, headers: { 'Content-Type': type, 'Cache-Control': 'no-store' } });

/** 결과표는 브라우저 기본 로그인 창(아이디 admin, 비밀번호 ADMIN_KEY)으로 보호한다. */
function authorized(request, env) {
  if (!env.ADMIN_KEY || env.ADMIN_KEY.length < 16) return false;
  const h = request.headers.get('Authorization') || '';
  if (!h.startsWith('Basic ')) return false;
  let decoded = '';
  try { decoded = atob(h.slice(6)); } catch (e) { return false; }
  return safeEqual(decoded, 'admin:' + env.ADMIN_KEY);
}
const askLogin = () => new Response('로그인이 필요해요.', { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="galpi-probe", charset="UTF-8"' } });

/** 주소를 열어 상태만 기록한다. 사진·영상 내용은 저장하지 않고, 웹페이지가 오면 원인 확인용으로 앞부분만 남긴다. */
export async function checkUrl(url, fetchImpl = fetch) {
  try {
    const res = await fetchImpl(url, { method: 'GET', redirect: 'follow', headers: { 'User-Agent': 'GalpiProbe/0.1', Accept: 'image/*,video/*,*/*' } });
    const bytes = Number(res.headers.get('content-length')) || null;
    if ((res.headers.get('content-type') || '').startsWith('text/html')) {
      const html = await res.text();
      const metas = (html.match(/<meta[^>]+(?:og:|twitter:)[^>]+>/g) || []).slice(0, 12).map((m) => m.slice(0, 200));
      const note = { finalUrl: String(res.url).split('?')[0], length: html.length, title: (html.match(/<title[^>]*>([^<]*)/) || [])[1] || '', metas, head: html.slice(0, 400) };
      return { status: res.status, content_type: res.headers.get('content-type'), bytes: null, error: JSON.stringify(note) };
    }
    if (res.body && res.body.cancel) await res.body.cancel();
    return { status: res.status, content_type: res.headers.get('content-type'), bytes, error: null };
  } catch (err) {
    return { status: 0, content_type: null, bytes: null, error: String(err && err.message).slice(0, 200) };
  }
}

export async function runDueChecks(env, fetchImpl = fetch, now = Date.now(), limit = 50) {
  const { results } = await env.DB.prepare('SELECT id, url FROM url_checks WHERE checked_at IS NULL AND due_at <= ? ORDER BY due_at LIMIT ?').bind(now, limit).all();
  for (const row of results) {
    const r = await checkUrl(row.url, fetchImpl);
    await env.DB.prepare('UPDATE url_checks SET checked_at = ?, status = ?, content_type = ?, bytes = ?, error = ? WHERE id = ?')
      .bind(Date.now(), r.status, r.content_type, r.bytes, r.error, row.id).run();
  }
  return results.length;
}

/** 공유 메시지를 메시지 조회 API로 한 번씩 다시 읽어 본다. 결과는 url_checks에 label='message_api'로 남긴다. */
export async function runMessageLookups(env, fetchImpl = fetch) {
  if (!env.IG_ACCESS_TOKEN) return 0;
  const { results } = await env.DB.prepare("SELECT mid FROM messages WHERE kind IN ('ig_post','ig_reel') AND mid NOT IN (SELECT mid FROM url_checks WHERE label = 'message_api') ORDER BY received_at DESC LIMIT 5").all();
  for (const { mid } of results) {
    const r = await fetchMessage(env, mid, fetchImpl);
    await env.DB.prepare("INSERT INTO url_checks (mid, url, label, due_at, age_label, checked_at, status, error) VALUES (?, '', 'message_api', 0, '조회', ?, ?, ?)")
      .bind(mid, Date.now(), r.shares.status, JSON.stringify(r)).run();
  }
  return results.length;
}

/** 메시지 하나 처리: 요약 → 팔로우 확인 → 미디어 조회 → 주소 확인 일정 → 테스터에게 답장 */
export async function processMessage(env, m, fetchImpl = fetch, now = Date.now()) {
  const summary = analyze(m);
  const inserted = await env.DB.prepare('INSERT OR IGNORE INTO messages (mid, received_at, sender, kind, summary) VALUES (?, ?, ?, ?, ?)')
    .bind(m.message.mid, now, m.sender.id, summary.kind, JSON.stringify(summary)).run();
  if (!inserted.meta.changes) return 'duplicate';
  if (summary.kind === 'text' && summary.text.startsWith('#')) return 'label';

  const profile = env.IG_ACCESS_TOKEN ? await fetchProfile(env, m.sender.id, fetchImpl) : null;
  const mediaId = (summary.attachments.find((a) => a.mediaId) || {}).mediaId;
  const media = env.IG_ACCESS_TOKEN && mediaId ? await fetchMedia(env, mediaId, fetchImpl) : null;
  await env.DB.prepare('UPDATE messages SET profile = ?, media_lookup = ? WHERE mid = ?')
    .bind(profile ? JSON.stringify(profile) : null, media ? JSON.stringify(media) : null, m.message.mid).run();

  const checks = scheduleChecks(summary, now);
  if (checks.length) {
    await env.DB.batch(checks.map((c) => env.DB.prepare('INSERT INTO url_checks (mid, url, label, due_at, age_label) VALUES (?, ?, ?, ?, ?)')
      .bind(m.message.mid, c.url, c.label, c.due_at, c.age_label)));
    await runDueChecks(env, fetchImpl, now);
  }

  if (env.IG_ACCESS_TOKEN && env.REPLY !== 'off') {
    const status = await sendText(env, m.recipient.id, m.sender.id, replyText(summary, profile), fetchImpl);
    await env.DB.prepare('UPDATE messages SET reply_status = ? WHERE mid = ?').bind(status, m.message.mid).run();
  }
  return 'processed';
}

export async function loadReport(env) {
  const { results: messages } = await env.DB.prepare('SELECT * FROM messages ORDER BY received_at').all();
  const { results: checks } = await env.DB.prepare('SELECT * FROM url_checks').all();
  return buildReport(messages, checks);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/webhook' && request.method === 'GET') {
      const challenge = verifyChallenge(url, env.IG_VERIFY_TOKEN);
      return challenge === null ? text('확인 실패', 403) : text(challenge);
    }

    if (url.pathname === '/webhook' && request.method === 'POST') {
      const raw = await request.text();
      if (raw.length > MAX_BODY) return text('너무 커요', 413);
      if (!(await verifySignature(env.IG_APP_SECRET, raw, request.headers.get('X-Hub-Signature-256')))) return text('서명이 맞지 않아요', 401);
      let body;
      try { body = JSON.parse(raw); } catch (e) { return text('JSON이 아니에요', 400); }
      await env.DB.prepare('INSERT INTO webhooks (received_at, signature_ok, body) VALUES (?, 1, ?)').bind(Date.now(), raw).run();
      for (const m of incomingMessages(body)) {
        ctx.waitUntil(processMessage(env, m).catch((err) => console.error('처리 실패', m.message.mid, err)));
      }
      return text('EVENT_RECEIVED');
    }

    if (url.pathname === '/report' || url.pathname === '/report.json') {
      if (!authorized(request, env)) return askLogin();
      const report = await loadReport(env);
      if (url.pathname === '/report.json') {
        const { results: raw } = await env.DB.prepare('SELECT id, received_at, body FROM webhooks ORDER BY id DESC LIMIT 200').all();
        return text(JSON.stringify({ report, raw: raw.map((r) => ({ ...r, body: JSON.parse(r.body) })) }, null, 2), 200, 'application/json; charset=utf-8');
      }
      return text(renderHtml(report), 200, 'text/html; charset=utf-8');
    }

    if (url.pathname === '/setup') {
      if (!authorized(request, env)) return askLogin();
      if (!env.IG_ACCESS_TOKEN) return text('IG_ACCESS_TOKEN이 아직 없어요.', 400);
      const r = await subscribeBot(env);
      return text(r.ok ? '연결 완료! 봇이 받은 DM이 이제 검증봇으로 와요.' : `실패: ${r.step}\n${JSON.stringify(r, null, 2)}`, r.ok ? 200 : 502);
    }

    if (url.pathname === '/purge' && request.method === 'POST') {
      if (!authorized(request, env)) return askLogin();
      await env.DB.batch(['webhooks', 'messages', 'url_checks'].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
      return text('모든 검증 데이터를 지웠어요.');
    }

    if (url.pathname === '/') return text('갈피 검증봇이 동작 중이에요.');
    return text('없는 주소예요.', 404);
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(runDueChecks(env));
    ctx.waitUntil(runMessageLookups(env));
  },
};
