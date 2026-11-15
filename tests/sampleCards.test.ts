import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isSampleCard, withoutSampleCards } from '../utils/sampleCards.ts'

const DEFAULTS = [
  { id: 'cd1', name: '신한 Deep Dream', monthlySpending: 850_000 },
  { id: 'cd3', name: '국민 마이위시', monthlySpending: 1_120_000 }
]

test('isSampleCard: 기본 카드 그대로면 예시', () => {
  assert.equal(isSampleCard({ id: 'cd3', name: '국민 마이위시', monthlySpending: 1_120_000 }, DEFAULTS), true)
  assert.equal(isSampleCard({ id: 'cd3', name: '국민 마이위시', monthlySpending: 1_120_000, linkedPaymentMethods: [] }, DEFAULTS), true)
})

test('isSampleCard: 결제수단을 연결했으면 실제 카드', () => {
  assert.equal(isSampleCard({ id: 'cd3', name: '국민 마이위시', monthlySpending: 1_120_000, linkedPaymentMethods: ['KB국민카드'] }, DEFAULTS), false)
})

test('isSampleCard: 이름이나 수동 금액을 고쳤으면 실제 카드', () => {
  assert.equal(isSampleCard({ id: 'cd3', name: '내 마이위시', monthlySpending: 1_120_000 }, DEFAULTS), false)
  assert.equal(isSampleCard({ id: 'cd3', name: '국민 마이위시', monthlySpending: 300_000 }, DEFAULTS), false)
})

test('isSampleCard: 기본 ID가 아니면 이름이 같아도 실제 카드', () => {
  assert.equal(isSampleCard({ id: 'cd_abc', name: '국민 마이위시', monthlySpending: 1_120_000 }, DEFAULTS), false)
})

test('withoutSampleCards: 예시만 빼고 순서 유지', () => {
  const cards = [
    { id: 'cd1', name: '신한 Deep Dream', monthlySpending: 850_000 },
    { id: 'cd_x', name: '롯데카드', monthlySpending: 0, linkedPaymentMethods: ['롯데카드'] },
    { id: 'cd3', name: '국민 마이위시', monthlySpending: 1_120_000 }
  ]
  const r = withoutSampleCards(cards, DEFAULTS)
  assert.deepEqual(r.cards.map((c) => c.id), ['cd_x'])
  assert.deepEqual(r.removed.map((c) => c.id), ['cd1', 'cd3'])
})
