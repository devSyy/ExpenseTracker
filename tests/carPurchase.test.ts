// 실행: npm test  (Node 22.18+ 의 내장 TypeScript 지원 + node:test — 추가 라이브러리 없음)
// import 에 .ts 확장자를 붙이는 이유: Node 는 확장자 없는 TS import 를 해석하지 못한다. (Vite/Nuxt 번들 경로는 이 파일을 쓰지 않는다)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  calculateAll, calculateMethod, cashbackAmount, defaultPurchaseInput, lowestCostMethod, monthlyPayment, totalInterest,
  type PurchaseInput
} from '../utils/carPurchase.ts'

const near = (a: number, b: number, eps = 0.5) => assert.ok(Math.abs(a - b) <= eps, `${a} !≈ ${b}`)
const ON = { includeUnconfirmed: true }
const OFF = { includeUnconfirmed: false }

function base(): PurchaseInput {
  const i = defaultPurchaseInput()
  i.common.price = 40_000_000
  return i
}

// ── 월 납입액 / 이자 ──
test('원리금균등: 3천만원, 연 6%, 36개월 → 월 912,658.12원 (독립 계산값)', () => {
  near(monthlyPayment(30_000_000, 6, 36), 912_658.12, 0.01)
  near(totalInterest(30_000_000, 6, 36), 912_658.1235 * 36 - 30_000_000, 40)
})

test('금리 0%: 원금 ÷ 개월, 이자 0, NaN/Infinity 없음', () => {
  assert.equal(monthlyPayment(12_000_000, 0, 12), 1_000_000)
  assert.equal(totalInterest(12_000_000, 0, 12), 0)
  assert.ok(Number.isFinite(monthlyPayment(1, 0, 1)))
})

test('원금·개월이 0 이하면 0 (0으로 나누기 방지)', () => {
  assert.equal(monthlyPayment(0, 5, 12), 0)
  assert.equal(monthlyPayment(1_000_000, 5, 0), 0)
  assert.equal(monthlyPayment(-5, 5, 12), 0)
  assert.equal(totalInterest(1_000_000, 5, 0), 0)
})

test('이자는 금리·기간이 늘수록 커진다', () => {
  assert.ok(totalInterest(1e7, 8, 36) > totalInterest(1e7, 4, 36))
  assert.ok(totalInterest(1e7, 5, 60) > totalInterest(1e7, 5, 36))
})

// ── 캐시백 ──
test('캐시백: 요율 계산, 한도 적용, 한도 0은 무제한', () => {
  assert.equal(cashbackAmount(10_000_000, 1, 0), 100_000)
  assert.equal(cashbackAmount(10_000_000, 1, 50_000), 50_000)
  assert.equal(cashbackAmount(10_000_000, 0, 0), 0)
  assert.equal(cashbackAmount(-1, 1, 0), 0)
})

// ── 현금 ──
test('현금: 차량가 − 할인 − 인센티브 + 추가비용', () => {
  const i = base()
  i.common.manufacturerDiscount = { amount: 1_000_000, confirmed: true }
  i.common.inventoryDiscount = { amount: 500_000, confirmed: true }
  i.common.salesIncentive = { amount: 300_000, confirmed: true }
  i.common.additionalCosts = 700_000
  const r = calculateMethod('cash', i, ON)
  assert.equal(r.discountedPrice, 38_500_000)
  assert.equal(r.finalTotal, 40_000_000 - 1_500_000 - 300_000 + 700_000)
  assert.equal(r.diffVsCash, 0)
  assert.ok(r.ready)
})

// ── 카드 일시불 ──
test('카드 일시불: 캐시백은 할인 후 금액 기준, 인센티브는 기준에 안 들어감 (이중 반영 없음)', () => {
  const i = base()
  i.common.manufacturerDiscount = { amount: 2_000_000, confirmed: true }
  i.common.salesIncentive = { amount: 1_000_000, confirmed: true }
  i.methods.cardLump.cashbackRate = 1
  i.methods.cardLump.cashbackConfirmed = true
  i.methods.cardLump.cardFee = 30_000
  const r = calculateMethod('cardLump', i, ON)
  assert.equal(r.cashback, 380_000) // (4천만 − 200만) × 1%
  assert.equal(r.finalTotal, 38_000_000 - 1_000_000 + 30_000 - 380_000)
  assert.equal(r.totalInterest, 0)
  assert.equal(r.financed, 0)
})

// ── 카드 할부 / 오토금융 ──
test('카드 할부: 금융 원금 = 구매 가능 금액 − 선수금, 캐시백은 금융 원금 기준', () => {
  const i = base()
  i.methods.cardInstallment = { ...i.methods.cardInstallment, downPayment: 10_000_000, termMonths: 36, annualRate: 6, cashbackRate: 1, cashbackConfirmed: true }
  const r = calculateMethod('cardInstallment', i, ON)
  assert.equal(r.financed, 30_000_000)
  near(r.monthlyPayment, 912_658.12, 0.01)
  near(r.totalInstallments, r.monthlyPayment * 36, 1e-6)
  assert.equal(r.cashback, 300_000)
  near(r.finalTotal, 40_000_000 + r.totalInterest - 300_000, 1e-6)
})

