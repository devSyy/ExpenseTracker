// 환불(Refund) 판정 로직.
//
// 규칙 — 음수라고 무조건 환불이 아니다. 아래 두 조건을 **모두** 만족할 때만 환불이다.
//   1) 거래 유형이 지출일 것 (수입 카테고리의 음수는 환불이 아니다)
//   2) 같은 금액의 **양수 지출 거래**가 짝으로 존재할 것 (부호만 반대, 절대값 동일)
//
// 짝을 찾지 못한 음수 지출은 카테고리를 바꾸지 않는다(원래 분류 유지).
// 다만 음수 금액은 "쓴 돈"이 아니므로 지출 합계에는 넣지 않는다 —
// 이는 분류(category)와 별개인 negativeAmount 플래그로 표현한다.
//
// 짝짓기는 한 번 쓴 양수 거래를 다시 쓰지 않는 1:1 매칭이며,
// 같은 금액 후보가 여러 개면 환불일보다 앞선(또는 같은 날) 거래 중 가장 가까운 것을 고른다.
// (환불은 결제 이후에 발생하므로) 앞선 거래가 없으면 남은 후보 중 가장 가까운 날짜를 쓴다.
//
// 계좌이체·송금은 환불이 아니다 — 이체 성격 거래(isTransferLike)는 환불 쪽으로도, 원래 결제 쪽으로도 쓰지 않는다.
// 입출금 통장에서는 보낸 돈(음수)과 받은 돈(양수)의 금액이 같은 일이 흔해서, 이를 거르지 않으면
// 송금·내 계좌 이체가 '환불'로 바뀐다. ('입출금'은 유형이 '지출'이고 미등록 카테고리도 '지출'로 보기 때문)
import { REFUND_CATEGORY, TRANSFER_CATEGORY } from './types'
import type { Transaction } from './types'
import { isMaskedName } from './dataCheck'

export interface RefundMatchResult {
  /** 환불로 분류된 건수 (짝이 맞은 음수 지출) */
  refundCount: number
  /** 음수지만 짝을 찾지 못해 환불로 분류하지 않은 건수 */
  unmatchedNegativeCount: number
}

export interface RefundMatchOptions {
  /**
   * 해당 카테고리가 "지출" 유형인지 판단한다.
   * 기본값은 모두 지출로 간주 — 등록되지 않은 카테고리의 기본 유형이 '지출'이기 때문.
   */
  isExpenseCategory?: (category: string) => boolean
}

/** 이체 성격 카테고리 — 유형 설정과 무관하게 이름만으로 이체로 본다 (뱅크샐러드의 '이체'·'미분류' 포함) */
const TRANSFER_CATEGORIES: ReadonlySet<string> = new Set(['입출금', '카드대금', '내계좌이체', '이체', TRANSFER_CATEGORY, '개인송금', '미분류'])
/** 이체·송금 표기 — '자동이체'(공과금·보험료 납부)는 결제이므로 뺀다 */
const TRANSFER_DESC = /(?<!자동)이체|송금|^\s*(입금|출금)\s*내역\s*$/

/**
 * 계좌이체·송금 성격의 거래인지 — 환불 짝짓기에서 제외한다.
 *  - 파일 타입 열이 '이체'
 *  - 카테고리가 이체 계열 (TRANSFER_CATEGORIES)
 *  - 내용이 이체·송금 표기이거나 마스킹된 사람 이름(유*열)
 */
export function isTransferLike(t: Pick<Transaction, 'category' | 'description'> & { fileType?: string }): boolean {
  if (t.fileType === '이체') return true
  if (TRANSFER_CATEGORIES.has(t.category)) return true
  const desc = (t.description ?? '').trim()
  return TRANSFER_DESC.test(desc) || isMaskedName(desc)
}

/** 금액 비교용 키 — 소수점 오차를 피하기 위해 정수(원) 단위로 반올림 */
function amountKey(n: number): number {
  return Math.round(Math.abs(Number(n) || 0))
}

const REFUND_WORDS = /환불|취소|반품|환급/

// ───────── 부호 규약 판별 ─────────
//
// 파일마다 금액 부호의 뜻이 다르다.
//  - 'positive' : 양수 = 지출, 음수 = 취소/환불 (카드사 명세서)
//  - 'negative' : 음수 = 지출(출금), 양수 = 입금 (은행 입출금·뱅크샐러드류 내보내기 — 타입 열이 없어도 이 규약이 많다)
// 반대 규약으로 짝을 지으면 실제 결제가 '환불'이 되고 진짜 환불금이 원래 결제로 표시된다.
// 결제수단(계좌/카드)마다 판별하고, 판단이 안 서는 결제수단은 같은 파일의 다수 규약을 따른다.

export type SignConvention = 'positive' | 'negative'

