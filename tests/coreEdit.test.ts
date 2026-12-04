// 기존 거래의 날짜·금액·내용 편집 — utils/txTable.ts applyCoreEdit
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyCoreEdit, NO_DESCRIPTION } from '../utils/txTable.ts'
import type { Transaction } from '../utils/types.ts'

const T = (id: string, date: string, amount = 1000, extra: Partial<Transaction> = {}): Transaction => {
  const d = new Date(`${date}T00:00:00`)
  return { id, date: d, description: id, amount, category: '식비', paymentMethod: '카드A', costType: '변동비',
    year: d.getFullYear(), month: d.getMonth() + 1, ...extra } as Transaction
}
const list = () => [T('a', '2026-01-01'), T('b', '2026-01-10'), T('c', '2026-02-01')]

test('날짜를 바꾸면 연·월을 다시 계산하고 날짜 순서 자리로 옮긴다', () => {
  const r = applyCoreEdit(list(), 'a', { date: new Date(2026, 2, 5) })
  assert.ok(r.ok && r.changed)
  if (!r.ok) return
  assert.deepEqual(r.list.map((t) => t.id), ['b', 'c', 'a'])
  const a = r.list.find((t) => t.id === 'a')!
  assert.equal(a.month, 3)
  assert.equal(a.monthLabel, '2026-03')
})

test('같은 날짜로 옮기면 그날의 기존 행 뒤에 둔다', () => {
  const r = applyCoreEdit(list(), 'c', { date: new Date(2026, 0, 1) })
  assert.ok(r.ok)
  if (r.ok) assert.deepEqual(r.list.map((t) => t.id), ['a', 'c', 'b'])
})

test('금액·내용만 바꾸면 자리를 지키고, 빈 내용은 (내용 없음)이 된다', () => {
  const r = applyCoreEdit(list(), 'b', { amount: -2500, description: '  ' })
  assert.ok(r.ok && r.changed)
  if (!r.ok) return
  assert.deepEqual(r.list.map((t) => t.id), ['a', 'b', 'c'])
  const b = r.list[1]!
  assert.equal(b.amount, 2500)
  assert.equal(b.description, NO_DESCRIPTION)
})

test('바뀐 것이 없으면 같은 배열을 돌려준다', () => {
  const l = list()
  const r = applyCoreEdit(l, 'a', { amount: 1000, description: 'a', date: new Date(2026, 0, 1) })
  assert.ok(r.ok && !r.changed)
  if (r.ok) assert.equal(r.list, l)
})

test('미러 행·환불 금액·잘못된 값은 거부하고 원본을 건드리지 않는다', () => {
  const l = [T('m', '2026-01-01', 1000, { ieSourceId: 'ie1' }), T('r', '2026-01-02', 500, { category: '환불' }), T('p', '2026-01-03', 500, { refundPair: 'origin' })]
  assert.equal(applyCoreEdit(l, 'm', { description: 'x' }).ok, false)
  assert.equal(applyCoreEdit(l, 'r', { amount: 600 }).ok, false)
  assert.equal(applyCoreEdit(l, 'p', { amount: 600 }).ok, false)
  assert.equal(applyCoreEdit(l, 'r', { description: '환불 메모' }).ok, true)   // 금액 외는 고칠 수 있다
  assert.equal(applyCoreEdit(l, 'p', { amount: 0 }).ok, false)
  assert.equal(applyCoreEdit(l, 'p', { date: new Date('x') }).ok, false)
  assert.equal(applyCoreEdit(l, 'zz', {}).ok, false)
  assert.equal(l[0]!.description, 'm')
})

test('금액 잠금(대출 상환 분할 등)이 있으면 금액만 거부하고 날짜·내용은 고칠 수 있다', () => {
  const lock = (t: Transaction) => (t.id === 'b' ? '분할이 걸린 거래' : null)
  const r1 = applyCoreEdit(list(), 'b', { amount: 999 }, lock)
  assert.equal(r1.ok, false)
  if (!r1.ok) assert.equal(r1.reason, '분할이 걸린 거래')
  assert.equal(applyCoreEdit(list(), 'b', { amount: 1000, description: '새 내용' }, lock).ok, true)   // 금액 그대로면 통과
  assert.equal(applyCoreEdit(list(), 'a', { amount: 999 }, lock).ok, true)
})

// 날짜 입력칸 해석 — 0~99년이 1900년대로 바뀌거나 없는 날짜가 다음 달로 넘어가지 않게 거른다
import { parseInputDate } from '../utils/format.ts'

test('parseInputDate: 정상 날짜는 현지 자정', () => {
  const d = parseInputDate('2026-11-30')!
  assert.equal(d.getFullYear(), 2026); assert.equal(d.getMonth(), 10); assert.equal(d.getDate(), 30)
  assert.equal(d.getHours(), 0)
})
test('parseInputDate: 범위 밖 연도·없는 날짜·형식 오류는 null', () => {
  assert.equal(parseInputDate('0099-01-01'), null)
  assert.equal(parseInputDate('1899-12-31'), null)
  assert.equal(parseInputDate('3000-01-01'), null)
  assert.equal(parseInputDate('2026-02-30'), null)
  assert.equal(parseInputDate('2026-13-01'), null)
  assert.equal(parseInputDate(''), null)
  assert.equal(parseInputDate('2026-1-5'), null)
})
