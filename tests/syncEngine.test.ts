// 동기화 엔진 회귀 테스트 — 가짜 서버(메모리, LWW·seq)를 fetch 자리에 두고 엔진 단계를 직접 부른다.
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { storage } from '../utils/storage.ts'
import { __testing as eng, syncDiagnostics, syncStatus } from '../utils/syncEngine.ts'
import { deriveAll, seal } from '../utils/syncCrypto.ts'
import { generateAccessId, generateAccessKey } from '../utils/syncCodec.ts'

interface ServerRecord { rid: string; seq: number; updatedAt: number; device: string; deleted: boolean; blob: string }

const API = 'http://sync.test'
const ME = 'device-me'
const OTHER = 'device-other'

let server: Map<string, ServerRecord>
let head: number
/** 설정하면 push 응답을 이 약속이 풀릴 때까지 붙잡는다 */
let holdPush: Promise<void> | null
let onPush: (() => void) | null
let encKey: CryptoKey
/** 변경 목록 한 페이지의 최대 건수 */
let pageSize: number
/** 이 번째(1부터) 변경 목록 요청을 500으로 실패시킨다 */
let failChangesAt: number | null
let changesCalls: number
/** 서버 시계 — 테스트가 기기 시계(Date.now)를 바꿔도 그대로다 */
const serverNow = Date.now.bind(Date)

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(input))
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
  if (url.pathname.endsWith('/push')) {
    const body = JSON.parse(String(init?.body)) as { records: Omit<ServerRecord, 'seq'>[] }
    onPush?.()
    if (holdPush) await holdPush
    if (body.records.some((r) => r.updatedAt > serverNow() + 24 * 3600_000)) {
      return new Response(JSON.stringify({ code: 'CLOCK_SKEW', message: '시계' }), { status: 400 })
    }
    for (const r of body.records) {
      const cur = server.get(r.rid)
      if (cur && (cur.updatedAt > r.updatedAt || (cur.updatedAt === r.updatedAt && cur.device >= r.device))) continue
      server.set(r.rid, { ...r, seq: ++head })
    }
    return json({ ok: true })
  }
  if (url.pathname.endsWith('/changes')) {
    if (++changesCalls === failChangesAt) return new Response('{}', { status: 500 })
    const since = Number(url.searchParams.get('since') ?? 0)
    const all = [...server.values()].filter((r) => r.seq > since).sort((a, b) => a.seq - b.seq)
    const changes = all.slice(0, pageSize)
    return json({ head, epoch: 1, lastSeq: changes.length ? changes[changes.length - 1].seq : since, more: all.length > changes.length, changes })
  }
  return new Response('{}', { status: 404 })
}) as typeof fetch

/** 다른 기기가 올린 레코드를 서버에 넣는다 */
async function remotePut(key: string, id: string | null, data: unknown, u: number): Promise<string> {
  const rid = await eng.ridFor(key, id)
  const blob = await seal(encKey, rid, { v: 1, k: key, id, d: data, u, dv: OTHER, del: false })
  server.set(rid, { rid, seq: ++head, updatedAt: u, device: OTHER, deleted: false, blob })
  return rid
}

beforeEach(async () => {
  for (const k of storage.keys()) storage.remove(k)
  server = new Map()
  head = 0
  holdPush = null
  onPush = null
  pageSize = 500
  failChangesAt = null
  changesCalls = 0
  Object.assign(syncStatus, { phase: 'idle', error: null, resync: null, serverDownSince: null, failingSince: null })
  const id = generateAccessId()
  const d = await deriveAll(id, await generateAccessKey())
  encKey = d.encKey
  eng.setRuntime(API, { syncId: id, authToken: d.authToken, deviceId: ME, api: API }, { encKey: d.encKey, ridKey: d.ridKey, accessKey: 'k' })
  storage.set('sync:cursor:v1', { seq: 0, epoch: 1, lastSyncAt: null })
})

test('S-1: 값이 없는 기기가 배열 키를 받으면 모든 항목이 배열로 들어온다', async () => {
  const now = Date.now()
  await remotePut('recurring:rules:v1', 'a', { id: 'a', title: 'A' }, now)
  await remotePut('recurring:rules:v1', 'b', { id: 'b', title: 'B' }, now + 1)
  await eng.pullAll()
  assert.deepEqual(storage.getRaw('recurring:rules:v1'), [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }])
  // 받은 그대로이므로 보낼 변경이 없다
  assert.equal(await eng.diff(['recurring:rules:v1']), false)
})