/** 입금으로만 쓰이는 표현 — 이 표현이 양수 쪽에 있으면 양수 = 입금이다 */
const INCOME_DESC = /이자|급여|월급|상여|성과금|캐시백|보험금|입금/

/**
 * 결제수단별 부호 규약.
 *  1) 입금 표현(이자·급여·캐시백…)이 한쪽 부호에만 2건 이상 몰려 있으면 그 반대가 지출
 *  2) 5건 이상에서 음수가 70% 이상이면 음수 = 지출, 20% 이하이고 입금 표현이 없으면 양수 = 지출
 *  3) 판단이 안 서면 판정된 결제수단의 거래 수 다수결, 그것도 없으면 'positive'(종전 동작)
 */
export function detectSignConvention(txs: readonly Transaction[]): Map<string, SignConvention> {
  const stats = new Map<string, { n: number; neg: number; incPos: number; incNeg: number }>()
  for (const t of txs) {
    const s = stats.get(t.paymentMethod) ?? { n: 0, neg: 0, incPos: 0, incNeg: 0 }
    s.n++
    const income = INCOME_DESC.test(t.description ?? '')
    if (t.negativeAmount) { s.neg++; if (income) s.incNeg++ } else if (income) s.incPos++
    stats.set(t.paymentMethod, s)
  }
  const decided = new Map<string, SignConvention>()
  let negVotes = 0
  let posVotes = 0
  for (const [pm, s] of stats) {
    let c: SignConvention | null = null
    if (s.incPos >= 2 && s.incPos > s.incNeg * 3) c = 'negative'
    else if (s.incNeg >= 2 && s.incNeg > s.incPos * 3) c = 'positive'
    else if (s.n >= 5 && s.neg / s.n >= 0.7) c = 'negative'
    else if (s.n >= 5 && s.neg / s.n <= 0.2 && s.incPos === 0) c = 'positive'
    if (!c) continue
    decided.set(pm, c)
    if (c === 'negative') negVotes += s.n
    else posVotes += s.n
  }
  const fallback: SignConvention = negVotes > posVotes ? 'negative' : 'positive'
  const out = new Map<string, SignConvention>()
  for (const pm of stats.keys()) out.set(pm, decided.get(pm) ?? fallback)
  return out
}

/**
 * '음수 = 지출' 규약 결제수단에 양수(입금)로 들어온 거래 id — 소유자(멤버)별로 규약을 판별한다.
 * 이 행들은 카테고리가 지출 유형이어도 쓴 돈이 아니다 (집계의 flowKind가 지출에서 뺀다).
 */
export function negativeConventionInflowIds(txs: readonly Transaction[]): Set<string> {
  const byOwner = new Map<string, Transaction[]>()
  for (const t of txs) {
    const k = ownerKey(t)
    const list = byOwner.get(k)
    if (list) list.push(t)
    else byOwner.set(k, [t])
  }
  const out = new Set<string>()
  for (const list of byOwner.values()) {
    const conv = detectSignConvention(list)
    for (const t of list) if (!t.negativeAmount && conv.get(t.paymentMethod) === 'negative') out.add(t.id)
  }
  return out
}

/** 입출금 계좌 성격의 결제수단 — 양수가 결제 취소가 아니라 일반 입금일 수 있다 */
const ACCOUNT_LIKE = /통장|계좌|입출금|예금|적금|예탁금|청약|머니|박스|저금통/
/** 사업자 표기 — 계좌로 들어온 양수가 가맹점이 돌려준 돈인지 가르는 단서 */
const BUSINESS_MARK = /\(주\)|㈜|주식회사|\(유\)|유한회사/

/** 가맹점 비교용 키 — 사업자 표기·기호·숫자·공백을 뺀 앞 4글자 */
function merchantKey(desc: string): string {
  return (desc ?? '')
    .replace(BUSINESS_MARK, '')
    .replace(/[\s\d()[\]{}\-_.,·/]+/g, '')
    .replace(REFUND_WORDS, '')
    .slice(0, 4)
}
function sameMerchant(a: string, b: string): boolean {
  const ka = merchantKey(a)
  const kb = merchantKey(b)
  if (ka.length < 2 || kb.length < 2) return false
  const n = Math.min(ka.length, kb.length)
  return ka.slice(0, n) === kb.slice(0, n)
}

/**
 * 음수 = 지출 규약에서 양수 행이 환불금인지.
 *  - 'always' : 카드·간편결제의 양수(= 결제 취소) 또는 계좌로 들어온 환불·취소 표현 — 짝이 없어도 환불
 *  - 'paired' : 계좌로 들어온 사업자 이름의 양수 — 같은 가맹점·같은 금액의 이전 결제와 짝이 맞을 때만 환불
 *  - null     : 일반 입금(급여·이자·송금 등) — 환불이 아니다
 */
