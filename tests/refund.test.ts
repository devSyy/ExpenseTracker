import { test } from 'node:test'
import assert from 'node:assert/strict'
import { classifyRefunds, detectSignConvention, isTransferLike, linkLegacyRefundPeers, negativeConventionInflowIds, reclassifyRefunds, unlinkStaleRefunds } from '../utils/refund.ts'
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

test('계좌이체·송금은 환불이 아니다: 같은 금액 출금·입금이어도 짝짓지 않는다 (부호 규약)', () => {
  const txs = [
    T('2026-04-01', '홍*동', 100000, { category: '기타' }),              // 받은 송금 (마스킹 이름)
    T('2026-04-02', '홍*동', -100000, { category: '기타' }),             // 보낸 송금
    T('2026-04-03', '입금 내역', 50000, { category: '입출금' }),
    T('2026-04-03', '출금 내역', -50000, { category: '입출금' }),
    T('2026-04-04', '토스 송금', -20000),
    T('2026-04-04', '식당', 20000),
    T('2026-04-05', 'KB 계좌이체', -30000, { category: '이체' }),
    T('2026-04-05', '마트', 30000)
  ]
  const { transactions, result } = classifyRefunds(txs)
  assert.equal(result.refundCount, 0)
  assert.ok(transactions.every((t) => !t.refund && !t.refundPair && t.category !== '환불'))
})

test('계좌이체와 섞여 있어도 진짜 결제 취소는 환불로 잡는다', () => {
  const txs = [T('2026-04-01', '이체', 30000, { category: '계좌이체' }), T('2026-04-02', '쿠팡', 30000), T('2026-04-03', '쿠팡 취소', -30000)]
  const { transactions, result } = classifyRefunds(txs)
  assert.equal(result.refundCount, 1)
  assert.equal(transactions[1]!.refundPair, 'origin')     // 이체가 아니라 쿠팡 결제와 짝
  assert.equal(transactions[0]!.refundPair, undefined)
  assert.equal(transactions[2]!.category, '환불')
})

test('자동이체(공과금 납부)는 이체 성격이 아니다', () => {
  assert.equal(isTransferLike({ category: '통신비', description: 'KT 자동이체' }), false)
  assert.equal(isTransferLike({ category: '식비', description: '오픈뱅킹 이체' }), true)
  assert.equal(isTransferLike({ category: '식비', description: '스타벅스', fileType: '이체' }), true)
})

test('타입 열 규약: 타입이 지출이어도 이체 성격 양수 행은 환불로 바꾸지 않는다', () => {
  const txs = [
    T('2026-05-01', '김*수', -70000, { category: '금융', fileType: '지출' }),
    T('2026-05-02', '김*수', 70000, { category: '금융', fileType: '지출', refundDeposit: true }),
    T('2026-05-03', '호텔', -200000, { fileType: '지출' }),
    T('2026-05-04', '호텔', 200000, { fileType: '지출', refundDeposit: true })
  ]
  const { transactions, result } = classifyRefunds(txs)
  assert.equal(result.refundCount, 1)
  assert.equal(transactions[1]!.category, '금융')
  assert.equal(transactions[1]!.refund, undefined)
  assert.equal(transactions[0]!.refundPair, undefined)
  assert.equal(transactions[3]!.category, '환불')
  assert.equal(transactions[2]!.refundPair, 'origin')
})

// ── 부호 규약 판별 ('음수 = 지출' 파일) ──

/** 음수 = 지출 규약의 카드 내역 — 결제 5건(음수) */
const cardSpend = (pm = '삼성카드') => [-5000, -8000, -9000, -12000, -4000].map((a, k) => T(`2026-05-0${k + 1}`, `가게${k}`, a, { paymentMethod: pm }))

test('detectSignConvention: 입금 표현·음수 비율로 결제수단별 규약을 가리고, 모르는 결제수단은 다수결을 따른다', () => {
  const txs = [
    ...cardSpend('카드A'),                                                                    // 음수 100% → 음수 = 지출
    ...[1, 2, 3, 4, 5].map((k) => T(`2026-05-0${k}`, `상점${k}`, 1000 * k, { paymentMethod: '카드B' })),   // 양수 100% → 양수 = 지출
    T('2026-05-01', '통장 이자', 120, { paymentMethod: '통장C' }), T('2026-05-02', '급여', 3000000, { paymentMethod: '통장C' }),
    T('2026-05-03', '편의점', -3000, { paymentMethod: '통장C' }),                               // 입금 표현이 양수 쪽 → 음수 = 지출
    T('2026-05-04', '무언가', -1000, { paymentMethod: '페이D' })                                // 1건 → 판정 불가 → 다수결
  ]
  const c = detectSignConvention(txs)
  assert.equal(c.get('카드A'), 'negative')
  assert.equal(c.get('카드B'), 'positive')
  assert.equal(c.get('통장C'), 'negative')
  assert.equal(c.get('페이D'), 'negative')                 // 판정된 거래 수: negative 8 > positive 5
})

