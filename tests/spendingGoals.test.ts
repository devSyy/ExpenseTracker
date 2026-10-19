import { test } from 'node:test'
import assert from 'node:assert/strict'
import { categoryBudgetRows, isValidGoals, normalizeCategoryBudgets, recentCategoryAverages } from '../utils/spendingGoals.ts'

const D = (s: string) => new Date(`${s}T00:00:00`)
const T = (date: string, amount: number, category = '식비', oneOff?: boolean) => ({ date: D(date), amount, category, oneOff })

test('isValidGoals: categories 는 선택 — 구버전 저장값도 통과, 잘못된 값은 거부', () => {
  const base = { monthly: 0, overrides: { quarter: null, half: null, year: null } }
  assert.equal(isValidGoals(base), true)
  assert.equal(isValidGoals({ ...base, categories: { 식비: 300000 } }), true)
  assert.equal(isValidGoals({ ...base, categories: { 식비: -1 } }), false)
  assert.equal(isValidGoals({ ...base, categories: [1] }), false)
  assert.equal(isValidGoals({ ...base, categories: { 식비: '1' } }), false)
})

test('normalizeCategoryBudgets: 빈값·0·음수 제거, 이름 trim, 반올림', () => {
  assert.deepEqual(normalizeCategoryBudgets({ ' 식비 ': 300000.4, 교통: '', 쇼핑: 0, 여가: -5, 통신: '55000' }), { 식비: 300000, 통신: 55000 })
  assert.deepEqual(normalizeCategoryBudgets(undefined), {})
})

test('categoryBudgetRows: 진행 중인 달은 페이스로 warn, 넘으면 over, 사용률 높은 순', () => {
  const today = D('2026-04-10') // 30일 중 10일 경과
  const txs = [T('2026-04-02', 50000), T('2026-04-05', 20000, '교통'), T('2026-04-08', 130000, '쇼핑'), T('2026-03-30', 999999)]
  const rows = categoryBudgetRows(txs, { 식비: 120000, 교통: 90000, 쇼핑: 100000, 여가: 50000 }, 2026, 4, today)
  assert.deepEqual(rows.map((r) => r.category), ['쇼핑', '식비', '교통', '여가'])
  const by = Object.fromEntries(rows.map((r) => [r.category, r]))
  assert.equal(by['쇼핑']!.status, 'over')
  assert.equal(by['식비']!.status, 'warn') // 50,000 > 120,000 × 10/30
  assert.equal(by['식비']!.used, 50000)
  assert.equal(by['교통']!.status, 'prog')
  assert.equal(by['여가']!.used, 0)
  assert.equal(by['쇼핑']!.remaining, -30000)
  assert.equal(Math.round(by['식비']!.pace), 40000)
})

test('categoryBudgetRows: 끝난 달은 ok, 예산 없으면 빈 목록', () => {
  const rows = categoryBudgetRows([T('2026-03-03', 10000)], { 식비: 50000 }, 2026, 3, D('2026-04-10'))
  assert.equal(rows[0]!.status, 'ok')
  assert.equal(rows[0]!.pace, 50000)
  assert.deepEqual(categoryBudgetRows([T('2026-03-03', 10000)], {}, 2026, 3, D('2026-04-10')), [])
})

test('recentCategoryAverages: 이번 달·일회성 제외, 완료된 3개월 평균', () => {
  const txs = [
    T('2026-01-05', 90000), T('2026-02-05', 60000), T('2026-03-05', 150000),
    T('2026-03-06', 900000, '식비', true), // 일회성 — 제외
    T('2026-04-01', 500000), // 이번 달 — 제외
    T('2025-12-31', 500000) // 범위 밖
  ]
  const avg = recentCategoryAverages(txs, D('2026-04-15'))
  assert.equal(avg.get('식비'), 100000)
  assert.equal(avg.size, 1)
})
