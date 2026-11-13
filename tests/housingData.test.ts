// 실행: npm test — 주택 데이터 모델(검증·복구·모델 계산)과 대출 → 상환 엔진 변환
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  HOUSING_KEY, acquisitionCost, annualizedGrowth, houseSummary, currentPrice, defaultHousingState, installmentsUntil, loanRecords, loanToAmort,
  nextDueAfter, normalizeHousingState, priceHistoryRows, type House, type HousingState, type LoanSchedulePlan
} from '../utils/housingData.ts'
import { buildSchedule } from '../utils/amortization.ts'
import { formatEokMan } from '../utils/format.ts'
import { MENU_DEFS } from '../utils/menus.ts'
import { APP_STORAGE_KEYS } from '../utils/storage.ts'
import { configFor, isSyncedKey, keyLabel } from '../utils/syncSchema.ts'
import type { Loan } from '../composables/useLoans.ts'

const house = (over: Partial<House> = {}): House => ({
  id: 'h1', name: '우리집', kind: '아파트', purchasePrice: 800_000_000, purchaseDate: '2024-03-15',
  acqTax: null, brokerFee: null, otherAcqCost: null, holdYears: null, residence: null, homeCount: null, ...over
})

const loan = (over: Partial<Loan> = {}): Loan => ({
  id: 'l1', type: '주택담보대출', institution: 'A은행', product: '주담대', balance: 400_000_000, limit: 0,
  rate: 4, repaymentMethod: '원리금균등', maturityDate: '2054-04-15', monthlyPayment: 0, status: '정상', note: '', ...over
})

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} !≈ ${b}`)
const isPlan =(x: ReturnType<typeof loanToAmort>): x is LoanSchedulePlan => !('error' in x)

// ── 저장 키 등록 ──
test('housing:state:v1은 백업 대상이고 doc 단위로 동기화된다', () => {
  assert.ok((APP_STORAGE_KEYS as readonly string[]).includes(HOUSING_KEY))
  assert.ok(isSyncedKey(HOUSING_KEY))
  assert.equal(configFor(HOUSING_KEY).mode, 'doc')
  assert.equal(keyLabel(HOUSING_KEY), '주택')
})

// ── 정규화 ──
test('기본 상태는 주택 없이 시작하고 시나리오 기본값을 갖는다', () => {
  const d = defaultHousingState()
  assert.deepEqual(d.houses, [])
  assert.deepEqual([d.scenarios.drop, d.scenarios.conservative, d.scenarios.neutral, d.scenarios.optimistic], [-2, 1, 3, 5])
  assert.equal(d.assumptions.sellCostPct, 0.5)
  assert.equal(d.assumptions.investTaxPct, 15.4)
})

test('객체가 아니면 null(→ 기본값), 빈 객체는 기본값으로 채운다', () => {
  assert.equal(normalizeHousingState(null), null)
  assert.equal(normalizeHousingState([1, 2]), null)
  assert.equal(normalizeHousingState('x'), null)
  assert.deepEqual(normalizeHousingState({}), defaultHousingState())
})

test('정규화는 멱등이고 JSON 왕복(동기화·백업)해도 같다', () => {
  const s: HousingState = {
    ...defaultHousingState(),
    houses: [house({ acqTax: 18_000_000, brokerFee: 0, address: '서울', memberId: 'm1', soldAt: null })],
    prices: [{ id: 'p1', houseId: 'h1', date: '2025-06-30', price: 850_000_000, source: 'trade' }],
    costs: [{ id: 'c1', houseId: 'h1', date: '2025-07-31', kind: '재산세', amount: 1_200_000, txId: 't9' }],
    loanEvents: [
      { id: 'e1', loanId: 'l1', date: '2025-01-01', kind: 'rateChange', rate: 4.5 },
      { id: 'e2', loanId: 'l1', date: '2026-01-01', kind: 'prepay', amount: 10_000_000, mode: 'reduce', feePct: 1.2, planned: true }
    ],
    payments: [{ id: 'y1', loanId: 'l1', date: '2024-05-15', seq: 1, principal: 576_328, interest: 1_333_333 }],
    txSplits: { t1: { loanId: 'l1', principal: 576_328, interest: 1_333_333 } }
  }
  const once = normalizeHousingState(JSON.parse(JSON.stringify(s)))!
  const twice = normalizeHousingState(JSON.parse(JSON.stringify(once)))!
  assert.deepEqual(JSON.parse(JSON.stringify(twice)), JSON.parse(JSON.stringify(once)))
  assert.equal(once.houses[0].acqTax, 18_000_000)
  assert.equal(once.houses[0].brokerFee, 0) // 0은 입력값 — null(미입력)과 구분
  assert.equal(once.houses[0].otherAcqCost, null)
  assert.equal(once.loanEvents.length, 2)
  assert.equal(once.payments[0].seq, 1)
})

test('손상된 항목만 버리고 나머지는 살린다', () => {
  const s = normalizeHousingState({
    houses: [house(), { id: 'bad' }, house({ id: 'h2', purchaseDate: '2024-13-01' }), house({ id: 'h3', purchasePrice: -1 }), house({ id: 'h4', purchaseDate: '2026-02-30' })],
    prices: [
      { id: 'p1', houseId: 'h1', date: '2025-01-01', price: 1, source: 'trade' },
      { id: 'p2', houseId: 'ghost', date: '2025-01-01', price: 1 },            // 없는 주택
      { id: 'p3', houseId: 'h1', date: '2025-01-01', price: 'x' },
      { id: 'p4', houseId: 'h1', date: '2025-02-01', price: 2, source: '???' } // 출처 모름 → manual
    ],
    loanEvents: [
      { id: 'e1', loanId: 'l1', date: '2025-01-01', kind: 'rateChange', rate: -1 },
      { id: 'e2', loanId: 'l1', date: '2025-01-01', kind: 'teleport' },
      { id: 'e3', loanId: 'l1', date: '2025-01-01', kind: 'methodChange', method: '원금균등' },
      { id: 'e4', loanId: 'l1', date: '2025-01-01', kind: 'prepay', amount: 0, mode: 'shorten' }
    ],
    payments: [{ id: 'y1', loanId: 'l1', date: '2025-01-01', seq: 0, principal: 1, interest: 1 }],
    txSplits: { a: { loanId: 'l1', principal: 1, interest: 2 }, b: { principal: 1 } },
    scenarios: { drop: -99, neutral: 2.5, segments: [{ from: 4, to: 5, rate: 2 }, { from: 1, to: 3, rate: -1 }, { from: 3, to: 1, rate: 9 }] },
    assumptions: { sellCostPct: 'x', rounding: 'none' }
  })!
  assert.deepEqual(s.houses.map((h) => h.id), ['h1'])
  assert.deepEqual(s.prices.map((p) => [p.id, p.source]), [['p1', 'trade'], ['p4', 'manual']])
  assert.deepEqual(s.loanEvents.map((e) => e.id), ['e3'])
  assert.deepEqual(s.payments, [])
  assert.deepEqual(Object.keys(s.txSplits), ['a'])
  assert.equal(s.scenarios.drop, -2)
  assert.equal(s.scenarios.neutral, 2.5)
  assert.deepEqual(s.scenarios.segments, [{ from: 1, to: 3, rate: -1 }, { from: 4, to: 5, rate: 2 }])
  assert.equal(s.assumptions.sellCostPct, 0.5)
  assert.equal(s.assumptions.rounding, 'none')
})

test('같은 id가 겹치면 마지막 항목만 남는다', () => {
  const s = normalizeHousingState({ houses: [house({ name: 'A' }), house({ name: 'B' })] })!
  assert.equal(s.houses.length, 1)
  assert.equal(s.houses[0].name, 'B')
})

// ── 모델 계산 ──
test('실제 취득원가 = 매입가 + 취득세 + 중개수수료 + 기타, 미입력 항목을 알려 준다', () => {
  assert.deepEqual(acquisitionCost(house()), { total: 800_000_000, missing: ['취득세', '중개수수료'] })
  assert.deepEqual(
    acquisitionCost(house({ acqTax: 18_000_000, brokerFee: 3_200_000, otherAcqCost: 1_000_000 })),
    { total: 822_200_000, missing: [] }
  )
})

test('시세 이력: 매입가가 첫 행, 직전·매입가 대비 증감, 현재 시세는 가장 최근 값', () => {
  const h = house()
  const prices = [
    { id: 'b', houseId: 'h1', date: '2026-06-30', price: 880_000_000, source: 'quote' as const },
    { id: 'a', houseId: 'h1', date: '2025-06-30', price: 760_000_000, source: 'trade' as const },
    { id: 'z', houseId: 'h2', date: '2026-01-01', price: 1, source: 'trade' as const }
  ]
  const rows = priceHistoryRows(h, prices)
  assert.deepEqual(rows.map((r) => r.source), ['purchase', 'trade', 'quote'])
  assert.equal(rows[0].delta, null)
  assert.equal(rows[1].delta, -40_000_000)
  near(rows[1].deltaPct!, -5)
  assert.equal(rows[2].fromPurchase, 80_000_000)
  near(rows[2].fromPurchasePct!, 10)
  assert.deepEqual(currentPrice(h, prices), { price: 880_000_000, date: '2026-06-30', source: 'quote', fallback: false })
  assert.equal(currentPrice(h, prices, '2025-12-31').price, 760_000_000)
})

test('시세를 입력하지 않았으면 매입가를 현재 시세로 쓰고 fallback 표시', () => {
  const c = currentPrice(house(), [])
  assert.equal(c.price, 800_000_000)
  assert.equal(c.fallback, true)
})

// ── 대출 → 상환 엔진 ──
test('상환일 계산: 기준일 다음 상환일, 회차 수', () => {
  assert.equal(nextDueAfter('2026-11-13', 15), '2026-11-15')
  assert.equal(nextDueAfter('2026-11-15', 15), '2026-12-15')
  assert.equal(nextDueAfter('2026-01-31', 31), '2026-02-28')
  assert.equal(nextDueAfter('2026-02-10', 31), '2026-02-28')
  assert.equal(installmentsUntil('2024-04-15', '2054-03-15'), 360)
  assert.equal(installmentsUntil('2026-12-15', '2026-11-15'), 0)
})

test('최초 대출금·실행일이 있으면 실행일부터 전체 일정(fromStart) — 기준 예시와 같은 결과', () => {
  const p = loanToAmort(loan({ originalAmount: 400_000_000, startDate: '2024-03-15', payDay: 15, maturityDate: '2054-03-15' }), '2026-11-13', { rounding: 'none', interestRound: 'floor' })
  assert.ok(isPlan(p))
  assert.equal(p.mode, 'fromStart')
  assert.equal(p.loan.firstPayDate, '2024-04-15')
  assert.equal(p.loan.termMonths, 360)
  const r = buildSchedule(p.loan)
  assert.ok(Math.abs(r.totalInterest - 287_478_025) <= 1)
  assert.equal(r.lastDate, '2054-03-15')
})

test('정보가 부족하면 현재 잔액부터 남은 일정(fromBalance) + 안내, 은행 고지액 사용', () => {
  const p = loanToAmort(loan({ balanceAsOf: '2026-11-01', payDay: 15, monthlyPayment: 1_909_661 }), '2024-06-30')
  assert.ok(isPlan(p))
  assert.equal(p.mode, 'fromBalance')
  assert.equal(p.loan.startDate, '2026-11-01')
  assert.equal(p.loan.firstPayDate, '2026-11-15')
  assert.equal(p.loan.termMonths, installmentsUntil('2026-11-15', '2054-04-15'))
  assert.equal(p.loan.quotedPayment, 1_909_661)
  assert.ok(p.notes.length > 0)
  // 잔액 기준일이 없으면 대출 메뉴 기준일
  const q = loanToAmort(loan(), '2026-10-31')
  assert.ok(isPlan(q) && q.loan.startDate === '2026-10-31')
})

test('fromBalance: 실행일이 있으면 남은 거치 회차만 반영', () => {
  const p = loanToAmort(loan({ startDate: '2026-05-15', graceMonths: 12, payDay: 15, balanceAsOf: '2026-11-13' }), '2026-11-13')
  assert.ok(isPlan(p))
  // 거치 마지막 상환일 2027-05-15, 다음 상환일 2026-11-15 → 7회차 남음
  assert.equal(p.loan.graceMonths, 7)
  assert.equal(p.loan.quotedPayment, null)
})

test('일정을 만들 수 없는 대출은 이유를 돌려준다', () => {
  assert.ok('error' in loanToAmort(loan({ repaymentMethod: '기타' }), '2026-11-13'))
  assert.ok('error' in loanToAmort(loan({ maturityDate: '' }), '2026-11-13'))
  assert.match((loanToAmort(loan({ maturityDate: '2025-01-15' }), '2026-11-13') as { error: string }).error, /만기일이 지났/)
  assert.ok('error' in loanToAmort(loan({ balance: 0 }), '2026-11-13'))
})

test('리볼빙은 원리금균등으로 계산', () => {
  const p = loanToAmort(loan({ repaymentMethod: '리볼빙' }), '2026-11-13')
  assert.ok(isPlan(p) && p.loan.method === '원리금균등')
})

test('loanRecords: fromBalance는 기준일 이후 이벤트만, 실제 납부는 fromStart에서만', () => {
  const s: HousingState = {
    ...defaultHousingState(),
    loanEvents: [
      { id: 'e2', loanId: 'l1', date: '2027-01-01', kind: 'rateChange', rate: 5 },
      { id: 'e1', loanId: 'l1', date: '2025-01-01', kind: 'rateChange', rate: 4.5 },
      { id: 'e3', loanId: 'l1', date: '2027-06-01', kind: 'prepay', amount: 1, mode: 'shorten', planned: true },
      { id: 'x', loanId: 'l2', date: '2027-01-01', kind: 'graceEnd' }
    ],
    payments: [{ id: 'y1', loanId: 'l1', date: '2024-04-15', seq: 1, principal: 1, interest: 1 }]
  }
  const bal = loanToAmort(loan({ balanceAsOf: '2026-11-13' }), '2026-11-13') as LoanSchedulePlan
  const r1 = loanRecords(s, 'l1', bal)
  assert.deepEqual(r1.events.map((e) => e.id), ['e2', 'e3'])
  assert.deepEqual(r1.actuals, [])
  assert.deepEqual(loanRecords(s, 'l1', bal, false).events.map((e) => e.id), ['e2'])

  const start = loanToAmort(loan({ originalAmount: 400_000_000, startDate: '2024-03-15' }), '2026-11-13') as LoanSchedulePlan
  const r2 = loanRecords(s, 'l1', start)
  assert.deepEqual(r2.events.map((e) => e.id), ['e1', 'e2', 'e3'])
  assert.equal(r2.actuals.length, 1)
})

// ── 주택 요약(목록 카드·상세) ──
test('연환산 상승률: 1년 미만은 null, 8억→9억 2년 ≈ 6.07%', () => {
  assert.equal(annualizedGrowth(800_000_000, 900_000_000, '2024-03-15', '2025-03-01'), null)
  near(annualizedGrowth(800_000_000, 900_000_000, '2024-03-15', '2026-03-15')!, (Math.pow(9 / 8, 365.25 / 730) - 1) * 100)
  assert.equal(annualizedGrowth(0, 900_000_000, '2020-01-01', '2026-01-01'), null)
})

test('houseSummary: 연결 대출만 합산, 만기 처리·잔액 0 제외, 순자산·LTV', () => {
  const h = house()
  const prices = [{ id: 'p1', houseId: 'h1', date: '2026-01-10', price: 1_000_000_000, source: 'quote' as const }]
  const loans = [
    loan({ id: 'a', houseId: 'h1', balance: 400_000_000 }),
    loan({ id: 'b', houseId: 'h1', balance: 50_000_000, status: '만기' }),
    loan({ id: 'c', houseId: 'h2', balance: 99_000_000 }),
    loan({ id: 'd', balance: 10_000_000 })
  ]
  const s = houseSummary(h, prices, loans, '2026-11-13')
  assert.equal(s.loanBalance, 400_000_000)
  assert.equal(s.loanCount, 1)
  assert.equal(s.equity, 600_000_000)
  near(s.ltv!, 40)
  assert.equal(s.gain, 200_000_000)
  assert.equal(s.current.fallback, false)
  assert.equal(s.staleDays, 307)
})

test('houseSummary: 시세 미입력이면 매입가·staleDays null, 기준일 뒤 시세는 무시, 음수 순자산 유지', () => {
  const h = house()
  const future = [{ id: 'p1', houseId: 'h1', date: '2027-01-01', price: 1, source: 'manual' as const }]
  const s = houseSummary(h, future, [loan({ houseId: 'h1', balance: 900_000_000 })], '2026-11-13')
  assert.equal(s.current.fallback, true)
  assert.equal(s.current.price, 800_000_000)
  assert.equal(s.staleDays, null)
  assert.equal(s.equity, -100_000_000)
  assert.equal(s.annualPct, null)
})

test('시세 0이면 LTV null', () => {
  const s = houseSummary(house(), [{ id: 'p', houseId: 'h1', date: '2026-01-01', price: 0, source: 'manual' }], [], '2026-11-13')
  assert.equal(s.ltv, null)
  assert.equal(s.equity, 0)
})

test('formatEokMan: 억·만 단위', () => {
  assert.equal(formatEokMan(927_419_259), '9억 2,741만원')
  assert.equal(formatEokMan(800_000_000), '8억원')
  assert.equal(formatEokMan(3_500_000), '350만원')
  assert.equal(formatEokMan(9_800), '9,800원')
  assert.equal(formatEokMan(-100_000_000), '−1억원')
  assert.equal(formatEokMan(0), '0원')
})

test('메뉴: 주택은 자산 그룹에서 대출 바로 앞', () => {
  const i = MENU_DEFS.findIndex((m) => m.key === '/housing')
  assert.ok(i >= 0)
  assert.equal(MENU_DEFS[i].group, '자산')
  assert.equal(MENU_DEFS[i + 1].key, '/loans')
})
