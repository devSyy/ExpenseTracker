import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nameMatches, isMaskedName, isTriageCandidate, suggestTriage, groupTriage, splitTriage, detectOwnTransferPairs, detectSalary, circularTypicalDay, detectCollectionGaps, type CheckTx } from '../utils/dataCheck.ts'

let seq = 0
const T = (date: string, description: string, amount: number, extra: Partial<CheckTx> = {}): CheckTx => ({
  id: `c${++seq}`,
  date: new Date(`${date}T00:00:00`),
  description,
  amount: Math.abs(amount),
  negativeAmount: amount < 0,
  category: '입출금',
  paymentMethod: '급여통장',
  ...extra
})

test('nameMatches / isMaskedName', () => {
  assert.equal(nameMatches('유*열', '유승열'), true)
  assert.equal(nameMatches('유승열', '유승열'), true)
  assert.equal(nameMatches('유*훈', '유승열'), false)
  assert.equal(nameMatches('유*', '유승열'), false)
  assert.equal(isMaskedName('김*혜'), true)
  assert.equal(isMaskedName('남궁*민'), true)
  assert.equal(isMaskedName('입금 내역'), false)
  assert.equal(isMaskedName('스타벅스'), false)
})

test('isTriageCandidate: 미분류 카테고리 + 지출로 잡힌 송금 내역, 환불 짝 제외', () => {
  assert.equal(isTriageCandidate(T('2026-01-01', '입금 내역', 1000)), true)
  assert.equal(isTriageCandidate(T('2026-01-01', '입금 내역', 1000, { category: '미분류' })), true)
  assert.equal(isTriageCandidate(T('2026-01-01', '송금 내역', -100000, { category: '금융' })), true)
  assert.equal(isTriageCandidate(T('2026-01-01', '송금 내역', -100000, { category: '개인송금' })), false)
  assert.equal(isTriageCandidate(T('2026-01-01', '스타벅스', -4500, { category: '식비' })), false)
  assert.equal(isTriageCandidate(T('2026-01-01', '입금 내역', 1000, { refundPair: 'deposit' })), false)
  assert.equal(isTriageCandidate(T('2026-01-01', '입금 내역', 1000, { category: '기타' }), { unclassified: ['기타'] }), true)
})

test('suggestTriage: 급여 탐지 > 본인 이름 > 송금/마스킹 이름 순', () => {
  const salary = T('2026-01-25', '입금 내역', 3000000)
  assert.equal(suggestTriage(salary, { salaryIds: new Set([salary.id]) }), 'salary')
  assert.equal(suggestTriage(T('2026-01-01', '유*열', -50000), { ownNames: ['유승열'] }), 'own')
  assert.equal(suggestTriage(T('2026-01-01', '김*혜', -50000), { ownNames: ['유승열'] }), 'personal')
  assert.equal(suggestTriage(T('2026-01-01', '송금 내역', -50000)), 'personal')
  assert.equal(suggestTriage(T('2026-01-01', '출금 내역', -50000)), null)
})

test('groupTriage: 방향·결제수단·내용으로 묶고 건수 많은 순, 일반 표기는 규칙 불가', () => {
  const txs = [
    T('2026-01-01', '입금 내역', 820, { paymentMethod: '플러스박스' }),
    T('2026-01-03', '입금 내역', 2441, { paymentMethod: '플러스박스' }),
    T('2026-01-02', '출금 내역', -20000, { paymentMethod: '생활통장' }),
    T('2026-01-04', '유*열', -30000, { category: '이체' }),
    T('2026-01-05', '스타벅스', -4500, { category: '식비' })
  ]
  const g = groupTriage(txs, { ownNames: ['유승열'] })
  assert.equal(g.length, 3)
  assert.equal(g[0]!.key, '입금|플러스박스|입금 내역')
  assert.equal(g[0]!.ids.length, 2)
  assert.equal(g[0]!.total, 3261)
  assert.equal(g[0]!.ruleable, false)
  assert.equal(g[0]!.suggestion, null)
  const own = g.find((x) => x.description === '유*열')!
  assert.equal(own.direction, '출금')
  assert.equal(own.suggestion, 'own')
  assert.equal(own.ruleable, true)
})

