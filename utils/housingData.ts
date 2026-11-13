// 주택 자산 데이터 모델 — 타입·기본값·검증(구버전/손상 데이터 복구)·모델 수준 계산. 순수 함수(Vue 없음).
// 설계: docs/주택자산_주택담보대출_기능설계.md §8-6
//
// 원칙
//  - 대출 자체(잔액·금리·방식·만기)는 loans:state:v1(useLoans)이 단일 원천이다. 여기는 주택과
//    대출에 딸린 기록(조건 변경 이력·실제 납부·거래 분할)만 둔다. 대출과는 Loan.houseId / loanId로 잇는다.
//  - 사용자가 입력하지 않은 값은 null로 둔다(0과 구분). 계산은 0으로 하되 화면에 '미입력'을 표시한다.

import type { Loan } from '~/composables/useLoans'
import type { AmortEvent, AmortLoan, AmortMethod, ActualPayment } from './amortization'
import { addMonthsClamped, daysBetweenYmd, daysInMonth } from './amortization'

export const HOUSING_KEY = 'housing:state:v1'

export const HOUSE_KINDS = ['아파트', '빌라', '단독', '오피스텔', '기타'] as const
export type HouseKind = (typeof HOUSE_KINDS)[number]

export const PRICE_SOURCES = ['purchase', 'trade', 'quote', 'manual'] as const
/** purchase = 매입가(자동), trade = 실거래, quote = 공시·시세 사이트, manual = 직접 추정 */
export type PriceSource = (typeof PRICE_SOURCES)[number]

export const HOLDING_COST_KINDS = ['재산세', '관리비', '수선비', '기타'] as const
export type HoldingCostKind = (typeof HOLDING_COST_KINDS)[number]

export interface House {
  id: string
  name: string
  kind: HouseKind
  address?: string
  purchasePrice: number
  purchaseDate: string
  /** null = 미입력 */
  acqTax: number | null
  brokerFee: number | null
  otherAcqCost: number | null
  /** 예상 보유 기간(년) */
  holdYears: number | null
  residence: '실거주' | '임대' | null
  homeCount: number | null
  memo?: string
  memberId?: string
  soldAt?: { date: string; price: number } | null
}

export interface PricePoint {
  id: string
  houseId: string
  date: string
  price: number
  source: PriceSource
}

export interface HoldingCost {
  id: string
  houseId: string
  date: string
  kind: HoldingCostKind
  amount: number
  /** 연결된 가계부 거래 id (있으면 직접 입력보다 우선) */
  txId?: string
}

/**
 * 대출 조건 변경 이력 7종 — 날짜 기준. 설계 §4-4.
 * 금리 변경·추가 대출·중도상환·상환 방식 변경·거치 종료는 상환 엔진 이벤트로 재생한다(loanRecords).
 * 만기 연장은 Loan.maturityDate를 바꾸고(이전 값은 prevMaturity에 보관), 대환은 새 대출을 만들고 기존 대출을 만기 처리한다.
 * prevRate / prevMethod: 기록하면서 대출 메뉴의 '현재' 금리·방식을 새 값으로 바꾸므로,
 * 실행일부터 다시 계산할 때 처음 값을 되살리는 데 쓴다(resolvePlan).
 */
export type LoanEventBody =
  | { kind: 'rateChange'; rate: number; prevRate?: number }
  | { kind: 'additional'; amount: number }
  | { kind: 'prepay'; amount: number; mode: 'shorten' | 'reduce'; fee?: number; feePct?: number }
  | { kind: 'extend'; maturity: string; prevMaturity: string }
  | { kind: 'methodChange'; method: AmortMethod; prevMethod?: string }
  | { kind: 'graceEnd' }
  | { kind: 'refinance'; newLoanId: string }

export type LoanEventKind = LoanEventBody['kind']

export type LoanEvent = LoanEventBody & {
  id: string
  loanId: string
  date: string
  note?: string
  /** true = 계획(예상), false/없음 = 실제로 일어남 */
  planned?: boolean
}

/** 실제 납부 기록 (회차 기준) */
export interface LoanPayment extends ActualPayment {
  id: string
  loanId: string
  date: string
  txId?: string
}

/** 원리금 한 건 출금을 원금/이자로 나눈 정보 — 거래 id(접두사 'ie::' 제거) → 분할 */
export interface TxSplit {
  loanId: string
  principal: number
  interest: number
  fee?: number
}

