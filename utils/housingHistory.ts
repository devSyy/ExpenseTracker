// 대출 조건 변경 이력 — 표시·검증·전/후 비교. 순수 함수(Vue 없음). 설계: docs/주택자산_주택담보대출_기능설계.md §4-4
//
// 이력은 시간순으로 재생해 스케줄을 만든다(resolvePlan → buildSchedule). 그래서 이력 하나의 효과는
// '그 이력이 있을 때'와 '없을 때' 두 스케줄을 비교해서 구한다. 이미 낸 돈은 비교하지 않고 변경 시점 이후만 본다.

import type { Loan } from '~/composables/useLoans'
import { buildSchedule, type AmortResult } from './amortization'
import { resolvePlan, type HousingAssumptions, type HousingState, type LoanEvent, type LoanEventBody, type LoanEventKind } from './housingData'

export const EVENT_KINDS: readonly LoanEventKind[] = ['rateChange', 'prepay', 'additional', 'extend', 'methodChange', 'graceEnd', 'refinance']
export const EVENT_LABEL: Record<LoanEventKind, string> = {
  rateChange: '금리 변경',
  prepay: '중도상환',
  additional: '추가 대출',
  extend: '만기 연장',
  methodChange: '상환 방식 변경',
  graceEnd: '거치 종료',
  refinance: '대환'
}

const won = (n: number) => `${Math.round(n).toLocaleString('ko-KR')}원`

export function describeEvent(e: LoanEvent): string {
  switch (e.kind) {
    case 'rateChange': return `${e.prevRate !== undefined ? `연 ${e.prevRate}% → ` : ''}연 ${e.rate}%`
    case 'prepay': return `${won(e.amount)} · ${e.mode === 'shorten' ? '기간 단축' : '월상환액 감소'}${e.fee ? ` · 수수료 ${won(e.fee)}` : e.feePct ? ` · 수수료 ${e.feePct}%` : ''}`
    case 'additional': return `${won(e.amount)} 추가`
    case 'extend': return `만기 ${e.prevMaturity} → ${e.maturity}`
    case 'methodChange': return `${e.prevMethod ? `${e.prevMethod} → ` : ''}${e.method}`
    case 'graceEnd': return '다음 회차부터 원금 상환 시작'
    case 'refinance': return '새 대출로 갈아탐'
  }
}

// ── 입력 검증 ──

export interface EventDraft {
  kind: LoanEventKind
  date: string
  planned: boolean
  note: string
  rate: number | null
  amount: number | null
  mode: 'shorten' | 'reduce'
  fee: number | null
  maturity: string
  method: string
}

export function checkEvent(d: EventDraft, loan: Pick<Loan, 'balance' | 'maturityDate' | 'repaymentMethod' | 'rate' | 'startDate'>, today: string): string | null {
  if (!d.date) return '날짜를 입력해 주세요'
  if (loan.startDate && d.date < loan.startDate) return '대출 실행일보다 앞선 날짜예요'
  if (!d.planned && d.date > today && d.kind !== 'rateChange') return '아직 오지 않은 날짜는 \'계획\'으로 기록해 주세요'
  switch (d.kind) {
    case 'rateChange':
      if (d.rate === null || !Number.isFinite(d.rate)) return '새 금리를 입력해 주세요'
      if (d.rate < 0) return '금리는 0% 이상이어야 해요'
      if (d.rate > 30) return '금리가 너무 높아요. 연 % 단위로 입력해 주세요'
      return null
    case 'prepay':
    case 'additional':
      if (!(d.amount && d.amount > 0)) return '금액을 입력해 주세요'
      if (d.fee !== null && d.fee < 0) return '수수료는 0 이상이어야 해요'
      return null
    case 'extend':
      if (!d.maturity) return '새 만기일을 입력해 주세요'
      if (d.maturity <= (loan.maturityDate || '')) return '새 만기일은 지금 만기일보다 뒤여야 해요'
      return null
    case 'methodChange':
      if (!['원리금균등', '원금균등', '만기일시상환'].includes(d.method)) return '상환 방식을 골라 주세요'
      if (d.method === loan.repaymentMethod) return '지금과 같은 상환 방식이에요'
      return null
    default:
      return null
  }
}

// ── 전/후 비교 ──

