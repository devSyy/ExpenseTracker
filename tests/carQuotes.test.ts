import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_QUOTES, breakEvenRate, calculateMethod, cloneInput, compareQuotes, comparePromo, defaultPurchaseInput, makeQuote,
  type PurchaseInput
} from '../utils/carPurchase.ts'

const ON = { includeUnconfirmed: true }
const OFF = { includeUnconfirmed: false }
const near = (a: number, b: number, eps = 1) => assert.ok(Math.abs(a - b) <= eps, `${a} !≈ ${b}`)

function base(price = 40_000_000): PurchaseInput {
  const i = defaultPurchaseInput()
  i.common.price = price
  i.methods.autoFinance = { ...i.methods.autoFinance, downPayment: 10_000_000, termMonths: 48, annualRate: 4.5 }
  return i
}

// ── 스냅샷 ──
test('스냅샷은 깊은 복사: 원본을 바꿔도 저장본은 그대로', () => {
  const i = base()
  const q = makeQuote('q1', ' A딜러 ', i, new Date('2026-10-17T09:00:00Z'))
  i.common.price = 1
  i.methods.autoFinance.annualRate = 99
  assert.equal(q.input.common.price, 40_000_000)
  assert.equal(q.input.methods.autoFinance.annualRate, 4.5)
  assert.equal(q.name, 'A딜러')
  assert.equal(q.savedAt, '2026-10-17T09:00:00.000Z')
  assert.equal(makeQuote('q2', '   ', i).name, '이름 없는 견적')
})

test('cloneInput: null 확정값·불리언을 보존', () => {
  const i = base()
  i.common.manufacturerDiscount.confirmed = true
  i.methods.autoFinance.overrideMonthly = null
  const c = cloneInput(i)
  assert.equal(c.common.manufacturerDiscount.confirmed, true)
  assert.equal(c.methods.autoFinance.overrideMonthly, null)
  assert.notEqual(c, i)
})

test('견적 비교: 저장 시각순 정렬, 견적별 최저 방식, 전체 최저, 직전 대비 변화', () => {
  const a = base(40_000_000)
  const b = base(38_000_000) // 더 싸게 협상
  const c = base(41_000_000) // 다시 비싼 견적
  const qs = [
    makeQuote('c', 'C', c, new Date('2026-10-19T00:00:00Z')),
    makeQuote('a', 'A', a, new Date('2026-10-17T00:00:00Z')),
    makeQuote('b', 'B', b, new Date('2026-10-18T00:00:00Z'))
  ]
  const cmp = compareQuotes(qs, ON)
  assert.deepEqual(cmp.rows.map((r) => r.quote.id), ['a', 'b', 'c'])
  assert.equal(cmp.rows[0].deltaVsPrev, null)
  assert.equal(cmp.rows[1].deltaVsPrev, -2_000_000) // 현금 최저가 기준 2백만원 하락
  assert.equal(cmp.rows[2].deltaVsPrev, 3_000_000)
  assert.equal(cmp.overallBest?.quoteId, 'b')
  assert.equal(cmp.overallBest?.method, 'cash')
  assert.equal(cmp.rows[1].best, 'cash')
})

test('견적 비교: 비교 불가(차량가 없음) 견적은 최저/변화에서 제외', () => {
  const qs = [
    makeQuote('x', 'X', defaultPurchaseInput(), new Date('2026-10-17T00:00:00Z')),
    makeQuote('y', 'Y', base(), new Date('2026-10-18T00:00:00Z'))
  ]
  const cmp = compareQuotes(qs, ON)
  assert.equal(cmp.rows[0].best, null)
  assert.equal(cmp.rows[0].bestTotal, null)
  assert.equal(cmp.rows[1].deltaVsPrev, null) // 직전 견적이 비교 불가였으므로
  assert.equal(cmp.overallBest?.quoteId, 'y')
  assert.equal(compareQuotes([], ON).overallBest, null)
})

test('견적 비교: 확정만 보기 기준으로 다시 계산한다 (저장은 입력만, 결과는 항상 재계산)', () => {
  const i = base()
  i.common.manufacturerDiscount = { amount: 2_000_000, confirmed: false }
  const q = makeQuote('q', 'Q', i)
  const est = compareQuotes([q], ON).rows[0].bestTotal as number
  const con = compareQuotes([q], OFF).rows[0].bestTotal as number
  assert.equal(con - est, 2_000_000)
})

test('저장 한도 상수', () => assert.equal(MAX_QUOTES, 10))

// ── 프로모션 비교: 저금리 연계 금융(P, 할인 없음) vs 현금 할인 + 다른 방식(Q) ──
/** P = 오토금융 2.9% (프로모션), Q = 카드 할부 5.5% (일반) — 둘 다 선수금 1천만원 · 48개월 */
function promoInput(): PurchaseInput {
  const i = base()
  i.methods.autoFinance = { ...i.methods.autoFinance, downPayment: 10_000_000, termMonths: 48, annualRate: 2.9 }
  i.methods.cardInstallment = { ...i.methods.cardInstallment, downPayment: 10_000_000, termMonths: 48, annualRate: 5.5 }
  return i
}

