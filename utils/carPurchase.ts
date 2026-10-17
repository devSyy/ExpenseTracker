// 차량 구매 비용 비교 — 결제 방식 4종의 최종 총비용을 계산하는 순수 모듈. Vue/저장소/alias import 없음(단위 테스트가 그대로 import 한다).
//
// 최종 총비용 = 차량가 − 할인 − 영업사원 인센티브 + 추가비용 + 총 이자 + 금융·카드 수수료 − 캐시백
//
// 핵심 가정 (docs/car-purchase-comparison.md 와 동일하게 유지할 것)
//  - 할인(제조사·재고/전시차)은 계약 차량가를 낮춘다 → 구매 가능 금액·금융 원금·캐시백 기준이 모두 "할인 후 금액"이다.
//  - 영업사원 현금 인센티브는 나중에 돌려받는 현금으로 본다 → 최종 비용에서만 빼고, 금융 원금·캐시백 기준에는 영향이 없다.
//    (같은 혜택이 할인과 인센티브로 두 번 들어가지 않도록 항목이 분리돼 있다)
//  - 추가비용(등록·탁송 등)은 기본적으로 현금 지출이다. financeAdditionalCosts=true 일 때만 구매 가능 금액에 포함해 금융 대상이 된다.
//  - 캐시백은 "카드로 결제하는 금액"에 대해서만 붙는다: 일시불=구매 가능 금액 전체, 할부=금융 원금(선수금은 카드 외 결제로 가정).
//    한도(cap)가 있으면 min(요율 계산액, 한도). 캐시백 기준에 할인 전 금액·인센티브는 들어가지 않는다.
//  - 확정되지 않은 혜택(confirmed=false)은 includeUnconfirmed=false 로 계산하면 0으로 본다.
//  - 월 납입액은 원리금균등. 금리 0%는 원금 ÷ 개월 수로 따로 처리한다.
//  - 견적 확정값(overrideMonthly / overrideInterest)이 있으면 추정 계산 대신 그 값을 쓴다.

export type PayMethod = 'cash' | 'cardLump' | 'cardInstallment' | 'autoFinance'
export type FinancedMethod = Exclude<PayMethod, 'cash'>

export const PAY_METHODS: PayMethod[] = ['cash', 'cardLump', 'cardInstallment', 'autoFinance']
export const METHOD_LABEL: Record<PayMethod, string> = {
  cash: '현금',
  cardLump: '카드 일시불',
  cardInstallment: '카드 할부',
  autoFinance: '오토금융·캐피탈'
}

export const MAX_TERM_MONTHS = 120

export interface Benefit { amount: number; confirmed: boolean }

export interface CommonInput {
  /** 옵션 포함 차량가 */
  price: number
  manufacturerDiscount: Benefit
  /** 재고·전시차 할인 */
  inventoryDiscount: Benefit
  /** 영업사원 현금 인센티브 */
  salesIncentive: Benefit
  /** 등록·탁송 등 공통 추가비용 */
  additionalCosts: number
  /** 추가비용도 금융 대상에 포함할지 */
  financeAdditionalCosts: boolean
}

export interface MethodConfig {
  downPayment: number
  termMonths: number
  /** 연 금리(%) */
  annualRate: number
  /** 캐시백 요율(%) / 한도(원, 0 = 한도 없음) / 확정 여부 */
  cashbackRate: number
  cashbackCap: number
  cashbackConfirmed: boolean
  /** 금융·취급 수수료: 정액 + 금융 원금 대비 요율(%) */
  financingFeeAmount: number
  financingFeeRate: number
  /** 카드 수수료·연회비 등 */
  cardFee: number
  /** 금융사 견적으로 확정된 값 (null = 추정 계산 사용) */
  overrideMonthly: number | null
  overrideInterest: number | null
}

export interface PurchaseInput {
  common: CommonInput
  methods: Record<FinancedMethod, MethodConfig>
}

export interface Issue { level: 'error' | 'warn'; field: string; message: string }

