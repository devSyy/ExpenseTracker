import { test } from 'node:test'
import assert from 'node:assert/strict'
import { classifyRefunds, linkLegacyRefundPeers, unlinkStaleRefunds } from '../utils/refund.ts'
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

/** 지출 합계 — 앱의 규칙: 음수·환불·환불 짝(원결제/입금)은 합계에 넣지 않는다 */
const spend = (txs: Transaction[]) =>
  txs.filter((t) => !t.negativeAmount && !t.refund && !t.refundPair).reduce((s, t) => s + t.amount, 0)

test('부호 규약(양수=지출): 같은 금액 양수 결제와 짝이 맞는 음수만 환불', () => {
  const txs = [T('2026-01-01', '쿠팡', 30000), T('2026-01-03', '쿠팡 취소', -30000), T('2026-01-05', '정산', -5000)]
  const { transactions, result } = classifyRefunds(txs)
  assert.equal(result.refundCount, 1)
  assert.equal(result.unmatchedNegativeCount, 1)
  assert.equal(transactions[1]!.refund, true)
  assert.equal(transactions[1]!.category, '환불')
  assert.match(transactions[1]!.note ?? '', /원본 카테고리: 식비/)
  assert.equal(transactions[0]!.refundPair, 'origin')
  assert.equal(transactions[2]!.category, '식비')          // 짝 없는 음수는 분류 유지
  assert.equal(spend(transactions), 0)
})

test('부호 규약(양수=지출): 수입 카테고리의 음수는 환불이 아니다', () => {
  const txs = [T('2026-01-01', '급여', 30000, { category: '급여' }), T('2026-01-02', '급여 정정', -30000, { category: '급여' })]
  const { result } = classifyRefunds(txs, { isExpenseCategory: (c) => c !== '급여' })
  assert.equal(result.refundCount, 0)
})

test('부호 규약(양수=지출): 한 결제는 한 환불에만 쓰이고, 환불일 이전 결제를 우선한다', () => {
  const txs = [T('2026-01-01', 'A', 10000), T('2026-01-10', 'A', 10000), T('2026-01-05', 'A 취소', -10000), T('2026-01-06', 'A 취소', -10000), T('2026-01-07', 'A 취소', -10000)]
  const { transactions, result } = classifyRefunds(txs)
  assert.equal(result.refundCount, 2)
  assert.equal(result.unmatchedNegativeCount, 1)
  assert.equal(transactions[0]!.refundPair, 'origin')     // 1/5 환불 → 1/1 결제 (이전 우선)
  assert.equal(transactions[1]!.refundPair, 'origin')     // 1/6 환불 → 남은 1/10 결제 (이전 후보 없음)
})

test('부호 규약(양수=지출): 환불 표현 없는 일반 입금은 결제와 금액이 같아도 짝짓지 않는다', () => {
  const txs = [T('2026-01-01', '마트', 50000), T('2026-01-02', '입금 내역', 50000, { category: '입출금' })]
  const { transactions } = classifyRefunds(txs)
  assert.equal(transactions[0]!.refundPair, undefined)
  assert.equal(transactions[1]!.refundPair, undefined)
})

test('타입 열 규약(지출=음수): 양수 지출은 환불, 같은 결제수단 이전 결제와 짝 — 2배 과대집계 회귀', () => {
  // 시제품은 환불(양수 지출)을 절댓값으로 더해 지출을 환불액 × 2 만큼 부풀렸다.
  const txs = [
    T('2026-02-01', '호텔', -200000, { paymentMethod: '카드A', fileType: '지출' }),
    T('2026-02-01', '호텔', -200000, { paymentMethod: '카드B', fileType: '지출' }),
    T('2026-02-03', '편의점', -5000, { fileType: '지출' }),
    T('2026-02-04', '호텔', 200000, { paymentMethod: '카드B', fileType: '지출', refundDeposit: true })
  ]
  const { transactions, result } = classifyRefunds(txs)
  assert.equal(result.refundCount, 1)
  assert.equal(transactions[3]!.refund, true)
  assert.equal(transactions[3]!.refundPair, 'deposit')
  assert.equal(transactions[3]!.category, '환불')
  assert.equal(transactions[1]!.refundPair, 'origin')     // 결제수단이 같은 카드B 결제
  assert.equal(transactions[0]!.refundPair, undefined)

  const naive = txs.reduce((s, t) => s + t.amount, 0)                  // 시제품 방식
  const net = transactions.filter((t) => t.negativeAmount && !t.refundPair).reduce((s, t) => s + t.amount, 0)
  assert.equal(net, 205000)                                             // 호텔 1건 + 편의점
  assert.equal(naive - net, 200000 * 2)                                 // 과대집계 = 환불액 × 2
})

