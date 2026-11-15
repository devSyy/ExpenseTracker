import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyAmounts } from '../utils/cardDeduction.ts'
import { BUILTIN_RULES } from '../utils/deductionRules.ts'
import { adviseShift, type AdviceEarner } from '../utils/deductionAdvice.ts'

const R = BUILTIN_RULES[2026]!
const M = 10_000
const amounts = (o: Partial<Record<'credit' | 'debit' | 'culture' | 'market' | 'transit', number>>) => ({ ...emptyAmounts(), ...o })
const earner = (id: string, salary: number | null, usage: ReturnType<typeof amounts>, remaining: number): AdviceEarner => ({
  id, name: id, salary, childCount: 0, marginalRatePct: 16.5, projectedUsage: usage, remaining
})

test('한도를 넘는 사람의 남은 지출을 공제 기준금액을 넘길 수 있는 사람에게 옮기라고 추천', () => {
  const h = earner('h', 5130 * M, amounts({ credit: 4000 * M }), 1000 * M)   // 초과 717.5만
  const w = earner('w', 3850 * M, amounts({ credit: 800 * M }), 200 * M)     // 기준 962.5만에 162.5만 모자람
  const r = adviseShift([h, w], R)
  assert.equal(r.length, 1)
  const a = r[0]!
  assert.equal(a.fromId, 'h')
  assert.equal(a.toId, 'w')
  assert.ok(a.amount > 0 && a.amount <= 717.5 * M)
  assert.ok(a.gain > 100_000, `gain ${a.gain}`)
  assert.equal(a.after - a.before, a.gain)
  assert.equal(a.bucket, 'credit')
})

test('옮길 수 있는 금액은 남은 기간 예상 사용액을 넘지 않는다', () => {
  const h = earner('h', 5130 * M, amounts({ credit: 4000 * M }), 300 * M)
  const w = earner('w', 3850 * M, amounts({ credit: 1500 * M }), 200 * M)
  const r = adviseShift([h, w], R)
  assert.equal(r.length, 1)
  assert.ok(r[0]!.amount <= 300 * M)
})

test('받는 쪽이 옮겨 받아도 공제 기준금액을 못 넘으면 추천하지 않음', () => {
  const h = earner('h', 5130 * M, amounts({ credit: 3400 * M }), 1000 * M)   // 초과 117.5만
  const w = earner('w', 3850 * M, amounts({ credit: 500 * M }), 100 * M)     // 500 + 117 < 962.5
  assert.deepEqual(adviseShift([h, w], R), [])
})

test('초과가 없으면 추천하지 않음', () => {
  const h = earner('h', 5130 * M, amounts({ credit: 3000 * M }), 1000 * M)
  const w = earner('w', 3850 * M, amounts({ credit: 1500 * M }), 200 * M)
  assert.deepEqual(adviseShift([h, w], R), [])
})

test('근로자 한 명이거나 총급여가 없으면 추천하지 않음', () => {
  const h = earner('h', 5130 * M, amounts({ credit: 4000 * M }), 1000 * M)
  assert.deepEqual(adviseShift([h], R), [])
  assert.deepEqual(adviseShift([h, earner('w', null, amounts({ credit: 800 * M }), 200 * M)], R), [])
})

test('받는 쪽이 기본한도 여유면 체크카드가 더 유리하다고 알려 준다', () => {
  const h = earner('h', 5130 * M, amounts({ credit: 4000 * M }), 1000 * M)
  const w = earner('w', 3850 * M, amounts({ credit: 1500 * M }), 200 * M)
  const a = adviseShift([h, w], R)[0]!
  assert.equal(a.preferDebit, true)
  assert.ok(a.debitBonus > 0)
})

test('세 명이면 이득이 가장 큰 사람을 고른다', () => {
  const h = earner('h', 5130 * M, amounts({ credit: 4000 * M }), 1000 * M)
  const w = earner('w', 3850 * M, amounts({ credit: 500 * M }), 100 * M)     // 기준까지 멀다
  const p = earner('p', 3000 * M, amounts({ credit: 1000 * M }), 100 * M)    // 기준 750만 넘음 → 바로 공제
  const r = adviseShift([h, w, p], R)
  assert.equal(r[0]!.toId, 'p')
})

test('adviceMessage: 이름 조사·금액·카드 이름', async () => {
  const { adviceMessage } = await import('../utils/deductionAdvice.ts')
  const msg = adviceMessage(
    { fromId: 'h', toId: 'w', amount: 700 * M, bucket: 'credit', gain: 133_031, before: 495_000, after: 628_031, fromExcess: 717.5 * M, preferDebit: true, debitBonus: 60_000 },
    (id) => (id === 'h' ? '남편' : '아내'),
    ['국민 nori 체크', '신한 Deep Dream', '세 번째']
  )
  assert.match(msg, /^남편은 /)
  assert.match(msg, /약 718만 원이 공제에/)
  assert.match(msg, /약 700만 원을 아내 명의 카드\(국민 nori 체크, 신한 Deep Dream\)로/)
  assert.match(msg, /약 133,031원 늘어요/)
  assert.match(msg, /아내의 체크카드로 쓰면 약 60,000원 더/)
  const msg2 = adviceMessage({ fromId: 'w', toId: 'h', amount: 100 * M, bucket: 'credit', gain: 20_000, before: 0, after: 20_000, fromExcess: 100 * M, preferDebit: false, debitBonus: 0 }, (id) => (id === 'h' ? '남편' : '아내'))
  assert.match(msg2, /^아내는 /)
  assert.ok(!msg2.includes('체크카드'))
})