test('필요 할인액 E*: 대안에 E* 를 얹어 다시 계산하면 프로모션 총비용과 같다 (역검증)', () => {
  const i = promoInput()
  const cmp = comparePromo(i, 'autoFinance', 'cardInstallment', 0, ON)!
  assert.ok(cmp.requiredDiscount! > 0)
  assert.equal(cmp.altWinsWithoutDiscount, false)
  const q = calculateMethod('cardInstallment', i, { includeUnconfirmed: true, extraDiscount: cmp.requiredDiscount! })
  near(q.finalTotal, cmp.promoFinal, 1)
})

test('대안이 금융이면 할인이 금융 원금도 줄여서 필요 할인액이 단순 총비용 차이보다 작다', () => {
  const i = promoInput()
  const cmp = comparePromo(i, 'autoFinance', 'cardInstallment', 0, ON)!
  const gap = cmp.altFinalNoDiscount - cmp.promoFinal // 단순 차이 (원금 감소 효과 무시)
  assert.ok(gap > 0)
  assert.ok(cmp.requiredDiscount! < gap) // 할인으로 이자도 같이 줄기 때문
})

test('제안된 할인이 E* 보다 크면 대안(할인) 승, 작으면 프로모션 승, 같으면 무승부', () => {
  const i = promoInput()
  const eStar = comparePromo(i, 'autoFinance', 'cardInstallment', 0, ON)!.requiredDiscount!
  const hi = comparePromo(i, 'autoFinance', 'cardInstallment', eStar + 300_000, ON)!
  assert.equal(hi.winner, 'alt')
  assert.ok(hi.margin > 0)
  const lo = comparePromo(i, 'autoFinance', 'cardInstallment', eStar - 300_000, ON)!
  assert.equal(lo.winner, 'promo')
  assert.ok(lo.margin < 0)
  assert.equal(comparePromo(i, 'autoFinance', 'cardInstallment', eStar, ON)!.winner, 'tie')
})

test('대안이 현금이고 프로모션이 이자를 내는 금융이면 할인 없이도 현금 승 (E* = 0)', () => {
  const cmp = comparePromo(promoInput(), 'autoFinance', 'cash', 0, ON)!
  assert.equal(cmp.altWinsWithoutDiscount, true)
  assert.equal(cmp.requiredDiscount, 0)
  assert.equal(cmp.winner, 'alt')
})

test('프로모션이 캐시백으로 현금보다 싸면 현금은 할인이 필요 (E* > 0, 현금은 선형이라 정확히 차이만큼)', () => {
  const i = promoInput()
  i.methods.cardInstallment = { ...i.methods.cardInstallment, termMonths: 12, annualRate: 0, downPayment: 0, cashbackRate: 2, cashbackConfirmed: true }
  const cmp = comparePromo(i, 'cardInstallment', 'cash', 0, ON)!
  assert.ok(cmp.requiredDiscount! > 0)
  near(cmp.requiredDiscount!, cmp.altFinalNoDiscount - cmp.promoFinal, 1e-4) // 현금: 할인 1원 = 총비용 1원
})

test('전액 할인해도 프로모션을 못 이기면 requiredDiscount = null', () => {
  const i = promoInput()
  i.methods.cardInstallment = { ...i.methods.cardInstallment, downPayment: 0, termMonths: 1, annualRate: 0, cashbackRate: 100, cashbackCap: 0, cashbackConfirmed: true }
  i.methods.autoFinance = { ...i.methods.autoFinance, financingFeeAmount: 1_000_000 } // 대안: 원금 0 이어도 정액 수수료 100만원
  const cmp = comparePromo(i, 'cardInstallment', 'autoFinance', 0, ON)!
  assert.equal(cmp.requiredDiscount, null)
  assert.equal(cmp.requiredPct, null)
})

test('프로모션 비교: 같은 방식끼리, 입력 오류, 차량가 없음은 null', () => {
  assert.equal(comparePromo(promoInput(), 'autoFinance', 'autoFinance', 0, ON), null)
  assert.equal(comparePromo(defaultPurchaseInput(), 'autoFinance', 'cash', 0, ON), null)
  const i = promoInput()
  i.methods.autoFinance.termMonths = 0
  assert.equal(comparePromo(i, 'autoFinance', 'cash', 0, ON), null)
})

test('음수 할인 입력은 0으로 취급, 입력 상태는 변하지 않는다', () => {
  const i = promoInput()
  const before = JSON.stringify(i)
  const cmp = comparePromo(i, 'autoFinance', 'cardInstallment', -5_000_000, ON)!
  assert.equal(cmp.offeredDiscount, 0)
  assert.equal(JSON.stringify(i), before)
})

