// 데이터 점검 — 집계를 흔드는 거래를 찾아내는 순수 함수 모음 (Vue/저장소 의존 없음, 단위 테스트가 그대로 import 한다).
//
//  1) 이체 미분류 큐   : '입금 내역/출금 내역'처럼 성격을 알 수 없는 입출금, 개인 송금을 모아 일괄 분류한다.
//                       분류가 안 되면 급여가 이체에 묻혀 수입·저축률이 틀어진다.
//     내 계좌 이체 짝  : A통장 출금 ↔ B통장 입금이 같은 금액·가까운 날짜면 계좌이체로 추천한다.
//  2) 급여(정기 수입) 탐지 : 같은 계좌에 비슷한 금액이 매달 비슷한 날짜에 들어오면 급여 후보로 본다.
//  3) 수집 공백 감지   : 결제수단별 월 건수가 직전 3개월 중앙값의 절반 미만이면 연동 누락을 의심한다.
//                       (소비 감소로 오독해 월 리포트가 칭찬하는 일을 막는다)

import { TRANSFER_CATEGORY } from './types'

/** 점검에 필요한 거래 필드만 — Transaction 이 그대로 들어온다 */
export interface CheckTx {
  id: string
  date: Date
  description: string
  amount: number
  category: string
  paymentMethod: string
  negativeAmount?: boolean
  refund?: boolean
  refundPair?: 'origin' | 'deposit'
  excluded?: boolean
}

// ───────── 1) 이체 미분류 큐 ─────────

export type TriageChoice = 'salary' | 'own' | 'personal'

/** 4지선다 중 고정 대상 3종 (나머지 '기타'는 사용자가 카테고리를 직접 고른다) */
export const TRIAGE_TARGETS: Record<TriageChoice, { label: string; category: string; type: '수입' | '이체' }> = {
  salary: { label: '급여', category: '급여', type: '수입' },
  own: { label: '내 계좌', category: TRANSFER_CATEGORY, type: '이체' },
  personal: { label: '타인 송금', category: '개인송금', type: '이체' }
}

/** 성격을 알 수 없는 입출금 카테고리 — 업로드 기본 분류('입출금')와 뱅크샐러드의 '미분류'·'이체' */
export const DEFAULT_UNCLASSIFIED = ['입출금', '미분류', '이체'] as const

/** 내용만으로는 성격을 알 수 없는 일반 표기 */
const GENERIC_DESC = /^\s*(입금|출금|송금|이체)\s*내역\s*$|^\s*차액\s*$/
/** 송금 앱이 남기는 표기 — 카테고리가 '금융>은행' 같은 지출이어도 실제로는 이체다 */
const REMIT_DESC = /^\s*송금\s*내역\s*$/
/** 마스킹된 사람 이름 (유*열, 김**, 남궁*민) */
const MASKED_NAME = /^[가-힣]{1,2}\*{1,2}[가-힣]{0,2}$/

export function isMaskedName(description: string): boolean {
  return MASKED_NAME.test((description ?? '').trim())
}

/**
 * 마스킹된 이름이 실명과 같은 사람인지 — 길이가 같고 '*' 이외의 글자가 모두 같은 자리에 있으면 같다.
 * 마스킹이 없으면 그대로 비교한다 (내용에 본인 실명이 그대로 찍히는 은행도 있다).
 */
export function nameMatches(shown: string, fullName: string): boolean {
  const a = (shown ?? '').trim()
  const b = (fullName ?? '').trim()
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== '*' && a[i] !== b[i]) return false
  return true
}

export interface TriageOptions {
  /** 큐에 넣을 카테고리 (기본 DEFAULT_UNCLASSIFIED) */
  unclassified?: readonly string[]
  /** 본인·가족 이름 — 송금 상대가 이 이름이면 '내 계좌'로 추천 */
  ownNames?: readonly string[]
  /** 급여 탐지 결과에 든 거래 id — '급여'로 추천 */
  salaryIds?: ReadonlySet<string>
}

/** 이체 미분류 큐 대상인지 — 환불 짝은 제외 (환불 로직이 이미 처리했다) */
export function isTriageCandidate(t: CheckTx, opts: TriageOptions = {}): boolean {
  if (t.refund || t.refundPair) return false
  const unclassified = opts.unclassified ?? DEFAULT_UNCLASSIFIED
  if (unclassified.includes(t.category)) return true
  // 개인 송금이 '지출 > 금융' 등으로 잡힌 경우 — 이미 이체 계열 대상 카테고리로 옮긴 건 제외
  if (REMIT_DESC.test(t.description) && !Object.values(TRIAGE_TARGETS).some((x) => x.category === t.category)) return true
  return false
}