test('negativeConventionInflowIds: 음수 = 지출 계좌의 양수 입금만 고르고, 양수 = 지출 명세서와 멤버는 따로 본다', () => {
  const bank = '토스뱅크 통장'
  const txs = [
    T('2026-01-01', '통장 이자', 100, { id: 'i1', paymentMethod: bank }),
    T('2026-01-02', '통장 이자', 120, { id: 'i2', paymentMethod: bank }),
    T('2026-01-03', '가스,전기요금', 110000, { id: 'memo', paymentMethod: bank, category: '주거/통신' }),   // 메모가 붙은 입금
    T('2026-01-04', '서울도시가스', -50000, { id: 'gas', paymentMethod: bank, category: '주거/통신' }),
    ...[1, 2, 3, 4, 5].map((k) => T(`2026-01-0${k}`, `상점${k}`, 1000 * k, { id: `c${k}`, paymentMethod: '카드B' })),   // 양수 = 지출 명세서
    T('2026-01-05', '가스,전기요금', 110000, { id: 'other', paymentMethod: bank, memberId: 'm2' } as Partial<Transaction>)  // 다른 멤버 — 판별 근거 없음
  ]
  const ids = negativeConventionInflowIds(txs)
  assert.ok(ids.has('memo'))
  assert.ok(ids.has('i1'))
  assert.ok(!ids.has('gas'))
  assert.ok(!ids.has('c1'))
  assert.ok(!ids.has('other'))
})

test('음수 = 지출 규약(타입 열 없음): 카드의 양수가 환불이고 음수 결제가 원래 결제다 — 반대로 짝짓지 않는다', () => {
  const txs = [
    ...cardSpend(),
    T('2026-05-10', '쿠팡', -30000, { paymentMethod: '삼성카드', category: '쇼핑' }),
    T('2026-05-12', '쿠팡', 30000, { paymentMethod: '삼성카드', category: '쇼핑' })
  ]
  const { transactions, result } = classifyRefunds(txs)
  assert.equal(result.refundCount, 1)
  assert.equal(transactions[6]!.category, '환불')            // 양수 = 돌려받은 돈
  assert.equal(transactions[6]!.refundPair, 'deposit')
  assert.equal(transactions[5]!.category, '쇼핑')            // 결제는 그대로
  assert.equal(transactions[5]!.refundPair, 'origin')
})

test('음수 = 지출 규약: 통장 양수는 환불 표현이나 같은 가맹점 결제 짝이 있을 때만 환불 — 내 계좌 입금·급여는 아니다', () => {
  const bank = '토스뱅크 통장'
  const txs = [
    ...cardSpend(),
    T('2026-01-10', '허니문리조트', -348409, { paymentMethod: '삼성카드', category: '여행' }),
    T('2026-01-01', '통장 이자', 100, { paymentMethod: bank, category: '금융수입' }),
    T('2026-01-02', '통장 이자', 120, { paymentMethod: bank, category: '금융수입' }),
    T('2026-01-20', '(주)허니문리조', 348409, { paymentMethod: bank, category: '용돈' }),   // 가맹점이 돌려준 돈
    T('2026-01-21', '김지혜', 50000, { paymentMethod: bank, category: '기타' }),             // 내 계좌 입금
    T('2026-01-21', '김지혜', -50000, { paymentMethod: '모임통장', category: '기타' }),
    T('2026-01-25', '(주)회사', 2000000, { paymentMethod: bank, category: '기타' }),          // 짝 없는 사업자 입금
    T('2026-01-26', '쿠팡 환불', 9000, { paymentMethod: bank, category: '쇼핑' })             // 환불 표현 → 짝 없어도 환불
  ]
  const { transactions } = classifyRefunds(txs, { isExpenseCategory: (c) => c !== '금융수입' })
  const by = (d: string) => transactions.filter((t) => t.description === d)
  assert.equal(by('(주)허니문리조')[0]!.category, '환불')
  assert.equal(by('허니문리조트')[0]!.refundPair, 'origin')
  assert.ok(by('김지혜').every((t) => t.category === '기타' && !t.refundPair))
  assert.equal(by('(주)회사')[0]!.category, '기타')
  assert.equal(by('쿠팡 환불')[0]!.category, '환불')
})

