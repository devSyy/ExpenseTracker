// 월별 현금흐름 · LTV · DSR — 순수 함수. 설계: docs/주택자산_주택담보대출_기능설계.md §4-13, §6-9, 그래프 7
//
// 지난 달: 실납부 기록(actual) + 기록 없는 회차는 스케줄 추정(estimated) + 기록한 보유비용
// 이번 달 이후: 스케줄(projected) + 연 보유비용 ÷ 12
// DSR은 참고 지표다 — 금융기관의 실제 산정(스트레스 금리·만기 환산 등)과 다르다.

import type { Loan } from '~/composables/useLoans'
import { addMonthsClamped, buildSchedule } from './amortization'
import { resolvePlan, type HousingAssumptions, type HousingState } from './housingData'
import type { LoanPath } from './housingSim'

export interface CashMonth {
  ym: string
  principal: number
  interest: number
  extra: number
  fee: number
  holding: number
  /** 이번 달 이후 = 예상 */
  projected: boolean
  /** 지난 달 중 실납부 기록이 있는 회차 수 / 스케줄 추정 회차 수 */
  recorded: number
  estimated: number
}

const ym = (d: string) => d.slice(0, 7)
const nextYm = (v: string) => addMonthsClamped(`${v}-01`, 1).slice(0, 7)

/** fromYm ~ toYm(포함) 월별 주거 현금흐름 */
export function monthlyCashflow(
  paths: LoanPath[],
  state: HousingState,
  houseIds: string[],
  fromYm: string,
  toYm: string,
  today: string,
  holdingYear: number
): CashMonth[] {
  const thisYm = ym(today)
  const ids = new Set(houseIds)
  const out: CashMonth[] = []
  const idx = new Map<string, CashMonth>()
  for (let cur = fromYm, i = 0; cur <= toYm && i < 600; cur = nextYm(cur), i++) {
    const m: CashMonth = { ym: cur, principal: 0, interest: 0, extra: 0, fee: 0, holding: 0, projected: cur > thisYm, recorded: 0, estimated: 0 }
    if (cur > thisYm) m.holding = holdingYear / 12
    out.push(m)
    idx.set(cur, m)
  }
  for (const p of paths) {
    if (p.error) continue
    for (const r of p.result.rows) {
      const m = idx.get(ym(r.date))
      if (!m) continue
      m.principal += r.principal
      m.interest += r.interest
      m.extra += r.extra
      m.fee += r.fee
      if (r.date <= today) {
        if (r.status === 'paid') m.recorded++
        else m.estimated++
      }
    }
  }
  for (const c of state.costs) {
    if (!ids.has(c.houseId)) continue
    const m = idx.get(ym(c.date))
    if (m && !m.projected) m.holding += c.amount
  }
  return out
}

export interface DebtServiceItem {
  loan: Loan
  /** 앞으로 12개월 원리금 */
  amount: number
  /** schedule = 상환 스케줄, monthlyPayment = 대출 메뉴 월 상환액 × 12, interestOnly = 잔액 × 금리(원금 정보 없음) */
  basis: 'schedule' | 'monthlyPayment' | 'interestOnly'
  /** 12개월 안에 만기가 와서 만기 상환액(남은 원금)이 들어갔는지 */
  includesMaturity: boolean
  /** 만기가 지났는데 잔액이 남아 스케줄 대신 다른 기준을 썼는지 */
  pastMaturity: boolean
}

/**
 * 연간 원리금(앞으로 12개월) — DSR 분자. 주택 대출만이 아니라 대출 메뉴의 모든 대출(신용·자동차 등)을 넣는다.
 * 일정을 만들 수 있으면 스케줄, 아니면 대출 메뉴 월 상환액, 그것도 없으면 이자만.
 */
export function annualDebtService(
  loans: Loan[],
  state: HousingState,
  baseDate: string,
  today: string,
  opts?: Pick<HousingAssumptions, 'rounding' | 'interestRound'>
): { total: number; items: DebtServiceItem[] } {
  const end = addMonthsClamped(today, 12)
  const items: DebtServiceItem[] = []
  for (const l of loans) {
    if (l.status === '만기' || !(l.balance > 0)) continue
    const rp = resolvePlan(l, state, baseDate, opts, false)
    let pastMaturity = false
    if (!('error' in rp)) {
      const res = buildSchedule(rp.plan.loan, rp.amort, rp.actuals)
      // 스케줄이 오늘 전에 끝났는데 잔액이 남은 대출(만기 지남·연장 미기록)은 스케줄로 0이 되므로 아래 기준으로
      if (res.lastDate && res.lastDate > today) {
        const rows = res.rows.filter((r) => r.date > today && r.date <= end)
        const amount = rows.reduce((s, r) => s + r.principal + r.interest, 0)
        items.push({ loan: l, amount, basis: 'schedule', includesMaturity: rows.some((r) => r.date === res.lastDate), pastMaturity: false })
        continue
      }
      pastMaturity = true
    }
    if (l.monthlyPayment > 0) items.push({ loan: l, amount: l.monthlyPayment * 12, basis: 'monthlyPayment', includesMaturity: false, pastMaturity })
    else items.push({ loan: l, amount: l.balance * ((l.rate || 0) / 100), basis: 'interestOnly', includesMaturity: false, pastMaturity })
  }
  return { total: items.reduce((s, i) => s + i.amount, 0), items }
}

/** DSR(%) = 연간 원리금 ÷ 연 소득 × 100. 소득이 없으면 null */
export function dsr(annualDebt: number, annualIncome: number | null): number | null {
  return annualIncome && annualIncome > 0 ? (annualDebt / annualIncome) * 100 : null
}

/** 최근 12개월(오늘 포함) 급여 합 — 수입/지출 관리 기록 기준. 없으면 null */
export function salaryLast12(entries: { date: string; kind: string; category: string; amount: number }[], today: string, category = '급여'): number | null {
  const from = addMonthsClamped(today, -12)
  const list = entries.filter((e) => e.kind === '수입' && e.category === category && e.date > from && e.date <= today)
  return list.length ? list.reduce((s, e) => s + (Number(e.amount) || 0), 0) : null
}