/** 거래 한 건에 대한 추천 — 확신이 없으면 null (사용자가 고른다) */
export function suggestTriage(t: CheckTx, opts: TriageOptions = {}): TriageChoice | null {
  if (opts.salaryIds?.has(t.id)) return 'salary'
  const desc = (t.description ?? '').trim()
  if (opts.ownNames?.some((n) => nameMatches(desc, n))) return 'own'
  if (REMIT_DESC.test(desc) || isMaskedName(desc)) return 'personal'
  return null
}

export interface TriageGroup {
  key: string
  direction: '입금' | '출금'
  paymentMethod: string
  description: string
  category: string
  ids: string[]
  total: number
  first: Date
  last: Date
  /**
   * 그룹 추천. 급여 탐지에 걸린 거래가 있으면 '급여', 아니면 가장 많이 나온 추천
   * (추천이 없는 거래가 더 많으면 null)
   */
  suggestion: TriageChoice | null
  /**
   * 추천이 실제로 해당하는 거래 id — 추천대로 분류할 때는 이것만 바꾼다.
   * '입금 내역' 묶음에 급여와 이자가 섞여 있어도 이자까지 급여가 되지 않게 한다.
   */
  suggestedIds: string[]
  /** 내용이 일반 표기('입금 내역' 등)가 아니어서 규칙으로 저장할 만한지 */
  ruleable: boolean
}

/**
 * 큐 대상 거래를 (방향 · 결제수단 · 내용) 단위로 묶는다.
 * '입금 내역' 같은 일반 표기는 내용만으로는 구분이 안 되지만, 같은 계좌에서 같은 방향으로 오가는 돈은
 * 대개 성격이 같다(예: 플러스박스 입금 = 이자/내 계좌). 건수가 많은 그룹부터 보여준다.
 */
export function groupTriage(txs: readonly CheckTx[], opts: TriageOptions = {}): TriageGroup[] {
  const map = new Map<string, { g: TriageGroup; votes: Map<TriageChoice | null, string[]> }>()
  for (const t of txs) {
    if (!isTriageCandidate(t, opts)) continue
    const direction = t.negativeAmount ? '출금' : '입금'
    const description = (t.description ?? '').trim()
    const key = `${direction}|${t.paymentMethod}|${description}`
    let e = map.get(key)
    if (!e) {
      e = {
        g: { key, direction, paymentMethod: t.paymentMethod, description, category: t.category, ids: [], total: 0, first: t.date, last: t.date, suggestion: null, suggestedIds: [], ruleable: !GENERIC_DESC.test(description) && description !== '' },
        votes: new Map()
      }
      map.set(key, e)
    }
    const g = e.g
    g.ids.push(t.id)
    g.total += Math.abs(Number(t.amount) || 0)
    if (t.date < g.first) g.first = t.date
    if (t.date > g.last) g.last = t.date
    const s = suggestTriage(t, opts)
    const voters = e.votes.get(s) ?? []
    voters.push(t.id)
    e.votes.set(s, voters)
  }
  const out: TriageGroup[] = []
  for (const { g, votes } of map.values()) {
    let best: TriageChoice | null = null
    // 급여는 거래 단위로 확정된 탐지 결과라 묶음 안에서 소수여도 믿고 추천한다 (해당 거래만)
    if (votes.has('salary')) best = 'salary'
    else {
      let n = 0
      for (const [k, v] of votes) if (v.length > n || (v.length === n && k === null)) { best = k; n = v.length }
    }
    g.suggestion = best
    g.suggestedIds = best ? votes.get(best)! : []
    out.push(g)
  }
  return out.sort((a, b) => b.ids.length - a.ids.length || b.total - a.total)
}

/**
 * 이체 미분류 큐를 '처리할 묶음'과 '비활성화한 묶음'으로 나눈다.
 * 비활성화는 이 큐에서만 내려 두는 표시다 — 거래·카테고리·집계는 그대로이고, 계좌 간 이체 짝·급여 탐지에도 영향이 없다.
 * 같은 묶음이라도 비활성화한 뒤 새로 들어온 거래는 처리할 묶음으로 다시 나온다.
 */
export function splitTriage(
  txs: readonly CheckTx[],
  dismissed: ReadonlySet<string>,
  opts: TriageOptions = {}
): { active: TriageGroup[]; dismissed: TriageGroup[] } {
  const on: CheckTx[] = []
  const off: CheckTx[] = []
  for (const t of txs) (dismissed.has(t.id) ? off : on).push(t)
  return { active: groupTriage(on, opts), dismissed: groupTriage(off, opts) }
}

