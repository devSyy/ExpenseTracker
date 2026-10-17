// 정기 거래 — 매월/매주/분기/매년 반복되는 수입·지출 규칙과, 날짜 계산(순수 함수).
// 'YYYY-MM-DD' 문자열만 다룬다 (타임존 영향을 피하기 위해 Date는 로컬 자정 기준으로만 만든다).

export type RecurringCycle = 'month' | 'quarter' | 'year' | 'week'

export const CYCLE_LABEL: Record<RecurringCycle, string> = {
  month: '매월', quarter: '분기(3개월)', year: '매년', week: '매주'
}
export const WEEKDAY_LABEL = ['일', '월', '화', '수', '목', '금', '토']

export interface RecurringRule {
  id: string
  title: string
  kind: '수입' | '지출'
  category: string
  amount: number
  paymentMethod: string
  cycle: RecurringCycle
  /** month·quarter·year: 일(1~31, 짧은 달은 말일로 당김) / week: 요일(0=일~6=토) */
  day: number
  /** 시작일 — quarter·year는 이 날짜의 월이 기준 */
  startDate: string
  /** 종료일. 빈 문자열이면 무기한 */
  endDate: string
  enabled: boolean
  /** true면 앱을 열 때 자동으로 거래를 만든다. false면 '지금 생성' 버튼으로만 만든다 */
  auto: boolean
  note: string
  /** 이 날짜(포함)까지는 이미 처리했다. 사용자가 생성된 거래를 지워도 다시 만들지 않기 위한 기준선 */
  generatedThrough: string
  /** 마지막으로 거래를 만든 시각(ISO) */
  lastRunAt: string
  /** 어디서 만들었는지(계약·대출 등에서 가져온 규칙의 중복 방지용) */
  origin?: string
  createdAt: string
}

const pad = (n: number) => String(n).padStart(2, '0')
export const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`

export function parse(s: string): { y: number; m: number; d: number } | null {
  const r = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '')
  if (!r) return null
  const y = +r[1], m = +r[2], d = +r[3]
  const dt = new Date(y, m - 1, d)
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null
  return { y, m, d }
}

export const lastDayOf = (y: number, m: number) => new Date(y, m, 0).getDate()

export function addDaysYmd(s: string, n: number): string {
  const p = parse(s)
  if (!p) return s
  const dt = new Date(p.y, p.m - 1, p.d + n)
  return ymd(dt.getFullYear(), dt.getMonth() + 1, dt.getDate())
}

export function todayYmd(): string {
  const d = new Date()
  return ymd(d.getFullYear(), d.getMonth() + 1, d.getDate())
}

/** 규칙의 발생일을 [from, to] 구간에서 오름차순으로 돌려준다 (from·to 포함, 시작·종료일로 자동 제한) */
export function occurrences(rule: Pick<RecurringRule, 'cycle' | 'day' | 'startDate' | 'endDate'>, from: string, to: string, cap = 2000): string[] {
  const s = parse(rule.startDate)
  const f = parse(from), t = parse(to)
  if (!s || !f || !t) return []
  const lo = from > rule.startDate ? from : rule.startDate
  let hi = to
  if (rule.endDate && rule.endDate < hi) hi = rule.endDate
  if (lo > hi) return []
  const out: string[] = []

  if (rule.cycle === 'week') {
    const wd = Math.min(6, Math.max(0, Math.floor(rule.day)))
    const lp = parse(lo)!
    const start = new Date(lp.y, lp.m - 1, lp.d)
    const delta = (wd - start.getDay() + 7) % 7
    let cur = ymd(start.getFullYear(), start.getMonth() + 1, start.getDate())
    cur = addDaysYmd(cur, delta)
    while (cur <= hi && out.length < cap) { out.push(cur); cur = addDaysYmd(cur, 7) }
    return out
  }

  const step = rule.cycle === 'month' ? 1 : rule.cycle === 'quarter' ? 3 : 12
  const day = Math.min(31, Math.max(1, Math.floor(rule.day || s.d)))
  // 시작 월부터 step 개월씩 건너뛰며 후보를 만든다
  let idx = s.y * 12 + (s.m - 1)
  const hp = parse(hi)!
  const endIdx = hp.y * 12 + (hp.m - 1)
  for (; idx <= endIdx && out.length < cap; idx += step) {
    const y = Math.floor(idx / 12), m = (idx % 12) + 1
    const d = Math.min(day, lastDayOf(y, m))
    const date = ymd(y, m, d)
    if (date >= lo && date <= hi) out.push(date)
  }
  return out
}

/** 아직 처리하지 않은(generatedThrough 이후) 발생일. 백로그가 너무 많으면 가장 최근 maxBacklog건만 */
export function dueDates(rule: RecurringRule, today: string, maxBacklog = 36): string[] {
  if (!rule.enabled || !(rule.amount > 0)) return []
  const from = rule.generatedThrough ? addDaysYmd(rule.generatedThrough, 1) : rule.startDate
  const all = occurrences(rule, from, today)
  return all.length > maxBacklog ? all.slice(all.length - maxBacklog) : all
}

/** 다음 발생일(오늘 포함). 없으면 null */
export function nextOccurrence(rule: RecurringRule, fromYmd: string = todayYmd()): string | null {
  if (!rule.enabled) return null
  const p = parse(fromYmd)
  if (!p) return null
  const horizon = ymd(p.y + 2, p.m, Math.min(p.d, 28))
  const list = occurrences(rule, fromYmd, horizon, 1)
  return list[0] ?? null
}

/** 월 환산 금액(예상 월 고정 지출/수입 합산용) */
export function monthlyEquivalent(rule: Pick<RecurringRule, 'cycle' | 'amount'>): number {
  switch (rule.cycle) {
    case 'month': return rule.amount
    case 'quarter': return rule.amount / 3
    case 'year': return rule.amount / 12
    case 'week': return (rule.amount * 52) / 12
  }
}

export function describeRule(r: Pick<RecurringRule, 'cycle' | 'day'>): string {
  switch (r.cycle) {
    case 'month': return `매월 ${r.day}일`
    case 'quarter': return `3개월마다 ${r.day}일`
    case 'year': return `매년 ${r.day}일`
    case 'week': return `매주 ${WEEKDAY_LABEL[r.day] ?? ''}요일`
  }
}
