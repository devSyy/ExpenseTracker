// 거래 나누기 — 결제 한 건을 여러 지출 카테고리로 나눠 센다 (예: 마트 50,000 → 식비 30,000 + 생활용품 20,000). 순수 함수(Vue 없음).
//
// 거래 자체(금액·카테고리)는 바꾸지 않고 splits 필드만 덧붙인다. 합계·차트·보고서를 계산할 때만 여러 행으로 펼친다
// (대출 원리금 분할 housingLedger.applyLoanSplits와 같은 방식). splits를 모르는 이전 버전에서는 원래 거래 한 건으로 보인다.
import { REFUND_CATEGORY, type Transaction } from './types'

export interface TxPart { category: string; amount: number }
export const MAX_PARTS = 10
const PART_SUFFIX = '::part'

/** 나눠서 만든 계산용 행의 id → 원래 거래 id */
export function baseTxId(id: string): string {
  const at = id.lastIndexOf(PART_SUFFIX)
  return at < 0 ? id : id.slice(0, at)
}

/** 지금도 유효한 나누기인지 — 나눈 뒤 금액이 바뀌거나 환불로 바뀌면 무시하고 원래 거래로 센다 */
export function validParts(t: Pick<Transaction, 'amount' | 'category' | 'refundPair'> & { splits?: TxPart[] }): TxPart[] | null {
  const s = t.splits
  if (!Array.isArray(s) || s.length < 2 || t.category === REFUND_CATEGORY || t.refundPair) return null
  if (!s.every((p) => p && p.category && Number.isFinite(p.amount) && p.amount > 0)) return null
  return s.reduce((n, p) => n + p.amount, 0) === t.amount ? s : null
}

/** 나누기 입력 검증 — 문제가 없으면 null */
export function partsError(amount: number, parts: readonly TxPart[]): string | null {
  if (parts.length < 2) return '두 개 이상으로 나눠 주세요'
  if (parts.length > MAX_PARTS) return `최대 ${MAX_PARTS}개까지 나눌 수 있습니다`
  if (parts.some((p) => !p.category)) return '카테고리를 모두 골라 주세요'
  if (parts.some((p) => !Number.isInteger(p.amount) || p.amount <= 0)) return '금액은 1원 이상의 정수로 입력해 주세요'
  if (new Set(parts.map((p) => p.category)).size !== parts.length) return '같은 카테고리가 두 번 있습니다'
  const diff = amount - parts.reduce((n, p) => n + p.amount, 0)
  if (diff !== 0) return diff > 0 ? `${diff.toLocaleString('ko-KR')}원이 남았습니다` : `${(-diff).toLocaleString('ko-KR')}원이 넘쳤습니다`
  return null
}

/** 카테고리 이름 변경·삭제를 나눈 몫에도 반영한다. 같은 이름이 겹치면 합친다. 바뀐 것이 없으면 같은 객체 */
export function remapParts(t: Transaction, from: string, to: string): Transaction {
  if (!t.splits?.some((p) => p.category === from)) return t
  const m = new Map<string, number>()
  for (const p of t.splits) { const c = p.category === from ? to : p.category; m.set(c, (m.get(c) ?? 0) + p.amount) }
  const splits = [...m].map(([category, amount]) => ({ category, amount }))
  if (splits.length > 1) return { ...t, splits }
  // 한 카테고리로 합쳐졌으면 나눈 의미가 없다 — 그 카테고리의 보통 거래로 돌린다
  const { splits: _drop, ...rest } = t
  return { ...rest, category: splits[0]!.category }
}

/** 거래 한 건을 계산용 행으로 펼친다. 첫 행은 원래 id를 그대로 쓴다. 나누지 않은 거래는 자기 자신 하나 */
export function partRows(t: Transaction, costTypeOf: (category: string) => Transaction['costType']): Transaction[] {
  const parts = validParts(t)
  if (!parts) return [t]
  return parts.map((p, i) => ({
    ...t, splits: undefined, id: i === 0 ? t.id : `${t.id}${PART_SUFFIX}${i}`, category: p.category, amount: p.amount, costType: costTypeOf(p.category)
  }))
}

/**
 * 목록 전체를 펼친다. 나눈 거래가 없으면 같은 배열을 돌려준다. keep은 나눠서 생긴 행에만 적용한다 (필터에 맞는 몫만 세기).
 * skip에 걸리는 거래는 나누기를 무시한다 — 대출 원리금 분할이 걸린 거래를 두 번 나누면 이중 집계가 된다.
 */
export function expandParts(list: Transaction[], costTypeOf: (category: string) => Transaction['costType'], keep: (t: Transaction) => boolean = () => true, skip: (t: Transaction) => boolean = () => false): Transaction[] {
  if (!list.some((t) => t.splits)) return list
  return list.flatMap((t) => {
    const rows = skip(t) ? [t] : partRows(t, costTypeOf)
    return rows.length === 1 ? rows : rows.filter(keep)
  })
}