test('타입 열 규약: 짝 없는 양수 지출도 환불로 분류 (지출 합계에 넣지 않는다)', () => {
  const txs = [T('2026-03-01', '포인트 환급', 3000, { fileType: '지출', refundDeposit: true }), T('2026-03-02', '식당', -9000, { fileType: '지출' })]
  const { transactions, result } = classifyRefunds(txs)
  assert.equal(result.refundCount, 1)
  assert.equal(transactions[0]!.category, '환불')
  assert.equal(transactions[1]!.refundPair, undefined)    // 환불일 이후 결제는 짝이 아니다
})

test('입력 배열은 변경하지 않는다', () => {
  const txs = [T('2026-01-01', 'A', 1000), T('2026-01-02', 'A 취소', -1000)]
  const before = JSON.stringify(txs)
  classifyRefunds(txs)
  assert.equal(JSON.stringify(txs), before)
})

test('짝은 서로의 id를 refundPeer로 가리킨다 (두 규약 모두)', () => {
  const a = classifyRefunds([T('2026-01-01', '쿠팡', 30000), T('2026-01-03', '쿠팡 취소', -30000)]).transactions
  assert.equal(a[0]!.refundPeer, a[1]!.id)
  assert.equal(a[1]!.refundPeer, a[0]!.id)
  const b = classifyRefunds([
    T('2026-02-01', '호텔', -200000, { fileType: '지출' }),
    T('2026-02-04', '호텔', 200000, { fileType: '지출', refundDeposit: true }),
    T('2026-02-05', '포인트 환급', 3000, { fileType: '지출', refundDeposit: true })
  ]).transactions
  assert.equal(b[0]!.refundPeer, b[1]!.id)
  assert.equal(b[1]!.refundPeer, b[0]!.id)
  assert.equal(b[2]!.refundPeer, undefined)               // 짝 없는 환불
})

test('unlinkStaleRefunds: 환불 행이 환불 카테고리를 벗어나면 양쪽 표시를 푼다', () => {
  const [origin, refund] = classifyRefunds([T('2026-01-01', '쿠팡', 30000), T('2026-01-03', '쿠팡 취소', -30000)]).transactions
  const out = unlinkStaleRefunds([origin!, { ...refund!, category: '쇼핑' }])
  assert.equal(out[0]!.refundPair, undefined)
  assert.equal(out[0]!.refundPeer, undefined)
  assert.equal(out[1]!.refund, undefined)
  assert.equal(out[1]!.refundPeer, undefined)
  assert.equal(out[1]!.category, '쇼핑')
  assert.equal(spend(out), 30000)                         // 원래 결제가 다시 지출로 잡힌다
})

test('unlinkStaleRefunds: 짝 한쪽이 삭제되면 남은 행의 짝 표시만 푼다', () => {
  const [origin, refund] = classifyRefunds([T('2026-01-01', '쿠팡', 30000), T('2026-01-03', '쿠팡 취소', -30000)]).transactions
  const onlyOrigin = unlinkStaleRefunds([origin!])
  assert.equal(onlyOrigin[0]!.refundPair, undefined)
  const onlyRefund = unlinkStaleRefunds([refund!])
  assert.equal(onlyRefund[0]!.refund, true)               // 환불금은 그대로 환불
  assert.equal(onlyRefund[0]!.category, '환불')
  assert.equal(onlyRefund[0]!.refundPeer, undefined)
})

test('unlinkStaleRefunds: 깨진 짝이 없으면 같은 배열을 돌려준다', () => {
  const txs = classifyRefunds([T('2026-01-01', '쿠팡', 30000), T('2026-01-03', '쿠팡 취소', -30000), T('2026-01-04', '마트', 5000)]).transactions
  assert.equal(unlinkStaleRefunds(txs), txs)
})

test('linkLegacyRefundPeers: 구버전 짝을 금액·날짜로 다시 잇고, 소유자가 다르면 잇지 않는다', () => {
  const strip = (t: Transaction) => { const { refundPeer: _p, ...r } = t; return r as Transaction }
  const [o1, r1] = classifyRefunds([T('2026-01-01', '쿠팡', 30000), T('2026-01-03', '쿠팡 취소', -30000)]).transactions.map(strip)
  const other = { ...strip(classifyRefunds([T('2026-01-02', '쿠팡', 30000), T('2026-01-02', '쿠팡 취소', -30000)]).transactions[0]!), memberId: 'm2' } as Transaction
  const linked = linkLegacyRefundPeers([o1!, r1!, other])
  assert.equal(linked[0]!.refundPeer, r1!.id)
  assert.equal(linked[1]!.refundPeer, o1!.id)
  assert.equal(linked[2]!.refundPeer, undefined)
  // 다시 이은 뒤 환불 행 카테고리를 바꾸면 원래 결제 표시도 풀린다 (기존 데이터 정리 경로)
  const fixed = unlinkStaleRefunds([linked[0]!, { ...linked[1]!, category: '쇼핑' }])
  assert.equal(fixed[0]!.refundPair, undefined)
})
