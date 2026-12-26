// 거래내역 테이블의 순수 계산 로직.
//
// 반응성(ref/computed)에 의존하지 않는 함수만 둔다. 컴포넌트는 여기서 만든
// 비교기·술어를 computed 안에서 쓰기만 한다. 덕분에 정렬·필터 규칙을
// 컴포넌트를 띄우지 않고도 검증할 수 있다.
import { REFUND_CATEGORY, type Transaction } from './types'
import { deriveFields } from './classify'

// ─────────────────────────────────────────
// 정렬
// ─────────────────────────────────────────

/** 정렬 가능한 컬럼 키 */
export type SortKey = 'date' | 'description' | 'category' | 'paymentMethod' | 'costType' | 'amount'
export type SortDir = 'asc' | 'desc'

/**
 * 한글 정렬용 collator.
 * numeric:true → '항목2'가 '항목10'보다 앞에 온다. sensitivity:'base' → 대소문자 무시.
 */
const collator = new Intl.Collator('ko-KR', { numeric: true, sensitivity: 'base' })

/**
 * 정렬 비교기.
 *
 * 1차 키가 같을 때는 **항상 날짜 → id 순**으로 떨어뜨려 안정 정렬을 보장한다.
 * (타이브레이커에는 방향을 곱하지 않는다. 방향을 곱하면 같은 카테고리 묶음 안의
 *  순서가 정렬 방향을 바꿀 때마다 뒤집혀 "어디까지 봤는지"를 잃는다)
 */
export function compareBy(key: SortKey, dir: SortDir): (a: Transaction, b: Transaction) => number {
  const sign = dir === 'asc' ? 1 : -1
  return (a, b) => {
    let d = 0
    if (key === 'date') d = a.date.getTime() - b.date.getTime()
    else if (key === 'amount') d = a.amount - b.amount
    else d = collator.compare(String(a[key] ?? ''), String(b[key] ?? ''))

    if (d !== 0) return d * sign

    if (key !== 'date') {
      const byDate = a.date.getTime() - b.date.getTime()
      if (byDate !== 0) return byDate
    }
    return a.id.localeCompare(b.id)
  }
}

// ─────────────────────────────────────────
// 관련 거래 (카테고리·구분 일괄 변경 대상)
// ─────────────────────────────────────────

/** 내용 없이 들어온 거래의 표기 — 업로드·수기 추가가 같은 값을 쓴다. 서로 관련 거래로 묶지 않는다 */
export const NO_DESCRIPTION = '(내용 없음)'

/**
 * 일괄 변경에서 **건드리면 안 되는** 거래인지.
 *  - '환불' 카테고리·환불 짝(원래 결제/환불 입금): 가맹점명이 원래 결제와 같은 경우가 많다. 일괄로 카테고리가 바뀌면
 *    환불 짝이 풀려 원래 결제와 음수 환불이 둘 다 지출로 잡힌다 (0원이어야 할 지출이 결제액의 2배가 된다).
 *  - 나눈 거래: 카테고리가 몫마다 따로 있어 하나로 바꾸는 것이 의미가 없다 — 상세에서 고친다.
 *  - 저축 인출: 일부러 단건으로만 지정하는 표시다 — 일괄 경로로 카테고리가 바뀌면 표시가 풀려 납입으로 뒤집힌다.
 */
export function isBulkProtected(t: Transaction): boolean {
  return t.category === REFUND_CATEGORY || t.refund === true || !!t.refundPair || t.savingsWithdrawal === true || !!t.splits
}

export interface RelatedPlan {
  /** 일괄 변경 대상 id (자기 자신 포함, 항상 첫 번째) */
  ids: string[]
  /** 내용이 같지만 환불·인출이라 뺀 건수 */
  protectedCount: number
  /** 내용이 같지만 다른 가족의 거래라 뺀 건수 */
  otherOwnerCount: number
}

/**
 * 거래 하나를 기준으로 "관련 거래"를 고른다.
 * 기준: 내용(앞뒤 공백 무시)이 같고 · 같은 가족 소유이며 · 일괄 보호 대상(환불·인출)이 아닌 거래.
 * 기준 거래 자체가 보호 대상이거나 내용이 비었으면 관련 거래는 자기 자신뿐이다.
 * ownerOf는 memberId가 없는 레거시 거래를 주 멤버로 보는 규칙을 호출자가 넘긴다.
 */
export function planRelated(
  list: readonly Transaction[],
  target: Transaction,
  ownerOf: (t: Transaction) => string | undefined
): RelatedPlan {
  const plan: RelatedPlan = { ids: [target.id], protectedCount: 0, otherOwnerCount: 0 }
  const desc = (target.description ?? '').trim()
  if (!desc || desc === NO_DESCRIPTION || isBulkProtected(target)) return plan
  const owner = ownerOf(target)
  for (const t of list) {
    if (t.id === target.id || (t.description ?? '').trim() !== desc) continue
    if (ownerOf(t) !== owner) { plan.otherOwnerCount++; continue }
    if (isBulkProtected(t)) { plan.protectedCount++; continue }
    plan.ids.push(t.id)
  }
  return plan
}

