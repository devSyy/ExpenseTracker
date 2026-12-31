// 카테고리 이름을 저장해 둔 설정들의 이름 바꾸기·삭제 처리 — 정기 거래, 분류 규칙, 카테고리 예산, 저장한 필터, 미분류 목록, 소득공제 구분.
// 거래와 수입/지출 항목은 각 컴포저블의 remapCategory가 맡는다. 순수 함수(Vue 없음). 바뀐 것이 없으면 받은 값을 그대로 돌려준다.
import type { SavedFilter } from './savedFilters'

/** 규칙 목록(정기 거래·분류 규칙)의 카테고리를 to로 바꾼다 */
export function remapRuleCategory<T extends { category: string }>(rules: T[], from: string, to: string): T[] {
  return rules.some((r) => r.category === from) ? rules.map((r) => (r.category === from ? { ...r, category: to } : r)) : rules
}

/** 이름(카테고리·결제수단)이 키인 표. to가 null이면(삭제) 그 칸을 지운다. 새 이름에 이미 값이 있으면 그 값을 지킨다 */
export function remapNameKeys<V>(map: Record<string, V>, from: string, to: string | null): Record<string, V> {
  if (!Object.hasOwn(map, from)) return map
  const { [from]: value, ...rest } = map
  return to === null || Object.hasOwn(rest, to) ? rest : { ...rest, [to]: value! }
}

/** 이름(카테고리·결제수단) 목록. to가 null이면 뺀다 */
export function remapNameList(list: string[], from: string, to: string | null): string[] {
  if (!list.includes(from)) return list
  return [...new Set(list.flatMap((c) => (c !== from ? [c] : to === null ? [] : [to])))]
}

/** 저장한 필터의 카테고리 조건. 삭제된 카테고리 조건은 '전체'로 푼다 */
export function remapFilterCategory(filters: SavedFilter[], from: string, to: string | null): SavedFilter[] {
  if (!filters.some((f) => f.values.category === from || f.values.categories.includes(from))) return filters
  return filters.map((f) => ({
    ...f,
    values: {
      ...f.values,
      category: f.values.category === from ? to ?? 'all' : f.values.category,
      categories: remapNameList(f.values.categories, from, to)
    }
  }))
}