test('오토금융: 수수료(정액+정률)는 총 수수료에 합산, 캐시백·카드수수료는 무시', () => {
  const i = base()
  i.methods.autoFinance = { ...i.methods.autoFinance, downPayment: 10_000_000, termMonths: 60, annualRate: 5, financingFeeAmount: 100_000, financingFeeRate: 1, cashbackRate: 5, cashbackConfirmed: true, cardFee: 99_999 }
  const r = calculateMethod('autoFinance', i, ON)
  assert.equal(r.financingFee, 100_000 + 300_000)
  assert.equal(r.cardFee, 0)
  assert.equal(r.cashback, 0)
  near(r.finalTotal, 40_000_000 + r.totalInterest + 400_000, 1e-6)
})

test('무이자 할부: 이자 0, 월 납입 = 원금 ÷ 개월', () => {
  const i = base()
  i.methods.cardInstallment.termMonths = 10
  i.methods.cardInstallment.annualRate = 0
  const r = calculateMethod('cardInstallment', i, ON)
  assert.equal(r.monthlyPayment, 4_000_000)
  assert.equal(r.totalInterest, 0)
  assert.equal(r.finalTotal, 40_000_000)
})

test('추가비용은 기본 현금 지출, financeAdditionalCosts 면 금융 대상에 포함', () => {
  const i = base()
  i.common.additionalCosts = 2_000_000
  i.methods.autoFinance.termMonths = 20
  i.methods.autoFinance.annualRate = 0
  assert.equal(calculateMethod('autoFinance', i, ON).financed, 40_000_000)
  i.common.financeAdditionalCosts = true
  assert.equal(calculateMethod('autoFinance', i, ON).financed, 42_000_000)
  // 어느 쪽이든 최종 총비용에는 추가비용이 한 번만 들어간다 (무이자 가정)
  assert.equal(calculateMethod('autoFinance', i, ON).finalTotal, 42_000_000)
})

// ── 금융 견적 확정값 override ──
test('확정 월 납입액만 입력: 이자 = 월×개월 − 원금', () => {
  const i = base()
  i.methods.autoFinance = { ...i.methods.autoFinance, termMonths: 48, annualRate: 5, overrideMonthly: 900_000 }
  const r = calculateMethod('autoFinance', i, ON)
  assert.equal(r.monthlyPayment, 900_000)
  assert.equal(r.totalInterest, 3_200_000) // 900,000 × 48 − 40,000,000
  assert.ok(r.usedOverride)
})

test('확정 총 이자만 입력: 월 납입 = (원금+이자) ÷ 개월', () => {
  const i = base()
  i.methods.autoFinance = { ...i.methods.autoFinance, termMonths: 40, overrideInterest: 4_000_000 }
  const r = calculateMethod('autoFinance', i, ON)
  assert.equal(r.totalInterest, 4_000_000)
  assert.equal(r.monthlyPayment, 1_100_000)
})

test('확정 월 납입액이 원금 상환액에 못 미치면 이자 0 + 경고', () => {
  const i = base()
  i.methods.autoFinance = { ...i.methods.autoFinance, termMonths: 10, overrideMonthly: 1_000_000 }
  const r = calculateMethod('autoFinance', i, ON)
  assert.equal(r.totalInterest, 0)
  assert.ok(r.issues.some((x) => x.level === 'warn' && x.field === 'overrideMonthly'))
})

// ── 확정 vs 미확정 ──
test('미확정 혜택은 includeUnconfirmed=false 에서 0으로 계산된다', () => {
  const i = base()
  i.common.manufacturerDiscount = { amount: 2_000_000, confirmed: false }
  i.common.salesIncentive = { amount: 500_000, confirmed: true }
  i.methods.cardLump.cashbackRate = 1
  i.methods.cardLump.cashbackConfirmed = false
  const est = calculateMethod('cardLump', i, ON)
  const con = calculateMethod('cardLump', i, OFF)
  assert.equal(est.discounts, 2_000_000)
  assert.equal(est.cashback, 380_000) // 할인 후 3,800만 × 1%
  assert.equal(con.discounts, 0)
  assert.equal(con.cashback, 0) // 캐시백도 미확정
  assert.equal(con.incentives, 500_000) // 확정된 인센티브는 그대로
  // 확정만 본 총비용 − 낙관 총비용 = 미확정 혜택에 기댄 금액
  assert.equal(con.finalTotal - est.finalTotal, 2_000_000 + 380_000)
})

