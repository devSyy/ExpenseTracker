// ExpenseTracker 동기화 API (Cloudflare Worker + D1)
//
// 서버는 암호문만 중계·보관한다. 레코드 내용(거래, 카테고리 등)과 복호화 키는 모른다.
//   IF-01 POST   /v1/spaces                     공간 생성
//   IF-02 POST   /v1/spaces/:syncId/push        레코드 업로드 (조건부 upsert, LWW)
//   IF-03 GET    /v1/spaces/:syncId/changes     변경분 조회 (seq 커서)
//   IF-04 DELETE /v1/spaces/:syncId             공간 폐기

import { isFreeLimitError, secondsUntilReset } from './freeLimit'

export interface Env {
  DB: D1Database
  ALLOWED_ORIGINS: string
}

const MAX_PUSH = 50
const MAX_PULL = 500
const MAX_BLOB = 256 * 1024
const CLOCK_SKEW_MS = 24 * 60 * 60 * 1000
const LOCK_THRESHOLD = 5
const LOCK_MS = 15 * 60 * 1000
const TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000
const AUTH_FAILURE_TTL_MS = 24 * 60 * 60 * 1000

const SYNC_ID_RE = /^ET[0-9A-HJKMNP-TV-Z]{8}$/
const HEX64_RE = /^[0-9a-f]{64}$/
const RID_RE = /^[0-9a-f]{32}$/
const DEVICE_RE = /^[0-9a-zA-Z-]{1,64}$/

class HttpError extends Error {
  constructor(public status: number, public code: string, message: string, public extra: Record<string, unknown> = {}) {
    super(message)
  }
}

interface SpaceRow {
  sync_id: string
  auth_hash: string
  head: number
  epoch: number
  gc_seq: number
}

// ─────────────────────────────────────────────────────────── entry

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const cors = corsHeaders(req, env)
    if (req.method === 'OPTIONS') {
      return new Response(null, { status: cors ? 204 : 403, headers: cors ?? {} })
    }
    try {
      const res = await route(req, env)
      return withHeaders(res, cors)
    } catch (e) {
      if (e instanceof HttpError) {
        return withHeaders(json({ code: e.code, message: e.message, ...e.extra }, e.status), cors)
      }
      console.error(e)
      // 무료 일일 한도 초과 — 앱이 '언제부터 다시 되는지' 안내할 수 있게 일반 오류와 구분한다
      if (isFreeLimitError(e)) {
        return withHeaders(json({
          code: 'FREE_LIMIT', message: '동기화 서버의 오늘 무료 사용량이 소진되었습니다', retryAfter: secondsUntilReset(Date.now())
        }, 503), cors)
      }
      return withHeaders(json({ code: 'SERVER_ERROR', message: '서버 오류' }, 500), cors)
    }
  },

  // 매일 실행: 90일 지난 tombstone 정리(gc_seq 기록) + 오래된 인증 실패 기록 삭제
  async scheduled(_evt: ScheduledController, env: Env): Promise<void> {
    await runGc(env.DB, Date.now())
  }
} satisfies ExportedHandler<Env>

async function route(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url)
  const parts = url.pathname.split('/').filter(Boolean)
  if (parts[0] !== 'v1' || parts[1] !== 'spaces') throw new HttpError(404, 'NOT_FOUND', '경로 없음')

  if (parts.length === 2 && req.method === 'POST') return createSpace(req, env)

  const syncId = parts[2]
  if (!syncId || !SYNC_ID_RE.test(syncId)) throw new HttpError(400, 'BAD_REQUEST', '접속ID 형식 오류')

  if (parts.length === 3 && req.method === 'DELETE') return deleteSpace(req, env, syncId)
  if (parts.length === 4 && parts[3] === 'push' && req.method === 'POST') return push(req, env, syncId)
  if (parts.length === 4 && parts[3] === 'changes' && req.method === 'GET') return changes(req, env, syncId, url)

  throw new HttpError(404, 'NOT_FOUND', '경로 없음')
}

// ─────────────────────────────────────────────────────────── IF-01

