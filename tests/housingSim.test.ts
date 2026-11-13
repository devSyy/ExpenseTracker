// 실행: npm test — 시세 시뮬레이션·미래 자산 시뮬레이션 (설계 §4-6, §4-7, §6-5~6-8)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  balanceAt, loanPath, priceAfterMonths, priceTable, ratePath, recentHoldingCost, scenarioPath,
  segmentsError, simulateFuture, type FutureInput
} from '../utils/housingSim.ts'
import { defaultHousingState, defaultScenarios, type HousingState } from '../utils/housingData.ts'
import type { Loan } from '../composables/useLoans.ts'

const TODAY = '2026-11-13'
const near = (a: number, b: number, eps = 1) => assert.ok(Math.abs(a - b) <= eps, `${a} !≈ ${b}`)
const loan = (over: Partial<Loan> = {}): Loan => ({
  id: 'l1', type: '주택담보대출', institution: 'A은행', product: '주담대', balance: 383_000_000, limit: 0,
  rate: 4, repaymentMethod: '원리금균등', maturityDate: '2054-03-15', monthlyPayment: 0, status: '정상', note: '',
  originalAmount: 400_000_000, startDate: '2024-03-15', firstPayDate: '2024-04-15', payDay: 15, houseId: 'h1', ...over
})
const input = (over: Partial<FutureInput> = {}): FutureInput => ({
  price0: 950_000_000, path: ratePath(3), years: 10, sellCostPct: 0.5, sellCostAmount: null,
  capitalGainsTax: null, holdingCostYear: null, pastHoldingCost: 0, acqTotal: 826_400_000, ...over
})

test('시세: 8억 연 3% 복리 — 5년 927,419,259 · 10년 1,075,133,103 (부록 A)', () => {
  near(priceAfterMonths(800_000_000, 60, ratePath(3)), 927_419_259)
  near(priceAfterMonths(800_000_000, 120, ratePath(3)), 1_075_133_103)
  near(priceAfterMonths(800_000_000, 6, ratePath(3)), 800_000_000 * Math.sqrt(1.03), 1e-6)
  assert.equal(priceAfterMonths(800_000_000, 0, ratePath(3)), 800_000_000)
})

test('구간별 상승률: 구간 값 적용, 빈 해는 직전 구간 값을 이어 씀', () => {
  const p = ratePath(3, [{ from: 1, to: 3, rate: -1 }, { from: 4, to: 5, rate: 2 }])
  near(priceAfterMonths(1e9, 60, p), 1e9 * 0.99 ** 3 * 1.02 ** 2, 1e-3)
  assert.equal(p.rateOf(6), 2)
  assert.deepEqual(p.filledYears(7), [6, 7])
  const gap = ratePath(3, [{ from: 3, to: 4, rate: 5 }])
  assert.equal(gap.rateOf(1), 3) // 첫 구간 전은 기본 상승률
  assert.equal(gap.rateOf(9), 5)
})

test('구간 검증: 겹침·범위', () => {
  assert.equal(segmentsError([{ from: 1, to: 3, rate: 1 }, { from: 4, to: 6, rate: 2 }]), null)
  assert.ok(segmentsError([{ from: 1, to: 4, rate: 1 }, { from: 4, to: 6, rate: 2 }])!.includes('겹쳐요'))
  assert.ok(segmentsError([{ from: 5, to: 3, rate: 1 }]))
  assert.ok(segmentsError([{ from: 1, to: 41, rate: 1 }]))
})

test('시세 표: 5개 시나리오 × 6개 기간, 직접 입력은 구간이 있으면 상승률 칸 비움', () => {
  const sc = { ...defaultScenarios(), segments: [{ from: 1, to: 5, rate: 4 }] }
  const t = priceTable(800_000_000, sc)
  assert.deepEqual(t.map((r) => r.key), ['drop', 'conservative', 'neutral', 'optimistic', 'custom'])
  assert.equal(t[2].values.length, 6)
  near(t[2].values[2].price, 927_419_259) // 중립 3% 5년
  assert.equal(t[4].rate, null)
  near(t[4].values[2].price, 800_000_000 * 1.04 ** 5, 1e-3)
  assert.ok(t[0].values[0].change < 0)
  assert.equal(scenarioPath(defaultScenarios(), 'custom').rateOf(1), 3)
})

test('대출 경로: 오늘 잔액은 스케줄 잔액, 추가 상환하면 잔액·이자가 줄고 일찍 끝남', () => {
  const st = defaultHousingState()
  const base = loanPath(loan(), st, TODAY, TODAY)
  assert.equal(base.error, null)
  assert.equal(base.fromStart, true)
  assert.equal(base.balanceToday, base.result.rows[30].closing) // 31회차(2026-10-15) 후
  const more = loanPath(loan(), st, TODAY, TODAY, 1_000_000)
  assert.equal(more.balanceToday, base.balanceToday) // 오늘까지는 같다
  assert.ok(more.result.rows.length < base.result.rows.length)
  assert.ok(more.result.totalInterest < base.result.totalInterest)
  assert.equal(more.result.rows[30].extra, 0)
  assert.equal(more.result.rows[31].extra, 1_000_000)
})

