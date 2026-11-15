import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  resolveCardOwner, inferOwnerFromTxs, cardOwnerIssues, unsetCardIds, ownersFromUpload, buildCardResolver, groupTxsByCard, planSplit,
  type OwnerTx
} from '../utils/cardOwner.ts'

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
  const list = [...txs('A', 'w', 2), ...txs('B', 'w', 1), ...txs('C', 'w', 8), ...txs('C', 'h', 1), ...txs('D', 'w', 6)]
  const r = cardOwnerIssues(cards, list, ids, P)
  assert.deepEqual(r.map((x) => [x.cardId, x.kind, x.currentOwnerId, x.suggestedOwnerId]), [
    ['orphan', 'orphan', 'h', 'w'],
    ['unset', 'unset', 'h', 'w'],
    ['mismatch', 'mismatch', 'h', 'w']
  ])
  assert.ok(Math.abs(r[2]!.ratio! - 8 / 9) < 1e-9)
})

test('cardOwnerIssues: mismatch는 거래 5건·70% 이상일 때만', () => {
  const cards = [{ id: 'c', memberId: 'h', linkedPaymentMethods: ['C'] }]
  assert.deepEqual(cardOwnerIssues(cards, txs('C', 'w', 4), ids, P), [])
  assert.deepEqual(cardOwnerIssues(cards, [...txs('C', 'w', 4), ...txs('C', 'h', 1), ...txs('C', 'k', 1)], ids, P), [])   // 67%
  assert.deepEqual(cardOwnerIssues(cards, [...txs('C', 'w', 6), ...txs('C', 'h', 1)], ids, P).map((x) => x.kind), ['mismatch'])
})

test('cardOwnerIssues: 명의자 없음은 추천이 주 멤버와 다를 때만 (E-2)', () => {
  const cards = [
    { id: 'noTx', linkedPaymentMethods: ['A'] },
    { id: 'samePrimary', linkedPaymentMethods: ['B'] },
    { id: 'tied', linkedPaymentMethods: ['C'] },
    { id: 'diff', linkedPaymentMethods: ['D'] }
  ]
  // 동률은 1건씩 — 2건씩이면 '여러 구성원 사용'으로 따로 잡힌다
  const list = [...txs('B', 'h', 3), ...txs('C', 'w', 1), ...txs('C', 'k', 1), ...txs('D', 'w', 3)]
  const r = cardOwnerIssues(cards, list, ids, P)
  assert.deepEqual(r.map((x) => x.cardId), ['diff'])
  assert.deepEqual(unsetCardIds(cards, r, ids), ['noTx', 'samePrimary', 'tied'])
  assert.deepEqual(unsetCardIds(cards, [], new Set(['h'])), [])
})

test('cardOwnerIssues: 확인한 카드는 거래와 달라도 경고하지 않음 (E-1)', () => {
  const list = [...txs('C', 'w', 8), ...txs('C', 'h', 1)]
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
  assert.deepEqual(ownersFromUpload(cards, ['삼성카드'], txs('삼성카드', 'w', 5), ids).assigned, [{ cardId: 'c1', memberId: 'w' }])
})

test('ownersFromUpload: 삭제된 구성원을 가리키는 카드도 채운다', () => {
  const cards = [{ id: 'c1', memberId: 'gone', linkedPaymentMethods: ['삼성카드'] }]
  assert.deepEqual(ownersFromUpload(cards, ['삼성카드'], txs('삼성카드', 'h', 2), ids).assigned, [{ cardId: 'c1', memberId: 'h' }])
})

test('ownersFromUpload: 이미 명의자가 있는 카드는 바꾸지 않는다 (확인 여부와 무관)', () => {
  const cards = [
    { id: 'c1', memberId: 'h', linkedPaymentMethods: ['삼성카드'] },
    { id: 'c2', memberId: 'h', ownerConfirmed: true, linkedPaymentMethods: ['삼성카드'] }
  ]
  assert.deepEqual(ownersFromUpload(cards, ['삼성카드'], txs('삼성카드', 'w', 9), ids), { assigned: [], shared: [] })
})

test('ownersFromUpload: 이번 파일에 없는 결제수단의 카드는 건드리지 않는다', () => {
  const cards = [{ id: 'c1', linkedPaymentMethods: ['롯데카드'] }]
  assert.deepEqual(ownersFromUpload(cards, ['삼성카드'], txs('롯데카드', 'w', 3), ids), { assigned: [], shared: [] })
})

