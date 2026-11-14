// 백업 알림 '오늘 닫기' — 로컬 날짜 기준 (docs/전체메뉴_기능오류_검수리포트_2026-11-15.md F-1)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defaultBackupMeta, reminderState, sameLocalDay } from '../utils/backupMeta.ts'

// 시각은 모두 로컬 시간으로 만든다 — 어느 시간대에서 돌려도 같은 뜻
const at = (h: number, m = 0, day = 15) => new Date(2026, 10, day, h, m)

test("'오늘 닫기'는 로컬 날짜가 바뀔 때까지 유지된다 (08:30에 닫고 09:30에도 숨김)", () => {
  const meta = { ...defaultBackupMeta(), snoozedAt: at(8, 30).toISOString() }
  assert.equal(reminderState(meta, true, at(8, 50)), 'none')
  assert.equal(reminderState(meta, true, at(9, 30)), 'none')
  assert.equal(reminderState(meta, true, at(23, 59)), 'none')
  assert.equal(reminderState(meta, true, at(0, 0, 16)), 'never')
})

test('밤 11시에 닫으면 다음 날 0시에 다시 뜬다', () => {
  const meta = { ...defaultBackupMeta(), snoozedAt: at(23).toISOString() }
  assert.equal(reminderState(meta, true, at(23, 30)), 'none')
  assert.equal(reminderState(meta, true, at(0, 1, 16)), 'never')
})

test('sameLocalDay: 빈 값·잘못된 값은 false', () => {
  assert.equal(sameLocalDay('', at(9)), false)
  assert.equal(sameLocalDay('garbage', at(9)), false)
})
