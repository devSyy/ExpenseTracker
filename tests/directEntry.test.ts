// 엑셀 저장 — 직접 입력한 거래는 남기고, 파일과 겹치는 행은 건너뛴다
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { nextTick } from 'vue'
import { useFamily } from '../composables/useFamily.ts'
import { useExpenses } from '../composables/useExpenses.ts'
import { useIncomeExpense } from '../composables/useIncomeExpense.ts'
import { incomeExpenseRepo } from '../repositories/incomeExpenseRepository.ts'
import { deriveFields } from '../utils/classify.ts'
import { withImportKey } from '../utils/dupKey.ts'
import type { Transaction } from '../utils/types.ts'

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

let seq = 0
/** 파일 행 — 금액이 음수면 원본 음수 */
const row = (description: string, amount: number, extra: Partial<Transaction> = {}): Transaction => {
  const date = new Date('2026-12-10T00:00:00')
  return withImportKey([{
    id: `r${++seq}`, date, description, amount: Math.abs(amount), negativeAmount: amount < 0,
    category: '식비', paymentMethod: '롯데카드', costType: '변동비', ...deriveFields(date), ...extra
  } as Transaction])[0]!
}
const manual = (description: string, amount: number, paymentMethod = '기타결제', memberId = H, category = '식비') =>
  ex.addTransaction({ date: '2026-12-10', description, amount, category, paymentMethod, memberId })!
const save = (rows: Transaction[], mode: 'replace' | 'append' = 'replace') => ex.saveMemberTransactions(H, rows, 'a.xlsx', mode)
const names = () => ex.transactions.value.map((t) => t.description).sort()
/** 음수 = 지출로 판별되게 하는 은행 파일 행 */
const bank = () => [1, 2, 3, 4, 5].map((n) => row(`출금${n}`, -1000 * n, { paymentMethod: '국민통장' }))

test('교체: 전에 올린 거래만 바뀌고 직접 입력과 다른 구성원 거래는 남는다', () => {
  save([row('옛거래', 1000)])
  const m = manual('시장', 3000)
  manual('아내것', 4000, '기타결제', W)
  const r = save([row('새거래', 2000)])
  assert.deepEqual(names(), ['새거래', '시장', '아내것'])
  assert.deepEqual([r.replaced, r.kept, r.skipped, r.count], [1, 1, 0, 2])
  assert.ok(ex.transactions.value.some((t) => t.id === m.id))
})

test('겹치는 건은 직접 입력한 쪽만 남고, 직접 입력 1건은 파일 1행만 거른다', () => {
  const m = manual('커피', 5000)
  const r = save([row('커피', 5000), row('커피', 5000), row('빵', 5000)])
  assert.deepEqual([r.skipped, r.count], [1, 3])
  assert.ok(ex.transactions.value.some((t) => t.id === m.id))
})

test('결제수단을 분명히 골랐고 파일과 다르면 다른 거래로 본다', () => {
  manual('커피', 5000, '현금')
  assert.equal(save([row('커피', 5000)]).skipped, 0)
})

test('지출이 음수인 은행 파일과도 맞추고, 들어온 돈과는 맞추지 않는다', () => {
  manual('관리비', 7000)
  assert.equal(save([...bank(), row('관리비', -7000, { paymentMethod: '국민통장' })]).skipped, 1)
  assert.equal(save([...bank(), row('관리비', 7000, { paymentMethod: '국민통장' })]).skipped, 0)
})

test('같은 파일을 추가 저장해도 거른 행이 되살아나지 않는다', () => {
  manual('관리비', 7000)
  const file = () => [...bank(), row('관리비', -7000, { paymentMethod: '국민통장' })]
  save(file())
  const before = ex.transactions.value.length
  const r = save(file(), 'append')
  assert.deepEqual([r.skipped, ex.transactions.value.length], [6, before])
})

test('수입/지출에 입력한 항목도 남고 파일과 겹치면 한 번만 센다', () => {
  ie.add({ date: '2026-12-10', kind: '지출', category: '식비', description: '장보기', paymentMethod: '카드', amount: 9000, note: '' })
  const id = ex.transactions.value[0]!.id
  ex.transactions.value = ex.transactions.value.map((t) => ({ ...t, excluded: true }))
  const r = save([row('장보기', 9000), row('기타', 1)])
  assert.deepEqual([r.kept, r.skipped, ex.transactions.value.length], [1, 1, 2])
  assert.equal(ex.transactions.value.find((t) => t.id === id)?.excluded, true)
})

test('거른 결제의 환불 짝은 남긴 거래로 옮긴다', () => {
  const m = manual('신발', 50000)
  const a = row('신발', 50000, { refundPair: 'origin' })
  const b = row('신발', -50000, { refund: true, category: '환불', refundPeer: a.id })
  a.refundPeer = b.id
  save([a, b])
  const kept = ex.transactions.value.find((t) => t.id === m.id)!
  const refund = ex.transactions.value.find((t) => t.refund)!
  assert.equal(ex.transactions.value.length, 2)
  assert.deepEqual([kept.refundPair, kept.refundPeer, refund.refundPeer], ['origin', refund.id, kept.id])
})
