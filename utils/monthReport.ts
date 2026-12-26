// 월 마감 리포트 — 한 달의 수입·지출·저축을 요약하고 전월·전년 동월과 비교한다. 순수 함수.
// 입력 거래는 호출 쪽에서 '지출 계산에 들어가는 것만' 골라 kind를 붙여 넘긴다
// (제외·이체·환불 상계 등은 이미 걸러진 상태).

export interface ReportTx {
  /** 원본 거래 id — 리포트에서 거래를 누르면 대시보드 거래내역으로 이동할 때 쓴다 */
  id?: string
  date: Date
  amount: number
  category: string
  paymentMethod: string
  costType: string
  description: string
  kind: '수입' | '지출' | '저축'
  /** 일회성 지출 — 합계에는 들어가고, '정상 기준선' 비교에서만 빠진다 */
  oneOff?: boolean
  /** 거래를 올린 구성원 */
  memberId?: string
}

export interface Totals {
  income: number
  expense: number
  savings: number
  fixed: number
  variable: number
  count: number
  /** 이 중 일회성으로 표시된 지출 */
  oneOff: number
  /** 정상 기준선 = 지출 − 일회성 */
  baseline: number
  net: number
  /** 저축률 = 저축 ÷ 수입 (수입이 없으면 null) */
  savingsRate: number | null
}

export interface ReportCategoryRow {
  name: string; amount: number; share: number; prev: number; diff: number; diffPct: number | null
  /** 카테고리 월 예산 (없으면 null) · 사용 비율(%) */
  budget: number | null; budgetPct: number | null
}

/** 수집 공백 판정 한 건 — utils/dataCheck.ts CollectionGap 과 같은 모양 */
export interface GapLike { paymentMethod: string; month: string; count: number; baseline: number; ratio: number }

export interface Completeness {
  /** ok: 의심 없음 · gap: 공백 의심 · partial: 아직 진행 중인 달 · empty: 거래 없음 */
  status: 'ok' | 'gap' | 'partial' | 'empty'
  /** 이 달에 걸린 공백 판정 (전체 합계 '' 가 맨 앞) */
  gaps: GapLike[]
  message: string
}

export interface ReportOptions {
  /** detectCollectionGaps 결과 — 해당 월이 들어 있으면 공백 의심 */
  gaps?: readonly GapLike[]
  /** 카테고리별 월 예산 */
  categoryBudgets?: Readonly<Record<string, number>>
  /** true면 월 비교·하루 평균을 일회성 지출을 뺀 '정상 기준선'으로 계산한다 */
  excludeOneOff?: boolean
  /** 진행 중인 달 판정 기준일 (기본: 지금) */
  today?: Date
}
export interface NamedAmount { name: string; amount: number; share: number }

export interface MonthReport {
  y: number
  m: number
  daysInMonth: number
  current: Totals
  prev: Totals
  lastYear: Totals
  categories: ReportCategoryRow[]
  payments: NamedAmount[]
  daily: number[]
  peakDay: { day: number; amount: number } | null
  avgPerDay: number
  weekday: number[]
  topTx: ReportTx[]
  /** 올린 구성원별 지출 (구성원 id → 금액) — 이번 달·전월. 합은 current.expense·prev.expense와 같다 */
  memberExpense: { current: Record<string, number>; prev: Record<string, number> }
  goal: { target: number; used: number; pct: number; remaining: number; status: 'ok' | 'warn' | 'over' } | null
  completeness: Completeness
  /** 비교·평균을 정상 기준선으로 계산했는지 */
  excludeOneOff: boolean
  insights: string[]
}

const won = (n: number) => `${Math.round(Math.abs(n)).toLocaleString('ko-KR')}원`
const pct = (n: number) => `${Math.abs(n).toFixed(1)}%`