type DepositKind = 'always' | 'paired' | null
function negativeConventionDeposit(t: Transaction, isExpense: (t: Transaction) => boolean): DepositKind {
  if (t.negativeAmount || !isExpense(t)) return null
  const desc = t.description ?? ''
  if (INCOME_DESC.test(desc)) return null
  if (!ACCOUNT_LIKE.test(t.paymentMethod ?? '')) return 'always'
  if (REFUND_WORDS.test(desc)) return 'always'
  if (BUSINESS_MARK.test(desc)) return 'paired'
  return null
}

/**
 * 거래 목록에서 환불 짝을 찾아 분류한다.
 * 입력 배열은 변경하지 않고, 분류가 반영된 **새 배열**을 돌려준다.
 *
 * 규약 결정 순서: 타입 열('지출'인 양수 행)이 있으면 타입 열 규약 → 없으면 결제수단별 부호 규약 판별.
 */
export function classifyRefunds(
  txs: Transaction[],
  opts: RefundMatchOptions = {}
): { transactions: Transaction[]; result: RefundMatchResult } {
  // 이체 성격 거래는 지출 유형 카테고리여도 환불 판정 대상이 아니다.
  // 이미 '환불' 카테고리인 행(파일에 적혀 있었거나 사용자가 고른 것)도 다시 짝짓지 않는다.
  const isExpenseOpt = opts.isExpenseCategory ?? (() => true)
  const isExpense = (t: Transaction) => t.category !== REFUND_CATEGORY && isExpenseOpt(t.category) && !isTransferLike(t)

  // 타입 열이 있는 파일(지출=음수 규약)이면 그 규칙으로만 분류한다 — 아래 기존 규칙(음수=환불)은 정반대 전제라
  // 결제(음수)를 환불로 잘못 바꾸고 실제 환불금(양수 지출)을 그대로 두게 된다.
  if (txs.some((t) => t.refundDeposit)) {
    return classifyTypedRefunds(txs, isExpense, (t) => (t.refundDeposit && !isTransferLike(t) ? 'always' : null))
  }

  // 타입 열이 없으면 결제수단별 부호 규약으로 나눠 각자의 규칙으로 분류한다
  const conv = detectSignConvention(txs)
  const negIdx: number[] = []
  const posIdx: number[] = []
  txs.forEach((t, i) => (conv.get(t.paymentMethod) === 'negative' ? negIdx : posIdx).push(i))
  if (negIdx.length === 0) return classifyPositiveConvention(txs, isExpense)

  const neg = classifyTypedRefunds(negIdx.map((i) => txs[i]!), isExpense, (t) => negativeConventionDeposit(t, isExpense))
  const pos = posIdx.length > 0
    ? classifyPositiveConvention(posIdx.map((i) => txs[i]!), isExpense)
    : { transactions: [], result: { refundCount: 0, unmatchedNegativeCount: 0 } }
  const out = txs.slice()
  negIdx.forEach((i, k) => { out[i] = neg.transactions[k]! })
  posIdx.forEach((i, k) => { out[i] = pos.transactions[k]! })
  return {
    transactions: out,
    result: {
      refundCount: neg.result.refundCount + pos.result.refundCount,
      unmatchedNegativeCount: neg.result.unmatchedNegativeCount + pos.result.unmatchedNegativeCount
    }
  }
}

/**
 * 양수 = 지출 규약(카드사 명세서)의 환불 분류 — 같은 금액의 양수 결제와 짝이 맞는 음수만 환불이다.
 */
