// 가계부 연동 — 원리금 한 건 출금의 분할(이중집계 방지)과 대출 상환 거래 찾기. 순수 함수(Vue 없음).
// 설계: docs/주택자산_주택담보대출_기능설계.md §8-2 ~ §8-5
//
// 은행 엑셀에는 '주택담보대출 1,909,661' 한 줄만 찍힌다. 그대로 두면 원금까지 지출로 잡힌다.
// 분할 정보(housing.txSplits)가 있는 거래는 계산할 때만 두 행으로 나눈다(거래 자체는 바꾸지 않음).
//   이자 행: 이자 + 수수료, 카테고리 '대출이자'(지출·고정비)
//   원금 행: 원금, 카테고리 '대출원금상환'(이체 — 지출·수입 어느 쪽에도 안 들어감)
// 분할한 거래는 원래 카테고리와 상관없이 위 규칙을 따른다. 거래에 지출 제외 표시가 있으면 이자 행도 제외된다.

import type { Loan } from '~/composables/useLoans'
import type { AmortRow } from './amortization'
import type { HoldingCost, HousingState, LoanEvent, LoanPayment, TxSplit } from './housingData'

export const LOAN_INTEREST_CATEGORY = '대출이자'
export const LOAN_PRINCIPAL_CATEGORY = '대출원금상환'
/** 분할로 만든 원금 행 id 접미사 */
export const PRINCIPAL_ROW_SUFFIX = '::loanPrincipal'

/** 거래 id → 메타 키 (수입/지출 관리 미러 'ie::' 접두사 제거 — useTxMeta.metaKey와 같은 규칙) */
export const splitKey = (id: string) => (id.startsWith('ie::') ? id.slice(4) : id)

interface TxLike {
  id: string
  amount: number
  category: string
  costType: string
  excluded?: boolean
  note?: string
}

/**
 * 분할 정보를 계산용 목록에 반영한다. 분할 없는 거래는 그대로(같은 객체) 둔다.
 * 원금이 0이면 원금 행을 만들지 않는다.
 */
export function applyLoanSplits<T extends TxLike>(list: T[], splits: Record<string, TxSplit>): T[] {
  if (!list.length || !Object.keys(splits).length) return list
  const out: T[] = []
  for (const t of list) {
    const s = splits[splitKey(t.id)]
    if (!s) { out.push(t); continue }
    // 원래 거래의 부호를 따른다('음수 = 지출' 계좌 내보내기 호환)
    const sign = t.amount < 0 ? -1 : 1
    // 지출 제외 표시(중복 등)는 그대로 따른다 — 제외한 거래를 나눴다고 다시 지출로 세면 이중 집계가 된다
    out.push({ ...t, amount: sign * (s.interest + (s.fee ?? 0)), category: LOAN_INTEREST_CATEGORY, costType: '고정비' })
    if (s.principal > 0) out.push({ ...t, id: `${t.id}${PRINCIPAL_ROW_SUFFIX}`, amount: sign * s.principal, category: LOAN_PRINCIPAL_CATEGORY, excluded: true })
  }
  return out
}

/** 거래에 딸린 주택 기록 — 상환 분할 · 그 분할이 만든 실납부 기록 · 보유비용 */
export interface TxHousingRecords { txSplits: Record<string, TxSplit>; payments: LoanPayment[]; costs: HoldingCost[] }
type HousingTxState = Pick<HousingState, 'txSplits' | 'payments' | 'costs'>

/**
 * 거래를 지울 때 딸린 주택 기록도 떼어 낸다 — 두면 없는 거래의 납부·비용이 주택 계산에 계속 들어간다.
 * 직접 입력한 기록(txId 없음)은 건드리지 않는다. 떼어 낼 것이 없으면 state를 그대로 돌려준다.
 */
