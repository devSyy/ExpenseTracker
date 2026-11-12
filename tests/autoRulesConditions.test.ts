import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  matches, firstMatch, planChanges, auditRules, previewRuleImpact, merchantKey, isWeakMerchantKey, suggestRuleFromEdit,
  cleanConditions, conditionsError, conditionLabels, hasConditions, parseRulesImport, unclassifiedMerchants, type AutoRule
} from '../utils/autoRules.ts'
import { buildDefaultRules, isModifiedDefault } from '../utils/defaultAutoRules.ts'

const R = (id: string, keyword: string, category: string, extra: Partial<AutoRule> = {}): AutoRule =>
  ({ id, keyword, mode: 'contains', category, paymentMethod: '', tags: [], enabled: true, hits: 0, createdAt: '', ...extra })
const T = (id: string, description: string, extra: { category?: string; amount?: number; paymentMethod?: string; txType?: string } = {}) =>
  ({ id, description, category: extra.category ?? '기타', paymentMethod: extra.paymentMethod ?? '', amount: extra.amount ?? 1000, txType: extra.txType })
const CAT_TYPE: Record<string, string> = { 식비: '지출', 온라인쇼핑: '지출', 카페: '지출', 구독: '지출', 급여: '수입', 판매수입: '수입', 저축: '저축' }
const ctx = { categoryType: (c: string) => CAT_TYPE[c] }

test('제외 키워드: 하나라도 들어 있으면 맞지 않는다 (공백·대소문자 무시)', () => {
  const r = R('a', '카페', '카페', { exclude: 'cafe 24, 카페24' })
  assert.equal(matches(r, '동네 카페'), true)
  assert.equal(matches(r, '카페24 호스팅'), false)
  assert.equal(matches(r, '카페 CAFE24'), false)
})

test('금액 범위: 양 끝 포함, 문구만 넘기면 금액 조건을 보지 않는다', () => {
  const r = R('a', '삼성카드', '구독', { minAmount: 10000, maxAmount: 15000 })
  assert.equal(matches(r, { description: '삼성카드', amount: 12900 }), true)
  assert.equal(matches(r, { description: '삼성카드', amount: 10000 }), true)
  assert.equal(matches(r, { description: '삼성카드', amount: 15001 }), false)
  assert.equal(matches(r, { description: '삼성카드', amount: 9999 }), false)
  assert.equal(matches(r, '삼성카드'), true)
})

test('결제수단 조건: 고른 결제수단일 때만, 결제수단을 모르면 통과', () => {
  const r = R('a', '스타벅스', '카페', { whenPayments: ['롯데카드'] })
  assert.equal(matches(r, { description: '스타벅스', paymentMethod: '롯데카드' }), true)
  assert.equal(matches(r, { description: '스타벅스', paymentMethod: '삼성카드' }), false)
  assert.equal(matches(r, { description: '스타벅스' }), true)
})

test('거래 유형: 명시하면 그 유형만, 유형을 모르는 거래는 통과', () => {
  const r = R('a', '쿠팡', '판매수입', { txType: '수입' })
  assert.equal(matches(r, { description: '쿠팡 정산', txType: '수입' }), true)
  assert.equal(matches(r, { description: '쿠팡 정산', txType: '지출' }), false)
  assert.equal(matches(r, { description: '쿠팡 정산' }), true)
  assert.equal(matches(R('b', '쿠팡', '판매수입', { txType: 'any' }), { description: '쿠팡', txType: '지출' }), true)
})

test('거래 유형 자동: 지출 카테고리 규칙은 수입 거래를 바꾸지 않는다 (E2)', () => {
  const rules = [R('a', '쿠팡', '온라인쇼핑')]
  const txs = [T('1', '쿠팡 결제', { txType: '지출' }), T('2', '쿠팡정산 입금', { txType: '수입' }), T('3', '쿠팡', {})]
  const plan = planChanges(rules, txs, ctx)
  assert.deepEqual(plan.map((c) => c.id), ['1', '3'])
  // 문맥(categoryType)이 없으면 예전처럼 모두 바꾼다
  assert.equal(planChanges(rules, txs).length, 3)
  // 저축 카테고리는 파일 타입과 1:1이 아니라 막지 않는다
  assert.equal(planChanges([R('s', '적금', '저축')], [T('1', '적금 납입', { txType: '지출' }), T('2', '적금 해지', { txType: '수입' })], ctx).length, 2)
})

