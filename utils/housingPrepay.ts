// 중도·조기상환 분석 A/B — 순수 함수. 설계: docs/주택자산_주택담보대출_기능설계.md §4-9, 그래프 8
//
// A = 기간 단축(월상환액 유지), B = 월상환액 감소(만기 유지). 상환일 이전 마지막 정기 상환 직후에 원금에서 뺀다.
// 기록된 이력·계획을 재생한 스케줄을 '전'으로 두고 비교한다. 이자 절감은 상환일 이후 이자 기준.

import type { Loan } from '~/composables/useLoans'
import { addMonthsClamped, buildSchedule, prepayFee, type AmortEvent, type AmortResult } from './amortization'
import { resolvePlan, type HousingAssumptions, type HousingState } from './housingData'
import { balanceAt } from './housingSim'

export interface PrepayInput {
  amount: number
  date: string
  /** null = 대출 정보(수수료율·면제일)로 자동 계산 */
  feeOverride: number | null
  /** 월 정기 추가상환(선택) — 상환일 이후 매 회차 직후, 두 방식 모두 같은 방식으로 */
  monthlyExtra: number
  /** N년 뒤 잔액 비교 */
  years: number
}

export interface PrepayVariant {
  key: 'base' | 'A' | 'B'
  label: string
  result: AmortResult
  /** 상환일 이후 이자 합 */
  interest: number
  interestSaved: number
  fee: number
  netSaved: number
  lastDate: string
  /** 상환 직후 첫 회차 정기 상환액 */
  payment: number | null
  /** 월 현금흐름 개선(전 − 이 방식의 월상환액) */
  monthlyRelief: number | null
  /** years년 뒤 잔액 */
  balanceAtHorizon: number
}

export interface PrepayResult {
  error: string | null
  fee: number
  /** 수수료를 자동 계산했는지, 계산 근거 */
  feeAuto: boolean
  feeNote: string | null
  /** 상환일 시점 잔액 — 상환액이 이보다 크면 완납 */
  balanceAtDate: number
  fullRepay: boolean
  horizon: string
  base: PrepayVariant | null
  A: PrepayVariant | null
  B: PrepayVariant | null
  /** 순절감이 음수일 때: 면제일 이후로 미루면 더 유리한 금액(A 기준) */
  waiverHint: { date: string; better: number } | null
}

function variant(key: PrepayVariant['key'], label: string, result: AmortResult, from: string, base: { interest: number; payment: number | null } | null, horizon: string, startBal: number): PrepayVariant {
  const rows = result.rows.filter((r) => r.date > from)
  const interest = rows.reduce((s, r) => s + r.interest, 0)
  const payment = rows.find((r) => !r.grace)?.payment ?? null
  const fee = result.totalFee
  return {
    key, label, result, interest,
    interestSaved: base ? base.interest - interest : 0,
    fee,
    netSaved: base ? base.interest - interest - fee : 0,
    lastDate: result.lastDate,
    payment,
    monthlyRelief: base && base.payment !== null && payment !== null ? base.payment - payment : null,
    balanceAtHorizon: balanceAt(result, startBal, horizon)
  }
}

