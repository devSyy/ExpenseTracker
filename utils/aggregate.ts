// 거래 내역을 다양한 기간·차원으로 집계.
// 카테고리/결제수단 목록은 사용자가 settings 페이지에서 자유롭게 추가할 수 있으므로
// 정적 목록을 순회하지 않고 거래에서 실제 등장한 키를 기준으로 집계한다.
import type { Category, PaymentMethod, PeriodKind, Transaction } from './types'

export interface PeriodBucket {
  label: string        // 2026-04, 2026-Q1, 2026-W17 ...
  total: number
  fixed: number
  variable: number
  count: number
}

function keyFor(t: Transaction, kind: PeriodKind): string {
  switch (kind) {
    case 'weekly':      return t.weekLabel
    case 'monthly':     return t.monthLabel
    case 'quarterly':   return t.quarterLabel
    case 'semiannual':  return t.halfLabel
    case 'yearly':      return t.yearLabel
  }
}

export function bucketByPeriod(tx: Transaction[], kind: PeriodKind): PeriodBucket[] {
  const map = new Map<string, PeriodBucket>()
  for (const t of tx) {
    const k = keyFor(t, kind)
    const b = map.get(k) ?? { label: k, total: 0, fixed: 0, variable: 0, count: 0 }
    b.total += t.amount
    b.count += 1
    if (t.costType === '고정비') b.fixed += t.amount
    else b.variable += t.amount
    map.set(k, b)
  }
  return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label))
}

export interface CategoryRow {
  category: Category
  total: number
  count: number
  share: number // 0..1
}

export function bucketByCategory(tx: Transaction[]): CategoryRow[] {
  const totals = new Map<Category, { total: number; count: number }>()
  for (const t of tx) {
    const b = totals.get(t.category) ?? { total: 0, count: 0 }
    b.total += t.amount
    b.count += 1
    totals.set(t.category, b)
  }
  const grand = tx.reduce((s, t) => s + t.amount, 0) || 1
  const rows: CategoryRow[] = Array.from(totals.entries())
    .map(([category, b]) => ({ category, total: b.total, count: b.count, share: b.total / grand }))
    .filter((r) => r.total > 0)
    .sort((a, b) => b.total - a.total)
  return rows
}

export interface PaymentRow {
  method: PaymentMethod
  total: number
  count: number
  share: number
}

/**
 * 결제수단별 집계.
 * labelOf를 넘기면 거래마다 집계 키를 바꿀 수 있다 — 지역화폐 사용 거래를 카드가 아니라
 * 해당 지역화폐 이름으로 묶어 카드 소비와 구분하기 위한 확장점이다 (생략하면 기존과 동일: 결제수단 이름).
 */
export function bucketByPayment(
  tx: Transaction[],
  labelOf: (t: Transaction) => string = (t) => t.paymentMethod
): PaymentRow[] {
  const totals = new Map<PaymentMethod, { total: number; count: number }>()
  for (const t of tx) {
    const key = labelOf(t)
    const b = totals.get(key) ?? { total: 0, count: 0 }
    b.total += t.amount
    b.count += 1
    totals.set(key, b)
  }
  const grand = tx.reduce((s, t) => s + t.amount, 0) || 1
  return Array.from(totals.entries())
    .map(([method, b]) => ({ method, total: b.total, count: b.count, share: b.total / grand }))
    .filter((r) => r.total > 0)
    .sort((a, b) => b.total - a.total)
}

export interface FixedVariableSummary {
  fixed: number
  variable: number
  total: number
  fixedShare: number
  variableShare: number
}

export function summarizeFixedVariable(tx: Transaction[]): FixedVariableSummary {
  let fixed = 0
  let variable = 0
  for (const t of tx) {
    if (t.costType === '고정비') fixed += t.amount
    else variable += t.amount
  }
  const total = fixed + variable || 1
  return {
    fixed,
    variable,
    total: fixed + variable,
    fixedShare: fixed / total,
    variableShare: variable / total
  }
}

/**
 * 저축 집계 — **결제수단에 '저축' 태그가 붙은 거래**의 합계.
 *
 * 태그 판정을 인자로 받는 이유: 이 모듈은 순수 집계만 담당하고 분류 상태(useTaxonomies)에
 * 의존하지 않는다. parseExcel이 isExpenseCategory를 주입받는 것과 같은 방식이다.
 */
