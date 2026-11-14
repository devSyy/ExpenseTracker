import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  classifyTx, computeDeduction, resolveTaxProfiles, attributeEarner, projectUsage, spendToFillBase, taxSaving,
  emptyAmounts, type DedTx, type ClassifyContext, type MemberLike, type MonthUsage
} from '../utils/cardDeduction.ts'
import { rulesFor, baseLimitFor, BUILTIN_RULES } from '../utils/deductionRules.ts'

const R = BUILTIN_RULES[2026]!
const M = 10_000 // 만 원
const amounts = (o: Partial<Record<'credit' | 'debit' | 'culture' | 'market' | 'transit', number>>) => ({ ...emptyAmounts(), ...o })

// ── 설계 §6-6 검증값 ──

test('예시 1 — 문턱 넘고 기본한도 도달 (총급여 6,000만)', () => {
  const r = computeDeduction(amounts({ credit: 2000 * M, debit: 800 * M, market: 200 * M, transit: 100 * M }), 6000 * M, R)
  assert.equal(r.gross, 660 * M)
  assert.equal(r.threshold, 1500 * M)
  assert.equal(r.thresholdDeduction, 225 * M)
  assert.equal(r.eligible, 435 * M)
  assert.equal(r.base, 300 * M)
  assert.equal(r.extra, 120 * M)
  assert.equal(r.deduction, 420 * M)
  assert.equal(taxSaving(r.deduction, 16.5), 693_000)
  assert.equal(r.status, 'extraRoom')
})

test('예시 2 — 문턱 넘음, 기본한도 여유', () => {
  const r = computeDeduction(amounts({ credit: 1800 * M }), 6000 * M, R)
  assert.equal(r.eligible, 45 * M)
  assert.equal(r.deduction, 45 * M)
  assert.equal(taxSaving(r.deduction, 16.5), 74_250)
  assert.equal(r.status, 'baseRoom')
  assert.equal(r.baseRoom, 255 * M)
  assert.equal(spendToFillBase(r, R, 'debit'), 850 * M)
  assert.equal(spendToFillBase(r, R, 'credit'), 1700 * M)
})

test('예시 3 — 문턱 미달', () => {
  const r = computeDeduction(amounts({ credit: 900 * M }), 4800 * M, R)
  assert.equal(r.deduction, 0)
  assert.equal(r.status, 'belowThreshold')
  assert.equal(r.remainingToThreshold, 300 * M)
})

test('예시 4 — 가족 합산(자녀 체크카드가 아버지에게 합산)', () => {
  const r = computeDeduction(amounts({ credit: 1800 * M, debit: 200 * M }), 6000 * M, R)
  assert.equal(r.gross, 330 * M)
  assert.equal(r.eligible, 105 * M)
})

test('예시 5 — 자녀 2명이면 기본한도 400만', () => {
  const r = computeDeduction(amounts({ credit: 2000 * M, debit: 800 * M, market: 200 * M, transit: 100 * M }), 6000 * M, R, 2)
  assert.equal(r.baseLimit, 400 * M)
  assert.equal(r.base, 400 * M)
  assert.equal(r.extra, 35 * M)
  assert.equal(r.deduction, 435 * M)
  assert.equal(taxSaving(r.deduction, 16.5), 717_750)
})

test('기본한도: 자녀 가산은 구간별 최대까지', () => {
  assert.equal(baseLimitFor(R, 6000 * M, 0), 300 * M)
  assert.equal(baseLimitFor(R, 6000 * M, 1), 350 * M)
  assert.equal(baseLimitFor(R, 6000 * M, 5), 400 * M)
  assert.equal(baseLimitFor(R, 8000 * M, 1), 275 * M)
  assert.equal(baseLimitFor(R, 8000 * M, 3), 300 * M)
  assert.equal(baseLimitFor(BUILTIN_RULES[2025]!, 6000 * M, 2), 300 * M) // 2025년엔 자녀 가산 없음
})

