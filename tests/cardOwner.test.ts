import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveCardOwner, inferOwnerFromTxs, cardOwnerIssues, unsetCardIds, type OwnerTx } from '../utils/cardOwner.ts'

const ids = new Set(['h', 'w', 'k'])
const P = 'h'

const txs = (pm: string, member: string | undefined, n: number): OwnerTx[] =>
  Array.from({ length: n }, () => ({ paymentMethod: pm, memberId: member }))

test('resolveCardOwner: 있는 구성원이면 그대로', () => {
  assert.equal(resolveCardOwner({ memberId: 'w' }, ids, P), 'w')
})

test('resolveCardOwner: 없거나 삭제된 구성원이면 주 멤버', () => {
  assert.equal(resolveCardOwner({}, ids, P), 'h')
  assert.equal(resolveCardOwner({ memberId: 'gone' }, ids, P), 'h')
  assert.equal(resolveCardOwner({ memberId: 'gone' }, ids, null), null)
})

test('inferOwnerFromTxs: 거래를 가장 많이 올린 구성원', () => {
  const list = [...txs('삼성카드', 'w', 3), ...txs('삼성카드', 'h', 1), ...txs('롯데카드', 'k', 9)]
  assert.equal(inferOwnerFromTxs(['삼성카드'], list, ids, P), 'w')
})

test('inferOwnerFromTxs: memberId 없는 거래는 주 멤버 업로드로 센다', () => {
  const list = [...txs('삼성카드', undefined, 3), ...txs('삼성카드', 'w', 2)]
  assert.equal(inferOwnerFromTxs(['삼성카드'], list, ids, P), 'h')
})

test('inferOwnerFromTxs: 거래 없음·동률·삭제된 구성원이면 주 멤버', () => {
  assert.equal(inferOwnerFromTxs(['삼성카드'], [], ids, P), 'h')
  assert.equal(inferOwnerFromTxs(['삼성카드'], [...txs('삼성카드', 'w', 2), ...txs('삼성카드', 'k', 2)], ids, P), 'h')
  assert.equal(inferOwnerFromTxs(['삼성카드'], txs('삼성카드', 'gone', 4), ids, P), 'h')
})

test('cardOwnerIssues: 구성원이 1명이면 문제 없음', () => {
  assert.deepEqual(cardOwnerIssues([{ id: 'c1' }], [], new Set(['h']), 'h'), [])
})

test('cardOwnerIssues: orphan · unset · mismatch 판정', () => {
  const cards = [
    { id: 'orphan', memberId: 'gone', linkedPaymentMethods: ['A'] },
    { id: 'unset', linkedPaymentMethods: ['B'] },
    { id: 'mismatch', memberId: 'h', linkedPaymentMethods: ['C'] },
    { id: 'ok', memberId: 'w', linkedPaymentMethods: ['D'] }
  ]
  const list = [...txs('A', 'w', 2), ...txs('B', 'w', 1), ...txs('C', 'w', 8), ...txs('C', 'h', 2), ...txs('D', 'w', 6)]
  const r = cardOwnerIssues(cards, list, ids, P)
  assert.deepEqual(r.map((x) => [x.cardId, x.kind, x.currentOwnerId, x.suggestedOwnerId]), [
    ['orphan', 'orphan', 'h', 'w'],
    ['unset', 'unset', 'h', 'w'],
    ['mismatch', 'mismatch', 'h', 'w']
  ])
  assert.ok(Math.abs(r[2]!.ratio! - 0.8) < 1e-9)
})

test('cardOwnerIssues: mismatch는 거래 5건·70% 이상일 때만', () => {
  const cards = [{ id: 'c', memberId: 'h', linkedPaymentMethods: ['C'] }]
  assert.deepEqual(cardOwnerIssues(cards, txs('C', 'w', 4), ids, P), [])
  assert.deepEqual(cardOwnerIssues(cards, [...txs('C', 'w', 6), ...txs('C', 'h', 4)], ids, P), [])
  assert.equal(cardOwnerIssues(cards, [...txs('C', 'w', 7), ...txs('C', 'h', 3)], ids, P).length, 1)
})

test('cardOwnerIssues: 명의자 없음은 추천이 주 멤버와 다를 때만 (E-2)', () => {
  const cards = [
    { id: 'noTx', linkedPaymentMethods: ['A'] },
    { id: 'samePrimary', linkedPaymentMethods: ['B'] },
    { id: 'tied', linkedPaymentMethods: ['C'] },
    { id: 'diff', linkedPaymentMethods: ['D'] }
  ]
  const list = [...txs('B', 'h', 3), ...txs('C', 'w', 2), ...txs('C', 'k', 2), ...txs('D', 'w', 3)]
  const r = cardOwnerIssues(cards, list, ids, P)
  assert.deepEqual(r.map((x) => x.cardId), ['diff'])
  assert.deepEqual(unsetCardIds(cards, r, ids), ['noTx', 'samePrimary', 'tied'])
  assert.deepEqual(unsetCardIds(cards, [], new Set(['h'])), [])
})

test('cardOwnerIssues: 확인한 카드는 거래와 달라도 경고하지 않음 (E-1)', () => {
  const list = [...txs('C', 'w', 8), ...txs('C', 'h', 2)]
  assert.equal(cardOwnerIssues([{ id: 'c', memberId: 'h', linkedPaymentMethods: ['C'] }], list, ids, P).length, 1)
  assert.deepEqual(cardOwnerIssues([{ id: 'c', memberId: 'h', ownerConfirmed: true, linkedPaymentMethods: ['C'] }], list, ids, P), [])
  // 확인했더라도 명의자가 삭제되면 다시 orphan으로 잡는다
  assert.equal(cardOwnerIssues([{ id: 'c', memberId: 'gone', ownerConfirmed: true, linkedPaymentMethods: ['C'] }], list, ids, P)[0]!.kind, 'orphan')
})

test('삭제된 구성원의 거래는 빼고 1위를 고른다 (E-4)', () => {
  const list = [...txs('C', 'gone', 9), ...txs('C', 'w', 6), ...txs('C', 'h', 1)]
  assert.equal(inferOwnerFromTxs(['C'], list, ids, P), 'w')
  const r = cardOwnerIssues([{ id: 'c', memberId: 'h', linkedPaymentMethods: ['C'] }], list, ids, P)
  assert.equal(r[0]!.suggestedOwnerId, 'w')
  assert.ok(Math.abs(r[0]!.ratio! - 6 / 7) < 1e-9)
})
