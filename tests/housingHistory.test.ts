// 실행: npm test — 대출 조건 변경 이력(재생·전/후 비교·대출 값 갱신·대환)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkEvent, eventFromDraft, eventImpact, refinancedLoan, revertPatch, checkRefinance, type EventDraft } from '../utils/housingHistory.ts'
import { defaultHousingState, normalizeHousingState, resolvePlan, type HousingState, type LoanEvent } from '../utils/housingData.ts'
import { buildSchedule } from '../utils/amortization.ts'
import type { Loan } from '../composables/useLoans.ts'

const TODAY = '2026-11-13'
const near = (a: number, b: number, eps: number) => assert.ok(Math.abs(a - b) <= eps, `${a} !≈ ${b}`)
const loan = (over: Partial<Loan> = {}): Loan => ({
  id: 'l1', type: '주택담보대출', institution: 'A은행', product: '주담대', balance: 383_000_000, limit: 0,
  rate: 4, repaymentMethod: '원리금균등', maturityDate: '2054-03-15', monthlyPayment: 0, status: '정상', note: '',
  originalAmount: 400_000_000, startDate: '2024-03-15', firstPayDate: '2024-04-15', payDay: 15, houseId: 'h1', ...over
})
const withEvents = (events: LoanEvent[]): HousingState => ({ ...defaultHousingState(), loanEvents: events })
const draft = (over: Partial<EventDraft>): EventDraft => ({
  kind: 'rateChange', date: '2025-06-01', planned: false, note: '', rate: null, amount: null, mode: 'shorten', fee: null, maturity: '', method: '원리금균등', ...over
})

test('정규화: 7종 모두 보존, 예전 형식(만기 연장 termMonths)은 버림', () => {
  const s = normalizeHousingState({ loanEvents: [
    { id: 'a', loanId: 'l1', date: '2025-01-01', kind: 'rateChange', rate: 5, prevRate: 4 },
    { id: 'b', loanId: 'l1', date: '2025-01-01', kind: 'extend', maturity: '2059-03-15', prevMaturity: '2054-03-15' },
    { id: 'c', loanId: 'l1', date: '2025-01-01', kind: 'extend', termMonths: 400 },
    { id: 'd', loanId: 'l1', date: '2025-01-01', kind: 'refinance', newLoanId: 'l2' },
    { id: 'e', loanId: 'l1', date: '2025-01-01', kind: 'methodChange', method: '원금균등', prevMethod: '원리금균등' }
  ] })!
  assert.deepEqual(s.loanEvents.map((e) => e.id), ['a', 'b', 'd', 'e'])
  assert.equal((s.loanEvents[0] as { prevRate?: number }).prevRate, 4)
})

test('재생: 기록하면서 현재 금리를 5%로 바꿨어도 실행일부터는 이전 금리 4%로 시작한다', () => {
  const st = withEvents([{ id: 'r', loanId: 'l1', date: '2025-06-01', kind: 'rateChange', rate: 5, prevRate: 4 }])
  const rp = resolvePlan(loan({ rate: 5 }), st, TODAY)
  assert.ok(!('error' in rp))
  assert.equal(rp.plan.loan.annualRate, 4)
  assert.equal(rp.amort.length, 1)
  const res = buildSchedule(rp.plan.loan, rp.amort, rp.actuals)
  assert.equal(res.rows.find((r) => r.date === '2025-05-15')!.rate, 4)
  assert.equal(res.rows.find((r) => r.date === '2025-06-15')!.rate, 5)
})

test('재생: 만기 연장·대환 기록은 엔진에 넘기지 않는다', () => {
  const st = withEvents([
    { id: 'x', loanId: 'l1', date: '2025-01-01', kind: 'extend', maturity: '2059-03-15', prevMaturity: '2054-03-15' },
    { id: 'y', loanId: 'l1', date: '2025-01-01', kind: 'refinance', newLoanId: 'l2' }
  ])
  const rp = resolvePlan(loan(), st, TODAY)
  assert.ok(!('error' in rp))
  assert.equal(rp.amort.length, 0)
})

test('전/후 비교 — 61회차부터 금리 5%: 월 2,114,989원, 남은 이자 증가 (부록 A)', () => {
  const ev: LoanEvent = { id: 'r', loanId: 'l1', date: '2029-04-15', kind: 'rateChange', rate: 5, planned: true }
  const im = eventImpact(loan(), withEvents([ev]), ev, TODAY)!
  assert.equal(im.before.payment, 1_909_661)
  near(im.after.payment!, 2_114_989, 2)
  near(im.before.remainingInterest, 211_108_302, 2_000)
  near(im.after.remainingInterest, 272_706_533, 2_000)
  assert.equal(im.monthsDiff, 0)
})

test('전/후 비교 — 12회차 후 5천만 원 기간 단축: 이자 약 9,070만 원 절감, 73개월 단축 (부록 A)', () => {
  const ev: LoanEvent = { id: 'p', loanId: 'l1', date: '2025-03-15', kind: 'prepay', amount: 50_000_000, mode: 'shorten' }
  const im = eventImpact(loan(), withEvents([ev]), ev, TODAY)!
  near(im.interestDiff, -90_703_344, 3_000)
  assert.equal(im.monthsDiff, -(360 - 287))
  assert.equal(im.before.payment, im.after.payment) // 기간 단축은 월상환액 유지
})

