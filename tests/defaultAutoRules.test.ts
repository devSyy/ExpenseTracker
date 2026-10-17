import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compileRegex, firstMatch, planChanges } from '../utils/autoRules.ts'
import { buildDefaultRules, mergeDefaultRules, isDefaultRuleId } from '../utils/defaultAutoRules.ts'

const rules = buildDefaultRules()
const cat = (desc: string) => firstMatch(rules, desc)?.category ?? null

test('기본 규칙: id 유일, 정규식 유효, 키워드·카테고리 비어 있지 않음', () => {
  assert.equal(new Set(rules.map((r) => r.id)).size, rules.length)
  for (const r of rules) {
    assert.ok(isDefaultRuleId(r.id))
    assert.ok(r.keyword.trim() && r.category.trim(), r.id)
    if (r.mode === 'regex') assert.ok(compileRegex(r.keyword), r.id)
  }
})

test('기본 규칙: 내 소비 패턴 (실제 거래 이력)', () => {
  assert.equal(cat('서대문경찰서 복지회'), '경조/선물')
  assert.equal(cat('롯데렌터카 G car'), '자동차')
  assert.equal(cat('(주)그린카'), '교통')
  assert.equal(cat('KT통신요금 자동납부'), '주거/통신')
  assert.equal(cat('주식회사 아성다이소'), '생활')
  assert.equal(cat('홈플러스 합정점 일반'), '생활')
  assert.equal(cat('호걸커피'), '카페/간식')
  assert.equal(cat('GS25충정동아점'), '생활')
  assert.equal(cat('CU 합정역점'), '생활')
})

test('기본 규칙: 순서가 만드는 예외 처리', () => {
  assert.equal(cat('이마트24 서울남부터미널점'), '생활')           // 이마트(마트)보다 편의점 규칙이 먼저
  assert.equal(cat('쿠팡이츠'), '식비')                            // 쿠팡(온라인쇼핑)보다 배달이 먼저
  assert.equal(cat('홈플러스온라인'), '온라인쇼핑')                // 홈플러스(마트)보다 온라인이 먼저
  assert.equal(cat('네이버 스마트스토어'), '온라인쇼핑')           // '스마트'의 '마트'에 안 걸림
  assert.equal(cat('스마트파이브(문화비)(인증)'), '문화/여가')
  assert.equal(cat('서울동물병원'), '반려동물')                    // 병원(의료)보다 먼저
  assert.equal(cat('크리스피크림 잠실롯데월드몰점'), '카페/간식')  // 몰 이름보다 매장 규칙이 먼저
  assert.equal(cat('메가엠지씨커피 강남CGV점'), '카페/간식')       // CGV(여가)보다 커피가 먼저
  assert.equal(cat('주식회사 대빵오락실'), '문화/여가')            // '빵' 글자에 안 걸림
  assert.equal(cat('젤라띠젤라띠 KT송파타워점'), null)             // 건물명 KT는 통신이 아님 → 미분류 유지
  assert.equal(cat('놀유니버스'), null)                            // '유니버스'의 '버스'에 안 걸림
  assert.equal(cat('코레일유통주식회사(신도림역)'), null)          // 역내 매장은 교통 아님 → 미분류 유지
})

test('기본 규칙: 모르는 가맹점·PG사는 건드리지 않는다', () => {
  assert.equal(cat('나이스페이'), null)
  assert.equal(cat('NHNKCP'), null)
  assert.equal(cat(''), null)
})

test('기본 규칙: 이미 분류된 거래는 덮어쓰지 않고 환불은 보호', () => {
  const txs = [
    { id: 'a', description: '스타벅스 강남', category: '기타', paymentMethod: '' },
    { id: 'b', description: '스타벅스 강남', category: '식비', paymentMethod: '' },
    { id: 'c', description: '스타벅스 강남', category: '환불', paymentMethod: '' }
  ]
  const plan = planChanges(rules, txs, { unclassified: ['기타'], protectedCategories: ['환불'] })
  assert.deepEqual(plan.map((p) => [p.id, p.to]), [['a', '카페/간식']])
})

test('기본 규칙 병합: 중복 없이 맨 아래에 추가, 사용자 수정본 보존, 재실행해도 동일', () => {
  const mine = { id: 'ar_user1', keyword: '스타벅스', mode: 'contains' as const, category: '식비', paymentMethod: '', tags: [], enabled: true, hits: 3, createdAt: 'x' }
  const edited = { ...rules[0], category: '식비' }
  const r1 = mergeDefaultRules([mine, edited])
  assert.equal(r1.rules[0], mine)                                  // 사용자 규칙이 최우선
  assert.equal(r1.rules[1].category, '식비')                       // 수정한 기본 규칙 보존
  assert.equal(r1.added, rules.length - 1)
  const r2 = mergeDefaultRules(r1.rules)
  assert.equal(r2.added, 0)
  assert.equal(r2.rules, r1.rules)
  assert.equal(firstMatch(r1.rules, '스타벅스')?.id, 'ar_user1')   // 사용자 규칙이 기본 규칙을 이긴다
})
