// 월 마감 리포트 — 한 달의 수입·지출·저축을 요약하고 전월·전년 동월과 비교한다. 순수 함수.
// 입력 거래는 호출 쪽에서 '지출 계산에 들어가는 것만' 골라 kind를 붙여 넘긴다
// (제외·이체·환불 상계 등은 이미 걸러진 상태).

export interface ReportTx {
  date: Date
  amount: number
  category: string
  paymentMethod: string
  costType: string
  description: string
  kind: '수입' | '지출' | '저축'
}

export interface Totals {
  income: number
  expense: number
  savings: number
  fixed: number
  variable: number
  count: number
  net: number
  /** 저축률 = 저축 ÷ 수입 (수입이 없으면 null) */
  savingsRate: number | null
}

export interface CategoryRow { name: string; amount: number; share: number; prev: number; diff: number; diffPct: number | null }
export interface NamedAmount { name: string; amount: number; share: number }

export interface MonthReport {
  y: number
  m: number
  daysInMonth: number
  current: Totals
  prev: Totals
  lastYear: Totals
  categories: CategoryRow[]
  payments: NamedAmount[]
  daily: number[]
  peakDay: { day: number; amount: number } | null
  avgPerDay: number
  weekday: number[]
  topTx: ReportTx[]
  goal: { target: number; used: number; pct: number; remaining: number; status: 'ok' | 'warn' | 'over' } | null
  insights: string[]
}

const won = (n: number) => `${Math.round(Math.abs(n)).toLocaleString('ko-KR')}원`
const pct = (n: number) => `${Math.abs(n).toFixed(1)}%`

export function totalsOf(txs: ReportTx[], y: number, m: number): Totals {
  const t: Totals = { income: 0, expense: 0, savings: 0, fixed: 0, variable: 0, count: 0, net: 0, savingsRate: null }
  for (const x of txs) {
    if (x.date.getFullYear() !== y || x.date.getMonth() + 1 !== m) continue
    if (x.kind === '수입') t.income += x.amount
    else if (x.kind === '저축') t.savings += x.amount
    else {
      t.expense += x.amount
      if (x.costType === '고정비') t.fixed += x.amount; else t.variable += x.amount
      t.count++
    }
  }
  t.net = t.income - t.expense
  t.savingsRate = t.income > 0 ? t.savings / t.income : null
  return t
}

function shift(y: number, m: number, d: number) {
  const t = y * 12 + (m - 1) + d
  return { y: Math.floor(t / 12), m: (t % 12) + 1 }
}

export function buildReport(txs: ReportTx[], y: number, m: number, monthlyGoal = 0): MonthReport {
  const daysInMonth = new Date(y, m, 0).getDate()
  const pm = shift(y, m, -1)
  const current = totalsOf(txs, y, m)
  const prev = totalsOf(txs, pm.y, pm.m)
  const lastYear = totalsOf(txs, y - 1, m)

  const cur = new Map<string, number>(), prv = new Map<string, number>(), pay = new Map<string, number>()
  const daily = new Array<number>(daysInMonth).fill(0)
  const weekday = new Array<number>(7).fill(0)
  const month: ReportTx[] = []
  for (const x of txs) {
    if (x.kind !== '지출') continue
    const xy = x.date.getFullYear(), xm = x.date.getMonth() + 1
    if (xy === y && xm === m) {
      month.push(x)
      cur.set(x.category, (cur.get(x.category) ?? 0) + x.amount)
      pay.set(x.paymentMethod, (pay.get(x.paymentMethod) ?? 0) + x.amount)
      daily[x.date.getDate() - 1] += x.amount
      weekday[x.date.getDay()] += x.amount
    } else if (xy === pm.y && xm === pm.m) {
      prv.set(x.category, (prv.get(x.category) ?? 0) + x.amount)
    }
  }

  const names = new Set([...cur.keys(), ...prv.keys()])
  const categories: CategoryRow[] = [...names].map((name) => {
    const amount = cur.get(name) ?? 0, p = prv.get(name) ?? 0
    return { name, amount, share: current.expense > 0 ? amount / current.expense : 0, prev: p, diff: amount - p, diffPct: p > 0 ? ((amount - p) / p) * 100 : null }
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

  // ── 한 줄 인사이트 ──
  const ins: string[] = []
  if (current.expense === 0 && current.income === 0) {
    ins.push('이 달에는 집계된 거래가 없습니다.')
  } else {
    if (prev.expense > 0) {
      const d = current.expense - prev.expense
      ins.push(`지출 ${won(current.expense)} — 전월보다 ${won(d)}(${pct((d / prev.expense) * 100)}) ${d >= 0 ? '늘었습니다' : '줄었습니다'}.`)
    } else if (current.expense > 0) ins.push(`지출 ${won(current.expense)} (비교할 전월 지출이 없습니다).`)
    const up = categories.filter((c) => c.diff > 0).sort((a, b) => b.diff - a.diff)[0]
    if (up && prev.expense > 0) ins.push(`가장 많이 늘어난 항목은 '${up.name}' (${won(up.diff)} 증가).`)
    const down = categories.filter((c) => c.diff < 0).sort((a, b) => a.diff - b.diff)[0]
    if (down && prev.expense > 0) ins.push(`가장 많이 줄어든 항목은 '${down.name}' (${won(down.diff)} 감소).`)
    if (categories[0] && current.expense > 0) ins.push(`'${categories[0].name}'이(가) 지출의 ${pct(categories[0].share * 100)}로 가장 큽니다.`)
    if (current.savingsRate !== null) ins.push(`저축률 ${pct(current.savingsRate * 100)} (수입 ${won(current.income)} 중 ${won(current.savings)} 저축).`)
    else if (current.income === 0 && current.expense > 0) ins.push('이 달 수입 기록이 없어 저축률은 계산하지 않았습니다.')
    if (current.net < 0) ins.push(`수입보다 지출이 ${won(current.net)} 많았습니다.`)
    if (peakDay) ins.push(`지출이 가장 컸던 날은 ${m}월 ${(peakDay as { day: number }).day}일 (${won((peakDay as { amount: number }).amount)}).`)
    if (current.expense > 0) ins.push(`고정비 비중 ${pct((current.fixed / current.expense) * 100)}, 변동비 ${pct((current.variable / current.expense) * 100)}.`)
    if (goal) ins.push(goal.status === 'over' ? `월 지출 목표를 ${won(-goal.remaining)} 초과했습니다.` : `월 지출 목표의 ${pct(goal.pct)}를 사용했습니다 (${won(goal.remaining)} 남음).`)
  }

  return {
    y, m, daysInMonth, current, prev, lastYear, categories, payments, daily,
    peakDay, avgPerDay: current.expense / daysInMonth, weekday, topTx, goal, insights: ins
  }
}

/** 클립보드/메모용 텍스트 요약 */
export function reportToText(r: MonthReport): string {
  const L: string[] = []
  L.push(`[${r.y}년 ${r.m}월 마감 리포트]`)
  L.push(`수입 ${won(r.current.income)} / 지출 ${won(r.current.expense)} / 저축 ${won(r.current.savings)} / 순수입 ${r.current.net < 0 ? '-' : ''}${won(r.current.net)}`)
  if (r.current.savingsRate !== null) L.push(`저축률 ${pct(r.current.savingsRate * 100)}`)
  L.push('')
  L.push('카테고리 TOP5')
  r.categories.slice(0, 5).forEach((c, i) => L.push(`${i + 1}. ${c.name} ${won(c.amount)} (${pct(c.share * 100)})`))
  L.push('')
  r.insights.forEach((s) => L.push(`- ${s}`))
  return L.join('\n')
}