export interface ImpactSide {
  /** 변경 후 첫 회차의 정기 상환액 */
  payment: number | null
  /** 변경 시점 이후 이자 합 */
  remainingInterest: number
  lastDate: string
}

export interface EventImpact {
  before: ImpactSide
  after: ImpactSide
  /** after − before */
  paymentDiff: number | null
  interestDiff: number
  /** 개월 수 차이(after − before) */
  monthsDiff: number
  fee: number
}

function side(res: AmortResult, from: string, strict: boolean): ImpactSide {
  const rows = res.rows.filter((r) => (strict ? r.date > from : r.date >= from))
  const first = rows.find((r) => !r.grace) ?? rows[0]
  return { payment: first ? first.payment : null, remainingInterest: rows.reduce((s, r) => s + r.interest, 0), lastDate: res.lastDate }
}

const monthIndex = (d: string) => (d ? +d.slice(0, 4) * 12 + +d.slice(5, 7) : 0)

/**
 * 이력 하나의 효과 — 그 이력을 뺀 스케줄(전)과 포함한 스케줄(후)을 비교한다.
 * 만기 연장은 이전 만기로 되돌린 대출과 비교한다(마지막 연장일 때만 정확).
 * 대환·계산 불가 대출은 null.
 */
export function eventImpact(
  loan: Loan,
  state: HousingState,
  event: LoanEvent,
  baseDate: string,
  opts?: Pick<HousingAssumptions, 'rounding' | 'interestRound'>
): EventImpact | null {
  if (event.kind === 'refinance') return null
  const withState = state
  const withoutState: HousingState = event.kind === 'extend' ? state : { ...state, loanEvents: state.loanEvents.filter((e) => e.id !== event.id) }
  // 항상 복사본을 고친다(원본 대출 객체는 화면 상태라 건드리면 안 됨)
  const withoutLoan: Loan = event.kind === 'extend' ? { ...loan, maturityDate: event.prevMaturity } : { ...loan }
  // 금리·방식 변경을 빼면, 그 기록이 대출 메뉴 현재 값을 바꿨던 것도 되돌려야 공정하다
  if (event.kind === 'rateChange' && event.prevRate !== undefined && loan.rate === event.rate) withoutLoan.rate = event.prevRate
  if (event.kind === 'methodChange' && event.prevMethod && loan.repaymentMethod === event.method) withoutLoan.repaymentMethod = event.prevMethod

  const a = resolvePlan(withoutLoan, withoutState, baseDate, opts)
  const b = resolvePlan(loan, withState, baseDate, opts)
  if ('error' in a || 'error' in b) return null
  const ra = buildSchedule(a.plan.loan, a.amort, a.actuals)
  const rb = buildSchedule(b.plan.loan, b.amort, b.actuals)
  const strict = event.kind === 'prepay' // 중도상환은 그 날 이전 회차 직후에 처리 → 효과는 다음 회차부터
  const before = side(ra, event.date, strict)
  const after = side(rb, event.date, strict)
  const fee = rb.totalFee - ra.totalFee
  return {
    before, after,
    paymentDiff: before.payment !== null && after.payment !== null ? after.payment - before.payment : null,
    interestDiff: after.remainingInterest - before.remainingInterest,
    monthsDiff: monthIndex(after.lastDate) - monthIndex(before.lastDate),
    fee
  }
}

// ── 기록·삭제 때 대출 정보(useLoans) 변경 ──

/**
 * 이력을 기록할 때 대출 메뉴 값을 함께 바꿀 것인지 결정한다.
 * - 이미 일어난(계획 아님, 오늘 이전) 금리·방식 변경 → 대출의 현재 금리·방식을 새 값으로, 이전 값은 이력에 보관
 * - 만기 연장 → 만기일을 새 날짜로, 이전 만기는 이력에 보관(계획으로 기록할 수 없음)
 */
export type EventInput = LoanEventBody & { date: string; note?: string; planned?: boolean }

