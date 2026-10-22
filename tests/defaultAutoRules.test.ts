import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compileRegex, firstMatch, planChanges } from '../utils/autoRules.ts'
import { buildDefaultRules, mergeDefaultRules, isDefaultRuleId, upgradeDefaultRules, KEYWORD_HISTORY } from '../utils/defaultAutoRules.ts'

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

test('기본 규칙: 짧은 키워드 오분류 방지', () => {
  assert.equal(cat('서울마라톤 참가비'), null)                      // '마라'는 마라탕·마라샹궈만
  assert.equal(cat('라화쿵부 마라탕 홍대점'), '식비')
  assert.equal(cat('(주)카페24'), null)                            // 호스팅·PG는 카페가 아님
  assert.equal(cat('CAFE24 결제'), null)
  assert.equal(cat('카페 오늘'), '카페/간식')
  assert.equal(cat('CAFE ONION 성수'), '카페/간식')
  assert.equal(cat('SSG페이 이마트 성수점'), '생활')               // 결제수단 이름(SSG페이)으로 온라인쇼핑이 되지 않음
  assert.equal(cat('SSG.COM'), '온라인쇼핑')
  assert.equal(cat('신세계 SSG닷컴'), '온라인쇼핑')
})

test('기본 규칙: 구독·역 안 매장·관리실·누락 키워드 충돌 보정', () => {
  assert.equal(cat('Google YouTube Premium'), '문화/여가')          // 앱 결제(^google)보다 구독이 먼저
  assert.equal(cat('Apple Music'), '문화/여가')
  assert.equal(cat('쿠팡플레이'), '문화/여가')                      // 쿠팡(온라인쇼핑)보다 먼저
  assert.equal(cat('쿠팡 로켓배송'), '온라인쇼핑')
  assert.equal(cat('GOOGLE*Play 게임'), '온라인쇼핑')
  assert.equal(cat('스타벅스 수서SRT점'), '카페/간식')               // 역 안 매장은 열차가 아님
  assert.equal(cat('KTX 역사 파리바게뜨'), '카페/간식')
  assert.equal(cat('SRT 승차권'), '교통')
  assert.equal(cat('KTX 서울-부산'), '교통')
  assert.equal(cat('롯데역사 롯데시네마'), '문화/여가')              // 건물 운영사보다 안의 매장이 먼저
  assert.equal(cat('롯데역사(주)'), '패션/쇼핑')
  assert.equal(cat('관리실 주차비'), '주거/통신')                    // 아파트 청구는 주거비
  assert.equal(cat('공영주차장'), '자동차')
  assert.equal(cat('펫보험 월납'), '반려동물')
  assert.equal(cat('광장시장'), '생활')
  assert.equal(cat('광장시장 순대'), '식비')                         // 시장 안 음식점은 식사 규칙이 먼저
  assert.equal(cat('가족 여행 숙박'), '여행/숙박')
  assert.equal(cat('학기 등록금 분할'), '교육')
  assert.equal(cat('자격증 수강료'), '교육')
  assert.equal(cat('LG U+ 휴대폰'), '주거/통신')                     // 공백이 든 표기
  assert.equal(cat('GS 25 역삼점'), '생활')
})

// 기존 사용자의 저장소에 들어 있던 예전 기본 규칙
// (KEYWORD_HISTORY의 예전 키워드, 나중에 생긴 규칙 없음, 옮긴 규칙은 예전 자리)
const INSERTED = ['ar_def_cafe-word', 'ar_def_transit-train', 'ar_def_housing-office', 'ar_def_market']
const legacy = () => {
  const list = buildDefaultRules()
    .filter((r) => !INSERTED.includes(r.id))
    .map((r) => {
      const old = KEYWORD_HISTORY[r.id.slice('ar_def_'.length)]
      return old ? { ...r, keyword: old[0], hits: 7 } : r
    })
  // media-subscription은 예전에 subscription-digital 바로 뒤에 있었다
  const media = list.splice(list.findIndex((r) => r.id === 'ar_def_media-subscription'), 1)[0]
  list.splice(list.findIndex((r) => r.id === 'ar_def_subscription-digital') + 1, 0, media)
  return list
}

test('기본 규칙 업그레이드: 고치지 않은 규칙만 새 키워드로, 새 규칙은 제자리에', () => {
  const before = legacy()
  const cafeIdx = before.findIndex((r) => r.id === 'ar_def_cafe')
  before[cafeIdx] = { ...before[cafeIdx], enabled: false }
  const { rules: up, upgraded } = upgradeDefaultRules(before)
  assert.equal(upgraded, Object.keys(KEYWORD_HISTORY).length)
  const cafeAt = up.findIndex((r) => r.id === 'ar_def_cafe')
  assert.equal(up[cafeAt + 1].id, 'ar_def_cafe-word')              // cafe 바로 뒤에 끼워 넣음
  assert.equal(up[cafeAt + 1].enabled, false)                     // 앞 규칙의 켜짐/꺼짐을 따름
  assert.equal(up[cafeAt].enabled, false)
  assert.equal(up[cafeAt].hits, 7)                                // 적용 횟수 보존
  assert.deepEqual(up.map((r) => r.keyword), buildDefaultRules().map((r) => r.keyword))
  assert.deepEqual(up.map((r) => r.id), buildDefaultRules().map((r) => r.id))   // 새 규칙·옮긴 규칙이 정의와 같은 자리
  // 다시 불러도 그대로
  assert.equal(upgradeDefaultRules(up).upgraded, 0)
  assert.equal(upgradeDefaultRules(up).rules, up)
})

test('기본 규칙 업그레이드: 사용자가 고친 규칙·지운 새 규칙은 건드리지 않음', () => {
  const before = legacy().map((r) => (r.id === 'ar_def_cafe' ? { ...r, keyword: r.keyword + ', 나만의카페' } : r))
  const { rules: up } = upgradeDefaultRules(before)
  assert.ok(up.find((r) => r.id === 'ar_def_cafe')!.keyword.endsWith('나만의카페'))
  assert.ok(!up.some((r) => r.id === 'ar_def_cafe-word'))         // 앞 규칙을 올리지 않았으면 끼워 넣지 않음
  // 이미 올린 뒤 사용자가 cafe-word를 지웠다면 되살리지 않음
  const deleted = upgradeDefaultRules(legacy()).rules.filter((r) => r.id !== 'ar_def_cafe-word')
  assert.equal(upgradeDefaultRules(deleted).rules, deleted)
})

test('기본 규칙 업그레이드: 고친 규칙은 옮기지 않음', () => {
  const before = legacy().map((r) => (r.id === 'ar_def_media-subscription' ? { ...r, keyword: r.keyword + ', 내구독' } : r))
  const { rules: up } = upgradeDefaultRules(before)
  const ids = up.map((r) => r.id)
  assert.ok(ids.indexOf('ar_def_media-subscription') > ids.indexOf('ar_def_subscription-digital'))   // 사용자 순서 유지
  assert.ok(up.find((r) => r.id === 'ar_def_media-subscription')!.keyword.endsWith('내구독'))
})