test('미확정 캐시백은 확정만 보기에서 0', () => {
  const i = base()
  i.methods.cardLump.cashbackRate = 1
  i.methods.cardLump.cashbackConfirmed = false
  assert.equal(calculateMethod('cardLump', i, OFF).cashback, 0)
  assert.equal(calculateMethod('cardLump', i, ON).cashback, 400_000)
  i.methods.cardLump.cashbackConfirmed = true
  assert.equal(calculateMethod('cardLump', i, OFF).cashback, 400_000)
})

// ── 검증 ──
test('음수 입력은 오류, 그 방식은 ready=false 이고 계산값은 0으로 정화', () => {
  const i = base()
  i.methods.autoFinance.annualRate = -3
  i.methods.autoFinance.financingFeeAmount = -1
  const r = calculateMethod('autoFinance', i, ON)
  assert.equal(r.ready, false)
  assert.ok(r.issues.filter((x) => x.level === 'error').length >= 2)
  assert.ok(Number.isFinite(r.finalTotal))
  const j = base()
  j.common.price = -1
  assert.equal(calculateMethod('cash', j, ON).ready, false)
})

test('선수금이 구매 가능 금액을 넘으면 오류이고 금융 원금은 절대 구매 가능 금액을 넘지 않는다', () => {
  const i = base()
  i.methods.cardInstallment.downPayment = 50_000_000
  const r = calculateMethod('cardInstallment', i, ON)
  assert.ok(r.issues.some((x) => x.level === 'error' && x.field === 'downPayment'))
  assert.equal(r.ready, false)
  assert.equal(r.financed, 0)
  assert.ok(r.financed <= r.eligibleAmount)
})

test('할부 개월 수: 0, 소수, 상한 초과는 오류', () => {
  for (const t of [0, 12.5, 121, -6, NaN]) {
    const i = base()
    i.methods.autoFinance.termMonths = t
    const r = calculateMethod('autoFinance', i, ON)
    assert.ok(r.issues.some((x) => x.field === 'termMonths' && x.level === 'error'), `term=${t}`)
    assert.equal(r.ready, false)
  }
})

test('금리·요율 상한: 100% 초과는 오류, 25% 초과는 경고', () => {
  const i = base()
  i.methods.autoFinance.annualRate = 120
  assert.ok(calculateMethod('autoFinance', i, ON).issues.some((x) => x.field === 'annualRate' && x.level === 'error'))
  i.methods.autoFinance.annualRate = 30
  const r = calculateMethod('autoFinance', i, ON)
  assert.ok(r.issues.some((x) => x.field === 'annualRate' && x.level === 'warn'))
  assert.ok(r.ready)
})

test('할인 합계가 차량가를 넘으면 오류, 할인가는 음수가 되지 않는다', () => {
  const i = base()
  i.common.manufacturerDiscount = { amount: 30_000_000, confirmed: true }
  i.common.inventoryDiscount = { amount: 20_000_000, confirmed: true }
  const r = calculateMethod('cash', i, ON)
  assert.ok(r.issues.some((x) => x.field === 'discounts' && x.level === 'error'))
  assert.equal(r.discountedPrice, 0)
  assert.equal(r.ready, false)
})

test('차량가 미입력: 경고만 있고 모든 방식 ready=false, 최저가 없음', () => {
  const res = calculateAll(defaultPurchaseInput(), ON)
  assert.ok(Object.values(res).every((r) => !r.ready))
  assert.equal(lowestCostMethod(res), null)
})

// ── 비교 ──
test('최저 비용 방식: 무이자 카드 할부 + 캐시백이 이자 있는 금융보다 싸다', () => {
  const i = base()
  i.methods.cardInstallment = { ...i.methods.cardInstallment, termMonths: 12, annualRate: 0, cashbackRate: 0.5, cashbackConfirmed: true }
  i.methods.autoFinance = { ...i.methods.autoFinance, termMonths: 60, annualRate: 5.5 }
  const res = calculateAll(i, ON)
  assert.equal(lowestCostMethod(res), 'cardInstallment')
  assert.equal(res.cardInstallment.diffVsCash, res.cardInstallment.finalTotal - res.cash.finalTotal)
  assert.ok(res.autoFinance.diffVsCash > 0)
})

test('오류가 있는 방식은 더 싸 보여도 최저가 후보에서 제외', () => {
  const i = base()
  i.methods.cardLump.cashbackRate = 3
  i.methods.cardLump.cashbackConfirmed = true
  i.methods.cardLump.cardFee = -10 // 오류
  const res = calculateAll(i, ON)
  assert.equal(res.cardLump.ready, false)
  assert.notEqual(lowestCostMethod(res), 'cardLump')
})

test('입력이 바뀌면 의존 값이 모두 다시 계산된다 (순수 함수)', () => {
  const i = base()
  const a = calculateAll(i, ON)
  i.common.price = 50_000_000
  const b = calculateAll(i, ON)
  assert.equal(b.cash.finalTotal - a.cash.finalTotal, 10_000_000)
  assert.ok(b.autoFinance.totalInterest > a.autoFinance.totalInterest)
})
