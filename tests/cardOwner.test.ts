import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveCardOwner, inferOwnerFromTxs, cardOwnerIssues, unsetCardIds, ownersFromUpload, type OwnerTx } from '../utils/cardOwner.ts'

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

// ── 엑셀 업로드 저장 직후 명의자 자동 지정 (ownersFromUpload) ──

test('ownersFromUpload: 명의자 없는 카드에 이 결제수단 거래를 올린 구성원을 채운다', () => {
  const cards = [{ id: 'c1', linkedPaymentMethods: ['삼성카드'] }]
  assert.deepEqual(ownersFromUpload(cards, ['삼성카드'], txs('삼성카드', 'w', 5), ids), [{ cardId: 'c1', memberId: 'w' }])
})

test('ownersFromUpload: 삭제된 구성원을 가리키는 카드도 채운다', () => {
  const cards = [{ id: 'c1', memberId: 'gone', linkedPaymentMethods: ['삼성카드'] }]
  assert.deepEqual(ownersFromUpload(cards, ['삼성카드'], txs('삼성카드', 'h', 2), ids), [{ cardId: 'c1', memberId: 'h' }])
})

test('ownersFromUpload: 이미 명의자가 있는 카드는 바꾸지 않는다 (확인 여부와 무관)', () => {
  const cards = [
    { id: 'c1', memberId: 'h', linkedPaymentMethods: ['삼성카드'] },
    { id: 'c2', memberId: 'h', ownerConfirmed: true, linkedPaymentMethods: ['삼성카드'] }
  ]
  assert.deepEqual(ownersFromUpload(cards, ['삼성카드'], txs('삼성카드', 'w', 9), ids), [])
})

test('ownersFromUpload: 이번 파일에 없는 결제수단의 카드는 건드리지 않는다', () => {
  const cards = [{ id: 'c1', linkedPaymentMethods: ['롯데카드'] }]
  assert.deepEqual(ownersFromUpload(cards, ['삼성카드'], txs('롯데카드', 'w', 3), ids), [])
})

test('ownersFromUpload: 여러 구성원이 올린 결제수단은 다수 구성원, 동률이면 건너뜀', () => {
  const cards = [{ id: 'c1', linkedPaymentMethods: ['계좌이체'] }]
  const most = [...txs('계좌이체', 'w', 4), ...txs('계좌이체', 'h', 1)]
  assert.deepEqual(ownersFromUpload(cards, ['계좌이체'], most, ids), [{ cardId: 'c1', memberId: 'w' }])
  const tie = [...txs('계좌이체', 'w', 2), ...txs('계좌이체', 'h', 2)]
  assert.deepEqual(ownersFromUpload(cards, ['계좌이체'], tie, ids), [])
})

test('ownersFromUpload: 소속 없는 거래·삭제된 구성원 거래는 근거로 세지 않는다', () => {
  const cards = [{ id: 'c1', linkedPaymentMethods: ['삼성카드'] }]
  const list = [...txs('삼성카드', undefined, 9), ...txs('삼성카드', 'gone', 9)]
  assert.deepEqual(ownersFromUpload(cards, ['삼성카드'], list, ids), [])
})

test('ownersFromUpload: 연결 결제수단이 여럿이면 모두 합쳐 판단', () => {
  const cards = [{ id: 'c1', linkedPaymentMethods: ['신한카드', '신한체크'] }]
  const list = [...txs('신한카드', 'h', 2), ...txs('신한체크', 'w', 5)]
  assert.deepEqual(ownersFromUpload(cards, ['신한카드'], list, ids), [{ cardId: 'c1', memberId: 'w' }])
})
