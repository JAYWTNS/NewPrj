/* 서명한 가짜 웹훅을 보내 검증봇을 시험한다.
 * 사용: IG_APP_SECRET=... node scripts/simulate.mjs http://localhost:8787/webhook [post|reel|label|all] */
import { hmacHex } from '../src/meta.js';
import * as fx from '../test/fixtures.js';

const [url = 'http://localhost:8787/webhook', which = 'all'] = process.argv.slice(2);
const secret = process.env.IG_APP_SECRET;
if (!secret) { console.error('IG_APP_SECRET 환경변수가 필요해요.'); process.exit(1); }
const pick = { post: [fx.igPost], reel: [fx.igReel], label: [fx.label], all: [fx.label, fx.igReel, fx.igPost, fx.echo] }[which];
for (const payload of pick) {
  const body = JSON.stringify(payload);
  const res = await fetch(url, { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + (await hmacHex(secret, body)) } });
  console.log(payload.entry[0].messaging[0].message.mid, res.status, await res.text());
}