export interface MethodResult {
  method: PayMethod
  /** 필수 입력이 있고 오류가 없을 때만 true — 최저가 비교 대상 */
  ready: boolean
  issues: Issue[]
  listPrice: number
  /** 실제로 반영된 할인 합계 (미확정 제외 옵션 반영 후) */
  discounts: number
  discountedPrice: number
  /** 구매 가능 금액 = 할인가 (+ 금융 대상 추가비용) */
  eligibleAmount: number
  downPayment: number
  financed: number
  termMonths: number
  monthlyPayment: number
  /** 할부 납입 총액 = 월 납입액 × 개월 수 */
  totalInstallments: number
  totalInterest: number
  financingFee: number
  cardFee: number
  totalFees: number
  cashback: number
  incentives: number
  additionalCosts: number
  finalTotal: number
  /** 현금 방식 대비 차이 (양수 = 현금보다 비쌈) */
  diffVsCash: number
  usedOverride: boolean
}

const fin = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? n : 0)
/** 계산용 정화: 음수·NaN·Infinity는 0 (오류 보고는 validate 가 따로 한다) */
const pos = (n: unknown): number => Math.max(0, fin(n))

/** 원리금균등 월 납입액. 금리 0%는 원금 ÷ 개월 수. */
export function monthlyPayment(principal: number, annualRatePct: number, months: number): number {
  const p = pos(principal)
  const n = Math.floor(fin(months))
  if (p <= 0 || n <= 0) return 0
  const r = pos(annualRatePct) / 100 / 12
  if (r < 1e-12) return p / n
  const f = Math.pow(1 + r, n)
  return (p * r * f) / (f - 1)
}

/** 원리금균등 총 이자 */
export function totalInterest(principal: number, annualRatePct: number, months: number): number {
  const n = Math.floor(fin(months))
  const p = pos(principal)
  if (p <= 0 || n <= 0) return 0
  return Math.max(0, monthlyPayment(p, annualRatePct, n) * n - p)
}

export function cashbackAmount(base: number, ratePct: number, cap: number): number {
  const raw = (pos(base) * pos(ratePct)) / 100
  const c = pos(cap)
  return c > 0 ? Math.min(raw, c) : raw
}

const benefit = (b: Benefit, include: boolean): number => (b.confirmed || include ? pos(b.amount) : 0)

export interface CalcOptions {
  /** false 면 확정되지 않은 혜택(할인·인센티브·캐시백)을 0으로 계산한다 */
  includeUnconfirmed: boolean
  /** 이 계산에만 얹는 추가 가격 할인(원). 프로모션 비교에서 "대안 방식을 고르면 받는 할인"을 모델링한다. 입력 상태는 건드리지 않는다. */
  extraDiscount?: number
}

function checkNonNegative(issues: Issue[], field: string, label: string, v: unknown) {
  // 비워 둔 선택 입력('' / null / undefined)은 0으로 보고 오류로 취급하지 않는다. 문자열 쓰레기값·NaN 은 오류.
  if (v === '' || v == null) return
  if (typeof v !== 'number' || !Number.isFinite(v)) issues.push({ level: 'error', field, message: `${label}: 숫자를 입력하세요.` })
  else if (v < 0) issues.push({ level: 'error', field, message: `${label}: 음수는 입력할 수 없습니다.` })
}

export function validateCommon(c: CommonInput): Issue[] {
  const issues: Issue[] = []
  checkNonNegative(issues, 'price', '차량가', c.price)
  checkNonNegative(issues, 'manufacturerDiscount', '제조사 할인', c.manufacturerDiscount?.amount)
  checkNonNegative(issues, 'inventoryDiscount', '재고·전시차 할인', c.inventoryDiscount?.amount)
  checkNonNegative(issues, 'salesIncentive', '영업사원 인센티브', c.salesIncentive?.amount)
  checkNonNegative(issues, 'additionalCosts', '추가비용', c.additionalCosts)
  if (!(fin(c.price) > 0)) issues.push({ level: 'warn', field: 'price', message: '차량가를 입력하면 비교 결과가 계산됩니다.' })
  const disc = pos(c.manufacturerDiscount?.amount) + pos(c.inventoryDiscount?.amount)
  if (fin(c.price) > 0 && disc > fin(c.price)) issues.push({ level: 'error', field: 'discounts', message: '할인 합계가 차량가보다 클 수 없습니다.' })
  return issues
}