test('조건이 있으면 같은 문구라도 거래마다 다르게 판정한다 (문구 캐시가 섞이지 않음)', () => {
  const rules = [R('big', '삼성카드', '구독', { minAmount: 10000 }), R('small', '삼성카드', '식비')]
  const plan = planChanges(rules, [T('1', '삼성카드', { amount: 12900 }), T('2', '삼성카드', { amount: 5000 })])
  assert.deepEqual(plan.map((c) => [c.id, c.to]), [['1', '구독'], ['2', '식비']])
  const a = auditRules(rules, [T('1', '삼성카드', { amount: 12900 }), T('2', '삼성카드', { amount: 5000 })])
  assert.deepEqual(a.stats.map((s) => [s.rule.id, s.matched, s.wins]), [['big', 1, 1], ['small', 2, 1]])
})

test('previewRuleImpact가 초안의 조건을 반영한다', () => {
  const txs = [T('1', '스타벅스', { paymentMethod: '롯데카드' }), T('2', '스타벅스', { paymentMethod: '삼성카드' })]
  const i = previewRuleImpact([], { keyword: '스타벅스', mode: 'contains', category: '카페', whenPayments: ['롯데카드'] }, txs)
  assert.equal(i.matched, 1)
  assert.equal(i.changes, 1)
})

test('중복 판정: 정규식은 대소문자 무시, 조건이 다르면 중복이 아니다', () => {
  const a = auditRules([R('a', 'gs25', '생활', { mode: 'regex' }), R('b', 'GS25', '생활', { mode: 'regex' })], [])
  assert.equal(a.duplicates.length, 1)
  const b = auditRules([R('a', '삼성카드', '구독', { minAmount: 10000 }), R('b', '삼성카드', '식비')], [])
  assert.equal(b.duplicates.length, 0)
})

test('cleanConditions·conditionsError·conditionLabels', () => {
  assert.deepEqual(cleanConditions({ exclude: '  ', txType: undefined, minAmount: undefined, whenPayments: [] }), {})
  assert.deepEqual(cleanConditions({ exclude: ' 카페24 ', txType: '수입', minAmount: 100.7, whenPayments: ['A', 'A', ''] }), { exclude: '카페24', txType: '수입', minAmount: 100, whenPayments: ['A'] })
  assert.equal(conditionsError({ minAmount: 5000, maxAmount: 1000 }), '최소 금액이 최대 금액보다 큽니다')
  assert.equal(conditionsError({ minAmount: NaN }), '최소 금액이 올바르지 않습니다')
  assert.equal(conditionsError({ minAmount: 0, maxAmount: 0 }), null)
  assert.deepEqual(conditionLabels({ txType: '지출', minAmount: 1000, whenPayments: ['롯데카드'], exclude: '페이' }), ['지출만', '1,000원 이상', '롯데카드', '제외: 페이'])
  assert.equal(hasConditions({ txType: 'any' }), false)
  assert.equal(hasConditions({ maxAmount: 0 }), true)
})

test('가져오기는 조건을 읽고, 잘못된 조건의 규칙은 건너뛴다', () => {
  const r = parseRulesImport(JSON.stringify([
    { keyword: '삼성카드', category: '구독', minAmount: 10000, whenPayments: ['롯데카드'], exclude: '' },
    { keyword: 'x', category: 'c', minAmount: 5, maxAmount: 1 }
  ]), () => 'n')
  assert.ok(r.ok)
  if (!r.ok) return
  assert.equal(r.skipped, 1)
  assert.equal(r.rules[0]!.minAmount, 10000)
  assert.deepEqual(r.rules[0]!.whenPayments, ['롯데카드'])
  assert.equal('exclude' in r.rules[0]!, false)
})

test('기본 규칙에 조건을 붙이면 수정한 기본 규칙이다', () => {
  const d = buildDefaultRules()[0]!
  assert.equal(isModifiedDefault(d), false)
  assert.equal(isModifiedDefault({ ...d, minAmount: 1000 }), true)
})

