// 관련 거래(카테고리·구분 일괄 변경 대상) 판정 — utils/txTable.ts planRelated
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planRelated, isBulkProtected, NO_DESCRIPTION } from '../utils/txTable.ts'
import { classifyRefunds, unlinkStaleRefunds } from '../utils/refund.ts'
import type { Transaction } from '../utils/types.ts'

let seq = 0
const T = (description: string, amount: number, extra: Partial<Transaction> = {}): Transaction => ({
  id: `r${++seq}`,
  date: new Date('2026-11-01T00:00:00'),
  description,
  amount: Math.abs(amount),
  negativeAmount: amount < 0,
  category: '식비',
  paymentMethod: '카드A',
  costType: '변동비',
  ...extra
} as Transaction)

const PRIMARY = 'm1'
const ownerOf = (t: Transaction) => t.memberId ?? PRIMARY

/** 지출 합계 — 앱 규칙: 환불 행·환불 짝은 상계, 그 밖의 음수는 지출(음수 = 지출) */
const spend = (txs: Transaction[]) =>
  txs.filter((t) => t.category !== '환불' && !t.refundPair).reduce((s, t) => s + t.amount, 0)

test('같은 가맹점의 환불 행·환불 짝은 일괄 대상에서 빠진다 — 지출 이중 집계 방지', () => {
  const { transactions } = classifyRefunds([T('쿠팡', 30000), T('쿠팡', -30000), T('쿠팡', 12000)])
  const [origin, refund, other] = transactions
  assert.equal(refund!.category, '환불')
  assert.equal(origin!.refundPair, 'origin')

  const plan = planRelated(transactions, other!, ownerOf)
  assert.deepEqual(plan.ids, [other!.id])
  assert.equal(plan.protectedCount, 2)

  // 계획대로 일괄 변경해도 환불 짝이 유지되어 지출은 그대로다
  const ids = new Set(plan.ids)
  const after = unlinkStaleRefunds(transactions.map((t) => (ids.has(t.id) ? { ...t, category: '생활용품' } : t)))
  assert.equal(spend(after), spend(transactions))
  assert.equal(spend(after), 12000)
})

test('기준 거래가 환불·인출이면 관련 거래는 자기 자신뿐이다', () => {
  const list = [T('적금', 100000, { savingsWithdrawal: true }), T('적금', 100000)]
  assert.equal(isBulkProtected(list[0]!), true)
  assert.deepEqual(planRelated(list, list[0]!, ownerOf).ids, [list[0]!.id])
  // 납입 행에서 일괄 변경해도 인출 행은 건드리지 않는다
  const plan = planRelated(list, list[1]!, ownerOf)
  assert.deepEqual(plan.ids, [list[1]!.id])
  assert.equal(plan.protectedCount, 1)
})

test('다른 가족의 같은 내용 거래는 바꾸지 않는다 (memberId 없는 레거시 = 주 멤버)', () => {
  const mine = T('스타벅스', 5000)                         // 레거시 → m1
  const mine2 = T('스타벅스', 6000, { memberId: PRIMARY })
  const spouse = T('스타벅스', 7000, { memberId: 'm2' })
  const plan = planRelated([mine, mine2, spouse], mine, ownerOf)
  assert.deepEqual(plan.ids, [mine.id, mine2.id])
  assert.equal(plan.otherOwnerCount, 1)
})

test('내용 없는 거래끼리는 관련 거래로 묶지 않는다', () => {
  const a = T(NO_DESCRIPTION, 1000), b = T(NO_DESCRIPTION, 2000), c = T('  ', 3000), d = T('', 4000)
  for (const x of [a, c]) assert.deepEqual(planRelated([a, b, c, d], x, ownerOf).ids, [x.id])
})

test('앞뒤 공백만 다른 내용은 같은 거래로 본다', () => {
  const a = T('GS25 역삼점', 1000), b = T(' GS25 역삼점 ', 2000), c = T('GS25 강남점', 3000)
  assert.deepEqual(planRelated([a, b, c], a, ownerOf).ids, [a.id, b.id])
})
