// 주택 연결 대출 — 연결 후보·입력 검증·대출 현황 계산. 순수 함수(Vue 없음).
// 설계: docs/주택자산_주택담보대출_기능설계.md §4-3, §4-4
//
// 원칙
//  - '현재 잔액'은 사용자가 입력한 값(actual)이다. 스케줄로 계산한 잔액과 다르면 바꾸지 않고 차이만 알린다.
//  - 앞으로의 상환액·이자·기간은 스케줄 기준 예상치(projected)다.
//  - 최초 대출금·실행일이 없으면 지난 회차의 누적 이자·예상 총이자는 '–'로 둔다(추정해서 채우지 않음).

import type { Loan } from '~/composables/useLoans'
import { buildSchedule, daysBetweenYmd, type AmortRow } from './amortization'
import { loanRecords, loanToAmort, type HousingAssumptions, type HousingState, type House, type LoanSchedulePlan } from './housingData'

export const HOUSING_LOAN_METHODS = ['원리금균등', '원금균등', '만기일시상환'] as const
export const RATE_TYPES = ['고정', '변동', '혼합'] as const

/** 주택에 연결할 수 있는 대출 — 아직 어느 주택에도 연결되지 않은 것. 주택담보대출을 먼저 제안한다 */
export function linkCandidates(loans: Loan[]): { loan: Loan; suggested: boolean }[] {
  return loans
    .filter((l) => !l.houseId && l.status !== '만기')
    .map((loan) => ({ loan, suggested: loan.type === '주택담보대출' }))
    .sort((a, b) => Number(b.suggested) - Number(a.suggested) || b.loan.balance - a.loan.balance)
}

// ── 입력 검증 ──

/** 주택 대출 폼 초안 — 선택 항목은 null = 미입력 */
export interface HousingLoanDraft {
  product: string
  institution: string
  balance: number | null
  balanceAsOf: string
  rate: number | null
  repaymentMethod: string
  maturityDate: string
  originalAmount: number | null
  startDate: string
  firstPayDate: string
  payDay: number | null
  graceMonths: number | null
  rateType: '' | '고정' | '변동' | '혼합'
  fixedUntil: string
  prepayFeePct: number | null
  prepayFeeUntil: string
  prepayFeeSliding: boolean
  interestBasis: 'monthly' | 'daily365' | 'dailyActual'
  monthlyPayment: number | null
}