export function validateMethod(method: FinancedMethod, cfg: MethodConfig, c: CommonInput, eligible: number): Issue[] {
  const issues: Issue[] = []
  const isCard = method !== 'autoFinance'
  const financedMethod = method !== 'cardLump'
  checkNonNegative(issues, 'downPayment', '선수금', cfg.downPayment)
  checkNonNegative(issues, 'financingFeeAmount', '금융 수수료', cfg.financingFeeAmount)
  checkNonNegative(issues, 'financingFeeRate', '금융 수수료율', cfg.financingFeeRate)
  checkNonNegative(issues, 'cardFee', '카드 수수료·연회비', cfg.cardFee)
  checkNonNegative(issues, 'cashbackRate', '캐시백 요율', cfg.cashbackRate)
  checkNonNegative(issues, 'cashbackCap', '캐시백 한도', cfg.cashbackCap)
  if (fin(cfg.cashbackRate) > 100) issues.push({ level: 'error', field: 'cashbackRate', message: '캐시백 요율은 100%를 넘을 수 없습니다.' })
  if (fin(cfg.financingFeeRate) > 100) issues.push({ level: 'error', field: 'financingFeeRate', message: '수수료율은 100%를 넘을 수 없습니다.' })
  if (cfg.overrideMonthly != null) checkNonNegative(issues, 'overrideMonthly', '확정 월 납입액', cfg.overrideMonthly)
  if (cfg.overrideInterest != null) checkNonNegative(issues, 'overrideInterest', '확정 총 이자', cfg.overrideInterest)

  if (financedMethod) {
    checkNonNegative(issues, 'annualRate', '연 금리', cfg.annualRate)
    if (fin(cfg.annualRate) > 100) issues.push({ level: 'error', field: 'annualRate', message: '연 금리는 100%를 넘을 수 없습니다.' })
    else if (fin(cfg.annualRate) > 25) issues.push({ level: 'warn', field: 'annualRate', message: '연 금리가 25%를 넘습니다. 입력을 확인하세요.' })
    const t = cfg.termMonths
    if (!Number.isInteger(t) || t < 1 || t > MAX_TERM_MONTHS) {
      issues.push({ level: 'error', field: 'termMonths', message: `할부 개월 수는 1~${MAX_TERM_MONTHS} 사이 정수여야 합니다.` })
    }
    if (fin(cfg.downPayment) > eligible && eligible > 0) {
      issues.push({ level: 'error', field: 'downPayment', message: '선수금이 구매 가능 금액을 넘을 수 없습니다(금융 원금은 구매 가능 금액을 초과할 수 없음).' })
    }
  }
  if (isCard && fin(cfg.cashbackRate) > 0 && !cfg.cashbackConfirmed) {
    issues.push({ level: 'warn', field: 'cashbackConfirmed', message: '캐시백이 미확정입니다. 확정 혜택만 보기에서는 0으로 계산됩니다.' })
  }
  void c
  return issues
}

function emptyResult(method: PayMethod): MethodResult {
  return {
    method, ready: false, issues: [], listPrice: 0, discounts: 0, discountedPrice: 0, eligibleAmount: 0,
    downPayment: 0, financed: 0, termMonths: 0, monthlyPayment: 0, totalInstallments: 0, totalInterest: 0,
    financingFee: 0, cardFee: 0, totalFees: 0, cashback: 0, incentives: 0, additionalCosts: 0,
    finalTotal: 0, diffVsCash: 0, usedOverride: false
  }
}

