import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mirroredInflowIds, parseCategoryOption, signedSavingsAmount, withdrawOptionValue } from '../utils/savingsWithdrawal.ts'
import { computeSavings } from '../utils/aggregate.ts'
import type { Transaction } from '../utils/types.ts'

let seq = 0
const T = (date: string, amount: number, extra: Partial<Transaction> = {}): Transaction => ({
  id: `s${++seq}`,
  date: new Date(`${date}T00:00:00`),
  description: '정기적금',
  amount: Math.abs(amount),
  negativeAmount: amount < 0,
  category: '정기적금',
  paymentMethod: '적금통장',
  costType: '변동비',
  monthLabel: date.slice(0, 7),
  ...extra
} as Transaction)

test('카테고리 option 값: 저축 인출 그룹은 같은 카테고리 이름과 구분된다', () => {
  const v = withdrawOptionValue('정기적금')
  assert.notEqual(v, '정기적금')
  assert.deepEqual(parseCategoryOption(v), { category: '정기적금', withdrawal: true })
  assert.deepEqual(parseCategoryOption('정기적금'), { category: '정기적금', withdrawal: false })
  assert.deepEqual(parseCategoryOption(''), { category: '', withdrawal: false })
})

test('signedSavingsAmount: 인출은 음수, 납입은 금액 부호와 무관하게 양수', () => {
  assert.equal(signedSavingsAmount(300000, false), 300000)
  assert.equal(signedSavingsAmount(300000, true), -300000)
  assert.equal(signedSavingsAmount(-300000, true), -300000)
})

test('computeSavings: 인출을 음수로 넘기면 합계·월 환산에서 빠진다', () => {
  const deposit = T('2026-03-05', -500000)
  const withdraw = T('2026-03-20', -200000, { savingsWithdrawal: true })
  const amountOf = (t: Transaction) => signedSavingsAmount(t.amount, t.savingsWithdrawal === true)
  const s = computeSavings([deposit, withdraw], ['2026-03'], amountOf)
  assert.equal(s.total, 300000)
  assert.equal(s.monthly, 300000)
  assert.equal(s.count, 2)
  // 기본 인자(금액 그대로)는 예전 동작과 같다
  assert.equal(computeSavings([deposit, withdraw], ['2026-03']).total, 700000)
})

test('mirroredInflowIds: 같은 날·같은 금액의 (음수, 양수) 쌍에서 양수 쪽만 — 1:1', () => {
  const out = T('2026-04-01', -300000)
  const in1 = T('2026-04-01', 300000)
  const in2 = T('2026-04-01', 300000)      // 짝이 될 음수가 하나뿐이라 남는다
  const other = T('2026-04-02', 300000)    // 날짜가 다르다
  assert.deepEqual([...mirroredInflowIds([out, in1, in2, other])], [in1.id])
})

test('해지 후 재예치: 납입과 인출을 따로 짝지어야 재예치가 사라지지 않는다', () => {
  const withdraw = T('2026-05-10', -1000000, { savingsWithdrawal: true })   // 적금 해지 (인출)
  const redeposit = T('2026-05-10', 1000000, { category: '예금' })          // 같은 날 다른 저축에 재예치 (납입)
  const all = [withdraw, redeposit]
  // 섞어 넘기면 재예치가 인출의 짝으로 묶여 빠진다 — 이렇게 쓰면 안 된다
  assert.deepEqual([...mirroredInflowIds(all)], [redeposit.id])
  // 납입끼리·인출끼리 나누면 어느 쪽도 빠지지 않고 순액이 0이 된다
  const deposits = all.filter((t) => !t.savingsWithdrawal)
  const withdrawals = all.filter((t) => t.savingsWithdrawal)
  const mirrored = new Set([...mirroredInflowIds(deposits), ...mirroredInflowIds(withdrawals)])
  assert.equal(mirrored.size, 0)
  const net = all.reduce((s, t) => s + signedSavingsAmount(t.amount, t.savingsWithdrawal === true), 0)
  assert.equal(net, 0)
})

test('양쪽 통장을 모두 인출로 지정: 출금 행과 입금 행은 한 번만 뺀다', () => {
  const fromSavings = T('2026-06-03', -400000, { savingsWithdrawal: true })                              // 적금 통장 출금
  const toChecking = T('2026-06-03', 400000, { savingsWithdrawal: true, paymentMethod: '입출금통장' })   // 입출금 통장 입금
  const mirrored = mirroredInflowIds([fromSavings, toChecking])
  assert.deepEqual([...mirrored], [toChecking.id])
  const net = [fromSavings, toChecking]
    .filter((t) => !mirrored.has(t.id))
    .reduce((s, t) => s + signedSavingsAmount(t.amount, true), 0)
  assert.equal(net, -400000)
})