export interface DraftCheck {
  /** 저장을 막는 오류 — 필드 이름 → 문구 */
  errors: Record<string, string>
  /** 저장은 되지만 확인을 권하는 안내 */
  warnings: string[]
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

export function checkLoanDraft(d: HousingLoanDraft, today: string, house?: Pick<House, 'purchaseDate'> | null): DraftCheck {
  const e: Record<string, string> = {}
  const w: string[] = []
  if (!d.product.trim()) e.product = '대출명을 입력해 주세요'
  if (!num(d.balance) || d.balance < 0) e.balance = '현재 잔액을 입력해 주세요'
  if (d.balanceAsOf && d.balanceAsOf > today) e.balanceAsOf = '잔액 기준일은 오늘 이후일 수 없어요'
  if (!num(d.rate)) e.rate = '연 금리를 입력해 주세요'
  else if (d.rate < 0) e.rate = '금리는 0% 이상이어야 해요'
  else if (d.rate > 30) e.rate = '금리가 너무 높아요. 연 % 단위로 입력해 주세요'
  if (!(HOUSING_LOAN_METHODS as readonly string[]).includes(d.repaymentMethod)) e.repaymentMethod = '상환 방식을 골라 주세요'
  if (!d.maturityDate) e.maturityDate = '만기일을 입력해 주세요'
  if (d.startDate) {
    if (d.startDate > today) e.startDate = '실행일은 오늘 이후일 수 없어요'
    else if (d.maturityDate && d.maturityDate <= d.startDate) e.maturityDate = '만기일이 실행일보다 뒤여야 해요'
  }
  if (d.firstPayDate) {
    if (d.startDate && d.firstPayDate <= d.startDate) e.firstPayDate = '첫 상환일은 실행일보다 뒤여야 해요'
    else if (d.maturityDate && d.firstPayDate > d.maturityDate) e.firstPayDate = '첫 상환일이 만기일보다 뒤예요'
  }
  if (d.payDay !== null && (!Number.isInteger(d.payDay) || d.payDay < 1 || d.payDay > 31)) e.payDay = '1~31 사이로 입력해 주세요'
  if (d.graceMonths !== null && (!Number.isInteger(d.graceMonths) || d.graceMonths < 0 || d.graceMonths > 120)) e.graceMonths = '0~120개월 사이로 입력해 주세요'
  if (d.rateType === '혼합' && !d.fixedUntil) e.fixedUntil = '혼합금리는 고정 종료일을 입력해 주세요'
  if (d.prepayFeePct !== null && (d.prepayFeePct < 0 || d.prepayFeePct > 10)) e.prepayFeePct = '0~10% 사이로 입력해 주세요'
  if (d.monthlyPayment !== null && d.monthlyPayment < 0) e.monthlyPayment = '0 이상으로 입력해 주세요'
  if (num(d.originalAmount) && d.originalAmount <= 0) e.originalAmount = '0보다 큰 금액을 입력해 주세요'

  if (num(d.originalAmount) && num(d.balance) && d.balance > d.originalAmount) w.push('현재 잔액이 최초 대출 금액보다 커요. 추가 대출이 있었다면 그대로 두셔도 돼요.')
  if (d.maturityDate && d.maturityDate < today && num(d.balance) && d.balance > 0) w.push('만기가 지났는데 잔액이 남아 있어요. 연장했다면 만기일을 새 날짜로 바꿔 주세요.')
  if (house && d.startDate && Math.abs(daysBetweenYmd(house.purchaseDate, d.startDate)) > 30) w.push('대출 실행일이 매입일과 많이 달라요. 맞는지 확인해 주세요.')
  if (!num(d.originalAmount) || !d.startDate) w.push('최초 대출 금액·실행일이 없으면 현재 잔액부터 계산해요. 상환 진행률·지난 이자는 표시하지 않아요.')
  return { errors: e, warnings: w }
}

/** 초안 → Loan 패치 (빈 선택 항목은 undefined로 지워 '미입력'을 유지) */
export function draftToLoanPatch(d: HousingLoanDraft): Partial<Loan> {
  const opt = <T>(v: T | null | '', keep?: (x: T) => boolean): T | undefined => (v === null || v === '' || (keep && !keep(v as T)) ? undefined : (v as T))
  return {
    product: d.product.trim(),
    institution: d.institution.trim(),
    balance: d.balance ?? 0,
    balanceAsOf: opt(d.balanceAsOf),
    rate: d.rate ?? 0,
    repaymentMethod: d.repaymentMethod,
    maturityDate: d.maturityDate,
    originalAmount: opt(d.originalAmount),
    startDate: opt(d.startDate),
    firstPayDate: opt(d.firstPayDate),
    payDay: d.payDay ?? null,
    graceMonths: opt(d.graceMonths, (x) => x > 0),
    rateType: d.rateType || undefined,
    fixedUntil: d.rateType === '혼합' ? opt(d.fixedUntil) : undefined,
    prepayFeePct: opt(d.prepayFeePct),
    prepayFeeUntil: opt(d.prepayFeeUntil),
    prepayFeeSliding: d.prepayFeeSliding || undefined,
    interestBasis: d.interestBasis === 'monthly' ? undefined : d.interestBasis,
    monthlyPayment: d.monthlyPayment ?? 0
  }
}

/** asOfFallback: 기존 대출의 잔액 기준일이 없을 때 쓸 날짜(대출 메뉴 기준일). 새 대출은 today */
export function loanToDraft(l: Partial<Loan>, today: string, asOfFallback = today): HousingLoanDraft {
  return {
    product: l.product ?? '',
    institution: l.institution ?? '',
    balance: l.balance ?? null,
    balanceAsOf: l.balanceAsOf ?? asOfFallback,
    rate: l.rate ?? null,
    repaymentMethod: (HOUSING_LOAN_METHODS as readonly string[]).includes(l.repaymentMethod ?? '') ? l.repaymentMethod! : '원리금균등',
    maturityDate: l.maturityDate ?? '',
    originalAmount: l.originalAmount ?? null,
    startDate: l.startDate ?? '',
    firstPayDate: l.firstPayDate ?? '',
    payDay: l.payDay ?? null,
    graceMonths: l.graceMonths ?? null,
    rateType: l.rateType ?? '',
    fixedUntil: l.fixedUntil ?? '',
    prepayFeePct: l.prepayFeePct ?? null,
    prepayFeeUntil: l.prepayFeeUntil ?? '',
    prepayFeeSliding: !!l.prepayFeeSliding,
    interestBasis: l.interestBasis ?? 'monthly',
    monthlyPayment: l.monthlyPayment ? l.monthlyPayment : null
  }
}

// ── 대출 현황 ──

/** 은행 고지액과 계산값 차이가 이보다 크면 알린다: 1% 또는 1만 원 중 큰 값 */
export function paymentMismatch(quoted: number, computed: number): boolean {
  return Math.abs(quoted - computed) > Math.max(computed * 0.01, 10_000)
}

export interface LoanStatusView {
  loan: Loan
  plan: LoanSchedulePlan | null
  /** 일정을 만들 수 없는 이유 */
  error: string | null
  notes: string[]
  closed: boolean
  /** 최초 대출금(+ 실제 추가대출). 미입력이면 null */
  original: number | null
  balance: number
  /** 누적 원금 상환 = 최초 − 현재 잔액 */
  repaid: number | null
  progressPct: number | null
  /** 오늘 이후 첫 회차 */
  next: AmortRow | null
  remainingMonths: number
  remainingInterest: number
  lastDate: string
  /** 실행일부터 계산할 때만: 지난 회차 이자(실납부 기록 / 스케줄 추정 분리)와 예상 총이자 */
  pastInterestActual: number | null
  pastInterestEstimated: number | null
  totalInterest: number | null
  /** 입력 잔액의 기준일(balanceAsOf, 없으면 대출 메뉴 기준일) */
  balanceAsOf: string
  /** 실행일부터 계산한 '잔액 기준일' 시점 잔액 — 입력 잔액과 같은 날짜끼리 비교한다 */
  scheduleBalance: number | null
  /** 원리금균등에서 은행 고지액 vs 계산 상환액 */
  quoted: number | null
  computedPayment: number | null
  mismatch: boolean
  overdueMaturity: boolean
  /** 만기일시상환이 아닌데 마지막 회차에 큰 원금이 한꺼번에 남는 경우(고지액이 부족할 때 등) */
  balloon: { date: string; amount: number } | null
  warnings: string[]
}

export function loanStatus(
  loan: Loan,
  state: HousingState,
  baseDate: string,
  today: string,
  opts?: Pick<HousingAssumptions, 'rounding' | 'interestRound'>
): LoanStatusView {
  const closed = loan.status === '만기' || !(loan.balance > 0)
  const additional = state.loanEvents
    .filter((e) => e.loanId === loan.id && !e.planned && e.kind === 'additional' && e.date <= today)
    .reduce((s, e) => s + (e.kind === 'additional' ? e.amount : 0), 0)
  const original = loan.originalAmount && loan.originalAmount > 0 ? loan.originalAmount + additional : null
  const repaid = original !== null ? Math.max(0, original - loan.balance) : null
  const base: LoanStatusView = {
    loan, plan: null, error: null, notes: [], closed,
    original, balance: loan.balance, repaid,
    progressPct: original ? Math.min(100, ((repaid ?? 0) / original) * 100) : null,
    next: null, remainingMonths: 0, remainingInterest: 0, lastDate: '',
    pastInterestActual: null, pastInterestEstimated: null, totalInterest: null, scheduleBalance: null,
    balanceAsOf: loan.balanceAsOf || baseDate,
    quoted: loan.monthlyPayment > 0 ? loan.monthlyPayment : null, computedPayment: null, mismatch: false,
    overdueMaturity: !!loan.maturityDate && loan.maturityDate < today && loan.balance > 0 && loan.status !== '만기',
    balloon: null,
    warnings: []
  }
  if (closed) return base

  const plan = loanToAmort(loan, baseDate, opts)
  if ('error' in plan) return { ...base, error: plan.error }
  const { events, actuals } = loanRecords(state, loan.id, plan, false)
  const res = buildSchedule(plan.loan, events, actuals)
  const future = res.rows.filter((r) => r.date > today)
  const past = res.rows.filter((r) => r.date <= today)
  const fromStart = plan.mode === 'fromStart'

  // 은행 고지액 비교: 고지액을 쓰지 않은 순수 계산 스케줄의 다음 정기 상환액
  let computedPayment: number | null = null
  if (plan.loan.method === '원리금균등') {
    const pure = plan.loan.quotedPayment ? buildSchedule({ ...plan.loan, quotedPayment: null }, events, actuals) : res
    const row = pure.rows.find((r) => r.date > today && !r.grace)
    computedPayment = row ? row.payment : null
  }

  const asOf = loan.balanceAsOf || baseDate
  const atAsOf = res.rows.filter((r) => r.date <= asOf)
  const lastAtAsOf = atAsOf[atAsOf.length - 1]
  // 마지막 회차 원금이 직전 정기 상환액의 2배를 넘으면 '만기에 한꺼번에 갚는 돈'으로 알린다
  const last = res.rows[res.rows.length - 1], prev = res.rows[res.rows.length - 2]
  const balloon = plan.loan.method !== '만기일시상환' && last && prev && last.date > today && last.principal > prev.payment * 2
    ? { date: last.date, amount: last.principal }
    : null
  return {
    ...base,
    plan,
    notes: plan.notes,
    next: future[0] ?? null,
    remainingMonths: future.length,
    remainingInterest: future.reduce((s, r) => s + r.interest, 0),
    lastDate: res.lastDate,
    pastInterestActual: fromStart ? past.filter((r) => r.status === 'paid').reduce((s, r) => s + r.interest, 0) : null,
    pastInterestEstimated: fromStart ? past.filter((r) => r.status !== 'paid').reduce((s, r) => s + r.interest, 0) : null,
    totalInterest: fromStart ? res.totalInterest : null,
    scheduleBalance: fromStart ? (lastAtAsOf ? lastAtAsOf.closing : plan.loan.principal) : null,
    computedPayment,
    mismatch: base.quoted !== null && computedPayment !== null && paymentMismatch(base.quoted, computedPayment),
    balloon,
    warnings: res.warnings
  }
}

export interface LoanTotals {
  balance: number
  /** 다음 회차 상환액 합 */
  nextPayment: number
  weightedRate: number | null
  remainingInterest: number
}

export function loanTotals(views: LoanStatusView[]): LoanTotals {
  const open = views.filter((v) => !v.closed)
  const balance = open.reduce((s, v) => s + v.balance, 0)
  return {
    balance,
    nextPayment: open.reduce((s, v) => s + (v.next?.payment ?? 0), 0),
    weightedRate: balance > 0 ? open.reduce((s, v) => s + v.balance * v.loan.rate, 0) / balance : null,
    remainingInterest: open.reduce((s, v) => s + v.remainingInterest, 0)
  }
}

const NUM_FIELDS = ['balance', 'rate', 'originalAmount', 'payDay', 'graceMonths', 'prepayFeePct', 'monthlyPayment'] as const

/** 폼 값 정리 — 숫자 칸을 비우면 v-model.number가 ''를 넣으므로 null(미입력)로 바꾼다 */
export function cleanDraft(d: HousingLoanDraft): HousingLoanDraft {
  const out = { ...d }
  for (const k of NUM_FIELDS) {
    const v = out[k] as unknown
    out[k] = typeof v === 'number' && Number.isFinite(v) ? v : null
  }
  return out
}
