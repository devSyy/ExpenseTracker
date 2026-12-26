// 구성원별 금액 나누기 — 대시보드 수입·지출·저축 구성에서 쓰는 순수 함수.
// 구성원은 거래를 '올린 사람'(useExpenses.ownerOf)이다 — 실제로 쓴 사람과 다를 수 있다.

/** 구성원 ID → 금액 (저축은 인출을 뺀 순액이라 음수일 수 있다) */
export type MemberAmounts = Record<string, number>

export interface MemberRow {
  id: string
  name: string
  color: string
  amount: number
  /** 구성비(0~1). 음수가 섞였거나 합계가 0이면 비율이 뜻이 없으므로 null */
  share: number | null
}

/** 여러 묶음의 구성원별 금액을 더한다 */
export function mergeMemberAmounts(list: ReadonlyArray<MemberAmounts | undefined>): MemberAmounts {
  const out: MemberAmounts = {}
  for (const amounts of list) {
    for (const [id, v] of Object.entries(amounts ?? {})) out[id] = (out[id] ?? 0) + v
  }
  return out
}

/** 화면에 보일 구성원별 행 — 가족 목록 순서대로, 금액이 없는 구성원은 0. 2명 미만이면 나눌 것이 없어 빈 배열 */
export function memberRows(
  amounts: MemberAmounts | undefined,
  members: ReadonlyArray<{ id: string; name: string; color: string }>
): MemberRow[] {
  if (members.length < 2) return []
  const values = members.map((m) => amounts?.[m.id] ?? 0)
  const total = values.reduce((s, v) => s + v, 0)
  const canShare = total > 0 && values.every((v) => v >= 0)
  return members.map((m, i) => ({
    id: m.id, name: m.name, color: m.color, amount: values[i]!, share: canShare ? values[i]! / total : null
  }))
}
