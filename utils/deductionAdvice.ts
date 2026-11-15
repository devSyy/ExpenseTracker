// 공제 한도를 넘는 근로자의 남은 기간 지출을 다른 근로자 카드로 옮기라는 추천
// (보고서 docs/구성원별_공제한도_초과추천_분석보고서_2026-11-15.md §5)
//  - 연말 예상 사용액 기준. 이미 쓴 돈은 옮길 수 없으므로 옮길 금액은 '남은 기간 예상 사용액'을 넘지 않는다.
//  - 받는 쪽이 연말까지 공제 기준금액을 못 넘으면 옮겨도 이득이 0 — 한계 공제율 비교가 아니라
//    옮길 금액 전체를 넣어 두 사람 절세액 합을 비교한다(compareDual).
//  - 맞벌이 배우자는 서로 합산할 수 없으므로 추천은 '받는 사람 본인 명의 카드로 결제'다.
import { computeDeduction, taxSaving, type BucketAmounts } from './cardDeduction'
import { compareDual, type DualEarner } from './dualDeduction'
import { headroomOf } from './deductionHeadroom'
import type { DeductionRules } from './deductionRules'

export interface AdviceEarner {
  id: string
  name: string
  salary: number | null
  childCount: number
  marginalRatePct: number
  /** 연말 예상 구분별 사용액 (computeDeduction에 넘기는 값) */
  projectedUsage: BucketAmounts
  /** 남은 기간 예상 사용액 (월평균 × 남은 개월) */
  remaining: number
  cultureFallback?: { credit: number; debit: number }
  transitFallback?: { credit: number; debit: number }
}

export interface ShiftAdvice {
  fromId: string
  toId: string
  /** 받는 사람 카드로 옮길 금액 (원) */
  amount: number
  /** 옮길 지출의 결제수단 구분 (보내는 사람이 주로 쓰는 쪽) */
  bucket: 'credit' | 'debit'
  /** 절세액 합 증가 (원) */
  gain: number
  /** 옮기기 전·후 두 사람 절세액 합 */
  before: number
  after: number
  /** 보내는 사람의 연말 예상 초과분 */
  fromExcess: number
  /** 받는 사람이 기본한도 여유 구간이라 체크카드로 쓰면 더 유리한지 + 그때 추가로 늘어나는 절세액 */
  preferDebit: boolean
  debitBonus: number
}

export interface AdviceOptions {
  /** 이보다 이득이 작으면 추천하지 않음 (원) */
  minGain?: number
  /** 이보다 옮길 금액이 작으면 추천하지 않음 (원) */
  minAmount?: number
}

const MAN = 10_000

function toDual(e: AdviceEarner, usage: BucketAmounts): DualEarner {
  return {
    usage, salary: e.salary ?? 0, childCount: e.childCount, marginalRatePct: e.marginalRatePct,
    cultureFallback: e.cultureFallback, transitFallback: e.transitFallback
  }
}

/** bucket에서 amount를 뺀다 — 모자라면 다른 일반 구분(신용/체크)에서 마저 뺀다 */
function withoutAmount(u: BucketAmounts, amount: number, bucket: 'credit' | 'debit'): BucketAmounts {
  const out = { ...u }
  const other = bucket === 'credit' ? 'debit' : 'credit'
  const a = Math.min(out[bucket], amount)
  out[bucket] -= a
  out[other] = Math.max(0, out[other] - (amount - a))
  return out
}

/** 근로자별 추천 — 보내는 사람마다 이득이 가장 큰 받는 사람 하나. 이득 큰 순 */
export function adviseShift(earners: readonly AdviceEarner[], rules: DeductionRules, opts: AdviceOptions = {}): ShiftAdvice[] {
  const minGain = opts.minGain ?? 10_000
  const minAmount = opts.minAmount ?? 10 * MAN
  const valid = earners.filter((e) => e.salary !== null && e.salary > 0)
  if (valid.length < 2) return []
  const out: ShiftAdvice[] = []

  for (const a of valid) {
    const h = headroomOf({ usage: a.projectedUsage, salary: a.salary, childCount: a.childCount, cultureFallback: a.cultureFallback, transitFallback: a.transitFallback }, rules)
    if (h.excess <= 0) continue
    const S = Math.floor(Math.min(h.excess, Math.max(0, a.remaining)) / MAN) * MAN
    if (S < minAmount) continue
    const bucket: 'credit' | 'debit' = a.projectedUsage.credit >= a.projectedUsage.debit ? 'credit' : 'debit'
    const aRest = toDual(a, withoutAmount(a.projectedUsage, S, bucket))

    let best: ShiftAdvice | null = null
    for (const b of valid) {
      if (b.id === a.id) continue
      const sc = compareDual(aRest, toDual(b, b.projectedUsage), S, bucket, rules)
      const keep = sc.find((s) => s.key === 'allA')!
      const top = sc.find((s) => s.key === 'best')!
      const gain = top.total - keep.total
      if (gain < minGain || top.toB <= 0) continue
      // 받는 쪽이 기본한도 여유 구간이면 체크카드(공제율 높음)로 쓰는 편이 더 낫다 — 그때의 추가 이득
      const rb = top.results[1]
      let preferDebit = false
      let debitBonus = 0
      if (bucket === 'credit' && rb.status === 'baseRoom' && rules.rates.debit > rules.rates.credit) {
        const u = { ...b.projectedUsage, debit: b.projectedUsage.debit + top.toB }
        const rd = computeDeduction(u, b.salary, rules, b.childCount, b.cultureFallback, b.transitFallback)
        debitBonus = taxSaving(rd.deduction, b.marginalRatePct) - top.savings[1]
        preferDebit = debitBonus > 0
      }
      const cand: ShiftAdvice = {
        fromId: a.id, toId: b.id, amount: top.toB, bucket, gain,
        before: keep.total, after: top.total, fromExcess: h.excess, preferDebit, debitBonus
      }
      if (!best || cand.gain > best.gain) best = cand
    }
    if (best) out.push(best)
  }
  return out.sort((x, y) => y.gain - x.gain)
}

/** 받침이 있으면 a, 없으면 b — 이름 뒤 조사(은/는) */
function josa(word: string, withBatchim: string, without: string): string {
  const c = word.charCodeAt(word.length - 1)
  if (c < 0xac00 || c > 0xd7a3) return `${word}${without}`
  return `${word}${(c - 0xac00) % 28 > 0 ? withBatchim : without}`
}
const manText = (n: number): string => `${Math.round(n / MAN).toLocaleString('ko-KR')}만`
const wonText = (n: number): string => `${Math.round(n).toLocaleString('ko-KR')}`

/** 화면 문구 — cards: 받는 사람 카드 이름(추천용, 앞쪽부터) */
export function adviceMessage(a: ShiftAdvice, nameOf: (id: string) => string, cards: readonly string[] = []): string {
  const from = nameOf(a.fromId)
  const to = nameOf(a.toId)
  const cardText = cards.length ? `(${cards.slice(0, 2).join(', ')})` : ''
  const debit = a.preferDebit && a.debitBonus >= MAN ? ` ${to}의 체크카드로 쓰면 약 ${wonText(a.debitBonus)}원 더 늘어요.` : ''
  return `${josa(from, '은', '는')} 연말까지 기본한도를 넘어 약 ${manText(a.fromExcess)} 원이 공제에 도움이 안 될 것으로 보여요. ` +
    `남은 기간 지출 약 ${manText(a.amount)} 원을 ${to} 명의 카드${cardText}로 결제하면 올해 절세액이 약 ${wonText(a.gain)}원 늘어요.${debit}`
}
