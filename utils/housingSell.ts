// 주택 매도 손익 · 손익분기점 — 순수 함수. 설계: docs/주택자산_주택담보대출_기능설계.md §4-11, §4-12, §6-6, §6-7, 그래프 6
//
// ① 매도 후 확보 금액 = 매도가 − 매도 시점 대출 잔액 − 매도 비용 − 양도세 − 기타 비용  ("은행에 대출 갚고 통장에 남는 돈")
// ② 실질 손익      = (매도가 − 매도 비용 − 양도세 − 기타) − 취득원가 − Σ이자 − Σ보유비용 − Σ수수료
//                  = ① − 내가 넣은 돈           ("처음부터 이 집에 쓴 돈을 다 빼고 남는 이익")
//   대출 원금 상환은 '내가 넣은 돈'에 들어가지만 그만큼 매도 시점 잔액이 줄어 ①이 커지므로 이중 계산이 아니다.
// 시세는 오늘까지는 시세 이력(계단), 이후는 오늘 시세에서 시나리오 상승률로 예측한다.

import { addMonthsClamped, daysBetweenYmd } from './amortization'
import { currentPrice, type HouseSummary, type HousingState } from './housingData'
import { pathBalanceAt, priceAfterMonths, type LoanPath, type RatePath } from './housingSim'

export interface SellContext {
  summary: HouseSummary
  /** 이 주택에 연결된 대출 경로(houseLoanPaths — 만기 처리된 대출 포함) */
  paths: LoanPath[]
  state: HousingState
  today: string
  /** 오늘 이후 시세 경로 */
  path: RatePath
  sellCostPct: number
  /** 금액으로 직접 넣은 매도 비용(우선) */
  sellCostAmount: number | null
  /** null = 미입력(0으로 계산, 미반영 표시) */
  tax: number | null
  otherCost: number
  /** 앞으로 연 보유비용(null = 미입력) */
  holdingYear: number | null
}

export interface SellPoint {
  date: string
  /** 매입일부터 보유 개월 */
  heldMonths: number
  price: number
  projectedPrice: boolean
  balance: number
  sellCost: number
  tax: number
  otherCost: number
  /** ① */
  netCash: number
  interest: number
  /** 그중 실납부 기록 / 스케줄 추정(오늘 이전) / 예상(오늘 이후) */
  interestActual: number
  interestEstimated: number
  interestProjected: number
  holding: number
  fees: number
  /** ② */
  realPL: number
  /** 내가 넣은 돈 = ① − ② */
  invested: number
  /** 단순 수익률(%) = ② ÷ 내가 넣은 돈 */
  simpleReturn: number | null
  /** 손익분기 필요 매도가 */
  requiredPrice: number
}

const monthsBetween = (a: string, b: string) => (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5, 7) - +a.slice(5, 7)) - (+b.slice(8, 10) < +a.slice(8, 10) ? 1 : 0)