function classifyPositiveConvention(
  txs: Transaction[],
  isExpense: (t: Transaction) => boolean
): { transactions: Transaction[]; result: RefundMatchResult } {
  // 환불금이 들어온 '입금 행' 후보 — 내용에 환불·취소 표현이 있는 양수 거래만.
  // 금액만으로 짝을 맞추면 계좌이체·급여·'입금 내역' 같은 일반 입금이 같은 금액의 결제와
  // 우연히 맞아 멀쩡한 지출이 대량으로 환불 상계 처리된다(지출 합계가 비어 보이는 원인).
  // 그래서 입금 행에는 환불 표현을 반드시 요구한다. 이런 행은 결제의 짝 후보 풀에도 넣지 않는다.
  const isDepositLike = (t: Transaction) =>
    !t.negativeAmount && REFUND_WORDS.test(t.description ?? '')

  // 지출 유형의 양수 거래를 금액별로 모아 둔다 (짝 후보 풀)
  const positivePool = new Map<number, number[]>()   // 금액 → 원본 인덱스 목록
  txs.forEach((t, i) => {
    if (t.negativeAmount) return
    if (!isExpense(t)) return
    if (isDepositLike(t)) return
    const k = amountKey(t.amount)
    if (k <= 0) return
    const list = positivePool.get(k)
    if (list) list.push(i)
    else positivePool.set(k, [i])
  })

  const consumed = new Set<number>()   // 이미 짝으로 쓴 양수 거래 인덱스
  const links = new Map<number, 'origin' | 'deposit'>()   // 환불 짝의 상대편 행 표시
  const peers = new Map<number, number>()                   // 인덱스 → 짝 상대 인덱스 (양방향)

  /** 같은 금액의 미사용 양수 지출 중 짝을 고른다 — 기준일 이전(또는 같은 날) 우선, 없으면 가장 가까운 날짜 */
  const pickPartner = (amount: number, date: unknown): number | null => {
    const cands = (positivePool.get(amountKey(amount)) ?? []).filter((i) => !consumed.has(i))
    if (cands.length === 0) return null
    const time = date instanceof Date ? date.getTime() : 0
    const before = cands.filter((i) => {
      const d = txs[i]!.date
      return d instanceof Date && d.getTime() <= time
    })
    const pool = before.length > 0 ? before : cands
    let pick = pool[0]!
    let bestGap = Infinity
    for (const i of pool) {
      const d = txs[i]!.date
      const gap = Math.abs((d instanceof Date ? d.getTime() : 0) - time)
      if (gap < bestGap) { bestGap = gap; pick = i }
    }
    consumed.add(pick)
    return pick
  }
  let refundCount = 0
  let unmatchedNegativeCount = 0

  const out = txs.map((t, idx) => {
    if (!t.negativeAmount) return t

    // 조건 1 — 수입 카테고리·이체 성격의 음수는 환불이 아니다 (분류 그대로 유지)
    if (!isExpense(t)) {
      unmatchedNegativeCount++
      return t
    }

    // 조건 2 — 같은 금액의 양수 지출 거래가 있어야 한다
    const pick = pickPartner(t.amount, t.date)
    if (pick === null) {
      unmatchedNegativeCount++
      return t                      // 짝 없음 → 원래 분류 유지
    }
    links.set(pick, 'origin')       // 취소된 원래 결제 행에도 환불 배지를 붙인다
    peers.set(pick, idx); peers.set(idx, pick)
    refundCount++

    // 환불로 분류 — 카테고리를 '환불'로 바꾸고 원본 카테고리는 비고에 남긴다
    const original = t.category
    const note = original && original !== REFUND_CATEGORY
      ? [t.note, `원본 카테고리: ${original}`].filter(Boolean).join(' / ')
      : t.note
    return { ...t, refund: true, category: REFUND_CATEGORY, note }
  })

  // 환불금이 입금으로 들어온 양수 행 — 같은 금액의 미사용 결제와 짝이 맞으면 배지만 붙인다.
  // (카테고리·금액·집계는 그대로 — 수입 집계 규칙을 건드리지 않는다)
  out.forEach((t, i) => {
    if (t.refund || !isDepositLike(t)) return
    if (!isExpense(t)) return   // 저축·수입·이체 카테고리·이체 성격 행에는 환불 배지를 붙이지 않는다
    if (amountKey(t.amount) <= 0) return
    const pick = pickPartner(t.amount, t.date)
    if (pick === null) return
    links.set(pick, 'origin')
    links.set(i, 'deposit')
    peers.set(pick, i); peers.set(i, pick)
  })

  const linked = out.map((t, i) => {
    const link = links.get(i)
    const peer = peers.get(i)
    if (!link && peer === undefined) return t
    return {
      ...t,
      ...(link ? { refundPair: link } : {}),
      ...(peer !== undefined ? { refundPeer: txs[peer]!.id } : {})
    }
  })

  return { transactions: linked, result: { refundCount, unmatchedNegativeCount } }
}

/**
 * 타입 열 기반 환불 분류 — '지출' 타입의 **양수** 행(refundDeposit)이 환불금이다.
 *  - 환불 행: 카테고리를 '환불'로 바꾸고(원본 카테고리는 비고), refund=true, refundPair='deposit'
 *    → 내용 칸에 '환불' 배지가 붙고 취소선 처리되며 지출 합계에서는 빠진다.
 *  - 원래 결제 행: 같은 금액의 음수 지출 중 환불일 이전(같은 날 포함)에서 결제수단이 같은 것을 우선,
 *    그다음 가장 가까운 날짜를 1:1로 골라 refundPair='origin' (카테고리·금액은 그대로, 환불과 함께 상계).
 *  - 짝이 없어도 환불 행은 환불로 분류한다 (환불금은 지출이 아니므로 지출 합계에 넣으면 안 된다).
 *  - 이체 성격 행(isTransferLike)은 타입이 '지출'이어도 환불·원래 결제 어느 쪽으로도 쓰지 않는다.
 *
 * 타입 열이 없는 '음수 = 지출' 규약 파일도 이 함수를 쓴다. 어떤 양수 행이 환불금인지는 depositKind가 정한다
 * ('paired'는 같은 가맹점의 이전 결제와 짝이 맞을 때만 환불로 본다).
 */