// ───────── 1-2) 내 계좌 간 이체 짝 ─────────
//
// A통장 출금과 B통장 입금이 같은 금액·가까운 날짜로 맞으면 내 계좌 사이를 옮긴 돈일 가능성이 높다.
// 둘 다 미분류(isTriageCandidate)일 때만 본다 — 사용자가 고른 카테고리·저축·환불 짝은 건드리지 않는다.
// 우연히 맞는 짝(같은 날 같은 금액을 보내고 받음)이 있을 수 있어 자동 적용하지 않고 추천만 한다.

export interface TransferPairOptions extends TriageOptions {
  /** 출금일과 입금일의 최대 차이(일). 기본 1 — 은행 마감 뒤 이체는 다음 날 찍힌다 */
  maxDays?: number
}

export interface TransferPair {
  key: string
  outId: string
  inId: string
  amount: number
  outAccount: string
  inAccount: string
  /** 출금일 */
  date: Date
  /** 입금일 − 출금일 (일, 음수면 입금이 먼저 찍힘) */
  dayGap: number
  /** 같은 조건으로 맞는 다른 후보가 있었다 — 짝이 바뀌었을 수 있으니 확인 필요 */
  ambiguous: boolean
}

const DAY_MS = 86_400_000
/** 시각을 버린 날짜 차이 (b − a, 일) */
function calendarDayDiff(a: Date, b: Date): number {
  const ua = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())
  const ub = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate())
  return Math.round((ub - ua) / DAY_MS)
}

/**
 * 미분류 출금·입금을 (금액 같음 · 결제수단 다름 · 날짜 maxDays 이내)로 1:1 짝짓는다.
 * 날짜가 가까운 쌍부터 확정하고, 한 번 쓴 거래는 다시 쓰지 않는다.
 */
export function detectOwnTransferPairs(txs: readonly CheckTx[], opts: TransferPairOptions = {}): TransferPair[] {
  const maxDays = opts.maxDays ?? 1
  const amountKey = (t: CheckTx) => Math.round(Math.abs(Number(t.amount) || 0))
  const ins = new Map<number, CheckTx[]>()   // 금액 → 미분류 입금
  const outs: CheckTx[] = []
  for (const t of txs) {
    if (!isTriageCandidate(t, opts) || amountKey(t) <= 0) continue
    if (t.negativeAmount) outs.push(t)
    else {
      const list = ins.get(amountKey(t)) ?? []
      list.push(t)
      ins.set(amountKey(t), list)
    }
  }

  const cands: Array<{ o: CheckTx; i: CheckTx; gap: number }> = []
  for (const o of outs) {
    for (const i of ins.get(amountKey(o)) ?? []) {
      if (i.paymentMethod === o.paymentMethod) continue
      const gap = calendarDayDiff(o.date, i.date)
      if (Math.abs(gap) <= maxDays) cands.push({ o, i, gap })
    }
  }
  // 날짜 차이가 작은 쌍 → 출금 뒤 입금(정상 순서) → 시간 순
  cands.sort((a, b) =>
    Math.abs(a.gap) - Math.abs(b.gap) ||
    (a.gap < 0 ? 1 : 0) - (b.gap < 0 ? 1 : 0) ||
    a.o.date.getTime() - b.o.date.getTime() ||
    Math.abs(a.i.date.getTime() - a.o.date.getTime()) - Math.abs(b.i.date.getTime() - b.o.date.getTime())
  )

  const used = new Set<string>()
  const out: TransferPair[] = []
  for (const c of cands) {
    if (used.has(c.o.id) || used.has(c.i.id)) continue
    // 같은 날짜 차이로 맞는 다른 미사용 후보가 어느 한쪽에라도 있으면 애매한 짝
    const ambiguous = cands.some((x) => x !== c && Math.abs(x.gap) === Math.abs(c.gap) &&
      ((x.o === c.o && !used.has(x.i.id)) || (x.i === c.i && !used.has(x.o.id))))
    used.add(c.o.id); used.add(c.i.id)
    out.push({
      key: `${c.o.id}>${c.i.id}`,
      outId: c.o.id,
      inId: c.i.id,
      amount: amountKey(c.o),
      outAccount: c.o.paymentMethod,
      inAccount: c.i.paymentMethod,
      date: c.o.date,
      dayGap: c.gap,
      ambiguous
    })
  }
  return out.sort((a, b) => b.date.getTime() - a.date.getTime() || b.amount - a.amount)
}

