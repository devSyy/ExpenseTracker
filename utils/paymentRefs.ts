// 결제수단 이름을 저장해 둔 설정들의 이름 바꾸기·삭제 처리 — 분류 규칙, 저장한 필터, 카드 연결.
// 거래·수입/지출·정기 거래는 각 컴포저블의 remapPayment가 맡는다. 순수 함수(Vue 없음). 바뀐 것이 없으면 받은 값을 그대로 돌려준다.
import type { AutoRule } from './autoRules'
import { remapNameList } from './categoryRefs'
import type { SavedFilter } from './savedFilters'

/**
 * 분류 규칙이 지정하는 결제수단과 결제수단 조건. to가 null이면(삭제) 지정만 비운다(결제수단을 건드리지 않는 규칙이 된다).
 * 삭제할 때 조건은 그대로 둔다 — 조건을 지우면 규칙이 모든 결제수단에 적용되어 버린다.
 */
export function remapRulePayment(rules: AutoRule[], from: string, to: string | null): AutoRule[] {
  const hit = (r: AutoRule) => r.paymentMethod === from || (to !== null && !!r.whenPayments?.includes(from))
  if (!rules.some(hit)) return rules
  return rules.map((r) => {
    if (!hit(r)) return r
    const next = r.paymentMethod === from ? { ...r, paymentMethod: to ?? '' } : { ...r }
    if (to !== null && r.whenPayments) next.whenPayments = remapNameList(r.whenPayments, from, to)
    return next
  })
}

/** 저장한 필터의 결제수단 조건. 삭제된 결제수단 조건은 '전체'로 푼다 */
export function remapFilterPayment(filters: SavedFilter[], from: string, to: string | null): SavedFilter[] {
  if (!filters.some((f) => f.values.payment === from || f.values.payments.includes(from))) return filters
  return filters.map((f) => ({
    ...f,
    values: {
      ...f.values,
      payment: f.values.payment === from ? to ?? 'all' : f.values.payment,
      payments: remapNameList(f.values.payments, from, to)
    }
  }))
}

/** 카드에 연결된 결제수단 이름 바꾸기 */
export function renameCardLinks<T extends { linkedPaymentMethods?: string[] }>(cards: T[], from: string, to: string): T[] {
  if (!cards.some((c) => c.linkedPaymentMethods?.includes(from))) return cards
  return cards.map((c) => (c.linkedPaymentMethods?.includes(from) ? { ...c, linkedPaymentMethods: remapNameList(c.linkedPaymentMethods, from, to) } : c))
}
