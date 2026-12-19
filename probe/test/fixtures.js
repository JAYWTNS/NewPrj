/* Meta 문서의 형식을 따른 가짜 웹훅. 릴스의 payload 키는 문서에 예시가 없어 추정이다. */
export const BOT_ID = '17841400000000000';
export const USER_ID = '6000000000000001';

const wrap = (message, sender = USER_ID) => ({
  object: 'instagram',
  entry: [{ id: BOT_ID, time: 1797600000000, messaging: [{ sender: { id: sender }, recipient: { id: BOT_ID }, timestamp: 1797600000000, message }] }],
});

export const igPost = wrap({
  mid: 'mid.post1',
  attachments: [{ type: 'ig_post', payload: { ig_post_media_id: '18000000000000001', title: '성수 카페 추천 ☕️ 서울 성동구 연무장길 12 / 매일 11:00-21:00', url: 'https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=1&signature=abc' } }],
});
export const igReel = wrap({
  mid: 'mid.reel1',
  attachments: [{ type: 'ig_reel', payload: { reel_video_id: '18000000000000002', title: '', url: 'https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=2&signature=def' } }],
});
export const label = wrap({ mid: 'mid.label1', text: '#릴스-끝자막' });
export const echo = wrap({ mid: 'mid.echo1', text: '봇이 보낸 말', is_echo: true }, BOT_ID);