function classifyTypedRefunds(
  txs: Transaction[],
  isExpense: (t: Transaction) => boolean,
  depositKind: (t: Transaction) => DepositKind
): { transactions: Transaction[]; result: RefundMatchResult } {
  const pool = new Map<number, number[]>()   // 금액 → 결제(음수 지출) 행 인덱스
  txs.forEach((t, i) => {
    if (!t.negativeAmount || t.refundDeposit || !isExpense(t)) return
    const k = amountKey(t.amount)
    if (k <= 0) return
    const list = pool.get(k)
    if (list) list.push(i)
    else pool.set(k, [i])
  })

  const consumed = new Set<number>()
  const origins = new Set<number>()
  const deposits = txs
    .map((t, i) => ({ t, i, kind: depositKind(t) }))
    .filter(({ kind }) => kind !== null)
    .sort((a, b) => a.t.date.getTime() - b.t.date.getTime())

  const refunded = new Map<number, Transaction>()
  const originPeer = new Map<number, string[]>()   // 결제 행 인덱스 → 환불 행 id (나눠서 받은 환불이면 여러 개)
  const link = (origin: number, parts: number[]) => {
    consumed.add(origin); origins.add(origin)
    originPeer.set(origin, parts.map((i) => txs[i]!.id))
    for (const i of parts) refunded.set(i, { ...refunded.get(i)!, refundPeer: txs[origin]!.id })
  }
  /** 같은 금액의 미사용 결제 중 짝 — 결제수단이 같은 것, 그다음 날짜가 가까운 것 */
  const pickOne = (t: Transaction, sameShop: boolean): number | null => {
    const time = t.date.getTime()
    let pick: number | null = null
    let best: [number, number] = [2, Infinity]   // [결제수단 불일치 여부, 날짜 간격]
    for (const j of pool.get(amountKey(t.amount)) ?? []) {
      const c = txs[j]!
      if (consumed.has(j) || c.date.getTime() > time) continue
      if (sameShop && !sameMerchant(c.description, t.description)) continue
      const score: [number, number] = [c.paymentMethod === t.paymentMethod ? 0 : 1, time - c.date.getTime()]
      if (score[0] < best[0] || (score[0] === best[0] && score[1] < best[1])) { best = score; pick = j }
    }
    return pick
  }

  // ① 같은 가맹점·같은 금액의 결제와 1:1로 짝짓는다 ('paired' 입금은 여기서 짝이 없으면 환불이 아니다)
  const later: number[] = []   // 같은 가맹점 결제를 못 찾은 환불 행 ('always'만)
  for (const { t, i, kind } of deposits) {
    const pick = pickOne(t, true)
    if (pick === null && kind === 'paired') continue   // 짝 없는 일반 입금은 환불이 아니다
    const original = t.category
    const note = original && original !== REFUND_CATEGORY
      ? [t.note, `원본 카테고리: ${original}`].filter(Boolean).join(' / ')
      : t.note
    refunded.set(i, { ...t, refund: true, refundPair: 'deposit', category: REFUND_CATEGORY, note })
    if (pick !== null) link(pick, [i])
    else later.push(i)
  }
  // ② 나눠서 받은 환불 — 남은 환불 여러 건의 합이 같은 가맹점 결제 1건과 같으면 그 결제와 짝짓는다
  const split = matchSplitRefunds(txs, later, pool, consumed)
  const splitParts = new Set<number>()
  for (const [origin, parts] of split) { link(origin, parts); parts.forEach((i) => splitParts.add(i)) }
  // ③ 그래도 남은 환불은 종전처럼 금액만 같은 결제와 짝짓는다 (가맹점 표기가 결제와 다른 환불 — 예: 간편결제 경유)
  for (const i of later) {
    if (splitParts.has(i)) continue
    const pick = pickOne(txs[i]!, false)
    if (pick !== null) link(pick, [i])
  }

  const out = txs.map((t, i) => {
    const r = refunded.get(i)
    if (r) return r
    if (!origins.has(i)) return t
    const peers = originPeer.get(i)!
    return { ...t, refundPair: 'origin' as const, refundPeer: peers[0]!, ...(peers.length > 1 ? { refundPeers: peers } : {}) }
  })
  return { transactions: out, result: { refundCount: refunded.size, unmatchedNegativeCount: 0 } }
}

/** 나눠서 받은 환불 한 묶음의 최대 건수 */
const SPLIT_MAX_PARTS = 4
/** 한 묶음의 환불이 흩어져 있을 수 있는 최대 기간(일) — 첫 환불부터 */
const SPLIT_SPAN_DAYS = 31
/** 결제부터 첫 환불까지 허용하는 최대 기간(일) */
const SPLIT_LOOKBACK_DAYS = 120
const DAY_MS = 86_400_000

