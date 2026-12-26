// 거래내역 필터 저장 — utils/savedFilters.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { describeFilter, fromRelativePeriod, normalizeSavedFilters, toRelativePeriod, upsertFilter } from '../utils/savedFilters.ts'

const now = new Date(2026, 11, 26)
const values = (v: object = {}) => normalizeSavedFilters([{ id: 'x', name: 'x', values: v }])[0]!.values

test('이번 달·올해는 상대값으로 저장돼 달이 바뀌면 따라간다', () => {
  const v = toRelativePeriod(2026, 12, now)
  assert.deepEqual(v, { year: 'this', month: 'this' })
  assert.deepEqual(fromRelativePeriod(v, new Date(2027, 0, 5)), { year: 2027, month: 1 })
  assert.deepEqual(toRelativePeriod(2026, 'all', now), { year: 'this', month: 'all' })
})
test('지난 달과 전체 기간은 그대로 저장한다', () => {
  assert.deepEqual(toRelativePeriod(2026, 11, now), { year: 2026, month: 11 })
  assert.deepEqual(toRelativePeriod('all', 'all', now), { year: 'all', month: 'all' })
})
test('잘못된 저장값은 버리거나 전체로 바꾼다', () => {
  assert.deepEqual(normalizeSavedFilters(null), [])
  const r = normalizeSavedFilters([null, { id: 'a' }, { id: 'a', name: ' 마트 ', values: { month: 13, status: 'x', payments: ['카드', 1, '카드'] } }, { id: 'a', name: '중복' }])
  assert.equal(r.length, 1)
  assert.deepEqual([r[0]!.name, r[0]!.values.month, r[0]!.values.status, r[0]!.values.payments], ['마트', 'all', 'all', ['카드']])
})
test('같은 이름으로 저장하면 자리를 지키고 값만 바꾼다', () => {
  const one = upsertFilter([], '마트', values(), '1')
  const two = upsertFilter(upsertFilter(one, '외식', values(), '2'), ' 마트 ', values({ category: '식비' }), '3')
  assert.deepEqual(two.map((f) => [f.id, f.values.category]), [['1', '식비'], ['2', 'all']])
})
test('조건 요약', () => {
  assert.equal(describeFilter(values({ year: 'this', month: 'this', category: '식비', amountMin: '10,000', status: 'all' })), "이번 달 · 식비 · 10,000~원")
  assert.equal(describeFilter(values({ year: 2025, month: 3, members: ['m1', 'gone'] }), (id) => (id === 'm1' ? '엄마' : '')), '2025년 3월 · 엄마')
})