test('총급여 7천만 초과면 문화체육은 원래 결제수단 구분으로, 추가공제는 전통시장·대중교통만', () => {
  const r = computeDeduction(amounts({ credit: 3000 * M, culture: 100 * M }), 8000 * M, R, 0, { credit: 0, debit: 100 * M })
  assert.equal(r.usage.culture, 0)
  assert.equal(r.usage.debit, 100 * M)
  assert.deepEqual(r.extraBuckets, ['market', 'transit'])
  assert.equal(r.extraLimit, 200 * M)
})

test('문턱은 공제율 낮은 구분부터 채운다', () => {
  const r = computeDeduction(amounts({ credit: 500 * M, debit: 1500 * M }), 6000 * M, R)
  assert.equal(r.filled.credit, 500 * M)
  assert.equal(r.filled.debit, 1000 * M)
  assert.equal(r.eligible, 500 * M * 0.3) // 체크 500만 × 30%
})

test('총급여 미입력이면 공제 계산 안 함', () => {
  assert.equal(computeDeduction(amounts({ credit: 1000 * M }), null, R).status, 'noSalary')
})

test('rulesFor: 기준표 없는 연도는 이전 가장 가까운 연도 값 + 알림, 사용자 수정은 덮는다', () => {
  const r = rulesFor(2027)
  assert.equal(r.fallbackFrom, 2026)
  assert.equal(r.rules.year, 2027)
  assert.equal(r.rules.baseLimit[0]!.perChild, 500_000)
  const o = rulesFor(2026, { 2026: { rates: { transit: 0.8 } as any } })
  assert.equal(o.fallbackFrom, null)
  assert.equal(o.rules.rates.transit, 0.8)
  assert.equal(o.rules.rates.credit, 0.15)
})

// ── 구분 판정 ──

const ctx: ClassifyContext = {
  paymentKind: (pm) => ({ 신한신용: '신용카드', 국민체크: '체크카드', 우리통장: '계좌', 하이: '신용카드' } as Record<string, string>)[pm],
  cardTypeOf: (pm) => (pm === '하이' ? '하이브리드' : undefined)
}
const tx = (o: Partial<DedTx>): DedTx => ({ id: 'x', date: new Date(2026, 0, 1), description: '', amount: 10000, category: '식비', paymentMethod: '신한신용', ...o })

test('classifyTx: 결제수단 구분이 기본', () => {
  assert.equal(classifyTx(tx({}), ctx).bucket, 'credit')
  assert.equal(classifyTx(tx({ paymentMethod: '국민체크' }), ctx).bucket, 'debit')
  assert.equal(classifyTx(tx({ paymentMethod: '우리통장', category: '전통시장' }), ctx).bucket, 'none')
  const h = classifyTx(tx({ paymentMethod: '하이' }), ctx)
  assert.equal(h.bucket, 'credit')
  assert.equal(h.review, false) // 거래별이 아니라 결제수단 매핑에서 한 번 정한다
  assert.match(h.reason, /하이브리드/)
})

test('classifyTx: 선불 자산 — 지역화폐 30%, 상품권은 제외(확인 필요)', () => {
  assert.equal(classifyTx(tx({ prepaidKind: 'LOCAL_CURRENCY' }), ctx).bucket, 'debit')
  const g = classifyTx(tx({ prepaidKind: 'GIFT_CARD', category: '전통시장' }), ctx)
  assert.equal(g.bucket, 'excluded')
  assert.equal(g.review, true)
})

test('classifyTx: 카테고리 덮어쓰기와 키워드 보정', () => {
  assert.equal(classifyTx(tx({ category: '전통시장' }), ctx).bucket, 'market')
  assert.equal(classifyTx(tx({ category: '교통', description: '서울버스' }), ctx).bucket, 'transit')
  const taxi = classifyTx(tx({ category: '교통', description: '카카오T 택시' }), ctx)
  assert.equal(taxi.bucket, 'credit')
  assert.equal(taxi.review, false) // 택시는 분명 — 확인 필요 아님
  assert.equal(classifyTx(tx({ category: '교통', description: '하이패스 충전' }), ctx).bucket, 'excluded')
  assert.equal(classifyTx(tx({ category: '통신비', description: 'SKT' }), ctx).bucket, 'excluded')
  assert.equal(classifyTx(tx({ category: '식비', description: '삼성화재 보험료' }), ctx).bucket, 'excluded')
  const book = classifyTx(tx({ paymentMethod: '국민체크', category: '문화/여가', description: '교보문고' }), ctx)
  assert.equal(book.bucket, 'culture')
  assert.equal(book.fallback, 'debit')
  assert.equal(classifyTx(tx({ category: '문화/여가', description: '놀이공원' }), ctx).bucket, 'credit')
  assert.equal(classifyTx(tx({ description: '코레일 KTX' }), ctx).bucket, 'transit')
})