test('detectSalary: 같은 계좌·비슷한 금액·비슷한 날짜가 3개월 이상이면 후보', () => {
  const txs = [
    T('2026-01-25', '입금 내역', 3000000),
    T('2026-02-24', '입금 내역', 3050000),       // 주말이라 하루 당겨짐
    T('2026-03-25', '입금 내역', 2980000),
    T('2026-04-24', '입금 내역', 3100000),
    T('2026-02-10', '입금 내역', 3000000),       // 같은 금액이지만 날짜가 동떨어짐 → 제외
    T('2026-01-03', '입금 내역', 820),           // 소액 이자
    T('2026-03-31', '입금 내역', 500000),        // 다른 금액대, 1회
    T('2026-04-30', '출금 내역', -3000000)       // 출금
  ]
  const c = detectSalary(txs)
  assert.equal(c.length, 1)
  assert.deepEqual(c[0]!.months, ['2026-01', '2026-02', '2026-03', '2026-04'])
  assert.equal(c[0]!.ids.length, 4)
  assert.equal(c[0]!.typicalDay, 25)
  assert.equal(c[0]!.medianAmount, 3025000)
  assert.equal(c[0]!.ongoing, true)
})

test('detectSalary: 말일 급여(31일 ↔ 1일)도 같은 무리로 본다, 2개월뿐이면 후보 아님', () => {
  const monthEnd = [T('2026-01-31', '월급', 2000000), T('2026-03-02', '월급', 2000000), T('2026-04-01', '월급', 2000000)]
  assert.equal(detectSalary(monthEnd).length, 1)
  assert.equal(detectSalary(monthEnd.slice(0, 2)).length, 0)
})

test('detectCollectionGaps: 직전 3개월 중앙값의 절반 미만인 달을 결제수단별로 짚는다', () => {
  const txs: CheckTx[] = []
  const counts: Record<string, number> = { '2025-05': 20, '2025-06': 22, '2025-07': 18, '2025-08': 21, '2025-09': 6, '2025-10': 5, '2025-11': 20 }
  for (const [ym, n] of Object.entries(counts)) {
    for (let i = 0; i < n; i++) txs.push(T(`${ym}-${String((i % 27) + 1).padStart(2, '0')}`, 'x', -1000, { paymentMethod: '네이버페이' }))
  }
  // 드문 결제수단은 판정하지 않는다
  txs.push(T('2025-06-01', 'y', -1000, { paymentMethod: '현금' }))
  const gaps = detectCollectionGaps(txs)
  const naver = gaps.filter((g) => g.paymentMethod === '네이버페이').map((g) => g.month).sort()
  assert.deepEqual(naver, ['2025-09', '2025-10'])
  assert.ok(gaps.some((g) => g.paymentMethod === '' && g.month === '2025-09'))
  assert.ok(!gaps.some((g) => g.paymentMethod === '현금'))
  assert.ok(!gaps.some((g) => g.month === '2025-11'))       // 마지막 달은 잘렸을 수 있어 판정 안 함
})

test('groupTriage: 급여+이자가 섞인 묶음은 급여 거래만 추천 대상, 급여가 소수여도 추천', () => {
  const salary = [T('2026-01-25', '입금 내역', 3000000), T('2026-02-25', '입금 내역', 3000000)]
  const interest = [1, 2, 3].map((m) => T(`2026-0${m}-01`, '입금 내역', 820))
  const g = groupTriage([...salary, ...interest], { salaryIds: new Set(salary.map((t) => t.id)) })
  assert.equal(g.length, 1)
  assert.equal(g[0]!.suggestion, 'salary')
  assert.deepEqual(g[0]!.suggestedIds, salary.map((t) => t.id))
  assert.equal(g[0]!.ids.length, 5)
  // 급여가 없으면 기존 다수결 — 내용 기반 추천은 묶음 전체에 해당
  const own = groupTriage([T('2026-01-04', '유*열', -30000), T('2026-02-04', '유*열', -30000)], { ownNames: ['유승열'] })
  assert.equal(own[0]!.suggestion, 'own')
  assert.equal(own[0]!.suggestedIds.length, 2)
  assert.deepEqual(groupTriage([T('2026-01-02', '출금 내역', -20000)])[0]!.suggestedIds, [])
})

test('circularTypicalDay: 월 경계를 넘는 입금일 무리의 대표일', () => {
  assert.equal(circularTypicalDay([30, 31, 1, 2], 31), 1)
  assert.equal(circularTypicalDay([29, 30, 31, 30], 30), 30)
  assert.equal(circularTypicalDay([25, 24, 25, 24], 25), 25)
  const c = detectSalary([T('2026-01-30', '월급', 2000000), T('2026-02-28', '월급', 2000000), T('2026-03-31', '월급', 2000000), T('2026-05-01', '월급', 2000000)])
  assert.equal(c.length, 1)
  assert.ok(c[0]!.typicalDay >= 28 || c[0]!.typicalDay <= 2, `typicalDay=${c[0]!.typicalDay}`)
})