// ─────────────────────────────────────────
// 삭제 되돌리기
// ─────────────────────────────────────────

/**
 * 삭제를 되돌린 거래 목록을 만든다.
 *
 * 지운 행만 다시 넣으면 안 된다 — 삭제 직후 정규화(환불 짝 정리·자동 제외 원복)가 **남은 행**까지 고쳤기 때문이다.
 * 예: 환불 행을 지우면 원래 결제의 짝 표시가 풀리는데, 환불 행만 되살리면 원래 결제는 짝 없이 남아 지출로 잡힌다.
 * 그래서 삭제 뒤 사용자가 손대지 않은 행(삭제 직후 객체 그대로인 행)은 삭제 전 상태로 되돌리고,
 * 그 뒤 편집한 행은 편집 결과를 지킨다. 지운 행이 미러 동기화로 이미 다시 생겼으면 삭제 전 행으로 바꾼다.
 *
 * @param now         지금 목록
 * @param before      삭제 직전 목록
 * @param afterDelete 삭제·정규화가 끝난 직후 목록 (객체 동일성으로 "그 뒤 손대지 않음"을 판단한다)
 * @param removedIds  지운 거래 id
 */
export function mergeUndoDelete(
  now: readonly Transaction[],
  before: readonly Transaction[],
  afterDelete: readonly Transaction[],
  removedIds: ReadonlySet<string>
): Transaction[] {
  const beforeById = new Map(before.map((t) => [t.id, t]))
  const afterById = new Map(afterDelete.map((t) => [t.id, t]))
  const out = now.map((t) => {
    if (removedIds.has(t.id)) return beforeById.get(t.id) ?? t
    return afterById.get(t.id) === t ? (beforeById.get(t.id) ?? t) : t
  })
  const present = new Set(now.map((t) => t.id))
  for (const t of before) if (removedIds.has(t.id) && !present.has(t.id)) out.push(t)
  return out.sort((a, b) => a.date.getTime() - b.date.getTime())
}

// ─────────────────────────────────────────
// 환불 자동 제외
// ─────────────────────────────────────────

/**
 * '환불' 태그가 붙은 거래 중 **내용이 같은 것**을 지출 계산에서 자동 제외할 대상 id.
 *  - 환불: 환불 태그(환불 거래·환불 짝 상대편)가 붙은 행끼리 내용이 같으면 서로 상계되는 짝이므로 전부
 * 적용 여부(autoExcludeApplied 마커)는 호출자가 본다 — 사용자의 해제를 존중하기 위해서다.
 */
export function autoExcludeTargets(list: Transaction[], noRefundTag: (t: Transaction) => boolean = () => false): Set<string> {
  const out = new Set<string>()

  const refundGroups = new Map<string, Transaction[]>()
  for (const t of list) {
    if (noRefundTag(t)) continue   // 저축 카테고리 등 환불 태그가 없어야 하는 행
    if (!(t.refund === true || t.refundPair === 'origin' || t.refundPair === 'deposit')) continue
    const k = (t.description ?? '').trim()
    const g = refundGroups.get(k)
    if (g) g.push(t)
    else refundGroups.set(k, [t])
  }
  for (const g of refundGroups.values()) {
    if (g.length >= 2) g.forEach((t) => out.add(t.id))
  }

  return out
}

// ─────────────────────────────────────────
// 컬럼 정의
// ─────────────────────────────────────────

export type ColumnKey =
  | 'date' | 'description' | 'category' | 'paymentMethod' | 'member' | 'costType' | 'amount' | 'exclude'

export interface ColumnDef {
  key: ColumnKey
  label: string
  /** colgroup 폭(px). null이면 auto — 남는 폭을 나눠 가진다 */
  width: number | null
  /** 숨길 수 있는 컬럼인지. 내용·금액은 이 표의 존재 이유라 항상 표시한다 */
  hideable: boolean
  /** 헤더 클릭 정렬 대상인지 */
  sortKey: SortKey | null
}

export const TX_COLUMNS: readonly ColumnDef[] = [
  { key: 'date',          label: '날짜',      width: 88,   hideable: true,  sortKey: 'date' },
  { key: 'description',   label: '내용',      width: 360,  hideable: false, sortKey: 'description' },
  { key: 'category',      label: '카테고리',  width: null, hideable: true,  sortKey: 'category' },
  { key: 'paymentMethod', label: '결제수단',  width: null, hideable: true,  sortKey: 'paymentMethod' },
  // 올린 구성원(tx.memberId) — 구성원이 2명 이상일 때만 화면에 나온다 (TransactionsTable)
  { key: 'member',        label: '올린 사람', width: 96,   hideable: true,  sortKey: null },
  { key: 'costType',      label: '구분',      width: 88,   hideable: true,  sortKey: 'costType' },
  { key: 'amount',        label: '금액',      width: 124,  hideable: false, sortKey: 'amount' },
  { key: 'exclude',       label: '지출 제외', width: 80,   hideable: true,  sortKey: null }
] as const

