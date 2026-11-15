import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  cardPeriodLabel, cardPeriodOptions, inPeriod, inactiveUploads, isYearPeriod, matchesCardPeriod, periodToFilters
} from '../utils/cardLink.ts'

const NOW = new Date(2026, 10, 15, 3, 0, 0) // 2026-11-15 03:00 로컬

test('periodToFilters: current는 로컬 기준 이번 달', () => {
  assert.deepEqual(periodToFilters('current', NOW), { year: 2026, month: 11 })
  // 매월 1일 새벽(UTC로는 전달)에도 로컬 월
  assert.deepEqual(periodToFilters('current', new Date(2026, 11, 1, 0, 30)), { year: 2026, month: 12 })
})

test('periodToFilters: all은 전체 기간', () => {
  assert.deepEqual(periodToFilters('all', NOW), { year: 'all', month: 'all' })
})

test('periodToFilters: YYYY-MM은 그 연·월', () => {
  assert.deepEqual(periodToFilters('2025-03', NOW), { year: 2025, month: 3 })
})

test('periodToFilters: 알 수 없는 값은 이번 달', () => {
  for (const p of [undefined, null, '', '2025-13', '2025-3', 'abc']) {
    assert.deepEqual(periodToFilters(p as string, NOW), { year: 2026, month: 11 })
  }
})

test('inPeriod: 연·월 필터 판정', () => {
  const t = { year: 2026, month: 11 }
  assert.equal(inPeriod(t, { year: 'all', month: 'all' }), true)
  assert.equal(inPeriod(t, { year: 2026, month: 11 }), true)
  assert.equal(inPeriod(t, { year: 2026, month: 10 }), false)
  assert.equal(inPeriod(t, { year: 2025, month: 'all' }), false)
})

test('inactiveUploads: 꺼진 구성원이 올린 거래만 구성원별로, 많은 순', () => {
  const txs = [{ memberId: 'h' }, { memberId: 'w' }, { memberId: 'h' }, { memberId: 'k' }, {}]
  const active = (id?: string) => id === 'w' || id === undefined
  assert.deepEqual(inactiveUploads(txs, active), [
    { memberId: 'h', count: 2 },
    { memberId: 'k', count: 1 }
  ])
  assert.deepEqual(inactiveUploads(txs, () => true), [])
})

test('periodToFilters: YYYY는 그 연도 전체', () => {
  assert.deepEqual(periodToFilters('2025', NOW), { year: 2025, month: 'all' })
})

test('isYearPeriod: 네 자리 연도만', () => {
  assert.equal(isYearPeriod('2026'), true)
  for (const p of ['2026-11', 'all', 'current', '26', '', null, undefined]) assert.equal(isYearPeriod(p), false)
})

test('matchesCardPeriod: 이번 달·전체·연도·월', () => {
  assert.equal(matchesCardPeriod('2026-11', 'current', NOW), true)
  assert.equal(matchesCardPeriod('2026-10', 'current', NOW), false)
  assert.equal(matchesCardPeriod('2019-01', 'all', NOW), true)
  assert.equal(matchesCardPeriod('2026-01', '2026', NOW), true)
  assert.equal(matchesCardPeriod('2026-12', '2026', NOW), true)
  assert.equal(matchesCardPeriod('2025-12', '2026', NOW), false)
  assert.equal(matchesCardPeriod('2026-03', '2026-03', NOW), true)
  assert.equal(matchesCardPeriod('2026-04', '2026-03', NOW), false)
})

test('cardPeriodLabel: 올해 표시', () => {
  assert.equal(cardPeriodLabel('2026', NOW), '2026년 (올해)')
  assert.equal(cardPeriodLabel('2025', NOW), '2025년')
  assert.equal(cardPeriodLabel('current', NOW), '2026-11 (이번 달)')
  assert.equal(cardPeriodLabel('all', NOW), '전체 기간')
  assert.equal(cardPeriodLabel('2025-03', NOW), '2025-03')
})

test('cardPeriodOptions: 거래 월에서 연도·월 선택지 (최신순, 잘못된 값 무시)', () => {
  const r = cardPeriodOptions(['2025-11', '2026-02', '2026-01', '2025-11', '', 'bad'])
  assert.deepEqual(r.years, ['2026', '2025'])
  assert.deepEqual(r.months, ['2026-02', '2026-01', '2025-11'])
})
