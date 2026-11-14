// 맞벌이 몰아주기 비교 — 남은 기간 공용 지출을 누구 카드로 쓸지 경우별 공제액·절세액 (설계 §4-7)
// 규칙으로 단정하지 않는다: "문턱 낮은 쪽에 몰기"와 "세율 높은 쪽 공제가 더 값짐"이 부딪치므로 경우를 계산해 숫자만 보여 준다.
import { computeDeduction, taxSaving, type BucketAmounts, type DeductionResult } from './cardDeduction'
import type { DeductionRules } from './deductionRules'

export interface DualEarner {
  /** 지금까지 사용액 (공용 지출을 더하기 전) */
  usage: BucketAmounts
  salary: number
  childCount: number
  marginalRatePct: number
  cultureFallback?: { credit: number; debit: number }
  transitFallback?: { credit: number; debit: number }
}

export type DualKey = 'current' | 'allA' | 'allB' | 'best'

export interface DualScenario {
  key: DualKey
  /** A에게 가는 공용 지출 몫 (원) */
  toA: number
  toB: number
  results: [DeductionResult, DeductionResult]
  savings: [number, number]
  total: number
}

/** 공용 지출 x원을 구분 bucket으로 더했을 때의 공제 결과 */
function evalOne(e: DualEarner, x: number, bucket: 'credit' | 'debit', rules: DeductionRules): DeductionResult {
  const usage = { ...e.usage, [bucket]: e.usage[bucket] + x }
  return computeDeduction(usage, e.salary, rules, e.childCount, e.cultureFallback, e.transitFallback)
}

function scenario(key: DualKey, a: DualEarner, b: DualEarner, toA: number, shared: number, bucket: 'credit' | 'debit', rules: DeductionRules): DualScenario {
  const toB = shared - toA
  const ra = evalOne(a, toA, bucket, rules)
  const rb = evalOne(b, toB, bucket, rules)
  const sa = taxSaving(ra.deduction, a.marginalRatePct)
  const sb = taxSaving(rb.deduction, b.marginalRatePct)
  return { key, toA, toB, results: [ra, rb], savings: [sa, sb], total: sa + sb }
}

/**
 * 네 경우를 계산한다.
 *  - current: 지금까지 두 사람 사용액 비율대로 나눔 (둘 다 0이면 반반)
 *  - allA / allB: 한 사람에게 몰기
 *  - best: 나누는 몫을 1만 원(공용 지출이 크면 그보다 큰 단위) 간격으로 훑어 절세액 합이 가장 큰 몫.
 *    공제액은 몫에 대해 구간별 직선이라 꺾이는 점(문턱·한도 도달) 사이에서는 끝점이 최대다 — 간격 오차는 공제율 × 간격 이내.
 *    같으면 지금 비율에 가까운 몫.
 */
export function compareDual(a: DualEarner, b: DualEarner, shared: number, bucket: 'credit' | 'debit', rules: DeductionRules): DualScenario[] {
  const S = Math.max(0, Math.round(shared))
  const sumA = Object.values(a.usage).reduce((n, v) => n + v, 0)
  const sumB = Object.values(b.usage).reduce((n, v) => n + v, 0)
  const ratioA = sumA + sumB > 0 ? sumA / (sumA + sumB) : 0.5
  const curToA = Math.round(S * ratioA)
  const current = scenario('current', a, b, curToA, S, bucket, rules)
  const allA = scenario('allA', a, b, S, S, bucket, rules)
  const allB = scenario('allB', a, b, 0, S, bucket, rules)

  let best = current
  if (S > 0) {
    const step = Math.max(10_000, Math.ceil(S / 2000 / 10_000) * 10_000)
    const cands = new Set<number>([0, S, curToA])
    for (let x = 0; x < S; x += step) cands.add(x)
    for (const x of cands) {
      const s = scenario('best', a, b, x, S, bucket, rules)
      if (s.total > best.total || (s.total === best.total && Math.abs(x - curToA) < Math.abs(best.toA - curToA))) best = s
    }
  }
  return [current, allA, allB, { ...best, key: 'best' }]
}
