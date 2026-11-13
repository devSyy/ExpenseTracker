// 실행: npm test — 주택 연결 대출: 연결 후보·입력 검증·대출 현황
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkLoanDraft, cleanDraft, draftToLoanPatch, linkCandidates, loanStatus, loanToDraft, loanTotals, paymentMismatch } from '../utils/housingLoan.ts'
import { defaultHousingState, type HousingState } from '../utils/housingData.ts'
import { annuityPayment } from '../utils/loanSim.ts'
import type { Loan } from '../composables/useLoans.ts'

const TODAY = '2026-11-13'
const loan = (over: Partial<Loan> = {}): Loan => ({
  id: 'l1', type: '주택담보대출', institution: 'A은행', product: '주담대', balance: 383_000_000, limit: 0,
  rate: 4, repaymentMethod: '원리금균등', maturityDate: '2054-03-15', monthlyPayment: 0, status: '정상', note: '', ...over
})
const full = (over: Partial<Loan> = {}) => loan({ originalAmount: 400_000_000, startDate: '2024-03-15', firstPayDate: '2024-04-15', payDay: 15, houseId: 'h1', ...over })

test('연결 후보: 연결 안 된·만기 아닌 대출만, 주택담보대출 먼저', () => {
  const list = linkCandidates([
    loan({ id: 'a', type: '신용대출', balance: 50 }),
    loan({ id: 'b', houseId: 'h1' }),
    loan({ id: 'c', status: '만기' }),
    loan({ id: 'd', balance: 10 }),
    loan({ id: 'e', balance: 20 })
  ])
  assert.deepEqual(list.map((x) => x.loan.id), ['e', 'd', 'a'])
  assert.deepEqual(list.map((x) => x.suggested), [true, true, false])
})

test('입력 검증: 필수 항목·음수 금리·혼합금리·날짜 순서', () => {
  const d = loanToDraft({}, TODAY)
  const r = checkLoanDraft(d, TODAY)
  assert.deepEqual(Object.keys(r.errors).sort(), ['balance', 'maturityDate', 'product', 'rate'])
  const ok = { ...d, product: '주담대', balance: 1, rate: 4, maturityDate: '2054-03-15' }
  assert.deepEqual(checkLoanDraft(ok, TODAY).errors, {})
  assert.equal(checkLoanDraft({ ...ok, rate: -1 }, TODAY).errors.rate, '금리는 0% 이상이어야 해요')
  assert.ok(checkLoanDraft({ ...ok, rateType: '혼합' }, TODAY).errors.fixedUntil)
  assert.ok(checkLoanDraft({ ...ok, startDate: '2024-03-15', firstPayDate: '2024-03-10' }, TODAY).errors.firstPayDate)
  assert.ok(checkLoanDraft({ ...ok, startDate: '2027-01-01' }, TODAY).errors.startDate)
  assert.ok(checkLoanDraft({ ...ok, payDay: 32 }, TODAY).errors.payDay)
})

test('입력 경고: 매입일과 실행일 30일 초과 차이(E-14)·만기 경과(E-08)·최초금액 미입력', () => {
  const ok = { ...loanToDraft({}, TODAY), product: 'p', balance: 1, rate: 4, maturityDate: '2025-01-01', originalAmount: 100, startDate: '2024-01-01' }
  const w = checkLoanDraft(ok, TODAY, { purchaseDate: '2024-03-15' }).warnings
  assert.ok(w.some((x) => x.includes('매입일과 많이 달라요')))
  assert.ok(w.some((x) => x.includes('만기가 지났는데')))
  assert.ok(!w.some((x) => x.includes('현재 잔액부터')))
  assert.ok(checkLoanDraft({ ...ok, originalAmount: null }, TODAY).warnings.some((x) => x.includes('현재 잔액부터')))
})

test('초안 ↔ Loan: 빈 선택 항목은 undefined(미입력 유지), 거치 0은 없음으로', () => {
  const d = { ...loanToDraft({}, TODAY), product: ' 주담대 ', balance: 1, rate: 4, maturityDate: '2054-03-15', graceMonths: 0, rateType: '고정' as const, fixedUntil: '2030-01-01' }
  const p = draftToLoanPatch(d)
  assert.equal(p.product, '주담대')
  assert.equal(p.originalAmount, undefined)
  assert.equal(p.startDate, undefined)
  assert.equal(p.graceMonths, undefined)
  assert.equal(p.fixedUntil, undefined) // 혼합이 아니면 저장 안 함
  assert.equal(p.interestBasis, undefined)
  assert.equal(p.balanceAsOf, TODAY)
  const back = loanToDraft({ ...loan(), ...p }, TODAY)
  assert.equal(back.originalAmount, null)
  assert.equal(back.rateType, '고정')
})

test('은행 고지액 차이 기준: 1% 또는 1만 원 중 큰 값', () => {
  assert.equal(paymentMismatch(1_919_000, 1_909_661), false) // 9,339원 차이
  assert.equal(paymentMismatch(1_930_000, 1_909_661), true)  // 20,339원 > 19,097원
  assert.equal(paymentMismatch(110_000, 100_000), false)     // 1만 원 이내
})

test('대출 현황(실행일부터): 4억 4% 30년 — 다음 회차·남은 기간·지난 이자 + 남은 이자 = 총이자', () => {
  const v = loanStatus(full(), defaultHousingState(), TODAY, TODAY)
  assert.equal(v.plan?.mode, 'fromStart')
  assert.equal(v.next?.seq, 32)
  assert.equal(v.next?.date, '2026-11-15')
  assert.equal(v.remainingMonths, 360 - 31)
  assert.equal(v.lastDate, '2054-03-15')
  assert.equal(v.computedPayment, Math.round(annuityPayment(400_000_000, 4, 360)))
  assert.equal(v.pastInterestActual, 0)
  assert.equal(v.pastInterestEstimated! + v.remainingInterest, v.totalInterest)
  assert.ok(Math.abs(v.totalInterest! - 287_478_025) < 1_000) // 이자 원 단위 절사 차이만
  assert.equal(v.repaid, 17_000_000)
  assert.equal(v.progressPct, 4.25)
  assert.equal(v.scheduleBalance, v.next!.opening)
  assert.equal(v.mismatch, false)
})