export function calculateMethod(method: PayMethod, input: PurchaseInput, opts: CalcOptions): MethodResult {
  const c = input.common
  const include = opts.includeUnconfirmed
  const issues: Issue[] = validateCommon(c)

  const price = pos(c.price)
  const discounts = Math.min(price, benefit(c.manufacturerDiscount, include) + benefit(c.inventoryDiscount, include) + pos(opts.extraDiscount))
  const discountedPrice = Math.max(0, price - discounts)
  const incentives = benefit(c.salesIncentive, include)
  const additionalCosts = pos(c.additionalCosts)
  const eligibleAmount = discountedPrice + (c.financeAdditionalCosts ? additionalCosts : 0)

  const r = emptyResult(method)
  Object.assign(r, { listPrice: price, discounts, discountedPrice, eligibleAmount, incentives, additionalCosts })

  if (method === 'cash') {
    r.downPayment = eligibleAmount
    r.finalTotal = discountedPrice - incentives + additionalCosts
    r.ready = price > 0 && !issues.some((i) => i.level === 'error')
    r.issues = issues
    return r
  }

  const cfg = input.methods[method]
  issues.push(...validateMethod(method, cfg, c, eligibleAmount))

  const isCard = method !== 'autoFinance'
  const financedMethod = method !== 'cardLump'

  // 구매 가능 금액을 넘는 선수금은 오류로 보고하되 계산은 상한(= 전액 선수금)으로 막는다
  const downPayment = financedMethod ? Math.min(pos(cfg.downPayment), eligibleAmount) : 0
  const financed = financedMethod ? Math.max(0, eligibleAmount - downPayment) : 0
  const termOk = Number.isInteger(cfg.termMonths) && cfg.termMonths >= 1 && cfg.termMonths <= MAX_TERM_MONTHS
  const term = financedMethod && termOk ? cfg.termMonths : 0

  let monthly = 0
  let interest = 0
  let usedOverride = false
  if (financed > 0 && term > 0) {
    const oM = cfg.overrideMonthly != null && cfg.overrideMonthly >= 0 ? cfg.overrideMonthly : null
    const oI = cfg.overrideInterest != null && cfg.overrideInterest >= 0 ? cfg.overrideInterest : null
    if (oM != null && oI != null) {
      monthly = oM
      interest = oI
      if (Math.abs(oM * term - (financed + oI)) > term) {
        issues.push({ level: 'warn', field: 'overrideMonthly', message: '확정 월 납입액×개월과 (원금+확정 이자)가 맞지 않습니다. 견적서를 다시 확인하세요.' })
      }
    } else if (oM != null) {
      monthly = oM
      interest = oM * term - financed
      if (interest < 0) {
        issues.push({ level: 'warn', field: 'overrideMonthly', message: '확정 월 납입액이 원금 상환액보다 작아 이자가 음수가 됩니다. 이자를 0으로 처리했습니다.' })
        interest = 0
      }
    } else if (oI != null) {
      interest = oI
      monthly = (financed + oI) / term
    } else {
      monthly = monthlyPayment(financed, cfg.annualRate, term)
      interest = monthly * term - financed
    }
    usedOverride = oM != null || oI != null
  }

  const financingFee = financedMethod
    ? pos(cfg.financingFeeAmount) + (financed * pos(cfg.financingFeeRate)) / 100
    : 0
  const cardFee = isCard ? pos(cfg.cardFee) : 0

  // 캐시백: 카드 결제 금액 기준 (일시불=구매 가능 금액 전체, 할부=금융 원금)
  let cashback = 0
  if (isCard) {
    const base = method === 'cardLump' ? eligibleAmount : financed
    const raw = cashbackAmount(base, cfg.cashbackRate, cfg.cashbackCap)
    cashback = cfg.cashbackConfirmed || include ? raw : 0
  }

  r.downPayment = downPayment
  r.financed = financed
  r.termMonths = term
  r.monthlyPayment = monthly
  r.totalInstallments = monthly * term
  r.totalInterest = interest
  r.financingFee = financingFee
  r.cardFee = cardFee
  r.totalFees = financingFee + cardFee
  r.cashback = cashback
  r.usedOverride = usedOverride
  r.finalTotal = discountedPrice - incentives + additionalCosts + interest + r.totalFees - cashback
  r.issues = issues
  r.ready = price > 0 && !issues.some((i) => i.level === 'error')
    && (!financedMethod || financed === 0 || term > 0)
  return r
}

