import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildReport, completenessOf, reportToText, totalsOf, type ReportTx } from '../utils/monthReport.ts'
import { detectCollectionGaps, type CheckTx } from '../utils/dataCheck.ts'

const R = (date: string, amount: number, extra: Partial<ReportTx> = {}): ReportTx => ({
  date: new Date(`${date}T00:00:00`),
  amount,
  category: '식비',
  paymentMethod: '카드A',
  costType: '변동비',
  description: '가게',
  kind: '지출',
  ...extra
})
const AFTER = new Date('2027-01-01T00:00:00') // 모든 테스트 달이 '지난 달'이 되도록

test('totalsOf: 일회성 지출은 합계에 남고 baseline 에서만 빠진다', () => {
  const t = totalsOf([R('2026-03-01', 10000), R('2026-03-02', 500000, { oneOff: true }), R('2026-03-03', 3000, { kind: '수입' })], 2026, 3)
  assert.equal(t.expense, 510000)
  assert.equal(t.oneOff, 500000)
  assert.equal(t.baseline, 10000)
  assert.equal(t.count, 2)
})

test('buildReport: excludeOneOff 이면 전월 비교·하루 평균이 정상 기준선 기준', () => {
  const txs = [R('2026-02-10', 300000), R('2026-03-10', 250000), R('2026-03-11', 800000, { oneOff: true })]
  const plain = buildReport(txs, 2026, 3, 0, { today: AFTER })
  assert.match(plain.insights[0]!, /^지출 1,050,000원 — 전월보다 750,000원\(250\.0%\) 늘었습니다/)
  assert.ok(plain.insights.some((s) => s.includes('정상 기준선은 250,000원')))
  assert.equal(plain.current.expense, 1050000)

  const base = buildReport(txs, 2026, 3, 0, { excludeOneOff: true, today: AFTER })
  assert.equal(base.excludeOneOff, true)
  assert.equal(base.current.expense, 1050000, '합계는 그대로')
  assert.match(base.insights[0]!, /^정상 기준선 지출 250,000원 — 전월보다 50,000원\(16\.7%\) 줄었습니다/)
  assert.equal(base.avgPerDay, 250000 / 31)
})

test('completenessOf: 해당 월 공백 판정이 있으면 gap, 전체 합계를 맨 앞에', () => {
  const gaps = [
    { paymentMethod: '카드A', month: '2026-03', count: 1, baseline: 10, ratio: 0.1 },
    { paymentMethod: '', month: '2026-03', count: 4, baseline: 20, ratio: 0.2 },
    { paymentMethod: '', month: '2026-01', count: 1, baseline: 20, ratio: 0.05 }
  ]
  const c = completenessOf(gaps, 2026, 3, true, AFTER)
  assert.equal(c.status, 'gap')
  assert.equal(c.gaps.length, 2)
  assert.equal(c.gaps[0]!.paymentMethod, '')
  assert.match(c.message, /거래 4건으로 직전 3개월 중앙값 20건의 20%/)
  assert.match(c.message, /카드A 1건\/평소 10건/)
  assert.equal(completenessOf(gaps, 2026, 2, true, AFTER).status, 'ok')
  assert.equal(completenessOf([], 2026, 2, false, AFTER).status, 'empty')
  assert.equal(completenessOf([], 2026, 2, true, new Date('2026-02-15T00:00:00')).status, 'partial')
})

test('buildReport: 공백 의심 달은 지출 감소를 칭찬하지 않는다 (detectCollectionGaps 재사용)', () => {
  // 1~4월 월 20건, 5월 3건(공백), 6월 20건 — 마지막 달은 판정하지 않으므로 6월까지 둔다
  const checks: CheckTx[] = []
  const reports: ReportTx[] = []
  let id = 0
  const add = (ym: string, n: number) => {
    for (let i = 0; i < n; i++) {
      const date = `${ym}-${String((i % 28) + 1).padStart(2, '0')}`
      checks.push({ id: `t${++id}`, date: new Date(`${date}T00:00:00`), description: '가게', amount: 10000, category: '식비', paymentMethod: '카드A' })
      reports.push(R(date, 10000))
    }
  }
  add('2026-01', 20); add('2026-02', 20); add('2026-03', 20); add('2026-04', 20); add('2026-05', 3); add('2026-06', 20)
  const gaps = detectCollectionGaps(checks)
  const may = buildReport(reports, 2026, 5, 0, { gaps, today: AFTER })
  assert.equal(may.completeness.status, 'gap')
  assert.ok(!may.insights.some((s) => s.includes('줄었습니다')), '감소 칭찬 문구 억제')
  assert.ok(may.insights[0]!.includes('수집 공백이 의심'))
  assert.ok(!may.insights.some((s) => s.includes('가장 많이 줄어든')))
  assert.match(reportToText(may), /데이터 완결성: 수집 공백 의심/)

  const apr = buildReport(reports, 2026, 4, 0, { gaps, today: AFTER })
  assert.equal(apr.completeness.status, 'ok')
})

test('buildReport: 카테고리 예산 사용률과 초과 인사이트', () => {
  const txs = [R('2026-03-01', 120000), R('2026-03-02', 30000, { category: '교통' })]
  const r = buildReport(txs, 2026, 3, 0, { categoryBudgets: { 식비: 100000, 교통: 60000 }, today: AFTER })
  const food = r.categories.find((c) => c.name === '식비')!
  assert.equal(food.budget, 100000)
  assert.equal(food.budgetPct, 120)
  assert.equal(r.categories.find((c) => c.name === '교통')!.budgetPct, 50)
  assert.ok(r.insights.some((s) => s.includes("'식비' 20,000원 초과")))
  const none = buildReport(txs, 2026, 3)
  assert.equal(none.categories[0]!.budget, null)
})

test('buildReport: 올린 구성원별 지출은 지출만 세고 합이 월 지출과 같다', () => {
  const txs = [
    R('2026-02-10', 40000, { memberId: 'b' }),
    R('2026-03-01', 10000, { memberId: 'a' }), R('2026-03-02', 20000, { memberId: 'b' }), R('2026-03-03', 5000, { memberId: 'b' }),
    R('2026-03-04', 900000, { memberId: 'a', kind: '수입' }), R('2026-03-05', 70000, { memberId: 'a', kind: '저축' })
  ]
  const r = buildReport(txs, 2026, 3, 0, { today: AFTER })
  assert.deepEqual(r.memberExpense, { current: { a: 10000, b: 25000 }, prev: { b: 40000 } })
  assert.equal(Object.values(r.memberExpense.current).reduce((s, v) => s + v, 0), r.current.expense)
  assert.equal(r.topTx[0]!.memberId, 'b')
})