async function createSpace(req: Request, env: Env): Promise<Response> {
  const body = await readJson<{ syncId?: unknown; authHash?: unknown }>(req)
  const syncId = body.syncId
  const authHash = body.authHash
  if (typeof syncId !== 'string' || !SYNC_ID_RE.test(syncId)) throw new HttpError(400, 'BAD_REQUEST', '접속ID 형식 오류')
  if (typeof authHash !== 'string' || !HEX64_RE.test(authHash)) throw new HttpError(400, 'BAD_REQUEST', 'authHash 형식 오류')

  const r = await env.DB
    .prepare('INSERT INTO spaces (sync_id, auth_hash, created_at) VALUES (?1, ?2, ?3) ON CONFLICT (sync_id) DO NOTHING')
    .bind(syncId, authHash, Date.now())
    .run()
  if (!r.meta.changes) throw new HttpError(409, 'SPACE_EXISTS', '이미 사용 중인 접속ID')
  return json({ syncId, head: 0, epoch: 1 }, 201)
}

// ─────────────────────────────────────────────────────────── IF-02

interface PushRecord { rid: string; updatedAt: number; device: string; deleted: boolean; blob: string }

async function push(req: Request, env: Env, syncId: string): Promise<Response> {
  const space = await authenticate(req, env, syncId)
  const body = await readJson<{ epoch?: unknown; records?: unknown }>(req)

  if (typeof body.epoch !== 'number' || body.epoch !== space.epoch) {
    throw new HttpError(410, 'RESYNC_REQUIRED', '재동기화 필요', { reason: 'EPOCH_CHANGED', epoch: space.epoch })
  }
  if (!Array.isArray(body.records) || body.records.length === 0 || body.records.length > MAX_PUSH) {
    throw new HttpError(400, 'BAD_REQUEST', `records는 1~${MAX_PUSH}건`)
  }

  const now = Date.now()
  const records: PushRecord[] = []
  const seen = new Set<string>()
  for (const raw of body.records as unknown[]) {
    const r = raw as Partial<PushRecord>
    if (!r || typeof r.rid !== 'string' || !RID_RE.test(r.rid)) throw new HttpError(400, 'BAD_REQUEST', 'rid 형식 오류')
    if (seen.has(r.rid)) throw new HttpError(400, 'BAD_REQUEST', 'rid 중복')
    seen.add(r.rid)
    if (typeof r.updatedAt !== 'number' || !Number.isSafeInteger(r.updatedAt) || r.updatedAt <= 0) {
      throw new HttpError(400, 'BAD_REQUEST', 'updatedAt 형식 오류')
    }
    if (r.updatedAt > now + CLOCK_SKEW_MS) {
      throw new HttpError(400, 'CLOCK_SKEW', '기기 시계가 서버보다 24시간 넘게 앞서 있습니다')
    }
    if (typeof r.device !== 'string' || !DEVICE_RE.test(r.device)) throw new HttpError(400, 'BAD_REQUEST', 'device 형식 오류')
    if (typeof r.deleted !== 'boolean') throw new HttpError(400, 'BAD_REQUEST', 'deleted 형식 오류')
    if (typeof r.blob !== 'string' || r.blob.length === 0 || r.blob.length > MAX_BLOB) {
      throw new HttpError(413, 'PAYLOAD_TOO_LARGE', '레코드 크기 초과')
    }
    records.push(r as PushRecord)
  }

  // 레코드마다 head를 1 올리고, 그 값을 seq로 쓴다. LWW에서 진 레코드는 덮어쓰지 않는다
  // (head만 오르고 seq에 구멍이 생기지만 무해하다). batch는 하나의 트랜잭션으로 실행된다.
  const stmts: D1PreparedStatement[] = []
  for (const r of records) {
    stmts.push(env.DB.prepare('UPDATE spaces SET head = head + 1 WHERE sync_id = ?1').bind(syncId))
    stmts.push(env.DB.prepare(`
      INSERT INTO records (sync_id, rid, seq, updated_at, device, del, blob)
      VALUES (?1, ?2, (SELECT head FROM spaces WHERE sync_id = ?1), ?3, ?4, ?5, ?6)
      ON CONFLICT (sync_id, rid) DO UPDATE SET
        seq = excluded.seq, updated_at = excluded.updated_at,
        device = excluded.device, del = excluded.del, blob = excluded.blob
      WHERE excluded.updated_at > records.updated_at
         OR (excluded.updated_at = records.updated_at AND excluded.device > records.device)
    `).bind(syncId, r.rid, r.updatedAt, r.device, r.deleted ? 1 : 0, r.blob))
  }
  stmts.push(env.DB.prepare('SELECT head, epoch FROM spaces WHERE sync_id = ?1').bind(syncId))
  const results = await env.DB.batch(stmts)
  const last = results[results.length - 1].results[0] as { head: number; epoch: number }

  return json({ head: last.head, epoch: last.epoch, accepted: records.length })
}

