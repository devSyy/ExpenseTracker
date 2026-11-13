// 실행: npm test — 매도 손익·손익분기(설계 §4-11, §4-12, §6-6, §6-7)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { breakEven, holdingTable, sellAt, type SellContext } from '../utils/housingSell.ts'
import { defaultHousingState, houseSummary, type House, type HousingState } from '../utils/housingData.ts'
import { houseLoanPaths, loanPath, pathBalanceAt, ratePath, simulateFuture } from '../utils/housingSim.ts'
import type { Loan } from '../composables/useLoans.ts'

const TODAY = '2026-11-13'
const near = (a: number, b: number, eps: number) => assert.ok(Math.abs(a - b) <= eps, `${a} !≈ ${b}`)
const house: House = {
  id: 'h1', name: '우리집', kind: '아파트', purchasePrice: 800_000_000, purchaseDate: '2024-03-15',
  acqTax: 26_400_000, brokerFee: 4_000_000, otherAcqCost: null, holdYears: 10, residence: '실거주', homeCount: 1
}
const loan: Loan = {
  id: 'l1', type: '주택담보대출', institution: 'A은행', product: '주담대', balance: 383_000_000, limit: 0,
  rate: 4, repaymentMethod: '원리금균등', maturityDate: '2054-03-15', monthlyPayment: 0, status: '정상', note: '',
  originalAmount: 400_000_000, startDate: '2024-03-15', firstPayDate: '2024-04-15', payDay: 15, houseId: 'h1'
}
const state: HousingState = {
  ...defaultHousingState(), houses: [house],
  prices: [{ id: 'p', houseId: 'h1', date: '2026-10-01', price: 950_000_000, source: 'quote' }],
  costs: [{ id: 'c', houseId: 'h1', date: '2025-07-31', kind: '재산세', amount: 1_500_000 }]
}
const ctx = (over: Partial<SellContext> = {}, loans: Loan[] = [loan], st = state): SellContext => ({
  summary: houseSummary(house, st.prices, loans, TODAY),
  paths: loans.map((l) => loanPath(l, st, TODAY, TODAY)),
  state: st, today: TODAY, path: ratePath(3), sellCostPct: 0.5, sellCostAmount: null, tax: null, otherCost: 0, holdingYear: 3_600_000,
  ...over
})

test('① 확보 금액과 ② 실질 손익 — 내가 넣은 돈 = (취득원가 − 최초 대출) + 갚은 원금 + 이자 + 보유비 + 수수료', () => {
  const p = sellAt(ctx({ tax: 20_000_000, otherCost: 1_000_000 }), '2034-03-15')
  const acq = 830_400_000
  near(p.netCash, p.price - p.balance - p.sellCost - 20_000_000 - 1_000_000, 1e-6)
  near(p.realPL, p.price - p.sellCost - 20_000_000 - 1_000_000 - acq - p.interest - p.holding - p.fees, 1e-6)
  near(p.invested, (acq - 400_000_000) + (400_000_000 - p.balance) + p.interest + p.holding + p.fees, 1e-3)
  near(p.realPL, p.netCash - p.invested, 1e-6)
  assert.equal(p.projectedPrice, true)
  assert.equal(p.heldMonths, 120)
  assert.ok(p.interestEstimated > 0 && p.interestProjected > 0 && p.interestActual === 0)
  near(p.simpleReturn!, (p.realPL / p.invested) * 100, 1e-9)
})

test('미래 매도가는 오늘 시세 × 복리 — 미래 자산 시뮬레이션과 같은 손익', () => {
  const c = ctx()
  const p = sellAt(c, '2036-11-13')
  near(p.price, 950_000_000 * 1.03 ** 10, 50_000)
  const f = simulateFuture(c.paths, {
    price0: 950_000_000, path: ratePath(3), years: 10, sellCostPct: 0.5, sellCostAmount: null, capitalGainsTax: null,
    holdingCostYear: 3_600_000, pastHoldingCost: 1_500_000, acqTotal: 830_400_000
  }, TODAY)
  near(p.realPL, f.realPL, 100_000)
  near(p.netCash, f.netCash, 100_000)
})

test('지난 날짜는 시세 이력, 직접 입력 매도가·잔액 우선', () => {
  const past = sellAt(ctx(), '2025-12-31')
  assert.equal(past.price, 800_000_000)
  assert.equal(past.projectedPrice, false)
  const manual = sellAt(ctx(), '2030-01-01', 1_000_000_000, 300_000_000)
  assert.equal(manual.price, 1_000_000_000)
  assert.equal(manual.balance, 300_000_000)
  assert.equal(manual.projectedPrice, false)
})

