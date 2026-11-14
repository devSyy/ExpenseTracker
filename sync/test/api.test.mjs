// Worker API 시나리오 테스트 — `npm run dev` 로 로컬 Worker를 띄운 뒤 실행
//   node test/api.test.mjs [baseUrl]
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'

const BASE = process.argv[2] ?? 'http://localhost:8787'
const ORIGIN = 'http://localhost:3000'
const A = 'ABCDEFGHJKMNPQRSTVWXYZ0123456789'
const sid = () => 'ET' + [...randomBytes(8)].map((b) => A[b & 31]).join('')
const sha = (s) => createHash('sha256').update(s).digest('hex')
const rid = () => randomBytes(16).toString('hex')
const DAY = 86400000

async function call(method, path, { token, body, origin = ORIGIN } = {}) {
  const headers = { 'Content-Type': 'application/json' }
  if (origin) headers.Origin = origin
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined })
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers }
}
const rec = (r, u, extra = {}) => ({ rid: r, updatedAt: u, device: 'dev-a', deleted: false, blob: 'blob-' + u, ...extra })

let passed = 0
async function t(name, fn) { await fn(); passed++; console.log('  ok', name) }

const id = sid(), token = randomBytes(32).toString('base64url')
const P = `/v1/spaces/${id}`

await t('IF-01 공간 생성 201 / 중복 409', async () => {
  const r = await call('POST', '/v1/spaces', { body: { syncId: id, authHash: sha(token) } })
  assert.equal(r.status, 201); assert.equal(r.body.epoch, 1)
  assert.equal((await call('POST', '/v1/spaces', { body: { syncId: id, authHash: sha(token) } })).status, 409)
})

await t('CORS: 허용 origin 반영, 비허용 403', async () => {
  const ok = await call('GET', `${P}/changes?since=0`, { token })
  assert.equal(ok.headers.get('access-control-allow-origin'), ORIGIN)
  assert.equal((await call('GET', `${P}/changes?since=0`, { token, origin: 'https://evil.example' })).status, 403)
})

const r1 = rid(), r2 = rid()
const now = Date.now()
await t('IF-02 push → IF-03 changes', async () => {
  const p = await call('POST', `${P}/push`, { token, body: { epoch: 1, records: [rec(r1, now), rec(r2, now)] } })
  assert.equal(p.status, 200); assert.equal(p.body.head, 2)
  const c = await call('GET', `${P}/changes?since=0&epoch=1`, { token })
  assert.equal(c.status, 200); assert.equal(c.body.changes.length, 2); assert.equal(c.body.lastSeq, 2)
})

await t('LWW: 오래된 쓰기 무시, 새 쓰기 반영, 동시각은 device 큰 쪽', async () => {
  await call('POST', `${P}/push`, { token, body: { epoch: 1, records: [rec(r1, now - 1000, { blob: 'old' })] } })
  let c = await call('GET', `${P}/changes?since=0`, { token })
  assert.equal(c.body.changes.find((x) => x.rid === r1).blob, 'blob-' + now)
  await call('POST', `${P}/push`, { token, body: { epoch: 1, records: [rec(r1, now, { device: 'dev-z', blob: 'tie-z' })] } })
  await call('POST', `${P}/push`, { token, body: { epoch: 1, records: [rec(r1, now, { device: 'dev-b', blob: 'tie-b' })] } })
  c = await call('GET', `${P}/changes?since=0`, { token })
  assert.equal(c.body.changes.find((x) => x.rid === r1).blob, 'tie-z')
})

await t('커서: since 이후만, 구멍(seq gap) 건너뜀', async () => {
  const c0 = await call('GET', `${P}/changes?since=0`, { token })
  const c1 = await call('GET', `${P}/changes?since=${c0.body.lastSeq}`, { token })
  assert.equal(c1.body.changes.length, 0); assert.equal(c1.body.lastSeq, c0.body.head)
})