export function analyzePrepay(
  loan: Loan,
  state: HousingState,
  baseDate: string,
  today: string,
  input: PrepayInput,
  opts?: Pick<HousingAssumptions, 'rounding' | 'interestRound'>
): PrepayResult {
  const empty: PrepayResult = { error: null, fee: 0, feeAuto: true, feeNote: null, balanceAtDate: 0, fullRepay: false, horizon: '', base: null, A: null, B: null, waiverHint: null }
  if (!(input.amount > 0)) return { ...empty, error: '추가 상환 금액을 입력해 주세요' }
  if (!input.date) return { ...empty, error: '상환 예정일을 입력해 주세요' }
  const rp = resolvePlan(loan, state, baseDate, opts)
  if ('error' in rp) return { ...empty, error: rp.error }
  const startBal = rp.plan.loan.principal
  const baseRes = buildSchedule(rp.plan.loan, rp.amort, rp.actuals)
  const balanceAtDate = balanceAt(baseRes, startBal, input.date)
  const horizon = addMonthsClamped(today, Math.max(1, Math.round(input.years)) * 12)

  const autoFee = (amount: number, date: string) => Math.round(prepayFee({
    amount, feePct: loan.prepayFeePct ?? 0, date, startDate: loan.startDate ?? '', waiverUntil: loan.prepayFeeUntil ?? '', sliding: loan.prepayFeeSliding
  }))
  const amountUsed = Math.min(input.amount, balanceAtDate)
  const fee = input.feeOverride !== null ? input.feeOverride : autoFee(amountUsed, input.date)
  let feeNote: string | null = null
  if (input.feeOverride === null) {
    if (!(loan.prepayFeePct && loan.prepayFeePct > 0)) feeNote = '대출 정보에 중도상환수수료율이 없어 0원으로 계산했어요'
    else if (!loan.prepayFeeUntil) feeNote = '수수료 면제일이 없어 0원으로 계산했어요 — 직접 입력해 주세요'
    else if (input.date >= loan.prepayFeeUntil) feeNote = `면제일(${loan.prepayFeeUntil}) 이후라 수수료가 없어요`
    else feeNote = `수수료율 ${loan.prepayFeePct}%${loan.prepayFeeSliding ? ' × 남은 면제기간 비율' : ''} · 면제일 ${loan.prepayFeeUntil}`
  }

  const extraEvents = (res: AmortResult, mode: 'shorten' | 'reduce'): AmortEvent[] => input.monthlyExtra > 0
    ? res.rows.filter((r) => r.date > input.date).map((r) => ({ kind: 'prepay', seq: r.seq, amount: input.monthlyExtra, mode, fee: autoFee(input.monthlyExtra, r.date) }))
    : []
  const run = (mode: 'shorten' | 'reduce', date: string, f: number) => {
    const ev: AmortEvent = { kind: 'prepay', date, amount: input.amount, mode, fee: f }
    return buildSchedule(rp.plan.loan, [...rp.amort, ev, ...extraEvents(baseRes, mode)], rp.actuals)
  }

  const baseV = variant('base', '상환 안 함', baseRes, input.date, null, horizon, startBal)
  const ref = { interest: baseV.interest, payment: baseV.payment }
  const A = variant('A', 'A 기간 단축', run('shorten', input.date, fee), input.date, ref, horizon, startBal)
  const B = variant('B', 'B 월상환액 감소', run('reduce', input.date, fee), input.date, ref, horizon, startBal)
  // 기준선의 수수료(기존 계획분)는 빼고 이번 상환으로 늘어난 수수료만 본다
  for (const v of [A, B]) { v.fee -= baseRes.totalFee; v.netSaved = v.interestSaved - v.fee }

  let waiverHint: PrepayResult['waiverHint'] = null
  const until = loan.prepayFeeUntil
  if (A.netSaved < 0 && until && until > input.date && input.feeOverride === null) {
    const later = variant('A', '', run('shorten', until, 0), until, ref, horizon, startBal)
    // 면제일에 갚으면 그 전까지의 이자를 더 내지만 수수료가 없다 — 두 경우 모두 '지금 상환일 이후' 총 이자로 비교
    const laterTotal = later.result.rows.filter((r) => r.date > input.date).reduce((s, r) => s + r.interest, 0)
    const nowCost = A.interest + A.fee
    if (laterTotal < nowCost) waiverHint = { date: until, better: nowCost - laterTotal }
  }

  return { error: null, fee, feeAuto: input.feeOverride === null, feeNote, balanceAtDate, fullRepay: input.amount >= balanceAtDate, horizon, base: baseV, A, B, waiverHint }
}