// ─────────────────────────────────────────────────────────── IF-03

async function changes(req: Request, env: Env, syncId: string, url: URL): Promise<Response> {
  await authenticate(req, env, syncId)

  const since = intParam(url, 'since', 0)
  const limit = Math.min(Math.max(intParam(url, 'limit', MAX_PULL), 1), MAX_PULL)
  const epochParam = url.searchParams.get('epoch')
  const epoch = epochParam == null || epochParam === '' ? null : intParam(url, 'epoch', 0)

  // 공간 상태와 레코드를 같은 트랜잭션(스냅샷)에서 읽는다 — lastSeq = head로 구멍을 건너뛰어도 안전.
  const [spaceRes, rowsRes] = await env.DB.batch([
    env.DB.prepare('SELECT head, epoch, gc_seq FROM spaces WHERE sync_id = ?1').bind(syncId),
    env.DB.prepare(
      'SELECT rid, seq, updated_at, device, del, blob FROM records WHERE sync_id = ?1 AND seq > ?2 ORDER BY seq LIMIT ?3'
    ).bind(syncId, since, limit + 1)
  ])
  const space = spaceRes.results[0] as { head: number; epoch: number; gc_seq: number } | undefined
  if (!space) throw new HttpError(401, 'UNAUTHORIZED', '인증 실패')

  if (epoch != null && epoch !== space.epoch) {
    throw new HttpError(410, 'RESYNC_REQUIRED', '재동기화 필요', { reason: 'EPOCH_CHANGED', epoch: space.epoch })
  }
  if (since > 0 && since < space.gc_seq) {
    throw new HttpError(410, 'RESYNC_REQUIRED', '재동기화 필요', { reason: 'GC_PASSED', epoch: space.epoch })
  }
  if (since > space.head) {
    throw new HttpError(410, 'RESYNC_REQUIRED', '재동기화 필요', { reason: 'CURSOR_AHEAD', epoch: space.epoch })
  }

  const rows = rowsRes.results as Array<{ rid: string; seq: number; updated_at: number; device: string; del: number; blob: string }>
  const more = rows.length > limit
  const page = more ? rows.slice(0, limit) : rows
  const lastSeq = more ? page[page.length - 1].seq : space.head

  return json({
    head: space.head,
    epoch: space.epoch,
    lastSeq,
    more,
    changes: page.map((r) => ({
      rid: r.rid, seq: r.seq, updatedAt: r.updated_at, device: r.device, deleted: r.del === 1, blob: r.blob
    }))
  })
}

// ─────────────────────────────────────────────────────────── IF-04

async function deleteSpace(req: Request, env: Env, syncId: string): Promise<Response> {
  await authenticate(req, env, syncId)
  await env.DB.batch([
    env.DB.prepare('DELETE FROM records WHERE sync_id = ?1').bind(syncId),
    env.DB.prepare('DELETE FROM auth_failures WHERE sync_id = ?1').bind(syncId),
    env.DB.prepare('DELETE FROM spaces WHERE sync_id = ?1').bind(syncId)
  ])
  return new Response(null, { status: 204 })
}

// ─────────────────────────────────────────────────────────── auth

/**
 * 인증 규칙
 * - 올바른 토큰은 잠금 여부와 무관하게 통과한다. 가족 기기는 같은 공인 IP를 쓰는 경우가 많아
 *   한 기기의 오타 반복이나 접속ID만 아는 제3자의 시도가 정상 기기를 막으면 안 된다.
 * - 실패는 (접속ID, IP) 단위로 센다. 5회 연속 실패하면 15분간 그 IP의 실패 요청에 429를 준다.
 * - 공간이 없을 때도 같은 401을 준다(존재 여부 비노출).
 */
