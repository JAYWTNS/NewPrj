/* 게시물 캡션을 주제별 구조화 데이터로 바꾸는 규칙 기반 파서.
 * 2단계에서 AI(LLM) 추출로 교체할 자리. 출력 형태만 유지하면 화면 코드는 그대로 쓸 수 있다. */
(function (global) {
  'use strict';

  const THEMES = {
    info: { label: '정보 시트', icon: '📊', desc: '핵심 정보를 표로 정리' },
    place: { label: '지도', icon: '📍', desc: '장소를 지도에 핀으로 표시' },
    skill: { label: '배우기', icon: '🎓', desc: '순서대로 배우는 학습 코스' },
  };

  const KEYWORDS = {
    place: ['맛집', '카페', '데이트', '여행', '핫플', '코스', '메뉴', '웨이팅', '영업시간', '주소', '위치', '📍',
      '브런치', '술집', '오마카세', '전시', '팝업', '디저트', '빵집', '베이커리', '레스토랑', '가볼만한', '나들이'],
    skill: ['배우기', '강의', '튜토리얼', '공부', '따라하기', 'step', '단계', '엑셀', '단축키', '운동', '루틴',
      '레시피', '코딩', '강좌', 'how to', '기초', '입문', '연습', '익히기', '마스터', '클래스', '함수'],
    info: ['정보', '꿀팁', '정리', '총정리', '혜택', '지원금', '신청', '리스트', '체크리스트', '팁', '모음', '비교', '절약'],
  };

  const REGIONS = '서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주|' +
    '서울특별시|경기도|강원도|제주도';
  const ADDRESS_RE = new RegExp(
    '(?:(?:' + REGIONS + ')\\s*)?[가-힣]+(?:시|구|군)\\s+[가-힣0-9]+(?:로|길|동|읍|면)(?:\\s*[0-9]+(?:-[0-9]+)?(?:번?길)?)?(?:\\s*[0-9]+(?:-[0-9]+)?)?'
  );
  const PRICE_RE = /([0-9]{1,3}(?:,[0-9]{3})+|[0-9]+(?:\.[0-9])?\s*만)\s*원|([0-9]{4,})\s*원/;
  const HOURS_RE = /([0-9]{1,2}:[0-9]{2})\s*[-~]\s*([0-9]{1,2}:[0-9]{2})/;
  const BULLET_RE = /^\s*(?:[-•·▪▶►✔✓✅☑️☑*]|[0-9]{1,2}[.)]|[①-⑳]|step\s*[0-9]+[:.)]?|[0-9]+\s*단계[:.)]?)\s*/i;
  const NUMBERED_RE = /^\s*(?:[0-9]{1,2}[.)]|[①-⑳]|step\s*[0-9]+[:.)]?|[0-9]+\s*단계[:.)]?)\s*/i;

  const PLACE_CATEGORIES = [
    ['카페', ['카페', '커피', '라떼', '디저트', '케이크', '베이커리', '빵']],
    ['술집', ['술집', '바 ', '와인', '하이볼', '이자카야', '포차', '맥주']],
    ['양식', ['파스타', '피자', '스테이크', '양식', '브런치', '버거']],
    ['일식', ['스시', '초밥', '오마카세', '라멘', '돈카츠', '일식', '우동']],
    ['한식', ['고기', '삼겹', '갈비', '국밥', '한식', '냉면', '백반', '찌개']],
    ['전시·체험', ['전시', '팝업', '공방', '체험', '갤러리', '원데이']],
    ['산책·풍경', ['공원', '산책', '숲', '한강', '야경', '전망']],
  ];

  function stripDecor(s) {
    return s
      .replace(/#[^\s#]+/g, '')
      .replace(BULLET_RE, '')
      .replace(/[\u{1F000}-\u{1FAFF}\u{2190}-\u{21FF}\u{2300}-\u{23FF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/gu, '')
      .replace(/^[\s:：\-|]+|[\s:：\-|]+$/g, '')
      .trim();
  }

  function lines(text) {
    return String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  }

  function hashtags(text) {
    return Array.from(new Set((String(text || '').match(/#[^\s#]+/g) || []).map((t) => t.slice(1))));
  }

  function scoreTheme(text) {
    const t = String(text || '').toLowerCase();
    const score = {};
    for (const [theme, words] of Object.entries(KEYWORDS)) {
      score[theme] = words.reduce((n, w) => n + (t.includes(w.toLowerCase()) ? 1 : 0), 0);
    }
    if (ADDRESS_RE.test(text)) score.place += 3;
    if (HOURS_RE.test(text)) score.place += 1;
    const numbered = lines(text).filter((l) => NUMBERED_RE.test(l)).length;
    if (numbered >= 3) score.skill += 1;
    return score;
  }

  /** 컬렉션 이름과 게시물 캡션들로 컬렉션 주제를 추정한다. 이름에 가중치를 더 준다. */
  function detectTheme(name, captions) {
    const total = { info: 0, place: 0, skill: 0 };
    const add = (s, w) => { for (const k in s) total[k] += s[k] * w; };
    add(scoreTheme(name), 3);
    (captions || []).forEach((c) => add(scoreTheme(c), 1));
    let best = 'info';
    for (const k of ['place', 'skill', 'info']) if (total[k] > total[best]) best = k;
    return best;
  }

  function titleOf(ls) {
    for (const l of ls) {
      const bracket = l.match(/[\[【「『]([^\]】」』]+)[\]】」』]/);
      if (bracket) return bracket[1].trim();
      const s = stripDecor(l);
      if (s && !s.startsWith('http')) return s.length > 40 ? s.slice(0, 40) + '…' : s;
    }
    return '제목 없음';
  }

  function parsePlace(caption) {
    const ls = lines(caption);
    let name = null;
    let address = null;
    let hours = null;
    const menu = [];
    const notes = [];

    for (const l of ls) {
      const plain = stripDecor(l);
      if (!name) {
        const m = l.match(/^(?:📍|상호|가게|장소|매장)\s*[:：]?\s*(.+)$/);
        if (m && !ADDRESS_RE.test(m[1])) name = stripDecor(m[1]);
      }
      const addrLabel = l.match(/(?:주소|위치|📍)\s*[:：]?\s*(.+)$/);
      const addrMatch = (addrLabel && addrLabel[1].match(ADDRESS_RE)) || l.match(ADDRESS_RE);
      if (!address && addrMatch) { address = addrMatch[0].trim(); continue; }
      const h = l.match(HOURS_RE);
      if (!hours && (h || /영업\s*시간|운영\s*시간|매일|휴무/.test(l))) { hours = plain.replace(/^(영업|운영)\s*시간\s*[:：]?\s*/, ''); continue; }
      const p = l.match(PRICE_RE);
      if (p) {
        const item = plain.replace(PRICE_RE, '').replace(/[\s:：\-·]+$/, '').trim();
        menu.push({ name: item || '메뉴', price: p[0].replace(/\s+/g, '') });
        continue;
      }
      if (BULLET_RE.test(l) && plain) notes.push(plain);
    }
    if (!name) name = titleOf(ls);

    const lower = caption.toLowerCase();
    let category = '기타';
    for (const [cat, words] of PLACE_CATEGORIES) {
      if (words.some((w) => lower.includes(w))) { category = cat; break; }
    }
    return { kind: 'place', name, address, hours, menu, notes, category, tags: hashtags(caption) };
  }

  function parseInfo(caption) {
    const ls = lines(caption);
    const title = titleOf(ls);
    const body = ls.filter((l) => stripDecor(l) !== title && !/^#/.test(l));
    let points = body.filter((l) => BULLET_RE.test(l)).map(stripDecor).filter(Boolean);
    if (!points.length) points = body.map(stripDecor).filter((s) => s && s.length > 3).slice(0, 5);
    return { kind: 'info', title, points, tags: hashtags(caption) };
  }

  function parseSkill(caption) {
    const ls = lines(caption);
    const title = titleOf(ls);
    const steps = [];
    const tips = [];
    for (const l of ls) {
      const plain = stripDecor(l);
      if (!plain || plain === title) continue;
      if (NUMBERED_RE.test(l)) steps.push(plain);
      else if (/^(?:💡|tip|팁|꿀팁|주의|⚠️)/i.test(l)) tips.push(plain.replace(/^(tip|팁|꿀팁|주의)\s*[:：]?\s*/i, ''));
      else if (BULLET_RE.test(l)) steps.push(plain);
    }
    const text = caption.toLowerCase();
    let level = 2;
    if (/기초|입문|초보|처음|왕초보|basic/.test(text)) level = 1;
    else if (/고급|심화|실무|응용|advanced/.test(text)) level = 3;
    const min = caption.match(/([0-9]+)\s*분/);
    return {
      kind: 'skill', title, steps, tips, level,
      minutes: min ? Number(min[1]) : Math.max(3, steps.length * 2),
      tags: hashtags(caption),
    };
  }

  function parsePost(theme, caption) {
    if (theme === 'place') return parsePlace(caption);
    if (theme === 'skill') return parseSkill(caption);
    return parseInfo(caption);
  }

  function isInstagramUrl(url) {
    return /^https?:\/\/(www\.)?instagram\.com\/(p|reel|reels|tv)\/[A-Za-z0-9_-]+/.test(String(url || '').trim());
  }

  global.Parser = { THEMES, detectTheme, parsePost, hashtags, isInstagramUrl, _internal: { ADDRESS_RE, PRICE_RE } };
})(typeof window !== 'undefined' ? window : globalThis);
