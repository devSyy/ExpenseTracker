// 실행: npm test — 주택 대시보드 계산(카드 8개·그래프 데이터)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildOverview } from '../utils/housingOverview.ts'
import { defaultHousingState, houseSummary, type House, type HousingState } from '../utils/housingData.ts'
import { loanPath, simulateFuture, scenarioPath } from '../utils/housingSim.ts'
import type { Loan } from '../composables/useLoans.ts'

const TODAY = '2026-11-13'
const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} !≈ ${b}`)
const house: House = {
  id: 'h1', name: '우리집', kind: '아파트', purchasePrice: 800_000_000, purchaseDate: '2024-03-01',
  acqTax: 26_400_000, brokerFee: null, otherAcqCost: null, holdYears: 10, residence: '실거주', homeCount: 1
}
const loan = (over: Partial<Loan> = {}): Loan => ({
  id: 'l1', type: '주택담보대출', institution: 'A은행', product: '주담대', balance: 383_000_000, limit: 0,
  rate: 4, repaymentMethod: '원리금균등', maturityDate: '2054-03-15', monthlyPayment: 0, status: '정상', note: '',
  originalAmount: 400_000_000, startDate: '2024-03-15', firstPayDate: '2024-04-15', payDay: 15, houseId: 'h1', ...over
})
const state: HousingState = { ...defaultHousingState(), houses: [house], prices: [{ id: 'p', houseId: 'h1', date: '2026-10-01', price: 950_000_000, source: 'quote' }] }
const build = (loans: Loan[], st = state, years = 10) =>
  buildOverview({ summaries: st.houses.map((h) => houseSummary(h, st.prices, loans, TODAY)), state: st, loans, baseDate: TODAY, today: TODAY, years })

test('카드: 시세·매입·잔액(입력값)·순자산·가중금리·갚은 원금·오늘 팔면', () => {
  const o = build([loan(), loan({ id: 'l2', balance: 100_000_000, rate: 6, originalAmount: 120_000_000 }), loan({ id: 'x', houseId: 'h9' })])
  assert.equal(o.houseCount, 1)
  assert.equal(o.price, 950_000_000)
  assert.equal(o.purchase, 800_000_000)
  assert.equal(o.acqTotal, 826_400_000)
  assert.equal(o.acqMissing, true)
  assert.equal(o.loanCount, 2)
  assert.equal(o.balance, 483_000_000)
  near(o.weightedRate!, (383 * 4 + 100 * 6) / 483)
  assert.equal(o.equity, 467_000_000)
  assert.equal(o.priceGain, 150_000_000)
  assert.equal(o.principalRepaid, 17_000_000 + 20_000_000)
  near(o.cashIfSoldToday, 950_000_000 * 0.995 - 483_000_000)
})

test('이번 달 상환·지금까지 낸 이자(추정 40,410,542원 — 대출 탭과 같은 값)', () => {
  const o = build([loan()])
  assert.deepEqual(o.thisMonth, { principal: 638_958, interest: 1_270_703, total: 1_909_661, count: 1 })
  assert.equal(o.interestPaid.actual, 0)
  assert.equal(o.interestPaid.estimated, 40_410_542)
  assert.equal(o.interestPaid.partial, false)
})

test('최초 대출금이 없는 대출이 있으면 갚은 원금은 null, 지난 이자는 일부만(partial)', () => {
  const o = build([loan({ originalAmount: undefined, startDate: undefined, firstPayDate: undefined, balanceAsOf: TODAY })])
  assert.equal(o.principalRepaid, null)
  assert.equal(o.interestPaid.partial, true)
})

test('미래(중립): 주택별 시뮬레이션 합과 같다', () => {
  const o = build([loan()])
  const p = loanPath(loan(), state, TODAY, TODAY, 0, state.assumptions)
  const r = simulateFuture([p], {
    price0: 950_000_000, path: scenarioPath(state.scenarios, 'neutral'), years: 10, sellCostPct: 0.5, sellCostAmount: null,
    capitalGainsTax: null, holdingCostYear: null, pastHoldingCost: 0, acqTotal: 826_400_000
  }, TODAY)
  assert.equal(o.future.horizon, '2036-11-13')
  near(o.future.equity, r.equity)
  near(o.future.netCash, r.netCash)
  assert.ok(o.future.missing.includes('양도세 미반영'))
})

test('타임라인: 매입월~예측 끝, 오늘 기준으로 실제/예상이 나뉘고 오늘 칸은 둘 다 있다', () => {
  const o = build([loan()])
  const t = o.timeline
  assert.equal(t.labels[0], '2024-03')
  assert.equal(t.labels[t.labels.length - 1], '2036-11')
  assert.equal(t.labels[t.todayIndex], '2026-11')
  assert.equal(t.priceActual[0], 800_000_000)          // 3월 말: 매입가
  assert.equal(t.balanceActual[0], 400_000_000)        // 3/15 실행, 첫 상환 전
  assert.equal(t.priceActual[t.todayIndex], 950_000_000)
  assert.equal(t.priceProjected[t.todayIndex], 950_000_000)
  near(t.balanceProjected[t.todayIndex], t.balanceActual[t.todayIndex])
  assert.ok(Number.isNaN(t.priceProjected[0]) && Number.isNaN(t.priceActual[t.todayIndex + 1]))
  assert.ok(t.equityLow[t.labels.length - 1] < t.equity[t.labels.length - 1])
  assert.ok(t.equityHigh[t.labels.length - 1] > t.equity[t.labels.length - 1])
})

test('연도별 원금·이자 합 = 스케줄 합, 앞으로 12개월은 다음 달부터', () => {
  const o = build([loan()])
  const p = loanPath(loan(), state, TODAY, TODAY, 0, state.assumptions)
  assert.equal(o.years.reduce((s, y) => s + y.interest, 0), p.result.totalInterest)
  assert.equal(o.years[0].projected, false)
  assert.equal(o.years.find((y) => y.year === 2026)!.projected, true)
  assert.equal(o.next12.length, 12)
  assert.equal(o.next12[0].ym, '2026-12')
  const dec = p.result.rows.find((r) => r.date === '2026-12-15')!
  assert.equal(o.next12[0].principal + o.next12[0].interest, dec.payment)
  assert.equal(o.next12[0].holding, 0)
})

test('주택 없음·대출 없음', () => {
  const empty = build([], { ...defaultHousingState() })
  assert.equal(empty.houseCount, 0)
  assert.equal(empty.price, 0)
  const noLoan = build([])
  assert.equal(noLoan.balance, 0)
  assert.equal(noLoan.equity, 950_000_000)
  assert.equal(noLoan.thisMonth.count, 0)
})
