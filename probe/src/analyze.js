/* 받은 메시지에 무엇이 들어 있는지 요약한다. 검증 결과표(report)와 테스터 답장에 쓴다. */

const URL_KEY_RE = /url$/i;

/** 객체 안의 모든 http 주소를 위치와 함께 꺼낸다. 문서에 없는 필드도 놓치지 않으려고 전부 훑는다. */
export function findUrls(value, path = '', out = []) {
  if (typeof value === 'string') {
    if (/^https?:\/\//i.test(value)) out.push({ path, url: value });
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => findUrls(v, `${path}[${i}]`, out));
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) findUrls(v, path ? `${path}.${k}` : k, out);
  }
  return out;
}

function hostOf(url) {
  try { return new URL(url).hostname; } catch (e) { return ''; }
}

/** 공유 첨부 하나의 요약. payload에 어떤 키가 있었는지를 그대로 남긴다. */
function summarizeAttachment(a, i) {
  const p = (a && a.payload) || {};
  const caption = typeof p.title === 'string' ? p.title : '';
  return {
    index: i,
    type: a && a.type,
    payloadKeys: Object.keys(p).sort(),
    mediaId: p.ig_post_media_id || p.reel_video_id || p.id || null,
    captionLength: caption.length,
    captionPreview: caption.slice(0, 80),
    urls: findUrls(p, `attachments[${i}].payload`).map((u) => ({ ...u, host: hostOf(u.url) })),
  };
}

/** messaging 항목 하나 → 요약 */
export function analyze(messaging) {
  const msg = messaging.message || {};
  const attachments = (msg.attachments || []).map(summarizeAttachment);
  const kind = attachments.length
    ? [...new Set(attachments.map((a) => a.type || 'unknown'))].join('+')
    : msg.text ? 'text' : msg.is_unsupported ? 'unsupported' : 'other';
  return {
    kind,
    text: typeof msg.text === 'string' ? msg.text.slice(0, 200) : '',
    isUnsupported: !!msg.is_unsupported,
    messageKeys: Object.keys(msg).sort(),
    attachmentCount: attachments.length,
    attachments,
  };
}

/** 주소 확인 일정: 받은 직후, 1시간, 6시간, 24시간, 72시간 뒤에 다시 열어 본다(0단계 확인 2번). */
export const CHECK_AGES = [
  { label: '0분', ms: 0 },
  { label: '1시간', ms: 3600e3 },
  { label: '6시간', ms: 6 * 3600e3 },
  { label: '24시간', ms: 24 * 3600e3 },
  { label: '72시간', ms: 72 * 3600e3 },
];

export function scheduleChecks(summary, receivedAt) {
  const rows = [];
  for (const a of summary.attachments) {
    for (const u of a.urls) {
      if (!URL_KEY_RE.test(u.path)) continue;
      if (u.host.endsWith('instagram.com')) continue; // 파일이 아니라 웹페이지 주소라 자동으로 열지 않는다
      for (const age of CHECK_AGES) rows.push({ url: u.url, label: u.path, due_at: receivedAt + age.ms, age_label: age.label });
    }
  }
  return rows;
}

/** 테스터에게 보내는 답장. 받은 것을 한눈에 보여 준다. */
export function replyText(summary, profile) {
  const lines = ['[갈피 검증봇] 받은 내용'];
  lines.push(`유형: ${summary.kind}`);
  if (summary.text) lines.push(`글: ${summary.text.slice(0, 60)}`);
  for (const a of summary.attachments) {
    lines.push(`첨부 ${a.index + 1}: ${a.type}, 키 ${a.payloadKeys.join(', ') || '(없음)'}`);
    lines.push(`  캡션 ${a.captionLength}자${a.captionPreview ? ` "${a.captionPreview.slice(0, 40)}"` : ''}`);
    lines.push(`  주소 ${a.urls.length}개${a.urls.length ? ' (' + [...new Set(a.urls.map((u) => u.host))].join(', ') + ')' : ''}`);
  }
  if (profile) {
    const f = profile.ok ? profile.data.is_user_follow_business : null;
    lines.push(`팔로우 확인: ${profile.ok ? (f ? '팔로우 중' : '팔로우 안 함') : '조회 실패 ' + profile.status}`);
  }
  return lines.join('\n');
}
