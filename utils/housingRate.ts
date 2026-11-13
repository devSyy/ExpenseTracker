// 금리 변동 시뮬레이션 — 순수 함수. 설계: docs/주택자산_주택담보대출_기능설계.md §4-8
//
// 적용 시점 잔액·남은 회차로 다시 계산한다(엔진의 rateChange 이벤트). 이미 낸 이자는 비교하지 않고
// 적용 시점 이후(남은 기간)만 비교한다. 기록된 이력·계획은 그대로 재생한 위에 가정 금리 변경을 더한다.

import type { Loan } from '~/composables/useLoans'
import { buildSchedule, type AmortEvent, type AmortResult } from './amortization'
import { resolvePlan, type HousingAssumptions, type HousingState } from './housingData'

export interface RateCase {
  key: string
  label: string
  /** 적용 금리(%, 0 미만은 0으로) */
  rate: number
  /** 음수를 0으로 고정했는지 */
  floored: boolean
  payment: number | null
  paymentDiff: number | null
  remainingInterest: number
  remainingTotal: number
  interestDiff: number
  lastDate: string
}

export interface RateSimResult {
  applyDate: string
  currentRate: number
  cases: RateCase[]
  error: string | null
}

/** 기본 적용 시점: 혼합금리면 고정 종료일(오늘 이후일 때), 아니면 다음 상환 회차 */
export function defaultApplyDate(loan: Loan, state: HousingState, baseDate: string, today: string, opts?: Pick<HousingAssumptions, 'rounding' | 'interestRound'>): string {
  if (loan.rateType === '혼합' && loan.fixedUntil && loan.fixedUntil > today) return loan.fixedUntil
  const rp = resolvePlan(loan, state, baseDate, opts)
  if ('error' in rp) return today
  const res = buildSchedule(rp.plan.loan, rp.amort, rp.actuals)
  return res.rows.find((r) => r.date > today)?.date ?? today
}

/** 적용 시점의 금리(재생 결과) — '현재' 조건의 기준 금리 */
function rateAt(res: AmortResult, date: string, fallback: number): number {
  return res.rows.find((r) => r.date >= date)?.rate ?? fallback
}

function measure(res: AmortResult, from: string) {
  const rows = res.rows.filter((r) => r.date >= from)
  const first = rows.find((r) => !r.grace) ?? rows[0]
  return {
    payment: first ? first.payment : null,
    remainingInterest: rows.reduce((s, r) => s + r.interest, 0),
    remainingTotal: rows.reduce((s, r) => s + r.payment + r.extra + r.fee, 0),
    lastDate: res.lastDate
  }
}

/**
 * deltas: 현재 금리 대비 %p 변화(예: [-1, 1, 2]), customs: 직접 입력 금리(%)
 */
export function simulateRates(
  loan: Loan,
  state: HousingState,
  baseDate: string,
  applyDate: string,
  deltas: number[],
  customs: number[],
  opts?: Pick<HousingAssumptions, 'rounding' | 'interestRound'>
): RateSimResult {
  const rp = resolvePlan(loan, state, baseDate, opts)
  if ('error' in rp) return { applyDate, currentRate: loan.rate, cases: [], error: rp.error }
  const base = buildSchedule(rp.plan.loan, rp.amort, rp.actuals)
  const currentRate = rateAt(base, applyDate, loan.rate)
  const cur = measure(base, applyDate)
  const caseOf = (key: string, label: string, raw: number): RateCase => {
    const rate = Math.max(0, Math.round(raw * 1000) / 1000)
    const ev: AmortEvent = { kind: 'rateChange', date: applyDate, rate }
    const m = key === 'current' ? cur : measure(buildSchedule(rp.plan.loan, [...rp.amort, ev], rp.actuals), applyDate)
    return {
      key, label, rate, floored: raw < 0,
      payment: m.payment,
      paymentDiff: m.payment !== null && cur.payment !== null ? m.payment - cur.payment : null,
      remainingInterest: m.remainingInterest,
      remainingTotal: m.remainingTotal,
      interestDiff: m.remainingInterest - cur.remainingInterest,
      lastDate: m.lastDate
    }
  }
  const cases = [
    caseOf('current', '현재', currentRate),
    ...deltas.map((d) => caseOf(`d${d}`, `${d > 0 ? '+' : ''}${d}%p`, currentRate + d)),
    ...customs.map((c, i) => caseOf(`c${i}`, `직접 ${c}%`, c))
  ]
  return { applyDate, currentRate, cases, error: null }
}

/** 대시보드 위험 문구용: 변동(또는 고정 끝난 혼합) 금리 대출의 '금리 +1%p 시 월 상환액 증가' 합 */
export function rateRiskPlusOne(loans: Loan[], state: HousingState, baseDate: string, today: string, opts?: Pick<HousingAssumptions, 'rounding' | 'interestRound'>): { count: number; monthlyIncrease: number } {
  let count = 0, monthlyIncrease = 0
  for (const l of loans) {
    const floating = l.rateType === '변동' || (l.rateType === '혼합' && (!l.fixedUntil || l.fixedUntil <= today))
    if (!floating || l.status === '만기' || !(l.balance > 0)) continue
    const apply = defaultApplyDate(l, state, baseDate, today, opts)
    const r = simulateRates(l, state, baseDate, apply, [1], [], opts)
    const plus = r.cases.find((c) => c.key === 'd1')
    if (plus?.paymentDiff == null) continue
    count++
    monthlyIncrease += plus.paymentDiff
  }
  return { count, monthlyIncrease }
}