export function detachTxRecords<S extends HousingTxState>(state: S, txIds: Iterable<string>): { state: S; removed: TxHousingRecords; txCount: number } {
  const keys = new Set([...txIds].map(splitKey))
  const linked = (r: { txId?: string }) => !!r.txId && keys.has(r.txId)
  const removed: TxHousingRecords = {
    txSplits: Object.fromEntries(Object.entries(state.txSplits).filter(([k]) => keys.has(k))),
    payments: state.payments.filter(linked),
    costs: state.costs.filter(linked)
  }
  const txCount = new Set([...Object.keys(removed.txSplits), ...removed.payments.map((p) => p.txId), ...removed.costs.map((c) => c.txId)]).size
  if (txCount === 0) return { state, removed, txCount }
  return {
    state: {
      ...state,
      txSplits: Object.fromEntries(Object.entries(state.txSplits).filter(([k]) => !keys.has(k))),
      payments: state.payments.filter((p) => !linked(p)),
      costs: state.costs.filter((c) => !linked(c))
    },
    removed,
    txCount
  }
}

/** 삭제 되돌리기 — 떼어 낸 기록을 다시 붙인다. 그사이 같은 회차에 새로 넣은 납부 기록은 지킨다 */
export function reattachTxRecords<S extends HousingTxState>(state: S, removed: TxHousingRecords): S {
  const payments = removed.payments.filter((p) => !state.payments.some((x) => x.id === p.id || (x.loanId === p.loanId && x.seq === p.seq)))
  const costs = removed.costs.filter((c) => !state.costs.some((x) => x.id === c.id))
  return { ...state, txSplits: { ...removed.txSplits, ...state.txSplits }, payments: [...state.payments, ...payments], costs: [...state.costs, ...costs] }
}

/** 분할 입력 검증 — 원금 + 이자 + 수수료가 거래 금액(부호 무시)과 같아야 한다 */
export function checkSplit(rawAmount: number, s: { principal: number; interest: number; fee?: number }): string | null {
  const txAmount = Math.abs(rawAmount)
  if (!(txAmount > 0)) return '금액이 0인 거래는 나눌 수 없어요'
  if (s.principal < 0 || s.interest < 0 || (s.fee ?? 0) < 0) return '금액은 0 이상이어야 해요'
  const sum = s.principal + s.interest + (s.fee ?? 0)
  if (Math.round(sum) !== Math.round(txAmount)) return `원금 + 이자 + 수수료(${Math.round(sum).toLocaleString('ko-KR')}원)가 거래 금액(${Math.round(txAmount).toLocaleString('ko-KR')}원)과 달라요`
  return null
}

// ── 대출 상환 거래 찾기 ──

export interface ScheduleRef { loan: Loan; rows: AmortRow[] }

export interface LoanTxMatch {
  loanId: string
  seq: number
  date: string
  principal: number
  interest: number
  fee: number
  /** 금액 차이(거래 − 예정) */
  diff: number
}

const LOAN_WORDS = /대출|주담대|담보|원리금|이자|상환|loan/i

/**
 * 거래가 어느 대출 회차의 상환인지 추정한다.
 * 조건: 같은 달(±10일) 회차 금액과 1% 또는 1천 원 이내 & 설명에 금융기관명이나 '대출' 같은 말이 있음.
 */
export function matchLoanTx(tx: { date: string; amount: number; description: string }, refs: ScheduleRef[]): LoanTxMatch | null {
  const amount = Math.abs(tx.amount)
  if (!(amount > 0)) return null
  let best: LoanTxMatch | null = null
  for (const ref of refs) {
    const inst = (ref.loan.institution ?? '').replace(/\s+/g, '')
    const desc = tx.description.replace(/\s+/g, '')
    const named = (inst.length >= 2 && desc.includes(inst)) || LOAN_WORDS.test(tx.description)
    if (!named) continue
    for (const r of ref.rows) {
      const gap = Math.abs(dayNum(r.date) - dayNum(tx.date))
      if (gap > 10) continue
      const planned = r.payment + r.fee
      const diff = amount - planned
      if (Math.abs(diff) > Math.max(planned * 0.01, 1_000)) continue
      if (!best || Math.abs(diff) < Math.abs(best.diff)) {
        best = { loanId: ref.loan.id, seq: r.seq, date: r.date, principal: r.principal, interest: r.interest, fee: r.fee, diff }
      }
    }
  }
  return best
}

