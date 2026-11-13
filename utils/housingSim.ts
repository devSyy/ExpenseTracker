// 주택 가격 시뮬레이션 + 미래 자산 시뮬레이션 — 순수 함수(Vue 없음).
// 설계: docs/주택자산_주택담보대출_기능설계.md §4-6, §4-7, §6-5~6-8
//
// 원칙
//  - 모든 결과는 예상치(projected)다. 화면은 항상 가정 칩과 함께 보여 준다.
//  - 사용자가 넣지 않은 값(양도세·보유비용·지난 이자)은 0으로 계산하되 '미반영'으로 표시한다(missing).
//  - 대출 잔액은 상환 엔진 스케줄로 계산한다(실납부 기록·조건 변경 이력 포함).

import type { Loan } from '~/composables/useLoans'
import { addMonthsClamped, buildSchedule, prepayFee, type AmortEvent, type AmortResult } from './amortization'
import { resolvePlan, type HousingAssumptions, type HousingScenarios, type HousingState, type PriceSegment } from './housingData'

// ── 시세 ──

export const SCENARIO_KEYS = ['drop', 'conservative', 'neutral', 'optimistic', 'custom'] as const
export type ScenarioKey = (typeof SCENARIO_KEYS)[number]
export const SCENARIO_LABEL: Record<ScenarioKey, string> = { drop: '하락', conservative: '보수', neutral: '중립', optimistic: '낙관', custom: '직접 입력' }
export const EXTREME_RATE = 30
export const PRICE_PERIODS = [1, 3, 5, 10, 15, 20] as const

/** 연도(1부터)별 상승률(%) — 구간이 있으면 구간 값, 구간 사이·뒤의 빈 해는 직전 구간 값을 이어 쓴다 */
export interface RatePath {
  rateOf: (year: number) => number
  /** 구간이 비어 이어 쓴 해가 있는지(안내용) — years까지 검사 */
  filledYears: (years: number) => number[]
}

export function ratePath(baseRate: number, segments: PriceSegment[] = []): RatePath {
  const segs = [...segments].sort((a, b) => a.from - b.from)
  const rateOf = (y: number) => {
    if (!segs.length) return baseRate
    const hit = segs.find((s) => y >= s.from && y <= s.to)
    if (hit) return hit.rate
    const before = segs.filter((s) => s.to < y)
    return before.length ? before[before.length - 1].rate : baseRate
  }
  const filledYears = (years: number) => {
    if (!segs.length) return []
    const out: number[] = []
    for (let y = 1; y <= years; y++) if (!segs.some((s) => y >= s.from && y <= s.to)) out.push(y)
    return out
  }
  return { rateOf, filledYears }
}

/** 시나리오별 경로. 직접 입력은 구간이 있으면 구간, 없으면 직접 입력 상승률 */
export function scenarioPath(sc: HousingScenarios, key: ScenarioKey): RatePath {
  return key === 'custom' ? ratePath(sc.custom, sc.segments) : ratePath(sc[key])
}

/** m개월 뒤 시세 = P0 × Π(지난 해의 1+g) × (1+g_현재해)^(남은 개월/12) — 연 단위 복리, 해 안은 월 복리 보간 */
export function priceAfterMonths(p0: number, months: number, path: RatePath): number {
  let p = p0
  const full = Math.floor(months / 12)
  for (let y = 1; y <= full; y++) p *= 1 + path.rateOf(y) / 100
  const rest = months - full * 12
  if (rest > 0) p *= Math.pow(1 + path.rateOf(full + 1) / 100, rest / 12)
  return p
}

/** 구간 입력 검증 — 겹침·범위 */
export function segmentsError(segs: PriceSegment[]): string | null {
  const s = [...segs].sort((a, b) => a.from - b.from)
  for (const x of s) {
    if (!Number.isInteger(x.from) || !Number.isInteger(x.to) || x.from < 1 || x.to > 40 || x.to < x.from) return '구간은 1~40년 사이, 시작 ≤ 끝으로 입력해 주세요'
    if (!Number.isFinite(x.rate)) return '상승률을 입력해 주세요'
  }
  for (let i = 1; i < s.length; i++) if (s[i].from <= s[i - 1].to) return `${s[i - 1].from}~${s[i - 1].to}년 구간과 ${s[i].from}~${s[i].to}년 구간이 겹쳐요`
  return null
}

export function isExtremeRate(r: number): boolean {
  return r < -EXTREME_RATE || r > EXTREME_RATE
}