export const HIDEABLE_COLUMN_KEYS: readonly ColumnKey[] =
  TX_COLUMNS.filter((c) => c.hideable).map((c) => c.key)

export const ALL_COLUMN_KEYS: readonly ColumnKey[] = TX_COLUMNS.map((c) => c.key)

/**
 * 보이는 컬럼만으로 표의 최소 폭을 계산한다.
 *
 * colgroup이 table-layout:fixed를 쓰므로 고정폭 합에 auto 컬럼 몫을 더해야
 * 컬럼을 껐을 때 표가 불필요하게 넓게 남지 않는다.
 * selectWidth: 삭제 모드에서만 생기는 체크박스 컬럼(40px).
 */
export function tableMinWidth(visible: ReadonlySet<ColumnKey>, selectWidth = 0, descWidth?: number): number {
  let fixed = selectWidth
  let autos = 0
  for (const c of TX_COLUMNS) {
    if (!visible.has(c.key)) continue
    if (c.width == null) autos++
    // descWidth: '내용' 컬럼 폭을 다른 값으로 계산할 때 (모바일에서 CSS가 폭을 줄이는 경우)
    else fixed += c.key === 'description' && descWidth != null ? descWidth : c.width
  }
  // auto 컬럼 1개당 최소 120px은 줘야 카테고리/결제수단 이름이 뭉개지지 않는다
  return Math.max(480, fixed + autos * 120)
}

// ─────────────────────────────────────────
// 고급 필터
// ─────────────────────────────────────────

/** 상태 필터 — 서로 배타적인 단일 선택 */
export type StatusFilter = 'all' | 'expense' | 'income' | 'excluded' | 'negative'

export const STATUS_FILTERS: ReadonlyArray<{ value: StatusFilter; label: string; title: string }> = [
  { value: 'all',       label: '전체',       title: '모든 거래' },
  { value: 'expense',   label: '지출만',     title: '지출 합계에 들어가는 거래 (음수 금액 포함, 제외·환불 상계·계좌 입금 제외)' },
  { value: 'income',    label: '수입만',     title: '수입 카테고리 거래' },
  { value: 'excluded',  label: '제외만',     title: '지출 계산에서 직접 제외한 거래' },
  { value: 'negative',  label: '음수/환불만', title: '원본 금액이 음수이거나 카테고리가 환불인 거래' }
] as const

/** '음수/환불만' 판정 — 통장에 양수로 들어온 환불도 있으므로 부호만 보지 않는다 */
export function isNegativeOrRefund(t: Transaction): boolean {
  return t.negativeAmount === true || t.category === REFUND_CATEGORY
}

// ─────────────────────────────────────────
// 표 검색
// ─────────────────────────────────────────

/**
 * 검색어를 공백으로 나누고, 낱말마다 맞춰 볼 표기를 만든다 (낱말 하나는 표기 중 하나만 맞으면 된다).
 *  - 금액: '15,900' · '15,900원' · '₩15,900' → 15900
 *  - 날짜: '2026.12.15' · '2026/12/5' → 2026-12-05,  '12/15' → -12-15 (월-일)
 */
export function searchTerms(raw: string): string[][] {
  return raw.trim().toLowerCase().split(/\s+/).filter(Boolean).map((tok) => {
    const p2 = (s: string) => s.padStart(2, '0')
    if (/^₩?\d[\d,]*원?$/.test(tok)) return [tok, tok.replace(/[₩,원]/g, '')]
    const ymd = /^(\d{4})[./-](\d{1,2})(?:[./-](\d{1,2}))?\.?$/.exec(tok)
    if (ymd) return [tok, `${ymd[1]}-${p2(ymd[2]!)}${ymd[3] ? `-${p2(ymd[3])}` : ''}`]
    const md = /^(\d{1,2})\/(\d{1,2})$/.exec(tok)
    if (md) return [tok, `-${p2(md[1]!)}-${p2(md[2]!)}`]
    return [tok]
  })
}

/** 모든 낱말이 들어 있어야 맞는다 (AND). haystack은 소문자여야 한다 */
export function matchesTerms(haystack: string, terms: readonly string[][]): boolean {
  return terms.every((alts) => alts.some((a) => haystack.includes(a)))
}