export interface PriceSegment { from: number; to: number; rate: number }

export interface HousingScenarios {
  drop: number
  conservative: number
  neutral: number
  optimistic: number
  custom: number
  segments: PriceSegment[]
}

export interface HousingAssumptions {
  /** 매도 비용(시세 대비 %) — 예시 기본값 */
  sellCostPct: number
  /** 투자 수익 세율(%) */
  investTaxPct: number
  /** DSR·주거비 비중 계산용 연 소득(세전). null = 미입력 */
  annualIncome: number | null
  rounding: 'none' | 'won'
  interestRound: 'floor' | 'round'
}

export interface HousingState {
  houses: House[]
  prices: PricePoint[]
  costs: HoldingCost[]
  loanEvents: LoanEvent[]
  payments: LoanPayment[]
  txSplits: Record<string, TxSplit>
  scenarios: HousingScenarios
  assumptions: HousingAssumptions
}

export function defaultScenarios(): HousingScenarios {
  return { drop: -2, conservative: 1, neutral: 3, optimistic: 5, custom: 3, segments: [] }
}

export function defaultAssumptions(): HousingAssumptions {
  return { sellCostPct: 0.5, investTaxPct: 15.4, annualIncome: null, rounding: 'won', interestRound: 'floor' }
}

/** 주택은 예시 데이터 없이 빈 상태로 시작한다(빈 화면 안내 E-01) */
export function defaultHousingState(): HousingState {
  return { houses: [], prices: [], costs: [], loanEvents: [], payments: [], txSplits: {}, scenarios: defaultScenarios(), assumptions: defaultAssumptions() }
}

// ── 검증 · 정규화 ──

const YMD = /^\d{4}-\d{2}-\d{2}$/
const isObj = (x: unknown): x is Record<string, any> => !!x && typeof x === 'object' && !Array.isArray(x)
const isStr = (x: unknown): x is string => typeof x === 'string' && x !== ''
/** 형식뿐 아니라 실제로 있는 날짜인지(2024-13-01, 2026-02-30 거부) */
const isDate = (x: unknown): x is string => {
  if (typeof x !== 'string' || !YMD.test(x)) return false
  const y = +x.slice(0, 4), m = +x.slice(5, 7), d = +x.slice(8, 10)
  return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m)
}
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const nonNeg = (x: unknown): x is number => isNum(x) && x >= 0
/** 숫자면 0 이상으로, 아니면 null(미입력) */
const optAmount = (x: unknown): number | null => (nonNeg(x) ? x : null)
const pick = <T extends string>(x: unknown, list: readonly T[], fallback: T): T => (list as readonly unknown[]).includes(x) ? (x as T) : fallback
const optStr = (x: unknown): string | undefined => (typeof x === 'string' && x.trim() ? x : undefined)

function normalizeHouse(x: unknown): House | null {
  if (!isObj(x) || !isStr(x.id) || !nonNeg(x.purchasePrice) || !isDate(x.purchaseDate)) return null
  const sold = isObj(x.soldAt) && isDate(x.soldAt.date) && nonNeg(x.soldAt.price) ? { date: x.soldAt.date, price: x.soldAt.price } : null
  return {
    id: x.id,
    name: typeof x.name === 'string' && x.name.trim() ? x.name.trim().slice(0, 30) : '우리집',
    kind: pick(x.kind, HOUSE_KINDS, '아파트'),
    address: optStr(x.address),
    purchasePrice: x.purchasePrice,
    purchaseDate: x.purchaseDate,
    acqTax: optAmount(x.acqTax),
    brokerFee: optAmount(x.brokerFee),
    otherAcqCost: optAmount(x.otherAcqCost),
    holdYears: isNum(x.holdYears) && x.holdYears >= 1 && x.holdYears <= 40 ? x.holdYears : null,
    residence: x.residence === '실거주' || x.residence === '임대' ? x.residence : null,
    homeCount: isNum(x.homeCount) && x.homeCount >= 1 ? Math.floor(x.homeCount) : null,
    memo: optStr(x.memo),
    memberId: optStr(x.memberId),
    soldAt: sold
  }
}

