/* 검증 결과표. 테스터가 보낸 것들을 0단계 체크리스트 항목별로 정리한다. */

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const parse = (s) => { try { return s ? JSON.parse(s) : null; } catch (e) { return null; } };

/**
 * DB 행들을 결과 데이터로 바꾼다.
 * 테스터가 공유 직전에 "#릴스-끝자막" 같은 글을 보내면, 10분 안의 다음 공유에 그 이름표를 붙인다.
 */
export function buildReport(messages, checks) {
  const rows = messages
    .map((m) => ({ ...m, summary: parse(m.summary) || {}, profile: parse(m.profile), media: parse(m.media_lookup) }))
    .sort((a, b) => a.received_at - b.received_at);

  const lastLabel = new Map();
  const items = [];
  for (const r of rows) {
    if (r.summary.kind === 'text' && r.summary.text.startsWith('#')) {
      lastLabel.set(r.sender, { label: r.summary.text.slice(1).trim().slice(0, 40), at: r.received_at });
      continue;
    }
    const l = lastLabel.get(r.sender);
    const label = l && r.received_at - l.at < 10 * 60e3 ? l.label : '';
    if (label) lastLabel.delete(r.sender);
    const mine = checks.filter((c) => c.mid === r.mid);
    const byUrl = new Map();
    for (const c of mine) {
      if (!byUrl.has(c.label)) byUrl.set(c.label, {});
      byUrl.get(c.label)[c.age_label] = c.checked_at ? { status: c.status, type: c.content_type, bytes: c.bytes, error: c.error } : null;
    }
    items.push({
      mid: r.mid,
      at: r.received_at,
      label,
      kind: r.summary.kind,
      attachments: r.summary.attachments || [],
      isUnsupported: r.summary.isUnsupported,
      follow: r.profile ? (r.profile.ok ? r.profile.data.is_user_follow_business : `실패 ${r.profile.status}`) : null,
      media: r.media ? { ok: r.media.ok, status: r.media.status, permalink: r.media.data && r.media.data.permalink, error: r.media.data && r.media.data.error && r.media.data.error.message } : null,
      urlChecks: [...byUrl.entries()].map(([path, ages]) => ({ path, ages })),
      reply: r.reply_status,
    });
  }

  const shares = items.filter((i) => i.attachments.length);
  const kinds = {};
  for (const i of items) kinds[i.kind] = (kinds[i.kind] || 0) + 1;
  const allKeys = {};
  for (const i of shares) for (const a of i.attachments) allKeys[a.type] = [...new Set([...(allKeys[a.type] || []), ...a.payloadKeys])].sort();

  return {
    total: items.length,
    kinds,
    payloadKeysByType: allKeys,
    findings: {
      q1_multiImage: shares.map((s) => ({ label: s.label, kind: s.kind, attachments: s.attachments.length, urls: s.attachments.reduce((n, a) => n + a.urls.length, 0) })),
      q2_urlLifetime: shares.flatMap((s) => s.urlChecks.map((u) => ({ label: s.label, kind: s.kind, path: u.path, ages: u.ages }))),
      q3_permalink: shares.filter((s) => s.media).map((s) => ({ label: s.label, ok: s.media.ok, status: s.media.status, permalink: s.media.permalink || '', error: s.media.error || '' })),
      q5_follow: items.filter((i) => i.follow !== null).map((i) => ({ label: i.label, kind: i.kind, follow: i.follow })),
    },
    items,
  };
}

const AGES = ['0분', '1시간', '6시간', '24시간', '72시간'];
function ageCell(v) {
  if (v === undefined) return '<td>-</td>';
  if (v === null) return '<td class="wait">대기</td>';
  const ok = v.status >= 200 && v.status < 300;
  const size = v.bytes ? ` ${Math.round(v.bytes / 1024)}KB` : '';
  return `<td class="${ok ? 'ok' : 'bad'}" title="${esc(v.type || v.error || '')}">${esc(v.status || '오류')}${esc(size)}</td>`;
}

export function renderHtml(report) {
  const f = report.findings;
  const keyRows = Object.entries(report.payloadKeysByType).map(([t, keys]) => `<tr><td>${esc(t)}</td><td>${esc(keys.join(', '))}</td></tr>`).join('');
  const q1 = f.q1_multiImage.map((r) => `<tr><td>${esc(r.label)}</td><td>${esc(r.kind)}</td><td>${r.attachments}</td><td>${r.urls}</td></tr>`).join('');
  const q2 = f.q2_urlLifetime.map((r) => `<tr><td>${esc(r.label)}</td><td>${esc(r.kind)}</td><td><code>${esc(r.path)}</code></td>${AGES.map((a) => ageCell(r.ages[a])).join('')}</tr>`).join('');
  const q3 = f.q3_permalink.map((r) => `<tr><td>${esc(r.label)}</td><td class="${r.ok ? 'ok' : 'bad'}">${r.ok ? '성공' : '실패 ' + esc(r.status)}</td><td>${esc(r.permalink || r.error)}</td></tr>`).join('');
  const q5 = f.q5_follow.map((r) => `<tr><td>${esc(r.label)}</td><td>${esc(r.kind)}</td><td>${esc(r.follow === true ? '팔로우 중' : r.follow === false ? '팔로우 안 함' : r.follow)}</td></tr>`).join('');
  const table = (head, body) => body ? `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table>` : '<p class="empty">아직 받은 것이 없어요.</p>';
  return `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>갈피 0단계 검증 결과</title><style>
body{font:15px/1.5 system-ui,sans-serif;margin:24px auto;max-width:1100px;padding:0 16px;color:#16213e}
h1{font-size:22px}h2{font-size:17px;margin-top:32px}table{border-collapse:collapse;width:100%;margin:8px 0}
th,td{border:1px solid #c9cfdd;padding:6px 8px;text-align:left;vertical-align:top}th{background:#eef1f7}
.ok{background:#e3f4ea}.bad{background:#fbe4e4}.wait{color:#68708a}.empty{color:#68708a}code{font-size:13px}
</style></head><body>
<h1>갈피 0단계 검증 결과</h1>
<p>받은 메시지 ${report.total}개: ${esc(Object.entries(report.kinds).map(([k, n]) => `${k} ${n}`).join(', ') || '없음')}.
공유 직전에 <code>#이름표</code>를 보내면 다음 공유에 이름표가 붙어요. 원문은 <a href="./report.json">report.json</a>에서 볼 수 있어요.</p>
<h2>유형별 payload 키 (문서에 없는 필드 확인)</h2>${table(['첨부 유형', '받은 키'], keyRows)}
<h2>1. 사진 여러 장이 다 오나요?</h2>${table(['이름표', '유형', '첨부 수', '주소 수'], q1)}
<h2>2. 첨부 주소가 얼마나 오래 열리나요?</h2>${table(['이름표', '유형', '위치', ...AGES], q2)}
<h2>3. 원본 주소(permalink)를 얻을 수 있나요?</h2>${table(['이름표', '조회', 'permalink 또는 오류'], q3)}
<h2>5. 팔로우 확인이 되나요?</h2>${table(['이름표', '유형', '결과'], q5)}
</body></html>`;
}
