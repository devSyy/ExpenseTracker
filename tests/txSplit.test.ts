// 거래 나누기 — utils/txSplit.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { baseTxId, expandParts, partsError, remapParts, validParts } from '../utils/txSplit.ts'
import { carryUserEdits } from '../utils/replaceCarry.ts'
import { isBulkProtected } from '../utils/txTable.ts'
import type { Transaction } from '../utils/types.ts'

const T = (p: Partial<Transaction> = {}) => ({ id: 'a', date: new Date(2026, 11, 1), description: '마트', amount: 50000, category: '마트', paymentMethod: '카드', costType: '변동비', ...p }) as Transaction
const splits = [{ category: '식비', amount: 30000 }, { category: '관리비', amount: 20000 }]
const cost = (c: string) => (c === '관리비' ? '고정비' : '변동비') as Transaction['costType']

test('나눈 거래는 카테고리별 행으로 펼치고 합계는 그대로다', () => {
  const rows = expandParts([T({ splits }), T({ id: 'b' })], cost)
  assert.deepEqual(rows.map((t) => [t.id, t.category, t.amount, t.costType]), [['a', '식비', 30000, '변동비'], ['a::part1', '관리비', 20000, '고정비'], ['b', '마트', 50000, '변동비']])
  assert.equal(baseTxId('a::part1'), 'a')
  assert.equal(baseTxId('a'), 'a')
})
test('나눈 거래가 없으면 같은 배열을 돌려준다', () => {
  const list = [T()]
  assert.equal(expandParts(list, cost), list)
})
test('필터에 맞는 몫만 남기고, 나누지 않은 거래는 거르지 않는다', () => {
  assert.deepEqual(expandParts([T({ splits }), T({ id: 'b' })], cost, (t) => t.category === '식비').map((t) => t.id), ['a', 'b'])
})
test('금액이 바뀌었거나 환불이 된 거래의 나누기는 무시한다', () => {
  assert.equal(validParts(T({ splits, amount: 40000 })), null)
  assert.equal(validParts(T({ splits, category: '환불' })), null)
  assert.equal(validParts(T({ splits, refundPair: 'origin' })), null)
})
test('대출 원리금 분할이 걸린 거래는 나누지 않는다', () => {
  const t = T({ splits })
  assert.deepEqual(expandParts([t], cost, undefined, () => true), [t])
})
test('카테고리 이름 변경을 몫에도 반영하고, 겹치면 합친다', () => {
  assert.deepEqual(remapParts(T({ splits }), '식비', '외식').splits!.map((p) => p.category), ['외식', '관리비'])
  const one = remapParts(T({ splits }), '식비', '관리비')
  assert.deepEqual([one.category, one.amount, one.splits], ['관리비', 50000, undefined])
  const t = T({ splits })
  assert.equal(remapParts(t, '없음', 'x'), t)
})
test('입력 검증', () => {
  assert.equal(partsError(50000, splits), null)
  assert.match(partsError(60000, splits)!, /10,000원이 남/)
  assert.match(partsError(40000, splits)!, /10,000원이 넘/)
  assert.match(partsError(2, [{ category: '식비', amount: 1 }, { category: '식비', amount: 1 }])!, /같은 카테고리/)
  assert.ok(partsError(50000, [splits[0]!]))
})
test('교체 저장에서 이어받고, 일괄 카테고리 변경에서는 보호한다', () => {
  assert.deepEqual(carryUserEdits(T({ splits }), T({ id: 'n' }), () => false).splits, splits)
  assert.equal(carryUserEdits(T({ splits, amount: 50000 }), T({ id: 'n', refundPair: 'origin' }), () => false).splits, undefined)
  assert.ok(isBulkProtected(T({ splits })))
})