export function totalsOf(txs: ReportTx[], y: number, m: number): Totals {
  const t: Totals = { income: 0, expense: 0, savings: 0, fixed: 0, variable: 0, count: 0, oneOff: 0, baseline: 0, net: 0, savingsRate: null }
  for (const x of txs) {
    if (x.date.getFullYear() !== y || x.date.getMonth() + 1 !== m) continue
    if (x.kind === '수입') t.income += x.amount
    else if (x.kind === '저축') t.savings += x.amount
    else {
      t.expense += x.amount
      if (x.costType === '고정비') t.fixed += x.amount; else t.variable += x.amount
      if (x.oneOff) t.oneOff += x.amount
      t.count++
    }
  }
  t.baseline = t.expense - t.oneOff
  t.net = t.income - t.expense
  t.savingsRate = t.income > 0 ? t.savings / t.income : null
  return t
}

function shift(y: number, m: number, d: number) {
  const t = y * 12 + (m - 1) + d
  return { y: Math.floor(t / 12), m: (t % 12) + 1 }
}

const ymKey = (y: number, m: number) => `${y}-${String(m).padStart(2, '0')}`

/**
 * 데이터 완결성 — 수집 공백 판정(detectCollectionGaps)에 이 달이 걸렸는지.
 * 공백 판정은 데이터의 마지막 달을 보지 않으므로, 진행 중인 달은 'partial'로 따로 알린다.
 */
export function completenessOf(gaps: readonly GapLike[], y: number, m: number, hasData: boolean, today: Date = new Date()): Completeness {
  const key = ymKey(y, m)
  const hit = gaps
    .filter((g) => g.month === key)
    .sort((a, b) => (a.paymentMethod === '' ? -1 : b.paymentMethod === '' ? 1 : a.ratio - b.ratio))
  if (hit.length > 0) {
    const total = hit.find((g) => g.paymentMethod === '')
    const pms = hit.filter((g) => g.paymentMethod !== '').map((g) => `${g.paymentMethod} ${g.count}건/평소 ${Math.round(g.baseline)}건`)
    const head = total
      ? `거래 ${total.count}건으로 직전 3개월 중앙값 ${Math.round(total.baseline)}건의 ${Math.round(total.ratio * 100)}%`
      : '일부 결제수단 거래가 평소보다 크게 적음'
    const detail = pms.length ? ` (${pms.slice(0, 3).join(', ')}${pms.length > 3 ? ' 외' : ''})` : ''
    return { status: 'gap', gaps: hit, message: `수집 공백 의심 — ${head}${detail}. 연동 누락일 수 있어 지출 감소로 보지 않습니다.` }
  }
  if (!hasData) return { status: 'empty', gaps: [], message: '이 달에는 거래가 없습니다. 연동·업로드가 빠지지 않았는지 확인하세요.' }
  if (today.getFullYear() === y && today.getMonth() + 1 === m) return { status: 'partial', gaps: [], message: '진행 중인 달이라 거래가 아직 다 모이지 않았을 수 있습니다.' }
  return { status: 'ok', gaps: [], message: '결제수단별 거래 건수가 평소 수준입니다.' }
}

