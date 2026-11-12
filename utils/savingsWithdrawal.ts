// 저축 인출 — 저축 유형 카테고리의 거래 중 "모은 돈을 꺼낸" 거래.
//
// 저축 카테고리 거래는 금액 부호와 무관하게 저축(+)으로 센다 (통장에서 적금으로 빠져나간 돈이 음수로
// 찍히기 때문). 그래서 부호로는 인출을 가릴 수 없고, 거래에 사용자가 붙인 표시(savingsWithdrawal)로만 구분한다.
// 인출 거래는 카테고리를 그대로 둔 채(예: '정기적금') 저축 합계에서 **빼는** 쪽으로 집계된다.
// 수입·지출 어느 합계에도 들어가지 않는 것은 다른 저축 거래와 같다.
//
// 거래내역의 카테고리 드롭다운은 '저축 인출' 그룹에 같은 저축 카테고리 이름을 한 번 더 보여 준다.
// 두 그룹의 option 값이 같으면 어느 쪽을 골랐는지 알 수 없으므로 인출 쪽 값에는 접두사를 붙인다.

const WITHDRAW_OPTION_PREFIX = '__저축인출__::'

/** '저축 인출' 그룹 option의 값 */
export function withdrawOptionValue(category: string): string {
  return WITHDRAW_OPTION_PREFIX + category
}

/** 카테고리 드롭다운에서 고른 값 → 카테고리 이름 + 인출 여부 */
export function parseCategoryOption(value: string): { category: string; withdrawal: boolean } {
  const v = value ?? ''
  return v.startsWith(WITHDRAW_OPTION_PREFIX)
    ? { category: v.slice(WITHDRAW_OPTION_PREFIX.length), withdrawal: true }
    : { category: v, withdrawal: false }
}

/** 저축 합계에 더할 금액 — 인출이면 음수 */
export function signedSavingsAmount(amount: number, withdrawal: boolean): number {
  const a = Math.abs(Number(amount) || 0)
  return withdrawal ? -a : a
}

export interface MirrorRow { id: string; date: Date; amount: number; negativeAmount?: boolean }

/**
 * 같은 돈이 두 통장 내역에 한 번씩 찍힌 쌍에서 **양수(입금) 쪽** id.
 * 같은 날짜·같은 금액의 (음수 행, 양수 행)을 1:1로 짝짓는다. 짝이 없는 양수 행은 들어가지 않는다.
 * 납입은 납입끼리, 인출은 인출끼리 따로 넘겨야 한다 — 섞어 넘기면 '해지 후 재예치'(인출 음수 + 다른 저축의
 * 입금 양수)가 같은 돈으로 묶여 재예치가 집계에서 사라진다.
 */
export function mirroredInflowIds(rows: readonly MirrorRow[]): Set<string> {
  const key = (t: MirrorRow) =>
    `${t.date.getFullYear()}-${t.date.getMonth() + 1}-${t.date.getDate()}|${Math.round(Number(t.amount) || 0)}`
  const negatives = new Map<string, number>() // 날짜|금액 → 아직 짝이 안 맞은 음수 행 수
  for (const t of rows) if (t.negativeAmount === true) negatives.set(key(t), (negatives.get(key(t)) ?? 0) + 1)
  const out = new Set<string>()
  for (const t of rows) {
    if (t.negativeAmount === true) continue
    const k = key(t)
    const left = negatives.get(k) ?? 0
    if (left > 0) { negatives.set(k, left - 1); out.add(t.id) }
  }
  return out
}
