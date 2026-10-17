-- ExpenseTracker 동기화 서버 스키마 (Cloudflare D1)
-- 서버는 암호문만 저장한다. 복호화 키는 서버에 없다.

CREATE TABLE IF NOT EXISTS spaces (
  sync_id    TEXT PRIMARY KEY,              -- 접속ID (정규화: ET + base32 8자)
  auth_hash  TEXT NOT NULL,                 -- SHA-256(authToken) hex
  head       INTEGER NOT NULL DEFAULT 0,    -- 마지막 발급 seq
  epoch      INTEGER NOT NULL DEFAULT 1,    -- 공간 세대값. 서버 복원 시 운영자가 +1
  gc_seq     INTEGER NOT NULL DEFAULT 0,    -- 정리(GC)된 tombstone 중 최대 seq
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS records (
  sync_id    TEXT NOT NULL,
  rid        TEXT NOT NULL,                 -- HMAC 기반 레코드 ID (hex 32)
  seq        INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,              -- 클라이언트 수정 시각 (LWW 판정)
  device     TEXT NOT NULL,                 -- 동시각 tie-break
  del        INTEGER NOT NULL DEFAULT 0,    -- tombstone 여부 (GC 대상 판별용)
  blob       TEXT NOT NULL,                 -- 암호문
  PRIMARY KEY (sync_id, rid)
);
CREATE INDEX IF NOT EXISTS idx_records_seq ON records (sync_id, seq);
CREATE INDEX IF NOT EXISTS idx_records_gc ON records (del, updated_at);

CREATE TABLE IF NOT EXISTS auth_failures (
  sync_id      TEXT NOT NULL,
  ip           TEXT NOT NULL,
  fail_count   INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER,
  updated_at   INTEGER NOT NULL,
  PRIMARY KEY (sync_id, ip)
);