/**
 * 나눠서 받은 환불을 원래 결제와 짝짓는다. 반환: 결제 행 인덱스 → 환불 행 인덱스들.
 *
 * 결제 1건을 여러 번에 나눠 환불받으면(예: 기차표 62,700원 → 30,500원 + 32,200원) 금액이 같은 결제가 없어
 * 1:1 짝짓기에서 빠지고, 원래 결제가 지출에 그대로 남는다. 원래 결제 행은 금액 전체가 상계되므로
 * **환불 합계가 결제 금액과 정확히 같을 때만** 짝짓는다 (일부만 환불받은 결제는 그대로 둔다).
 *
 * 잘못 짝짓지 않도록 조건을 좁게 둔다:
 *  - 같은 결제수단·같은 가맹점(merchantKey)의 환불끼리만 묶는다 — 간편결제 내역과 카드 내역에 같은 환불이
 *    두 번 기록돼 있어도 결제수단이 다른 쪽은 섞이지 않으므로, 결제 하나가 두 번 상계되지 않는다
 *  - 결제도 같은 결제수단·같은 가맹점이고, 첫 환불일 이전(같은 날 포함) SPLIT_LOOKBACK_DAYS 안이어야 한다
 *  - 한 묶음은 2~SPLIT_MAX_PARTS건, 첫 환불부터 SPLIT_SPAN_DAYS 안
 * 후보가 여러 개면 건수가 적은 묶음, 그다음 결제일이 가장 가까운 것을 고른다.
 */
function matchSplitRefunds(
  txs: Transaction[],
  unmatched: number[],
  pool: Map<number, number[]>,
  consumed: Set<number>
): Map<number, number[]> {
  const result = new Map<number, number[]>()
  const groups = new Map<string, number[]>()
  for (const i of unmatched) {
    const t = txs[i]!
    const mk = merchantKey(t.description)
    if (mk.length < 2) continue
    const k = `${t.paymentMethod}\u0001${mk}`
    const list = groups.get(k)
    if (list) list.push(i)
    else groups.set(k, [i])
  }
  const timeOf = (i: number) => txs[i]!.date.getTime()

  for (const list of groups.values()) {
    if (list.length < 2) continue
    list.sort((a, b) => timeOf(a) - timeOf(b))
    const used = new Set<number>()
    for (let a = 0; a < list.length; a++) {
      const anchor = list[a]!
      if (used.has(anchor)) continue
      const start = timeOf(anchor)
      // 첫 환불(anchor) 뒤 기간 안의 다른 환불 — 조합 폭발을 막기 위해 가까운 7건까지만
      const rest = list.slice(a + 1).filter((j) => !used.has(j) && timeOf(j) - start <= SPLIT_SPAN_DAYS * DAY_MS).slice(0, 7)
      const found = bestSplit(txs, anchor, rest, pool, consumed)
      if (!found) continue
      consumed.add(found.origin)
      for (const i of found.parts) used.add(i)
      result.set(found.origin, found.parts)
    }
  }
  return result
}

/** anchor를 포함하는 2~SPLIT_MAX_PARTS건 조합 중 합이 결제 1건과 같은 것 (건수 적은 것 → 결제일 가까운 것 우선) */
function bestSplit(
  txs: Transaction[],
  anchor: number,
  rest: number[],
  pool: Map<number, number[]>,
  consumed: Set<number>
): { origin: number; parts: number[] } | null {
  const a = txs[anchor]!
  const start = a.date.getTime()
  for (let size = 2; size <= SPLIT_MAX_PARTS; size++) {
    let best = null as { origin: number; parts: number[]; gap: number } | null
    const pick = (from: number, chosen: number[]) => {
      if (chosen.length === size - 1) {
        const parts = [anchor, ...chosen]
        const sum = parts.reduce((s, i) => s + amountKey(txs[i]!.amount), 0)
        for (const j of pool.get(sum) ?? []) {
          if (consumed.has(j)) continue
          const p = txs[j]!
          const gap = start - p.date.getTime()
          if (gap < 0 || gap > SPLIT_LOOKBACK_DAYS * DAY_MS) continue
          if (p.paymentMethod !== a.paymentMethod || !sameMerchant(p.description, a.description)) continue
          if (!best || gap < best.gap) best = { origin: j, parts, gap }
        }
        return
      }
      for (let k = from; k < rest.length; k++) pick(k + 1, [...chosen, rest[k]!])
    }
    pick(0, [])
    if (best) return { origin: best.origin, parts: best.parts }
  }
  return null
}