test('추가 상환 수수료: 면제일 전만, 면제일이 없으면 반영 안 하고 안내', () => {
  const st = defaultHousingState()
  const withFee = loanPath(loan({ prepayFeePct: 1.2, prepayFeeUntil: '2027-03-15' }), st, TODAY, TODAY, 1_000_000)
  assert.equal(withFee.result.rows[31].fee, 12_000)
  assert.equal(withFee.result.rows.find((r) => r.date > '2027-03-15')!.fee, 0)
  const noUntil = loanPath(loan({ prepayFeePct: 1.2 }), st, TODAY, TODAY, 1_000_000)
  assert.equal(noUntil.result.totalFee, 0)
  assert.ok(noUntil.notes.some((n) => n.includes('면제일')))
})

test('미래 자산: 10년 뒤 시세·잔액·순자산·확보 금액, 실질 손익 항등식', () => {
  const st = defaultHousingState()
  const p = loanPath(loan(), st, TODAY, TODAY)
  const r = simulateFuture([p], input({ capitalGainsTax: 10_000_000, holdingCostYear: 3_600_000, pastHoldingCost: 1_000_000 }), TODAY)
  assert.equal(r.horizon, '2036-11-13')
  near(r.price, 950_000_000 * 1.03 ** 10, 1e-3)
  assert.equal(r.balance, balanceAt(p.result, p.balanceToday, '2036-11-13'))
  assert.equal(r.principalRepaid, r.balanceToday - r.balance)
  assert.equal(r.equity, r.price - r.balance)
  near(r.sellCost, r.price * 0.005, 1e-6)
  near(r.netCash, r.price - r.balance - r.sellCost - 10_000_000, 1e-6)
  // 실질 손익 = 매도 순수령 − 취득원가 − Σ이자(매입~T) − Σ보유비용 − Σ수수료
  const interestAll = p.result.rows.filter((x) => x.date <= '2036-11-13').reduce((s, x) => s + x.interest, 0)
  assert.equal(r.realPLParts.interest, interestAll)
  assert.equal(r.realPLParts.holding, 1_000_000 + 36_000_000)
  near(r.realPL, r.price - r.sellCost - 10_000_000 - 826_400_000 - interestAll - 37_000_000, 1e-6)
  assert.equal(r.series.length, 121)
  assert.equal(r.series[0].balance, r.balanceToday)
  assert.deepEqual(r.missing, [])
})

test('미입력 표시: 양도세·보유비용, 잔액부터 계산하는 대출은 지난 이자 미포함', () => {
  const p = loanPath(loan({ originalAmount: undefined, startDate: undefined, firstPayDate: undefined, balanceAsOf: TODAY }), defaultHousingState(), TODAY, TODAY)
  const r = simulateFuture([p], input(), TODAY)
  assert.deepEqual(r.missing, ['양도세 미반영', '보유비용 미입력', '지난 이자 일부 미포함(최초 대출 금액·실행일 없음)'])
  assert.equal(r.tax, 0)
})

test('손익분기: 이미 이익이면 0, 상승 0%이고 시세 < 원가면 없음, 하락하면 다시 손실(relapse)', () => {
  const noLoan = simulateFuture([], input({ price0: 900_000_000, acqTotal: 800_000_000, path: ratePath(0) }), TODAY)
  assert.equal(noLoan.breakEvenMonth, 0)
  assert.equal(noLoan.relapse, false)
  const never = simulateFuture([], input({ price0: 700_000_000, acqTotal: 800_000_000, path: ratePath(0) }), TODAY)
  assert.equal(never.breakEvenMonth, null)
  const later = simulateFuture([], input({ price0: 800_000_000, acqTotal: 840_000_000, path: ratePath(3) }), TODAY)
  assert.ok(later.breakEvenMonth! > 12 && later.breakEvenMonth! < 36)
  const drop = simulateFuture([], input({ price0: 900_000_000, acqTotal: 850_000_000, path: ratePath(-2) }), TODAY)
  assert.equal(drop.breakEvenMonth, 0)
  assert.equal(drop.relapse, true)
})

test('최근 12개월 보유비용: 기록 합, 없으면 null', () => {
  const st: HousingState = { ...defaultHousingState(), costs: [
    { id: 'a', houseId: 'h1', date: '2026-07-01', kind: '재산세', amount: 1_200_000 },
    { id: 'b', houseId: 'h1', date: '2025-10-01', kind: '관리비', amount: 300_000 },
    { id: 'c', houseId: 'h2', date: '2026-07-01', kind: '재산세', amount: 9 }
  ] }
  assert.equal(recentHoldingCost(st, 'h1', TODAY), 1_200_000)
  assert.equal(recentHoldingCost(st, 'h3', TODAY), null)
})
