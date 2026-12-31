import { test } from 'node:test'
import assert from 'node:assert/strict'
import { progressCutoff, withinCutoff, cutoffSuffix, monthForYear } from '../utils/periodCompare.ts'

const today = new Date(2026, 10, 6) // 2026-11-06
const tx = (y: number, m: number, d: number) => ({ month: m, date: new Date(y, m - 1, d) })

test('progressCutoff: 진행 중인 이번 달·올해만 경계를 돌려준다', () => {
  assert.deepEqual(progressCutoff(2026, 11, today), { month: 11, day: 6 })
  assert.deepEqual(progressCutoff(2026, null, today), { month: 11, day: 6 })
  assert.equal(progressCutoff(2026, 10, today), null) // 끝난 달
  assert.equal(progressCutoff(2025, null, today), null) // 끝난 해
  assert.equal(progressCutoff(2025, 11, today), null)
})

test('withinCutoff: 직전 달은 같은 일자까지만, 직전 해는 같은 월/일까지만 센다', () => {
  const monthCut = { month: 10, day: 6 } // 지난달(10월) 같은 기간
  assert.equal(withinCutoff(tx(2026, 10, 6), monthCut), true)
  assert.equal(withinCutoff(tx(2026, 10, 7), monthCut), false)
  const yearCut = { month: 11, day: 6 } // 지난해 같은 기간 (~11/6)
  assert.equal(withinCutoff(tx(2025, 3, 31), yearCut), true)
  assert.equal(withinCutoff(tx(2025, 11, 6), yearCut), true)
  assert.equal(withinCutoff(tx(2025, 11, 7), yearCut), false)
  assert.equal(withinCutoff(tx(2025, 12, 1), yearCut), false)
  assert.equal(withinCutoff(tx(2025, 12, 31), null), true)
})

test('cutoffSuffix: 라벨에 붙는 같은 기간 표시', () => {
  assert.equal(cutoffSuffix({ month: 11, day: 6 }, 'month'), ' 1~6일')
  assert.equal(cutoffSuffix({ month: 11, day: 6 }, 'year'), ' ~11/6')
  assert.equal(cutoffSuffix(null, 'month'), '')
})

test('연도 변경: 새 연도에 없는 달은 전체로 풀고, 있는 달과 전체는 유지한다', () => {
  assert.equal(monthForYear(12, [1]), 'all')      // 2026년 12월 → 2027년 (1월만 있음)
  assert.equal(monthForYear(1, [6, 12]), 'all')   // 2027년 1월 → 2026년
  assert.equal(monthForYear(12, [1, 12]), 12)
  assert.equal(monthForYear('all', [1]), 'all')
})