test('S-1 복구: 객체 하나로 깨진 배열 키는 서버에서 다시 받고, 삭제를 전파하지 않는다', async () => {
  const now = Date.now()
  await remotePut('rules:auto:v1', 'a', { id: 'a', keyword: '커피' }, now)
  await remotePut('rules:auto:v1', 'b', { id: 'b', keyword: '택시' }, now + 1)
  await eng.pullAll()
  // 예전 버전이 남긴 손상: 마지막 레코드 하나가 키 전체 값
  storage.set('rules:auto:v1', { id: 'b', keyword: '택시' })

  assert.deepEqual(eng.repairBrokenCollections(), ['rules:auto:v1'])
  assert.equal(await eng.diff(['rules:auto:v1']), false, '복구 직후 diff가 삭제를 만들면 안 된다')
  await eng.pullAll()
  assert.deepEqual(storage.getRaw('rules:auto:v1'), [{ id: 'a', keyword: '커피' }, { id: 'b', keyword: '택시' }])
  assert.equal(await eng.diff(['rules:auto:v1']), false)
  assert.deepEqual(eng.outbox(), [])
  assert.deepEqual(eng.repairBrokenCollections(), [], '정상 값은 건드리지 않는다')
})

test('S-2: push 응답을 기다리는 동안 생긴 변경이 outbox에 남는다', async () => {
  const KEY = 'savings:goals:v1'
  storage.set(KEY, [{ id: 'g1', targetAmount: 100, linkedProductIds: [] }])
  assert.equal(await eng.diff([KEY]), true)

  let release!: () => void
  holdPush = new Promise((r) => { release = r })
  const entered = new Promise<void>((r) => { onPush = r })
  const pushing = eng.pushAll()
  await entered

  storage.set(KEY, [
    { id: 'g1', targetAmount: 100, linkedProductIds: [] },
    { id: 'g2', targetAmount: 200, linkedProductIds: [] }
  ])
  assert.equal(await eng.diff([KEY]), true)
  release()
  await pushing

  assert.deepEqual(eng.outbox(), [await eng.ridFor(KEY, 'g2')])
  holdPush = null
  await eng.pushAll()
  assert.deepEqual(eng.outbox(), [])
  assert.equal(server.size, 2)
})

test('S-2: pull이 복호화하는 동안 생긴 로컬 변경이 shadow·outbox에서 사라지지 않는다', async () => {
  const now = Date.now()
  for (let i = 0; i < 3; i++) await remotePut('contracts:state:v1', `c${i}`, { id: `c${i}`, name: `계약 ${i}` }, now + i)
  const rid = await eng.ridFor('recurring:rules:v1', 'r1')

  // 첫 복호화에서 pull을 멈춰 두고 그동안 로컬 변경 감지를 끝낸다
  const subtle = crypto.subtle as SubtleCrypto & { decrypt: SubtleCrypto['decrypt'] }
  const realDecrypt = subtle.decrypt.bind(subtle)
  let release!: () => void
  const gate = new Promise<void>((r) => { release = r })
  let entered!: () => void
  const decrypting = new Promise<void>((r) => { entered = r })
  subtle.decrypt = (async (...args: Parameters<SubtleCrypto['decrypt']>) => {
    entered()
    await gate
    return realDecrypt(...args)
  }) as SubtleCrypto['decrypt']
  try {
    const pulling = eng.pullAll()
    await decrypting
    storage.set('recurring:rules:v1', [{ id: 'r1', title: '월세' }])
    assert.equal(await eng.diff(['recurring:rules:v1']), true)
    release()
    await pulling
  } finally {
    subtle.decrypt = realDecrypt
  }

  assert.equal((storage.getRaw('contracts:state:v1') as unknown[]).length, 3)
  assert.ok(eng.outbox().includes(rid), '로컬 변경이 outbox에 있어야 한다')
  assert.ok(eng.shadow()[rid], '로컬 변경이 shadow에 있어야 한다')
})

