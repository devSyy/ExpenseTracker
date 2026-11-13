// 주택 자산 대시보드(overview) 계산 — 순수 함수(Vue 없음). 설계: docs/주택자산_주택담보대출_기능설계.md §4-14, §7
//
// 오늘까지는 실제 값(시세 이력·실납부/스케줄), 오늘 이후는 예상 값으로 나눠 돌려준다(그래프에서 실선/점선).
// 현재 대출 잔액·순자산 카드는 대출 메뉴에 입력한 잔액(actual)을 쓴다 — 주택 탭·대출 탭과 같은 숫자.

import type { Loan } from '~/composables/useLoans'
import { addMonthsClamped, daysInMonth } from './amortization'
import { currentPrice, type HouseSummary, type HousingState, type PricePoint } from './housingData'
import { balanceAt, houseLoanPaths, scenarioPath, simulateFuture, pastHoldingCost, recentHoldingCost, type LoanPath } from './housingSim'

export interface OverviewInput {
  summaries: HouseSummary[]
  state: HousingState
  loans: Loan[]
  baseDate: string
  today: string
  /** 예측 기간(년) */
  years: number
}

export interface MonthBucket { ym: string; principal: number; interest: number; extra: number; fee: number; holding: number }
export interface YearBucket { year: number; principal: number; interest: number; projected: boolean }

export interface Overview {
  houseCount: number
  price: number
  purchase: number
  acqTotal: number
  acqMissing: boolean
  /** 시세 미입력(매입가 대체) 주택 수 · 180일 넘은 시세 주택 수 */
  fallbackCount: number
  staleCount: number
  oldestPriceDate: string | null
  loanCount: number
  balance: number
  weightedRate: number | null
  equity: number
  /** 시세 상승분 = 시세 − 매입가 */
  priceGain: number
  /** 갚은 원금 = Σ(최초 대출금 − 잔액). 최초 대출금이 없는 대출이 있으면 null */
  principalRepaid: number | null
  /** 이번 달 상환(스케줄 회차 기준) */
  thisMonth: { principal: number; interest: number; total: number; count: number }
  /** 지금까지 낸 이자: 실납부 기록 / 스케줄 추정. 실행일 없는 대출이 있으면 partial */
  interestPaid: { actual: number; estimated: number; partial: boolean }
  /** 오늘 팔면 확보 금액(매도비용 반영, 양도세 미반영) */
  cashIfSoldToday: number
  /** years년 뒤(중립 시나리오) */
  future: { horizon: string; equity: number; netCash: number; missing: string[] }
  /** 그래프 1·4: 월별 타임라인 */
  timeline: {
    labels: string[]
    todayIndex: number
    priceActual: number[]
    priceProjected: number[]
    balanceActual: number[]
    balanceProjected: number[]
    equity: number[]
    equityLow: number[]
    equityHigh: number[]
  }
  /** 그래프 2: 연도별 원금·이자 */
  years: YearBucket[]
  /** 그래프 7: 앞으로 12개월 월별 현금흐름(예상) */
  next12: MonthBucket[]
  /** 계산에서 빠진 대출(일정 계산 불가) */
  loanErrors: string[]
}

const ym = (d: string) => d.slice(0, 7)
/** 'YYYY-MM'의 말일 'YYYY-MM-DD' */
const lastDay = (ymStr: string) => `${ymStr}-${String(daysInMonth(+ymStr.slice(0, 4), +ymStr.slice(5, 7))).padStart(2, '0')}`