test('reclassifyRefunds: 거꾸로 판정된 예전 결과를 지금 규칙으로 바로잡고, 다시 돌리면 바뀌는 것이 없다', () => {
  // 예전 판정(양수 = 지출 전제)이 '음수 = 지출' 카드 내역에 남긴 상태 — 결제(음수)가 환불, 환불금(양수)이 원래 결제
  const pay = T('2026-05-10', '쿠팡', -30000, { id: 'pay', paymentMethod: '삼성카드', category: '환불', refund: true, refundPeer: 'back', note: '원본 카테고리: 쇼핑' })
  const back = T('2026-05-12', '쿠팡', 30000, { id: 'back', paymentMethod: '삼성카드', category: '쇼핑', refundPair: 'origin', refundPeer: 'pay' })
  const manual = T('2026-05-13', '직접 고른 환불', -7000, { id: 'manual', paymentMethod: '삼성카드', category: '환불' })
  const txs = [...cardSpend(), pay, back, manual]
  const r = reclassifyRefunds(txs)
  const get = (id: string) => r.transactions.find((t) => t.id === id)!
  assert.deepEqual(r.unrefunded, ['pay'])
  assert.deepEqual(r.refunded, ['back'])
  assert.equal(get('pay').category, '쇼핑')
  assert.equal(get('pay').note, undefined)
  assert.equal(get('pay').refundPair, 'origin')
  assert.equal(get('back').category, '환불')
  assert.match(get('back').note ?? '', /원본 카테고리: 쇼핑/)
  assert.equal(get('manual').category, '환불')                // 사용자가 고른 환불은 그대로
  assert.equal(get('manual').refund, undefined)

  const again = reclassifyRefunds(r.transactions)
  assert.equal(again.transactions, r.transactions)          // 멱등 — 두 번째 실행은 바꾸는 게 없다
})