export interface PriceTableRow { key: ScenarioKey; label: string; rate: number | null; values: { years: number; price: number; change: number }[] }

/** 기간별 예상 시세 표 — 5개 시나리오 × 기간. change는 기준 시세 대비 */
export function priceTable(p0: number, sc: HousingScenarios, periods: readonly number[] = PRICE_PERIODS): PriceTableRow[] {
  return SCENARIO_KEYS.map((key) => {
    const path = scenarioPath(sc, key)
    return {
      key,
      label: SCENARIO_LABEL[key],
      rate: key === 'custom' && sc.segments.length ? null : sc[key],
      values: periods.map((years) => {
        const price = priceAfterMonths(p0, years * 12, path)
        return { years, price, change: price - p0 }
      })
    }
  })
}

// ── 대출 경로 ──

export interface LoanPath {
  loan: Loan
  result: AmortResult
  /** 오늘 시점 스케줄 잔액 */
  balanceToday: number
  error: string | null
  notes: string[]
  /** 실행일부터 계산했는지 — 아니면 지난 이자를 알 수 없다 */
  fromStart: boolean
  /**
   * 만기 처리(대환·완납)된 대출이면 그 날짜. 회차는 그 날까지만 남기고, 이후 잔액은 0으로 본다.
   * 실질 손익·지난 이자에는 들어가지만 앞으로의 상환·잔액에는 들어가지 않는다.
   */
  closedOn: string | null
}

/** date 시점 잔액 — 그 날짜까지의 마지막 회차 상환 후 잔액, 회차 전이면 시작 잔액 */
export function balanceAt(result: AmortResult, startBalance: number, date: string): number {
  let bal = startBalance
  for (const r of result.rows) {
    if (r.date > date) break
    bal = r.closing
  }
  return bal
}

/** 대출 경로의 date 시점 잔액 — 만기 처리된 대출은 그 날 이후 0 */
export function pathBalanceAt(p: LoanPath, date: string): number {
  if (p.error) return 0
  if (p.closedOn && date >= p.closedOn) return 0
  return balanceAt(p.result, p.result.rows[0]?.opening ?? 0, date)
}

/**
 * 주택에 연결된 대출 경로 — 상환 중인 대출 + 만기 처리된 대출(대환 전 대출 등, 지난 이자 집계용).
 * extra: 월 추가 상환을 적용할 대출과 금액.
 */
export function houseLoanPaths(
  loans: Loan[],
  houseId: string,
  state: HousingState,
  baseDate: string,
  today: string,
  opts?: Pick<HousingAssumptions, 'rounding' | 'interestRound'>,
  extra?: { loanId: string; amount: number } | null
): LoanPath[] {
  return loans
    .filter((l) => l.houseId === houseId && (l.status === '만기' || l.balance > 0))
    .map((l) => loanPath(l, state, baseDate, today, extra && extra.loanId === l.id ? extra.amount : 0, opts))
}

/**
 * 연결 대출 하나의 스케줄. extraMonthly > 0이면 오늘 이후 매 회차 직후 그 금액을 중도상환(기간 단축)한다.
 * 중도상환수수료는 대출의 수수료율·면제일이 있을 때만 반영한다.
 */
