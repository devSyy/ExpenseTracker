// 지출 목표 · 지출 추이 — 순수 계산 모듈 (Vue/스토리지 의존 없음).
//
// 입력은 "이미 지출로 확정된 거래"의 일별 합계(DayMap)뿐이다. 어떤 거래가 지출인지(지출제외·환불 상계·
// 이체·저축 제거)는 useExpenses의 규칙(isExcluded + flowKind)이 정하고, 여기서는 다시 판단하지 않는다.

export type GoalUnit = 'month' | 'quarter' | 'half' | 'year'
export type TrendUnit = 'day' | 'week' | 'month' | 'quarter' | 'half' | 'year'
export type PeriodStatus = 'none' | 'over' | 'warn' | 'prog' | 'ok'

export interface SpendingGoals {
  /** 월 목표 지출 (0 = 미설정) */
  monthly: number
  /** 분기·반기·연 직접 입력값 — null이면 월 목표 × 개월수로 자동 계산 */
  overrides: { quarter: number | null; half: number | null; year: number | null }
  /** 카테고리별 월 예산 (카테고리 이름 → 원). 없거나 빈 객체면 미설정 — 구버전 저장값에는 이 필드가 없다 */
  categories?: Record<string, number>
}

export const EMPTY_GOALS = (): SpendingGoals => ({
  monthly: 0,
  overrides: { quarter: null, half: null, year: null }
})

export const GOAL_MONTHS: Record<Exclude<GoalUnit, 'month'>, number> = { quarter: 3, half: 6, year: 12 }

export const TREND_UNITS: { value: TrendUnit; label: string }[] = [
  { value: 'day', label: '일' },
  { value: 'week', label: '주' },
  { value: 'month', label: '월' },
  { value: 'quarter', label: '분기' },
  { value: 'half', label: '반기' },
  { value: 'year', label: '년도' }
]

export interface DayAgg { total: number; count: number }
export type DayMap = Map<string, DayAgg>

const DAY_MS = 86400000
const pad = (n: number) => String(n).padStart(2, '0')

export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
export const daysBetween = (a: Date, b: Date) => Math.round((startOfDay(b).getTime() - startOfDay(a).getTime()) / DAY_MS)

export function isValidGoals(x: unknown): x is SpendingGoals {
  if (!x || typeof x !== 'object') return false
  const g = x as any
  const okNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0
  const okOv = (v: unknown) => v === null || okNum(v)
  const okCats = (v: unknown) => v === undefined || (!!v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every(okNum))
  return okNum(g.monthly) && !!g.overrides && okOv(g.overrides.quarter) && okOv(g.overrides.half) && okOv(g.overrides.year) && okCats(g.categories)
}

/** 카테고리 예산 정리 — 이름 공백 제거, 0·음수·숫자 아님은 버린다 (저장값을 작게 유지) */
export function normalizeCategoryBudgets(raw: Readonly<Record<string, unknown>> | undefined): Record<string, number> {
  const out: Record<string, number> = {}
  if (!raw) return out
  for (const [k, v] of Object.entries(raw)) {
    const name = k.trim()
    const n = Math.round(Number(v))
    if (name && Number.isFinite(n) && n > 0) out[name] = n
  }
  return out
}

export interface CategoryBudgetRow {
  category: string
  target: number
  used: number
  count: number
  /** used / target */
  pct: number
  /** 오늘까지 경과 비율만큼의 허용액 */
  pace: number
  remaining: number
  status: PeriodStatus
}

/**
 * 카테고리별 최근 완료된 n개월 월평균 — 예산을 정할 때 참고값. 이번 달(진행 중)은 넣지 않는다.
 * 일회성 지출(oneOff)은 뺀다: 예산은 '정상 기준선'에 맞춰 잡는 게 맞다.
 */
export function recentCategoryAverages(
  txs: readonly { date: Date; amount: number; category: string; oneOff?: boolean }[],
  today: Date,
  months = 3
): Map<string, number> {
  const end = new Date(today.getFullYear(), today.getMonth(), 1) // 이번 달 1일 (미포함)
  const start = new Date(today.getFullYear(), today.getMonth() - months, 1)
  const sums = new Map<string, number>()
  for (const t of txs) {
    if (t.oneOff === true || t.date < start || t.date >= end) continue
    sums.set(t.category, (sums.get(t.category) ?? 0) + (Number(t.amount) || 0))
  }
  const out = new Map<string, number>()
  for (const [k, v] of sums) out.set(k, v / months)
  return out
}