async function authenticate(req: Request, env: Env, syncId: string): Promise<SpaceRow> {
  const header = req.headers.get('Authorization') ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  const ip = req.headers.get('CF-Connecting-IP') ?? 'unknown'
  const now = Date.now()

  const space = await env.DB
    .prepare('SELECT sync_id, auth_hash, head, epoch, gc_seq FROM spaces WHERE sync_id = ?1')
    .bind(syncId)
    .first<SpaceRow>()

  const ok = !!space && token.length > 0 && timingSafeEqual(await sha256Hex(token), space.auth_hash)
  if (ok) {
    await env.DB.prepare('DELETE FROM auth_failures WHERE sync_id = ?1 AND ip = ?2').bind(syncId, ip).run()
    return space!
  }

  const fail = await env.DB
    .prepare('SELECT fail_count, locked_until FROM auth_failures WHERE sync_id = ?1 AND ip = ?2')
    .bind(syncId, ip)
    .first<{ fail_count: number; locked_until: number | null }>()

  if (fail?.locked_until && fail.locked_until > now) {
    const retryAfter = Math.ceil((fail.locked_until - now) / 1000)
    throw new HttpError(429, 'TOO_MANY_ATTEMPTS', '인증 실패가 반복되어 잠시 차단되었습니다', { retryAfter })
  }

  const count = (fail && (!fail.locked_until || fail.locked_until <= now) ? fail.fail_count : 0) + 1
  const lock = count >= LOCK_THRESHOLD
  await env.DB.prepare(`
    INSERT INTO auth_failures (sync_id, ip, fail_count, locked_until, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
    ON CONFLICT (sync_id, ip) DO UPDATE SET
      fail_count = excluded.fail_count, locked_until = excluded.locked_until, updated_at = excluded.updated_at
  `).bind(syncId, ip, lock ? 0 : count, lock ? now + LOCK_MS : null, now).run()

  throw new HttpError(401, 'UNAUTHORIZED', '접속ID 또는 접속키가 올바르지 않습니다')
}

// ─────────────────────────────────────────────────────────── GC

export async function runGc(db: D1Database, now: number): Promise<void> {
  const cutoff = now - TOMBSTONE_TTL_MS
  await db.batch([
    // 지울 tombstone의 최대 seq를 gc_seq에 먼저 기록 → 그보다 오래된 커서는 410 GC_PASSED
    db.prepare(`
      UPDATE spaces SET gc_seq = MAX(gc_seq, (
        SELECT MAX(seq) FROM records r WHERE r.sync_id = spaces.sync_id AND r.del = 1 AND r.updated_at < ?1
      ))
      WHERE EXISTS (SELECT 1 FROM records r WHERE r.sync_id = spaces.sync_id AND r.del = 1 AND r.updated_at < ?1)
    `).bind(cutoff),
    db.prepare('DELETE FROM records WHERE del = 1 AND updated_at < ?1').bind(cutoff),
    db.prepare('DELETE FROM auth_failures WHERE updated_at < ?1 AND (locked_until IS NULL OR locked_until < ?2)')
      .bind(now - AUTH_FAILURE_TTL_MS, now)
  ])
}

// ─────────────────────────────────────────────────────────── helpers

function corsHeaders(req: Request, env: Env): Record<string, string> | null {
  const origin = req.headers.get('Origin')
  if (!origin) return {}
  const allowed = env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
  if (!allowed.includes(origin)) return null
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin'
  }
}

function withHeaders(res: Response, cors: Record<string, string> | null): Response {
  if (cors === null) {
    // 허용되지 않은 origin — 본문을 주지 않는다 (브라우저는 어차피 CORS로 차단)
    return json({ code: 'FORBIDDEN_ORIGIN', message: '허용되지 않은 origin' }, 403)
  }
  const out = new Response(res.body, res)
  for (const [k, v] of Object.entries(cors)) out.headers.set(k, v)
  out.headers.set('Cache-Control', 'no-store')
  return out
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } })
}

async function readJson<T>(req: Request): Promise<T> {
  const len = Number(req.headers.get('Content-Length') ?? '0')
  if (len > MAX_PUSH * MAX_BLOB + 64 * 1024) throw new HttpError(413, 'PAYLOAD_TOO_LARGE', '요청 본문 초과')
  try {
    return (await req.json()) as T
  } catch {
    throw new HttpError(400, 'BAD_REQUEST', 'JSON 형식 오류')
  }
}

function intParam(url: URL, name: string, def: number): number {
  const v = url.searchParams.get(name)
  if (v == null || v === '') return def
  const n = Number(v)
  if (!Number.isSafeInteger(n) || n < 0) throw new HttpError(400, 'BAD_REQUEST', `${name} 형식 오류`)
  return n
}

async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}