test('reclassifyRefunds: 송금이 환불로 바뀐 예전 결과를 원래 카테고리로 돌리고, 가족 멤버끼리는 짝짓지 않는다', () => {
  const sent = T('2026-04-02', '홍*동', -100000, { id: 's', category: '환불', refund: true, note: '메모 / 원본 카테고리: 기타' })
  const got = T('2026-04-01', '홍*동', 100000, { id: 'g', category: '기타', refundPair: 'origin' })
  const a = T('2026-04-03', '쿠팡', 30000, { id: 'a', memberId: 'm1' } as Partial<Transaction>)
  const b = T('2026-04-04', '쿠팡 취소', -30000, { id: 'b', memberId: 'm2' } as Partial<Transaction>)
  const r = reclassifyRefunds([sent, got, a, b])
  const get = (id: string) => r.transactions.find((t) => t.id === id)!
  assert.equal(get('s').category, '기타')
  assert.equal(get('s').note, '메모')
  assert.equal(get('g').refundPair, undefined)
  assert.equal(get('b').category, '식비')                    // 다른 멤버의 결제와는 짝이 아니다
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

// ── 나눠서 받은 환불 (타입 열 규약: 음수 = 결제, '지출' 타입 양수 = 환불) ──
const pay = (date: string, desc: string, amount: number, pm: string) => T(date, desc, -amount, { paymentMethod: pm, category: '교통', fileType: '지출' })
const back = (date: string, desc: string, amount: number, pm: string) => T(date, desc, amount, { paymentMethod: pm, category: '교통', fileType: '지출', refundDeposit: true })

test('나눠서 받은 환불: 환불 합계가 결제 금액과 같으면 결제 1건과 짝짓는다', () => {
  const txs = [pay('2026-01-25', '한국철도공사', 62700, '카카오페이'), back('2026-02-15', '한국철도공사', 30500, '카카오페이'), back('2026-02-15', '한국철도공사', 32200, '카카오페이')]
  const { transactions: out } = classifyRefunds(txs)
  assert.equal(out[0]!.refundPair, 'origin')
  assert.deepEqual(out[0]!.refundPeers, [out[1]!.id, out[2]!.id])
  assert.equal(out[1]!.refundPeer, out[0]!.id)
  assert.equal(out[2]!.refundPeer, out[0]!.id)
  assert.equal(out[1]!.refundPair, 'deposit')
})

test('나눠서 받은 환불: 간편결제·카드에 두 번 기록된 환불은 결제수단이 같은 쪽만 짝짓는다', () => {
  const txs = [
    pay('2026-01-25', '한국철도공사', 62700, '카카오페이'),
    back('2026-02-15', '한국철도공사', 30500, '카카오페이'), back('2026-02-15', '한국철도공사', 32200, '카카오페이'),
    back('2026-02-20', '한국철도공사_간편', 30500, '삼성카드'), back('2026-02-20', '한국철도공사_간편', 32200, '삼성카드')
  ]
  const { transactions: out } = classifyRefunds(txs)
  assert.equal(out[0]!.refundPeers?.length, 2)
  assert.equal(out[3]!.refundPeer, undefined)
  assert.equal(out[4]!.refundPeer, undefined)
  assert.equal(out[3]!.refund, true) // 짝이 없어도 환불 행은 환불이다
})

test('나눠서 받은 환불: 일부만 환불·다른 결제수단·다른 가맹점·기간 밖이면 짝짓지 않는다', () => {
  const cases: Transaction[][] = [
    [pay('2026-03-01', '쿠팡', 30000, '삼성카드'), back('2026-03-05', '쿠팡', 8000, '삼성카드'), back('2026-03-05', '쿠팡', 11900, '삼성카드')],
    [pay('2026-03-01', '쿠팡', 19900, '국민카드'), back('2026-03-05', '쿠팡', 8000, '삼성카드'), back('2026-03-05', '쿠팡', 11900, '삼성카드')],
    [pay('2026-03-01', '무신사', 19900, '삼성카드'), back('2026-03-05', '쿠팡', 8000, '삼성카드'), back('2026-03-05', '쿠팡', 11900, '삼성카드')],
    [pay('2025-09-01', '쿠팡', 19900, '삼성카드'), back('2026-03-05', '쿠팡', 8000, '삼성카드'), back('2026-03-05', '쿠팡', 11900, '삼성카드')],
    [pay('2026-03-10', '쿠팡', 19900, '삼성카드'), back('2026-03-05', '쿠팡', 8000, '삼성카드'), back('2026-03-05', '쿠팡', 11900, '삼성카드')]
  ]
  for (const txs of cases) assert.equal(classifyRefunds(txs).transactions[0]!.refundPair, undefined)
})

test('나눠서 받은 환불: 금액이 같은 1:1 짝이 먼저다', () => {
  const txs = [pay('2026-04-01', '쿠팡', 8000, '삼성카드'), pay('2026-04-02', '쿠팡', 19900, '삼성카드'), back('2026-04-05', '쿠팡', 8000, '삼성카드'), back('2026-04-05', '쿠팡', 11900, '삼성카드')]
  const { transactions: out } = classifyRefunds(txs)
  assert.equal(out[2]!.refundPeer, out[0]!.id) // 8,000원 환불은 8,000원 결제와
  assert.equal(out[1]!.refundPair, undefined)  // 남은 11,900원만으로는 19,900원 결제와 맞지 않는다
})

test('나눠서 받은 환불: 환불 한 건이 지워지거나 환불에서 빠지면 묶음 전체의 짝 표시를 푼다', () => {
  const txs = [pay('2026-01-25', '한국철도공사', 62700, '카카오페이'), back('2026-02-15', '한국철도공사', 30500, '카카오페이'), back('2026-02-15', '한국철도공사', 32200, '카카오페이')]
  const out = classifyRefunds(txs).transactions
  const deleted = unlinkStaleRefunds([out[0]!, out[2]!])
  assert.equal(deleted[0]!.refundPair, undefined)
  assert.equal(deleted[0]!.refundPeers, undefined)
  assert.equal(deleted[1]!.refundPeer, undefined)
  assert.equal(deleted[1]!.refund, true) // 환불금은 여전히 쓴 돈이 아니다
  const moved = unlinkStaleRefunds([out[0]!, { ...out[1]!, category: '교통' }, out[2]!])
  assert.equal(moved[0]!.refundPair, undefined)
  assert.equal(moved[1]!.refund, undefined)
  assert.equal(moved[2]!.refundPeer, undefined)
})

test('환불 다시 판정: 짝 없던 환불이 나눠서 받은 환불로 짝지어지면 짝 표시 변경에 나온다', () => {
  const stored = [
    pay('2026-10-24', '쿠팡(쿠페이)', 19900, '삼성카드'),
    { ...back('2026-10-25', '쿠팡(쿠페이)', 8000, '삼성카드'), refund: true, refundPair: 'deposit' as const, category: '환불', note: '원본 카테고리: 교통' },
    { ...back('2026-10-25', '쿠팡(쿠페이)', 11900, '삼성카드'), refund: true, refundPair: 'deposit' as const, category: '환불', note: '원본 카테고리: 교통' }
  ]
  const r = reclassifyRefunds(stored)
  assert.deepEqual(new Set(r.relinked), new Set(stored.map((t) => t.id)))
  assert.equal(r.refunded.length + r.unrefunded.length, 0)
  assert.equal(r.transactions[0]!.refundPair, 'origin')
  assert.equal(r.transactions[1]!.refundPeer, stored[0]!.id)
  // 다시 돌려도 바뀌는 것이 없다
  const again = reclassifyRefunds(r.transactions)
  assert.equal(again.relinked.length + again.refunded.length + again.unrefunded.length, 0)
})
