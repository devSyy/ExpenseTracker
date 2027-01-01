// 신용카드 등 소득공제 계산 — 순수 함수 (화면·저장소와 무관, tests/cardDeduction.test.ts로 고정).
// 설계: docs/카드_가족구분_소득공제_기능설계.md §6
//
// 흐름: 거래 1건 → 공제 구분(classifyTx) → 귀속 근로자(attributeEarner) → 근로자별 구분 합계 → 공제액(computeDeduction)
// 자동 판정은 추정이다. 키워드·하이브리드·선불 등 애매한 판정은 review=true로 표시해 점검 화면에 모은다.
import {
  RATED_BUCKETS,
  baseLimitFor,
  cultureEligible,
  extraLimitFor,
  type DeductionBucket,
  type DeductionRules,
  type RatedBucket
} from './deductionRules'

// ─────────────────────────────────────────── 구분 판정

export interface DedTx {
  id: string
  date: Date
  description: string
  note?: string
  /** 지출 금액(크기) — 앱 규칙상 음수도 지출이다. 환불은 호출하는 쪽에서 짝 맞춤으로 미리 뺀다 */
  amount: number
  category: string
  paymentMethod: string
  memberId?: string
  /** 선불 자산 사용 거래면 그 자산 종류 */
  prepaidKind?: string | null
  oneOff?: boolean
}

export type ClassifySource = 'override' | 'merchant' | 'payment' | 'prepaid' | 'category' | 'keyword'

export interface Classified {
  bucket: DeductionBucket
  /** 문화체육·대중교통 판정일 때, 특별 공제율을 못 받으면 되돌아갈 원래 결제수단 구분 */
  fallback?: 'credit' | 'debit'
  source: ClassifySource
  /** 사용자에게 보여 줄 근거 */
  reason: string
  /** 사람이 확인해야 하는 애매한 판정 */
  review: boolean
}

export interface ClassifyContext {
  /** 설정 > 결제수단의 구분 ('신용카드' | '체크카드' | '계좌' | '기타') */
  paymentKind: (pm: string) => string | undefined
  /** 결제수단에 연결된 카드의 종류 (하이브리드 판정용) */
  cardTypeOf?: (pm: string) => string | undefined
  /** 카테고리별 구분 기본값 수정 (사용자) — 'default'면 내장 매핑 */
  categoryMap?: Record<string, DeductionBucket | 'default'>
  /**
   * 결제수단별 공제 구분 (사용자) — 간편결제·페이처럼 구분이 '기타'인 결제수단은 연결된 카드·머니에 따라
   * 신용 15% / 체크·선불 30%가 달라 앱이 정할 수 없다. 'default'면 결제수단 구분대로.
   */
  paymentMap?: Record<string, DeductionBucket | 'default'>
  /** 가맹점 규칙 (사용자) — merchantKey(거래 내용) → 구분. 같은 가맹점의 앞으로 올 거래에도 적용 */
  merchantMap?: Record<string, DeductionBucket>
}