/**
 * 한 달의 카테고리별 예산 진행률. 거래는 이미 지출만 걸러진 상태여야 한다.
 * 판정은 전체 목표와 같은 periodStatus 규칙 (초과 / 페이스 초과 / 진행 / 달성).
 * 사용률이 높은 순 — 넘었거나 넘을 것 같은 카테고리가 먼저 보인다.
 */
export function categoryBudgetRows(
  txs: readonly { date: Date; amount: number; category: string }[],
  budgets: Readonly<Record<string, number>>,
  year: number,
  month1: number,
  today: Date
): CategoryBudgetRow[] {
  const names = Object.keys(budgets).filter((k) => budgets[k]! > 0)
  if (names.length === 0) return []
  const start = new Date(year, month1 - 1, 1)
  const end = new Date(year, month1, 0)
  const sums = new Map<string, { total: number; count: number }>()
  for (const t of txs) {
    if (t.date.getFullYear() !== year || t.date.getMonth() + 1 !== month1) continue
    const s = sums.get(t.category) ?? { total: 0, count: 0 }
    s.total += Number(t.amount) || 0
    s.count += 1
    sums.set(t.category, s)
  }
  const days = end.getDate()
  const elapsed = Math.min(days, Math.max(0, daysBetween(start, today) + 1))
  const ratio = elapsed / days
  const inProgress = end > startOfDay(today)
  return names
    .map((category) => {
      const target = budgets[category]!
      const s = sums.get(category) ?? { total: 0, count: 0 }
      const p: Period = { label: category, start, end, total: s.total, count: s.count, days, elapsed, ratio, inProgress }
      return { category, target, used: s.total, count: s.count, pct: s.total / target, pace: target * ratio, remaining: target - s.total, status: periodStatus(p, target) }
    })
    .sort((a, b) => b.pct - a.pct || b.target - a.target)
}

/** 일별 합계 맵 — 거래 목록은 이미 지출만 걸러진 상태여야 한다 */
export function buildDayMap(txs: { date: Date | string | number; amount: number }[]): DayMap {
  const map: DayMap = new Map()
  for (const t of txs) {
    const d = t.date instanceof Date ? t.date : new Date(t.date)
    if (Number.isNaN(d.getTime())) continue
    const k = dayKey(d)
    const cur = map.get(k) ?? { total: 0, count: 0 }
    cur.total += Number(t.amount) || 0
    cur.count += 1
    map.set(k, cur)
  }
  return map
}

/** 단위별 목표. 주는 월 목표 × 12 ÷ 52 (참고선), 일은 월 목표를 그대로 돌려준다(페이스선용) */
export function targetFor(goals: SpendingGoals, unit: TrendUnit | GoalUnit): number {
  const m = goals.monthly > 0 ? goals.monthly : 0
  if (unit === 'week') return m ? (m * 12) / 52 : 0
  if (unit === 'month' || unit === 'day') return m
  const ov = goals.overrides[unit]
  if (ov != null && ov > 0) return ov
  return m ? m * GOAL_MONTHS[unit] : 0
}

export interface Period {
  label: string
  start: Date
  end: Date
  total: number
  count: number
  days: number
  elapsed: number
  ratio: number
  inProgress: boolean
}

function sumRange(map: DayMap, start: Date, end: Date) {
  let total = 0
  let count = 0
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const a = map.get(dayKey(d))
    if (a) { total += a.total; count += a.count }
  }
  return { total, count }
}

function makePeriod(label: string, start: Date, end: Date, map: DayMap, today: Date): Period {
  const { total, count } = sumRange(map, start, end)
  const days = daysBetween(start, end) + 1
  const elapsed = Math.min(days, Math.max(0, daysBetween(start, today) + 1))
  return { label, start, end, total, count, days, elapsed, ratio: elapsed / days, inProgress: end > today }
}

/** 오늘이 속한 기간 하나 (진행 카드용) */
export function currentPeriod(unit: GoalUnit, map: DayMap, today: Date): Period {
  const list = buildPeriods(unit, map, today, today.getFullYear())
  return list[list.length - 1]
}

