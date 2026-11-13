// 만기·납부 캘린더 — 대출·예금/적금·계약·기념일·정기 거래의 날짜를 한 달 단위 이벤트로 펼친다. 순수 함수.
import { lunarToSolar, toLunar } from './schedule'
import { occurrences, lastDayOf, ymd, parse, type RecurringRule } from './recurring'

export type EventType =
  | 'loan-pay' | 'loan-maturity' | 'loan-milestone'
  | 'savings-pay' | 'savings-maturity'
  | 'contract-pay' | 'contract-end' | 'contract-notice'
  | 'recurring-out' | 'recurring-in'
  | 'anniversary'

export interface CalendarEvent {
  date: string
  type: EventType
  title: string
  sub: string
  /** 금액이 있는 이벤트만 */
  amount: number | null
  /** 돈이 나가는 이벤트(월 지출 예상 합계에 넣는다) */
  outflow: boolean
  /** 같은 날 안에서 정렬 우선순위(낮을수록 위) */
  rank: number
}

export interface CalendarSources {
  loans: { id: string; product: string; institution: string; payDay?: number | null; monthlyPayment: number; maturityDate: string; status: string; balance: number }[]
  savings: { id: string; label: string; payDay: number | null; startDate: string; endDate: string; amount: number; installment: boolean }[]
  contracts: { id: string; title: string; counterparty: string; startDate: string; endDate: string; amount: number | null; cycle: string; noticeDays: number | null; terminated: boolean }[]
  anniversaries: { id: string; title: string; date: string; calendar: string; repeatYearly: boolean; person: string }[]
  recurring: RecurringRule[]
  /** 주택 대출 일정(고정금리 종료·수수료 면제·계획한 중도상환 등) — utils/housingLedger.ts housingMilestones */
  milestones?: { date: string; title: string; sub: string; amount: number | null }[]
}

export const EVENT_META: Record<EventType, { label: string; group: string; color: string }> = {
  'loan-pay':         { label: '대출 상환', group: '대출', color: '#ea580c' },
  'loan-maturity':    { label: '대출 만기', group: '대출', color: '#c2410c' },
  'loan-milestone':   { label: '대출 일정', group: '대출', color: '#9a3412' },
  'savings-pay':      { label: '적금 납입', group: '예금/적금', color: '#0d9488' },
  'savings-maturity': { label: '예금/적금 만기', group: '예금/적금', color: '#0f766e' },
  'contract-pay':     { label: '계약 결제', group: '계약', color: '#7c3aed' },
  'contract-end':     { label: '계약 종료', group: '계약', color: '#6d28d9' },
  'contract-notice':  { label: '해지·갱신 통보 기한', group: '계약', color: '#db2777' },
  'recurring-out':    { label: '정기 지출', group: '정기 거래', color: '#475569' },
  'recurring-in':     { label: '정기 수입', group: '정기 거래', color: '#2563eb' },
  'anniversary':      { label: '기념일', group: '기념일', color: '#e11d48' }
}

const monthRange = (y: number, m: number) => ({ from: ymd(y, m, 1), to: ymd(y, m, lastDayOf(y, m)) })
const inMonth = (date: string, y: number, m: number) => date.startsWith(`${y}-${String(m).padStart(2, '0')}-`)

/** start 월을 기준으로 step개월마다 day일(말일 보정)에 도래하는 날짜 중 해당 월에 속하는 것 */
function monthlyHit(startYmd: string, endYmd: string, step: number, day: number, y: number, m: number): string | null {
  const s = parse(startYmd)
  if (!s) return null
  const diff = (y * 12 + m) - (s.y * 12 + s.m)
  if (diff < 0 || diff % step !== 0) return null
  const date = ymd(y, m, Math.min(day, lastDayOf(y, m)))
  if (date < startYmd) return null
  if (endYmd && date > endYmd) return null
  return date
}

