// 자동 갱신 계약의 종료일 계산 — 저장된 종료일은 첫 계약 기간의 끝이고, 그 뒤로는 같은 길이만큼 이어진다고 본다. 순수 함수.
import { addDays, daysBetween, parseYmd, toYmd } from './schedule'

/** 시작일을 모를 때 쓰는 갱신 단위(개월) */
const DEFAULT_TERM_MONTHS = 12

/** 계약 한 번의 길이(개월, 최소 1). '1/1~12/31'과 '12/20~12/20' 모두 12개월로 센다 */
export function termMonths(startDate: string, endDate: string): number {
  const s = parseYmd(startDate), e = parseYmd(endDate)
  if (!s || !e || daysBetween(s, e) < 0) return DEFAULT_TERM_MONTHS
  const next = addDays(e, 1)
  let months = (next.getFullYear() - s.getFullYear()) * 12 + next.getMonth() - s.getMonth()
  const gap = next.getDate() - s.getDate()
  if (gap > 15) months++
  else if (gap < -15) months--
  return Math.max(1, months)
}

/** k번 갱신한 뒤의 종료일. 말일에 끝나는 계약은 계속 말일에 끝난다 */
export function renewedEnd(startDate: string, endDate: string, k: number): string {
  const e = parseYmd(endDate)
  if (!e || k <= 0) return endDate
  const month = e.getMonth() + termMonths(startDate, endDate) * k
  const lastDay = new Date(e.getFullYear(), month + 1, 0).getDate()
  const endsOnLastDay = addDays(e, 1).getDate() === 1
  return toYmd(new Date(e.getFullYear(), month, endsOnLastDay ? lastDay : Math.min(e.getDate(), lastDay)))
}

/** from 이후(당일 포함) 처음 오는 종료일과 그때까지의 갱신 횟수 */
export function currentTerm(startDate: string, endDate: string, from: string): { startDate: string; endDate: string; renewals: number } {
  if (!parseYmd(endDate) || endDate >= from) return { startDate, endDate, renewals: 0 }
  let k = 1
  while (renewedEnd(startDate, endDate, k) < from) k++
  const prevEnd = parseYmd(renewedEnd(startDate, endDate, k - 1))!
  return { startDate: toYmd(addDays(prevEnd, 1)), endDate: renewedEnd(startDate, endDate, k), renewals: k }
}
