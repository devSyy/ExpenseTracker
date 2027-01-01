// 거래가 많을 때 수정·저장이 느려지지 않게 하는 전제들 — 거래 배열의 얕은 반응형, 동기화의 읽기 횟수·항목별 정규화
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { isReactive, nextTick, watch } from 'vue'
import { storage } from '../utils/storage.ts'
import { __testing as eng } from '../utils/syncEngine.ts'
import { deriveAll } from '../utils/syncCrypto.ts'
import { generateAccessId, generateAccessKey } from '../utils/syncCodec.ts'
import { extract, configFor, hashOf } from '../utils/syncSchema.ts'
import { normalizeForSync } from '../repositories/createRepository.ts'
import { useExpenses } from '../composables/useExpenses.ts'
import { deriveFields } from '../utils/classify.ts'
import type { Transaction } from '../utils/types.ts'

const KEY = 'expense:transactions:v1'
const ex = useExpenses()
let pushed: number

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  if (String(input).endsWith('/push')) pushed += JSON.parse(String(init?.body)).records.length
  return new Response(JSON.stringify({ ok: true }), { status: 200 })
}) as typeof fetch

/** 기본값(excluded 등)이 빠진 구버전 모양의 저장 행 */
const stored = (i: number, extra: Record<string, unknown> = {}) => {
  const d = new Date(Date.UTC(2026, 10, 1 + (i % 28)))
  return { id: `t${i}`, date: d.toISOString(), description: `가맹점 ${i}`, amount: 1000 + i, category: '식비', paymentMethod: '롯데카드', costType: '변동비', ...deriveFields(d), ...extra }
}
const put = (rows: unknown[]) => storage.set(KEY, { v: 1, savedAt: '', fileName: '', transactions: rows })

/** fn이 도는 동안 거래 키를 읽은 횟수 */
async function countReads(fn: () => Promise<unknown>): Promise<number> {
  const original = storage.getRaw
  let reads = 0
  storage.getRaw = ((key: string) => { if (key === KEY) reads++; return original(key) }) as typeof storage.getRaw
  try { await fn() } finally { storage.getRaw = original }
  return reads
}

beforeEach(async () => {
  ex.transactions.value = []
  for (const k of storage.keys()) storage.remove(k)
  pushed = 0
  const id = generateAccessId()
  const d = await deriveAll(id, await generateAccessKey())
  eng.setRuntime('http://sync.test', { syncId: id, authToken: d.authToken, deviceId: 'me', api: 'http://sync.test' }, { encKey: d.encKey, ridKey: d.ridKey, accessKey: 'k' })
})

test('거래 배열과 항목은 반응형 프록시가 아니고, 편집은 그대로 감지된다', async () => {
  const d = new Date('2026-11-10T00:00:00')
  ex.transactions.value = [{ id: 'a', date: d, description: '마트', amount: 1000, category: '식비', paymentMethod: '롯데카드', costType: '변동비', ...deriveFields(d) } as Transaction]
  assert.equal(isReactive(ex.transactions.value), false)
  assert.equal(isReactive(ex.transactions.value[0]), false)
  let seen = ''
  const stop = watch(() => ex.transactions.value[0]?.category, (v) => { seen = v ?? '' })
  ex.saveToStorage()
  assert.equal(ex.unsavedChanges.value, false)
  assert.equal(ex.updateTransaction('a', { category: '마트' }), true)
  await nextTick()
  stop()
  assert.equal(seen, '마트')
  assert.equal(ex.unsavedChanges.value, true)
})

test('거래를 항목별로 정규화한 해시는 전체를 정규화한 해시와 같다', async () => {
  const rows = [stored(0), stored(1, { canceled: true }), stored(2, { refund: true, excluded: true }), stored(3, { date: '잘못된 날짜' })]
  put(rows)
  await eng.diff([KEY])
  const whole = extract(configFor(KEY), normalizeForSync(KEY, storage.getRaw(KEY)))
  const shadow = Object.values(eng.shadow())
  assert.equal(shadow.length, 4)
  for (const s of shadow) assert.equal(s.n, whole.has(s.id) ? hashOf(whole.get(s.id)) : s.h)
})

test('표현만 바뀐 거래는 보내지 않고, 실제로 바뀐 거래만 보낸다', async () => {
  const rows = Array.from({ length: 20 }, (_, i) => stored(i))
  put(rows)
  await eng.diff([KEY])
  await eng.pushAll()
  assert.equal(pushed, 20)
  const filled = rows.map((r) => ({ ...r, excluded: false, negativeAmount: false, refund: false }))
  put(filled)
  assert.equal(await eng.diff([KEY]), false)
  put(filled.map((r, i) => (i === 7 ? { ...r, category: '마트' } : r)))
  assert.equal(await eng.diff([KEY]), true)
  assert.equal(eng.outbox().length, 1)
})

test('변경 비교는 한 번, 전송은 50건 묶음마다 한 번만 거래 전체를 읽는다', async () => {
  const rows = Array.from({ length: 120 }, (_, i) => stored(i))
  put(rows)
  await eng.diff([KEY])
  assert.equal(await countReads(() => eng.pushAll()), 3)
  assert.equal(pushed, 120)
  put(rows.map((r) => ({ ...r, category: '마트' })))
  assert.equal(await countReads(() => eng.diff([KEY])), 1)
})