export function buildReport(txs: ReportTx[], y: number, m: number, monthlyGoal = 0, opts: ReportOptions = {}): MonthReport {
  const excludeOneOff = opts.excludeOneOff === true
  const budgets = opts.categoryBudgets ?? {}
  const daysInMonth = new Date(y, m, 0).getDate()
  const pm = shift(y, m, -1)
  const current = totalsOf(txs, y, m)
  const prev = totalsOf(txs, pm.y, pm.m)
  const lastYear = totalsOf(txs, y - 1, m)

  const cur = new Map<string, number>(), prv = new Map<string, number>(), pay = new Map<string, number>()
  const daily = new Array<number>(daysInMonth).fill(0)
  const weekday = new Array<number>(7).fill(0)
  const month: ReportTx[] = []
  const memberExpense: MonthReport['memberExpense'] = { current: {}, prev: {} }
  const addMember = (to: Record<string, number>, x: ReportTx) => {
    const id = x.memberId ?? ''
    to[id] = (to[id] ?? 0) + x.amount
  }
  for (const x of txs) {
    if (x.kind !== '지출') continue
    const xy = x.date.getFullYear(), xm = x.date.getMonth() + 1
    if (xy === y && xm === m) {
      month.push(x)
      addMember(memberExpense.current, x)
      cur.set(x.category, (cur.get(x.category) ?? 0) + x.amount)
      pay.set(x.paymentMethod, (pay.get(x.paymentMethod) ?? 0) + x.amount)
      daily[x.date.getDate() - 1] += x.amount
      weekday[x.date.getDay()] += x.amount
    } else if (xy === pm.y && xm === pm.m) {
      addMember(memberExpense.prev, x)
      prv.set(x.category, (prv.get(x.category) ?? 0) + x.amount)
    }
  }

  const names = new Set([...cur.keys(), ...prv.keys()])
  const categories: ReportCategoryRow[] = [...names].map((name) => {
    const amount = cur.get(name) ?? 0, p = prv.get(name) ?? 0
    const b = budgets[name] ?? 0
    const budget = b > 0 ? b : null
    return {
      name, amount, share: current.expense > 0 ? amount / current.expense : 0, prev: p, diff: amount - p, diffPct: p > 0 ? ((amount - p) / p) * 100 : null,
      budget, budgetPct: budget ? (amount / budget) * 100 : null
    }
  }).filter((r) => r.amount > 0 || r.prev > 0).sort((a, b) => b.amount - a.amount)

  const payments: NamedAmount[] = [...pay.entries()]
    .map(([name, amount]) => ({ name, amount, share: current.expense > 0 ? amount / current.expense : 0 }))
    .sort((a, b) => b.amount - a.amount)

  let peakDay: MonthReport['peakDay'] = null
  daily.forEach((a, i) => { if (a > 0 && (!peakDay || a > peakDay.amount)) peakDay = { day: i + 1, amount: a } })
  const topTx = [...month].sort((a, b) => b.amount - a.amount).slice(0, 5)

  let goal: MonthReport['goal'] = null
  if (monthlyGoal > 0) {
    const p = current.expense / monthlyGoal
    goal = { target: monthlyGoal, used: current.expense, pct: p * 100, remaining: monthlyGoal - current.expense, status: p > 1 ? 'over' : p >= 0.8 ? 'warn' : 'ok' }
  }

  const hasData = txs.some((x) => x.date.getFullYear() === y && x.date.getMonth() + 1 === m)
  const completeness = completenessOf(opts.gaps ?? [], y, m, hasData, opts.today)
  const gap = completeness.status === 'gap'

  // ── 한 줄 인사이트 ──
  const ins: string[] = []
  if (current.expense === 0 && current.income === 0) {
    ins.push('이 달에는 집계된 거래가 없습니다.')
  } else {
    // 비교 기준: 실제 지출, 또는 일회성 지출을 뺀 정상 기준선
    const curE = excludeOneOff ? current.baseline : current.expense
    const prvE = excludeOneOff ? prev.baseline : prev.expense
    const label = excludeOneOff ? '정상 기준선 지출' : '지출'
    if (prvE > 0) {
      const d = curE - prvE
      // 수집 공백이 의심되는 달의 감소는 '줄었습니다'(칭찬)로 말하지 않는다
      if (d < 0 && gap) ins.push(`${label} ${won(curE)} — 전월보다 ${won(d)} 적게 잡혔지만 수집 공백이 의심되어 실제 감소인지 확인이 필요합니다.`)
      else ins.push(`${label} ${won(curE)} — 전월보다 ${won(d)}(${pct((d / prvE) * 100)}) ${d >= 0 ? '늘었습니다' : '줄었습니다'}.`)
    } else if (curE > 0) ins.push(`${label} ${won(curE)} (비교할 전월 지출이 없습니다).`)
    if (current.oneOff > 0 || prev.oneOff > 0) {
      ins.push(excludeOneOff
        ? `일회성 지출(이번 달 ${won(current.oneOff)}, 전월 ${won(prev.oneOff)})은 비교에서 뺐습니다. 합계에는 그대로 들어 있습니다.`
        : current.oneOff > 0
          ? `일회성 지출 ${won(current.oneOff)}을 빼면 정상 기준선은 ${won(current.baseline)}입니다${prev.expense > 0 ? ` (전월 ${won(prev.baseline)})` : ''}.`
          : `전월에는 일회성 지출 ${won(prev.oneOff)}이 있었습니다 — 정상 기준선끼리 비교하면 전월 ${won(prev.baseline)}입니다.`)
    }
    const up = categories.filter((c) => c.diff > 0).sort((a, b) => b.diff - a.diff)[0]
    if (up && prev.expense > 0) ins.push(`가장 많이 늘어난 항목은 '${up.name}' (${won(up.diff)} 증가).`)
    const down = categories.filter((c) => c.diff < 0).sort((a, b) => a.diff - b.diff)[0]
    if (down && prev.expense > 0 && !gap) ins.push(`가장 많이 줄어든 항목은 '${down.name}' (${won(down.diff)} 감소).`)
    const overBudget = categories.filter((c) => c.budget !== null && c.amount > c.budget)
    if (overBudget.length) ins.push(`예산을 넘긴 카테고리: ${overBudget.slice(0, 3).map((c) => `'${c.name}' ${won(c.amount - c.budget!)} 초과`).join(', ')}${overBudget.length > 3 ? ` 외 ${overBudget.length - 3}개` : ''}.`)
    if (categories[0] && current.expense > 0) ins.push(`'${categories[0].name}'이(가) 지출의 ${pct(categories[0].share * 100)}로 가장 큽니다.`)
    // 저축 인출이 납입보다 크면 순저축이 음수다 — '저축'이 아니라 꺼낸 금액으로 적는다
    if (current.savings < 0) ins.push(`저축에서 ${won(-current.savings)}을 꺼냈습니다 (납입보다 인출이 많은 달).`)
    else if (current.savingsRate !== null) ins.push(`저축률 ${pct(current.savingsRate * 100)} (수입 ${won(current.income)} 중 ${won(current.savings)} 저축).`)
    else if (current.income === 0 && current.expense > 0) ins.push('이 달 수입 기록이 없어 저축률은 계산하지 않았습니다.')
    if (current.net < 0) ins.push(`수입보다 지출이 ${won(current.net)} 많았습니다.`)
    if (peakDay) ins.push(`지출이 가장 컸던 날은 ${m}월 ${(peakDay as { day: number }).day}일 (${won((peakDay as { amount: number }).amount)}).`)
    if (current.expense > 0) ins.push(`고정비 비중 ${pct((current.fixed / current.expense) * 100)}, 변동비 ${pct((current.variable / current.expense) * 100)}.`)
    if (goal) ins.push(goal.status === 'over' ? `월 지출 목표를 ${won(-goal.remaining)} 초과했습니다.` : `월 지출 목표의 ${pct(goal.pct)}를 사용했습니다 (${won(goal.remaining)} 남음).`)
  }

  return {
    y, m, daysInMonth, current, prev, lastYear, categories, payments, daily,
    peakDay, avgPerDay: (excludeOneOff ? current.baseline : current.expense) / daysInMonth, weekday, topTx, memberExpense, goal,
    completeness, excludeOneOff, insights: ins
  }
}

/** 클립보드/메모용 텍스트 요약 */
export function reportToText(r: MonthReport): string {
  const L: string[] = []
  L.push(`[${r.y}년 ${r.m}월 마감 리포트]`)
  L.push(`수입 ${won(r.current.income)} / 지출 ${won(r.current.expense)} / 저축 ${r.current.savings < 0 ? '-' : ''}${won(r.current.savings)} / 순수입 ${r.current.net < 0 ? '-' : ''}${won(r.current.net)}`)
  if (r.current.savingsRate !== null) L.push(`저축률 ${r.current.savingsRate < 0 ? '-' : ''}${pct(r.current.savingsRate * 100)}`)
  L.push(`데이터 완결성: ${r.completeness.message}`)
  L.push('')
  L.push('카테고리 TOP5')
  r.categories.slice(0, 5).forEach((c, i) => L.push(`${i + 1}. ${c.name} ${won(c.amount)} (${pct(c.share * 100)})`))
  L.push('')
  r.insights.forEach((s) => L.push(`- ${s}`))
  return L.join('\n')
}
