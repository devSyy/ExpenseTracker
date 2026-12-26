// 통계 — 가맹점별·요일별 지출 집계. 순수 함수(Vue 없음).
// 입력은 이미 '지출'로 확정된 계산용 거래(제외·환불·나누기 반영)다 — 무엇을 지출로 볼지는 화면(pages/stats.vue)이 정한다.
import { merchantKey } from './autoRules'
import { baseTxId } from './txSplit'
import type { Transaction } from './types'

export type StatPeriod = 'thisMonth' | 'lastMonth' | 'last3' | 'thisYear' | 'all'
export const STAT_PERIODS: ReadonlyArray<{ value: StatPeriod; label: string }> = [
  { value: 'thisMonth', label: '이번 달' }, { value: 'lastMonth', label: '지난달' }, { value: 'last3', label: '최근 3개월' },
  { value: 'thisYear', label: '올해' }, { value: 'all', label: '전체' }
]
type Tx = Pick<Transaction, 'id' | 'date' | 'description' | 'amount'>

const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())

/**
 * 기간의 시작일과 마지막 날(둘 다 포함). 진행 중인 기간은 오늘까지만 센다 — 오지 않은 날로 나누면 하루 평균이 작아진다.
 * '전체'는 첫 거래일부터다. 거래가 없으면 null.
 */
export function statRange(p: StatPeriod, now: Date, txs: readonly Tx[]): { from: Date; to: Date } | null {
  const y = now.getFullYear(), m = now.getMonth(), today = dayStart(now)
  if (p === 'thisMonth') return { from: new Date(y, m, 1), to: today }
  if (p === 'lastMonth') return { from: new Date(y, m - 1, 1), to: new Date(y, m, 0) }
  if (p === 'last3') return { from: new Date(y, m - 2, 1), to: today }
  if (p === 'thisYear') return { from: new Date(y, 0, 1), to: today }
  let first: Date | null = null
  for (const t of txs) if (!first || t.date < first) first = t.date
  return first ? { from: dayStart(first), to: first > today ? dayStart(first) : today } : null
}

export function inRange<T extends Tx>(txs: readonly T[], r: { from: Date; to: Date } | null): T[] {
  if (!r) return []
  const end = new Date(r.to.getFullYear(), r.to.getMonth(), r.to.getDate() + 1)
  return txs.filter((t) => t.date >= r.from && t.date < end)
}

export interface MerchantStat { key: string; total: number; count: number; average: number }

/** 가맹점별 합계 — 지점·주문번호를 뗀 이름으로 묶는다. 나눈 거래는 몫을 합쳐 한 건으로 센다. 금액 큰 순 */
export function merchantStats(txs: readonly Tx[]): MerchantStat[] {
  const m = new Map<string, { total: number; ids: Set<string> }>()
  for (const t of txs) {
    const key = merchantKey(t.description) || '(내용 없음)'
    const e = m.get(key) ?? { total: 0, ids: new Set<string>() }
    e.total += t.amount
    e.ids.add(baseTxId(t.id))
    m.set(key, e)
  }
  return [...m].map(([key, e]) => ({ key, total: e.total, count: e.ids.size, average: Math.round(e.total / e.ids.size) }))
    .sort((a, b) => b.total - a.total || b.count - a.count || a.key.localeCompare(b.key, 'ko'))
}

export interface WeekdayStat { label: string; weekend: boolean; total: number; count: number; days: number; perDay: number }
const LABELS = ['일', '월', '화', '수', '목', '금', '토']

/** 요일별 지출 (월요일부터). perDay = 합계 ÷ 기간 안에 그 요일이 있었던 날 수 — 기간마다 요일 수가 달라 합계만으로는 비교할 수 없다 */
export function weekdayStats(txs: readonly Tx[], r: { from: Date; to: Date } | null): WeekdayStat[] {
  const days = Array<number>(7).fill(0), total = Array<number>(7).fill(0)
  const ids = LABELS.map(() => new Set<string>())
  if (r) for (let d = r.from; d <= r.to; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) days[d.getDay()]!++
  for (const t of txs) {
    total[t.date.getDay()]! += t.amount
    ids[t.date.getDay()]!.add(baseTxId(t.id))
  }
  return [1, 2, 3, 4, 5, 6, 0].map((w) => ({
    label: LABELS[w]!, weekend: w === 0 || w === 6, total: total[w]!, count: ids[w]!.size, days: days[w]!, perDay: days[w]! > 0 ? Math.round(total[w]! / days[w]!) : 0
  }))
}
