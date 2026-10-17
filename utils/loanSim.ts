// 대출 상환 시뮬레이터 — 순수 계산. 화면/저장소에 의존하지 않는다.
//
// 가정(화면에도 그대로 안내한다)
//  - 월 이자 = 잔액 × 연이율 ÷ 12 (단리 월할). 실제 일할 계산·휴일 이연과는 차이가 날 수 있다.
//  - 상환은 매월 말 1회. 추가 납입·목돈 상환도 그 달 정기 상환과 함께 처리한다.
//  - 만기(remainingMonths)까지 못 갚은 잔액은 만기에 한꺼번에 상환(balloon)한다.
//  - 중도상환수수료 = (목돈 + 추가 납입 원금) × 수수료율. 이자 절감액에서 뺀 순절감액을 따로 보여 준다.

export type LoanMethod = '원리금균등' | '원금균등' | '만기일시상환' | string

export interface SimLoan {
  balance: number
  /** 연 이율(%) */
  rate: number
  method: LoanMethod
  /** 만기까지 남은 개월 수 */
  remainingMonths: number
  /** 현재 월 상환액(원리금균등일 때). 0이면 잔액·금리·기간으로 계산한다 */
  monthlyPayment?: number
}

export interface SimScenario {
  /** 매월 정기 상환액에 얹는 추가 원금 납입 */
  extraMonthly?: number
  /** 목돈 상환 금액 / 상환 시점(1 = 첫 달 말) */
  lumpSum?: number
  lumpMonth?: number
  /** 금리 변동(%p). 0이면 변동 없음 — 1개월차부터 적용되고 상환액은 남은 기간 기준으로 재계산된다 */
  rateDelta?: number
  /** 중도상환수수료율(%) */
  feePct?: number
  /** 목돈/추가 납입 후 'shorten' = 상환액 유지·기간 단축, 'reduce' = 기간 유지·상환액 감소 */
  after?: 'shorten' | 'reduce'
}

export interface SimRow {
  month: number
  payment: number
  principal: number
  interest: number
  balance: number
}

export interface SimResult {
  rows: SimRow[]
  totalInterest: number
  totalPaid: number
  /** 마지막 상환이 일어난 개월 수 */
  months: number
  fee: number
  /** 정기 상환액만으로 이자도 못 갚는 경우 등 계산이 비정상일 때 */
  warning: string | null
}

const MAX_MONTHS = 600

/** 원리금균등 월 상환액 */
export function annuityPayment(balance: number, annualRatePct: number, months: number): number {
  if (balance <= 0 || months <= 0) return 0
  const r = annualRatePct / 100 / 12
  if (r === 0) return balance / months
  const f = Math.pow(1 + r, months)
  return (balance * r * f) / (f - 1)
}

export function simulate(loan: SimLoan, sc: SimScenario = {}): SimResult {
  const N = Math.max(0, Math.floor(loan.remainingMonths))
  const rows: SimRow[] = []
  let bal = Math.max(0, loan.balance)
  const rate = Math.max(0, loan.rate + (sc.rateDelta ?? 0))
  const r = rate / 100 / 12
  const extra = Math.max(0, sc.extraMonthly ?? 0)
  const lump = Math.max(0, sc.lumpSum ?? 0)
  const lumpMonth = Math.max(1, Math.floor(sc.lumpMonth ?? 1))
  const after = sc.after ?? 'shorten'
  let totalInterest = 0, totalPaid = 0, prepaid = 0
  let warning: string | null = null
  if (bal <= 0 || N <= 0) return { rows, totalInterest: 0, totalPaid: 0, months: 0, fee: 0, warning: null }

  const isAnnuity = loan.method === '원리금균등' || loan.method === '리볼빙'
  const isEqualPrincipal = loan.method === '원금균등'
  // 원리금균등 상환액: 금리가 바뀌면 남은 기간 기준으로 재계산, 아니면 현재 상환액(없으면 계산)
  let pay = isAnnuity
    ? ((sc.rateDelta ?? 0) !== 0 || !(loan.monthlyPayment && loan.monthlyPayment > 0)
        ? annuityPayment(bal, rate, N)
        : loan.monthlyPayment!)
    : 0
  let principalUnit = isEqualPrincipal ? bal / N : 0

  const limit = Math.min(MAX_MONTHS, Math.max(N, 1))
  for (let m = 1; m <= limit && bal > 0.5; m++) {
    const interest = bal * r
    let principal = 0
    if (isAnnuity) {
      principal = pay - interest
      if (principal < 0) { principal = 0; warning = '월 상환액이 이자보다 적어 원금이 줄지 않는 구간이 있습니다' }
    } else if (isEqualPrincipal) {
      principal = principalUnit
    } else {
      principal = 0 // 만기일시상환: 이자만 낸다
    }
    if (m === N) principal = bal // 만기에 잔액 전액 상환 (balloon 포함)
    principal = Math.min(principal, bal)
    let paidPrincipal = principal
    let rem = bal - principal

    // 추가 납입 / 목돈 상환 (정기 상환 뒤 남은 잔액 한도 내)
    let early = Math.min(extra, rem)
    rem -= early
    if (m === lumpMonth && lump > 0) {
      const l = Math.min(lump, rem)
      early += l
      rem -= l
    }
    paidPrincipal += early
    prepaid += early
    const payment = interest + paidPrincipal
    totalInterest += interest
    totalPaid += payment
    bal = rem
    rows.push({ month: m, payment, principal: paidPrincipal, interest, balance: Math.max(0, bal) })

    // 기간 유지·상환액 감소 모드: 조기 상환이 있었던 달 다음부터 남은 기간 기준으로 재계산
    if (early > 0 && after === 'reduce' && bal > 0 && m < N) {
      const left = N - m
      if (isAnnuity) pay = annuityPayment(bal, rate, left)
      if (isEqualPrincipal) principalUnit = bal / left
    }
  }
  if (rows.length >= MAX_MONTHS && bal > 0.5) warning = '600개월 안에 상환이 끝나지 않습니다'
  const fee = prepaid * ((sc.feePct ?? 0) / 100)
  return {
    rows,
    totalInterest,
    totalPaid: totalPaid + fee,
    months: rows.length,
    fee,
    warning
  }
}

export interface SimCompare {
  base: SimResult
  scenario: SimResult
  interestSaved: number
  monthsSaved: number
  /** 이자 절감액 − 중도상환수수료 */
  netSaved: number
}

export function compare(loan: SimLoan, sc: SimScenario): SimCompare {
  // 기준선: 금리 변동·추가 납입 없이 현재 조건 그대로
  const base = simulate(loan, {})
  const scenario = simulate(loan, sc)
  const interestSaved = base.totalInterest - scenario.totalInterest
  return {
    base,
    scenario,
    interestSaved,
    monthsSaved: base.months - scenario.months,
    netSaved: interestSaved - scenario.fee
  }
}

/** 개월 수 → '3년 4개월' */
export function formatMonths(m: number): string {
  if (!Number.isFinite(m) || m <= 0) return '0개월'
  const y = Math.floor(m / 12), mm = m % 12
  return [y > 0 ? `${y}년` : '', mm > 0 ? `${mm}개월` : ''].filter(Boolean).join(' ')
}