// ───────── 짝 표시 정리 ─────────
//
// 환불 짝은 업로드 시점에 한 번 정해지고 거래에 플래그로 남는다(refund · refundPair · refundPeer).
// 이후 사용자가 환불 행을 지우거나 '환불' 카테고리에서 빼면 짝이 깨진 것이므로 양쪽 표시를 함께 푼다.
// 그대로 두면 원래 결제 행이 refundPair='origin' 때문에 KPI·지출 합계에서 계속 빠진다.

/** 환불 쪽 행 — 환불로 분류된 행(refund) 또는 환불금 입금 행(deposit) */
const isRefundSide = (t: Transaction) => t.refund === true || t.refundPair === 'deposit'
const isOriginSide = (t: Transaction) => t.refundPair === 'origin'
const ownerKey = (t: Transaction) => (t as Transaction & { memberId?: string }).memberId ?? ''

/**
 * refundPeer가 없는 구버전 짝을 다시 잇는다 — 같은 소유자 안에서 금액이 같은 (환불 쪽, 결제 쪽)을
 * 결제일이 환불일 이전(같은 날 포함)인 것 우선, 가장 가까운 날짜로 1:1로 고른다 (업로드 때의 짝 규칙과 같다).
 * 이을 것이 없으면 입력 배열을 그대로 돌려준다.
 */
export function linkLegacyRefundPeers(txs: Transaction[]): Transaction[] {
  const refunds: number[] = []
  const origins = new Map<string, number[]>()   // 소유자|금액 → 결제 쪽 인덱스
  txs.forEach((t, i) => {
    if (t.refundPeer) return
    if (isOriginSide(t)) {
      const k = `${ownerKey(t)}|${amountKey(t.amount)}`
      const list = origins.get(k)
      if (list) list.push(i)
      else origins.set(k, [i])
    } else if (isRefundSide(t)) refunds.push(i)
  })
  if (refunds.length === 0 || origins.size === 0) return txs

  const peerOf = new Map<number, number>()
  const used = new Set<number>()
  refunds.sort((a, b) => txs[a]!.date.getTime() - txs[b]!.date.getTime())
  for (const r of refunds) {
    const rt = txs[r]!
    const cands = (origins.get(`${ownerKey(rt)}|${amountKey(rt.amount)}`) ?? []).filter((i) => !used.has(i))
    if (cands.length === 0) continue
    const time = rt.date.getTime()
    const before = cands.filter((i) => txs[i]!.date.getTime() <= time)
    const pool = before.length > 0 ? before : cands
    let pick = pool[0]!
    for (const i of pool) if (Math.abs(txs[i]!.date.getTime() - time) < Math.abs(txs[pick]!.date.getTime() - time)) pick = i
    used.add(pick)
    peerOf.set(r, pick); peerOf.set(pick, r)
  }
  if (peerOf.size === 0) return txs
  return txs.map((t, i) => {
    const p = peerOf.get(i)
    return p === undefined ? t : { ...t, refundPeer: txs[p]!.id }
  })
}

/** 환불 분류 때 비고 끝에 붙인 '원본 카테고리: X' */
const ORIGINAL_NOTE = /(?:^|\s\/\s)원본 카테고리: (.+?)\s*$/

/** 환불 분류를 되돌린 행 — 카테고리는 비고의 원본 카테고리로, 비고의 표시는 지운다 */
function unclassified(t: Transaction): Transaction {
  const { refund: _r, refundPair: _p, refundPeer: _q, refundPeers: _qs, ...rest } = t
  const out = rest as Transaction
  if (t.refund !== true || t.category !== REFUND_CATEGORY) return out
  const m = ORIGINAL_NOTE.exec(t.note ?? '')
  if (!m) return out   // 원본 카테고리 기록이 없다 = 파일에 처음부터 '환불'로 적혀 있었다
  out.category = m[1]!.trim()
  const note = (t.note ?? '').slice(0, m.index).trim()
  if (note) out.note = note
  else delete out.note
  return out
}

export interface ReclassifyResult {
  transactions: Transaction[]
  /** 환불에서 원래 카테고리로 돌아간 거래 id */
  unrefunded: string[]
  /** 새로 환불이 된 거래 id */
  refunded: string[]
  /** 짝 표시(원래 결제·환불 입금)만 바뀐 거래 id */
  relinked: string[]
}

/**
 * 저장된 거래의 환불 판정을 지금 규칙으로 다시 한다 (데이터 점검 > 환불 다시 판정).
 * 업로드 때 남긴 표시(refund·refundPair·refundPeer, '환불' 카테고리와 비고의 원본 카테고리)를 모두 되돌린 뒤
 * 소유자(가족 멤버)별로 classifyRefunds를 다시 돌린다. 파일 경계는 남아 있지 않으므로 멤버의 거래 전체가 한 묶음이다.
 * 사용자가 직접 '환불'로 옮긴 행(refund 플래그 없음)은 그대로 두고 짝짓기에도 쓰지 않는다.
 */