await t('페이징: limit + more', async () => {
  const recs = Array.from({ length: 5 }, () => rec(rid(), now))
  await call('POST', `${P}/push`, { token, body: { epoch: 1, records: recs } })
  const c = await call('GET', `${P}/changes?since=0&limit=3`, { token })
  assert.equal(c.body.more, true); assert.equal(c.body.changes.length, 3)
  const c2 = await call('GET', `${P}/changes?since=${c.body.lastSeq}&limit=500`, { token })
  assert.equal(c2.body.more, false); assert.equal(c.body.changes.length + c2.body.changes.length, 7)
})

await t('epoch 불일치 → 410 EPOCH_CHANGED (push, changes)', async () => {
  const p = await call('POST', `${P}/push`, { token, body: { epoch: 2, records: [rec(rid(), now)] } })
  assert.equal(p.status, 410); assert.equal(p.body.reason, 'EPOCH_CHANGED')
  const c = await call('GET', `${P}/changes?since=0&epoch=2`, { token })
  assert.equal(c.status, 410); assert.equal(c.body.reason, 'EPOCH_CHANGED'); assert.equal(c.body.epoch, 1)
})

await t('since > head → 410 CURSOR_AHEAD', async () => {
  const c = await call('GET', `${P}/changes?since=999999`, { token })
  assert.equal(c.status, 410); assert.equal(c.body.reason, 'CURSOR_AHEAD')
})

await t('시계 +2일 → 400 CLOCK_SKEW', async () => {
  const p = await call('POST', `${P}/push`, { token, body: { epoch: 1, records: [rec(rid(), now + 2 * DAY)] } })
  assert.equal(p.status, 400); assert.equal(p.body.code, 'CLOCK_SKEW')
})

await t('입력 검증: 51건, rid 형식', async () => {
  const many = Array.from({ length: 51 }, () => rec(rid(), now))
  assert.equal((await call('POST', `${P}/push`, { token, body: { epoch: 1, records: many } })).status, 400)
  assert.equal((await call('POST', `${P}/push`, { token, body: { epoch: 1, records: [rec('xyz', now)] } })).status, 400)
})

await t('인증 실패 5회 401 → 6회째 429, 잠금 중에도 올바른 토큰 통과', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await call('GET', `${P}/changes?since=0`, { token: 'wrong' })).status, 401)
  const locked = await call('GET', `${P}/changes?since=0`, { token: 'wrong' })
  assert.equal(locked.status, 429); assert.ok(locked.body.retryAfter > 0)
  assert.equal((await call('GET', `${P}/changes?since=0`, { token })).status, 200)
  // 올바른 토큰 성공 시 실패 기록이 지워져 다시 401부터 시작
  assert.equal((await call('GET', `${P}/changes?since=0`, { token: 'wrong' })).status, 401)
})

await t('없는 공간 → 401 (존재 여부 비노출)', async () => {
  assert.equal((await call('GET', `/v1/spaces/${sid()}/changes?since=0`, { token })).status, 401)
})

await t('GC: 90일 지난 tombstone 삭제 + gc_seq → 410 GC_PASSED', async () => {
  const old = rid()
  await call('POST', `${P}/push`, { token, body: { epoch: 1, records: [rec(old, now - 100 * DAY, { deleted: true })] } })
  const head = (await call('GET', `${P}/changes?since=0`, { token })).body.head
  // wrangler 4는 예약 작업 실행 주소가 /cdn-cgi/handler/scheduled (3.x는 /__scheduled)
  let g = await fetch(`${BASE}/cdn-cgi/handler/scheduled?cron=17+3+*+*+*`)
  if (g.status === 404) g = await fetch(`${BASE}/__scheduled?cron=17+3+*+*+*`)
  assert.equal(g.status, 200)
  const c = await call('GET', `${P}/changes?since=0`, { token })
  assert.ok(!c.body.changes.some((x) => x.rid === old), 'tombstone 삭제됨')
  const stale = await call('GET', `${P}/changes?since=1`, { token })
  assert.equal(stale.status, 410); assert.equal(stale.body.reason, 'GC_PASSED')
  assert.equal((await call('GET', `${P}/changes?since=${head}`, { token })).status, 200)
})

await t('IF-04 공간 폐기 → 이후 401', async () => {
  assert.equal((await call('DELETE', P, { token })).status, 204)
  assert.equal((await call('GET', `${P}/changes?since=0`, { token })).status, 401)
})

console.log(`\n${passed} passed`)