test('extraDiscount 는 다른 방식 계산에 새지 않는다 (옵션으로만 전달)', () => {
  const i = promoInput()
  const a = calculateMethod('autoFinance', i, ON).finalTotal
  calculateMethod('cardInstallment', i, { includeUnconfirmed: true, extraDiscount: 5_000_000 })
  assert.equal(calculateMethod('autoFinance', i, ON).finalTotal, a)
})

test('확정만 보기 기준을 따른다: 미확정 할인이 빠지면 대안 필요 할인액이 달라진다', () => {
  const i = promoInput()
  i.common.manufacturerDiscount = { amount: 2_000_000, confirmed: false }
  const est = comparePromo(i, 'autoFinance', 'cardInstallment', 0, ON)!
  const con = comparePromo(i, 'autoFinance', 'cardInstallment', 0, OFF)!
  assert.notEqual(Math.round(est.promoFinal), Math.round(con.promoFinal))
})

// ── 금리 손익분기 ──
test('금리 손익분기 역검증: 프로모션 금리를 r* 로 놓고 다시 계산하면 대안(할인 반영)과 같다', () => {
  const i = promoInput()
  const offered = 1_500_000
  const be = breakEvenRate(i, 'autoFinance', 'cardInstallment', offered, ON)
  assert.equal(be.status, 'ok')
  const r = be.rate as number
  assert.ok(r > 0 && r < 100)

  const j = promoInput()
  j.methods.autoFinance.annualRate = r
  const p = calculateMethod('autoFinance', j, ON)
  const q = calculateMethod('cardInstallment', j, { includeUnconfirmed: true, extraDiscount: offered })
  near(p.finalTotal, q.finalTotal, 1)
})

test('금리 손익분기: 현재 금리가 r* 보다 낮으면 프로모션 승, 높으면 패', () => {
  const offered = 1_500_000
  const i = promoInput() // 2.9%
  const be = breakEvenRate(i, 'autoFinance', 'cardInstallment', offered, ON)
  const r = be.rate as number
  assert.equal(be.promoWinsAtCurrent, 2.9 < r)
  i.methods.autoFinance.annualRate = r - 0.4
  assert.equal(breakEvenRate(i, 'autoFinance', 'cardInstallment', offered, ON).promoWinsAtCurrent, true)
  i.methods.autoFinance.annualRate = r + 0.4
  assert.equal(breakEvenRate(i, 'autoFinance', 'cardInstallment', offered, ON).promoWinsAtCurrent, false)
})

test('금리 손익분기와 승패 판정이 서로 일치한다', () => {
  const offered = 1_000_000
  for (const rate of [1.5, 2.9, 4, 5.5, 7]) {
    const i = promoInput()
    i.methods.autoFinance.annualRate = rate
    const be = breakEvenRate(i, 'autoFinance', 'cardInstallment', offered, ON)
    const cmp = comparePromo(i, 'autoFinance', 'cardInstallment', offered, ON)!
    if (be.status !== 'ok') continue
    assert.equal(be.promoWinsAtCurrent, cmp.winner === 'promo', `rate=${rate}`)
  }
})

test('할인이 클수록 프로모션이 버틸 수 있는 금리 r* 는 낮아진다', () => {
  const a = breakEvenRate(promoInput(), 'autoFinance', 'cardInstallment', 500_000, ON).rate as number
  const b = breakEvenRate(promoInput(), 'autoFinance', 'cardInstallment', 2_000_000, ON).rate as number
  assert.ok(a > b)
})

test('금리 손익분기: 이자 0%여도 대안이 싸면 promoNeverWins', () => {
  const i = promoInput()
  i.methods.autoFinance.financingFeeAmount = 3_000_000 // 수수료만으로 손해
  const be = breakEvenRate(i, 'autoFinance', 'cash', 0, ON)
  assert.equal(be.status, 'promoNeverWins')
  assert.equal(be.rate, null)
})

test('금리 손익분기: 캐시백이 커서 100%에서도 프로모션이 이기면 promoAlwaysWins', () => {
  const i = promoInput()
  i.methods.cardInstallment = { ...i.methods.cardInstallment, termMonths: 3, annualRate: 0, cashbackRate: 50, cashbackConfirmed: true }
  assert.equal(breakEvenRate(i, 'cardInstallment', 'cash', 0, ON).status, 'promoAlwaysWins')
})

test('금리 손익분기: 견적 확정값은 overridden, 금융 원금 0·같은 방식·차량가 없음은 notApplicable', () => {
  const i = promoInput()
  i.methods.autoFinance.overrideMonthly = 900_000
  assert.equal(breakEvenRate(i, 'autoFinance', 'cash', 0, ON).status, 'overridden')
  const j = promoInput()
  j.methods.autoFinance.downPayment = 40_000_000
  assert.equal(breakEvenRate(j, 'autoFinance', 'cash', 0, ON).status, 'notApplicable')
  assert.equal(breakEvenRate(promoInput(), 'autoFinance', 'autoFinance', 0, ON).status, 'notApplicable')
  assert.equal(breakEvenRate(defaultPurchaseInput(), 'autoFinance', 'cash', 0, ON).status, 'notApplicable')
})