function normalizePrice(x: unknown): PricePoint | null {
  if (!isObj(x) || !isStr(x.id) || !isStr(x.houseId) || !isDate(x.date) || !nonNeg(x.price)) return null
  return { id: x.id, houseId: x.houseId, date: x.date, price: x.price, source: pick(x.source, PRICE_SOURCES, 'manual') }
}

function normalizeCost(x: unknown): HoldingCost | null {
  if (!isObj(x) || !isStr(x.id) || !isStr(x.houseId) || !isDate(x.date) || !nonNeg(x.amount)) return null
  return { id: x.id, houseId: x.houseId, date: x.date, kind: pick(x.kind, HOLDING_COST_KINDS, '기타'), amount: x.amount, txId: optStr(x.txId) }
}

const METHODS: readonly AmortMethod[] = ['원리금균등', '원금균등', '만기일시상환']

function normalizeEvent(x: unknown): LoanEvent | null {
  if (!isObj(x) || !isStr(x.id) || !isStr(x.loanId) || !isDate(x.date)) return null
  const base = { id: x.id, loanId: x.loanId, date: x.date, note: optStr(x.note), planned: x.planned === true ? true : undefined }
  switch (x.kind) {
    case 'rateChange':
      return nonNeg(x.rate) ? { ...base, kind: 'rateChange', rate: x.rate, ...(nonNeg(x.prevRate) ? { prevRate: x.prevRate } : {}) } : null
    case 'additional': return nonNeg(x.amount) && x.amount > 0 ? { ...base, kind: 'additional', amount: x.amount } : null
    case 'prepay':
      if (!(nonNeg(x.amount) && x.amount > 0)) return null
      return {
        ...base, kind: 'prepay', amount: x.amount,
        mode: x.mode === 'reduce' ? 'reduce' : 'shorten',
        ...(nonNeg(x.fee) ? { fee: x.fee } : {}),
        ...(nonNeg(x.feePct) ? { feePct: x.feePct } : {})
      }
    case 'extend':
      return isDate(x.maturity) && isDate(x.prevMaturity) ? { ...base, kind: 'extend', maturity: x.maturity, prevMaturity: x.prevMaturity } : null
    case 'methodChange':
      return METHODS.includes(x.method) ? { ...base, kind: 'methodChange', method: x.method, ...(optStr(x.prevMethod) ? { prevMethod: x.prevMethod } : {}) } : null
    case 'graceEnd': return { ...base, kind: 'graceEnd' }
    case 'refinance': return isStr(x.newLoanId) ? { ...base, kind: 'refinance', newLoanId: x.newLoanId } : null
    default: return null
  }
}

function normalizePayment(x: unknown): LoanPayment | null {
  if (!isObj(x) || !isStr(x.id) || !isStr(x.loanId) || !isDate(x.date)) return null
  if (!isNum(x.seq) || x.seq < 1 || !nonNeg(x.principal) || !nonNeg(x.interest)) return null
  return {
    id: x.id, loanId: x.loanId, date: x.date, seq: Math.floor(x.seq),
    principal: x.principal, interest: x.interest,
    ...(nonNeg(x.fee) ? { fee: x.fee } : {}),
    txId: optStr(x.txId)
  }
}

function normalizeSplits(x: unknown): Record<string, TxSplit> {
  const out: Record<string, TxSplit> = {}
  if (!isObj(x)) return out
  for (const [k, v] of Object.entries(x)) {
    if (!isObj(v) || !isStr(v.loanId) || !nonNeg(v.principal) || !nonNeg(v.interest)) continue
    out[k] = { loanId: v.loanId, principal: v.principal, interest: v.interest, ...(nonNeg(v.fee) ? { fee: v.fee } : {}) }
  }
  return out
}

function normalizeScenarios(x: unknown): HousingScenarios {
  const d = defaultScenarios()
  if (!isObj(x)) return d
  const rate = (v: unknown, fb: number) => (isNum(v) && v >= -50 && v <= 50 ? v : fb)
  const segments = Array.isArray(x.segments)
    ? x.segments
        .filter((s: any) => isObj(s) && isNum(s.from) && isNum(s.to) && s.from >= 1 && s.to >= s.from && s.to <= 40 && isNum(s.rate))
        .map((s: any) => ({ from: Math.floor(s.from), to: Math.floor(s.to), rate: rate(s.rate, 0) }))
        .sort((a: PriceSegment, b: PriceSegment) => a.from - b.from)
    : []
  return {
    drop: rate(x.drop, d.drop),
    conservative: rate(x.conservative, d.conservative),
    neutral: rate(x.neutral, d.neutral),
    optimistic: rate(x.optimistic, d.optimistic),
    custom: rate(x.custom, d.custom),
    segments
  }
}

