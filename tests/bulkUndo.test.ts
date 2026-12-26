// 선택 모드 일괄 편집 되돌리기 — utils/txTable.ts mergeUndoDelete를 삭제 없이 쓰는 경우 (useExpenses.withUndo)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeUndoDelete } from '../utils/txTable.ts'
import type { Transaction } from '../utils/types.ts'

const T = (id: string, day: number, category = '식비') => ({ id, date: new Date(2026, 11, day), category }) as Transaction

test('일괄로 바꾼 거래를 되돌리고, 그 뒤 다시 고친 거래와 새 거래는 지킨다', () => {
  const before = [T('a', 1), T('b', 2), T('c', 3)]
  const after = [{ ...before[0]!, category: '마트' }, { ...before[1]!, category: '마트' }, before[2]!]
  const now = [after[0]!, { ...after[1]!, category: '교육' }, after[2]!, T('new', 4)]
  assert.deepEqual(mergeUndoDelete(now, before, after, new Set()).map((t) => [t.id, t.category]), [['a', '식비'], ['b', '교육'], ['c', '식비'], ['new', '식비']])
})
test('편집 뒤 삭제한 거래를 되살리지 않는다', () => {
  const before = [T('a', 1), T('b', 2)]
  const after = before.map((t) => ({ ...t, category: '마트' }))
  assert.deepEqual(mergeUndoDelete([after[0]!], before, after, new Set()).map((t) => t.id), ['a'])
})