test('대출 현황(잔액부터): 지난 이자·총이자는 – , 고지액 차이 표시', () => {
  const v = loanStatus(loan({ balanceAsOf: '2026-11-01', monthlyPayment: 2_000_000 }), defaultHousingState(), TODAY, TODAY)
  assert.equal(v.plan?.mode, 'fromBalance')
  assert.equal(v.totalInterest, null)
  assert.equal(v.pastInterestEstimated, null)
  assert.equal(v.repaid, null)
  assert.equal(v.progressPct, null)
  assert.equal(v.next?.payment, 2_000_000) // 고지액을 우선 사용
  assert.equal(v.computedPayment, Math.round(annuityPayment(383_000_000, 4, 329)))
  assert.equal(v.mismatch, true)
  assert.ok(v.notes.length > 0)
})

test('대출 현황: 실제 추가대출은 최초금액에 더하고, 만기 처리 대출은 계산하지 않음, 만기 경과 표시', () => {
  const st: HousingState = { ...defaultHousingState(), loanEvents: [
    { id: 'e1', loanId: 'l1', date: '2025-06-01', kind: 'additional', amount: 50_000_000 },
    { id: 'e2', loanId: 'l1', date: '2027-06-01', kind: 'additional', amount: 9_000_000 },
    { id: 'e3', loanId: 'l1', date: '2025-07-01', kind: 'additional', amount: 7_000_000, planned: true }
  ] }
  assert.equal(loanStatus(full(), st, TODAY, TODAY).original, 450_000_000)
  const c = loanStatus(full({ status: '만기' }), st, TODAY, TODAY)
  assert.equal(c.closed, true)
  assert.equal(c.next, null)
  const o = loanStatus(loan({ maturityDate: '2026-01-01' }), defaultHousingState(), TODAY, TODAY)
  assert.equal(o.overdueMaturity, true)
  assert.ok(o.error)
})

test('합계: 잔액·다음 상환액·가중평균 금리(만기 대출 제외)', () => {
  const st = defaultHousingState()
  const views = [
    loanStatus(full(), st, TODAY, TODAY),
    loanStatus(full({ id: 'l2', balance: 100_000_000, rate: 6, originalAmount: 100_000_000 }), st, TODAY, TODAY),
    loanStatus(full({ id: 'l3', status: '만기' }), st, TODAY, TODAY)
  ]
  const t = loanTotals(views)
  assert.equal(t.balance, 483_000_000)
  assert.equal(t.nextPayment, views[0].next!.payment + views[1].next!.payment)
  assert.ok(Math.abs(t.weightedRate! - (383 * 4 + 100 * 6) / 483) < 1e-12)
})

test('폼 값 정리: 빈 숫자 칸("")·NaN은 null(미입력)', () => {
  const d = { ...loanToDraft({}, TODAY), payDay: '' as unknown as number, rate: NaN, balance: 5 }
  const c = cleanDraft(d)
  assert.equal(c.payDay, null)
  assert.equal(c.rate, null)
  assert.equal(c.balance, 5)
})

test('기존 대출을 불러올 때 잔액 기준일이 없으면 대출 메뉴 기준일(오늘 아님)', () => {
  assert.equal(loanToDraft(loan(), TODAY, '2024-06-30').balanceAsOf, '2024-06-30')
  assert.equal(loanToDraft(loan({ balanceAsOf: '2025-01-01' }), TODAY, '2024-06-30').balanceAsOf, '2025-01-01')
  assert.equal(loanToDraft({}, TODAY).balanceAsOf, TODAY)
})

test('고지액이 부족하면 만기 일시 잔액(balloon)을 알린다 — 만기일시상환·정상 일정은 제외', () => {
  const st = defaultHousingState()
  const short = loanStatus(loan({ balance: 305_000_000, rate: 3.45, maturityDate: '2034-03-15', balanceAsOf: '2024-06-30', payDay: 15, monthlyPayment: 1_680_000 }), st, '2024-06-30', TODAY)
  assert.ok(short.balloon)
  assert.equal(short.balloon!.date, '2034-03-15')
  assert.ok(short.balloon!.amount > 190_000_000)
  assert.equal(loanStatus(full(), st, TODAY, TODAY).balloon, null)
  assert.equal(loanStatus(full({ repaymentMethod: '만기일시상환' }), st, TODAY, TODAY).balloon, null)
})

test('입력 잔액과 계산 잔액은 잔액 기준일 시점끼리 비교한다(오늘 아님)', () => {
  const st = defaultHousingState()
  const v = loanStatus(full({ balanceAsOf: '2024-06-30' }), st, '2024-06-30', TODAY)
  assert.equal(v.balanceAsOf, '2024-06-30')
  // 2024-06-30까지 3회차(4/15·5/15·6/15) 상환 후 잔액
  const after3 = loanStatus(full(), st, TODAY, '2024-06-30')
  assert.equal(after3.remainingMonths, 357)
  assert.equal(v.scheduleBalance, after3.next!.opening)
  // 기준일 이전(첫 상환 전)이면 최초 대출금
  assert.equal(loanStatus(full({ balanceAsOf: '2024-03-20' }), st, TODAY, TODAY).scheduleBalance, 400_000_000)
})
