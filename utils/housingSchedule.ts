// 상환 스케줄 · 납부 내역 — 순수 함수(Vue 없음). 설계: docs/주택자산_주택담보대출_기능설계.md §4-5
//
// 행 상태 4종
//  paid       납부완료 — 실납부 기록 값으로 계산
//  diff       차이     — 실납부가 예정과 1,000원 넘게 다름
//  unrecorded 미기록   — 지난 회차인데 기록 없음(스케줄 값으로 추정 집계)
//  scheduled  예정     — 앞으로의 회차
//
// 실납부는 회차 번호(전체 일정 기준)로 저장하므로, 최초 대출 금액·실행일이 있어 실행일부터 계산하는
// 대출(fromStart)에서만 기록할 수 있다. 현재 잔액부터 계산하는 대출은 회차 번호가 달라 기록을 막는다.

import type { Loan } from '~/composables/useLoans'
import { buildSchedule, type AmortRow } from './amortization'
import { loanRecords, loanToAmort, type HousingAssumptions, type HousingState, type LoanPayment, type LoanSchedulePlan } from './housingData'

export type RowState = 'paid' | 'diff' | 'unrecorded' | 'scheduled'

/** 실납부와 예정의 차이가 이보다 크면 '차이' */
export const PAYMENT_DIFF_TOLERANCE = 1_000

export interface ScheduleRowView extends AmortRow {
  state: RowState
  /** 실납부 합계 − 예정 합계 (paid/diff만) */
  diff: number | null
  paymentId?: string
}

export interface YearSummary {
  year: number
  principal: number
  interest: number
  extra: number
  fee: number
  /** 실납부 기록 이자 / 스케줄 추정 이자(지난 회차 미기록 + 앞으로) */
  interestActual: number
  interestEstimated: number
  count: number
}

export interface ScheduleView {
  plan: LoanSchedulePlan | null
  error: string | null
  rows: ScheduleRowView[]
  /** 납부 기록 가능 여부와 불가 이유 */
  canRecord: boolean
  recordBlockedReason: string | null
  notes: string[]
  warnings: string[]
  counts: Record<RowState, number>
  totals: { principal: number; interest: number; extra: number; fee: number }
}

export function rowState(row: AmortRow, today: string): { state: RowState; diff: number | null } {
  if (row.status === 'paid') {
    const plannedTotal = row.planned ? row.planned.principal + row.planned.interest : row.payment
    const diff = row.payment - plannedTotal
    return { state: Math.abs(diff) > PAYMENT_DIFF_TOLERANCE ? 'diff' : 'paid', diff }
  }
  return { state: row.date && row.date <= today ? 'unrecorded' : 'scheduled', diff: null }
}

export function scheduleView(
  loan: Loan,
  state: HousingState,
  baseDate: string,
  today: string,
  opts?: Pick<HousingAssumptions, 'rounding' | 'interestRound'>
): ScheduleView {
  const empty: ScheduleView = {
    plan: null, error: null, rows: [], canRecord: false, recordBlockedReason: null, notes: [], warnings: [],
    counts: { paid: 0, diff: 0, unrecorded: 0, scheduled: 0 }, totals: { principal: 0, interest: 0, extra: 0, fee: 0 }
  }
  const plan = loanToAmort(loan, baseDate, opts)
  if ('error' in plan) return { ...empty, error: plan.error }
  const { events, actuals } = loanRecords(state, loan.id, plan)
  const res = buildSchedule(plan.loan, events, actuals)
  const idBySeq = new Map(actuals.map((a) => [a.seq, a.id]))
  const counts = { ...empty.counts }
  const rows = res.rows.map((r) => {
    const s = rowState(r, today)
    counts[s.state]++
    return { ...r, ...s, paymentId: idBySeq.get(r.seq) }
  })
  const fromStart = plan.mode === 'fromStart'
  return {
    plan,
    error: null,
    rows,
    canRecord: fromStart,
    recordBlockedReason: fromStart ? null : '최초 대출 금액·실행일을 입력해야 회차별 납부를 기록할 수 있어요. 지금은 현재 잔액부터 계산한 예상 일정이에요.',
    notes: plan.notes,
    warnings: res.warnings,
    counts,
    totals: { principal: res.totalPrincipal, interest: res.totalInterest, extra: res.totalExtra, fee: res.totalFee }
  }
}