/** date 시점에 팔았을 때. salePrice를 주면 그 값으로(직접 입력), 없으면 이력/예측 시세 */
export function sellAt(ctx: SellContext, date: string, salePrice?: number | null, balanceOverride?: number | null): SellPoint {
  const { summary: s, state, today } = ctx
  const h = s.house
  const future = date > today
  // 오늘 이후는 오늘 시세에서 경과 개월(일 단위 환산)만큼 복리 예측, 이전은 그 날까지의 시세 이력
  // 꽉 찬 개월 + 남은 일수(한 달 30.4375일 환산) — 정확히 N년 뒤면 N×12개월이라 시뮬레이션 탭과 같은 값
  const wholeMonths = future ? Math.max(0, monthsBetween(today, date)) : 0
  const futureMonths = future ? wholeMonths + daysBetweenYmd(addMonthsClamped(today, wholeMonths), date) / 30.4375 : 0
  const price = salePrice ?? (future
    ? priceAfterMonths(s.current.price, futureMonths, ctx.path)
    : currentPrice(h, state.prices, date).price)
  let interestActual = 0, interestEstimated = 0, interestProjected = 0, fees = 0
  for (const p of ctx.paths) {
    if (p.error) continue
    for (const r of p.result.rows) {
      if (r.date > date) break
      // 실행일부터 계산하지 않는 대출은 잔액 기준일 이전 이자를 알 수 없다(행이 없음)
      if (r.date > today) interestProjected += r.interest
      else if (r.status === 'paid') interestActual += r.interest
      else interestEstimated += r.interest
      fees += r.fee
    }
  }
  const balance = balanceOverride ?? ctx.paths.reduce((sum, p) => sum + pathBalanceAt(p, date), 0)
  const cutoff = date < today ? date : today
  const pastHolding = state.costs.filter((c) => c.houseId === h.id && c.date <= cutoff).reduce((x, c) => x + c.amount, 0)
  const futureYears = futureMonths / 12
  const holding = pastHolding + (ctx.holdingYear ?? 0) * futureYears
  const sellCost = ctx.sellCostAmount ?? price * (ctx.sellCostPct / 100)
  const tax = ctx.tax ?? 0
  const netCash = price - balance - sellCost - tax - ctx.otherCost
  const interest = interestActual + interestEstimated + interestProjected
  const realPL = price - sellCost - tax - ctx.otherCost - s.acq.total - interest - holding - fees
  const invested = netCash - realPL
  const pct = ctx.sellCostAmount !== null ? 0 : ctx.sellCostPct / 100
  const fixedSell = ctx.sellCostAmount ?? 0
  return {
    date, heldMonths: monthsBetween(h.purchaseDate, date), price, projectedPrice: salePrice == null && future,
    balance, sellCost, tax, otherCost: ctx.otherCost, netCash,
    interest, interestActual, interestEstimated, interestProjected, holding, fees,
    realPL, invested, simpleReturn: invested > 0 ? (realPL / invested) * 100 : null,
    requiredPrice: (s.acq.total + interest + holding + fees + tax + ctx.otherCost + fixedSell) / (1 - pct)
  }
}

export interface BreakEven {
  /** 실질 손익이 처음 0 이상이 되는 날(매입일부터 월 단위). 40년 안에 없으면 null */
  date: string | null
  heldMonths: number | null
  /** 그 뒤 다시 손실로 돌아가는 구간이 있는지 */
  relapse: boolean
}

/** 매입일부터 매달 확인(최대 40년). 오늘 이전 달도 포함 — 이미 넘었으면 과거 날짜가 나온다 */
export function breakEven(ctx: SellContext): BreakEven {
  const start = ctx.summary.house.purchaseDate
  let found: string | null = null, held: number | null = null, relapse = false
  for (let m = 1; m <= 480; m++) {
    const d = addMonthsClamped(start, m)
    const pl = sellAt(ctx, d).realPL
    if (found === null && pl >= 0) { found = d; held = m }
    else if (found !== null && pl < 0) { relapse = true; break }
  }
  return { date: found, heldMonths: held, relapse }
}

export interface HoldingRow extends SellPoint {
  years: number
  /** 필요 연평균 상승률(%) — 오늘 시세 기준(미래 시점만) / 매입가 기준 */
  needFromNow: number | null
  needFromPurchase: number | null
}

/** 보유 기간별(매입일부터 1~maxYears년) 예상 손익 표 — 그래프 6 */
export function holdingTable(ctx: SellContext, maxYears = 20): HoldingRow[] {
  const s = ctx.summary
  const out: HoldingRow[] = []
  for (let y = 1; y <= maxYears; y++) {
    const d = addMonthsClamped(s.house.purchaseDate, y * 12)
    const p = sellAt(ctx, d)
    const monthsLeft = monthsBetween(ctx.today, d)
    out.push({
      ...p, years: y,
      needFromNow: d > ctx.today && monthsLeft > 0 && s.current.price > 0 ? (Math.pow(p.requiredPrice / s.current.price, 12 / monthsLeft) - 1) * 100 : null,
      needFromPurchase: s.house.purchasePrice > 0 ? (Math.pow(p.requiredPrice / s.house.purchasePrice, 1 / y) - 1) * 100 : null
    })
  }
  return out
}

export const TAX_NOTICE = '양도소득세는 보유·거주 기간, 주택 수, 조정대상지역 여부 등에 따라 크게 달라집니다. 이 값은 직접 입력한 참고용 추정치이며, 정확한 세액은 세무 전문가나 홈택스 모의계산으로 확인하세요.'
