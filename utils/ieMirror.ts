// 수입/지출 관리 항목 ↔ 대시보드 미러 거래의 값 맞추기 규칙. 순수 함수(Vue 없음).
import type { Transaction } from './types'

export interface IePatch { kind?: '수입' | '지출'; category?: string; paymentMethod?: string; note?: string }

/**
 * 대시보드에서 미러 거래를 고쳤을 때 원본 항목에 되돌려 쓸 값. 바뀐 것이 없으면 null.
 * 카테고리가 바뀌면 구분(수입/지출)도 그 유형을 따른다 — 두면 대시보드는 수입, 수입/지출 화면은 지출로 센다.
 */
export function mirrorPatch(before: Transaction, after: Transaction, isIncome: (category: string) => boolean): IePatch | null {
  const p: IePatch = {}
  if (after.category !== before.category) {
    p.category = after.category
    p.kind = isIncome(after.category) ? '수입' : '지출'
  }
  if (after.paymentMethod !== before.paymentMethod) p.paymentMethod = after.paymentMethod
  if ((after.note ?? '') !== (before.note ?? '')) p.note = after.note ?? ''
  return Object.keys(p).length > 0 ? p : null
}

/**
 * 원본에서 새로 만든 미러 행(next)에 기존 미러 행(old)의 대시보드 전용 값을 이어 붙인다.
 *  - 지출 제외: 사용자가 켠 것은 유지. 단 수입이라 자동으로 켜졌던 것은 수입이 아닌 카테고리로 바뀌면 푼다
 *    (두면 지출 합계에서 계속 빠진다 — useExpenses.withCategory와 같은 규칙)
 *  - 구분(고정비/변동비): 원본 항목에 없는 값이라 카테고리가 그대로면 대시보드에서 고른 값을 유지한다
 */
export function mergeMirror(old: Transaction, next: Transaction, isIncome: (category: string) => boolean): Transaction {
  const releasedIncome = !old.autoExcludeApplied && isIncome(old.category) && !isIncome(next.category)
  return {
    ...old,
    ...next,
    excluded: old.excluded === true && !releasedIncome ? true : next.excluded,
    costType: old.category === next.category ? old.costType : next.costType
  }
}
