-- 받은 웹훅 원문. 검증이 끝나면 통째로 지운다(테스터 데이터).
CREATE TABLE IF NOT EXISTS webhooks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  received_at INTEGER NOT NULL,
  signature_ok INTEGER NOT NULL,
  body        TEXT NOT NULL
);

-- 메시지 하나에 대한 요약. mid로 중복을 막는다.
CREATE TABLE IF NOT EXISTS messages (
  mid          TEXT PRIMARY KEY,
  received_at  INTEGER NOT NULL,
  sender       TEXT NOT NULL,
  kind         TEXT NOT NULL,          -- ig_post, ig_reel, share, text, image ...
  summary      TEXT NOT NULL,          -- analyze()가 만든 JSON
  profile      TEXT,                   -- User Profile API 결과 또는 오류
  media_lookup TEXT,                   -- 미디어 ID 조회 결과 또는 오류
  reply_status TEXT
);

-- 첨부 주소가 시간이 지나도 열리는지 확인하는 일정.
CREATE TABLE IF NOT EXISTS url_checks (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  mid        TEXT NOT NULL,
  url        TEXT NOT NULL,
  label      TEXT NOT NULL,            -- attachment[0].payload.url 같은 위치
  due_at     INTEGER NOT NULL,
  age_label  TEXT NOT NULL,            -- 0분, 1시간, 6시간, 24시간, 72시간
  checked_at INTEGER,
  status     INTEGER,
  content_type TEXT,
  bytes      INTEGER,
  error      TEXT
);
CREATE INDEX IF NOT EXISTS url_checks_due ON url_checks (checked_at, due_at);
