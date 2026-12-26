// 거래내역 표의 검색·환불 필터·페이지 입력 — utils/txTable.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clampPage, isNegativeOrRefund, matchesTerms, searchTerms } from '../utils/txTable.ts'
import type { Transaction } from '../utils/types.ts'

const hay = 'cu 편의점 식비 롯데카드 변동비  16800 2026-12-15 #여행'
const hit = (q: string) => matchesTerms(hay, searchTerms(q))

test('금액·날짜·태그를 흔한 표기로 찾는다', () => {
  for (const q of ['16800', '16,800', '16,800원', '₩16,800', '2026.12.15', '2026/12/15', '2026.12', '12/15', '12-15', '2026-12', '#여행', '여행', 'CU 16,800원']) assert.ok(hit(q), q)
})
test('다른 값은 걸리지 않고, 모든 낱말이 맞아야 한다', () => {
  for (const q of ['16,900원', '2026.12.16', '1/15', '12/5', '#출장', 'cu 마트']) assert.ok(!hit(q), q)
})
test('빈 검색어는 전부 통과하고, 내용에 적힌 표기 그대로도 찾는다', () => {
  assert.ok(hit('  '))
  assert.ok(matchesTerms('1000원샵 12/15 예약', searchTerms('1000원 12/15')))
})
test('양수로 들어온 환불도 음수/환불만에 걸린다', () => {
  const t = (p: Partial<Transaction>) => isNegativeOrRefund(p as Transaction)
  assert.ok(t({ category: '환불', negativeAmount: false }))
  assert.ok(t({ category: '식비', negativeAmount: true }))
  assert.ok(!t({ category: '식비' }))
})
test('페이지 입력은 범위로 맞추고 숫자가 아니면 무시한다', () => {
  assert.deepEqual(['999', '0', '3', '2.9', '', 'x'].map((s) => clampPage(s, 4)), [4, 1, 3, 2, null, null])
})