export function reclassifyRefunds(txs: Transaction[], opts: RefundMatchOptions = {}): ReclassifyResult {
  const base = txs.map(unclassified)
  const byOwner = new Map<string, number[]>()
  base.forEach((t, i) => {
    const k = ownerKey(t)
    const list = byOwner.get(k)
    if (list) list.push(i)
    else byOwner.set(k, [i])
  })
  const out = base.slice()
  for (const idx of byOwner.values()) {
    const { transactions } = classifyRefunds(idx.map((i) => base[i]!), opts)
    idx.forEach((i, k) => { out[i] = transactions[k]! })
  }

  const unrefunded: string[] = []
  const refunded: string[] = []
  const relinked: string[] = []
  txs.forEach((t, i) => {
    const n = out[i]!
    const was = t.refund === true && t.category === REFUND_CATEGORY
    const now = n.refund === true && n.category === REFUND_CATEGORY
    if (was && !now) unrefunded.push(t.id)
    else if (!was && now) refunded.push(t.id)
    // 짝 표시가 바뀐 행 + 짝 없던 환불이 원래 결제를 새로 찾은 행(나눠서 받은 환불 등 — 표시는 그대로 'deposit')
    else if (t.refundPair !== n.refundPair || (now && !t.refundPeer && !!n.refundPeer)) relinked.push(t.id)
  })
  // 판정 결과가 같은 행은 원래 객체를 그대로 쓴다 (짝 상대 id가 새로 정해진 행만 바꾼다)
  const sig = (t: Transaction) =>
    [t.category, t.note ?? '', t.refund === true, t.refundPair ?? '', t.refundPeer ?? '', (t.refundPeers ?? []).join(',')].join('\u0001')
  let any = false
  const transactions = txs.map((t, i) => {
    if (sig(t) === sig(out[i]!)) return t
    any = true
    return out[i]!
  })
  return { transactions: any ? transactions : txs, unrefunded, refunded, relinked }
}

/**
 * 깨진 환불 짝의 표시를 푼다.
 *  - 환불로 분류된 행(refund=true)이 '환불' 카테고리를 벗어났다 → 사용자가 환불이 아니라고 본 것.
 *    그 행의 refund·refundPair·refundPeer를 지우고, 짝 상대의 표시도 푼다.
 *  - 짝 상대(refundPeer)가 더 이상 없다(삭제됨) → 남은 행의 refundPair·refundPeer를 지운다.
 *    환불 행 자신은 refund와 '환불' 카테고리를 그대로 둔다 (환불금은 여전히 쓴 돈이 아니다).
 * 바뀐 것이 없으면 입력 배열을 그대로 돌려준다.
 */
export function unlinkStaleRefunds(txs: Transaction[]): Transaction[] {
  const byId = new Map(txs.map((t) => [t.id, t]))
  const unrefund = new Set<string>()   // refund 까지 지울 행
  const unpair = new Set<string>()     // refundPair·refundPeer(s)만 지울 행
  for (const t of txs) {
    if (t.refund === true && t.category !== REFUND_CATEGORY) {
      unrefund.add(t.id)
      unpair.add(t.id)
    }
    if ((t.refundPair || t.refundPeer) && peerIdsOf(t).some((p) => !byId.has(p))) unpair.add(t.id)
  }
  if (unrefund.size === 0 && unpair.size === 0) return txs
  // 짝이 풀린 행의 상대도 함께 푼다. 나눠서 받은 환불은 결제 1건 ↔ 환불 여러 건이라
  // 한 건만 빠져도 합계가 맞지 않으므로 묶음 전체(결제와 나머지 환불)를 푼다.
  const queue = [...unpair]
  while (queue.length > 0) {
    const t = byId.get(queue.pop()!)
    if (!t) continue
    for (const p of peerIdsOf(t)) {
      if (unpair.has(p) || !byId.has(p)) continue
      unpair.add(p)
      queue.push(p)
    }
  }
  return txs.map((t) => {
    const dropRefund = unrefund.has(t.id)
    if (!dropRefund && !unpair.has(t.id)) return t
    const { refundPair: _p, refundPeer: _q, refundPeers: _qs, ...rest } = t
    if (!dropRefund) return rest as Transaction
    const { refund: _r, ...plain } = rest
    return plain as Transaction
  })
}

/** 짝 상대 id 전부 — 나눠서 받은 환불의 원래 결제는 refundPeers, 그 밖에는 refundPeer 하나 */
function peerIdsOf(t: Transaction): string[] {
  if (t.refundPeers && t.refundPeers.length > 0) return t.refundPeers
  return t.refundPeer ? [t.refundPeer] : []
}
