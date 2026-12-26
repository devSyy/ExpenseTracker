// 수입/지출 관리 ↔ 대시보드 미러 규칙 — utils/ieMirror.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeMirror, mirrorPatch } from '../utils/ieMirror.ts'
import type { Transaction } from '../utils/types.ts'

const T = (p: Partial<Transaction>) => ({ id: 'ie::a', ieSourceId: 'a', category: '식비', paymentMethod: '카드', costType: '변동비', excluded: false, ...p }) as Transaction
const isIncome = (c: string) => c === '급여'

test('대시보드에서 카테고리를 바꾸면 원본의 수입/지출 구분도 따라간다', () => {
  assert.deepEqual(mirrorPatch(T({}), T({ category: '급여' }), isIncome), { category: '급여', kind: '수입' })
  assert.deepEqual(mirrorPatch(T({ category: '급여' }), T({}), isIncome), { category: '식비', kind: '지출' })
})
test('카테고리가 그대로면 구분은 건드리지 않고, 바뀐 게 없으면 null', () => {
  assert.deepEqual(mirrorPatch(T({}), T({ note: '메모' }), isIncome), { note: '메모' })
  assert.equal(mirrorPatch(T({}), T({ costType: '고정비' }), isIncome), null)
})
test('수입을 지출로 고치면 자동으로 켜졌던 제외가 풀린다', () => {
  assert.equal(mergeMirror(T({ category: '급여', excluded: true }), T({}), isIncome).excluded, false)
})
test('사용자가 켠 제외와 환불 자동 제외는 유지한다', () => {
  assert.equal(mergeMirror(T({ excluded: true }), T({ category: '마트' }), isIncome).excluded, true)
  assert.equal(mergeMirror(T({ category: '급여', excluded: true, autoExcludeApplied: true }), T({}), isIncome).excluded, true)
})
test('구분은 카테고리가 그대로면 대시보드에서 고른 값, 바뀌면 새 카테고리 기본값', () => {
  assert.equal(mergeMirror(T({ costType: '고정비' }), T({}), isIncome).costType, '고정비')
  assert.equal(mergeMirror(T({ costType: '고정비' }), T({ category: '마트' }), isIncome).costType, '변동비')
})