test('classifyTx: 수동 지정이 가장 먼저, 사용자 카테고리 매핑이 내장 매핑보다 먼저', () => {
  const o = classifyTx(tx({ category: '통신비' }), ctx, 'debit')
  assert.equal(o.bucket, 'debit')
  assert.equal(o.source, 'override')
  assert.equal(classifyTx(tx({ category: '통신비' }), { ...ctx, categoryMap: { 통신비: 'default' } }).bucket, 'excluded')
  assert.equal(classifyTx(tx({ category: '의료' }), { ...ctx, categoryMap: { 의료: 'excluded' } }).bucket, 'excluded')
})

// ── 귀속 ──

const fam: MemberLike[] = [
  { id: 'h', name: '남편', role: '남편', tax: { annualSalary: 6000 * M } },
  { id: 'w', name: '아내', role: '아내', tax: { isEarner: false } },
  { id: 'k', name: '아이', role: '자녀' },
  { id: 'g', name: '할머니', role: '부모' },
  { id: 's', name: '동생', role: '기타' }
]

test('resolveTaxProfiles: 역할 기본값 — 근로자 1명이면 자녀·부모·배우자를 그 사람에게', () => {
  const p = resolveTaxProfiles(fam)
  assert.equal(p.get('h')!.isEarner, true)
  assert.equal(p.get('w')!.isEarner, false)
  assert.equal(p.get('w')!.dependentOf, 'h')
  assert.equal(p.get('k')!.dependentOf, 'h')
  assert.equal(p.get('g')!.dependentOf, 'h')
  assert.equal(p.get('s')!.dependentOf, null) // 기타(형제자매 등)는 직접 지정
  assert.equal(p.get('h')!.childCount, 1)
  assert.equal(p.get('h')!.childCountIsDefault, true)
  assert.equal(attributeEarner('k', p), 'h')
  assert.equal(attributeEarner('s', p), null)
})

test('resolveTaxProfiles: 맞벌이면 자녀의 공제 받는 사람은 직접 지정, 자녀 수 직접 입력 우선', () => {
  const two: MemberLike[] = [
    { id: 'h', name: '남편', role: '남편', tax: { annualSalary: 6000 * M, limitChildCount: 2 } },
    { id: 'w', name: '아내', role: '아내', tax: { annualSalary: 4000 * M } },
    { id: 'k', name: '아이', role: '자녀' },
    { id: 'k2', name: '둘째', role: '자녀', tax: { dependentOf: 'w' } }
  ]
  const p = resolveTaxProfiles(two)
  assert.equal(p.get('k')!.dependentOf, null)
  assert.equal(p.get('k2')!.dependentOf, 'w')
  assert.equal(p.get('h')!.childCount, 2)
  assert.equal(p.get('w')!.childCount, 1)
  assert.equal(attributeEarner('w', p), 'w')
})

test('resolveTaxProfiles: 공제 받는 사람이 근로자가 아니면 귀속 없음', () => {
  const p = resolveTaxProfiles([
    { id: 'h', name: '남편', role: '남편', tax: { isEarner: false } },
    { id: 'k', name: '아이', role: '자녀', tax: { dependentOf: 'h' } }
  ])
  assert.equal(p.get('k')!.dependentOf, null)
})

// ── 연말 예상 ──