// ───────── 2) 급여(정기 수입) 탐지 ─────────

export interface SalaryOptions {
  /** 이 금액 미만 입금은 보지 않는다 (이자·캐시백 노이즈) */
  minAmount?: number
  /** 같은 무리로 볼 금액 허용 오차 (중앙값 대비 비율) */
  tolerance?: number
  /** 최소 연속성 — 서로 다른 달 수 */
  minMonths?: number
  /** 입금일 허용 편차(일) */
  dayWindow?: number
  /** 수입 후보로 볼 거래인지 — 기본: 양수(입금) + 환불 아님 */
  isCandidate?: (t: CheckTx) => boolean
}

export interface SalaryCandidate {
  key: string
  paymentMethod: string
  /** 가장 많이 나온 내용 */
  description: string
  /** 달마다 하나씩 고른 거래 id */
  ids: string[]
  months: string[]
  medianAmount: number
  /** 대표 입금일 (1~31) */
  typicalDay: number
  /** 최근 달까지 이어지는지 — 마지막 입금이 데이터 마지막 달 또는 그 직전 달 */
  ongoing: boolean
}

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
const monthIndex = (k: string) => { const [y, m] = k.split('-').map(Number); return y! * 12 + (m! - 1) }

export function median(xs: readonly number[]): number {
  if (xs.length === 0) return 0
  const s = [...xs].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2
}

/** 월 경계를 넘는 날짜 거리 — 말일(31)과 1일은 1일 차이로 본다 (급여일이 주말이면 앞당겨진다) */
function dayDistance(a: number, b: number): number {
  const d = Math.abs(a - b)
  return Math.min(d, 31 - d)
}

/**
 * 대표 입금일 — anchor 기준 부호 있는 거리(-15~+15)의 중앙값으로 구한다.
 * 그냥 중앙값을 내면 [30, 31, 1, 2]가 16일이 된다 (월 경계를 넘는 무리).
 */
export function circularTypicalDay(days: readonly number[], anchor: number): number {
  const offsets = days.map((d) => ((d - anchor + 31 + 15) % 31) - 15)
  const day = anchor + Math.round(median(offsets))
  return ((day - 1 + 31) % 31) + 1
}

/**
 * 계좌별로 비슷한 금액의 입금이 **서로 다른 달 minMonths 번 이상**, 비슷한 날짜에 반복되면 급여 후보로 돌려준다.
 * 금액이 큰 무리부터 확정하고, 확정된 거래는 다른 무리에 다시 쓰지 않는다.
 */
export function detectSalary(txs: readonly CheckTx[], opts: SalaryOptions = {}): SalaryCandidate[] {
  const minAmount = opts.minAmount ?? 50_000
  const tolerance = opts.tolerance ?? 0.2
  const minMonths = opts.minMonths ?? 3
  const dayWindow = opts.dayWindow ?? 4
  const isCandidate = opts.isCandidate ?? ((t: CheckTx) => !t.negativeAmount && !t.refund && !t.refundPair)

  const lastMonth = txs.reduce((mx, t) => Math.max(mx, monthIndex(monthKey(t.date))), -Infinity)
  const byAccount = new Map<string, CheckTx[]>()
  for (const t of txs) {
    if (!isCandidate(t) || !(Math.abs(t.amount) >= minAmount)) continue
    const list = byAccount.get(t.paymentMethod) ?? []
    list.push(t)
    byAccount.set(t.paymentMethod, list)
  }

  const out: SalaryCandidate[] = []
  for (const [account, list] of byAccount) {
    const used = new Set<string>()
    // 금액 내림차순으로 씨앗을 잡아 무리를 만든다
    const sorted = [...list].sort((a, b) => b.amount - a.amount)
    for (const seed of sorted) {
      if (used.has(seed.id)) continue
      const members = sorted.filter((t) => !used.has(t.id) && Math.abs(t.amount - seed.amount) <= seed.amount * tolerance)
      // 날짜 무리: 가장 흔한 입금일 주변만 남긴다
      const days = members.map((t) => t.date.getDate())
      let anchor = days[0]!
      let bestCount = 0
      for (const d of days) {
        const c = days.filter((x) => dayDistance(x, d) <= dayWindow).length
        if (c > bestCount) { bestCount = c; anchor = d }
      }
      const near = members.filter((t) => dayDistance(t.date.getDate(), anchor) <= dayWindow)
      // 달마다 하나 — 씨앗 금액에 가장 가까운 것
      const perMonth = new Map<string, CheckTx>()
      for (const t of near) {
        const k = monthKey(t.date)
        const cur = perMonth.get(k)
        if (!cur || Math.abs(t.amount - seed.amount) < Math.abs(cur.amount - seed.amount)) perMonth.set(k, t)
      }
      if (perMonth.size < minMonths) continue
      const picked = [...perMonth.values()].sort((a, b) => a.date.getTime() - b.date.getTime())
      for (const t of picked) used.add(t.id)
      const descCount = new Map<string, number>()
      for (const t of picked) descCount.set(t.description, (descCount.get(t.description) ?? 0) + 1)
      const description = [...descCount.entries()].sort((a, b) => b[1] - a[1])[0]![0]
      const months = picked.map((t) => monthKey(t.date))
      out.push({
        key: `${account}|${months[0]}|${Math.round(seed.amount)}`,
        paymentMethod: account,
        description,
        ids: picked.map((t) => t.id),
        months,
        medianAmount: Math.round(median(picked.map((t) => t.amount))),
        typicalDay: circularTypicalDay(picked.map((t) => t.date.getDate()), anchor),
        ongoing: lastMonth - monthIndex(months[months.length - 1]!) <= 1
      })
    }
  }
  return out.sort((a, b) => b.months.length - a.months.length || b.medianAmount - a.medianAmount)
}