/** 차트에 그릴 기간 목록 (오래된 순). 주=12주, 월=12개월, 분기=8분기, 반기=6반기, 년=firstYear~올해 */
export function buildPeriods(unit: Exclude<TrendUnit, 'day'>, map: DayMap, today: Date, firstYear: number): Period[] {
  const out: Period[] = []
  const y = today.getFullYear()
  const m = today.getMonth()
  const yy2 = (n: number) => String(n).slice(2)
  if (unit === 'week') {
    const mon = addDays(startOfDay(today), -((today.getDay() + 6) % 7))
    for (let i = 11; i >= 0; i--) {
      const s = addDays(mon, -7 * i)
      out.push(makePeriod(`${pad(s.getMonth() + 1)}/${pad(s.getDate())}`, s, addDays(s, 6), map, today))
    }
  } else if (unit === 'month') {
    for (let i = 11; i >= 0; i--) {
      const d = new Date(y, m - i, 1)
      out.push(makePeriod(`${yy2(d.getFullYear())}.${pad(d.getMonth() + 1)}`, d, new Date(d.getFullYear(), d.getMonth() + 1, 0), map, today))
    }
  } else if (unit === 'quarter') {
    const q = Math.floor(m / 3)
    for (let i = 7; i >= 0; i--) {
      const idx = y * 4 + q - i
      const yy = Math.floor(idx / 4)
      const qq = idx % 4
      out.push(makePeriod(`${yy2(yy)} ${qq + 1}Q`, new Date(yy, qq * 3, 1), new Date(yy, qq * 3 + 3, 0), map, today))
    }
  } else if (unit === 'half') {
    const h = m < 6 ? 0 : 1
    for (let i = 5; i >= 0; i--) {
      const idx = y * 2 + h - i
      const yy = Math.floor(idx / 2)
      const hh = idx % 2
      out.push(makePeriod(`${yy2(yy)} ${hh ? '하반기' : '상반기'}`, new Date(yy, hh * 6, 1), new Date(yy, hh * 6 + 6, 0), map, today))
    }
  } else {
    for (let yy = Math.min(firstYear, y); yy <= y; yy++) {
      out.push(makePeriod(String(yy), new Date(yy, 0, 1), new Date(yy, 11, 31), map, today))
    }
  }
  return out
}

/**
 * 기간 판정.
 *  over : 기간 합계가 목표를 넘음 (진행 중이어도 이미 넘었으면 초과)
 *  warn : 진행 중이며 경과 비율만큼의 페이스를 넘음
 *  prog : 진행 중, 페이스 이내
 *  ok   : 끝난 기간, 목표 이내
 */
export function periodStatus(p: Period, target: number): PeriodStatus {
  if (!target) return 'none'
  if (p.total > target) return 'over'
  if (p.inProgress && p.total > target * p.ratio) return 'warn'
  return p.inProgress ? 'prog' : 'ok'
}

export interface DailySeries {
  labels: number[]
  daily: (number | null)[]
  cumulative: (number | null)[]
  pace: (number | null)[]
  total: number
  elapsed: number
  nDays: number
  inProgress: boolean
  count: number
}

/** 선택한 달의 일별 누적 vs 균등 배분 페이스 */
export function dailySeries(year: number, month1: number, map: DayMap, today: Date, monthlyTarget: number): DailySeries {
  const start = new Date(year, month1 - 1, 1)
  const end = new Date(year, month1, 0)
  const nDays = end.getDate()
  const labels: number[] = []
  const daily: (number | null)[] = []
  const cumulative: (number | null)[] = []
  const pace: (number | null)[] = []
  let acc = 0
  let count = 0
  for (let i = 1; i <= nDays; i++) {
    const d = new Date(year, month1 - 1, i)
    labels.push(i)
    const a = d <= today ? map.get(dayKey(d)) : undefined
    const v = d <= today ? (a?.total ?? 0) : null
    if (v != null) { acc += v; count += a?.count ?? 0 }
    daily.push(v)
    cumulative.push(v == null ? null : acc)
    pace.push(monthlyTarget ? (monthlyTarget * i) / nDays : null)
  }
  const elapsed = Math.min(nDays, Math.max(0, daysBetween(start, today) + 1))
  return { labels, daily, cumulative, pace, total: acc, elapsed, nDays, inProgress: end > today, count }
}

/** 지출 데이터가 시작되는 연도 (없으면 올해) */
export function firstYearOf(map: DayMap, today: Date): number {
  let min = today.getFullYear()
  for (const k of map.keys()) {
    const y = Number(k.slice(0, 4))
    if (y < min) min = y
  }
  return min
}