function normalizeAssumptions(x: unknown): HousingAssumptions {
  const d = defaultAssumptions()
  if (!isObj(x)) return d
  return {
    sellCostPct: isNum(x.sellCostPct) && x.sellCostPct >= 0 && x.sellCostPct <= 20 ? x.sellCostPct : d.sellCostPct,
    investTaxPct: isNum(x.investTaxPct) && x.investTaxPct >= 0 && x.investTaxPct <= 100 ? x.investTaxPct : d.investTaxPct,
    rounding: x.rounding === 'none' ? 'none' : 'won',
    annualIncome: nonNeg(x.annualIncome) && x.annualIncome > 0 ? x.annualIncome : null,
    interestRound: x.interestRound === 'round' ? 'round' : 'floor'
  }
}

const list = <T>(x: unknown, fn: (v: unknown) => T | null): T[] =>
  Array.isArray(x) ? x.map(fn).filter((v): v is T => v !== null) : []

/** 같은 id가 여러 번 있으면 마지막 것만 남긴다 */
function dedupe<T extends { id: string }>(items: T[]): T[] {
  const m = new Map<string, T>()
  for (const it of items) m.set(it.id, it)
  return [...m.values()]
}

/**
 * 저장값 → 정상 상태. 객체가 아니면 null(→ 리포지토리가 기본값 사용).
 * 형식이 틀린 항목, 없는 주택을 가리키는 시세·보유비용은 버린다.
 */
export function normalizeHousingState(raw: unknown): HousingState | null {
  if (!isObj(raw)) return null
  const houses = dedupe(list(raw.houses, normalizeHouse))
  const ids = new Set(houses.map((h) => h.id))
  return {
    houses,
    prices: dedupe(list(raw.prices, normalizePrice)).filter((p) => ids.has(p.houseId)),
    costs: dedupe(list(raw.costs, normalizeCost)).filter((c) => ids.has(c.houseId)),
    loanEvents: dedupe(list(raw.loanEvents, normalizeEvent)),
    payments: dedupe(list(raw.payments, normalizePayment)),
    txSplits: normalizeSplits(raw.txSplits),
    scenarios: normalizeScenarios(raw.scenarios),
    assumptions: normalizeAssumptions(raw.assumptions)
  }
}

// ── 모델 수준 계산 ──

export interface AcquisitionCost {
  /** 매입가 + 취득세 + 중개수수료 + 기타 */
  total: number
  /** 미입력 항목 이름 — 화면에 '○○ 미입력'으로 표시 */
  missing: string[]
}

export function acquisitionCost(h: House): AcquisitionCost {
  const missing: string[] = []
  if (h.acqTax === null) missing.push('취득세')
  if (h.brokerFee === null) missing.push('중개수수료')
  return {
    total: h.purchasePrice + (h.acqTax ?? 0) + (h.brokerFee ?? 0) + (h.otherAcqCost ?? 0),
    missing
  }
}

/** 주택의 시세 이력(날짜 오름차순). 매입가를 첫 점으로 항상 포함한다 */
export function priceHistory(h: House, prices: PricePoint[]): PricePoint[] {
  const own = prices.filter((p) => p.houseId === h.id && p.source !== 'purchase')
  const purchase: PricePoint = { id: `${h.id}:purchase`, houseId: h.id, date: h.purchaseDate, price: h.purchasePrice, source: 'purchase' }
  return [purchase, ...own].sort((a, b) => a.date.localeCompare(b.date) || (a.source === 'purchase' ? -1 : 1))
}

export interface CurrentPrice {
  price: number
  date: string
  source: PriceSource
  /** 매입 후 시세를 한 번도 입력하지 않아 매입가로 대신한 경우 */
  fallback: boolean
}

/** 기준일(기본: 제한 없음) 이전의 가장 최근 시세 */
export function currentPrice(h: House, prices: PricePoint[], asOf?: string): CurrentPrice {
  const hist = priceHistory(h, prices).filter((p) => !asOf || p.date <= asOf)
  const last = hist[hist.length - 1] ?? priceHistory(h, prices)[0]
  return { price: last.price, date: last.date, source: last.source, fallback: last.source === 'purchase' }
}