test('ownersFromUpload: 한두 건 섞인 정도면 다수 구성원', () => {
  const cards = [{ id: 'c1', linkedPaymentMethods: ['계좌이체'] }]
  const most = [...txs('계좌이체', 'w', 4), ...txs('계좌이체', 'h', 1)]
  assert.deepEqual(ownersFromUpload(cards, ['계좌이체'], most, ids), { assigned: [{ cardId: 'c1', memberId: 'w' }], shared: [] })
})

test('ownersFromUpload: 여러 구성원이 올린 카드는 지정하지 않고 shared로 돌려준다 (이미 명의자가 있어도)', () => {
  const cards = [
    { id: 'c1', linkedPaymentMethods: ['네이버페이'] },
    { id: 'c2', memberId: 'w', ownerConfirmed: true, linkedPaymentMethods: ['카카오페이'] }
  ]
  const list = [...txs('네이버페이', 'h', 410), ...txs('네이버페이', 'w', 267), ...txs('카카오페이', 'h', 21), ...txs('카카오페이', 'w', 23)]
  assert.deepEqual(ownersFromUpload(cards, ['네이버페이', '카카오페이'], list, ids), { assigned: [], shared: ['c1', 'c2'] })
  // 함께 쓰는 카드로 확인한 카드는 shared로 알리지 않는다
  assert.deepEqual(ownersFromUpload([{ ...cards[1]!, allowShared: true }], ['카카오페이'], list, ids), { assigned: [], shared: [] })
})

test('ownersFromUpload: 소속 없는 거래·삭제된 구성원 거래는 근거로 세지 않는다', () => {
  const cards = [{ id: 'c1', linkedPaymentMethods: ['삼성카드'] }]
  const list = [...txs('삼성카드', undefined, 9), ...txs('삼성카드', 'gone', 9)]
  assert.deepEqual(ownersFromUpload(cards, ['삼성카드'], list, ids), { assigned: [], shared: [] })
})

test('ownersFromUpload: 연결 결제수단이 여럿이면 모두 합쳐 판단', () => {
  const cards = [{ id: 'c1', linkedPaymentMethods: ['신한카드', '신한체크'] }]
  const list = [...txs('신한카드', 'h', 1), ...txs('신한체크', 'w', 5)]
  assert.deepEqual(ownersFromUpload(cards, ['신한카드'], list, ids).assigned, [{ cardId: 'c1', memberId: 'w' }])
})

// ── 거래 → 카드 연결 · 여러 구성원 사용 · 구성원별로 나누기 ──

test('buildCardResolver: 범위가 맞는 카드 → 범위 없는 카드 → 없음 순', () => {
  const cards = [
    { id: 'open', linkedPaymentMethods: ['네이버페이'] },
    { id: 'wife', uploaderScope: 'w', linkedPaymentMethods: ['네이버페이'] }
  ]
  const r = buildCardResolver(cards, ids, P)
  assert.equal(r({ paymentMethod: '네이버페이', memberId: 'w' }), 'wife')
  assert.equal(r({ paymentMethod: '네이버페이', memberId: 'h' }), 'open')
  assert.equal(r({ paymentMethod: '카카오페이', memberId: 'w' }), null)
})

test('buildCardResolver: 소속 없는 거래는 기준 멤버가 올린 것으로, 범위가 삭제된 구성원이면 범위 없는 카드처럼', () => {
  const cards = [
    { id: 'h', uploaderScope: 'h', linkedPaymentMethods: ['A'] },
    { id: 'w', uploaderScope: 'w', linkedPaymentMethods: ['A'] },
    { id: 'ghost', uploaderScope: 'gone', linkedPaymentMethods: ['B'] }
  ]
  const r = buildCardResolver(cards, ids, P)
  assert.equal(r({ paymentMethod: 'A' }), 'h')
  assert.equal(r({ paymentMethod: 'A', memberId: 'gone' }), 'h')
  assert.equal(r({ paymentMethod: 'A', memberId: 'k' }), null)   // k 범위 카드도, 범위 없는 카드도 없음
  assert.equal(r({ paymentMethod: 'B', memberId: 'w' }), 'ghost')
})