test('S-4: 동기화 중에 들어온 요청은 끝난 뒤 한 번 더 실행된다', async () => {
  const KEY = 'savings:goals:v1'
  storage.set(KEY, [{ id: 'g1', targetAmount: 100, linkedProductIds: [] }])
  await eng.diff([KEY])

  let release!: () => void
  holdPush = new Promise((r) => { release = r })
  const entered = new Promise<void>((r) => { onPush = r })
  const first = eng.syncNow()
  await entered
  onPush = null
  holdPush = null

  storage.set(KEY, [
    { id: 'g1', targetAmount: 100, linkedProductIds: [] },
    { id: 'g2', targetAmount: 200, linkedProductIds: [] }
  ])
  await eng.diff([KEY])
  await eng.syncNow()   // 진행 중이라 바로 끝나지만 다시 실행하도록 표시한다
  release()
  await first

  assert.deepEqual(eng.outbox(), [], '두 번째 변경도 같은 동기화에서 보냈어야 한다')
  assert.equal(server.size, 2)
})

test('S-5: 시계 오류로 막힌 뒤 시계를 고치고 직접 동기화하면 미래 시각을 다시 찍어 보낸다', async () => {
  const KEY = 'recurring:rules:v1'
  const realNow = Date.now
  Date.now = () => realNow() + 3 * 24 * 3600_000   // 시계가 3일 앞선 기기
  try {
    storage.set(KEY, [{ id: 'r1', title: '월세' }])
    await eng.diff([KEY])
    await eng.syncNow()
  } finally {
    Date.now = realNow   // 시계를 고쳤다
  }
  assert.equal(syncStatus.phase, 'blocked')
  assert.equal(syncStatus.error?.code, 'CLOCK_SKEW')

  await eng.syncNow()
  assert.equal(syncStatus.phase, 'blocked', '자동 동기화는 차단을 풀지 않는다')

  await eng.syncNow({ manual: true })
  assert.equal(syncStatus.phase, 'idle')
  assert.deepEqual(eng.outbox(), [])
  const sent = server.get(await eng.ridFor(KEY, 'r1'))
  // 다시 찍는 시각은 단조 시계(tick: max(now, 직전+1))라 같은 ms 안에서는 지금+1ms가 된다 — '3일 미래'가 아닌지만 본다
  assert.ok(sent, '다시 보냈어야 한다')
  assert.ok(Math.abs(sent.updatedAt - Date.now()) < 60_000, `지금 시각 기준으로 다시 찍어 보냈어야 한다 (u=${sent.updatedAt}, now=${Date.now()})`)
})

test('S-6: 전체 다시 받기는 받는 도중 실패하면 로컬 데이터와 보내지 않은 변경을 그대로 둔다', async () => {
  const now = Date.now()
  await remotePut('contracts:state:v1', 'c1', { id: 'c1', name: '계약 1' }, now)
  await remotePut('contracts:state:v1', 'c2', { id: 'c2', name: '계약 2' }, now + 1)
  await eng.pullAll()
  storage.set('savings:goals:v1', [{ id: 'g1', targetAmount: 100, linkedProductIds: [] }])
  await eng.diff(['savings:goals:v1'])
  const pending = eng.outbox()
  assert.equal(pending.length, 1)

  pageSize = 1
  failChangesAt = changesCalls + 2   // 두 번째 페이지에서 끊긴다
  await assert.rejects(eng.fullResync(1, true))
  assert.equal((storage.getRaw('contracts:state:v1') as unknown[]).length, 2, '받기 전에 지우면 안 된다')
  assert.deepEqual(storage.getRaw('savings:goals:v1'), [{ id: 'g1', targetAmount: 100, linkedProductIds: [] }])
  assert.deepEqual(eng.outbox(), pending)

  failChangesAt = null
  await eng.fullResync(1, true)
  assert.equal((storage.getRaw('contracts:state:v1') as unknown[]).length, 2)
  assert.deepEqual(storage.getRaw('savings:goals:v1'), [{ id: 'g1', targetAmount: 100, linkedProductIds: [] }])
  assert.deepEqual(eng.outbox(), [], '보관한 변경을 다시 보냈어야 한다')
  assert.equal(server.size, 3)
})

