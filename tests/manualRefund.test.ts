// 수동 환불 — utils/manualRefund.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyManualRefunds, refundedAmounts } from '../utils/manualRefund.ts'
import { reclassifyRefunds, unlinkStaleRefunds } from '../utils/refund.ts'
import { expandParts } from '../utils/txSplit.ts'
import type { Transaction } from '../utils/types.ts'

const T = (id: string, amount: number, p: Partial<Transaction> = {}) => ({ id, date: new Date(2026, 11, 1), description: '쇼핑', amount, category: '의류', paymentMethod: '카드', costType: '변동비', ...p }) as Transaction
const back = (id: string, amount: number, refundOf = 'a') => T(id, amount, { category: '환불', refundOf })
const calc = (list: Transaction[]) => applyManualRefunds(list, refundedAmounts(list)).filter((t) => t.category !== '환불').map((t) => [t.id, t.amount])

test('일부 환불은 쓴 만큼만 남기고, 여러 번 나눠 받아도 합산한다', () => {
  assert.deepEqual(calc([T('a', 10000), back('r', 3000)]), [['a', 7000]])
  assert.deepEqual(calc([T('a', 10000), back('r', 3000), back('r2', 2000)]), [['a', 5000]])
})
test('전액 환불이면 원래 결제를 계산에서 뺀다', () => {
  assert.deepEqual(calc([T('a', 10000), back('r', 10000), T('b', 1)]), [['b', 1]])
})
test('환불을 지우거나 다른 카테고리로 바꾸면 원래 결제가 되돌아온다', () => {
  assert.deepEqual(calc([T('a', 10000)]), [['a', 10000]])
  assert.equal(refundedAmounts([T('r', 3000, { refundOf: 'a', category: '기타' })]).size, 0)
})
test('환불이 없으면 같은 배열을 돌려주고, 제외한 거래는 건드리지 않는다', () => {
  const list = [T('a', 10000)]
  assert.equal(applyManualRefunds(list, new Map()), list)
  assert.equal(applyManualRefunds(list, new Map([['a', 1]]), () => true)[0], list[0])
})
test('나눈 거래는 몫도 줄이고 합계가 정확하다', () => {
  const t = T('a', 10000, { splits: [{ category: '식비', amount: 3333 }, { category: '의류', amount: 3333 }, { category: '교육', amount: 3334 }] })
  const rows = expandParts(applyManualRefunds([t], new Map([['a', 1000]])), () => '변동비')
  assert.equal(rows.length, 3)
  assert.equal(rows.reduce((s, r) => s + r.amount, 0), 9000)
})
test('환불 다시 판정과 짝 정리가 수동 환불을 건드리지 않는다', () => {
  const list = [T('a', 10000), back('r', 10000)]
  assert.equal(unlinkStaleRefunds(list), list)
  assert.equal(reclassifyRefunds(list).transactions.find((t) => t.id === 'r')!.refundOf, 'a')
})