test('resolveCardOwner: 범위가 있으면 범위 구성원이 명의자', () => {
  assert.equal(resolveCardOwner({ memberId: 'h', uploaderScope: 'w' }, ids, P), 'w')
  assert.equal(resolveCardOwner({ memberId: 'w', uploaderScope: 'gone' }, ids, P), 'w')
})

test('cardOwnerIssues: 두 명 이상이 각각 5%·2건 이상 올리면 여러 구성원 사용 — 확정한 카드도', () => {
  const cards = [
    { id: 'naver', linkedPaymentMethods: ['네이버페이'] },
    { id: 'kakao', memberId: 'w', ownerConfirmed: true, linkedPaymentMethods: ['카카오페이'] },
    { id: 'stray', memberId: 'w', linkedPaymentMethods: ['머니'] },
    { id: 'tiny', memberId: 'w', linkedPaymentMethods: ['포인트'] }
  ]
  const list = [
    ...txs('네이버페이', 'h', 410), ...txs('네이버페이', 'w', 267),
    ...txs('카카오페이', 'h', 12), ...txs('카카오페이', 'w', 36),
    ...txs('머니', 'w', 5), ...txs('머니', 'h', 1),            // 1건 — 여러 구성원 사용 아님
    ...txs('포인트', 'w', 100), ...txs('포인트', 'h', 3)       // 3% — 여러 구성원 사용 아님
  ]
  const r = cardOwnerIssues(cards, list, ids, P)
  assert.deepEqual(r.map((x) => [x.cardId, x.kind]), [['naver', 'shared'], ['kakao', 'shared']])
  assert.deepEqual(r[0]!.counts, [{ memberId: 'h', count: 410 }, { memberId: 'w', count: 267 }])
  assert.equal(r[0]!.suggestedOwnerId, null)
  assert.equal(r[0]!.currentOwnerId, 'h')
})

test('cardOwnerIssues: 함께 쓰는 카드로 확인했거나 범위로 나눈 카드는 검사하지 않는다', () => {
  const list = [...txs('A', 'h', 10), ...txs('A', 'w', 10)]
  assert.deepEqual(cardOwnerIssues([{ id: 'c', memberId: 'h', allowShared: true, linkedPaymentMethods: ['A'] }], list, ids, P), [])
  const split = [
    { id: 'h', memberId: 'h', uploaderScope: 'h', linkedPaymentMethods: ['A'] },
    { id: 'w', memberId: 'w', uploaderScope: 'w', linkedPaymentMethods: ['A'] }
  ]
  assert.deepEqual(cardOwnerIssues(split, list, ids, P), [])
  assert.deepEqual(unsetCardIds([{ id: 'x', uploaderScope: 'w' }], [], ids), [])
})

test('cardOwnerIssues: 범위 카드가 가져간 거래는 범위 없는 카드의 판정에 들어가지 않는다', () => {
  const cards = [
    { id: 'open', memberId: 'h', linkedPaymentMethods: ['A'] },
    { id: 'wife', uploaderScope: 'w', linkedPaymentMethods: ['A'] }
  ]
  const list = [...txs('A', 'h', 10), ...txs('A', 'w', 10)]
  assert.deepEqual(cardOwnerIssues(cards, list, ids, P), [])
})

test('groupTxsByCard · planSplit: 지금 명의자가 원래 카드, 나머지는 거래 많은 순으로 새 카드', () => {
  const card = { id: 'c', linkedPaymentMethods: ['A'] }
  const list = [...txs('A', 'w', 3), ...txs('A', 'h', 5), ...txs('A', 'k', 4), ...txs('A', undefined, 1)]
  const groups = groupTxsByCard(list, buildCardResolver([card], ids, P))
  assert.equal(groups.get('c')!.length, 13)
  // 명의 없음 → 기준 멤버(h)가 지금 명의자이고 거래도 올렸으므로 h가 원래 카드
  assert.deepEqual(planSplit(card, groups.get('c')!, ids, P), { keep: 'h', others: ['k', 'w'] })
  // 지금 명의자(w)가 거래를 올렸으면 w가 원래 카드
  assert.deepEqual(planSplit({ ...card, memberId: 'w' }, groups.get('c')!, ids, P), { keep: 'w', others: ['h', 'k'] })
  // 올린 사람이 한 명이면 나눌 것 없음
  assert.equal(planSplit(card, txs('A', 'w', 3), ids, P), null)
})
