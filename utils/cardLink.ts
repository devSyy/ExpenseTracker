// 카드 관리 → 대시보드 거래내역 '사용내역 확인' 이동 (`/?card=<카드 ID>&period=<기간>`)의 순수 계산.
// 화면 쪽은 pages/cards.vue(버튼)·pages/index.vue(수신)·components/TransactionsTable.vue(카드 필터).

/** 카드 페이지 기간: 'current'(이번 달) | 'all'(전체) | 'YYYY-MM' */
export type CardLinkPeriod = 'current' | 'all' | string

export interface PeriodFilters {
  year: number | 'all'
  month: number | 'all'
}

/**
 * 카드 페이지 기간 → 대시보드 연·월 필터.
 * 'current'는 이동하는 시점의 로컬(KST) 연·월. 알 수 없는 값은 이번 달로 본다 (카드 페이지 기본값과 같다).
 */
export function periodToFilters(period: CardLinkPeriod | null | undefined, now: Date): PeriodFilters {
  if (period === 'all') return { year: 'all', month: 'all' }
  const m = typeof period === 'string' ? /^(\d{4})-(\d{2})$/.exec(period) : null
  if (m) {
    const month = Number(m[2])
    if (month >= 1 && month <= 12) return { year: Number(m[1]), month }
  }
  return { year: now.getFullYear(), month: now.getMonth() + 1 }
}

/** 이 연·월 필터에 드는 거래인지 */
export function inPeriod(t: { year: number; month: number }, f: PeriodFilters): boolean {
  if (f.year !== 'all' && t.year !== f.year) return false
  if (f.month !== 'all' && t.month !== f.month) return false
  return true
}

/**
 * 대시보드는 거래를 **올린 사람**이 사이드바에서 체크돼 있어야 보여 준다(카드 페이지는 명의자 기준).
 * 카드 거래 중 꺼진 구성원이 올려 대시보드에 안 보이는 건수를 구성원별로 센다 — 많은 순.
 */
export function inactiveUploads<T extends { memberId?: string }>(
  txs: readonly T[],
  isActive: (memberId: string | undefined) => boolean
): { memberId: string | undefined; count: number }[] {
  const counts = new Map<string | undefined, number>()
  for (const t of txs) {
    if (isActive(t.memberId)) continue
    counts.set(t.memberId, (counts.get(t.memberId) ?? 0) + 1)
  }
  return Array.from(counts, ([memberId, count]) => ({ memberId, count })).sort((a, b) => b.count - a.count)
}