test('projectUsage: 최근 3개월 평균(일회성 제외) × 남은 개월', () => {
  const mk = (month: number, credit: number, regular = credit): MonthUsage => ({ month, amounts: amounts({ credit }), regular: amounts({ credit: regular }) })
  const months = [mk(1, 100), mk(2, 100), mk(3, 100), mk(4, 400, 100)]
  // 이번 달(5월) 거래가 있으면 오늘 날짜 비율만큼 지난 것으로 — 5월 31일이면 5개월 경과
  const p = projectUsage([...months, mk(5, 50)], 2026, new Date(2026, 4, 31))
  assert.ok(p)
  assert.deepEqual(p!.basisMonths, [2, 3, 4])
  assert.ok(Math.abs(p!.remainingMonths - 7) < 1e-9)
  assert.ok(Math.abs(p!.usage.credit - (750 + 100 * 7)) < 1e-6)
  assert.deepEqual(p!.filledMonths, [])
  assert.equal(projectUsage(months, 2026, new Date(2026, 0, 15)), null) // 이전 달 없음
  assert.equal(projectUsage(months, 2025, new Date(2026, 4, 1))!.remainingMonths, 0) // 지난 해
})

test('projectUsage: 아직 안 올린 달도 월평균으로 채운다 (E-2)', () => {
  const mk = (month: number, credit: number): MonthUsage => ({ month, amounts: amounts({ credit }), regular: amounts({ credit }) })
  const jan2aug = [1, 2, 3, 4, 5, 6, 7, 8].map((m) => mk(m, 100))
  const p = projectUsage(jan2aug, 2026, new Date(2026, 10, 14))! // 11/14인데 8월까지만 올림
  assert.equal(p.remainingMonths, 4)
  assert.deepEqual(p.basisMonths, [6, 7, 8])
  assert.deepEqual(p.filledMonths, [9, 10])
  assert.equal(Math.round(p.usage.credit), 1200) // 예전 953 (약 21% 과소)
  // 9월에 계좌 결제 등 공제 대상이 아닌 거래만 있어도 9월까지는 올린 것으로 본다
  const q = projectUsage(jan2aug, 2026, new Date(2026, 10, 14), 9)!
  assert.equal(q.remainingMonths, 3)
  assert.deepEqual(q.filledMonths, [10])
})

test('classifyTx: 해외 판정은 내용 끝의 국가 코드만 (E-6), 교통의 항공·카셰어링은 대중교통 아님 (E-7)', () => {
  assert.equal(classifyTx(tx({ description: 'MAC 롯데본점', category: '의류/미용' }), ctx).bucket, 'credit')
  assert.equal(classifyTx(tx({ description: 'CAN 커피' }), ctx).bucket, 'credit')
  assert.equal(classifyTx(tx({ description: 'STARBUCKS  SEATTLE  USA ' }), ctx).bucket, 'excluded')
  for (const d of ['대한항공', 'KOREAN AIR', '진에어', '쏘카', '지쿠터 킥보드', '따릉이']) {
    const c = classifyTx(tx({ description: d, category: '교통' }), ctx)
    assert.equal(c.bucket, 'credit', d)
    assert.equal(c.review, false, d)
  }
  assert.equal(classifyTx(tx({ description: '서울소재인천공항리무진버스', category: '교통' }), ctx).bucket, 'transit')
})

test('classifyTx: 시행령 제외 키워드 — 가게 이름에 섞인 글자는 걸리지 않게', () => {
  assert.equal(classifyTx(tx({ description: '크리스피크림' }), ctx).bucket, 'credit')
  assert.equal(classifyTx(tx({ description: '현대캐피탈 오토리스' }), ctx).bucket, 'excluded')
  assert.equal(classifyTx(tx({ description: '업비트 원화입금' }), ctx).bucket, 'excluded')
  assert.equal(classifyTx(tx({ description: '롯데렌터카' }), ctx).bucket, 'excluded')
})

test('classifyTx: 카테고리 매핑을 none으로 두면 내장 매핑을 끄고 결제수단대로', () => {
  assert.equal(classifyTx(tx({ category: '통신비' }), { ...ctx, categoryMap: { 통신비: 'none' } }).bucket, 'credit')
})

