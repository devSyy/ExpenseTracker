// 카드 관리 → 대시보드 거래내역 '사용내역 확인' 이동 (`/?card=<카드 ID>&period=<기간>`)의 순수 계산.
// 화면 쪽은 pages/cards.vue(버튼)·pages/index.vue(수신)·components/TransactionsTable.vue(카드 필터).

/** 카드 페이지 기간: 'current'(이번 달) | 'all'(전체) | 'YYYY'(연도) | 'YYYY-MM'(월) */
export type CardLinkPeriod = 'current' | 'all' | string

export interface PeriodFilters {
  year: number | 'all'
  month: number | 'all'
}

const YEAR_RE = /^(\d{4})$/
const MONTH_RE = /^(\d{4})-(\d{2})$/

/** 연도 단위 기간인지 ('YYYY') */
export function isYearPeriod(period: string | null | undefined): boolean {
  return typeof period === 'string' && YEAR_RE.test(period)
}

/** 로컬(KST) 기준 'YYYY-MM' — toISOString()은 UTC라 매월 1일 새벽에 전달로 계산된다 */
export function localYm(now: Date): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

/** 거래 월('YYYY-MM', Transaction.monthLabel)이 카드 페이지 기간에 드는지 */
export function matchesCardPeriod(monthLabel: string, period: CardLinkPeriod, now: Date): boolean {
  if (period === 'all') return true
  if (period === 'current') return monthLabel === localYm(now)
  if (isYearPeriod(period)) return monthLabel.startsWith(`${period}-`)
  return monthLabel === period
}

/** 화면 표시용 기간 이름 */
export function cardPeriodLabel(period: CardLinkPeriod, now: Date): string {
  if (period === 'all') return '전체 기간'
  if (period === 'current') return `${localYm(now)} (이번 달)`
  if (isYearPeriod(period)) return `${period}년${Number(period) === now.getFullYear() ? ' (올해)' : ''}`
  return period
}

/** 거래 월 목록 → 선택지 (연도·월 각각 최신순) */
export function cardPeriodOptions(monthLabels: Iterable<string>): { years: string[]; months: string[] } {
  const months = new Set<string>()
  const years = new Set<string>()
  for (const ym of monthLabels) {
    if (!ym || !MONTH_RE.test(ym)) continue
    months.add(ym)
    years.add(ym.slice(0, 4))
  }
  return { years: [...years].sort().reverse(), months: [...months].sort().reverse() }
}

/**
 * 카드 페이지 기간 → 대시보드 연·월 필터.
 * 'current'는 이동하는 시점의 로컬(KST) 연·월. 알 수 없는 값은 이번 달로 본다 (카드 페이지 기본값과 같다).
 */
export function periodToFilters(period: CardLinkPeriod | null | undefined, now: Date): PeriodFilters {
  if (period === 'all') return { year: 'all', month: 'all' }
  const y = typeof period === 'string' ? YEAR_RE.exec(period) : null
  if (y) return { year: Number(y[1]), month: 'all' }
  const m = typeof period === 'string' ? MONTH_RE.exec(period) : null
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