export type AllResults = Record<PayMethod, MethodResult>

/** 4개 방식을 한 번에 계산하고 현금 대비 차이를 채운다 */
export function calculateAll(input: PurchaseInput, opts: CalcOptions): AllResults {
  const out = {} as AllResults
  for (const m of PAY_METHODS) out[m] = calculateMethod(m, input, opts)
  for (const m of PAY_METHODS) out[m].diffVsCash = out[m].finalTotal - out.cash.finalTotal
  return out
}

/** 비교 가능한(ready) 방식 중 최종 총비용이 가장 낮은 방식. 동률이면 PAY_METHODS 순서상 앞선 것. 비교 대상이 없으면 null. */
export function lowestCostMethod(results: AllResults): PayMethod | null {
  let best: PayMethod | null = null
  for (const m of PAY_METHODS) {
    if (!results[m].ready) continue
    if (best === null || results[m].finalTotal < results[best].finalTotal - 1e-9) best = m
  }
  return best
}

export function defaultCommon(): CommonInput {
  return {
    price: 0,
    manufacturerDiscount: { amount: 0, confirmed: false },
    inventoryDiscount: { amount: 0, confirmed: false },
    salesIncentive: { amount: 0, confirmed: false },
    additionalCosts: 0,
    financeAdditionalCosts: false
  }
}

export function defaultMethodConfig(over: Partial<MethodConfig> = {}): MethodConfig {
  return {
    downPayment: 0, termMonths: 36, annualRate: 0,
    cashbackRate: 0, cashbackCap: 0, cashbackConfirmed: false,
    financingFeeAmount: 0, financingFeeRate: 0, cardFee: 0,
    overrideMonthly: null, overrideInterest: null,
    ...over
  }
}

export function defaultPurchaseInput(): PurchaseInput {
  return {
    common: defaultCommon(),
    methods: {
      cardLump: defaultMethodConfig({ termMonths: 1 }),
      cardInstallment: defaultMethodConfig({ termMonths: 12, annualRate: 0 }),
      autoFinance: defaultMethodConfig({ termMonths: 60, annualRate: 5.5 })
    }
  }
}

// ─────────────────────────────────────────────────────────────
// 견적 스냅샷
//  - 입력 전체(차량 공통 + 방식별 설정)를 깊은 복사로 저장한다. 결과는 저장하지 않고 항상 다시 계산한다 → 계산식이 바뀌어도 저장본이 낡지 않는다.
//  - id 는 호출 쪽에서 만든다(이 모듈을 순수하게 유지).
// ─────────────────────────────────────────────────────────────
export const MAX_QUOTES = 10

export interface Quote { id: string; name: string; savedAt: string; input: PurchaseInput }

/** JSON 복사 — Vue reactive proxy 도 안전하게 복사된다. (NaN/Infinity 는 null 이 되지만 검증이 어차피 오류 처리한다) */
export function cloneInput(i: PurchaseInput): PurchaseInput {
  return JSON.parse(JSON.stringify(i)) as PurchaseInput
}

export function makeQuote(id: string, name: string, input: PurchaseInput, now: Date = new Date()): Quote {
  return { id, name: name.trim() || '이름 없는 견적', savedAt: now.toISOString(), input: cloneInput(input) }
}

export interface QuoteRow {
  quote: Quote
  results: AllResults
  /** 이 견적 안에서 가장 싼 방식 (비교 가능한 방식이 없으면 null) */
  best: PayMethod | null
  bestTotal: number | null
  /** 저장 시각이 바로 앞선 견적의 최저 총비용 대비 변화 (양수 = 더 비싸짐). 앞선 견적이 없거나 비교 불가면 null */
  deltaVsPrev: number | null
}

