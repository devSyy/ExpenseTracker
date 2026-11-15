// 근로자별 공제 여유·초과 — 한도 도달 사용액과 초과분 (보고서 docs/구성원별_공제한도_초과추천_분석보고서_2026-11-15.md §4)
//  - 공제 기준금액: 총급여 × 25% (DeductionResult.threshold)
//  - 최대 공제액: 기본한도 + 추가한도
//  - 한도 도달 사용액: 지금 결제 구성(구분별 비율) 그대로 늘려 갈 때 기본한도를 처음 채우는 사용액
//  - 초과분: 기본한도를 넘은 일반 사용액. 추가 대상 구분(전통시장·대중교통 등)은 추가한도가 남아 있는 동안 빼고,
//           추가한도까지 다 찼으면 그 구분도 넘친 만큼 초과로 센다.
import { computeDeduction, emptyAmounts, type BucketAmounts, type DeductionResult } from './cardDeduction'
import { RATED_BUCKETS, type DeductionRules } from './deductionRules'

export interface HeadroomInput {
  /** 구분별 사용액 (computeDeduction에 넘기는 값 그대로 — 문화·교통 되돌리기 전) */
  usage: BucketAmounts
  salary: number | null
  childCount: number
  cultureFallback?: { credit: number; debit: number }
  transitFallback?: { credit: number; debit: number }
}

export interface Headroom {
  /** 공제 기준금액 */
  threshold: number
  /** 최대 공제액 = 기본한도 + 추가한도 */
  maxDeduction: number
  baseLimit: number
  extraLimit: number
  /** 한도 도달 사용액 — 총급여가 없으면 0 */
  reachUsage: number
  /** 공제 대상 사용액 */
  totalUsage: number
  /** 초과분 (원) */
  excess: number
  /** 한도에 잘려 받지 못한 공제 가능액 (참고) */
  wastedEligible: number
}

const scale = (u: BucketAmounts, t: number): BucketAmounts => {
  const out = emptyAmounts()
  for (const b of RATED_BUCKETS) out[b] = u[b] * t
  return out
}
const scaleFb = (f: { credit: number; debit: number } | undefined, t: number) => (f ? { credit: f.credit * t, debit: f.debit * t } : undefined)

function run(x: HeadroomInput, rules: DeductionRules, t: number): DeductionResult {
  return computeDeduction(scale(x.usage, t), x.salary, rules, x.childCount, scaleFb(x.cultureFallback, t), scaleFb(x.transitFallback, t))
}

/**
 * 지금 구성 그대로 몇 배 써야 기본한도를 채우는지(t)를 이분 탐색한다. 기본공제는 t에 대해 늘기만 하므로 이분 탐색이 맞다.
 * 사용액이 없거나 공제 기준금액 전이면 신용카드만 쓴다고 보고 계산한다(가장 흔한 경우, 구성 추정이 불안정).
 */
export function reachUsageOf(x: HeadroomInput, rules: DeductionRules): number {
  if (x.salary === null || x.salary <= 0) return 0
  const total = RATED_BUCKETS.reduce((n, b) => n + Math.max(0, x.usage[b] || 0), 0)
  // 공제 기준금액 전이면 지금까지 쓴 것만으로는 결제 구성을 알기 어렵다(예: 체크·교통 몇만 원뿐) —
  // 그 구성으로 늘리면 한도 도달 사용액이 실제보다 작게 나오므로 신용카드만 쓴다고 보고 계산한다.
  const r0 = computeDeduction(emptyAmounts(), x.salary, rules, x.childCount)
  if (total <= 0 || total < r0.threshold) {
    return Math.round(r0.threshold + (rules.rates.credit > 0 ? r0.baseLimit / rules.rates.credit : 0))
  }
  const reached = (t: number) => { const r = run(x, rules, t); return r.base >= r.baseLimit - 1e-6 }
  let lo = 0
  let hi = 1
  while (!reached(hi)) {
    lo = hi
    hi *= 2
    if (hi > 1e6) return Infinity // 공제율이 모두 0 등 — 한도에 닿지 않음
  }
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2
    if (reached(mid)) hi = mid
    else lo = mid
  }
  return Math.round(hi * total)
}

export function headroomOf(x: HeadroomInput, rules: DeductionRules, result?: DeductionResult): Headroom {
  const r = result ?? computeDeduction(x.usage, x.salary, rules, x.childCount, x.cultureFallback, x.transitFallback)
  const base: Headroom = {
    threshold: r.threshold,
    maxDeduction: r.baseLimit + r.extraLimit,
    baseLimit: r.baseLimit,
    extraLimit: r.extraLimit,
    reachUsage: 0,
    totalUsage: r.totalUsage,
    excess: 0,
    wastedEligible: Math.max(0, r.eligible - r.deduction)
  }
  if (r.status === 'noSalary') return base
  const reach = reachUsageOf(x, rules)
  base.reachUsage = Number.isFinite(reach) ? reach : 0
  if (r.base < r.baseLimit || !Number.isFinite(reach) || r.totalUsage <= reach) return base

  // 한도 도달 지점 너머의 사용액은 지금 구성 비율 그대로 나뉜다 (computeDeduction이 되돌린 뒤의 r.usage 기준)
  const over = r.totalUsage - reach
  const f = over / r.totalUsage
  let nonExtraOver = 0
  let extraOver = 0
  let extraOverRateSum = 0
  for (const b of RATED_BUCKETS) {
    const o = r.usage[b] * f
    if (r.extraBuckets.includes(b)) { extraOver += o; extraOverRateSum += o * rules.rates[b] } else nonExtraOver += o
  }
  let extraExcess = 0
  if (extraOver > 0 && r.extraLimit > 0 && r.extra >= r.extraLimit - 0.5 && r.extraCap > r.extraLimit) {
    const avgRate = extraOverRateSum / extraOver
    extraExcess = avgRate > 0 ? Math.min(extraOver, (r.extraCap - r.extraLimit) / avgRate) : extraOver
  }
  base.excess = Math.round(nonExtraOver + extraExcess)
  return base
}
