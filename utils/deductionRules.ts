// 신용카드 등 소득공제 기준표 — 연도별 값. 세법이 해마다 바뀌므로 숫자를 계산 코드에 박지 않는다.
// 설계: docs/카드_가족구분_소득공제_기능설계.md §4-6·§7·§11
//
// 근거(2026년 사용분): 조세특례제한법 제126조의2 (법률 제21223호, 2025.12.23 개정·2026.1.1 시행)
//  - 최저사용금액 총급여 25%, 신용 15% · 직불/선불/현금영수증 30% · 문화체육 30%(총급여 7천만 이하) · 전통시장 40% · 대중교통 40%
//  - 기본한도 7천만 이하 300만 / 초과 250만, 자녀등 1명·2명 이상이면 350만·400만 / 275만·300만 (제10항, 2026년 사용분부터)
//  - 추가한도 7천만 이하 300만(전통시장·대중교통·문화) / 초과 200만(전통시장·대중교통)
//  - 적용기한 2028.12.31. 소비증가분 공제는 2024년 과세연도만이라 넣지 않는다.
//
// 근거(2027년 사용분): 같은 조 (법률 제22152호, 2026.12.22 개정·2027.1.1 시행, 시행 전 사용분은 부칙 제68조로 종전 규정)
//  - 대중교통 40% 삭제(제2항 제2호) → 결제수단 공제율, 문화체육 30%는 총급여 상한 없음(제2항 제3호)
//  - 추가한도 7천만 이하 200만 / 초과 100만, 대상은 모두 전통시장·문화체육(제11항 제1호). 기본한도·기준금액은 그대로
//  - 정리: docs/2027년_카드소득공제_규정정리_2027-01-02.md
// 기준표가 없는 연도는 가장 최근 연도 값을 쓰고 화면이 알린다(rulesFor).

export type DeductionBucket = 'credit' | 'debit' | 'culture' | 'market' | 'transit' | 'excluded' | 'none'
/** 공제율이 붙는 구분 */
export type RatedBucket = 'credit' | 'debit' | 'culture' | 'market' | 'transit'
export const RATED_BUCKETS: readonly RatedBucket[] = ['credit', 'debit', 'culture', 'market', 'transit']

export const BUCKET_LABEL: Record<DeductionBucket, string> = {
  credit: '신용카드',
  debit: '체크·현금',
  culture: '문화체육',
  market: '전통시장',
  transit: '대중교통',
  excluded: '공제 제외',
  none: '카드 결제 아님'
}

export interface BaseLimitTier {
  /** 이 총급여 이하에 적용 (null = 상한 없음) */
  maxSalary: number | null
  limit: number
  /** 자녀등 1명당 가산 */
  perChild?: number
  /** 자녀등 가산 최대 */
  maxChildBonus?: number
}

export interface ExtraLimitTier {
  maxSalary: number | null
  limit: number
  /** 추가공제 대상 구분 */
  buckets: RatedBucket[]
}

export interface DeductionRules {
  year: number
  /** 최저사용금액 비율 (0.25 = 25%) */
  thresholdPct: number
  rates: Record<RatedBucket, number>
  baseLimit: BaseLimitTier[]
  extraLimit: ExtraLimitTier[]
  /** 문화체육 공제율을 적용받는 총급여 상한 (null = 상한 없음) */
  cultureMaxSalary: number | null
  /**
   * 대중교통을 40% 우대 없이 원래 결제수단 공제율(신용 15%·체크 30%)로 계산 — 2027년 사용분부터.
   * 켜면 대중교통 사용액이 신용·체크로 옮겨가므로 추가한도 대상에서도 저절로 빠진다.
   */
  transitFollowsPayment?: boolean
  /** 법 근거 — 기준표 화면에 표시 */
  source?: string
  /** 전년과 달라진 점 — 기준표 화면에 표시 */
  changes?: string[]
}

const RATES_2025: Record<RatedBucket, number> = { credit: 0.15, debit: 0.3, culture: 0.3, market: 0.4, transit: 0.4 }
const EXTRA_2025: ExtraLimitTier[] = [
  { maxSalary: 70_000_000, limit: 3_000_000, buckets: ['market', 'transit', 'culture'] },
  { maxSalary: null, limit: 2_000_000, buckets: ['market', 'transit'] }
]

