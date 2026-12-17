/* 게시물 캡션을 주제별 구조화 데이터로 바꾸는 규칙 기반 파서.
 * AI 추출로 바꿀 때는 parsePost의 반환 형태만 유지하면 화면 코드를 그대로 쓸 수 있다. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Parser = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const THEMES = {
    info: { label: '시트', desc: '핵심 정보를 표로 정리' },
    place: { label: '지도', desc: '장소를 지도에 표시' },
    skill: { label: '배우기', desc: '순서대로 배우는 학습 코스' },
  };

  const KEYWORDS = {
    place: ['맛집', '카페', '데이트', '여행', '핫플', '코스', '메뉴', '웨이팅', '영업시간', '주소', '위치', '📍',
      '브런치', '술집', '오마카세', '전시', '팝업', '디저트', '빵집', '베이커리', '레스토랑', '가볼만한', '나들이',
      'restaurant', 'cafe', 'travel', 'brunch', 'bar '],
    skill: ['배우기', '강의', '튜토리얼', '공부', '따라하기', 'step', '단계', '엑셀', '단축키', '운동', '루틴',
      '레시피', '코딩', '강좌', 'how to', '기초', '입문', '연습', '익히기', '마스터', '클래스', '함수', '홈트',
      'tutorial', 'lesson', 'workout', 'recipe', 'learn'],
    info: ['정보', '꿀팁', '정리', '총정리', '혜택', '지원금', '신청', '리스트', '체크리스트', '팁', '모음', '비교', '절약',
      'tips', 'checklist', 'guide'],
  };

  const REGION = '(?:서울특별시|부산광역시|대구광역시|인천광역시|광주광역시|대전광역시|울산광역시|세종특별자치시|' +
    '제주특별자치도|경기도|강원도|충청북도|충청남도|전라북도|전라남도|경상북도|경상남도|제주도|' +
    '서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)';
  const ADDRESS_RE = new RegExp(
    '(' + REGION + '\\s*)?' +
    '[가-힣]+(?:시|구|군)\\s+(?:[가-힣]+(?:구|군)\\s+)?' +
    '[가-힣0-9]+(?:로|길|동|읍|면|가|리)' +
    '(?:\\s*[0-9]+(?:-[0-9]+)?)?(?:\\s*[0-9]+층)?'
  );
  const TIME = '(?:(?:오전|오후|낮|저녁|밤|새벽|익일|다음날)\\s*)?[0-9]{1,2}\\s*(?::[0-9]{2}|시(?:\\s*[0-9]{1,2}분|\\s*반)?)';
  const TIME_RANGE_RE = new RegExp(TIME + '\\s*[-~–]\\s*' + TIME);
  const HOURS_LABEL_RE = /^[^가-힣A-Za-z0-9]*(?:영업\s*시간|운영\s*시간|오픈\s*시간|open|hours)\s*[:：]?\s*/i;
  const PRICE_RE = /([0-9]{1,3}(?:,[0-9]{3})+|[0-9]+(?:\.[0-9]+)?\s*만|[0-9]{4,})\s*원(대)?/;
  const PRICE_RANGE_LABEL_RE = /^(?:가격|예산|인당|1인|객단가)/;
  const NUMBER_MARK = '(?:[0-9]{1,2}[.)](?![0-9])|[①-⑳]|step\\s*[0-9]+[:.)]?|[0-9]+\\s*단계[:.)]?)';
  const NUMBERED_RE = new RegExp('^\\s*' + NUMBER_MARK + '\\s*', 'i');
  const BULLET_RE = new RegExp('^\\s*(?:[-•·▪▶►✔✓✅☑*]\\uFE0F?|' + NUMBER_MARK + ')\\s*', 'i');
  const TIP_RE = /^\s*(?:💡|⚠️?|tip\b|팁|꿀팁|주의)\s*[:：]?\s*/i;
  const LABELLED_NAME_RE = /^\s*(?:📍|상호|가게|장소|매장)\s*[:：]?\s*(.+)$/;
  const DECOR_RE = /[\u{1F000}-\u{1FAFF}\u{2190}-\u{21FF}\u{2300}-\u{23FF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/gu;

  const PLACE_CATEGORIES = [
    ['카페', ['카페', '커피', '라떼', '디저트', '케이크', '베이커리', '빵']],
    ['술집', ['술집', '와인', '하이볼', '이자카야', '포차', '맥주']],
    ['양식', ['파스타', '피자', '스테이크', '양식', '브런치', '버거']],
    ['일식', ['스시', '초밥', '오마카세', '라멘', '돈카츠', '일식', '우동']],
    ['한식', ['고기', '삼겹', '갈비', '국밥', '한식', '냉면', '백반', '찌개', '물회']],
    ['전시와 체험', ['전시', '팝업', '공방', '체험', '갤러리', '원데이']],
    ['산책', ['공원', '산책', '숲', '한강', '야경', '전망']],
  ];

  function stripDecor(s) {
    return String(s)
      .replace(/#[^\s#]+/g, '')
      .replace(BULLET_RE, '')
      .replace(DECOR_RE, '')
      .replace(/^[\s:：\-|]+|[\s:：\-|]+$/g, '')
      .trim();
  }
  function lines(text) {
    return String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  }
  function hashtags(text) {
    return Array.from(new Set((String(text || '').match(/#[^\s#]+/g) || []).map((t) => t.slice(1))));
  }
  function shorten(s, max) {
    return s.length > max ? s.slice(0, max) + '…' : s;
  }

  /** 주소처럼 보이는 부분을 찾는다. 오인식을 줄이려고 시·도 이름이나 번지 숫자가 있을 때만 인정한다. */
  function findAddress(line) {
    const m = String(line).match(ADDRESS_RE);
    if (!m) return null;
    if (!m[1] && !/[0-9]/.test(m[0])) return null;
    return m[0].trim();
  }
  function isHoursLine(line) {
    return TIME_RANGE_RE.test(line) || HOURS_LABEL_RE.test(line);
  }
  function isHashtagOnly(line) {
    return !stripDecor(line);
  }

  function scoreTheme(text) {
    const t = String(text || '').toLowerCase();
    const score = {};
    for (const [theme, words] of Object.entries(KEYWORDS)) {
      score[theme] = words.reduce((n, w) => n + (t.includes(w.toLowerCase()) ? 1 : 0), 0);
    }
    const ls = lines(text);
    if (ls.some(findAddress)) score.place += 3;
    if (ls.some((l) => TIME_RANGE_RE.test(l))) score.place += 1;
    if (ls.filter((l) => NUMBERED_RE.test(l)).length >= 3) score.skill += 1;
    return score;
  }

  /** 컬렉션 이름과 게시물 캡션들로 주제를 추정한다. 이름에 가중치를 더 준다. */
  function detectTheme(name, captions) {
    const total = { info: 0, place: 0, skill: 0 };
    const add = (s, w) => { for (const k in s) total[k] += s[k] * w; };
    add(scoreTheme(name), 3);
    (captions || []).forEach((c) => add(scoreTheme(c), 1));
    let best = 'info';
    for (const k of ['place', 'skill', 'info']) if (total[k] > total[best]) best = k;
    return best;
  }

  /** 제목으로 쓸 줄을 고른다. skip이 참인 줄은 건너뛴다. */
  function findTitle(ls, skip) {
    for (let i = 0; i < ls.length; i++) {
      if (skip && skip(ls[i])) continue;
      const bracket = ls[i].match(/[\[【「『]([^\]】」』]+)[\]】」』]/);
      if (bracket) return { text: bracket[1].trim(), index: i };
      const s = stripDecor(ls[i]);
      if (s && !/^https?:/.test(s)) return { text: shorten(s, 40), index: i };
    }
    return { text: '제목 없음', index: -1 };
  }

  function parsePlace(caption) {
    const ls = lines(caption);
    let name = null;
    let address = null;
    let hours = null;
    const menu = [];
    const notes = [];
    const used = new Set();

    ls.forEach((l, i) => {
      const plain = stripDecor(l);
      const addr = findAddress(l);
      if (addr) {
        if (!address) address = addr;
        used.add(i);
        return;
      }
      if (/^[^가-힣A-Za-z0-9]*(?:주소|위치)\s*[:：]/.test(l)) {
        if (!address) address = plain.replace(/^(?:주소|위치)\s*[:：]?\s*/, '');
        used.add(i);
        return;
      }
      if (isHoursLine(l)) {
        if (!hours) hours = plain.replace(HOURS_LABEL_RE, '');
        else notes.push(plain);
        used.add(i);
        return;
      }
      const price = l.match(PRICE_RE);
      if (price) {
        used.add(i);
        const item = plain.replace(PRICE_RE, '').replace(/[\s:：\-·]+$/, '').trim();
        if (price[2] || PRICE_RANGE_LABEL_RE.test(plain) || !item) notes.push(plain);
        else menu.push({ name: item, price: price[0].replace(/\s+/g, '') });
        return;
      }
      const labelled = l.match(LABELLED_NAME_RE);
      if (labelled && !name) {
        name = shorten(stripDecor(labelled[1]), 40);
        used.add(i);
        return;
      }
      if (BULLET_RE.test(l) && plain) {
        notes.push(plain);
        used.add(i);
      }
    });

    if (!name) {
      const t = findTitle(ls, (l) => used.has(ls.indexOf(l)) || isHashtagOnly(l));
      name = t.text === '제목 없음' ? '이름 없는 장소' : t.text;
    }

    const lower = String(caption).toLowerCase();
    let category = '기타';
    for (const [cat, words] of PLACE_CATEGORIES) {
      if (words.some((w) => lower.includes(w))) { category = cat; break; }
    }
    return { kind: 'place', name, address, hours, menu, notes, category, tags: hashtags(caption) };
  }

  function parseInfo(caption) {
    const ls = lines(caption);
    const title = findTitle(ls, isHashtagOnly);
    const body = ls.filter((l, i) => i !== title.index && !isHashtagOnly(l));
    let points = body.filter((l) => BULLET_RE.test(l)).map(stripDecor).filter(Boolean);
    if (!points.length) points = body.map(stripDecor).filter((s) => s.length > 3).slice(0, 6);
    return { kind: 'info', title: title.text, points, tags: hashtags(caption) };
  }

  function parseSkill(caption) {
    const ls = lines(caption);
    const title = findTitle(ls, isHashtagOnly);
    const steps = [];
    const tips = [];
    const loose = [];
    ls.forEach((l, i) => {
      if (i === title.index || isHashtagOnly(l)) return;
      const plain = stripDecor(l);
      if (TIP_RE.test(l)) tips.push(stripDecor(l.replace(TIP_RE, '')));
      else if (BULLET_RE.test(l)) steps.push(plain);
      else if (plain.length <= 60) loose.push(plain);
    });
    // 번호나 글머리표가 없는 캡션은 짧은 줄을 그대로 단계로 쓴다.
    const finalSteps = steps.length ? steps : loose.slice(0, 12);

    const text = String(caption).toLowerCase();
    let level = 2;
    if (/기초|입문|초보|처음|왕초보|basic|beginner/.test(text)) level = 1;
    else if (/고급|심화|실무|응용|advanced/.test(text)) level = 3;
    const min = String(caption).match(/([0-9]+)\s*분/);
    return {
      kind: 'skill', title: title.text, steps: finalSteps, tips: tips.filter(Boolean), level,
      minutes: min ? Number(min[1]) : Math.max(3, finalSteps.length * 2),
      tags: hashtags(caption),
    };
  }

  function parsePost(theme, caption) {
    if (theme === 'place') return parsePlace(caption);
    if (theme === 'skill') return parseSkill(caption);
    return parseInfo(caption);
  }

  return { THEMES, detectTheme, parsePost, hashtags, findAddress };
});
