// 수동 환불 — 사용자가 원래 결제에 연결해 직접 입력한 환불. 순수 함수(Vue 없음).
//
// 환불은 '환불' 카테고리의 별도 거래로 추가되고 refundOf로 원래 결제를 가리킨다. 두 거래의 금액은 바꾸지 않고,
// 합계를 계산할 때만 원래 결제에서 환불액을 뺀다 → 일부만 환불받은 경우도 쓴 만큼만 지출로 남는다.
// 업로드 파일의 자동 짝(refund·refundPair, utils/refund.ts)과는 별개라 '환불 다시 판정'이 건드리지 않는다.
// refundOf를 모르는 이전 버전에서는 보통의 '환불' 거래로 보인다(원래 결제는 전액 지출로 남는다).
import { REFUND_CATEGORY, type Transaction } from './types'

/** 원래 결제 id → 직접 입력한 환불 합계. '환불' 카테고리를 벗어난 거래는 세지 않는다 */
export function refundedAmounts(list: readonly Transaction[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const t of list) {
    if (t.refundOf && t.category === REFUND_CATEGORY) m.set(t.refundOf, (m.get(t.refundOf) ?? 0) + (Number(t.amount) || 0))
  }
  return m
}

/**
 * 계산용 목록에서 원래 결제의 금액을 환불액만큼 줄인다. 전액 환불된 결제는 뺀다.
 * 나눈 거래(splits)는 몫도 같은 비율로 줄인다(반올림 오차는 누적으로 맞춰 합계가 정확하다). 줄일 것이 없으면 같은 배열.
 */
export function applyManualRefunds(list: Transaction[], refunded: ReadonlyMap<string, number>, skip: (t: Transaction) => boolean = () => false): Transaction[] {
  if (refunded.size === 0) return list
  const out: Transaction[] = []
  for (const t of list) {
    const back = skip(t) ? 0 : refunded.get(t.id) ?? 0
    if (back <= 0) { out.push(t); continue }
    const left = t.amount - back
    if (left <= 0) continue
    let seen = 0, given = 0
    const splits = t.splits?.map((p) => {
      seen += p.amount
      const upto = Math.round((seen * left) / t.amount)
      const amount = upto - given
      given = upto
      return { ...p, amount }
    }).filter((p) => p.amount > 0)
    out.push({ ...t, amount: left, ...(splits ? { splits } : {}) })
  }
  return out
}