export const BUILTIN_RULES: Record<number, DeductionRules> = {
  2025: {
    year: 2025,
    thresholdPct: 0.25,
    rates: { ...RATES_2025 },
    baseLimit: [
      { maxSalary: 70_000_000, limit: 3_000_000 },
      { maxSalary: null, limit: 2_500_000 }
    ],
    extraLimit: EXTRA_2025.map((t) => ({ ...t, buckets: [...t.buckets] })),
    cultureMaxSalary: 70_000_000
  },
  2026: {
    year: 2026,
    thresholdPct: 0.25,
    rates: { ...RATES_2025 },
    baseLimit: [
      { maxSalary: 70_000_000, limit: 3_000_000, perChild: 500_000, maxChildBonus: 1_000_000 },
      { maxSalary: null, limit: 2_500_000, perChild: 250_000, maxChildBonus: 500_000 }
    ],
    extraLimit: EXTRA_2025.map((t) => ({ ...t, buckets: [...t.buckets] })),
    cultureMaxSalary: 70_000_000,
    source: '조세특례제한법 제126조의2 (법률 제21223호) · 시행령 제121조의2'
  },
  2027: {
    year: 2027,
    thresholdPct: 0.25,
    rates: { ...RATES_2025 },
    baseLimit: [
      { maxSalary: 70_000_000, limit: 3_000_000, perChild: 500_000, maxChildBonus: 1_000_000 },
      { maxSalary: null, limit: 2_500_000, perChild: 250_000, maxChildBonus: 500_000 }
    ],
    extraLimit: [
      { maxSalary: 70_000_000, limit: 2_000_000, buckets: ['market', 'culture'] },
      { maxSalary: null, limit: 1_000_000, buckets: ['market', 'culture'] }
    ],
    cultureMaxSalary: null,
    transitFollowsPayment: true,
    source: '조세특례제한법 제126조의2 (법률 제22152호, 2027.1.1 시행) · 시행령 제121조의2',
    changes: [
      '대중교통 40% 공제가 없어지고 결제수단 공제율(신용 15%·체크 30%)로 계산해요.',
      '문화체육 30%를 총급여와 관계없이 적용해요 (2026년까지는 총급여 7,000만 원 이하만).',
      '추가한도가 100만 원씩 줄었어요: 총급여 7,000만 원 이하 200만 원, 초과 100만 원. 대상은 전통시장·문화체육이에요.'
    ]
  }
}

export interface ResolvedRules {
  rules: DeductionRules
  /** 요청한 연도의 기준표가 없어 다른 연도 값을 쓰는 중이면 그 연도 */
  fallbackFrom: number | null
}

/**
 * 연도의 기준표 — 내장값 위에 사용자 수정(override)을 덮는다.
 * 그 연도가 없으면 그 이전 가장 가까운 연도(없으면 가장 오래된 연도) 값을 쓰고 fallbackFrom에 알린다.
 */
export function rulesFor(year: number, overrides: Record<number, Partial<DeductionRules>> = {}): ResolvedRules {
  const years = Object.keys(BUILTIN_RULES).map(Number).sort((a, b) => a - b)
  let baseYear = year
  let fallbackFrom: number | null = null
  if (!BUILTIN_RULES[year]) {
    baseYear = [...years].reverse().find((y) => y < year) ?? years[0]!
    fallbackFrom = baseYear
  }
  const base = BUILTIN_RULES[baseYear]!
  const o = overrides[year] ?? {}
  const rules: DeductionRules = {
    ...base,
    ...o,
    year,
    rates: { ...base.rates, ...(o.rates ?? {}) },
    baseLimit: o.baseLimit ?? base.baseLimit,
    extraLimit: o.extraLimit ?? base.extraLimit
  }
  return { rules, fallbackFrom }
}

/** 구분 이름 + 그 연도 공제율 (예: '신용카드 15%', 2027년 '대중교통 (결제수단대로)') — 선택지·안내 문구용 */
export function bucketRateLabel(b: DeductionBucket, rules: DeductionRules): string {
  if (b === 'excluded' || b === 'none') return BUCKET_LABEL[b]
  if (b === 'transit' && rules.transitFollowsPayment) return `${BUCKET_LABEL[b]} (결제수단대로)`
  return `${BUCKET_LABEL[b]} ${Math.round(rules.rates[b] * 100)}%`
}

function tierFor<T extends { maxSalary: number | null }>(tiers: readonly T[], salary: number): T | undefined {
  return tiers.find((t) => t.maxSalary === null || salary <= t.maxSalary)
}

/** 기본한도 = 구간 한도 + min(자녀등 수 × 1명당 가산, 최대 가산) */
export function baseLimitFor(rules: DeductionRules, salary: number, childCount = 0): number {
  const t = tierFor(rules.baseLimit, salary)
  if (!t) return 0
  const bonus = Math.min(Math.max(0, Math.floor(childCount)) * (t.perChild ?? 0), t.maxChildBonus ?? 0)
  return t.limit + bonus
}

export function extraLimitFor(rules: DeductionRules, salary: number): ExtraLimitTier | null {
  return tierFor(rules.extraLimit, salary) ?? null
}

/** 문화체육 공제율을 받을 수 있는 총급여인지 */
export function cultureEligible(rules: DeductionRules, salary: number): boolean {
  return rules.cultureMaxSalary === null || salary <= rules.cultureMaxSalary
}