export function loanPath(
  loan: Loan,
  state: HousingState,
  baseDate: string,
  today: string,
  extraMonthly = 0,
  opts?: Pick<HousingAssumptions, 'rounding' | 'interestRound'>
): LoanPath {
  const failed = (error: string): LoanPath => ({ loan, result: buildSchedule({ principal: 0, annualRate: 0, method: '원리금균등', termMonths: 0 }), balanceToday: 0, error, notes: [], fromStart: false, closedOn: null })
  // 만기 처리된 대출: 대환 기록일(없으면 잔액 기준일)까지만 — 실행일부터 계산할 수 있을 때만 의미가 있다
  if (loan.status === '만기') {
    const closedOn = state.loanEvents.find((e) => e.loanId === loan.id && e.kind === 'refinance')?.date ?? loan.balanceAsOf ?? null
    if (!closedOn) return failed('만기 처리일을 알 수 없어 지난 이자에서 뺐어요')
    const rp = resolvePlan({ ...loan, balance: 0 }, state, baseDate, opts)
    if ('error' in rp || rp.plan.mode !== 'fromStart') return failed('최초 대출 금액·실행일이 없어 지난 이자를 알 수 없어요')
    const full = buildSchedule(rp.plan.loan, rp.amort, rp.actuals)
    const rows = full.rows.filter((r) => r.date <= closedOn)
    const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((s, r) => s + f(r), 0)
    const result: AmortResult = {
      ...full, rows,
      totalPrincipal: sum((r) => r.principal), totalInterest: sum((r) => r.interest), totalExtra: sum((r) => r.extra), totalFee: sum((r) => r.fee),
      totalPaid: sum((r) => r.principal + r.interest + r.extra + r.fee), months: rows.length, lastDate: rows[rows.length - 1]?.date ?? ''
    }
    return { loan, result, balanceToday: 0, error: null, notes: [], fromStart: true, closedOn }
  }
  const rp = resolvePlan(loan, state, baseDate, opts)
  if ('error' in rp) return failed(rp.error)
  const { plan, amort: events, actuals } = rp
  const notes = [...plan.notes]
  let all: AmortEvent[] = events
  if (extraMonthly > 0) {
    const base = buildSchedule(plan.loan, events, actuals)
    const future = base.rows.filter((r) => r.date > today)
    const waiver = loan.prepayFeeUntil ?? ''
    if ((loan.prepayFeePct ?? 0) > 0 && !waiver) notes.push('중도상환수수료 면제일이 없어 추가 상환 수수료를 반영하지 않았어요')
    const extra: AmortEvent[] = future.map((r) => ({
      kind: 'prepay', seq: r.seq, amount: extraMonthly, mode: 'shorten',
      fee: Math.round(prepayFee({ amount: extraMonthly, feePct: loan.prepayFeePct ?? 0, date: r.date, startDate: loan.startDate ?? '', waiverUntil: waiver, sliding: loan.prepayFeeSliding }))
    }))
    all = [...events, ...extra]
  }
  const result = buildSchedule(plan.loan, all, actuals)
  return {
    loan, result, error: null, notes,
    balanceToday: balanceAt(result, plan.loan.principal, today),
    fromStart: plan.mode === 'fromStart',
    closedOn: null
  }
}

/** (from, to] 사이 회차의 합 */
function sumRows(r: AmortResult, from: string, to: string) {
  let principal = 0, interest = 0, extra = 0, fee = 0
  for (const x of r.rows) {
    if (x.date <= from || x.date > to) continue
    principal += x.principal; interest += x.interest; extra += x.extra; fee += x.fee
  }
  return { principal, interest, extra, fee }
}

// ── 미래 자산 시뮬레이션 ──

export interface FutureInput {
  /** 기준(오늘) 시세 */
  price0: number
  path: RatePath
  /** 예측 기간(년, 1~40) */
  years: number
  /** 매도 비용률(%) — 금액을 직접 넣으면 그 값 우선 */
  sellCostPct: number
  sellCostAmount: number | null
  /** 예상 양도세(원). null = 미입력(0으로 계산, 미반영 표시) */
  capitalGainsTax: number | null
  /** 앞으로 연간 보유비용(원). null = 미입력 */
  holdingCostYear: number | null
  /** 지금까지 실제 보유비용 합(기록) */
  pastHoldingCost: number
  /** 실제 취득원가 */
  acqTotal: number
}

export interface FuturePoint {
  month: number
  date: string
  price: number
  balance: number
  equity: number
}

export interface FutureResult {
  horizon: string
  price: number
  balance: number
  balanceToday: number
  /** 오늘~T 원금 상환(정기 + 추가) / 이자 / 수수료 */
  principalRepaid: number
  extraRepaid: number
  interestPaid: number
  feesPaid: number
  equity: number
  sellCost: number
  tax: number
  /** 매도 후 확보 금액 = 시세 − 잔액 − 매도비용 − 양도세 */
  netCash: number
  /** 실질 손익(매입~T) = (시세 − 매도비용 − 양도세) − 취득원가 − Σ이자 − Σ보유비용 − Σ수수료 */
  realPL: number
  realPLParts: { netSale: number; acq: number; interest: number; holding: number; fees: number }
  /** 월별 경로(0 = 오늘) */
  series: FuturePoint[]
  /** 손익분기: 실질 손익이 처음 0 이상이 되는 오늘 기준 개월 수(0 = 이미 이익), 40년 안에 없으면 null */
  breakEvenMonth: number | null
  /** 손익분기 뒤 다시 손실로 돌아가는 시점이 있는지(하락 시나리오) */
  relapse: boolean
  missing: string[]
}