test('merchantKey: 앞쪽 결제대행 이름을 건너뛴다', () => {
  assert.equal(merchantKey('NAVERPAY 스타벅스 강남'), '스타벅스')
  assert.equal(merchantKey('카카오페이 이마트'), '이마트')
  assert.equal(merchantKey('KG이니시스 무신사'), '무신사')
  assert.equal(merchantKey('네이버페이'), '네이버페이')
  assert.equal(merchantKey('(주)그린카 서울 12'), '그린카')
  assert.equal(isWeakMerchantKey('SK'), true)
  assert.equal(isWeakMerchantKey('카카오페이'), true)
  assert.equal(isWeakMerchantKey('스타벅스'), false)
})

test('미분류 가맹점: 결제대행 접두어가 달라도 같은 가맹점으로 묶는다', () => {
  const g = unclassifiedMerchants([], [T('1', 'NAVERPAY 무신사'), T('2', '카카오페이 무신사'), T('3', '무신사스토어')])
  assert.deepEqual(g.map((x) => [x.key, x.count]), [['무신사', 2], ['무신사스토어', 1]])
})

test('suggestRuleFromEdit: 같은 가맹점이 같은 카테고리로 2건 이상이면 제안한다', () => {
  const txs = [T('1', '동네빵집 본점', { category: '카페' }), T('2', '동네빵집 2호점', { category: '기타' })]
  assert.equal(suggestRuleFromEdit([], txs, txs[0]!, '카페'), null) // 1건뿐
  const after = [txs[0]!, { ...txs[1]!, category: '카페' }]
  const s = suggestRuleFromEdit([], after, after[1]!, '카페')
  assert.deepEqual(s && { keyword: s.keyword, count: s.count, overriding: s.overriding }, { keyword: '동네빵집', count: 2, overriding: null })
})

test('suggestRuleFromEdit: 이미 같은 카테고리로 잡는 규칙이 있으면 묻지 않고, 다른 규칙이 잡으면 그 규칙을 알려 준다', () => {
  const txs = [T('1', '동네빵집 본점', { category: '카페' }), T('2', '동네빵집 2호점', { category: '카페' })]
  assert.equal(suggestRuleFromEdit([R('x', '빵집', '카페')], txs, txs[0]!, '카페'), null)
  const s = suggestRuleFromEdit([R('y', '빵집', '식비')], txs, txs[0]!, '카페')
  assert.equal(s?.overriding?.id, 'y')
})

test('suggestRuleFromEdit: 약한 키(PG 이름·짧은 영문)와 보호 카테고리는 제안하지 않는다', () => {
  const pg = [T('1', '네이버페이', { category: '카페' }), T('2', '네이버페이', { category: '카페' })]
  assert.equal(suggestRuleFromEdit([], pg, pg[0]!, '카페'), null)
  const sk = [T('1', 'SK 주유', { category: '자동차' }), T('2', 'SK 충전', { category: '자동차' })]
  assert.equal(suggestRuleFromEdit([], sk, sk[0]!, '자동차'), null)
  const rf = [T('1', '쿠팡 반품', { category: '환불' }), T('2', '쿠팡 반품', { category: '환불' })]
  assert.equal(suggestRuleFromEdit([], rf, rf[0]!, '환불'), null)
})

test('조건이 붙은 예외 규칙이 위에서 이기는 것은 충돌로 보지 않는다 (업로드 시험에서 발견)', () => {
  const rules = [R('big', '시험구독', '문화/여가', { minAmount: 10000 }), R('gen', '시험구독', '식비')]
  const txs = [T('1', '시험구독 결제', { amount: 12900 }), T('2', '시험구독 결제', { amount: 5000 })]
  const a = auditRules(rules, txs)
  assert.equal(a.conflicts.length, 0)
  // 일반 규칙끼리는 여전히 충돌로 잡는다
  assert.equal(auditRules([R('x', '시험', '식비'), R('y', '시험구독', '문화/여가')], txs).conflicts.length, 1)
})

test('firstMatch는 문맥이 있으면 자동 유형 조건을 지킨다', () => {
  const rules = [R('a', '쿠팡', '온라인쇼핑'), R('b', '쿠팡', '판매수입')]
  assert.equal(firstMatch(rules, { description: '쿠팡', txType: '수입' }, ctx)?.id, 'b')
  assert.equal(firstMatch(rules, { description: '쿠팡', txType: '지출' }, ctx)?.id, 'a')
})
