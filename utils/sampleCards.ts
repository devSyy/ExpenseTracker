// 예시 카드 판정 — 처음 실행 시 들어가는 기본 카드(repositories/cardsRepository.ts defaultCardState)가
// 손대지 않은 채 남아 있는지. 이런 카드는 실제 거래가 아니라 예시 수동 사용금액을 보여 주므로
// 카드 관리 합계에서 빼고 '예시'로 표시하며, '결제수단으로 자동생성'을 실행하면 지운다.

export interface SampleCardLike {
  id: string
  name: string
  monthlySpending: number
  linkedPaymentMethods?: string[]
}

/**
 * 기본 카드 그대로인지 — ID·이름·수동 사용금액이 기본값과 같고 결제수단이 연결되지 않았을 때만.
 * 이름이나 금액을 고쳤거나 결제수단을 연결했다면 사용자가 실제로 쓰는 카드로 본다.
 */
export function isSampleCard(card: SampleCardLike, defaults: readonly SampleCardLike[]): boolean {
  if ((card.linkedPaymentMethods ?? []).length > 0) return false
  const d = defaults.find((x) => x.id === card.id)
  return !!d && d.name === card.name && d.monthlySpending === card.monthlySpending
}

/** 예시 카드를 뺀 목록과 지운 개수 */
export function withoutSampleCards<T extends SampleCardLike>(cards: readonly T[], defaults: readonly SampleCardLike[]): { cards: T[]; removed: T[] } {
  const keep: T[] = []
  const removed: T[] = []
  for (const c of cards) (isSampleCard(c, defaults) ? removed : keep).push(c)
  return { cards: keep, removed }
}