test('손익분기 필요 매도가로 팔면 실질 손익 0', () => {
  const c = ctx({ tax: 5_000_000 })
  const p = sellAt(c, '2032-03-15')
  near(sellAt(c, '2032-03-15', p.requiredPrice).realPL, 0, 1e-3)
  const fixed = ctx({ sellCostAmount: 7_000_000 })
  const q = sellAt(fixed, '2032-03-15')
  near(sellAt(fixed, '2032-03-15', q.requiredPrice).realPL, 0, 1e-3)
})

test('손익분기 시점: 대출 없이 시세 이력만 — 시세가 원가를 넘은 첫 달', () => {
  const st: HousingState = { ...state, costs: [] }
  const b = breakEven(ctx({ holdingYear: null, path: ratePath(0) }, [], st))
  assert.equal(b.date, '2026-10-15') // 2026-10-01 시세 9.5억 반영 후 첫 월 단위 점
  assert.equal(b.heldMonths, 31)
  assert.equal(b.relapse, false)
})

test('손익분기: 하락 시나리오면 다시 손실(relapse), 너무 비싸면 40년 내 없음', () => {
  const st: HousingState = { ...state, costs: [] }
  const drop = breakEven(ctx({ holdingYear: null, path: ratePath(-3) }, [], st))
  assert.ok(drop.date)
  assert.equal(drop.relapse, true)
  // 시세(8.2억)가 취득원가(8.304억)보다 낮고 상승률 0% → 40년 안에 본전이 되지 않는다(E-16)
  const low: HousingState = { ...state, prices: [{ id: 'p', houseId: 'h1', date: '2026-10-01', price: 820_000_000, source: 'quote' }] }
  const never = breakEven(ctx({ holdingYear: 5_000_000, path: ratePath(0) }, [loan], low))
  assert.equal(never.date, null)
})

test('대환한 이전 대출의 지난 이자도 손익에 들어가고, 대환일 뒤 잔액은 새 대출만', () => {
  const old: Loan = { ...loan, status: '만기', balance: 0, balanceAsOf: '2026-11-01' }
  const fresh: Loan = {
    ...loan, id: 'l2', balance: 380_000_000, originalAmount: 380_000_000, startDate: '2026-11-01', firstPayDate: '2026-12-01', payDay: 1,
    rate: 3.5, maturityDate: '2056-11-01', refinancedFrom: 'l1', balanceAsOf: '2026-11-01'
  }
  const st: HousingState = { ...state, loanEvents: [{ id: 'rf', loanId: 'l1', date: '2026-11-01', kind: 'refinance', newLoanId: 'l2' }] }
  const paths = houseLoanPaths([old, fresh], 'h1', st, TODAY, TODAY)
  assert.equal(paths.length, 2)
  assert.equal(paths[0].closedOn, '2026-11-01')
  assert.equal(paths[0].result.lastDate, '2026-10-15') // 대환일까지의 회차만
  const c = ctx({}, [old, fresh], st)
  c.paths = paths
  const p = sellAt(c, '2030-01-01')
  // 이전 대출 이자(2024-04 ~ 2026-10, 31회차) 포함
  const oldInterest = paths[0].result.rows.reduce((s, r) => s + r.interest, 0)
  assert.ok(oldInterest > 40_000_000)
  assert.ok(p.interestEstimated >= oldInterest)
  assert.equal(p.balance, pathBalanceAt(paths[1], '2030-01-01'))
  assert.equal(pathBalanceAt(paths[0], '2026-12-01'), 0)
  assert.ok(pathBalanceAt(paths[0], '2026-06-01') > 0)
})

test('보유 기간별 표: 1~20년, 필요 상승률(오늘 기준은 미래 시점만)', () => {
  const rows = holdingTable(ctx())
  assert.equal(rows.length, 20)
  assert.equal(rows[0].years, 1)
  assert.equal(rows[0].date, '2025-03-15')
  assert.equal(rows[0].needFromNow, null)
  assert.ok(rows[9].needFromNow !== null)
  const r10 = rows[9]
  near(r10.needFromPurchase!, (Math.pow(r10.requiredPrice / 800_000_000, 1 / 10) - 1) * 100, 1e-9)
  assert.ok(rows[19].realPL > rows[9].realPL)
})
