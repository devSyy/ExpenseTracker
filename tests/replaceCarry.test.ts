// 엑셀 교체 저장 때 직접 고친 내용 이어받기 — utils/replaceCarry.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { carryUserEdits, matchReplaced } from '../utils/replaceCarry.ts'
import { withImportKey } from '../utils/dupKey.ts'
import { deriveFields } from '../utils/classify.ts'
import type { Transaction } from '../utils/types.ts'

const T = (id: string, date: string, description: string, amount: number, extra: Partial<Transaction> = {}): Transaction => {
  const d = new Date(`${date}T00:00:00`)
  return withImportKey([{ id, date: d, description, amount, category: '식비', paymentMethod: '카드A', costType: '변동비', ...deriveFields(d), ...extra } as Transaction])[0]!
}
const isIncome = (t: Transaction) => t.category === '급여'

test('고친 게 없으면 새 행을 그대로 쓴다', () => {
  const fresh = T('n', '2026-12-01', 'CU', 1000)
  assert.equal(carryUserEdits(T('o', '2026-12-01', 'CU', 1000), fresh, isIncome), fresh)
})

test('직접 고른 카테고리·구분·제외·일회성·메모를 새 행으로 옮긴다', () => {
  const old = { ...T('o', '2026-12-01', 'CU', 1000), category: '교육', categoryManual: true, costType: '고정비', excluded: true, oneOff: true, note: '내 메모' } as Transaction
  const r = carryUserEdits(old, T('n', '2026-12-01', 'CU', 1000), isIncome)
  assert.deepEqual([r.id, r.category, r.categoryManual, r.costType, r.excluded, r.oneOff, r.note], ['n', '교육', true, '고정비', true, true, '내 메모'])
})

test('자동 분류된 카테고리는 새 분류 결과를 따른다', () => {
  const r = carryUserEdits({ ...T('o', '2026-12-01', 'CU', 1000), category: '기타' }, T('n', '2026-12-01', 'CU', 1000), isIncome)
  assert.equal(r.category, '식비')
})

test('저장 후 고친 날짜·내용·금액·결제수단을 옮기고 연·월도 맞춘다', () => {
  const orig = T('o', '2026-12-01', 'CU', 1000)
  const moved = new Date('2026-11-30T00:00:00')
  const old = { ...orig, date: moved, ...deriveFields(moved), description: '편의점', amount: 1500, paymentMethod: '카드B', category: '마트' }
  const fresh = T('n', '2026-12-01', 'CU', 1000)
  assert.equal(matchReplaced([old], [fresh]).get('n'), old)
  const r = carryUserEdits(old, fresh, isIncome)
  assert.deepEqual([r.month, r.description, r.amount, r.paymentMethod, r.category, r.importKey], [11, '편의점', 1500, '카드B', '마트', fresh.importKey])
})

test('수입이라 자동으로 켜진 제외는 옮기지 않고, 사용자가 푼 자동 제외는 다시 켜지지 않는다', () => {
  const inc = { ...T('o', '2026-12-01', '급여', 1000), category: '급여', excluded: true }
  assert.notEqual(carryUserEdits(inc, T('n', '2026-12-01', '급여', 1000), isIncome).excluded, true)
  const off = { ...T('o', '2026-12-01', 'CU', 1000), excluded: false, autoExcludeApplied: true }
  const r = carryUserEdits(off, T('n', '2026-12-01', 'CU', 1000), isIncome)
  assert.deepEqual([r.excluded, r.autoExcludeApplied], [false, true])
})

test('환불 짝은 금액을 바꾸지 않고, 환불 행의 자동 비고는 옮기지 않는다', () => {
  const old = { ...T('o', '2026-12-01', 'CU', 1000), amount: 900, refund: true, note: '원본: 마트' }
  const r = carryUserEdits(old, { ...T('n', '2026-12-01', 'CU', 1000), refund: true }, isIncome)
  assert.deepEqual([r.amount, r.note], [1000, undefined])
})

test('같은 키가 여러 건이면 건수만큼만 짝짓고, 파일에 없는 거래는 짝이 없다', () => {
  const olds = [T('o1', '2026-12-01', 'CU', 1000), T('o2', '2026-12-01', 'CU', 1000), T('gone', '2026-12-02', '마트', 5000)]
  const news = ['n1', 'n2', 'n3'].map((id) => T(id, '2026-12-01', 'CU', 1000))
  assert.deepEqual([...matchReplaced(olds, news)].map(([k, v]) => [k, v.id]), [['n1', 'o1'], ['n2', 'o2']])
})

test('원본 키가 없는 구버전 거래와도 지금 값으로 짝짓는다', () => {
  const { importKey: _k, ...legacy } = T('o', '2026-12-01', 'CU', 1000)
  assert.equal(matchReplaced([legacy as Transaction], [T('n', '2026-12-01', 'CU', 1000)]).get('n')?.id, 'o')
})