function dayNum(ymd: string): number {
  return Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10)) / 86_400_000
}

/**
 * 예정 회차와 금액이 다르면(차이 = 거래 − 예정) 이자를 고정하고 원금으로 맞춘 분할을 제안한다.
 * (은행은 보통 이자를 먼저 떼고 나머지를 원금에 충당한다)
 */
export function suggestedSplit(txAmount: number, m: LoanTxMatch): { principal: number; interest: number; fee: number } {
  const fee = m.fee
  const interest = Math.min(m.interest, Math.max(0, txAmount - fee))
  return { principal: Math.max(0, txAmount - interest - fee), interest, fee }
}

// ── 캘린더 ──

export interface HousingMilestone { date: string; title: string; sub: string; amount: number | null }

/** 혼합금리 고정 종료일 · 중도상환수수료 면제일 · 계획한 조건 변경(중도상환·금리 변경 등) */
export function housingMilestones(loans: Loan[], state: HousingState): HousingMilestone[] {
  const out: HousingMilestone[] = []
  const name = (l: Loan) => [l.institution, l.product].filter(Boolean).join(' ') || '대출'
  for (const l of loans) {
    if (l.status === '만기') continue
    if (l.rateType === '혼합' && l.fixedUntil) out.push({ date: l.fixedUntil, title: name(l), sub: '고정금리 종료 — 이후 변동금리', amount: null })
    if (l.prepayFeeUntil && (l.prepayFeePct ?? 0) > 0) out.push({ date: l.prepayFeeUntil, title: name(l), sub: '중도상환수수료 면제 시작', amount: null })
  }
  const byId = new Map(loans.map((l) => [l.id, l]))
  for (const e of state.loanEvents) {
    if (!e.planned) continue
    const l = byId.get(e.loanId)
    if (!l || l.status === '만기') continue
    out.push({ date: e.date, title: name(l), sub: `계획: ${plannedLabel(e)}`, amount: e.kind === 'prepay' || e.kind === 'additional' ? e.amount : null })
  }
  return out
}

function plannedLabel(e: LoanEvent): string {
  switch (e.kind) {
    case 'prepay': return '중도상환'
    case 'additional': return '추가 대출'
    case 'rateChange': return `금리 연 ${e.rate}%`
    case 'methodChange': return `상환 방식 → ${e.method}`
    case 'graceEnd': return '거치 종료'
    default: return '조건 변경'
  }
}

export interface UnsplitCandidate {
  id: string
  date: string
  description: string
  amount: number
  match: LoanTxMatch
}

/**
 * 데이터 점검 '분할 안 된 대출 상환' — 대출 회차와 금액·날짜가 맞는데 아직 나누지 않은 출금.
 * 이미 나눈 거래, 어떤 실납부 기록에 연결된 거래, 같은 회차가 이미 거래로 연결된 경우는 뺀다.
 */
export function findUnsplitLoanTxs(
  txs: { id: string; date: string; description: string; amount: number }[],
  refs: ScheduleRef[],
  splits: Record<string, TxSplit>,
  linkedSeqs: Set<string>
): UnsplitCandidate[] {
  const out: UnsplitCandidate[] = []
  for (const t of txs) {
    if (splits[splitKey(t.id)]) continue
    const m = matchLoanTx(t, refs)
    if (!m || linkedSeqs.has(`${m.loanId}#${m.seq}`)) continue
    out.push({ id: t.id, date: t.date, description: t.description, amount: Math.abs(t.amount), match: m })
  }
  return out.sort((a, b) => b.date.localeCompare(a.date))
}