export interface PriceHistoryRow extends PricePoint {
  /** 직전 대비 (첫 행은 null) */
  delta: number | null
  deltaPct: number | null
  /** 매입가 대비 */
  fromPurchase: number
  fromPurchasePct: number | null
  /** 매입일부터 연환산 상승률(%) — 보유 1년 미만은 null */
  annualPct: number | null
}

export function priceHistoryRows(h: House, prices: PricePoint[]): PriceHistoryRow[] {
  const hist = priceHistory(h, prices)
  return hist.map((p, i) => {
    const prev = i > 0 ? hist[i - 1].price : null
    return {
      ...p,
      delta: prev === null ? null : p.price - prev,
      deltaPct: prev ? (p.price / prev - 1) * 100 : null,
      fromPurchase: p.price - h.purchasePrice,
      fromPurchasePct: h.purchasePrice > 0 ? (p.price / h.purchasePrice - 1) * 100 : null,
      annualPct: annualizedGrowth(h.purchasePrice, p.price, h.purchaseDate, p.date)
    }
  })
}

/** 연환산 상승률(%) = (to ÷ from)^(1/년) − 1. 1년 미만이거나 시작값이 0이면 null(짧은 기간 왜곡 방지) */
export function annualizedGrowth(from: number, to: number, fromDate: string, toDate: string): number | null {
  if (!(from > 0) || to < 0 || !isDate(fromDate) || !isDate(toDate)) return null
  const years = daysBetweenYmd(fromDate, toDate) / 365.25
  if (years < 1) return null
  return (Math.pow(to / from, 1 / years) - 1) * 100
}

/** 시세가 이 일수보다 오래되면 갱신을 권한다(E-04) */
export const PRICE_STALE_DAYS = 180

export interface HouseSummary {
  house: House
  current: CurrentPrice
  /** 현재 시세 기준일부터 경과일. 시세 미입력(매입가 대체)이면 null */
  staleDays: number | null
  /** 연결된 대출(만기 처리 안 된 것) 잔액 합 */
  loanBalance: number
  loanCount: number
  /** 순자산 = 현재 시세 − 대출 잔액 (음수 그대로) */
  equity: number
  /** LTV(%) = 대출 잔액 ÷ 현재 시세. 시세 0이면 null */
  ltv: number | null
  acq: AcquisitionCost
  /** 평가 손익 = 현재 시세 − 매입가 */
  gain: number
  gainPct: number | null
  annualPct: number | null
}

type LoanLike = Pick<Loan, 'houseId' | 'balance' | 'status'>

export function houseSummary(h: House, prices: PricePoint[], loans: LoanLike[], today: string): HouseSummary {
  const current = currentPrice(h, prices, today)
  const linked = loans.filter((l) => l.houseId === h.id && l.status !== '만기' && l.balance > 0)
  const loanBalance = linked.reduce((s, l) => s + l.balance, 0)
  return {
    house: h,
    current,
    staleDays: current.fallback ? null : Math.max(0, daysBetweenYmd(current.date, today)),
    loanBalance,
    loanCount: linked.length,
    equity: current.price - loanBalance,
    ltv: current.price > 0 ? (loanBalance / current.price) * 100 : null,
    acq: acquisitionCost(h),
    gain: current.price - h.purchasePrice,
    gainPct: h.purchasePrice > 0 ? (current.price / h.purchasePrice - 1) * 100 : null,
    annualPct: annualizedGrowth(h.purchasePrice, current.price, h.purchaseDate, current.date)
  }
}

// ── 대출(useLoans) → 상환 엔진 입력 ──

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const ym = (ymd: string) => { const m = YMD_RE.exec(ymd)!; return { y: +m[1], m: +m[2], d: +m[3] } }

/** date 이후(당일 제외) 첫 상환일 */
export function nextDueAfter(date: string, payDay: number): string {
  const { y, m } = ym(date)
  const thisMonth = `${y}-${String(m).padStart(2, '0')}-${String(Math.min(payDay, daysInMonth(y, m))).padStart(2, '0')}`
  return thisMonth > date ? thisMonth : addMonthsClamped(thisMonth, 1, payDay)
}