/** 페이지 번호 입력 → 이동할 페이지. 범위를 넘으면 처음·마지막으로 맞추고, 숫자가 아니면 null */
export function clampPage(raw: string, pageCount: number): number | null {
  const n = Math.floor(Number(raw))
  if (raw.trim() === '' || !Number.isFinite(n)) return null
  return Math.min(Math.max(1, n), Math.max(1, pageCount))
}

/** 문자열 금액 입력("1,0000", "", "abc")을 숫자로. 비었거나 숫자가 아니면 null */
export function parseAmountInput(raw: string): number | null {
  const s = raw.replace(/[,\s원]/g, '').trim()
  if (s === '') return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

/**
 * 금액 범위 판정. 비교는 **절대값** 기준이다 —
 * 환불(음수) 거래도 "5만원짜리"로 찾을 수 있어야 하기 때문이다.
 */
export function inAmountRange(t: Transaction, min: number | null, max: number | null): boolean {
  const v = Math.abs(Number(t.amount) || 0)
  if (min != null && v < min) return false
  if (max != null && v > max) return false
  return true
}

/** yyyy-MM-dd 문자열 범위 판정. 빈 문자열은 제한 없음 */
export function inDateRange(t: Transaction, from: string, to: string): boolean {
  if (!from && !to) return true
  const d = t.date
  const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  if (from && ymd < from) return false
  if (to && ymd > to) return false
  return true
}

// ─────────────────────────────────────────
// 기존 거래의 날짜·금액·내용 편집
// ─────────────────────────────────────────

export interface CoreEdit { date?: Date; amount?: number; description?: string }
export type CoreEditResult =
  | { ok: true; list: Transaction[]; changed: boolean }
  | { ok: false; reason: string }

/**
 * 거래 한 건의 날짜·금액·내용을 고친 새 배열을 만든다 (원본 배열은 건드리지 않는다).
 * - 수입/지출 관리에서 넘어온 미러 행(ieSourceId)은 원본에서 다시 만들어지므로 여기서 고치지 않는다.
 * - 금액은 크기만 바꾼다(부호 = 결제 취소 여부는 유지). 환불·환불 짝은 금액이 짝 판정의 근거라 금액을 못 바꾼다.
 * - 날짜를 바꾸면 연·월 등 파생 필드를 다시 계산하고 날짜 순서 자리로 옮긴다.
 * - 빈 내용은 수기 추가와 같은 '(내용 없음)'으로 둔다.
 */
export function applyCoreEdit(
  list: readonly Transaction[], id: string, edit: CoreEdit,
  /** 금액을 바꿀 수 없는 이유 (예: 대출 상환 분할이 걸린 거래) — 없으면 null */
  amountLock?: (t: Transaction) => string | null
): CoreEditResult {
  const idx = list.findIndex((t) => t.id === id)
  if (idx === -1) return { ok: false, reason: '거래를 찾지 못했습니다' }
  const t = list[idx]!
  if (t.ieSourceId) return { ok: false, reason: '수입/지출 관리에서 입력한 거래는 그 화면에서 고쳐 주세요' }

  const next: Transaction = { ...t }
  let changed = false
  let moved = false

  if (edit.date !== undefined) {
    if (!(edit.date instanceof Date) || isNaN(edit.date.getTime())) return { ok: false, reason: '날짜가 올바르지 않습니다' }
    if (edit.date.getTime() !== t.date.getTime()) {
      Object.assign(next, { date: edit.date, ...deriveFields(edit.date) })
      changed = moved = true
    }
  }
  if (edit.amount !== undefined) {
    const a = Math.abs(Number(edit.amount))
    if (!Number.isFinite(a) || a <= 0) return { ok: false, reason: '금액은 0보다 커야 합니다' }
    if (a !== t.amount) {
      if (t.category === REFUND_CATEGORY || t.refund === true || !!t.refundPair) {
        return { ok: false, reason: '환불·환불 짝 거래는 금액을 바꿀 수 없습니다 (짝 판정이 금액에 묶여 있습니다)' }
      }
      const locked = amountLock?.(t)
      if (locked) return { ok: false, reason: locked }
      next.amount = a
      changed = true
    }
  }
  if (edit.description !== undefined) {
    const d = edit.description.trim() || NO_DESCRIPTION
    if (d !== t.description) { next.description = d; changed = true }
  }
  if (!changed) return { ok: true, list: list as Transaction[], changed: false }

  const rest = list.filter((_, i) => i !== idx)
  if (!moved) return { ok: true, list: [...list.slice(0, idx), next, ...list.slice(idx + 1)], changed: true }
  // 같은 날짜끼리는 기존 행 뒤에 둔다 (수기 추가와 같은 규칙)
  let at = rest.length
  while (at > 0 && rest[at - 1]!.date.getTime() > next.date.getTime()) at--
  return { ok: true, list: [...rest.slice(0, at), next, ...rest.slice(at)], changed: true }
}