test('classifyTx: 실데이터 오판 사례 — 가게 이름의 버스·서점, 역 안 매장, 해외 택시', () => {
  assert.equal(classifyTx(tx({ description: '유한회사카페캔버스', category: '카페/간식' }), ctx).bucket, 'credit')
  assert.equal(classifyTx(tx({ description: '주식회사 프리츠 (원서점)', category: '카페/간식' }), ctx).bucket, 'credit')
  assert.equal(classifyTx(tx({ description: '코레일유통주식회사(용산역)', category: '생활' }), ctx).bucket, 'credit')
  assert.equal(classifyTx(tx({ description: '한국철도공사', category: '생활' }), ctx).bucket, 'transit')
  assert.equal(classifyTx(tx({ description: '알라딘중고서점(신촌)', category: '문화/여가' }), ctx).bucket, 'culture')
  assert.equal(classifyTx(tx({ description: '동네서점', category: '문화/여가' }), ctx).bucket, 'culture')
  const abroad = classifyTx(tx({ description: 'GREENCAB               Tokyo         JPN', category: '교통' }), ctx)
  assert.equal(abroad.bucket, 'excluded')
  assert.equal(abroad.review, false)
})

test('classifyTx: 간편결제(구분 기타)는 결제수단 매핑으로 정한다', () => {
  const pay: ClassifyContext = { ...ctx, paymentKind: (pm) => (pm === '네이버페이' ? '기타' : ctx.paymentKind(pm)) }
  const unmapped = classifyTx(tx({ paymentMethod: '네이버페이' }), pay)
  assert.equal(unmapped.bucket, 'none')
  assert.match(unmapped.reason, /결제수단 매핑/)
  assert.equal(classifyTx(tx({ paymentMethod: '네이버페이' }), { ...pay, paymentMap: { 네이버페이: 'debit' } }).bucket, 'debit')
  assert.equal(classifyTx(tx({ paymentMethod: '네이버페이', category: '전통시장' }), { ...pay, paymentMap: { 네이버페이: 'credit' } }).bucket, 'market')
})

test('classifyTx: 수동 지정 none(카드 결제 아님)은 공제 계산에서 빠진다', () => {
  const c = classifyTx(tx({}), ctx, 'none')
  assert.equal(c.bucket, 'none')
  assert.equal(c.source, 'override')
})

test('classifyTx: 확인 필요는 사람이 봐야 하는 것만 — 분명한 상호·표기는 자동 확정', () => {
  const sure = [
    tx({ description: '롯데시네마 합정_온라인 티켓', category: '문화/여가' }),
    tx({ description: 'GREENCAB   Tokyo   JPN', category: '교통' }),
    tx({ description: '카카오T일반택시', category: '교통' }),
    tx({ description: '한국철도공사', category: '생활' }),
    tx({ description: '하이패스 통행료', category: '교통' })
  ]
  for (const t of sure) assert.equal(classifyTx(t, ctx).review, false, t.description)
  const unsure = [
    tx({ description: '동네서점', category: '문화/여가' }), // 일반 낱말
    tx({ description: '삼성화재 보험료' }), // 상호에 섞일 수 있는 제외 낱말
    tx({ description: '스타벅스_충전', category: '카페/간식' })
  ]
  for (const t of unsure) assert.equal(classifyTx(t, ctx).review, true, t.description)
})

test('classifyTx: 카드 type이 하이브리드여도 결제수단 구분이 계좌·기타면 카드로 보지 않는다 (실데이터 1,678건)', () => {
  const c2: ClassifyContext = {
    paymentKind: (pm) => ({ 생활통장: '계좌', 네이버페이: '기타', 진짜하이: '체크카드' } as Record<string, string>)[pm],
    cardTypeOf: () => '하이브리드'
  }
  assert.equal(classifyTx(tx({ paymentMethod: '생활통장' }), c2).bucket, 'none')
  assert.equal(classifyTx(tx({ paymentMethod: '네이버페이' }), c2).bucket, 'none')
  const real = classifyTx(tx({ paymentMethod: '진짜하이' }), c2)
  assert.equal(real.bucket, 'debit')
  assert.equal(real.review, false)
  // 결제수단 매핑이 하이브리드 판정보다 먼저
  assert.equal(classifyTx(tx({ paymentMethod: '진짜하이' }), { ...c2, paymentMap: { 진짜하이: 'credit' } }).bucket, 'credit')
})