export function buildOverview(inp: OverviewInput): Overview {
  const { summaries, state, today } = inp
  const held = summaries.filter((s) => !s.house.soldAt)
  const ids = new Set(held.map((s) => s.house.id))
  const linked = inp.loans.filter((l) => l.houseId && ids.has(l.houseId) && l.status !== '만기' && l.balance > 0)
  const opts = state.assumptions
  // 일정 계산은 만기 처리된(대환 전) 대출도 포함 — 지난 이자·실질 손익에 들어간다. 잔액 카드는 linked(입력 잔액) 기준
  const paths: LoanPath[] = held.flatMap((s) => houseLoanPaths(inp.loans, s.house.id, state, inp.baseDate, today, opts))
  const ok = paths.filter((p) => !p.error)

  const price = held.reduce((s, x) => s + x.current.price, 0)
  const purchase = held.reduce((s, x) => s + x.house.purchasePrice, 0)
  const balance = linked.reduce((s, l) => s + l.balance, 0)
  const priceDates = held.filter((x) => !x.current.fallback).map((x) => x.current.date).sort()

  const originals = linked.map((l) => l.originalAmount ?? null)
  const principalRepaid = originals.every((o): o is number => typeof o === 'number' && o > 0)
    ? linked.reduce((s, l) => s + Math.max(0, (l.originalAmount ?? 0) - l.balance), 0)
    : null

  // 이번 달 회차
  const thisYm = ym(today)
  const thisMonth = { principal: 0, interest: 0, total: 0, count: 0 }
  for (const p of ok) for (const r of p.result.rows) {
    if (ym(r.date) !== thisYm) continue
    thisMonth.principal += r.principal
    thisMonth.interest += r.interest
    thisMonth.total += r.payment
    thisMonth.count++
  }

  // 지금까지 낸 이자
  const interestPaid = { actual: 0, estimated: 0, partial: ok.some((p) => !p.fromStart) || paths.some((p) => p.error) }
  for (const p of ok) {
    if (!p.fromStart) continue
    for (const r of p.result.rows) {
      if (r.date > today) break
      if (r.status === 'paid') interestPaid.actual += r.interest
      else interestPaid.estimated += r.interest
    }
  }

  const sellPct = opts.sellCostPct / 100
  const cashIfSoldToday = price * (1 - sellPct) - balance

  // ── 미래(중립·하락·낙관) — 주택별로 계산해 더한다 ──
  const years = Math.max(1, Math.min(40, Math.round(inp.years)))
  const sims = (key: 'neutral' | 'drop' | 'optimistic') => held.map((s) => simulateFuture(
    paths.filter((p) => p.loan.houseId === s.house.id),
    {
      price0: s.current.price, path: scenarioPath(state.scenarios, key), years,
      sellCostPct: opts.sellCostPct, sellCostAmount: null, capitalGainsTax: null,
      holdingCostYear: recentHoldingCost(state, s.house.id, today),
      pastHoldingCost: pastHoldingCost(state, s.house.id, today), acqTotal: s.acq.total
    },
    today
  ))
  const mid = sims('neutral'), low = sims('drop'), high = sims('optimistic')
  const sumAt = (list: typeof mid, m: number, f: (x: (typeof mid)[number]['series'][number]) => number) =>
    list.reduce((s, r) => s + (r.series[m] ? f(r.series[m]) : 0), 0)
  const future = {
    horizon: addMonthsClamped(today, years * 12),
    equity: mid.reduce((s, r) => s + r.equity, 0),
    netCash: mid.reduce((s, r) => s + r.netCash, 0),
    missing: [...new Set(mid.flatMap((r) => r.missing))]
  }

  // ── 타임라인: 가장 이른 매입월 ~ 오늘+years ──
  const firstYm = held.length ? held.map((s) => ym(s.house.purchaseDate)).sort()[0] : thisYm
  const labels: string[] = []
  const priceActual: number[] = [], priceProjected: number[] = []
  const balanceActual: number[] = [], balanceProjected: number[] = []
  const equity: number[] = [], equityLow: number[] = [], equityHigh: number[] = []
  let todayIndex = 0
  const endYm = ym(future.horizon)
  for (let cur = firstYm, i = 0; cur <= endYm && i < 900; cur = ym(addMonthsClamped(`${cur}-01`, 1)), i++) {
    labels.push(cur)
    const isPastOrNow = cur <= thisYm
    if (cur === thisYm) todayIndex = i
    if (isPastOrNow) {
      // 그 달 말(이번 달은 오늘)까지의 시세 이력·스케줄 잔액
      const at = cur === thisYm ? today : lastDay(cur)
      priceActual.push(held.reduce((s, x) => s + (x.house.purchaseDate <= at ? priceOn(x, state.prices, at) : 0), 0))
      balanceActual.push(ok.reduce((s, p) => s + pastBalance(p, at, p.loan.balanceAsOf || inp.baseDate), 0))
    } else {
      priceActual.push(NaN)
      balanceActual.push(NaN)
    }
    if (cur >= thisYm) {
      const m = monthsBetween(thisYm, cur)
      priceProjected.push(sumAt(mid, m, (x) => x.price))
      balanceProjected.push(sumAt(mid, m, (x) => x.balance))
      equity.push(sumAt(mid, m, (x) => x.equity))
      equityLow.push(sumAt(low, m, (x) => x.equity))
      equityHigh.push(sumAt(high, m, (x) => x.equity))
    } else {
      priceProjected.push(NaN)
      balanceProjected.push(NaN)
      const e = priceActual[i] - balanceActual[i]
      equity.push(Number.isFinite(e) ? e : NaN)
      equityLow.push(NaN)
      equityHigh.push(NaN)
    }
  }

  // ── 연도별 원금·이자 ──
  const yMap = new Map<number, YearBucket>()
  for (const p of ok) for (const r of p.result.rows) {
    const y = +r.date.slice(0, 4)
    const b = yMap.get(y) ?? { year: y, principal: 0, interest: 0, projected: false }
    b.principal += r.principal + r.extra
    b.interest += r.interest
    if (r.date > today) b.projected = true
    yMap.set(y, b)
  }

  // ── 앞으로 12개월 ──
  const monthlyHolding = held.reduce((s, x) => s + (recentHoldingCost(state, x.house.id, today) ?? 0), 0) / 12
  const next12: MonthBucket[] = []
  for (let k = 1; k <= 12; k++) {
    const key = ym(addMonthsClamped(`${thisYm}-01`, k))
    const b: MonthBucket = { ym: key, principal: 0, interest: 0, extra: 0, fee: 0, holding: monthlyHolding }
    for (const p of ok) for (const r of p.result.rows) {
      if (ym(r.date) !== key) continue
      b.principal += r.principal; b.interest += r.interest; b.extra += r.extra; b.fee += r.fee
    }
    next12.push(b)
  }

  return {
    houseCount: held.length,
    price, purchase,
    acqTotal: held.reduce((s, x) => s + x.acq.total, 0),
    acqMissing: held.some((x) => x.acq.missing.length > 0),
    fallbackCount: held.filter((x) => x.current.fallback).length,
    staleCount: held.filter((x) => x.staleDays !== null && x.staleDays > 180).length,
    oldestPriceDate: priceDates[0] ?? null,
    loanCount: linked.length,
    balance,
    weightedRate: balance > 0 ? linked.reduce((s, l) => s + l.balance * l.rate, 0) / balance : null,
    equity: price - balance,
    priceGain: price - purchase,
    principalRepaid,
    thisMonth,
    interestPaid,
    cashIfSoldToday,
    future,
    timeline: { labels, todayIndex, priceActual, priceProjected, balanceActual, balanceProjected, equity, equityLow, equityHigh },
    years: [...yMap.values()].sort((a, b) => a.year - b.year),
    next12,
    loanErrors: paths.filter((p) => p.error && p.loan.status !== '만기').map((p) => `${p.loan.product || p.loan.institution}: ${p.error}`)
  }
}

function priceOn(s: HouseSummary, prices: PricePoint[], at: string): number {
  return currentPrice(s.house, prices, at).price
}

/**
 * 과거 시점 잔액. 실행일부터 계산하는 대출은 스케줄 잔액(실행 전이면 0).
 * 잔액부터 계산하는 대출은 잔액 기준일 전을 알 수 없어 NaN(그래프에서 빈 구간).
 */
function pastBalance(p: LoanPath, at: string, asOf: string): number {
  if (p.closedOn && at >= p.closedOn) return 0
  const start = p.result.rows[0]?.opening ?? 0
  if (p.fromStart) return at < (p.loan.startDate ?? '') ? 0 : balanceAt(p.result, start, at)
  return at < asOf ? NaN : balanceAt(p.result, start, at)
}

function monthsBetween(a: string, b: string): number {
  return (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5, 7) - +a.slice(5, 7))
}

