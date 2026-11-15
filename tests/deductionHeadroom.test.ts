import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyAmounts } from '../utils/cardDeduction.ts'
import { BUILTIN_RULES } from '../utils/deductionRules.ts'
import { headroomOf, reachUsageOf } from '../utils/deductionHeadroom.ts'

const R = BUILTIN_RULES[2026]!
const M = 10_000
const amounts = (o: Partial<Record<'credit' | 'debit' | 'culture' | 'market' | 'transit', number>>) => ({ ...emptyAmounts(), ...o })
const near = (a: number, b: number, tol = 1) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`)
const h = (usage: ReturnType<typeof amounts>, salary: number | null, childCount = 0) => headroomOf({ usage, salary, childCount }, R)

test('신용카드만: 한도 도달 사용액 = 공제 기준금액 + 기본한도 ÷ 15%', () => {
  const x = h(amounts({ credit: 4000 * M }), 5130 * M)
  assert.equal(x.threshold, 1282.5 * M)
  near(x.reachUsage, 3282.5 * M)
  assert.equal(x.maxDeduction, 600 * M)
  near(x.excess, 717.5 * M)
  near(x.wastedEligible, 107.625 * M)
})

test('한도 전이면 초과분 0', () => {
  const x = h(amounts({ credit: 2000 * M }), 5130 * M)
  assert.equal(x.excess, 0)
  near(x.reachUsage, 3282.5 * M)
})

test('사용액이 없으면 신용카드만 쓴다고 보고 계산', () => {
  near(h(amounts({}), 3850 * M).reachUsage, 2962.5 * M)
})

test('체크카드만: 공제율이 높아 한도 도달 사용액이 작다', () => {
  // 공제 기준금액 1,282.5만 + 300만 ÷ 30% = 2,282.5만
  near(reachUsageOf({ usage: amounts({ debit: 3000 * M }), salary: 5130 * M, childCount: 0 }, R), 2282.5 * M)
})

test('자녀 가산이 있으면 한도 도달 사용액이 늘어난다', () => {
  // 기본한도 350만 → 1,282.5만 + 350만 ÷ 15% = 3,615.8만
  near(h(amounts({ credit: 4000 * M }), 5130 * M, 1).reachUsage, (1282.5 + 350 / 0.15) * M, 10)
})

test('전통시장은 추가한도가 남아 있으면 초과에서 뺀다', () => {
  const x = h(amounts({ credit: 3500 * M, market: 200 * M }), 5130 * M)
  // 한도 도달 너머 사용액 중 신용카드 몫만 초과
  assert.ok(x.excess > 0)
  const over = x.totalUsage - x.reachUsage
  near(x.excess, over * (3500 / 3700), 2)
})

test('추가한도까지 다 차면 추가 대상 구분도 넘친 만큼 초과', () => {
  // 시장 1,500만 → 시장 공제 600만 > 추가한도 300만
  const x = h(amounts({ credit: 3000 * M, market: 1500 * M }), 5130 * M)
  const over = x.totalUsage - x.reachUsage
  const creditOver = over * (3000 / 4500)
  assert.ok(x.excess > creditOver, '시장 초과분이 더해져야 함')
  assert.ok(x.excess <= over + 1)
})

test('총급여가 없으면 0', () => {
  const x = h(amounts({ credit: 4000 * M }), null)
  assert.equal(x.reachUsage, 0)
  assert.equal(x.excess, 0)
  assert.equal(x.threshold, 0)
})

test('공제 기준금액 전이면 결제 구성 대신 신용카드만 쓴다고 보고 계산', () => {
  // 체크·교통 몇만 원뿐인 경우 — 그 구성으로 늘리면 2,189만처럼 작게 나온다(실데이터에서 발견)
  near(h(amounts({ debit: 4.91 * M, transit: 0.72 * M }), 5130 * M).reachUsage, 3282.5 * M)
  // 기준금액을 넘으면 실제 구성(체크 위주)을 따른다
  assert.ok(h(amounts({ debit: 2000 * M }), 5130 * M).reachUsage < 3000 * M)
})
