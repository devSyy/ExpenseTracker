import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildDormancyIndex, dormancyOf, monthsBefore, type DormancyTx } from '../utils/cardDormancy.ts'

const tx = (pm: string, date: string, memberId = 'h'): DormancyTx => ({ paymentMethod: pm, date: new Date(date + 'T12:00:00'), memberId })

test('monthsBefore: 말일 넘침은 그 달 말일로', () => {
  const d = monthsBefore(new Date(2026, 7, 31), 6)   // 8/31 → 2/28
  assert.equal(d.getMonth(), 1)
  assert.equal(d.getDate(), 28)
})

test('dormancyOf: 결제수단이 연결되지 않은 카드는 판정하지 않는다', () => {
  assert.equal(dormancyOf([], buildDormancyIndex([tx('A', '2026-10-01')])), null)
  assert.equal(dormancyOf(undefined, buildDormancyIndex([])), null)
})

test('dormancyOf: 기준일에서 6개월 넘게 쓰지 않았으면 미사용 추정', () => {
  const idx = buildDormancyIndex([tx('A', '2026-02-15'), tx('B', '2026-10-01')])
  const d = dormancyOf(['A'], idx)!
  assert.equal(d.dormant, true)
  assert.equal(d.lastUsedAt!.getMonth(), 1)
  assert.equal(dormancyOf(['B'], idx)!.dormant, false)
})

test('dormancyOf: 6개월 경계 — 정확히 6개월 전이면 아직 사용 중', () => {
  const idx = buildDormancyIndex([tx('A', '2026-04-01'), tx('B', '2026-10-01')])
  assert.equal(dormancyOf(['A'], idx)!.dormant, false)
  const idx2 = buildDormancyIndex([tx('A', '2026-03-31'), tx('B', '2026-10-01')])
  assert.equal(dormancyOf(['A'], idx2)!.dormant, true)
})

test('dormancyOf: 기준일은 오늘이 아니라 그 카드 거래를 올린 가족의 마지막 거래일', () => {
  // 아내가 3월 이후 내역을 안 올렸다 — 아내 카드는 아내 마지막 거래(3월) 기준이라 미사용이 아니다
  const idx = buildDormancyIndex([tx('W', '2026-03-10', 'w'), tx('H', '2026-10-01', 'h')])
  const d = dormancyOf(['W'], idx)!
  assert.equal(d.dormant, false)
  assert.equal(d.refDate!.getMonth(), 2)
})

test('dormancyOf: 연결 결제수단이 여럿이면 가장 최근 사용 기준', () => {
  const idx = buildDormancyIndex([tx('A', '2025-01-01'), tx('A2', '2026-09-01'), tx('B', '2026-10-01')])
  assert.equal(dormancyOf(['A', 'A2'], idx)!.dormant, false)
})

test('dormancyOf: 사용 이력이 아예 없으면 미사용 추정 (가족 전체 마지막 거래 기준)', () => {
  const d = dormancyOf(['X'], buildDormancyIndex([tx('B', '2026-10-01')]))!
  assert.equal(d.dormant, true)
  assert.equal(d.lastUsedAt, null)
})

test('dormancyOf: 거래가 전혀 없으면 판단 보류', () => {
  const d = dormancyOf(['X'], buildDormancyIndex([]))!
  assert.equal(d.dormant, false)
})