/** 가맹점 규칙 키 — 앞뒤 공백·연속 공백·영문 대소문자 차이만 무시하고 거래 내용이 같아야 한다(부분 일치는 오판 위험) */
export function merchantKey(description: string): string {
  return String(description ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toUpperCase()
}

/** 내장 카테고리 매핑 — 기본 구분이 'none'이 아닐 때만 덮는다 */
export const DEFAULT_CATEGORY_MAP: Record<string, DeductionBucket> = {
  전통시장: 'market',
  교통: 'transit',
  공과금: 'excluded',
  전기요금: 'excluded',
  가스요금: 'excluded',
  관리비: 'excluded',
  통신비: 'excluded',
  대출이자: 'excluded'
}
/** 이 카테고리는 키워드가 맞을 때만 문화체육 */
export const CULTURE_CATEGORY = '문화/여가'

/** 이 카테고리들에서만 약한 문화체육 키워드(서점·공연·헬스 등)를 본다 — ‘카페(원서점)’ 같은 가게 이름 오판 방지 */
export const CULTURE_HINT_CATEGORY = /문화|여가|도서|책|운동|스포츠|교육/

export const KEYWORDS = {
  /** 교통 카테고리여도 대중교통이 아님 — 법상 대중교통은 노선버스·도시철도·철도뿐 (항공·카셰어링·공유 킥보드·자전거 아님, E-7) */
  notTransit: /택시|카카오T|카카오 T|주유|주차|\bCAB\b|TAXI|UBER|우버|항공|진에어|에어부산|에어서울|티웨이|\bAIR\b|쏘카|그린카|킥보드|일레클|씽씽|따릉이/i,
  /** 제세공과금 성격 — 공제 제외 */
  toll: /하이패스|통행료/,
  /** 교통 카테고리가 아니어도 대중교통으로 볼 만큼 분명한 것만 — ‘버스’ 단독은 ‘카페캔버스’ 같은 오판이 나서 뺐다 */
  transit: /지하철|티머니|캐시비|코레일(?!유통)|한국철도|KTX|SRT|고속버스|시외버스|시내버스|마을버스|광역버스|공항버스|레일플러스/i,
  /** 어느 카테고리에서든 문화체육으로 볼 만한 상호 */
  culture: /교보문고|영풍문고|알라딘|예스24|YES24|CGV|메가박스|롯데시네마|씨네Q|박물관|미술관/i,
  /** 문화·여가 등 카테고리일 때만 */
  cultureWeak: /서점|도서|공연|티켓|수영장|헬스|피트니스/i,
  /**
   * 해외 가맹점 표기 — 카드 명세서는 “가맹점 … 도시 국가코드”처럼 내용 **끝에** 영문 국가 코드를 붙인다.
   * 끝 위치만 보므로 ‘MAC 롯데본점’ 같은 국내 상호는 걸리지 않는다(E-6). 국내 사업자 사용분이 아니라 공제 대상 아님.
   */
  overseas: /\s(JPN|USA|CHN|THA|VNM|SGP|HKG|TWN|PHL|FRA|GBR|DEU|ITA|ESP|AUS|CAN|IDN|MYS|MAC|NZL|CHE|NLD)\s*$/,
  // 시행령 제121조의2 제6항 — 보험료·수업료·세금·상품권·리스(렌터카)·금융 수수료·가상자산·기부금·면세점 등
  excluded: /보험|상품권|기프트|등록금|수업료|보육료|국세|지방세|면세점|해외|현금서비스|리스료|오토리스|렌터카|렌트카|장기렌트|TV수신료|기부|가상자산|업비트|빗썸|연회비/i,
  car: /중고차|자동차 구입|신차/,
  charge: /충전/
}

function basePaymentBucket(t: DedTx, ctx: ClassifyContext): { bucket: DeductionBucket; reason: string; review: boolean; source: ClassifySource } {
  if (t.prepaidKind) {
    if (t.prepaidKind === 'LOCAL_CURRENCY' || t.prepaidKind === 'PREPAID_CARD') {
      return { bucket: 'debit', reason: '지역화폐·선불카드 사용', review: false, source: 'prepaid' }
    }
    return { bucket: 'excluded', reason: '상품권·포인트 사용 — 공제 대상인지 확인', review: true, source: 'prepaid' }
  }
  const mapped = ctx.paymentMap?.[t.paymentMethod]
  if (mapped && mapped !== 'default') {
    return { bucket: mapped, reason: `결제수단 ‘${t.paymentMethod}’ 지정`, review: false, source: 'payment' }
  }
  const kind = ctx.paymentKind(t.paymentMethod)
  // 하이브리드는 결제수단 구분이 카드(신용·체크)일 때만 본다 — 카드 페이지처럼 결제수단 설정이 우선이고 카드 type은 보조다.
  // (카드 목록에 통장·페이가 type '하이브리드'로 들어 있으면 그 거래 전부가 확인 필요로 쏟아졌다 — 실데이터 1,678건)
  // 체크 결제분인지는 거래마다 알 수 없으므로 거래별 확인 대신 결제수단 매핑에서 한 번 정한다(useCardDeduction.unmappedPayments).
  if ((kind === '신용카드' || kind === '체크카드') && ctx.cardTypeOf?.(t.paymentMethod) === '하이브리드') {
    return { bucket: kind === '체크카드' ? 'debit' : 'credit', reason: '하이브리드 카드 — 기준표 > 결제수단 매핑에서 정해 주세요', review: false, source: 'payment' }
  }
  if (kind === '신용카드') return { bucket: 'credit', reason: '결제수단 신용카드', review: false, source: 'payment' }
  if (kind === '체크카드') return { bucket: 'debit', reason: '결제수단 체크카드', review: false, source: 'payment' }
  if (kind === '계좌') return { bucket: 'none', reason: '계좌 결제(현금영수증 받았으면 체크·현금으로)', review: false, source: 'payment' }
  return { bucket: 'none', reason: '간편결제·기타 결제수단 — 기준표 > 결제수단 매핑에서 구분을 정해 주세요', review: false, source: 'payment' }
}

/**
 * 거래 1건의 공제 구분. 먼저 걸리는 것이 이긴다:
 *  ① 수동 지정 ② 결제수단(선불 → 하이브리드 → 결제수단 구분) ③ 가맹점 규칙 ④ 카테고리 ⑤ 키워드 보정
 * (공제 계산 대상이 아닌 거래 — 지출 제외·이체 등 — 는 호출하는 쪽에서 미리 걸러 낸다)
 */
export function classifyTx(t: DedTx, ctx: ClassifyContext, override?: DeductionBucket): Classified {
  const c = classifyInner(t, ctx, override)
  // 문화체육·대중교통은 조건(총급여 상한, 2027년부터 대중교통은 결제수단 공제율)에 따라 원래 결제수단 구분으로
  // 되돌아갈 수 있어 원래 구분을 함께 들고 다닌다
  if ((c.bucket === 'culture' || c.bucket === 'transit') && !c.fallback) {
    c.fallback = basePaymentBucket(t, ctx).bucket === 'debit' ? 'debit' : 'credit'
  }
  return c
}

function classifyInner(t: DedTx, ctx: ClassifyContext, override?: DeductionBucket): Classified {
  const base = basePaymentBucket(t, ctx)
  const payFallback: 'credit' | 'debit' = base.bucket === 'debit' ? 'debit' : 'credit'
  if (override) {
    return { bucket: override, ...(override === 'culture' ? { fallback: payFallback } : {}), source: 'override', reason: '직접 지정', review: false }
  }
  if (base.bucket === 'none') return { ...base }
  // 상품권 등 선불 제외 판정은 카테고리·키워드로 되살리지 않는다(확인 필요로만)
  if (base.bucket === 'excluded') return { ...base }

  // 가맹점 규칙 — 카드 결제(위 두 경우가 아님)일 때만. '신용카드'·'체크·현금'으로 정한 규칙은 "일반 결제수단 공제율"이라는 뜻이라
  // 실제 결제수단 구분을 따른다(같은 가맹점을 신용·체크로 번갈아 써도 맞게)
  const rule = ctx.merchantMap?.[merchantKey(t.description)]
  if (rule) {
    const bucket = rule === 'credit' || rule === 'debit' ? base.bucket : rule
    return { bucket, ...(bucket === 'culture' || bucket === 'transit' ? { fallback: payFallback } : {}), source: 'merchant', reason: '가맹점 규칙', review: false }
  }

  let out: Classified = { ...base }
  const fallback: 'credit' | 'debit' = base.bucket === 'debit' ? 'debit' : 'credit'
  const userMapped = ctx.categoryMap?.[t.category]
  const mapped = userMapped && userMapped !== 'default' ? userMapped : DEFAULT_CATEGORY_MAP[t.category]
  if (mapped && mapped !== 'none') {
    out = {
      bucket: mapped,
      ...(mapped === 'culture' ? { fallback } : {}),
      source: 'category',
      reason: `카테고리 ‘${t.category}’`,
      review: base.review
    }
  }

  // 확인 필요(review)는 **사람이 봐야 결론이 나는 것만** 켠다. 상호·표기만으로 분명한 판정(해외 국가 코드, 영화관·서점 상호,
  // 택시·항공, 통행료, 철도·지하철 상호)은 자동으로 확정한다 — 예전엔 키워드에 걸린 건 모두 확인 필요라 실데이터 38건 중
  // 34건이 뻔한 판정이었다. 틀렸으면 구분 점검의 ‘전체’에서 고칠 수 있다.
  const text = `${t.description ?? ''} ${t.note ?? ''}`
  const overseas = (t.description ?? '').match(KEYWORDS.overseas)
  if (overseas) {
    return { bucket: 'excluded', source: 'keyword', reason: `해외 가맹점(‘${overseas[1]}’) — 공제 대상 아님`, review: false }
  }
  if (KEYWORDS.excluded.test(text) || KEYWORDS.car.test(text)) {
    // 상호에 섞여 들어갈 수 있는 낱말(보험·기부·해외 등)이라 사람이 확인
    const kw = text.match(KEYWORDS.excluded)?.[0] ?? text.match(KEYWORDS.car)?.[0]
    return { bucket: 'excluded', source: 'keyword', reason: `키워드 ‘${kw}’ — 공제 제외 항목으로 보임`, review: true }
  }
  if (KEYWORDS.toll.test(text)) {
    return { bucket: 'excluded', source: 'keyword', reason: `${text.match(KEYWORDS.toll)![0]} — 통행료는 공제 제외`, review: false }
  }
  if (KEYWORDS.charge.test(text)) {
    // 페이 충전인지 매장 결제인지는 내용만으로 알 수 없다
    return { bucket: 'excluded', source: 'keyword', reason: '키워드 ‘충전’ — 충전금은 쓸 때 잡힘', review: true }
  }
  if (KEYWORDS.notTransit.test(text)) {
    if (out.bucket === 'transit') {
      return { ...base, source: 'keyword', reason: `${text.match(KEYWORDS.notTransit)![0]} — 대중교통 아님`, review: false }
    }
    return out
  }
  if (KEYWORDS.transit.test(text) && out.bucket !== 'transit' && out.bucket !== 'excluded') {
    return { bucket: 'transit', source: 'keyword', reason: `${text.match(KEYWORDS.transit)![0]} — 대중교통`, review: false }
  }
  if (out.bucket === 'credit' || out.bucket === 'debit') {
    const strong = text.match(KEYWORDS.culture)
    if (strong) return { bucket: 'culture', fallback, source: 'keyword', reason: `${strong[0]} — 문화체육`, review: false }
    // 서점·헬스 같은 일반 낱말은 강습비·카페 등이 섞일 수 있어 확인
    const weak = CULTURE_HINT_CATEGORY.test(t.category) ? text.match(KEYWORDS.cultureWeak) : null
    if (weak) return { bucket: 'culture', fallback, source: 'keyword', reason: `키워드 ‘${weak[0]}’ — 문화체육으로 보임`, review: true }
  }
  return out
}

// ─────────────────────────────────────────── 귀속

export interface MemberLike {
  id: string
  name: string
  role: string
  tax?: MemberTax
}

export interface MemberTax {
  isEarner?: boolean
  /** 세전 총급여(원) */
  annualSalary?: number
  salarySource?: 'manual' | 'estimated'
  /** 총급여가 몇 년 값인지 */
  salaryYear?: number
  /** 비근로자: 공제 받는 근로자 memberId */
  dependentOf?: string
  /** 지방세 포함 세율(%) — 기본 16.5 */
  marginalRatePct?: number
  /** 기본한도 가산 자녀·손자녀 수 — 없으면 기본값(이 근로자를 공제 받는 사람으로 둔 자녀 수) */
  limitChildCount?: number
}

export interface TaxProfile {
  memberId: string
  isEarner: boolean
  salary: number | null
  salaryYear: number | null
  /** 실제로 적용되는 공제 받는 사람 (비근로자만) */
  dependentOf: string | null
  /** 실제로 적용되는 자녀 수 (근로자만) */
  childCount: number
  childCountIsDefault: boolean
  marginalRatePct: number
}

const EARNER_ROLES = new Set(['본인', '남편', '아내'])
const DEPENDENT_ROLES = new Set(['자녀', '부모', '남편', '아내'])
export const DEFAULT_MARGINAL_RATE_PCT = 16.5

/** 구성원별 세무 정보 — 입력이 없으면 역할로 기본값을 정한다(설계 §4-3) */
export function resolveTaxProfiles(members: readonly MemberLike[]): Map<string, TaxProfile> {
  const isEarner = (m: MemberLike) => m.tax?.isEarner ?? EARNER_ROLES.has(m.role)
  const earners = members.filter(isEarner)
  const earnerIds = new Set(earners.map((m) => m.id))
  const out = new Map<string, TaxProfile>()
  for (const m of members) {
    const earner = isEarner(m)
    let dependentOf: string | null = null
    if (!earner) {
      const explicit = m.tax?.dependentOf
      if (explicit !== undefined) dependentOf = explicit && earnerIds.has(explicit) ? explicit : null
      else if (DEPENDENT_ROLES.has(m.role) && earners.length === 1) dependentOf = earners[0]!.id
    }
    const salary = m.tax?.annualSalary
    out.set(m.id, {
      memberId: m.id,
      isEarner: earner,
      salary: earner && typeof salary === 'number' && salary > 0 ? salary : null,
      salaryYear: m.tax?.salaryYear ?? null,
      dependentOf,
      childCount: 0,
      childCountIsDefault: true,
      marginalRatePct: m.tax?.marginalRatePct ?? DEFAULT_MARGINAL_RATE_PCT
    })
  }
  // 자녀 수 기본값: 역할 '자녀'이고 공제 받는 사람이 이 근로자인 구성원 수
  for (const m of members) {
    const p = out.get(m.id)!
    if (!p.isEarner) continue
    const explicit = m.tax?.limitChildCount
    if (typeof explicit === 'number' && explicit >= 0) {
      p.childCount = Math.floor(explicit)
      p.childCountIsDefault = false
    } else {
      p.childCount = members.filter((c) => c.role === '자녀' && out.get(c.id)?.dependentOf === m.id).length
    }
  }
  return out
}

/** 사용자(명의자)의 사용액이 합산되는 근로자 — 없으면 null(귀속 없음) */
export function attributeEarner(ownerId: string | null, profiles: ReadonlyMap<string, TaxProfile>): string | null {
  if (!ownerId) return null
  const p = profiles.get(ownerId)
  if (!p) return null
  if (p.isEarner) return ownerId
  return p.dependentOf
}

// ─────────────────────────────────────────── 공제액

export type BucketAmounts = Record<RatedBucket, number>
export const emptyAmounts = (): BucketAmounts => ({ credit: 0, debit: 0, culture: 0, market: 0, transit: 0 })

export type DeductionStatus = 'noSalary' | 'belowThreshold' | 'baseRoom' | 'extraRoom' | 'full'

export interface DeductionResult {
  /** 실제 계산에 쓴 구분별 사용액 (문화체육 상한 초과면 문화는 원래 구분으로 옮겨져 있음) */
  usage: BucketAmounts
  totalUsage: number
  threshold: number
  /** 문턱을 채운 구분별 금액 */
  filled: BucketAmounts
  /** 공제율 곱한 합 G */
  gross: number
  /** 문턱 상당 공제액 D_T */
  thresholdDeduction: number
  /** 공제 가능액 E = max(0, G − D_T) */
  eligible: number
  baseLimit: number
  base: number
  extraLimit: number
  /** 추가공제 대상 구분의 공제액 합 */
  extraCap: number
  extraBuckets: RatedBucket[]
  extra: number
  deduction: number
  status: DeductionStatus
  remainingToThreshold: number
  /** 기본한도까지 남은 공제 가능액 */
  baseRoom: number
}

/** 문턱을 채우는 순서 — 공제율 낮은 구분부터(근로자에게 가장 유리, 시행령 제121조의2 산식) */
const FILL_ORDER: RatedBucket[][] = [['credit'], ['debit', 'culture'], ['market', 'transit']]

/**
 * 근로자 1명의 공제액 (설계 §6-3).
 * cultureFallback: 문화체육 사용액 중 원래 신용/체크였던 금액 — 총급여가 문화 상한을 넘으면 그 구분으로 되돌린다.
 * transitFallback: 대중교통 사용액 중 원래 신용/체크였던 금액 — 기준표 transitFollowsPayment(2027년 사용분부터)면 그 구분으로 되돌린다.
 */
export function computeDeduction(
  rawUsage: BucketAmounts,
  salary: number | null,
  rules: DeductionRules,
  childCount = 0,
  cultureFallback: { credit: number; debit: number } = { credit: rawUsage.culture, debit: 0 },
  transitFallback: { credit: number; debit: number } = { credit: rawUsage.transit, debit: 0 }
): DeductionResult {
  const usage: BucketAmounts = emptyAmounts()
  for (const b of RATED_BUCKETS) usage[b] = Math.max(0, rawUsage[b] || 0)
  /** 특별 구분 사용액을 원래 결제수단 구분(신용/체크)으로 비율대로 되돌린다 */
  const revert = (b: 'culture' | 'transit', fb: { credit: number; debit: number }) => {
    if (usage[b] <= 0) return
    const fc = Math.max(0, fb.credit), fd = Math.max(0, fb.debit)
    const sum = fc + fd || 1
    usage.credit += usage[b] * (fc / sum)
    usage.debit += usage[b] * (fd / sum)
    usage[b] = 0
  }
  if (salary !== null && !cultureEligible(rules, salary)) revert('culture', cultureFallback)
  if (rules.transitFollowsPayment) revert('transit', transitFallback)
  const totalUsage = RATED_BUCKETS.reduce((n, b) => n + usage[b], 0)
  const empty: DeductionResult = {
    usage, totalUsage, threshold: 0, filled: emptyAmounts(), gross: 0, thresholdDeduction: 0, eligible: 0,
    baseLimit: 0, base: 0, extraLimit: 0, extraCap: 0, extraBuckets: [], extra: 0, deduction: 0,
    status: 'noSalary', remainingToThreshold: 0, baseRoom: 0
  }
  if (salary === null || salary <= 0) return empty

  const threshold = salary * rules.thresholdPct
  const gross = RATED_BUCKETS.reduce((n, b) => n + usage[b] * rules.rates[b], 0)
  const filled = emptyAmounts()
  let left = threshold
  for (const group of FILL_ORDER) {
    for (const b of group) {
      const take = Math.min(left, usage[b])
      filled[b] = take
      left -= take
    }
  }
  const thresholdDeduction = RATED_BUCKETS.reduce((n, b) => n + filled[b] * rules.rates[b], 0)
  const eligible = Math.max(0, gross - thresholdDeduction)
  const baseLimit = baseLimitFor(rules, salary, childCount)
  const base = Math.min(eligible, baseLimit)
  const extraTier = extraLimitFor(rules, salary)
  // 대중교통을 결제수단 공제율로 되돌렸으면 추가공제 대상에서도 빠진다(사용액이 0이 되므로 상한에는 원래 영향 없음 — 표시용)
  const extraBuckets = (extraTier?.buckets ?? []).filter((b) => !(b === 'transit' && rules.transitFollowsPayment))
  // 추가공제 대상 공제액 — 소득공제 명세서처럼 해당 사용액 전체 × 공제율 (문턱은 E에서 이미 뺐다)
  const extraCap = extraBuckets.reduce((n, b) => n + usage[b] * rules.rates[b], 0)
  const extraLimit = extraTier?.limit ?? 0
  const extra = Math.max(0, Math.min(eligible - base, extraLimit, extraCap))
  const deduction = base + extra

  let status: DeductionStatus
  if (totalUsage < threshold) status = 'belowThreshold'
  else if (base < baseLimit) status = 'baseRoom'
  else if (extra < extraLimit) status = 'extraRoom'
  else status = 'full'

  return {
    usage, totalUsage, threshold, filled, gross, thresholdDeduction, eligible,
    baseLimit, base, extraLimit, extraCap, extraBuckets: [...extraBuckets], extra, deduction, status,
    remainingToThreshold: Math.max(0, threshold - totalUsage),
    baseRoom: Math.max(0, baseLimit - eligible)
  }
}

/** 예상 절세액 = 공제액 × 세율(지방세 포함) — 원 단위 반올림 */
export function taxSaving(deduction: number, marginalRatePct: number): number {
  return Math.round(deduction * marginalRatePct / 100)
}

// ─────────────────────────────────────────── 연말 예상

export interface MonthUsage {
  /** 1~12 */
  month: number
  amounts: BucketAmounts
  /** 일회성 거래를 뺀 금액 — 월평균 계산용 */
  regular: BucketAmounts
}

export interface Projection {
  usage: BucketAmounts
  /** 남은 개월 수(소수) */
  remainingMonths: number
  /** 월평균에 쓴 달 */
  basisMonths: number[]
  /** 오늘 이전인데 거래가 아직 없어 월평균으로 채운 달 (예: 내역을 모아 올리는 경우) */
  filledMonths: number[]
}

/**
 * 연말 예상 사용액 = 누적 + 구분별 월평균 × 남은 개월 (설계 §6-4)
 *  - 남은 개월은 **거래가 있는 마지막 달** 이후로 센다. 오늘까지 거래를 안 올린 달도 월평균으로 채운다(E-2).
 *    마지막 거래 달이 이번 달이면 오늘 날짜 비율만큼 지난 것으로 본다.
 *  - 월평균은 마지막 완결 달까지의 최근 3개월(있는 만큼), 일회성 거래 제외. 완결 달이 없으면 null.
 *  - lastDataMonth: 공제 대상이 아닌 거래(계좌 결제 등)까지 포함한 마지막 거래 달 — 없으면 months에서 구한다.
 * today가 그 해가 아니면(지난 해) 누적이 곧 최종이므로 남은 개월 0.
 */
export function projectUsage(months: readonly MonthUsage[], year: number, today: Date, lastDataMonth?: number): Projection | null {
  const cum = emptyAmounts()
  for (const m of months) for (const b of RATED_BUCKETS) cum[b] += m.amounts[b]
  if (today.getFullYear() > year) return { usage: cum, remainingMonths: 0, basisMonths: [], filledMonths: [] }
  if (today.getFullYear() < year) return null
  const curMonth = today.getMonth() + 1
  const last = Math.min(curMonth, Math.max(lastDataMonth ?? 0, ...months.map((m) => m.month), 0))
  let elapsed: number
  let lastComplete: number
  if (last >= curMonth) {
    const daysInMonth = new Date(year, curMonth, 0).getDate()
    elapsed = curMonth - 1 + today.getDate() / daysInMonth
    lastComplete = curMonth - 1
  } else {
    elapsed = last
    lastComplete = last
  }
  const remainingMonths = Math.max(0, 12 - elapsed)
  const basis = months
    .filter((m) => m.month <= lastComplete)
    .sort((a, b) => b.month - a.month)
    .slice(0, 3)
  if (!basis.length) return null
  const usage = { ...cum }
  for (const b of RATED_BUCKETS) {
    const avg = basis.reduce((n, m) => n + m.regular[b], 0) / basis.length
    usage[b] += Math.max(0, avg) * remainingMonths
  }
  const filledMonths: number[] = []
  for (let m = last + 1; m < curMonth; m++) filledMonths.push(m)
  return { usage, remainingMonths, basisMonths: basis.map((m) => m.month).sort((a, b) => a - b), filledMonths }
}

/**
 * 기본한도가 찬 뒤 추가한도까지 남은 공제를 구분 b(추가 대상)로 채우려면 더 써야 하는 금액 (분석 리포트 A-1).
 * 기본한도가 차 있으면 추가 대상 사용액 s는 공제 가능액과 추가 대상 공제액을 똑같이 s × 공제율만큼 늘리므로
 * 추가공제도 그만큼 늘어난다 → (추가한도 − 추가공제) ÷ 공제율. 추가 대상이 아니면 0.
 */
export function spendToFillExtra(result: DeductionResult, rules: DeductionRules, bucket: RatedBucket): number {
  if (result.status !== 'extraRoom' || !result.extraBuckets.includes(bucket)) return 0
  const rate = rules.rates[bucket]
  return rate > 0 ? Math.ceil((result.extraLimit - result.extra) / rate) : 0
}

/** 기본한도까지 남은 공제 가능액을 구분 b로 채우려면 더 써야 하는 금액 (설계 §6-5) */
export function spendToFillBase(result: DeductionResult, rules: DeductionRules, bucket: RatedBucket): number {
  if (result.status !== 'baseRoom') return 0
  const rate = rules.rates[bucket]
  return rate > 0 ? Math.ceil(result.baseRoom / rate) : 0
}
