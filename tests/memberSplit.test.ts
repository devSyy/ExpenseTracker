// 구성원별 금액 나누기 — utils/memberSplit.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { memberRows, mergeMemberAmounts } from '../utils/memberSplit.ts'

const A = { id: 'a', name: '남편', color: '#00f' }
const B = { id: 'b', name: '아내', color: '#f0f' }

test('구성원 순서대로 금액과 비중을 내고, 거래가 없는 구성원은 0으로 둔다', () => {
  assert.deepEqual(memberRows({ b: 300, a: 100 }, [A, B]).map((r) => [r.id, r.amount, r.share]), [['a', 100, 0.25], ['b', 300, 0.75]])
  assert.deepEqual(memberRows({ a: 100 }, [A, B]).map((r) => [r.amount, r.share]), [[100, 1], [0, 0]])
})

test('저축 인출로 음수가 섞이면 금액은 그대로 두고 비중은 내지 않는다', () => {
  assert.deepEqual(memberRows({ a: 500, b: -200 }, [A, B]).map((r) => [r.amount, r.share]), [[500, null], [-200, null]])
})

test('합계가 0이거나 구성원이 1명이면 비중·행을 내지 않는다', () => {
  assert.ok(memberRows({}, [A, B]).every((r) => r.amount === 0 && r.share === null))
  assert.deepEqual(memberRows({ a: 100 }, [A]), [])
})

test("'기타'로 합친 카테고리의 구성원별 금액을 더한다", () => {
  assert.deepEqual(mergeMemberAmounts([{ a: 100, b: 50 }, undefined, { b: 25 }]), { a: 100, b: 75 })
})
