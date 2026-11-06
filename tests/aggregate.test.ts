import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bucketByPeriod, bucketByCategory, bucketByPayment, computeKPIs, computeSavings, monthlyCategoryStack, summarizeFixedVariable } from '../utils/aggregate.ts'
import { deriveFields } from '../utils/classify.ts'
import type { Transaction } from '../utils/types.ts'

let seq = 0
const T = (date: string, category: string, amount: number, extra: Partial<Transaction> = {}): Transaction => {
  const d = new Date(`${date}T00:00:00`)
  return { id: `a${++seq}`, date: d, description: category, amount, category, paymentMethod: '카드A', costType: '변동비', ...deriveFields(d), ...extra } as Transaction
}

const sample = [
  T('2026-01-05', '식비', 10000),
  T('2026-01-20', '통신비', 50000, { costType: '고정비', paymentMethod: '계좌' }),
  T('2026-02-03', '식비', 30000),
  T('2026-04-01', '여행', 400000)
]

test('bucketByPeriod: 월·분기 합계와 고정/변동 분리, 라벨 오름차순', () => {
  const m = bucketByPeriod(sample, 'monthly')
  assert.deepEqual(m.map((b) => b.label), ['2026-01', '2026-02', '2026-04'])
  assert.deepEqual(m[0], { label: '2026-01', total: 60000, fixed: 50000, variable: 10000, count: 2 })
  const q = bucketByPeriod(sample, 'quarterly')
  assert.deepEqual(q.map((b) => [b.label, b.total]), [['2026-Q1', 90000], ['2026-Q2', 400000]])
})

test('bucketByCategory: 합계 내림차순, 비중 합 1, 0원 카테고리 제외', () => {
  const rows = bucketByCategory([...sample, T('2026-01-01', '빈', 0)])
  assert.deepEqual(rows.map((r) => r.category), ['여행', '통신비', '식비'])
  assert.equal(rows.find((r) => r.category === '식비')!.count, 2)
  assert.ok(Math.abs(rows.reduce((s, r) => s + r.share, 0) - 1) < 1e-9)
})

test('bucketByPayment: labelOf로 집계 키를 바꿀 수 있다', () => {
  const rows = bucketByPayment(sample, (t) => (t.category === '식비' ? '지역화폐' : t.paymentMethod))
  assert.deepEqual(rows.map((r) => [r.method, r.total]), [['카드A', 400000], ['계좌', 50000], ['지역화폐', 40000]])
})

test('computeKPIs: 월평균은 거래가 있는 달 수로 나눈다', () => {
  const k = computeKPIs(sample)
  assert.equal(k.total, 490000)
  assert.equal(k.fixed, 50000)
  assert.equal(k.avgMonthly, 490000 / 3)
  assert.equal(k.topCategory, '여행')
  assert.equal(computeKPIs([]).total, 0)
})

test('computeSavings: 월 환산 분모는 필터 범위 전체 개월 수', () => {
  const s = computeSavings([T('2026-01-10', '적금', 300000)], ['2026-01', '2026-02', '2026-03'])
  assert.equal(s.total, 300000)
  assert.equal(s.monthly, 100000)
  assert.equal(s.months, 3)
})

test('summarizeFixedVariable / monthlyCategoryStack', () => {
  const fv = summarizeFixedVariable(sample)
  assert.equal(fv.total, 490000)
  assert.ok(Math.abs(fv.fixedShare - 50000 / 490000) < 1e-9)
  const st = monthlyCategoryStack(sample, 2)
  assert.deepEqual(st.categories, ['여행', '통신비', '기타'])
  assert.deepEqual(st.months, ['2026-01', '2026-02', '2026-04'])
  assert.deepEqual(st.data[2], [10000, 30000, 0])         // 상위 2개 밖(식비)은 '기타'로
})

test('computeKPIs: 날짜순이 아닌 목록에서도 기간은 최소~최대 날짜다 (수기 추가 거래가 끝에 붙은 경우)', () => {
  const k = computeKPIs([T('2026-11-01', '식비', 1000), T('2026-11-20', '식비', 1000), T('2026-11-03', '식비', 500)])
  assert.equal(k.dateRange.start?.getDate(), 1)
  assert.equal(k.dateRange.end?.getDate(), 20)
})
