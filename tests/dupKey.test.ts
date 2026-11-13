import { test } from 'node:test'
import assert from 'node:assert/strict'
import { countDuplicatesInFile, dupKey, pickAppendable, withImportKey } from '../utils/dupKey.ts'
import type { Transaction } from '../utils/types.ts'

let seq = 0
const T = (date: string, description: string, amount: number, extra: Partial<Transaction> = {}): Transaction => ({
  id: `t${++seq}`,
  date: new Date(`${date}T00:00:00`),
  description,
  amount: Math.abs(amount),
  negativeAmount: amount < 0,
  category: '식비',
  paymentMethod: '카드A',
  costType: '변동비',
  ...extra
} as Transaction)

test('같은 키는 기존 건수만큼만 건너뛴다 (정상 2건·결제/취소 보존)', () => {
  const existing = withImportKey([T('2026-03-01', '스타벅스', 5000), T('2026-03-01', '스타벅스', 5000)])
  const incoming = withImportKey([
    T('2026-03-01', '스타벅스', 5000), T('2026-03-01', '스타벅스', 5000), T('2026-03-01', '스타벅스', 5000),
    T('2026-03-01', '스타벅스', -5000)
  ])
  const r = pickAppendable(existing, incoming)
  assert.equal(r.skipped, 2)
  assert.equal(r.added.length, 2)
  assert.equal(r.added.filter((t) => t.negativeAmount).length, 1)
})

test('새 파일 안의 중복끼리는 지우지 않는다', () => {
  const incoming = withImportKey([T('2026-03-02', 'GS25', 1200), T('2026-03-02', 'GS25', 1200)])
  assert.equal(countDuplicatesInFile(incoming), 1)
  assert.equal(pickAppendable([], incoming).added.length, 2)
})

test('저장 후 내용·결제수단을 고쳐도 같은 파일 재업로드는 중복으로 걸러진다', () => {
  const [saved] = withImportKey([T('2026-03-03', '쿠팡', 30000)])
  const edited = { ...saved!, description: '쿠팡 (생활용품)', paymentMethod: '카드B', category: '생활' }
  const again = withImportKey([T('2026-03-03', '쿠팡', 30000)])
  assert.equal(pickAppendable([edited], again).skipped, 1)
})

test('분류 규칙이 업로드 때 결제수단을 바꿔도 원본 키로 비교한다', () => {
  // withImportKey 다음에 규칙이 결제수단을 바꾼 상황
  const ruleApplied = (t: Transaction): Transaction => ({ ...t, paymentMethod: '지역화폐' })
  const first = withImportKey([T('2026-03-04', '동네마트', 8000)]).map(ruleApplied)
  const second = withImportKey([T('2026-03-04', '동네마트', 8000)]) // 그 사이 규칙이 꺼짐
  assert.equal(pickAppendable(first, second).skipped, 1)
})

test('원본 키가 없는 구버전 기존 거래와도 지금 값으로 맞춘다', () => {
  const legacy = [T('2026-03-05', '이마트', 42000)] // importKey 없음
  const incoming = withImportKey([T('2026-03-05', '이마트', 42000)])
  assert.equal(pickAppendable(legacy, incoming).skipped, 1)
})

test('내용·결제수단의 공백·유니코드·대소문자 차이는 같은 행으로 본다', () => {
  const nfd = '스타벅스'.normalize('NFD')
  assert.equal(
    dupKey(T('2026-03-06', `  ${nfd}   강남점 `, 4500, { paymentMethod: 'KB 카드' })),
    dupKey(T('2026-03-06', '스타벅스 강남점', 4500, { paymentMethod: 'kb  카드' }))
  )
})

test('날짜·금액·부호가 다르면 다른 거래다', () => {
  const base = dupKey(T('2026-03-07', 'A', 1000))
  assert.notEqual(base, dupKey(T('2026-03-08', 'A', 1000)))
  assert.notEqual(base, dupKey(T('2026-03-07', 'A', 1001)))
  assert.notEqual(base, dupKey(T('2026-03-07', 'A', -1000)))
})
