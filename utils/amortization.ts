// 대출 상환 스케줄 엔진 — 순수 계산. 화면/저장소에 의존하지 않는다.
// 설계: docs/주택자산_주택담보대출_기능설계.md §4-5, §6-1~6-4
//
// utils/loanSim.ts(대출 메뉴 시뮬레이터)는 그대로 두고, 주택 기능은 이 엔진을 쓴다.
// loanSim과 다른 점
//  - 회차별 상환일(실행일·첫 상환일·상환일, 말일 보정)
//  - 거치 기간, 이자 일할 계산(365 고정 / 윤년 366)
//  - 원 단위 반올림(이자 절사·반올림)과 마지막 회차 잔액 보정
//  - 조건 변경 이벤트(금리·추가대출·중도상환·만기연장·상환방식·거치종료)를 시간순으로 재생
//  - 실제 납부 기록이 있는 회차는 그 값을 쓰고, 이후 회차는 실제 잔액에서 다시 계산
//
// 가정(화면에도 그대로 안내한다)
//  - 금리 변경은 '그 날짜 이후 첫 상환 회차'부터 회차 전체에 적용한다(기간 중간 일할 분리 없음).
//  - 중도상환은 그 날짜 이전 마지막 정기 상환 직후에 처리한다.
//  - 원리금균등 월 상환액은 월 이율로 계산한다. 이자를 일할로 계산해도 상환액은 같고 원금이 조정된다.

import { annuityPayment } from './loanSim'

export type AmortMethod = '원리금균등' | '원금균등' | '만기일시상환'

/** monthly = 잔액 × 연이율 ÷ 12, daily365 = 실제 일수 ÷ 365, dailyActual = 윤년의 날은 ÷ 366 */
export type InterestBasis = 'monthly' | 'daily365' | 'dailyActual'

export interface AmortLoan {
  /** 계산 시작 잔액 (실행일 기준 대출금, 또는 잔액 기준일의 잔액) */
  principal: number
  /** 연 금리(%) */
  annualRate: number
  method: AmortMethod | string
  /** 전체 회차 수(거치 포함). 1회차 = 첫 상환 */
  termMonths: number
  /** 대출 실행일(또는 잔액 기준일) 'YYYY-MM-DD'. 일할 이자 첫 회차의 시작일 */
  startDate?: string | null
  /** 첫 상환일. 없으면 startDate 다음 달 같은 상환일 */
  firstPayDate?: string | null
  /** 매월 상환일(1~31). 없으면 첫 상환일(또는 실행일)의 일자 */
  payDay?: number | null
  /** 거치 회차 수 — 이 회차까지 이자만 낸다 */
  graceMonths?: number
  interestBasis?: InterestBasis
  /** 'won' = 회차마다 원 단위로 확정, 'none' = 소수 유지(검증·비교용) */
  rounding?: 'none' | 'won'
  /** rounding='won'일 때 이자 처리. 기본 floor(절사) */
  interestRound?: 'floor' | 'round'
  /** 은행이 고지한 원리금균등 월 상환액 — 있으면 첫 재계산 전까지 이 금액을 쓴다 */
  quotedPayment?: number | null
}

/** 이벤트 시점: 회차(seq) 또는 날짜(date) 중 하나. 둘 다 있으면 seq 우선 */
interface EventAt { seq?: number; date?: string }

export type AmortEvent =
  | (EventAt & { kind: 'rateChange'; rate: number })
  | (EventAt & { kind: 'additional'; amount: number })
  | (EventAt & { kind: 'prepay'; amount: number; mode: 'shorten' | 'reduce'; fee?: number; feePct?: number })
  | (EventAt & { kind: 'extend'; termMonths: number })
  | (EventAt & { kind: 'methodChange'; method: AmortMethod })
  | (EventAt & { kind: 'graceEnd' })

/** 실제 납부 기록 (회차 기준) */
export interface ActualPayment {
  seq: number
  principal: number
  interest: number
  fee?: number
}

export interface AmortRow {
  seq: number
  /** 상환 예정일 — 날짜 정보가 없으면 '' */
  date: string
  /** 일할 계산에 쓴 일수 (월할이면 null) */
  days: number | null
  rate: number
  opening: number
  principal: number
  interest: number
  /** 정기 상환 합계 = 원금 + 이자 */
  payment: number
  /** 이 회차 직후 중도상환 원금 */
  extra: number
  /** 중도상환수수료 등 */
  fee: number
  closing: number
  grace: boolean
  status: 'paid' | 'scheduled'
  /** 실납부 회차(status=paid)만: 기록이 없었다면 냈을 예정 원금·이자 — 예정과 실제의 차이 표시용 */
  planned?: { principal: number; interest: number }
}

