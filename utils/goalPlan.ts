// 목표 저축 플래너 — 순수 계산.
//
// 가정: 월 복리(연이율 ÷ 12), 매월 말 납입, 세전 단순 추정. 실제 상품의 이자 계산과는 차이가 날 수 있다.

export interface SavingsGoal {
  id: string
  name: string
  targetAmount: number
  /** 목표일 'YYYY-MM-DD' */
  targetDate: string
  /** 이미 모아 둔 금액(직접 입력) */
  startAmount: number
  /** 계획 중인 월 저축액 */
  monthlyContribution: number
  /** 예상 연 수익률(%) */
  annualRate: number
  /** 진행률에 합산할 예금/적금 상품 id — 해당 상품의 납입 누계가 현재 금액에 더해진다 */
  linkedProductIds: string[]
  note: string
  createdAt: string
}

export type GoalStatus = 'done' | 'ahead' | 'on-track' | 'behind' | 'no-plan'

export interface GoalPlan {
  current: number
  remaining: number
  progress: number
  monthsLeft: number
  /** 목표일까지 목표를 채우기 위해 필요한 월 저축액 */
  requiredMonthly: number
  /** 계획한 월 저축액으로 목표에 닿는 시점까지의 개월 수(못 닿으면 null) */
  monthsToReach: number | null
  /** 도달 예상일 'YYYY-MM-DD' */
  reachDate: string | null
  /** 목표일 시점 예상 금액 */
  projectedAtTarget: number
  /** 목표일 시점 부족(−)/초과(+) 금액 */
  gap: number
  status: GoalStatus
  /** 차트용: 월별 예상 잔액 (현재 계획 / 필요 월액 기준) */
  series: { month: number; plan: number; required: number }[]
}

function ymdParts(s: string): [number, number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '')
  return m ? [+m[1], +m[2], +m[3]] : null
}

/** from → to 사이 개월 수(올림). 목표일이 지났거나 같으면 0 */
export function monthsBetween(fromYmd: string, toYmdStr: string): number {
  const a = ymdParts(fromYmd), b = ymdParts(toYmdStr)
  if (!a || !b) return 0
  let m = (b[0] - a[0]) * 12 + (b[1] - a[1])
  if (b[2] > a[2]) m += 1 // 일이 넘어가면 한 번 더 납입 기회가 있다고 본다
  return Math.max(0, m)
}

export function addMonthsYmd(ymd: string, n: number): string {
  const p = ymdParts(ymd)
  if (!p) return ymd
  const total = p[0] * 12 + (p[1] - 1) + n
  const y = Math.floor(total / 12), mo = (total % 12) + 1
  const last = new Date(y, mo, 0).getDate()
  const d = Math.min(p[2], last)
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/** n개월 후 예상 금액 = 현재액×(1+r)^n + 월납입×((1+r)^n−1)/r */
export function futureValue(current: number, monthly: number, annualRatePct: number, n: number): number {
  const r = annualRatePct / 100 / 12
  if (n <= 0) return current
  if (r === 0) return current + monthly * n
  const f = Math.pow(1 + r, n)
  return current * f + monthly * ((f - 1) / r)
}

/** 목표를 n개월 안에 채우기 위한 월 저축액 */
export function requiredMonthly(current: number, target: number, annualRatePct: number, n: number): number {
  if (current >= target) return 0
  if (n <= 0) return Math.max(0, target - current)
  const r = annualRatePct / 100 / 12
  if (r === 0) return (target - current) / n
  const f = Math.pow(1 + r, n)
  const need = target - current * f
  return need <= 0 ? 0 : (need * r) / (f - 1)
}

export function planGoal(g: SavingsGoal, linkedPaid: number, todayYmd: string): GoalPlan {
  const current = Math.max(0, g.startAmount || 0) + Math.max(0, linkedPaid || 0)
  const target = Math.max(0, g.targetAmount || 0)
  const remaining = Math.max(0, target - current)
  const progress = target > 0 ? Math.min(1, current / target) : 0
  const monthsLeft = g.targetDate ? monthsBetween(todayYmd, g.targetDate) : 0
  const rate = g.annualRate || 0
  const monthly = Math.max(0, g.monthlyContribution || 0)

  const required = target > 0 && g.targetDate ? requiredMonthly(current, target, rate, monthsLeft) : 0

  // 계획대로 저축했을 때 목표에 닿는 시점
  let monthsToReach: number | null = null
  if (current >= target && target > 0) monthsToReach = 0
  else if (monthly > 0 || (current > 0 && rate > 0)) {
    let bal = current
    const r = rate / 100 / 12
    for (let m = 1; m <= 1200; m++) {
      bal = bal * (1 + r) + monthly
      if (bal >= target) { monthsToReach = m; break }
    }
  }
  const reachDate = monthsToReach === null ? null : addMonthsYmd(todayYmd, monthsToReach)
  const projectedAtTarget = futureValue(current, monthly, rate, monthsLeft)
  const gap = projectedAtTarget - target

  let status: GoalStatus
  if (target > 0 && current >= target) status = 'done'
  else if (monthly <= 0 && current <= 0) status = 'no-plan'
  else if (!g.targetDate) status = monthsToReach === null ? 'no-plan' : 'on-track'
  else if (gap >= 0) status = monthsToReach !== null && monthsLeft > 0 && monthsToReach <= monthsLeft * 0.9 ? 'ahead' : 'on-track'
  else status = 'behind'

  const span = Math.max(monthsLeft, monthsToReach ?? 0, 1)
  const horizon = Math.min(span, 600)
  const step = Math.max(1, Math.ceil(horizon / 60))
  const series: GoalPlan['series'] = []
  for (let m = 0; m <= horizon; m += step) {
    series.push({
      month: m,
      plan: futureValue(current, monthly, rate, m),
      required: futureValue(current, required, rate, m)
    })
  }
  if (series[series.length - 1].month !== horizon) {
    series.push({ month: horizon, plan: futureValue(current, monthly, rate, horizon), required: futureValue(current, required, rate, horizon) })
  }
  return { current, remaining, progress, monthsLeft, requiredMonthly: required, monthsToReach, reachDate, projectedAtTarget, gap, status, series }
}