test('detectOwnTransferPairs: 다른 계좌 · 같은 금액 · 1일 이내 출금↔입금을 1:1로 짝짓는다', () => {
  const out = T('2026-03-10', '출금 내역', -500000, { paymentMethod: 'A통장' })
  const inn = T('2026-03-11', '입금 내역', 500000, { paymentMethod: 'B통장' })
  const sameAcct = T('2026-03-10', '입금 내역', 500000, { paymentMethod: 'A통장' })      // 같은 계좌 — 짝 아님
  const far = T('2026-03-20', '입금 내역', 500000, { paymentMethod: 'C통장' })          // 날짜 멀다
  const classified = T('2026-03-10', '용돈', 500000, { paymentMethod: 'D통장', category: '용돈' })   // 사용자가 고른 카테고리
  const pairs = detectOwnTransferPairs([out, inn, sameAcct, far, classified])
  assert.equal(pairs.length, 1)
  assert.equal(pairs[0]!.outId, out.id)
  assert.equal(pairs[0]!.inId, inn.id)
  assert.equal(pairs[0]!.dayGap, 1)
  assert.equal(pairs[0]!.outAccount, 'A통장')
  assert.equal(pairs[0]!.inAccount, 'B통장')
  assert.equal(pairs[0]!.ambiguous, false)
})

test('detectOwnTransferPairs: 같은 날 짝을 먼저 고르고, 같은 조건 후보가 여럿이면 애매함 표시', () => {
  const out = T('2026-04-01', '출금 내역', -100000, { paymentMethod: 'A통장' })
  const nextDay = T('2026-04-02', '입금 내역', 100000, { paymentMethod: 'B통장' })
  const sameDay = T('2026-04-01', '입금 내역', 100000, { paymentMethod: 'C통장' })
  const pairs = detectOwnTransferPairs([out, nextDay, sameDay])
  assert.equal(pairs.length, 1)
  assert.equal(pairs[0]!.inId, sameDay.id)
  assert.equal(pairs[0]!.ambiguous, false)

  const out2 = T('2026-05-01', '출금 내역', -30000, { paymentMethod: 'A통장' })
  const b = T('2026-05-01', '입금 내역', 30000, { paymentMethod: 'B통장' })
  const c = T('2026-05-01', '입금 내역', 30000, { paymentMethod: 'C통장' })
  const p2 = detectOwnTransferPairs([out2, b, c])
  assert.equal(p2.length, 1)
  assert.equal(p2[0]!.ambiguous, true)
})

test('detectOwnTransferPairs: 환불 짝·1일 초과는 제외, maxDays로 넓힐 수 있다', () => {
  const out = T('2026-06-01', '출금 내역', -70000, { paymentMethod: 'A통장' })
  const in3 = T('2026-06-03', '입금 내역', 70000, { paymentMethod: 'B통장' })
  const refund = T('2026-06-01', '입금 내역', 70000, { paymentMethod: 'C통장', refundPair: 'deposit' })
  assert.equal(detectOwnTransferPairs([out, in3, refund]).length, 0)
  assert.equal(detectOwnTransferPairs([out, in3, refund], { maxDays: 2 }).length, 1)
})

test('splitTriage: 비활성화한 거래만 아래 묶음으로, 같은 묶음의 새 거래는 처리할 묶음에 남는다', () => {
  const a = T('2026-01-05', '입금 내역', 120)
  const b = T('2026-02-05', '입금 내역', 130)
  const c = T('2026-03-05', '입금 내역', 140) // 비활성화 뒤 새로 들어온 거래
  const d = T('2026-01-10', '유*열', -50000)
  const r = splitTriage([a, b, c, d], new Set([a.id, b.id, d.id]))
  assert.deepEqual(r.active.map((g) => g.ids), [[c.id]])
  assert.equal(r.dismissed.length, 2)
  assert.deepEqual(r.dismissed.flatMap((g) => g.ids).sort(), [a.id, b.id, d.id].sort())
  // 비활성화는 큐 표시일 뿐 — 계좌 간 이체 짝 후보 판정(isTriageCandidate)은 그대로
  assert.equal(isTriageCandidate(a), true)
})

test('splitTriage: 비활성화 목록이 비면 groupTriage와 같다', () => {
  const txs = [T('2026-01-05', '입금 내역', 100), T('2026-01-06', '출금 내역', -100)]
  const r = splitTriage(txs, new Set())
  assert.deepEqual(r.active, groupTriage(txs))
  assert.deepEqual(r.dismissed, [])
})