export interface AmortResult {
  rows: AmortRow[]
  totalPrincipal: number
  totalInterest: number
  totalExtra: number
  totalFee: number
  /** 원금 + 이자 + 중도상환 + 수수료 */
  totalPaid: number
  months: number
  lastDate: string
  warnings: string[]
}

export const MAX_SEQ = 600

// ── 날짜 (UTC 일 단위 — DST·시간대와 무관하게 일수가 정수로 나온다) ──

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/

function parse(ymd: string | null | undefined): { y: number; m: number; d: number } | null {
  const x = YMD.exec((ymd ?? '').trim())
  if (!x) return null
  const y = +x[1], m = +x[2], d = +x[3]
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null
  return { y, m, d }
}

export function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
}

export function daysInMonth(y: number, m: number): number {
  return [31, isLeapYear(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]
}

const fmt = (y: number, m: number, d: number) =>
  `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`

const dayNum = (ymd: string) => {
  const p = parse(ymd)!
  return Date.UTC(p.y, p.m - 1, p.d) / 86_400_000
}

/** a → b 일수 */
export function daysBetweenYmd(a: string, b: string): number {
  return dayNum(b) - dayNum(a)
}

/** 'YYYY-MM-DD'의 n개월 뒤, 일자는 day(없으면 원래 일자). 없는 날짜는 그 달 말일로 당긴다 */
export function addMonthsClamped(ymd: string, n: number, day?: number | null): string {
  const p = parse(ymd)
  if (!p) return ''
  const idx = p.y * 12 + (p.m - 1) + n
  const y = Math.floor(idx / 12), m = (idx % 12) + 1
  const want = day && day >= 1 && day <= 31 ? day : p.d
  return fmt(y, m, Math.min(want, daysInMonth(y, m)))
}

/** a~b 구간 이자 일수 계수: Σ(일수 ÷ 그 해의 일수). daily365는 일수 ÷ 365 */
function dayFraction(a: string, b: string, basis: InterestBasis): number {
  const days = daysBetweenYmd(a, b)
  if (basis !== 'dailyActual') return days / 365
  let frac = 0
  let cur = a
  while (dayNum(cur) < dayNum(b)) {
    const y = parse(cur)!.y
    const nextYear = fmt(y + 1, 1, 1)
    const end = dayNum(nextYear) < dayNum(b) ? nextYear : b
    frac += daysBetweenYmd(cur, end) / (isLeapYear(y) ? 366 : 365)
    cur = end
  }
  return frac
}

/** 회차별 상환일 목록을 만드는 함수. 날짜 정보가 없으면 null */
function dueDateFn(loan: AmortLoan): ((seq: number) => string) | null {
  const first = parse(loan.firstPayDate)
    ? loan.firstPayDate!
    : parse(loan.startDate)
      ? addMonthsClamped(loan.startDate!, 1, loan.payDay)
      : null
  if (!first) return null
  const day = loan.payDay ?? parse(first)!.d
  return (seq) => addMonthsClamped(first, seq - 1, day)
}

// ── 중도상환수수료 ──

export interface PrepayFeeInput {
  amount: number
  /** 수수료율(%) */
  feePct: number
  /** 상환일 */
  date: string
  /** 대출 실행일 */
  startDate: string
  /** 수수료 면제일(이 날 이후 0) */
  waiverUntil: string
  /** true = 잔존기간 비례(남은 일수 ÷ 면제기간 일수), false = 면제일 전까지 정률 */
  sliding?: boolean
}

export function prepayFee(i: PrepayFeeInput): number {
  if (!(i.amount > 0) || !(i.feePct > 0)) return 0
  if (!parse(i.date) || !parse(i.waiverUntil)) return 0
  const left = daysBetweenYmd(i.date, i.waiverUntil)
  if (left <= 0) return 0
  const base = i.amount * (i.feePct / 100)
  if (!i.sliding || !parse(i.startDate)) return base
  const total = daysBetweenYmd(i.startDate, i.waiverUntil)
  if (total <= 0) return 0
  return base * Math.min(1, left / total)
}

// ── 스케줄 ──

const isAnnuity = (m: string) => m === '원리금균등' || m === '리볼빙'
const isEqualPrincipal = (m: string) => m === '원금균등'

export function buildSchedule(
  loan: AmortLoan,
  events: AmortEvent[] = [],
  actuals: ActualPayment[] = []
): AmortResult {
  const warnings: string[] = []
  const rows: AmortRow[] = []
  const won = loan.rounding === 'won'
  const roundInterest = (v: number) => (!won ? v : loan.interestRound === 'round' ? Math.round(v) : Math.floor(v))
  const roundAmt = (v: number) => (won ? Math.round(v) : v)
  const basis: InterestBasis = loan.interestBasis ?? 'monthly'
  const due = dueDateFn(loan)
  if (basis !== 'monthly' && !due) warnings.push('날짜 정보가 없어 이자를 월할로 계산했습니다')

  let bal = Math.max(0, loan.principal)
  let N = Math.max(0, Math.floor(loan.termMonths))
  let rate = Math.max(0, loan.annualRate)
  let method: string = loan.method
  let graceUntil = Math.max(0, Math.floor(loan.graceMonths ?? 0))
  if (graceUntil >= N && N > 0) {
    warnings.push('거치 기간이 대출 기간보다 깁니다 — 마지막 회차에 원금을 한꺼번에 상환합니다')
    graceUntil = N - 1
  }

  const empty: AmortResult = { rows, totalPrincipal: 0, totalInterest: 0, totalExtra: 0, totalFee: 0, totalPaid: 0, months: 0, lastDate: '', warnings }
  if (bal <= 0 || N <= 0) return empty

  // 날짜 이벤트 → 회차. 정기 조건 변경은 '그 날짜 이후 첫 회차', 중도상환은 '그 날짜 이전 마지막 회차'
  const seqOf = (e: AmortEvent): number | null => {
    if (e.seq && e.seq >= 1) return Math.floor(e.seq)
    if (!e.date || !due || !parse(e.date)) return null
    const t = dayNum(e.date)
    if (e.kind === 'prepay') {
      let s = 0
      while (s + 1 <= MAX_SEQ && dayNum(due(s + 1)) <= t) s++
      return s // 0이면 첫 회차 전 — 1회차 정기 상환 직후로 처리
    }
    let s = 1
    while (s < MAX_SEQ && dayNum(due(s)) < t) s++
    return s
  }
  const before = new Map<number, AmortEvent[]>() // 회차 계산 전에 적용
  const after = new Map<number, AmortEvent[]>()  // 회차 정기 상환 후에 적용 (중도상환)
  for (const e of events) {
    const s = seqOf(e)
    if (s === null) { warnings.push(`날짜를 회차로 바꿀 수 없는 이벤트를 건너뛰었습니다 (${e.kind})`); continue }
    if (e.kind === 'prepay') {
      const k = Math.max(1, s)
      after.set(k, [...(after.get(k) ?? []), e])
    } else {
      before.set(s, [...(before.get(s) ?? []), e])
    }
  }
  const actualBySeq = new Map(actuals.map((a) => [a.seq, a]))

  let pay = 0             // 원리금균등 회차 상환액
  let unit = 0            // 원금균등 회차 원금
  let recalc = true
  let useQuote = isAnnuity(method) && (loan.quotedPayment ?? 0) > 0
  let negWarned = false

  const recompute = (k: number) => {
    const left = Math.max(1, N - k + 1)
    if (isAnnuity(method)) pay = roundAmt(annuityPayment(bal, rate, left))
    if (isEqualPrincipal(method)) unit = roundAmt(bal / left)
  }

  for (let k = 1; k <= Math.min(N, MAX_SEQ) && bal > 0; k++) {
    for (const e of before.get(k) ?? []) {
      if (e.kind === 'rateChange') rate = Math.max(0, e.rate)
      else if (e.kind === 'additional') bal += Math.max(0, e.amount)
      else if (e.kind === 'extend') N = Math.max(k, Math.floor(e.termMonths))
      else if (e.kind === 'methodChange') method = e.method
      else if (e.kind === 'graceEnd') graceUntil = Math.min(graceUntil, k - 1)
      recalc = true
      useQuote = false
    }

    const inGrace = k <= graceUntil
    // 거치가 끝나는 첫 회차엔 남은 회차 기준으로 상환액을 정한다
    if (!inGrace && (recalc || k === graceUntil + 1)) {
      recompute(k)
      if (useQuote) pay = loan.quotedPayment!
      recalc = false
    }

    const date = due ? due(k) : ''
    let days: number | null = null
    let rawInterest: number
    if (basis !== 'monthly' && due) {
      const from = k === 1 ? (parse(loan.startDate) ? loan.startDate! : addMonthsClamped(date, -1)) : due(k - 1)
      days = daysBetweenYmd(from, date)
      rawInterest = bal * (rate / 100) * dayFraction(from, date, basis)
    } else {
      rawInterest = bal * (rate / 100 / 12)
    }

    let interest = roundInterest(rawInterest)
    let principal: number
    let fee = 0
    if (inGrace) principal = 0
    else if (isAnnuity(method)) {
      principal = pay - interest
      if (principal < 0) {
        principal = 0
        if (!negWarned) { warnings.push('월 상환액이 이자보다 적어 원금이 줄지 않는 회차가 있습니다'); negWarned = true }
      }
    } else if (isEqualPrincipal(method)) principal = unit
    else principal = 0 // 만기일시상환
    if (k === N) principal = bal // 마지막 회차 잔액 보정 (반올림 오차·만기일시 원금 포함)
    principal = Math.min(principal, bal)

    const actual = actualBySeq.get(k)
    const planned = actual ? { principal, interest } : undefined
    if (actual) {
      const ap = Math.min(Math.max(0, actual.principal), bal)
      // 실제 원금이 예정과 다르면 이후 회차는 실제 잔액에서 다시 계산(만기 유지)
      if (Math.abs(ap - principal) >= (won ? 1 : 1e-6)) { recalc = true; useQuote = false }
      principal = ap
      interest = Math.max(0, actual.interest)
      fee = Math.max(0, actual.fee ?? 0)
    }

    const opening = bal
    bal -= principal

    let extra = 0
    for (const e of after.get(k) ?? []) {
      if (e.kind !== 'prepay' || bal <= 0) continue
      const amt = Math.min(Math.max(0, e.amount), bal)
      if (amt < e.amount) warnings.push('중도상환 금액이 잔액보다 커서 잔액만큼만 상환했습니다')
      extra += amt
      bal -= amt
      fee += roundAmt(e.fee ?? amt * ((e.feePct ?? 0) / 100))
      if (e.mode === 'reduce') { recalc = true; useQuote = false }
    }
    if (bal < (won ? 1 : 1e-6)) bal = 0

    rows.push({
      seq: k, date, days, rate, opening, principal, interest,
      payment: principal + interest, extra, fee, closing: bal,
      grace: inGrace, status: actual ? 'paid' : 'scheduled',
      ...(planned ? { planned } : {})
    })
  }

  if (bal > 0) {
    warnings.push(N > MAX_SEQ ? `${MAX_SEQ}회차 안에 상환이 끝나지 않습니다` : '만기 회차 이후에도 잔액이 남습니다')
  }

  let totalPrincipal = 0, totalInterest = 0, totalExtra = 0, totalFee = 0
  for (const r of rows) {
    totalPrincipal += r.principal
    totalInterest += r.interest
    totalExtra += r.extra
    totalFee += r.fee
  }
  return {
    rows, totalPrincipal, totalInterest, totalExtra, totalFee,
    totalPaid: totalPrincipal + totalInterest + totalExtra + totalFee,
    months: rows.length,
    lastDate: rows.length ? rows[rows.length - 1].date : '',
    warnings
  }
}

/** seq 회차 상환 후 잔액 (0 = 시작 잔액, 스케줄보다 크면 0) */
export function balanceAfter(result: AmortResult, seq: number, startBalance: number): number {
  if (seq <= 0) return startBalance
  if (seq > result.rows.length) return result.rows.length ? result.rows[result.rows.length - 1].closing : startBalance
  return result.rows[seq - 1].closing
}

/** from~to 회차(포함)의 원금·이자·중도상환·수수료 합 */
export function sumRange(result: AmortResult, from: number, to: number) {
  let principal = 0, interest = 0, extra = 0, fee = 0
  for (const r of result.rows) {
    if (r.seq < from || r.seq > to) continue
    principal += r.principal; interest += r.interest; extra += r.extra; fee += r.fee
  }
  return { principal, interest, extra, fee }
}

export interface ScheduleCompare {
  interestSaved: number
  monthsSaved: number
  fee: number
  /** 이자 절감 − 수수료 */
  netSaved: number
}

export function compareSchedules(base: AmortResult, alt: AmortResult): ScheduleCompare {
  const interestSaved = base.totalInterest - alt.totalInterest
  const fee = alt.totalFee - base.totalFee
  return { interestSaved, monthsSaved: base.months - alt.months, fee, netSaved: interestSaved - fee }
}
