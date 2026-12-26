// 거래내역 표 보기 설정 정규화 — repositories/txTableViewRepository.ts normalizeTxTableView
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeTxTableView } from '../repositories/txTableViewRepository.ts'

test("구버전 저장값에는 '올린 사람' 컬럼을 켜 주고, 끈 다른 컬럼은 그대로 둔다", () => {
  const v = normalizeTxTableView({ columns: ['date', 'description', 'amount'] })!
  assert.ok(v.columns.includes('member'))
  assert.ok(!v.columns.includes('category'))
})

test("새 버전에서 끈 '올린 사람'은 다시 불러와도 꺼져 있다", () => {
  const v = normalizeTxTableView({ columns: ['date', 'description', 'amount'] })!
  const saved = { ...v, columns: v.columns.filter((c) => c !== 'member') }
  const again = normalizeTxTableView(JSON.parse(JSON.stringify(saved)))!
  assert.ok(!again.columns.includes('member'))
})