// ───────── 3) 수집 공백 감지 ─────────

export interface GapOptions {
  /** 직전 몇 개월 중앙값과 비교할지 */
  lookback?: number
  /** 중앙값 대비 이 비율 미만이면 공백 의심 */
  ratio?: number
  /** 직전 중앙값이 이보다 작으면(원래 드물게 쓰는 수단) 판정하지 않는다 */
  minBaseline?: number
}

export interface CollectionGap {
  /** 결제수단 이름. '' 이면 전체 합계 */
  paymentMethod: string
  month: string
  count: number
  baseline: number
  /** count / baseline */
  ratio: number
}

/** 월 × 결제수단 건수 — 데이터 첫 달~마지막 달 사이의 빈 달은 0건으로 채운다 */
export function monthlyCounts(txs: readonly CheckTx[]): { months: string[]; byPayment: Map<string, number[]>; total: number[] } {
  if (txs.length === 0) return { months: [], byPayment: new Map(), total: [] }
  let lo = Infinity, hi = -Infinity
  for (const t of txs) { const i = monthIndex(monthKey(t.date)); if (i < lo) lo = i; if (i > hi) hi = i }
  const months: string[] = []
  for (let i = lo; i <= hi; i++) months.push(`${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`)
  const byPayment = new Map<string, number[]>()
  const total = new Array<number>(months.length).fill(0)
  for (const t of txs) {
    const idx = monthIndex(monthKey(t.date)) - lo
    const arr = byPayment.get(t.paymentMethod) ?? new Array<number>(months.length).fill(0)
    arr[idx]!++
    byPayment.set(t.paymentMethod, arr)
    total[idx]!++
  }
  return { months, byPayment, total }
}

/**
 * 결제수단별(그리고 전체) 월 건수가 직전 lookback개월 중앙값의 ratio 미만으로 떨어진 달을 찾는다.
 * 데이터의 첫 달과 마지막 달은 기간이 잘려 있을 수 있어 판정하지 않는다.
 * 직전 달들이 이미 공백으로 떨어졌어도 기준선은 그대로 이어서 계산하므로, 공백이 몇 달 이어지면
 * 기준선 자체가 내려가 경고가 멈춘다 — "급감한 시점"을 짚는 용도다.
 */
export function detectCollectionGaps(txs: readonly CheckTx[], opts: GapOptions = {}): CollectionGap[] {
  const lookback = opts.lookback ?? 3
  const ratio = opts.ratio ?? 0.5
  const minBaseline = opts.minBaseline ?? 5
  const { months, byPayment, total } = monthlyCounts(txs)
  const out: CollectionGap[] = []
  const scan = (paymentMethod: string, counts: number[]) => {
    for (let i = lookback; i < counts.length - 1; i++) {
      const baseline = median(counts.slice(i - lookback, i))
      if (baseline < minBaseline) continue
      const r = counts[i]! / baseline
      if (r < ratio) out.push({ paymentMethod, month: months[i]!, count: counts[i]!, baseline, ratio: r })
    }
  }
  scan('', total)
  for (const [pm, counts] of byPayment) scan(pm, counts)
  return out.sort((a, b) => b.month.localeCompare(a.month) || a.ratio - b.ratio)
}
