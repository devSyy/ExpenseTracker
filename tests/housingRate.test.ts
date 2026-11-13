// 실행: npm test — 금리 변동 시뮬레이션(설계 §4-8)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defaultApplyDate, rateRiskPlusOne, simulateRates } from '../utils/housingRate.ts'
import { defaultHousingState } from '../utils/housingData.ts'
import { annuityPayment } from '../utils/loanSim.ts'
import type { Loan } from '../composables/useLoans.ts'

const TODAY = '2026-11-13'
const near = (a: number, b: number, eps: number) => assert.ok(Math.abs(a - b) <= eps, `${a} !≈ ${b}`)
const loan = (over: Partial<Loan> = {}): Loan => ({
  id: 'l1', type: '주택담보대출', institution: 'A은행', product: '주담대', balance: 383_000_000, limit: 0,
  rate: 4, repaymentMethod: '원리금균등', maturityDate: '2054-03-15', monthlyPayment: 0, status: '정상', note: '',
  originalAmount: 400_000_000, startDate: '2024-03-15', firstPayDate: '2024-04-15', payDay: 15, houseId: 'h1', ...over
})
const st = defaultHousingState()

test('적용 시점 기본값: 다음 회차, 혼합금리는 고정 종료일', () => {
  assert.equal(defaultApplyDate(loan(), st, TODAY, TODAY), '2026-11-15')
  assert.equal(defaultApplyDate(loan({ rateType: '혼합', fixedUntil: '2029-03-15' }), st, TODAY, TODAY), '2029-03-15')
  assert.equal(defaultApplyDate(loan({ rateType: '혼합', fixedUntil: '2025-03-15' }), st, TODAY, TODAY), '2026-11-15')
})

test('61회차(2029-04-15)부터 +1%p = 5%: 월 2,114,989원 (부록 A)', () => {
  const r = simulateRates(loan(), st, TODAY, '2029-04-15', [-1, 1, 2], [], undefined)
  assert.equal(r.error, null)
  assert.equal(r.currentRate, 4)
  assert.deepEqual(r.cases.map((c) => c.label), ['현재', '-1%p', '+1%p', '+2%p'])
  const cur = r.cases[0], plus = r.cases[2]
  assert.equal(cur.payment, 1_909_661)
  near(plus.payment!, 2_114_989, 2)
  near(plus.remainingInterest, 272_706_533, 2_000)
  near(cur.remainingInterest, 211_108_302, 2_000)
  assert.equal(plus.interestDiff, plus.remainingInterest - cur.remainingInterest)
  assert.ok(r.cases[1].payment! < cur.payment!)
  assert.equal(plus.lastDate, '2054-03-15') // 원리금균등은 만기 유지, 상환액이 바뀜
})

test('다음 회차부터 적용 — 남은 잔액·회차로 다시 계산', () => {
  const r = simulateRates(loan(), st, TODAY, '2026-11-15', [1], [], undefined)
  const opening = 381_211_051 // 31회차 후 잔액(대출 탭과 같은 값)
  near(r.cases[1].payment!, Math.round(annuityPayment(opening, 5, 329)), 2)
})

test('금리 하한 0%와 직접 입력', () => {
  const r = simulateRates(loan({ rate: 0.5 }), st, TODAY, '2026-11-15', [-1], [3.2], undefined)
  assert.equal(r.cases[1].rate, 0)
  assert.equal(r.cases[1].floored, true)
  assert.equal(r.cases[2].label, '직접 3.2%')
  assert.equal(r.cases[2].rate, 3.2)
})

test('원금균등은 원금 고정·이자만 변경, 만기일시는 이자만', () => {
  const ep = simulateRates(loan({ repaymentMethod: '원금균등' }), st, TODAY, '2026-11-15', [1], [], undefined)
  assert.ok(ep.cases[1].paymentDiff! > 0)
  const bullet = simulateRates(loan({ repaymentMethod: '만기일시상환' }), st, TODAY, '2026-11-15', [1], [], undefined)
  near(bullet.cases[1].payment! - bullet.cases[0].payment!, 400_000_000 * 0.01 / 12, 2)
})

test('계산 불가 대출은 오류', () => {
  assert.ok(simulateRates(loan({ repaymentMethod: '기타' }), st, TODAY, TODAY, [1], [], undefined).error)
})

test('위험 문구: 변동금리(또는 고정 끝난 혼합)만 +1%p 월 증가 합', () => {
  const r = rateRiskPlusOne([
    loan({ rateType: '변동' }),
    loan({ id: 'l2', rateType: '고정' }),
    loan({ id: 'l3', rateType: '혼합', fixedUntil: '2030-01-01' }),
    loan({ id: 'l4', rateType: '변동', status: '만기' })
  ], st, TODAY, TODAY)
  assert.equal(r.count, 1)
  assert.ok(r.monthlyIncrease > 200_000 && r.monthlyIncrease < 260_000)
})
