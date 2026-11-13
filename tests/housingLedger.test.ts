// 실행: npm test — 가계부 연동: 원리금 분할(이중집계 방지)·상환 거래 찾기·캘린더 일정 (설계 §8)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  LOAN_INTEREST_CATEGORY, LOAN_PRINCIPAL_CATEGORY, PRINCIPAL_ROW_SUFFIX,
  applyLoanSplits, checkSplit, findUnsplitLoanTxs, housingMilestones, matchLoanTx, suggestedSplit
} from '../utils/housingLedger.ts'
import { bucketByCategory, computeKPIs } from '../utils/aggregate.ts'
import { defaultHousingState, type HousingState } from '../utils/housingData.ts'
import { loanPath } from '../utils/housingSim.ts'
import type { Transaction } from '../utils/types.ts'
import type { Loan } from '../composables/useLoans.ts'

const TODAY = '2026-11-13'
const tx = (over: Partial<Transaction> = {}): Transaction => ({
  id: 't1', date: new Date('2026-10-15T00:00:00'), description: 'A은행 주택담보대출', amount: 1_909_661,
  category: '미분류', paymentMethod: '계좌', costType: '변동비', year: 2026, month: 10, monthLabel: '2026-10', ...over
} as Transaction)
const loan = (over: Partial<Loan> = {}): Loan => ({
  id: 'l1', type: '주택담보대출', institution: 'A은행', product: '주담대', balance: 383_000_000, limit: 0,
  rate: 4, repaymentMethod: '원리금균등', maturityDate: '2054-03-15', monthlyPayment: 0, status: '정상', note: '',
  originalAmount: 400_000_000, startDate: '2024-03-15', firstPayDate: '2024-04-15', payDay: 15, houseId: 'h1', ...over
})
const split = { loanId: 'l1', principal: 636_838, interest: 1_272_823 }

test('분할: 이자 행(대출이자·고정비) + 원금 행(대출원금상환), 분할 없는 거래는 같은 객체 그대로', () => {
  const other = tx({ id: 't2', amount: 5_000, category: '식비' })
  const out = applyLoanSplits([tx(), other], { t1: split })
  assert.equal(out.length, 3)
  assert.equal(out[0].id, 't1')
  assert.equal(out[0].amount, 1_272_823)
  assert.equal(out[0].category, LOAN_INTEREST_CATEGORY)
  assert.equal(out[0].costType, '고정비')
  assert.equal(out[1].id, `t1${PRINCIPAL_ROW_SUFFIX}`)
  assert.equal(out[1].amount, 636_838)
  assert.equal(out[1].category, LOAN_PRINCIPAL_CATEGORY)
  assert.equal(out[1].excluded, true)
  assert.equal(out[2], other)
  assert.equal(applyLoanSplits([other], {})[0], other)
})

test('분할 전/후 총지출 차이 = 원금 (원금은 이체라 지출 집계에서 빠진다)', () => {
  const list = [tx({ category: LOAN_INTEREST_CATEGORY }), tx({ id: 't2', amount: 50_000, category: '식비' })]
  const before = computeKPIs(list).total
  // 지출 계산 목록은 이체 유형(원금 행)을 뺀다 — useExpenses.filtered와 같은 판정을 흉내낸다
  const after = computeKPIs(applyLoanSplits(list, { t1: split }).filter((t) => t.category !== LOAN_PRINCIPAL_CATEGORY)).total
  assert.equal(before - after, split.principal)
  const cats = bucketByCategory(applyLoanSplits(list, { t1: { ...split, fee: 1_000, interest: 1_271_823 } }).filter((t) => t.category !== LOAN_PRINCIPAL_CATEGORY))
  assert.equal(cats.find((c) => c.category === LOAN_INTEREST_CATEGORY)!.total, 1_272_823) // 이자 + 수수료
})

test('분할: 수입/지출 미러 거래(ie::)도 같은 분할을 쓰고, 음수 금액이면 부호를 따르고, 지출 제외 표시는 유지', () => {
  const mirror = applyLoanSplits([tx({ id: 'ie::t1' })], { t1: split })
  assert.equal(mirror.length, 2)
  const neg = applyLoanSplits([tx({ amount: -1_909_661 })], { t1: split })
  assert.equal(neg[0].amount, -1_272_823)
  assert.equal(neg[1].amount, -636_838)
  const ex = applyLoanSplits([tx({ excluded: true })], { t1: split })
  assert.equal(ex[0].excluded, true)
  const noPrincipal = applyLoanSplits([tx({ amount: 1_272_823 })], { t1: { ...split, principal: 0 } })
  assert.equal(noPrincipal.length, 1)
})

