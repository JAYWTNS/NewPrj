/* Meta(인스타그램) 쪽 통신: 웹훅 검증, 메시지 꺼내기, 프로필·미디어 조회, 답장. */

const enc = new TextEncoder();

/** 길이가 같을 때 모든 글자를 비교해, 걸린 시간으로 값이 새지 않게 한다. */
export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function hmacHex(secret, body) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(body));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** X-Hub-Signature-256: sha256=<앱 시크릿으로 만든 본문 HMAC> */
export async function verifySignature(secret, rawBody, header) {
  if (!secret || typeof header !== 'string' || !header.startsWith('sha256=')) return false;
  return safeEqual(header.slice(7), await hmacHex(secret, rawBody));
}

/** 웹훅 등록 때 Meta가 보내는 GET 확인 요청. 맞으면 돌려줄 challenge, 아니면 null. */
export function verifyChallenge(url, verifyToken) {
  const p = url.searchParams;
  if (!verifyToken || p.get('hub.mode') !== 'subscribe') return null;
  if (!safeEqual(p.get('hub.verify_token') || '', verifyToken)) return null;
  return p.get('hub.challenge');
}

/** 웹훅 본문에서 사용자가 보낸 메시지만 꺼낸다. 봇이 보낸 것(is_echo), 삭제, 읽음 표시는 뺀다. */
export function incomingMessages(body) {
  const out = [];
  if (!body || !Array.isArray(body.entry)) return out;
  for (const entry of body.entry) {
    for (const m of entry.messaging || []) {
      const msg = m && m.message;
      if (!msg || !msg.mid || !m.sender || !m.sender.id) continue;
      if (msg.is_echo || msg.is_deleted || msg.is_self) continue;
      if (entry.id && m.sender.id === entry.id) continue;
      out.push(m);
    }
  }
  return out;
}

const graph = (env) => `https://${env.GRAPH_HOST || 'graph.facebook.com'}/${env.GRAPH_VERSION || 'v27.0'}`;

async function getJson(fetchImpl, url, token, method = 'GET') {
  try {
    const res = await fetchImpl(url, { method, headers: { Authorization: 'Bearer ' + token } });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch (e) { data = { raw: text.slice(0, 500) }; }
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    return { ok: false, status: 0, data: { error: String(err && err.message) } };
  }
}

/** 0단계 확인 5번: 이 사람이 봇 계정을 팔로우하는지. */
export function fetchProfile(env, igsid, fetchImpl = fetch) {
  const fields = 'username,follower_count,is_user_follow_business,is_business_follow_user,is_verified_user';
  return getJson(fetchImpl, `${graph(env)}/${encodeURIComponent(igsid)}?fields=${fields}`, env.IG_ACCESS_TOKEN);
}

/** 메시지 조회 API로 공유 항목의 원본 링크나 나머지 사진을 얻을 수 있는지 본다. */
export async function fetchMessage(env, mid, fetchImpl = fetch) {
  const out = {};
  for (const fields of ['shares', 'shares{link,name,description,id}', 'attachments', 'story,message,from']) {
    out[fields] = await getJson(fetchImpl, `${graph(env)}/${encodeURIComponent(mid)}?fields=${fields}`, env.IG_ACCESS_TOKEN);
  }
  return out;
}

/** 0단계 확인 3번: 공유된 게시물의 미디어 ID로 원본 주소(permalink)를 얻을 수 있는지. 남의 게시물이면 실패가 예상된다. */
export function fetchMedia(env, mediaId, fetchImpl = fetch) {
  const fields = 'id,media_type,permalink,media_url,thumbnail_url,caption,children{media_type,media_url}';
  return getJson(fetchImpl, `${graph(env)}/${encodeURIComponent(mediaId)}?fields=${fields}`, env.IG_ACCESS_TOKEN);
}

/**
 * 봇 계정이 받은 메시지를 이 앱의 웹훅으로 보내도록 켠다.
 * 토큰에 다른 계정이 함께 연결돼 있어도 BOT_USERNAME 계정만 켠다.
 */
export async function subscribeBot(env, fetchImpl = fetch) {
  const list = await getJson(fetchImpl, `${graph(env)}/me/assigned_instagram_accounts?fields=id,username`, env.IG_ACCESS_TOKEN);
  if (!list.ok) return { ok: false, step: '계정 조회', status: list.status, detail: list.data };
  const accounts = list.data.data || [];
  const bot = accounts.find((a) => a.username === env.BOT_USERNAME);
  if (!bot) return { ok: false, step: '봇 계정 찾기', detail: { 찾는_계정: env.BOT_USERNAME, 연결된_계정: accounts.map((a) => a.username) } };
  const sub = await getJson(fetchImpl, `${graph(env)}/${encodeURIComponent(bot.id)}/subscribed_apps?subscribed_fields=messages`, env.IG_ACCESS_TOKEN, 'POST');
  return { ok: sub.ok && sub.data.success === true, step: '웹훅 구독', status: sub.status, detail: sub.data };
}

/** 메시지 한 통은 1000바이트까지라 넘으면 줄 단위로 나눈다. */
export function splitMessage(text, limit = 1000) {
  const size = (s) => enc.encode(s).length;
  const parts = [];
  let cur = '';
  for (const line of text.split('\n')) {
    const next = cur ? cur + '\n' + line : line;
    if (size(next) <= limit) { cur = next; continue; }
    if (cur) parts.push(cur);
    cur = line;
    while (size(cur) > limit) {
      let cut = cur.length;
      while (size(cur.slice(0, cut)) > limit) cut--;
      parts.push(cur.slice(0, cut));
      cur = cur.slice(cut);
    }
  }
  if (cur) parts.push(cur);
  return parts;
}

/** 테스터에게 무엇을 받았는지 바로 알려 준다. 사용자가 보낸 뒤 24시간 안에만 보낼 수 있다. */
export async function sendText(env, botId, igsid, text, fetchImpl = fetch) {
  for (const part of splitMessage(text)) {
    const res = await fetchImpl(`${graph(env)}/${encodeURIComponent(botId)}/messages`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.IG_ACCESS_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipient: { id: igsid }, message: { text: part } }),
    });
    if (!res.ok) return `실패 ${res.status}: ${(await res.text()).slice(0, 300)}`;
  }
  return 'ok';
}
