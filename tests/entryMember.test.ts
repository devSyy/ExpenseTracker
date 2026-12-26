// 올린 사람 — 직접 입력·수정과 '사용내역 가져오기' 합계의 구성원 분리
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { nextTick } from 'vue'
import { useFamily } from '../composables/useFamily.ts'
import { useExpenses } from '../composables/useExpenses.ts'
import { useIncomeExpense, dashboardAggId } from '../composables/useIncomeExpense.ts'
import { incomeExpenseRepo } from '../repositories/incomeExpenseRepository.ts'
import { aggSourceId, isLegacyAggId } from '../utils/importAgg.ts'

const H = 'm_husband', W = 'm_wife'
const fam = useFamily()
const ex = useExpenses()
const ie = useIncomeExpense()

beforeEach(async () => {
  incomeExpenseRepo.state.value = []
  ex.transactions.value = []
  fam.activateAll()
  fam.setPrimary(H)
  await nextTick()
})

const addDash = (amount: number, memberId?: string) =>
  ex.addTransaction({ date: '2026-12-10', description: `거래${amount}`, amount, category: '식비', paymentMethod: '현금', memberId })!
const addIe = (memberId?: string) =>
  ie.add({ date: '2026-12-10', kind: '지출', category: '식비', description: '장보기', paymentMethod: '카드', amount: 1000, note: '', memberId })!
const imported = () => incomeExpenseRepo.state.value.filter((t) => t.source === 'dashboard')
const sums = () => Object.fromEntries(imported().map((t) => [t.memberId, t.amount]))

test('대시보드 추가: 고른 구성원으로 저장하고, 고르지 않으면 주 멤버', () => {
  assert.equal(addDash(100, W).memberId, W)
  assert.equal(addDash(200).memberId, H)
})

test('체크 해제된 구성원은 받지 않고 화면에 보이는 구성원에게 저장한다', () => {
  fam.toggleActive(H)
  assert.equal(fam.resolveEntryMember(H), W)
  assert.equal(addDash(100, H).memberId, W)
})

test('수입/지출: 올린 사람을 바꾸면 대시보드 거래도 한 건 그대로 따라 바뀐다', () => {
  const e = addIe(W)
  assert.deepEqual(ex.transactions.value.map((t) => t.memberId), [W])
  ie.update(e.id, { memberId: H })
  assert.deepEqual(ex.transactions.value.map((t) => t.memberId), [H])
})

test('구성원을 넘기지 않는 정기 거래 등은 지금처럼 주 멤버로 저장한다', () => {
  assert.equal(addIe().memberId, H)
})

test('가져오기 합계는 구성원별로 나뉘고, 다시 가져와도 늘지 않으며, 원본과 키가 같다', () => {
  addDash(100, H); addDash(50, W); addDash(30, W)
  ie.importFromDashboard(ex.transactions.value)
  assert.deepEqual(sums(), { [H]: 100, [W]: 80 })
  const again = ie.importFromDashboard(ex.transactions.value)
  assert.deepEqual([again.added, again.skipped, imported().length], [0, 2, 2])
  for (const e of imported()) {
    const src = ex.transactions.value.filter((t) => dashboardAggId(t) === e.sourceId)
    assert.equal(src.reduce((s, t) => s + t.amount, 0), e.amount)
  }
  fam.toggleActive(H)
  assert.equal(ie.totalExpense.value, 80)
})

test('구버전 합계는 새 합계로 바꾸고 직접 입력한 항목은 남긴다', () => {
  addDash(100, H); addDash(50, W)
  const manual = addIe(W)
  incomeExpenseRepo.state.value = [...incomeExpenseRepo.state.value, {
    ...manual, id: 'old', source: 'dashboard', sourceId: 'agg::2026-12::식비', amount: 150, memberId: H
  }]
  ie.importFromDashboard(ex.transactions.value)
  assert.deepEqual(sums(), { [H]: 100, [W]: 50 })
  assert.ok(incomeExpenseRepo.state.value.some((t) => t.id === manual.id))
})

test('소속 없는 거래의 합계는 주 멤버를 바꾸면 대시보드처럼 따라간다', async () => {
  const t = addDash(100)
  ex.transactions.value = [{ ...t, memberId: undefined }]
  ie.importFromDashboard(ex.transactions.value)
  await nextTick()
  assert.deepEqual(sums(), { [H]: 100 })
  fam.setPrimary(W)
  await nextTick()
  assert.deepEqual(sums(), { [W]: 100 })
})

test('구버전 키 판별', () => {
  assert.equal(isLegacyAggId('agg::2026-12::급여::지출'), true)
  assert.equal(isLegacyAggId(aggSourceId('2026-12', '급여', '지출', H)), false)
  assert.equal(isLegacyAggId('manual-1'), false)
})
