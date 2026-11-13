// 실행: npm test — 중도·조기상환 분석 A/B (설계 §4-9, 부록 A)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analyzePrepay, type PrepayInput } from '../utils/housingPrepay.ts'
import { defaultHousingState } from '../utils/housingData.ts'
import type { Loan } from '../composables/useLoans.ts'

const TODAY = '2026-11-13'
const near = (a: number, b: number, eps: number) => assert.ok(Math.abs(a - b) <= eps, `${a} !≈ ${b}`)
const loan = (over: Partial<Loan> = {}): Loan => ({
  id: 'l1', type: '주택담보대출', institution: 'A은행', product: '주담대', balance: 383_000_000, limit: 0,
  rate: 4, repaymentMethod: '원리금균등', maturityDate: '2054-03-15', monthlyPayment: 0, status: '정상', note: '',
  originalAmount: 400_000_000, startDate: '2024-03-15', firstPayDate: '2024-04-15', payDay: 15, houseId: 'h1', ...over
})
const input = (over: Partial<PrepayInput> = {}): PrepayInput => ({ amount: 50_000_000, date: '2025-03-15', feeOverride: 0, monthlyExtra: 0, years: 10, ...over })
const st = defaultHousingState()

test('12회차 후 5천만 원 — A 기간 단축 9,070만 원 절감·287회차 종료, B 월상환액 감소 3,456만 원 절감·월 1,666,674원 (부록 A)', () => {
  const r = analyzePrepay(loan(), st, TODAY, TODAY, input())
  assert.equal(r.error, null)
  near(r.A!.interestSaved, 90_703_344, 3_000)
  assert.equal(r.A!.result.rows.length, 287)
  assert.equal(r.A!.payment, r.base!.payment) // 기간 단축은 월상환액 유지
  near(r.B!.interestSaved, 34_559_383, 3_000)
  near(r.B!.payment!, 1_666_674, 2)
  assert.equal(r.B!.lastDate, '2054-03-15')
  assert.equal(r.B!.monthlyRelief, r.base!.payment! - r.B!.payment!)
  assert.equal(r.A!.netSaved, r.A!.interestSaved) // 수수료 0
})

test('수수료 자동 계산: 면제일 전 정률, 잔존기간 비례, 면제일 이후 0, 정보 없으면 0 + 안내', () => {
  const l = loan({ prepayFeePct: 1.2, prepayFeeUntil: '2027-03-15' })
  const r = analyzePrepay(l, st, TODAY, TODAY, input({ date: '2026-12-01', feeOverride: null }))
  assert.equal(r.fee, 600_000)
  assert.equal(r.A!.fee, 600_000)
  assert.equal(r.A!.netSaved, r.A!.interestSaved - 600_000)
  const sliding = analyzePrepay({ ...l, prepayFeeSliding: true }, st, TODAY, TODAY, input({ date: '2026-12-01', feeOverride: null }))
  assert.ok(sliding.fee > 0 && sliding.fee < 600_000)
  assert.equal(analyzePrepay(l, st, TODAY, TODAY, input({ date: '2027-04-01', feeOverride: null })).fee, 0)
  const none = analyzePrepay(loan({ prepayFeePct: 1.2 }), st, TODAY, TODAY, input({ date: '2026-12-01', feeOverride: null }))
  assert.equal(none.fee, 0)
  assert.ok(none.feeNote!.includes('면제일'))
})

test('수수료가 절감보다 크면 순절감 음수 + 면제일 이후 상환 안내(E-13)', () => {
  // 만기 몇 달 전 소액 상환 → 이자 절감이 작다. 수수료율을 크게 잡아 순절감을 음수로 만든다
  const l = loan({ prepayFeePct: 10, prepayFeeUntil: '2027-01-20', maturityDate: '2027-06-15' })
  const r = analyzePrepay(l, st, TODAY, TODAY, input({ amount: 1_000_000, date: '2026-12-01', feeOverride: null, years: 1 }))
  assert.ok(r.A!.netSaved < 0)
  assert.ok(r.waiverHint)
  assert.equal(r.waiverHint!.date, '2027-01-20')
  assert.ok(r.waiverHint!.better > 0)
})

test('잔액보다 큰 상환 → 완납(E-12)', () => {
  const r = analyzePrepay(loan(), st, TODAY, TODAY, input({ amount: 999_000_000, date: '2026-12-01' }))
  assert.equal(r.fullRepay, true)
  assert.equal(r.A!.lastDate, '2026-11-15')
  assert.equal(r.A!.interest, 0)
})

test('월 정기 추가상환을 더하면 더 일찍 끝나고, N년 뒤 잔액이 더 작다', () => {
  const one = analyzePrepay(loan(), st, TODAY, TODAY, input({ date: '2026-12-01' }))
  const more = analyzePrepay(loan(), st, TODAY, TODAY, input({ date: '2026-12-01', monthlyExtra: 500_000 }))
  assert.ok(more.A!.result.rows.length < one.A!.result.rows.length)
  assert.ok(more.A!.balanceAtHorizon < one.A!.balanceAtHorizon)
  assert.ok(one.A!.balanceAtHorizon < one.base!.balanceAtHorizon)
  assert.equal(one.horizon, '2036-11-13')
})

test('입력 오류', () => {
  assert.ok(analyzePrepay(loan(), st, TODAY, TODAY, input({ amount: 0 })).error)
  assert.ok(analyzePrepay(loan({ repaymentMethod: '기타' }), st, TODAY, TODAY, input()).error)
})