test('분할 검증: 합이 거래 금액과 같아야 함(부호 무시)', () => {
  assert.equal(checkSplit(1_909_661, split), null)
  assert.equal(checkSplit(-1_909_661, split), null)
  assert.ok(checkSplit(1_909_000, split)!.includes('달라요'))
  assert.ok(checkSplit(0, split))
  assert.ok(checkSplit(1, { principal: -1, interest: 2 }))
})

test('상환 거래 찾기: 금액 ±1%·날짜 ±10일·금융기관명/대출 단어', () => {
  const st: HousingState = defaultHousingState()
  const p = loanPath(loan(), st, TODAY, TODAY)
  const refs = [{ loan: loan(), rows: p.result.rows }]
  const m = matchLoanTx({ date: '2026-10-15', amount: 1_909_661, description: 'A은행 자동이체' }, refs)!
  assert.equal(m.seq, 31)
  assert.equal(m.diff, 0)
  assert.equal(m.principal + m.interest, 1_909_661)
  assert.equal(matchLoanTx({ date: '2026-10-15', amount: 1_909_661, description: '편의점' }, refs), null)  // 이름 없음
  assert.equal(matchLoanTx({ date: '2026-10-15', amount: 1_700_000, description: '대출 상환' }, refs), null) // 금액 차이
  assert.equal(matchLoanTx({ date: '2026-11-05', amount: 1_909_661, description: '대출' }, refs)!.seq, 32)  // 가까운 회차
  assert.equal(matchLoanTx({ date: '2026-10-15', amount: -1_909_661, description: '주담대' }, refs)!.seq, 31) // 음수 금액
})

test('금액이 예정과 다르면 이자는 그대로, 차이는 원금으로', () => {
  const m = { loanId: 'l1', seq: 31, date: '2026-10-15', principal: 636_838, interest: 1_272_823, fee: 0, diff: 10_000 }
  assert.deepEqual(suggestedSplit(1_919_661, m), { principal: 646_838, interest: 1_272_823, fee: 0 })
  assert.deepEqual(suggestedSplit(1_000_000, m), { principal: 0, interest: 1_000_000, fee: 0 })
})

test('캘린더 일정: 혼합금리 고정 종료·수수료 면제·계획한 중도상환(만기 대출 제외)', () => {
  const st: HousingState = { ...defaultHousingState(), loanEvents: [
    { id: 'p', loanId: 'l1', date: '2027-03-15', kind: 'prepay', amount: 10_000_000, mode: 'shorten', planned: true },
    { id: 'q', loanId: 'l1', date: '2025-03-15', kind: 'prepay', amount: 1, mode: 'shorten' },
    { id: 'r', loanId: 'x', date: '2027-03-15', kind: 'rateChange', rate: 5, planned: true }
  ] }
  const ms = housingMilestones([
    loan({ rateType: '혼합', fixedUntil: '2029-03-15', prepayFeePct: 1.2, prepayFeeUntil: '2027-03-15' }),
    loan({ id: 'x', status: '만기', rateType: '혼합', fixedUntil: '2029-01-01' })
  ], st)
  assert.deepEqual(ms.map((m) => [m.date, m.sub]), [
    ['2029-03-15', '고정금리 종료 — 이후 변동금리'],
    ['2027-03-15', '중도상환수수료 면제 시작'],
    ['2027-03-15', '계획: 중도상환']
  ])
  assert.equal(ms[2].amount, 10_000_000)
})

test('데이터 점검: 분할 안 된 대출 상환 — 이미 나눴거나 같은 회차가 거래로 연결됐으면 제외', () => {
  const p = loanPath(loan(), defaultHousingState(), TODAY, TODAY)
  const refs = [{ loan: loan(), rows: p.result.rows }]
  const txs = [
    { id: 'a', date: '2026-10-15', description: 'A은행 대출', amount: 1_909_661 },
    { id: 'b', date: '2026-09-15', description: 'A은행 대출', amount: 1_909_661 },
    { id: 'c', date: '2026-08-15', description: 'A은행 대출', amount: 1_909_661 },
    { id: 'd', date: '2026-08-15', description: '마트', amount: 1_909_661 }
  ]
  const list = findUnsplitLoanTxs(txs, refs, { b: split }, new Set(['l1#29']))
  assert.deepEqual(list.map((x) => x.id), ['a'])
  assert.equal(list[0].match.seq, 31)
})