export interface SavingsSummary {
  /** 필터 범위 전체의 저축 합계 */
  total: number
  /** 월 환산 — 합계 ÷ 데이터가 있는 개월 수. 한 달만 선택했다면 그 달의 합계와 같다 */
  monthly: number
  /** 저축으로 집계된 거래 수 */
  count: number
  /** 집계에 포함된 개월 수 */
  months: number
}

export function computeSavings(
  savingsTx: Transaction[],
  rangeMonthLabels: Iterable<string>,
  /** 저축 합계에 더할 금액 — 저축 인출은 음수로 넘긴다 (기본: 거래 금액 그대로) */
  amountOf: (t: Transaction) => number = (t) => Number(t.amount) || 0
): SavingsSummary {
  let total = 0
  for (const t of savingsTx) total += amountOf(t)
  // 월 환산의 분모는 **전체 필터 범위의 개월 수**다.
  // 저축이 있었던 달만 세면 "한 달만 저축해도 월 저축액이 그 금액"이 되어 과대평가된다.
  const allMonths = new Set(rangeMonthLabels)
  const months = allMonths.size || 1
  return { total, monthly: total / months, count: savingsTx.length, months: allMonths.size }
}

export interface KPISummary {
  total: number
  count: number
  fixed: number
  variable: number
  avgMonthly: number         // 월평균
  topCategory: Category | null
  topPayment: PaymentMethod | null
  dateRange: { start: Date | null; end: Date | null }
}

export function computeKPIs(tx: Transaction[]): KPISummary {
  if (tx.length === 0) {
    return {
      total: 0, count: 0, fixed: 0, variable: 0, avgMonthly: 0,
      topCategory: null, topPayment: null,
      dateRange: { start: null, end: null }
    }
  }
  const total = tx.reduce((s, t) => s + t.amount, 0)
  const fixed = tx.filter((t) => t.costType === '고정비').reduce((s, t) => s + t.amount, 0)
  const variable = total - fixed
  const months = new Set(tx.map((t) => t.monthLabel)).size || 1
  const catRows = bucketByCategory(tx)
  const payRows = bucketByPayment(tx)
  // 목록이 날짜순이라고 가정하지 않는다 — 수기 추가 거래는 배열 끝에 붙으므로 첫·끝 행이 최소·최대가 아닐 수 있다
  let start = tx[0].date
  let end = tx[0].date
  for (const t of tx) {
    if (t.date.getTime() < start.getTime()) start = t.date
    if (t.date.getTime() > end.getTime()) end = t.date
  }
  return {
    total,
    count: tx.length,
    fixed,
    variable,
    avgMonthly: total / months,
    topCategory: catRows[0]?.category ?? null,
    topPayment: payRows[0]?.method ?? null,
    dateRange: { start, end }
  }
}

/** 월별 × 카테고리 스택 차트를 위한 2차원 집계 */
export interface MonthlyStack {
  months: string[] // YYYY-MM 오름차순
  categories: Category[]
  data: number[][] // [categoryIndex][monthIndex]
}

export function monthlyCategoryStack(tx: Transaction[], topN = 6): MonthlyStack {
  const byCat = bucketByCategory(tx)
  const topCats = byCat.slice(0, topN).map((r) => r.category)
  const hasOthers = byCat.length > topN
  const cats: Category[] = hasOthers ? [...topCats, '기타'] : topCats

  const monthsSet = new Set<string>()
  tx.forEach((t) => monthsSet.add(t.monthLabel))
  const months = Array.from(monthsSet).sort()
  const monthIndex = new Map(months.map((m, i) => [m, i]))

  const data: number[][] = cats.map(() => new Array(months.length).fill(0))
  for (const t of tx) {
    const mIdx = monthIndex.get(t.monthLabel)
    if (mIdx === undefined) continue
    let cIdx = cats.indexOf(t.category)
    if (cIdx < 0) cIdx = hasOthers ? cats.length - 1 : -1
    if (cIdx >= 0) data[cIdx][mIdx] += t.amount
  }
  return { months, categories: cats, data }
}
