// 통계 — utils/spendingStats.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inRange, merchantStats, statRange, weekdayStats } from '../utils/spendingStats.ts'

const now = new Date(2026, 11, 26, 15)   // 토요일
const T = (id: string, m: number, d: number, amount: number, description = '스타벅스') => ({ id, date: new Date(2026, m - 1, d, 12), amount, description })
const ymd = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
const range = (p: Parameters<typeof statRange>[0], txs: ReturnType<typeof T>[] = []) => { const r = statRange(p, now, txs); return r && [ymd(r.from), ymd(r.to)] }

test('기간: 진행 중이면 오늘까지, 지난달은 말일까지, 전체는 첫 거래부터', () => {
  assert.deepEqual(range('thisMonth'), ['2026-12-1', '2026-12-26'])
  assert.deepEqual(range('lastMonth'), ['2026-11-1', '2026-11-30'])
  assert.deepEqual(range('last3'), ['2026-10-1', '2026-12-26'])
  assert.deepEqual(range('all', [T('a', 5, 3, 1), T('b', 2, 9, 1)]), ['2026-2-9', '2026-12-26'])
  assert.equal(range('all'), null)
})
test('기간의 첫날과 마지막 날을 모두 포함한다', () => {
  const r = statRange('lastMonth', now, [])
  assert.deepEqual(inRange([T('a', 10, 31, 1), T('b', 11, 1, 1), T('c', 11, 30, 1), T('d', 12, 1, 1)], r).map((t) => t.id), ['b', 'c'])
})
test('가맹점: 지점·PG 이름을 떼고 묶고, 나눈 거래는 한 건으로 센다', () => {
  const r = merchantStats([T('a', 12, 1, 5000, '스타벅스 강남점'), T('b', 12, 2, 7000, 'NAVERPAY 스타벅스'), T('c', 12, 3, 20000, '이마트 성수'), T('c::part1', 12, 3, 10000, '이마트 성수')])
  assert.deepEqual(r, [{ key: '이마트', total: 30000, count: 1, average: 30000 }, { key: '스타벅스', total: 12000, count: 2, average: 6000 }])
})
test('요일: 월요일부터, 하루 평균은 그 요일의 날 수로 나눈다', () => {
  const r = statRange('thisMonth', now, [])   // 12/1(화) ~ 12/26(토)
  const w = weekdayStats([T('a', 12, 1, 4000), T('b', 12, 8, 4000), T('c', 12, 26, 1000)], r)
  assert.equal(w.map((x) => x.label).join(''), '월화수목금토일')
  assert.deepEqual([w[1]!.total, w[1]!.days, w[1]!.perDay, w[1]!.count], [8000, 4, 2000, 2])
  assert.equal(w.reduce((s, x) => s + x.days, 0), 26)
  assert.ok(w[5]!.weekend && w[6]!.weekend && !w[4]!.weekend)
})