export interface QuoteComparison {
  /** 저장 시각 오름차순 */
  rows: QuoteRow[]
  /** 모든 견적·방식을 통틀어 가장 싼 조합 */
  overallBest: { quoteId: string; method: PayMethod; total: number } | null
}

export function compareQuotes(quotes: Quote[], opts: CalcOptions): QuoteComparison {
  const sorted = [...quotes].sort((a, b) => (a.savedAt < b.savedAt ? -1 : a.savedAt > b.savedAt ? 1 : 0))
  const rows: QuoteRow[] = []
  let overallBest: QuoteComparison['overallBest'] = null
  let prevTotal: number | null = null
  for (const q of sorted) {
    const results = calculateAll(q.input, opts)
    const best = lowestCostMethod(results)
    const bestTotal = best ? results[best].finalTotal : null
    rows.push({ quote: q, results, best, bestTotal, deltaVsPrev: bestTotal != null && prevTotal != null ? bestTotal - prevTotal : null })
    if (bestTotal != null) {
      prevTotal = bestTotal
      if (!overallBest || bestTotal < overallBest.total - 1e-9) overallBest = { quoteId: q.id, method: best as PayMethod, total: bestTotal }
    }
  }
  return { rows, overallBest }
}

// ─────────────────────────────────────────────────────────────
// 프로모션 비교 — "저금리 금융 프로모션(할인 없음)" vs "현금 할인을 받고 다른 방식으로 결제"
//
// 제조사는 흔히 "연계 금융을 쓰면 저금리, 안 쓰면 현금 할인 E" 처럼 둘 중 하나만 준다.
//   프로모션 방식 P : 현재 입력 그대로 (할인 E 없음)
//   대안 방식   Q : 현금 또는 다른 금융 방식. 가격에서 E 를 추가로 할인받는다 (extraDiscount) → 금융 원금·캐시백 기준도 함께 줄어든다
//   결과: P 총비용 vs Q 총비용(E 반영). 더 싼 쪽이 유리.
//
// (1) 필요 할인액 E*  : Q 총비용(E) 가 P 총비용과 같아지는 최소 할인 (이분 탐색, Q 총비용은 E 에 대해 단조 감소).
//                     Q 가 할인 없이도 P 이하이면 0.
// (2) 금리 손익분기 r* : 할인 E 를 받는다고 할 때, P 의 연 금리가 몇 %까지면 P 가 Q 와 같아지는가.
//                     수수료·캐시백은 금융 원금에만 의존하고 금리와 무관하므로 허용 이자 T = Q총비용 − (P총비용 − P이자) 를 풀면 된다.
//                     총 이자는 금리에 대해 단조 증가 → 이분 탐색. P 에 견적 확정값(override)이 있으면 금리가 계산에 쓰이지 않아 생략한다.
// ─────────────────────────────────────────────────────────────
export interface PromoComparison {
  promo: FinancedMethod
  alt: PayMethod
  offeredDiscount: number
  promoFinal: number
  /** 대안 방식의 총비용 — 제안된 할인 E 반영 */
  altFinal: number
  /** 대안 방식의 총비용 — 추가 할인 없음 */
  altFinalNoDiscount: number
  /** promoFinal − altFinal. 양수면 대안(할인)이 그만큼 유리 */
  margin: number
  winner: 'alt' | 'promo' | 'tie'
  /** 대안이 프로모션과 같아지려면 필요한 최소 추가 할인. 할인 없이도 대안이 싸면 0, 전액 할인해도 못 이기면 null */
  requiredDiscount: number | null
  /** 할인 없이도 대안이 프로모션 이하 */
  altWinsWithoutDiscount: boolean
  /** requiredDiscount 가 할인 적용 차량가의 몇 %인지 */
  requiredPct: number | null
}