/** first ~ maturity 사이 상환 회차 수(양 끝 포함). 만기가 첫 상환일보다 앞서면 0 */
export function installmentsUntil(first: string, maturity: string): number {
  if (maturity < first) return 0
  const a = ym(first), b = ym(maturity)
  return (b.y * 12 + b.m) - (a.y * 12 + a.m) + 1
}

export interface LoanSchedulePlan {
  loan: AmortLoan
  /** fromStart = 실행일·최초 대출금부터 전체 일정, fromBalance = 현재 잔액부터 남은 일정 */
  mode: 'fromStart' | 'fromBalance'
  notes: string[]
}

const toMethod = (m: string): AmortMethod | null =>
  m === '원리금균등' || m === '리볼빙' ? '원리금균등' : m === '원금균등' ? '원금균등' : m === '만기일시상환' ? '만기일시상환' : null

/**
 * Loan을 상환 엔진 입력으로 바꾼다. 일정을 만들 수 없으면 null + 이유.
 * - 최초 대출금·실행일·만기일이 있으면 실행일부터 전체 일정(fromStart) — 과거 회차의 누적 원금·이자를 계산할 수 있다.
 * - 없으면 잔액 기준일(없으면 대출 메뉴 기준일)의 현재 잔액부터 남은 일정(fromBalance).
 */
export function loanToAmort(
  loan: Loan,
  baseDate: string,
  opts: Pick<HousingAssumptions, 'rounding' | 'interestRound'> = defaultAssumptions()
): LoanSchedulePlan | { error: string } {
  const method = toMethod(loan.repaymentMethod)
  if (!method) return { error: `상환 방식(${loan.repaymentMethod || '미지정'})으로는 일정을 계산할 수 없습니다` }
  if (!isDate(loan.maturityDate)) return { error: '만기일이 없어 일정을 계산할 수 없습니다' }
  const notes: string[] = []
  const common = { annualRate: Math.max(0, loan.rate || 0), method, rounding: opts.rounding, interestRound: opts.interestRound, interestBasis: loan.interestBasis ?? 'monthly' } as const

  if (nonNeg(loan.originalAmount) && loan.originalAmount > 0 && isDate(loan.startDate)) {
    const payDay = loan.payDay ?? ym(isDate(loan.firstPayDate) ? loan.firstPayDate : loan.startDate).d
    const first = isDate(loan.firstPayDate) ? loan.firstPayDate : nextDueAfter(loan.startDate, payDay)
    const termMonths = installmentsUntil(first, loan.maturityDate)
    if (termMonths <= 0) return { error: '만기일이 첫 상환일보다 앞서 있습니다' }
    return {
      mode: 'fromStart',
      notes,
      loan: { ...common, principal: loan.originalAmount, termMonths, startDate: loan.startDate, firstPayDate: first, payDay, graceMonths: loan.graceMonths ?? 0 }
    }
  }

  const asOf = isDate(loan.balanceAsOf) ? loan.balanceAsOf : baseDate
  if (!isDate(asOf)) return { error: '잔액 기준일이 없어 일정을 계산할 수 없습니다' }
  if (!(loan.balance > 0)) return { error: '잔액이 0입니다' }
  const payDay = loan.payDay ?? ym(loan.maturityDate).d
  const first = nextDueAfter(asOf, payDay)
  const termMonths = installmentsUntil(first, loan.maturityDate)
  if (termMonths <= 0) return { error: '만기일이 지났습니다 — 만기 연장을 기록하거나 대출 상태를 확인해 주세요' }
  notes.push('최초 대출 금액·실행일이 없어 현재 잔액부터 계산했습니다(지난 회차의 누적 원금·이자는 추정할 수 없음)')
  // 거치: 실행일이 있으면 남은 거치 회차만, 없으면 거치 없음으로 본다
  let grace = 0
  if ((loan.graceMonths ?? 0) > 0) {
    if (isDate(loan.startDate)) {
      const graceEnd = addMonthsClamped(loan.startDate, loan.graceMonths!, payDay)
      grace = Math.max(0, installmentsUntil(first, graceEnd))
    } else notes.push('실행일이 없어 거치 기간을 반영하지 못했습니다')
  }
  return {
    mode: 'fromBalance',
    notes,
    loan: {
      ...common, principal: loan.balance, termMonths, startDate: asOf, firstPayDate: first, payDay, graceMonths: grace,
      quotedPayment: method === '원리금균등' && loan.monthlyPayment > 0 && grace === 0 ? loan.monthlyPayment : null
    }
  }
}