export function yearlySummary(rows: ScheduleRowView[]): YearSummary[] {
  const m = new Map<number, YearSummary>()
  for (const r of rows) {
    if (!r.date) continue
    const year = +r.date.slice(0, 4)
    const y = m.get(year) ?? { year, principal: 0, interest: 0, extra: 0, fee: 0, interestActual: 0, interestEstimated: 0, count: 0 }
    y.principal += r.principal
    y.interest += r.interest
    y.extra += r.extra
    y.fee += r.fee
    if (r.state === 'paid' || r.state === 'diff') y.interestActual += r.interest
    else y.interestEstimated += r.interest
    y.count++
    m.set(year, y)
  }
  return [...m.values()].sort((a, b) => a.year - b.year)
}

export type ScheduleFilter = 'next12' | 'past' | 'all'

export function filterRows(rows: ScheduleRowView[], f: ScheduleFilter, today: string): ScheduleRowView[] {
  if (f === 'all') return rows
  if (f === 'past') return rows.filter((r) => r.date <= today)
  return rows.filter((r) => r.date > today).slice(0, 12)
}

// ── 납부 기록 검증 ──

export interface PaymentInput {
  seq: number
  date: string
  principal: number
  interest: number
  fee?: number
}

/**
 * 저장을 막는 오류(문구) 또는 null.
 * - 원금·이자는 0 이상, 날짜 필수
 * - 같은 대출의 실납부 원금 합(이 회차는 새 값으로 교체)이 최초 대출금(+실제 추가대출)을 넘으면 차단(E-15)
 */
export function checkPayment(
  input: PaymentInput,
  existing: LoanPayment[],
  loanId: string,
  original: number | null,
  today: string
): string | null {
  if (!input.date) return '납부일을 입력해 주세요'
  if (input.date > today) return '아직 오지 않은 날짜는 기록할 수 없어요'
  if (!Number.isFinite(input.principal) || input.principal < 0) return '원금은 0 이상이어야 해요'
  if (!Number.isFinite(input.interest) || input.interest < 0) return '이자는 0 이상이어야 해요'
  if (input.fee !== undefined && (!Number.isFinite(input.fee) || input.fee < 0)) return '수수료는 0 이상이어야 해요'
  if (input.principal + input.interest + (input.fee ?? 0) <= 0) return '납부 금액을 입력해 주세요'
  if (original !== null) {
    const others = existing.filter((p) => p.loanId === loanId && p.seq !== input.seq).reduce((s, p) => s + p.principal, 0)
    if (others + input.principal > original) return '상환한 원금이 대출금보다 많아요'
  }
  return null
}

// ── 내보내기 ──

const STATE_LABEL: Record<RowState, string> = { paid: '납부완료', diff: '차이', unrecorded: '미기록', scheduled: '예정' }
export const rowStateLabel = (s: RowState) => STATE_LABEL[s]

const csvCell = (v: string | number) => {
  const s = String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** 엑셀에서 바로 열리는 CSV(UTF-8 BOM은 저장할 때 붙인다) */
export function scheduleCsv(rows: ScheduleRowView[]): string {
  const head = ['회차', '상환 예정일', '상환 전 잔액', '원금', '이자', '합계', '중도상환', '수수료', '상환 후 잔액', '적용 금리(%)', '상태', '예정 대비 차이']
  const body = rows.map((r) => [
    r.seq, r.date, r.opening, r.principal, r.interest, r.payment, r.extra, r.fee, r.closing, r.rate,
    STATE_LABEL[r.state] + (r.grace ? '(거치)' : ''), r.diff ?? ''
  ])
  return [head, ...body].map((line) => line.map(csvCell).join(',')).join('\r\n')
}
