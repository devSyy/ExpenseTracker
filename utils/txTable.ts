// 거래내역 테이블의 순수 계산 로직.
//
// 반응성(ref/computed)에 의존하지 않는 함수만 둔다. 컴포넌트는 여기서 만든
// 비교기·술어를 computed 안에서 쓰기만 한다. 덕분에 정렬·필터 규칙을
// 컴포넌트를 띄우지 않고도 검증할 수 있다.
import type { Transaction } from './types'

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
  | 'date' | 'description' | 'category' | 'paymentMethod' | 'costType' | 'amount' | 'exclude'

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
  { value: 'negative',  label: '음수/환불만', title: '원본 금액이 음수인 거래 (환불 포함)' }
] as const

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