export const MAX_SIM_YEARS = 40

/** 오늘부터 years년 뒤까지 월별 계산. 손익분기 탐색은 40년까지 */
export function simulateFuture(paths: LoanPath[], input: FutureInput, today: string): FutureResult {
  const years = Math.max(1, Math.min(MAX_SIM_YEARS, Math.round(input.years)))
  const okPaths = paths.filter((p) => !p.error)
  const balanceToday = okPaths.reduce((s, p) => s + p.balanceToday, 0)
  const horizonMonths = MAX_SIM_YEARS * 12
  const sellCostOf = (price: number) => (input.sellCostAmount !== null ? input.sellCostAmount : price * (input.sellCostPct / 100))
  const tax = input.capitalGainsTax ?? 0
  const holdYear = input.holdingCostYear ?? 0

  // 지난 이자·수수료(매입~오늘): 실행일부터 계산하는 대출만 알 수 있다
  let pastInterest = 0, pastFees = 0
  for (const p of okPaths) {
    if (!p.fromStart) continue
    const s = sumRows(p.result, '0000-00-00', today)
    pastInterest += s.interest
    pastFees += s.fee
  }

  const series: FuturePoint[] = []
  let breakEvenMonth: number | null = null
  let relapse = false
  let cumInterest = 0, cumFees = 0
  let prevDate = today
  for (let m = 0; m <= horizonMonths; m++) {
    const date = m === 0 ? today : addMonthsClamped(today, m)
    if (m > 0) {
      for (const p of okPaths) {
        const s = sumRows(p.result, prevDate, date)
        cumInterest += s.interest
        cumFees += s.fee
      }
    }
    prevDate = date
    const price = priceAfterMonths(input.price0, m, input.path)
    const balance = okPaths.reduce((s, p) => s + pathBalanceAt(p, date), 0)
    const pl = price - sellCostOf(price) - tax - input.acqTotal - (pastInterest + cumInterest) - (input.pastHoldingCost + holdYear * (m / 12)) - (pastFees + cumFees)
    if (breakEvenMonth === null && pl >= 0) breakEvenMonth = m
    else if (breakEvenMonth !== null && pl < 0) relapse = true
    if (m <= years * 12) series.push({ month: m, date, price, balance, equity: price - balance })
  }

  const T = series[series.length - 1]
  let principalRepaid = 0, extraRepaid = 0, interestPaid = 0, feesPaid = 0
  for (const p of okPaths) {
    const s = sumRows(p.result, today, T.date)
    principalRepaid += s.principal + s.extra
    extraRepaid += s.extra
    interestPaid += s.interest
    feesPaid += s.fee
  }
  const sellCost = sellCostOf(T.price)
  const netSale = T.price - sellCost - tax
  const holding = input.pastHoldingCost + holdYear * years
  const interestAll = pastInterest + interestPaid
  const feesAll = pastFees + feesPaid

  const missing: string[] = []
  if (input.capitalGainsTax === null) missing.push('양도세 미반영')
  if (input.holdingCostYear === null) missing.push('보유비용 미입력')
  if (okPaths.some((p) => !p.fromStart) || paths.some((p) => p.error && p.loan.status === '만기')) missing.push('지난 이자 일부 미포함(최초 대출 금액·실행일 없음)')

  return {
    horizon: T.date,
    price: T.price,
    balance: T.balance,
    balanceToday,
    principalRepaid, extraRepaid, interestPaid, feesPaid,
    equity: T.equity,
    sellCost,
    tax,
    netCash: T.price - T.balance - sellCost - tax,
    realPL: netSale - input.acqTotal - interestAll - holding - feesAll,
    realPLParts: { netSale, acq: input.acqTotal, interest: interestAll, holding, fees: feesAll },
    series,
    breakEvenMonth,
    relapse,
    missing
  }
}

/** 최근 12개월(오늘 포함) 보유비용 기록 합 — 없으면 null(미입력) */
export function recentHoldingCost(state: HousingState, houseId: string, today: string): number | null {
  const from = addMonthsClamped(today, -12)
  const list = state.costs.filter((c) => c.houseId === houseId && c.date > from && c.date <= today)
  return list.length ? list.reduce((s, c) => s + c.amount, 0) : null
}

export function pastHoldingCost(state: HousingState, houseId: string, today: string): number {
  return state.costs.filter((c) => c.houseId === houseId && c.date <= today).reduce((s, c) => s + c.amount, 0)
}