export function eventFromDraft(d: EventDraft, loan: Loan, today: string): { body: EventInput; loanPatch: Partial<Loan> } | null {
  const base = { date: d.date, note: d.note.trim() || undefined, planned: d.planned || undefined }
  const effective = !d.planned && d.date <= today
  switch (d.kind) {
    case 'rateChange':
      return {
        body: { ...base, kind: 'rateChange', rate: d.rate!, ...(effective ? { prevRate: loan.rate } : {}) },
        loanPatch: effective ? { rate: d.rate! } : {}
      }
    case 'prepay':
      return { body: { ...base, kind: 'prepay', amount: d.amount!, mode: d.mode, ...(d.fee !== null ? { fee: d.fee } : {}) }, loanPatch: {} }
    case 'additional':
      return { body: { ...base, kind: 'additional', amount: d.amount! }, loanPatch: {} }
    case 'extend':
      return { body: { ...base, planned: undefined, kind: 'extend', maturity: d.maturity, prevMaturity: loan.maturityDate }, loanPatch: { maturityDate: d.maturity } }
    case 'methodChange': {
      const method = d.method as '원리금균등' | '원금균등' | '만기일시상환'
      return {
        body: { ...base, kind: 'methodChange', method, ...(effective ? { prevMethod: loan.repaymentMethod } : {}) },
        loanPatch: effective ? { repaymentMethod: method } : {}
      }
    }
    case 'graceEnd':
      return { body: { ...base, kind: 'graceEnd' }, loanPatch: {} }
    default:
      return null // 대환은 refinance 흐름으로 따로 처리
  }
}

/**
 * 이력을 지울 때 되돌릴 대출 값. 그 이력이 마지막으로 바꾼 값일 때만 되돌린다
 * (뒤에 같은 종류의 변경이 또 있으면 지금 값은 그 뒤 기록이 만든 것이라 건드리지 않음).
 */
export function revertPatch(event: LoanEvent, loan: Loan, all: LoanEvent[]): Partial<Loan> {
  const later = all.filter((e) => e.loanId === event.loanId && e.id !== event.id && e.kind === event.kind && !e.planned && e.date >= event.date)
  if (later.length) return {}
  if (event.kind === 'rateChange' && event.prevRate !== undefined && loan.rate === event.rate) return { rate: event.prevRate }
  if (event.kind === 'methodChange' && event.prevMethod && loan.repaymentMethod === event.method) return { repaymentMethod: event.prevMethod }
  if (event.kind === 'extend' && loan.maturityDate === event.maturity) return { maturityDate: event.prevMaturity }
  return {}
}

// ── 대환 ──

export interface RefinanceDraft {
  date: string
  institution: string
  product: string
  amount: number | null
  rate: number | null
  method: string
  maturity: string
  firstPayDate: string
  payDay: number | null
}

export function checkRefinance(d: RefinanceDraft, today: string): string | null {
  if (!d.date) return '대환일을 입력해 주세요'
  if (d.date > today) return '대환은 실행한 뒤에 기록해 주세요'
  if (!(d.amount && d.amount > 0)) return '새 대출 금액을 입력해 주세요'
  if (d.rate === null || d.rate < 0) return '새 금리를 입력해 주세요'
  if (!['원리금균등', '원금균등', '만기일시상환'].includes(d.method)) return '상환 방식을 골라 주세요'
  if (!d.maturity || d.maturity <= d.date) return '새 만기일은 대환일보다 뒤여야 해요'
  if (d.firstPayDate && (d.firstPayDate <= d.date || d.firstPayDate > d.maturity)) return '첫 상환일은 대환일과 만기일 사이여야 해요'
  if (d.payDay !== null && (d.payDay < 1 || d.payDay > 31)) return '상환일은 1~31 사이로 입력해 주세요'
  return null
}

/** 새 대출(대환) — 기존 대출의 주택·멤버·유형을 이어받고, 실행일부터 계산되도록 최초 금액·실행일을 채운다 */
export function refinancedLoan(old: Loan, d: RefinanceDraft): Omit<Loan, 'id'> {
  return {
    type: old.type,
    institution: d.institution.trim(),
    product: d.product.trim() || `${old.product || old.type} 대환`,
    balance: d.amount!,
    balanceAsOf: d.date,
    limit: 0,
    rate: d.rate!,
    repaymentMethod: d.method,
    maturityDate: d.maturity,
    monthlyPayment: 0,
    payDay: d.payDay,
    status: '정상',
    note: '',
    houseId: old.houseId,
    memberId: old.memberId,
    originalAmount: d.amount!,
    startDate: d.date,
    ...(d.firstPayDate ? { firstPayDate: d.firstPayDate } : {}),
    refinancedFrom: old.id
  }
}