/**
 * 한 대출의 이력·납부 기록을 상환 엔진 형식으로.
 * fromBalance 일정은 잔액 기준일부터 시작하므로, 그 날 이전 이벤트(이미 잔액·금리에 반영됨)와
 * 실제 납부 기록(회차 번호가 전체 일정 기준)은 넘기지 않는다.
 */
export function loanRecords(
  state: HousingState,
  loanId: string,
  plan: Pick<LoanSchedulePlan, 'mode' | 'loan'>,
  includePlanned = true
): { events: LoanEvent[]; amort: AmortEvent[]; actuals: LoanPayment[] } {
  const since = plan.mode === 'fromBalance' ? plan.loan.startDate ?? '' : ''
  const events = state.loanEvents
    .filter((e) => e.loanId === loanId && ENGINE_KINDS.has(e.kind) && (includePlanned || !e.planned) && e.date > since)
    .sort((a, b) => a.date.localeCompare(b.date))
  return {
    events,
    amort: events.map(toAmortEvent).filter((e): e is AmortEvent => e !== null),
    actuals: plan.mode === 'fromStart' ? state.payments.filter((p) => p.loanId === loanId) : []
  }
}

/** 상환 엔진에 재생하는 이력 종류(만기 연장·대환은 대출 정보 자체를 바꾼다) */
const ENGINE_KINDS = new Set<LoanEventKind>(['rateChange', 'additional', 'prepay', 'methodChange', 'graceEnd'])

export function toAmortEvent(e: LoanEvent): AmortEvent | null {
  switch (e.kind) {
    case 'rateChange': return { kind: 'rateChange', date: e.date, rate: e.rate }
    case 'additional': return { kind: 'additional', date: e.date, amount: e.amount }
    case 'prepay': return { kind: 'prepay', date: e.date, amount: e.amount, mode: e.mode, fee: e.fee, feePct: e.feePct }
    case 'methodChange': return { kind: 'methodChange', date: e.date, method: e.method }
    case 'graceEnd': return { kind: 'graceEnd', date: e.date }
    default: return null
  }
}

export interface ResolvedPlan {
  plan: LoanSchedulePlan
  events: LoanEvent[]
  amort: AmortEvent[]
  actuals: LoanPayment[]
}

/**
 * 대출 → 상환 엔진 입력 + 재생할 이력·실납부. 화면·시뮬레이션은 모두 이 함수로 일정을 만든다.
 * 금리·방식 변경을 기록하면 대출 메뉴의 현재 값도 새 값으로 바뀌므로, 재생 구간의 첫 변경 기록에 남긴
 * 이전 값(prevRate·prevMethod)으로 시작 조건을 되돌린다 — 처음부터 새 금리로 계산되는 일을 막는다.
 */
export function resolvePlan(
  loan: Loan,
  state: HousingState,
  baseDate: string,
  opts: Pick<HousingAssumptions, 'rounding' | 'interestRound'> = defaultAssumptions(),
  includePlanned = true
): ResolvedPlan | { error: string } {
  const plan = loanToAmort(loan, baseDate, opts)
  if ('error' in plan) return plan
  const rec = loanRecords(state, loan.id, plan, includePlanned)
  const firstRate = rec.events.find((e) => e.kind === 'rateChange')
  const firstMethod = rec.events.find((e) => e.kind === 'methodChange')
  const startLoan = { ...plan.loan }
  if (firstRate?.kind === 'rateChange' && firstRate.prevRate !== undefined && !firstRate.planned) startLoan.annualRate = firstRate.prevRate
  if (firstMethod?.kind === 'methodChange' && firstMethod.prevMethod && !firstMethod.planned) {
    const m = toMethod(firstMethod.prevMethod)
    if (m) startLoan.method = m
  }
  // 시작 조건을 되돌렸으면 은행 고지 월상환액(현재 조건 기준)은 쓰지 않는다
  if (startLoan.annualRate !== plan.loan.annualRate || startLoan.method !== plan.loan.method) startLoan.quotedPayment = null
  return { plan: { ...plan, loan: startLoan }, ...rec }
}