test('S-6: 바꾸기 참여는 서버 데이터로 바꾸고, 서버에 없는 로컬 항목은 지운다', async () => {
  await remotePut('contracts:state:v1', 'c1', { id: 'c1', name: '서버 계약' }, Date.now())
  storage.set('contracts:state:v1', [{ id: 'local', name: '이 기기 계약' }])
  pageSize = 1
  await eng.replaceFromServer(1, false)
  assert.deepEqual(storage.getRaw('contracts:state:v1'), [{ id: 'c1', name: '서버 계약' }])
  assert.equal(await eng.diff(['contracts:state:v1']), false)
})

test('S-7: 모르는 키의 레코드는 보관했다가 앱이 그 키를 알게 되면 반영한다', async () => {
  const now = Date.now()
  const unknownRid = await remotePut('future:feature:v1', 'f1', { id: 'f1' }, now)
  await eng.pullAll()
  assert.ok(eng.parked()[unknownRid], '모르는 키 레코드를 보관해야 한다')
  assert.equal(storage.getRaw<{ seq: number }>('sync:cursor:v1')?.seq, head)

  // 이전 버전이 보관해 둔, 지금 버전은 아는 키의 레코드
  const rid = await eng.ridFor('recurring:rules:v1', 'r9')
  storage.set('sync:parked:v1', {
    ...eng.parked(),
    [rid]: { v: 1, k: 'recurring:rules:v1', id: 'r9', d: { id: 'r9', title: '보험' }, u: now, dv: OTHER, del: false }
  })
  eng.applyParked()
  assert.deepEqual(storage.getRaw('recurring:rules:v1'), [{ id: 'r9', title: '보험' }])
  assert.deepEqual(Object.keys(eng.parked()), [unknownRid], '반영한 레코드만 보관 목록에서 빠진다')
  assert.equal(await eng.diff(['recurring:rules:v1']), false)
})

test('진단: 보내지 않은 항목이 많아도 저장 키는 한 번만 읽는다', async () => {
  const KEY = 'recurring:rules:v1'
  const rules = Array.from({ length: 200 }, (_, i) => ({ id: `r${i}`, title: `규칙 ${i}` }))
  storage.set(KEY, rules)
  assert.equal(await eng.diff([KEY]), true)
  assert.equal(eng.outbox().length, 200)

  // 예전에는 보내지 않은 항목마다 키 전체를 다시 파싱했다 (항목 수 × 전체 크기 — 설정 화면 진입이 멈춘 원인)
  const original = storage.getRaw
  let reads = 0
  storage.getRaw = ((key: string) => { if (key === KEY) reads++; return original(key) }) as typeof storage.getRaw
  try {
    const d = syncDiagnostics()
    assert.ok(d)
    assert.equal(d.pending.length, 200)
    assert.deepEqual(new Set(d.pending.map((p) => p.title)), new Set(rules.map((r) => r.title)))
    assert.equal(reads, 1)
  } finally {
    storage.getRaw = original
  }
})

test('실패가 이어지는 동안 시작 시각을 유지하고, 성공하면 지운다', async () => {
  syncStatus.failingSince = 123
  failChangesAt = 1
  await eng.syncNow()
  assert.equal(syncStatus.error?.code, 'HTTP_500')
  assert.equal(syncStatus.failingSince, 123)
  assert.notEqual(syncStatus.serverDownSince, null)
  await eng.syncNow({ manual: true })
  assert.equal(syncStatus.error, null)
  assert.equal(syncStatus.failingSince, null)
  assert.equal(syncStatus.serverDownSince, null)
})

test('무료 사용량 소진 응답은 서버 무응답과 구분한다', async () => {
  const realFetch = globalThis.fetch
  globalThis.fetch = (async () => new Response(JSON.stringify({ code: 'FREE_LIMIT', message: '소진', retryAfter: 1 }), { status: 503 })) as typeof fetch
  try {
    await eng.syncNow()
  } finally {
    globalThis.fetch = realFetch
  }
  assert.equal(syncStatus.error?.code, 'FREE_LIMIT')
  assert.equal(syncStatus.serverDownSince, null)
  assert.notEqual(syncStatus.failingSince, null)
  await eng.syncNow({ manual: true })
  assert.equal(syncStatus.error, null)
})