export function eventsForMonth(src: CalendarSources, y: number, m: number): CalendarEvent[] {
  const out: CalendarEvent[] = []
  const push = (e: Omit<CalendarEvent, 'rank'> & { rank?: number }) => out.push({ rank: 5, ...e })

  // 대출
  for (const l of src.loans) {
    if (l.status === '만기' || !(l.balance > 0)) continue
    const mat = parse(l.maturityDate)
    const name = [l.institution, l.product].filter(Boolean).join(' ') || '대출'
    if (l.monthlyPayment > 0 && mat) {
      const day = l.payDay && l.payDay > 0 ? l.payDay : mat.d
      const date = ymd(y, m, Math.min(day, lastDayOf(y, m)))
      if (date <= l.maturityDate) {
        push({ date, type: 'loan-pay', title: name, sub: '월 상환', amount: l.monthlyPayment, outflow: true, rank: 2 })
      }
    }
    if (mat && inMonth(l.maturityDate, y, m)) {
      push({ date: l.maturityDate, type: 'loan-maturity', title: name, sub: '만기 · 잔액 정리 필요', amount: l.balance, outflow: false, rank: 1 })
    }
  }

  // 주택 대출 일정
  for (const ms of src.milestones ?? []) {
    if (inMonth(ms.date, y, m)) push({ date: ms.date, type: 'loan-milestone', title: ms.title, sub: ms.sub, amount: ms.amount, outflow: ms.amount !== null, rank: 2 })
  }

  // 예금/적금
  for (const p of src.savings) {
    if (p.installment && p.amount > 0 && parse(p.startDate)) {
      const sd = parse(p.startDate)!
      const hit = monthlyHit(p.startDate, p.endDate, 1, p.payDay && p.payDay > 0 ? p.payDay : sd.d, y, m)
      if (hit) push({ date: hit, type: 'savings-pay', title: p.label, sub: '월 납입', amount: p.amount, outflow: true, rank: 3 })
    }
    if (p.endDate && inMonth(p.endDate, y, m)) {
      push({ date: p.endDate, type: 'savings-maturity', title: p.label, sub: '만기', amount: null, outflow: false, rank: 1 })
    }
  }

  // 계약
  const STEP: Record<string, number> = { '월': 1, '분기': 3, '반기': 6, '연': 12 }
  for (const c of src.contracts) {
    if (c.terminated) continue
    const sd = parse(c.startDate)
    if (sd && c.cycle === '일시') {
      if (inMonth(c.startDate, y, m)) push({ date: c.startDate, type: 'contract-pay', title: c.title, sub: c.counterparty || '일시 결제', amount: c.amount, outflow: true, rank: 3 })
    } else if (sd && STEP[c.cycle]) {
      const hit = monthlyHit(c.startDate, c.endDate, STEP[c.cycle], sd.d, y, m)
      if (hit) push({ date: hit, type: 'contract-pay', title: c.title, sub: `${c.cycle} 결제${c.counterparty ? ' · ' + c.counterparty : ''}`, amount: c.amount, outflow: true, rank: 3 })
    }
    if (c.endDate && parse(c.endDate)) {
      if (inMonth(c.endDate, y, m)) push({ date: c.endDate, type: 'contract-end', title: c.title, sub: '계약 종료', amount: null, outflow: false, rank: 1 })
      if (c.noticeDays && c.noticeDays > 0) {
        const e = parse(c.endDate)!
        const nd = new Date(e.y, e.m - 1, e.d - c.noticeDays)
        const notice = ymd(nd.getFullYear(), nd.getMonth() + 1, nd.getDate())
        if (inMonth(notice, y, m)) push({ date: notice, type: 'contract-notice', title: c.title, sub: `종료 ${c.noticeDays}일 전 통보 기한`, amount: null, outflow: false, rank: 0 })
      }
    }
  }

  // 기념일
  for (const a of src.anniversaries) {
    const base = parse(a.date)
    if (!base) continue
    const dates = new Set<string>()
    if (!a.repeatYearly) {
      if (inMonth(a.date, y, m)) dates.add(a.date)
    } else if (a.calendar === 'lunar') {
      const l = toLunar(a.date)
      if (l) for (const yy of [y - 1, y, y + 1]) {
        const s = lunarToSolar(yy, l.month, l.day, l.leap)
        if (s && inMonth(s, y, m)) dates.add(s)
      }
    } else if (base.m === m) {
      dates.add(ymd(y, m, Math.min(base.d, lastDayOf(y, m))))
    }
    for (const d of dates) {
      const yrs = parse(d)!.y - base.y
      push({ date: d, type: 'anniversary', title: a.title, sub: [a.person, yrs > 0 && a.repeatYearly ? `${yrs}주년` : ''].filter(Boolean).join(' · '), amount: null, outflow: false, rank: 4 })
    }
  }

  // 정기 거래 규칙
  const { from, to } = monthRange(y, m)
  for (const r of src.recurring) {
    if (!r.enabled) continue
    for (const d of occurrences(r, from, to, 40)) {
      push({ date: d, type: r.kind === '수입' ? 'recurring-in' : 'recurring-out', title: r.title, sub: r.category, amount: r.amount, outflow: r.kind === '지출', rank: 6 })
    }
  }

  return out.sort((a, b) => a.date.localeCompare(b.date) || a.rank - b.rank || a.title.localeCompare(b.title, 'ko'))
}