test('전/후 비교 — 만기 5년 연장: 기간 +60개월, 월상환액 감소, 대환은 비교 없음', () => {
  const ev: LoanEvent = { id: 'x', loanId: 'l1', date: '2026-01-10', kind: 'extend', maturity: '2059-03-15', prevMaturity: '2054-03-15' }
  const im = eventImpact(loan({ maturityDate: '2059-03-15' }), withEvents([ev]), ev, TODAY)!
  assert.equal(im.monthsDiff, 60)
  assert.ok(im.paymentDiff! < 0)
  assert.ok(im.interestDiff > 0)
  assert.equal(eventImpact(loan(), defaultHousingState(), { id: 'y', loanId: 'l1', date: TODAY, kind: 'refinance', newLoanId: 'l2' }, TODAY), null)
})

test('기록: 이미 일어난 금리 변경은 대출 금리를 바꾸고 이전 값을 남김, 미래·계획은 그대로', () => {
  const r = eventFromDraft(draft({ rate: 5 }), loan(), TODAY)!
  assert.deepEqual(r.loanPatch, { rate: 5 })
  assert.equal((r.body as { prevRate?: number }).prevRate, 4)
  const f = eventFromDraft(draft({ rate: 5, date: '2027-01-01' }), loan(), TODAY)!
  assert.deepEqual(f.loanPatch, {})
  const p = eventFromDraft(draft({ rate: 5, planned: true }), loan(), TODAY)!
  assert.deepEqual(p.loanPatch, {})
  assert.equal(p.body.planned, true)
  const ext = eventFromDraft(draft({ kind: 'extend', maturity: '2059-03-15', planned: true }), loan(), TODAY)!
  assert.deepEqual(ext.loanPatch, { maturityDate: '2059-03-15' })
  assert.equal(ext.body.planned, undefined) // 만기 연장은 계획으로 두지 않는다
  assert.equal(eventFromDraft(draft({ kind: 'refinance' }), loan(), TODAY), null)
})

test('삭제 되돌리기: 마지막 변경이고 값이 그대로일 때만', () => {
  const e1: LoanEvent = { id: 'e1', loanId: 'l1', date: '2025-01-01', kind: 'rateChange', rate: 4.5, prevRate: 4 }
  const e2: LoanEvent = { id: 'e2', loanId: 'l1', date: '2026-01-01', kind: 'rateChange', rate: 5, prevRate: 4.5 }
  assert.deepEqual(revertPatch(e2, loan({ rate: 5 }), [e1, e2]), { rate: 4.5 })
  assert.deepEqual(revertPatch(e1, loan({ rate: 5 }), [e1, e2]), {}) // 뒤에 또 바뀜
  assert.deepEqual(revertPatch(e2, loan({ rate: 3 }), [e1, e2]), {}) // 대출 메뉴에서 직접 고침
  const ex: LoanEvent = { id: 'x', loanId: 'l1', date: '2026-01-01', kind: 'extend', maturity: '2059-03-15', prevMaturity: '2054-03-15' }
  assert.deepEqual(revertPatch(ex, loan({ maturityDate: '2059-03-15' }), [ex]), { maturityDate: '2054-03-15' })
})

test('입력 검증', () => {
  const l = loan()
  assert.equal(checkEvent(draft({ rate: 5 }), l, TODAY), null)
  assert.ok(checkEvent(draft({ rate: -1 }), l, TODAY))
  assert.ok(checkEvent(draft({ kind: 'prepay', amount: 0 }), l, TODAY))
  assert.ok(checkEvent(draft({ kind: 'prepay', amount: 1, date: '2027-01-01' }), l, TODAY)) // 미래는 계획으로
  assert.equal(checkEvent(draft({ kind: 'prepay', amount: 1, date: '2027-01-01', planned: true }), l, TODAY), null)
  assert.ok(checkEvent(draft({ kind: 'extend', maturity: '2050-01-01' }), l, TODAY))
  assert.ok(checkEvent(draft({ kind: 'methodChange', method: '원리금균등' }), l, TODAY))
  assert.ok(checkEvent(draft({ date: '2023-01-01', rate: 5 }), l, TODAY)) // 실행일 전
})

test('대환: 새 대출은 주택·멤버를 잇고 실행일부터 계산, 검증', () => {
  const d = { date: '2026-10-01', institution: 'B은행', product: '', amount: 380_000_000, rate: 3.5, method: '원리금균등', maturity: '2056-10-01', firstPayDate: '', payDay: 1 }
  assert.equal(checkRefinance(d, TODAY), null)
  assert.ok(checkRefinance({ ...d, maturity: '2026-09-01' }, TODAY))
  assert.ok(checkRefinance({ ...d, date: '2027-01-01' }, TODAY))
  const n = refinancedLoan(loan({ memberId: 'm1' }), d)
  assert.equal(n.houseId, 'h1')
  assert.equal(n.memberId, 'm1')
  assert.equal(n.refinancedFrom, 'l1')
  assert.equal(n.originalAmount, 380_000_000)
  assert.equal(n.startDate, '2026-10-01')
  assert.equal(n.product, '주담대 대환')
})
