// 거래 삭제 되돌리기 — utils/txTable.ts mergeUndoDelete
// 앱의 정규화(환불 짝 정리)를 삭제·되돌리기 양쪽에 똑같이 거쳐 삭제 전과 같은 상태로 돌아오는지 본다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeUndoDelete } from '../utils/txTable.ts'
import { classifyRefunds, linkLegacyRefundPeers, unlinkStaleRefunds } from '../utils/refund.ts'
import type { Transaction } from '../utils/types.ts'

const T = (id: string, date: string, description: string, amount: number): Transaction => ({
  id, date: new Date(`${date}T00:00:00`), description, amount: Math.abs(amount), negativeAmount: amount < 0,
  category: '식비', paymentMethod: '카드A', costType: '변동비'
} as Transaction)

/** useExpenses의 동기 감시자 tidyRefundPairs와 같은 정규화 */
const normalize = (l: Transaction[]) => unlinkStaleRefunds(linkLegacyRefundPeers(l))
/** 비교용 — 짝 관련 필드만 */
const pairs = (l: Transaction[]) => l.map((t) => [t.id, t.category, t.refundPair ?? null, t.refundPeer ?? null, t.refund ?? null])
/** 지출 합계 — 환불 행·환불 짝은 상계, 그 밖의 음수는 지출 */
const spend = (l: Transaction[]) => l.filter((t) => t.category !== '환불' && !t.refundPair).reduce((s, t) => s + t.amount, 0)

function base() {
  return classifyRefunds([T('a', '2026-01-01', '쿠팡', 30000), T('b', '2026-01-03', '쿠팡 취소', -30000), T('c', '2026-01-05', '마트', 5000)]).transactions
}

for (const del of ['a', 'b']) {
  test(`환불 짝의 ${del === 'a' ? '원래 결제를' : '환불 행을'} 지웠다 되돌리면 짝과 지출 합계가 삭제 전과 같다`, () => {
    const before = base()
    const afterDelete = normalize(before.filter((t) => t.id !== del))
    assert.notDeepEqual(pairs(afterDelete.filter((t) => t.id !== 'c')), pairs(before.filter((t) => t.id !== del && t.id !== 'c')))
    const restored = normalize(mergeUndoDelete(afterDelete, before, afterDelete, new Set([del])))
    assert.deepEqual(pairs(restored), pairs(before))
    assert.equal(spend(restored), spend(before))
    assert.equal(spend(restored), 5000)
  })
}

test('삭제 뒤 사용자가 고친 행은 되돌리기가 덮어쓰지 않는다', () => {
  const before = base()
  const afterDelete = normalize(before.filter((t) => t.id !== 'b'))
  const now = afterDelete.map((t) => (t.id === 'c' ? { ...t, category: '생활용품' } : t))
  const restored = mergeUndoDelete(now, before, afterDelete, new Set(['b']))
  assert.equal(restored.find((t) => t.id === 'c')!.category, '생활용품')
  assert.ok(restored.some((t) => t.id === 'b'))
})

test('지운 행이 (미러 동기화로) 이미 다시 생겼으면 삭제 전 행으로 바꾸고 중복을 만들지 않는다', () => {
  const before = base().map((t) => (t.id === 'c' ? { ...t, excluded: true } : t))
  const afterDelete = before.filter((t) => t.id !== 'c')
  const now = [...afterDelete, { ...T('c', '2026-01-05', '마트', 5000) }]   // 동기화가 새로 만든 행 — excluded 정보 없음
  const restored = mergeUndoDelete(now, before, afterDelete, new Set(['c']))
  assert.equal(restored.filter((t) => t.id === 'c').length, 1)
  assert.equal(restored.find((t) => t.id === 'c')!.excluded, true)
  assert.deepEqual(restored.map((t) => t.id), ['a', 'b', 'c'])
})
