// 실행: npm test — 상환 스케줄 · 납부 기록 (행 상태 4종, 실납부 후 재계산, E-15, 연도별 합계, CSV)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkPayment, filterRows, scheduleCsv, scheduleView, yearlySummary } from '../utils/housingSchedule.ts'
import { defaultHousingState, type HousingState, type LoanPayment } from '../utils/housingData.ts'
import type { Loan } from '../composables/useLoans.ts'

const TODAY = '2026-11-13'
const loan = (over: Partial<Loan> = {}): Loan => ({
  id: 'l1', type: '주택담보대출', institution: 'A은행', product: '주담대', balance: 383_000_000, limit: 0,
  rate: 4, repaymentMethod: '원리금균등', maturityDate: '2054-03-15', monthlyPayment: 0, status: '정상', note: '',
  originalAmount: 400_000_000, startDate: '2024-03-15', firstPayDate: '2024-04-15', payDay: 15, houseId: 'h1', ...over
})
const withPayments = (ps: Omit<LoanPayment, 'id' | 'loanId'>[]): HousingState =>
  ({ ...defaultHousingState(), payments: ps.map((p, i) => ({ id: `p${i}`, loanId: 'l1', ...p })) })

test('기록 없음: 지난 31회차는 미기록, 나머지 329회차는 예정', () => {
  const v = scheduleView(loan(), defaultHousingState(), TODAY, TODAY)
  assert.equal(v.canRecord, true)
  assert.equal(v.rows.length, 360)
  assert.deepEqual(v.counts, { paid: 0, diff: 0, unrecorded: 31, scheduled: 329 })
  assert.equal(v.rows[30].date, '2026-10-15')
  assert.equal(v.rows[30].state, 'unrecorded')
  assert.equal(v.rows[31].state, 'scheduled')
})

test('예정대로 납부 기록: 납부완료(차이 0), 이후 일정은 그대로', () => {
  const base = scheduleView(loan(), defaultHousingState(), TODAY, TODAY)
  const r1 = base.rows[0]
  const v = scheduleView(loan(), withPayments([{ seq: 1, date: r1.date, principal: r1.principal, interest: r1.interest }]), TODAY, TODAY)
  assert.equal(v.rows[0].state, 'paid')
  assert.equal(v.rows[0].diff, 0)
  assert.equal(v.rows[0].paymentId, 'p0')
  assert.deepEqual(v.rows.slice(1).map((r) => r.payment), base.rows.slice(1).map((r) => r.payment))
})

test('원금을 더 냈으면 차이 표시, 다음 회차는 실제 잔액에서 다시 계산(만기 유지·상환액 감소)', () => {
  const base = scheduleView(loan(), defaultHousingState(), TODAY, TODAY)
  const r2 = base.rows[1]
  const v = scheduleView(loan(), withPayments([{ seq: 2, date: r2.date, principal: r2.principal + 1_000_000, interest: r2.interest }]), TODAY, TODAY)
  assert.equal(v.rows[1].state, 'diff')
  assert.equal(v.rows[1].diff, 1_000_000)
  assert.equal(v.rows[2].opening, base.rows[2].opening - 1_000_000)
  assert.ok(v.rows[2].payment < base.rows[2].payment)
  assert.equal(v.rows.length, 360)
  assert.equal(v.rows[359].closing, 0)
  assert.ok(v.totals.interest < base.totals.interest)
})

test('1,000원 이내 차이는 납부완료로 본다', () => {
  const base = scheduleView(loan(), defaultHousingState(), TODAY, TODAY)
  const r = base.rows[0]
  const v = scheduleView(loan(), withPayments([{ seq: 1, date: r.date, principal: r.principal, interest: r.interest + 900 }]), TODAY, TODAY)
  assert.equal(v.rows[0].state, 'paid')
  assert.equal(v.rows[0].diff, 900)
})

