// 실행: npm test — 월별 현금흐름 · DSR (설계 §4-13, §6-9)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { annualDebtService, dsr, monthlyCashflow, salaryLast12 } from '../utils/housingCashflow.ts'
import { defaultHousingState, normalizeHousingState, type HousingState } from '../utils/housingData.ts'
import { loanPath } from '../utils/housingSim.ts'
import type { Loan } from '../composables/useLoans.ts'

const TODAY = '2026-11-13'
const loan = (over: Partial<Loan> = {}): Loan => ({
  id: 'l1', type: '주택담보대출', institution: 'A은행', product: '주담대', balance: 383_000_000, limit: 0,
  rate: 4, repaymentMethod: '원리금균등', maturityDate: '2054-03-15', monthlyPayment: 0, status: '정상', note: '',
  originalAmount: 400_000_000, startDate: '2024-03-15', firstPayDate: '2024-04-15', payDay: 15, houseId: 'h1', ...over
})

test('월별 현금흐름: 지난 달은 기록/추정 + 기록한 보유비용, 이후는 예상 + 연 보유비용 ÷ 12', () => {
  const st: HousingState = {
    ...defaultHousingState(),
    payments: [{ id: 'y', loanId: 'l1', seq: 31, date: '2026-10-15', principal: 636_838, interest: 1_272_823 }],
    costs: [
      { id: 'c1', houseId: 'h1', date: '2026-09-30', kind: '관리비', amount: 300_000 },
      { id: 'c2', houseId: 'h2', date: '2026-09-30', kind: '관리비', amount: 999 }
    ]
  }
  const p = loanPath(loan(), st, TODAY, TODAY)
  const ms = monthlyCashflow([p], st, ['h1'], '2026-09', '2026-12', TODAY, 3_600_000)
  assert.deepEqual(ms.map((m) => m.ym), ['2026-09', '2026-10', '2026-11', '2026-12'])
  assert.equal(ms[0].holding, 300_000)
  assert.equal(ms[0].estimated, 1)
  assert.equal(ms[1].recorded, 1)
  assert.equal(ms[1].principal, 636_838)
  assert.equal(ms[2].projected, false)   // 이번 달
  assert.equal(ms[2].holding, 0)
  assert.equal(ms[3].projected, true)
  assert.equal(ms[3].holding, 300_000)
  assert.ok(ms[3].principal + ms[3].interest > 1_900_000)
})

test('DSR 분자: 일정 가능한 대출은 스케줄 12개월, 아니면 월 상환액 × 12, 그것도 없으면 이자만', () => {
  const r = annualDebtService([
    loan(),
    loan({ id: 'c', type: '신용대출', repaymentMethod: '기타', monthlyPayment: 500_000, houseId: undefined }),
    loan({ id: 'd', type: '기타대출', repaymentMethod: '기타', monthlyPayment: 0, balance: 10_000_000, rate: 6, houseId: undefined }),
    loan({ id: 'x', status: '만기' })
  ], defaultHousingState(), TODAY, TODAY)
  assert.deepEqual(r.items.map((i) => i.basis), ['schedule', 'monthlyPayment', 'interestOnly'])
  assert.equal(r.items[1].amount, 6_000_000)
  assert.equal(r.items[2].amount, 600_000)
  // 원리금균등 12회 ≈ 1,909,661 × 12 (원 단위 오차만)
  assert.ok(Math.abs(r.items[0].amount - 1_909_661 * 12) <= 12)
  assert.equal(r.total, r.items.reduce((s, i) => s + i.amount, 0))
  assert.equal(r.items[0].includesMaturity, false)
})

test('DSR 분자: 12개월 안에 만기면 만기 상환액 포함 표시, 만기가 지났는데 잔액이 남으면 월 상환액 기준', () => {
  const st = defaultHousingState()
  const soon = annualDebtService([loan({ originalAmount: undefined, startDate: undefined, firstPayDate: undefined, balanceAsOf: TODAY, maturityDate: '2027-06-15', repaymentMethod: '만기일시상환', balance: 100_000_000 })], st, TODAY, TODAY)
  assert.equal(soon.items[0].includesMaturity, true)
  assert.ok(soon.items[0].amount > 100_000_000)
  const old = annualDebtService([loan({ originalAmount: undefined, startDate: undefined, firstPayDate: undefined, balanceAsOf: '2024-06-30', maturityDate: '2025-12-31', monthlyPayment: 300_000 })], st, '2024-06-30', TODAY)
  assert.equal(old.items[0].basis, 'monthlyPayment')
  assert.equal(old.items[0].pastMaturity, true)
  assert.equal(old.items[0].amount, 3_600_000)
})

test('DSR = 연간 원리금 ÷ 연 소득, 소득 없으면 null', () => {
  assert.equal(dsr(24_000_000, 80_000_000), 30)
  assert.equal(dsr(1, null), null)
  assert.equal(dsr(1, 0), null)
})

test('최근 12개월 급여 합 — 수입/급여만, 없으면 null', () => {
  const es = [
    { date: '2026-10-25', kind: '수입', category: '급여', amount: 4_000_000 },
    { date: '2025-12-25', kind: '수입', category: '급여', amount: 4_000_000 },
    { date: '2025-10-25', kind: '수입', category: '급여', amount: 9 },      // 12개월 밖
    { date: '2026-10-25', kind: '수입', category: '보너스', amount: 9 },
    { date: '2026-10-25', kind: '지출', category: '급여', amount: 9 }
  ]
  assert.equal(salaryLast12(es, TODAY), 8_000_000)
  assert.equal(salaryLast12([], TODAY), null)
})

test('연 소득 설정 정규화: 양수만, 기본 null', () => {
  assert.equal(defaultHousingState().assumptions.annualIncome, null)
  assert.equal(normalizeHousingState({ assumptions: { annualIncome: 80_000_000 } })!.assumptions.annualIncome, 80_000_000)
  assert.equal(normalizeHousingState({ assumptions: { annualIncome: -1 } })!.assumptions.annualIncome, null)
})