export function comparePromo(input: PurchaseInput, promo: FinancedMethod, alt: PayMethod, offeredDiscount: number, opts: CalcOptions): PromoComparison | null {
  if (promo === alt) return null
  const base: CalcOptions = { includeUnconfirmed: opts.includeUnconfirmed }
  const p = calculateMethod(promo, input, base)
  const q0 = calculateMethod(alt, input, base)
  if (!p.ready || !q0.ready) return null
  const offered = pos(offeredDiscount)
  const qo = calculateMethod(alt, input, { ...base, extraDiscount: offered })
  const margin = p.finalTotal - qo.finalTotal

  let requiredDiscount: number | null
  if (q0.finalTotal <= p.finalTotal) {
    requiredDiscount = 0
  } else {
    const hi0 = q0.discountedPrice // 더 깎을 수 있는 최대치(차량가 전액 할인)
    if (calculateMethod(alt, input, { ...base, extraDiscount: hi0 }).finalTotal > p.finalTotal) {
      requiredDiscount = null
    } else {
      let lo = 0, hi = hi0
      for (let k = 0; k < 80; k++) {
        const mid = (lo + hi) / 2
        if (calculateMethod(alt, input, { ...base, extraDiscount: mid }).finalTotal > p.finalTotal) lo = mid
        else hi = mid
      }
      requiredDiscount = hi
    }
  }
  return {
    promo, alt, offeredDiscount: offered,
    promoFinal: p.finalTotal, altFinal: qo.finalTotal, altFinalNoDiscount: q0.finalTotal,
    margin,
    winner: margin > 0.5 ? 'alt' : margin < -0.5 ? 'promo' : 'tie',
    requiredDiscount,
    altWinsWithoutDiscount: q0.finalTotal <= p.finalTotal,
    requiredPct: requiredDiscount != null && q0.discountedPrice > 0 ? (requiredDiscount / q0.discountedPrice) * 100 : null
  }
}

export type BreakEvenRateStatus = 'ok' | 'promoNeverWins' | 'promoAlwaysWins' | 'overridden' | 'notApplicable'

export interface BreakEvenRate {
  promo: FinancedMethod
  alt: PayMethod
  status: BreakEvenRateStatus
  /** 프로모션 방식이 대안(할인 반영)과 같아지는 연 금리(%). status 'ok' 일 때만 값이 있다 */
  rate: number | null
  currentRate: number
  /** 현재 프로모션 금리가 손익분기보다 낮아 프로모션이 유리한지 (status 'ok' 에서만) */
  promoWinsAtCurrent: boolean | null
}

export function breakEvenRate(input: PurchaseInput, promo: FinancedMethod, alt: PayMethod, offeredDiscount: number, opts: CalcOptions): BreakEvenRate {
  const base: BreakEvenRate = { promo, alt, status: 'notApplicable', rate: null, currentRate: pos(input.methods[promo].annualRate), promoWinsAtCurrent: null }
  if (promo === alt) return base
  const o: CalcOptions = { includeUnconfirmed: opts.includeUnconfirmed }
  const p = calculateMethod(promo, input, o)
  const q0 = calculateMethod(alt, input, o)
  if (!p.ready || !q0.ready || p.financed <= 0 || p.termMonths <= 0) return base
  if (p.usedOverride) return { ...base, status: 'overridden' }

  const target = calculateMethod(alt, input, { ...o, extraDiscount: pos(offeredDiscount) }).finalTotal
  const allowed = target - (p.finalTotal - p.totalInterest) // 프로모션이 쓸 수 있는 총 이자 한도
  if (allowed < 0) return { ...base, status: 'promoNeverWins' }                                   // 이자 0%여도 대안이 싸다
  if (allowed >= totalInterest(p.financed, 100, p.termMonths)) return { ...base, status: 'promoAlwaysWins' }

  let lo = 0, hi = 100
  for (let k = 0; k < 100; k++) {
    const mid = (lo + hi) / 2
    if (totalInterest(p.financed, mid, p.termMonths) < allowed) lo = mid
    else hi = mid
  }
  const rate = (lo + hi) / 2
  return { ...base, status: 'ok', rate, promoWinsAtCurrent: base.currentRate < rate }
}