test('현재 잔액부터 계산하는 대출은 납부 기록을 막고, 저장된 기록도 쓰지 않는다', () => {
  const st = withPayments([{ seq: 1, date: '2026-11-15', principal: 1, interest: 1 }])
  const v = scheduleView(loan({ originalAmount: undefined, startDate: undefined, firstPayDate: undefined, balanceAsOf: TODAY }), st, TODAY, TODAY)
  assert.equal(v.canRecord, false)
  assert.ok(v.recordBlockedReason)
  assert.equal(v.counts.paid, 0)
})

test('일정을 만들 수 없으면 오류만', () => {
  const v = scheduleView(loan({ repaymentMethod: '기타' }), defaultHousingState(), TODAY, TODAY)
  assert.ok(v.error)
  assert.equal(v.rows.length, 0)
})

test('납부 검증: 미래 날짜·음수·0원 거부, 원금 합이 대출금 초과면 차단(E-15)', () => {
  const ex: LoanPayment[] = [{ id: 'a', loanId: 'l1', seq: 1, date: '2024-04-15', principal: 300, interest: 1 }]
  const ok = { seq: 2, date: '2024-05-15', principal: 100, interest: 1 }
  assert.equal(checkPayment(ok, ex, 'l1', 400, TODAY), null)
  assert.ok(checkPayment({ ...ok, date: '2027-01-01' }, ex, 'l1', 400, TODAY))
  assert.ok(checkPayment({ ...ok, principal: -1 }, ex, 'l1', 400, TODAY))
  assert.ok(checkPayment({ ...ok, principal: 0, interest: 0 }, ex, 'l1', 400, TODAY))
  assert.equal(checkPayment({ ...ok, principal: 101 }, ex, 'l1', 400, TODAY), '상환한 원금이 대출금보다 많아요')
  // 같은 회차를 고치는 경우는 기존 값을 빼고 계산
  assert.equal(checkPayment({ ...ok, seq: 1, principal: 400 }, ex, 'l1', 400, TODAY), null)
  // 다른 대출 기록은 무관
  assert.equal(checkPayment({ ...ok, principal: 400 }, [{ ...ex[0], loanId: 'l2' }], 'l1', 400, TODAY), null)
})

test('연도별 합계: 전체 합과 일치, 실납부 이자와 추정 이자 분리', () => {
  const base = scheduleView(loan(), defaultHousingState(), TODAY, TODAY)
  const r1 = base.rows[0]
  const v = scheduleView(loan(), withPayments([{ seq: 1, date: r1.date, principal: r1.principal, interest: r1.interest }]), TODAY, TODAY)
  const ys = yearlySummary(v.rows)
  assert.equal(ys[0].year, 2024)
  assert.equal(ys[0].count, 9) // 2024-04 ~ 2024-12
  assert.equal(ys[0].interestActual, r1.interest)
  assert.equal(ys[0].interestActual + ys[0].interestEstimated, ys[0].interest)
  assert.equal(ys.reduce((s, y) => s + y.interest, 0), v.totals.interest)
  assert.equal(ys.reduce((s, y) => s + y.count, 0), 360)
})

test('필터: 앞으로 12개월·지난 회차', () => {
  const v = scheduleView(loan(), defaultHousingState(), TODAY, TODAY)
  const next = filterRows(v.rows, 'next12', TODAY)
  assert.equal(next.length, 12)
  assert.equal(next[0].date, '2026-11-15')
  assert.equal(filterRows(v.rows, 'past', TODAY).length, 31)
  assert.equal(filterRows(v.rows, 'all', TODAY).length, 360)
})

test('CSV: 머리글·상태 이름·쉼표 없는 숫자', () => {
  const v = scheduleView(loan(), defaultHousingState(), TODAY, TODAY)
  const lines = scheduleCsv(v.rows.slice(0, 2)).split('\r\n')
  assert.equal(lines.length, 3)
  assert.ok(lines[0].startsWith('회차,상환 예정일,'))
  assert.ok(lines[1].startsWith('1,2024-04-15,400000000,'))
  assert.ok(lines[1].includes(',미기록,'))
})
