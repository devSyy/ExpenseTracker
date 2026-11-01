// 동기화 엔진 회귀 테스트 — 가짜 서버(메모리, LWW·seq)를 fetch 자리에 두고 엔진 단계를 직접 부른다.
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { storage } from '../utils/storage.ts'
import { __testing as eng } from '../utils/syncEngine.ts'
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

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(input))
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
  if (url.pathname.endsWith('/push')) {
    const body = JSON.parse(String(init?.body)) as { records: Omit<ServerRecord, 'seq'>[] }
    onPush?.()
    if (holdPush) await holdPush
    for (const r of body.records) {
      const cur = server.get(r.rid)
      if (cur && (cur.updatedAt > r.updatedAt || (cur.updatedAt === r.updatedAt && cur.device >= r.device))) continue
      server.set(r.rid, { ...r, seq: ++head })
    }
    return json({ ok: true })
  }
  if (url.pathname.endsWith('/changes')) {
    const since = Number(url.searchParams.get('since') ?? 0)
    const changes = [...server.values()].filter((r) => r.seq > since).sort((a, b) => a.seq - b.seq)
    return json({ head, epoch: 1, lastSeq: changes.length ? changes[changes.length - 1].seq : since, more: false, changes })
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
