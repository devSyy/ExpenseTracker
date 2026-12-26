// 거래내역 필터 저장 — 상단 필터(기간·카테고리…)와 표 안의 필터(칩·검색·고급)를 이름 붙여 보관한다. 순수 함수(Vue 없음).
import { STATUS_FILTERS, type StatusFilter } from './txTable'

export interface FilterValues {
  /** 'this' = 올해 / 이번 달. 날짜가 바뀌면 따라간다 */
  year: number | 'all' | 'this'
  month: number | 'all' | 'this'
  category: string
  payment: string
  costType: 'all' | '고정비' | '변동비'
  search: string
  categories: string[]
  tableSearch: string
  amountMin: string
  amountMax: string
  dateFrom: string
  dateTo: string
  payments: string[]
  status: StatusFilter
  members: string[]
}
export interface SavedFilter { id: string; name: string; values: FilterValues }

export const MAX_SAVED_FILTERS = 30
export const MAX_FILTER_NAME = 30

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback)
const strs = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && !!x))] : [])
const period = (v: unknown, lo: number, hi: number): number | 'all' | 'this' =>
  v === 'this' || v === 'all' ? v : typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : 'all'

function normalizeValues(raw: unknown): FilterValues {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    year: period(r.year, 1900, 2999), month: period(r.month, 1, 12),
    category: str(r.category, 'all') || 'all', payment: str(r.payment, 'all') || 'all',
    costType: r.costType === '고정비' || r.costType === '변동비' ? r.costType : 'all',
    search: str(r.search), categories: strs(r.categories), tableSearch: str(r.tableSearch),
    amountMin: str(r.amountMin), amountMax: str(r.amountMax), dateFrom: str(r.dateFrom), dateTo: str(r.dateTo),
    payments: strs(r.payments), status: STATUS_FILTERS.some((s) => s.value === r.status) ? (r.status as StatusFilter) : 'all', members: strs(r.members)
  }
}

/** 저장값 정규화 — 이름·id가 없는 항목은 버리고 잘못된 값은 '전체'로 */
export function normalizeSavedFilters(raw: unknown): SavedFilter[] {
  if (!Array.isArray(raw)) return []
  const ids = new Set<string>()
  const out: SavedFilter[] = []
  for (const f of raw as Partial<SavedFilter>[]) {
    const name = str(f?.name).trim().slice(0, MAX_FILTER_NAME), id = str(f?.id)
    if (!name || !id || ids.has(id)) continue
    ids.add(id)
    out.push({ id, name, values: normalizeValues(f.values) })
  }
  return out.slice(0, MAX_SAVED_FILTERS)
}

/** 화면의 연·월 → 저장값. 올해/이번 달이면 상대값으로 바꾼다. 올해의 다른 달은 그 연·월로 고정한다 */
export function toRelativePeriod(year: number | 'all', month: number | 'all', now: Date): Pick<FilterValues, 'year' | 'month'> {
  if (year !== now.getFullYear()) return { year, month }
  if (month === 'all') return { year: 'this', month }
  return month === now.getMonth() + 1 ? { year: 'this', month: 'this' } : { year, month }
}
/** 저장값 → 화면의 연·월 */
export function fromRelativePeriod(v: Pick<FilterValues, 'year' | 'month'>, now: Date): { year: number | 'all'; month: number | 'all' } {
  return { year: v.year === 'this' ? now.getFullYear() : v.year, month: v.month === 'this' ? now.getMonth() + 1 : v.month }
}

/** 같은 이름이 있으면 그 자리에서 바꾸고, 없으면 뒤에 붙인다 */
export function upsertFilter(list: readonly SavedFilter[], name: string, values: FilterValues, newId: string): SavedFilter[] {
  const n = name.trim().slice(0, MAX_FILTER_NAME)
  const at = list.findIndex((f) => f.name === n)
  return at >= 0 ? list.map((f, i) => (i === at ? { ...f, values } : f)) : [...list, { id: newId, name: n, values }]
}

/** 목록에 보여 줄 조건 요약 */
export function describeFilter(v: FilterValues, memberName: (id: string) => string = () => ''): string {
  const p: string[] = []
  if (v.year === 'this' && v.month === 'this') p.push('이번 달')
  else if (v.year === 'this' && v.month === 'all') p.push('올해')
  else if (v.year === 'all' && v.month === 'all') p.push('전체 기간')
  else p.push([v.year === 'all' ? '' : v.year === 'this' ? '올해' : `${v.year}년`, v.month === 'all' ? '' : v.month === 'this' ? '이번 달' : `${v.month}월`].filter(Boolean).join(' '))
  if (v.category !== 'all') p.push(v.category)
  if (v.categories.length) p.push(v.categories.join('·'))
  if (v.payment !== 'all') p.push(v.payment)
  if (v.payments.length) p.push(v.payments.join('·'))
  if (v.costType !== 'all') p.push(v.costType)
  for (const q of [v.search, v.tableSearch]) if (q.trim()) p.push(`'${q.trim()}'`)
  if (v.amountMin || v.amountMax) p.push(`${v.amountMin || '0'}~${v.amountMax}원`)
  if (v.dateFrom || v.dateTo) p.push(`${v.dateFrom}~${v.dateTo}`)
  if (v.status !== 'all') p.push(STATUS_FILTERS.find((s) => s.value === v.status)!.label)
  const names = v.members.map(memberName).filter(Boolean)
  if (names.length) p.push(names.join('·'))
  return p.join(' · ')
}
