// 엑셀 '교체 저장' 때 기존 업로드 거래에 사용자가 직접 고친 내용을 새 행으로 옮긴다. 순수 함수(Vue 없음).
//
// 같은 파일을 다시 올려 교체하면 예전에는 거래가 새 id로 다시 만들어져 카테고리·지출 제외·일회성·메모가 초기화되고,
// 거래 id로 이어진 태그·대출 상환 분할·주택 비용의 연결도 끊겼다.
//  1) matchReplaced: 추가 저장(pickAppendable)과 같은 키·건수 기준으로 새 행 ↔ 기존 행을 짝짓는다 → 새 행이 기존 id를 이어받는다.
//  2) carryUserEdits: 기존 행에서 사용자가 고친 값만 새 행에 덧씌운다. 자동 분류 결과와 환불 짝은 새로 판정한 값을 쓴다.
import { REFUND_CATEGORY, type Transaction } from './types'
import { deriveFields } from './classify'
import { dupKey, matchKey } from './dupKey'

/** 새 행 id → 같은 거래로 본 기존 업로드 행. 기존 1건은 새 행 하나하고만 짝이 된다 */
export function matchReplaced(existing: readonly Transaction[], incoming: readonly Transaction[]): Map<string, Transaction> {
  const byOrigin = new Map<string, Transaction[]>()
  const byCurrent = new Map<string, Transaction[]>()
  for (const t of existing) {
    const pool = t.importKey ? byOrigin : byCurrent
    const k = matchKey(t)
    const list = pool.get(k)
    if (list) list.push(t)
    else pool.set(k, [t])
  }
  const out = new Map<string, Transaction>()
  for (const t of incoming) {
    const old = byOrigin.get(matchKey(t))?.shift()
      ?? byCurrent.get(dupKey(t))?.shift()
      ?? (t.importKey ? byCurrent.get(t.importKey)?.shift() : undefined)
    if (old) out.set(t.id, old)
  }
  return out
}

/**
 * 기존 행(old)에서 사용자가 고친 값을 새 행(fresh)에 옮긴다. 옮길 것이 없으면 fresh를 그대로 돌려준다.
 * 두 행은 업로드 원본 값이 같으므로(matchReplaced), 날짜·내용·금액·결제수단이 다르면 저장한 뒤에 바뀐 값이다.
 */
export function carryUserEdits(old: Transaction, fresh: Transaction, isIncome: (t: Transaction) => boolean): Transaction {
  const p: Partial<Transaction> = {}
  const freshPaired = fresh.refund === true || !!fresh.refundPair

  if (old.date.getTime() !== fresh.date.getTime()) Object.assign(p, { date: old.date, ...deriveFields(old.date) })
  if ((old.description ?? '').trim() !== (fresh.description ?? '').trim()) p.description = old.description
  // 환불 짝은 금액이 판정의 근거라 바꾸지 않는다
  if (old.amount !== fresh.amount && !freshPaired) p.amount = old.amount
  const paymentChanged = old.paymentMethod !== fresh.paymentMethod
  if (paymentChanged) p.paymentMethod = old.paymentMethod

  // 카테고리 — 직접 고른 것만. 결제수단을 바꾸며 매핑으로 따라온 카테고리도 함께 옮긴다(환불 판정에 걸린 행은 제외)
  const picked = old.categoryManual === true || old.savingsWithdrawal === true
  const followed = paymentChanged && !freshPaired && old.category !== REFUND_CATEGORY && !old.refund
  if ((picked || followed) && old.category !== fresh.category) p.category = old.category
  if (old.categoryManual) p.categoryManual = true
  if (old.savingsWithdrawal) p.savingsWithdrawal = true
  // 구분은 카테고리에 딸린 값이라 최종 카테고리가 같을 때만 이어받는다
  if ((p.category ?? fresh.category) === old.category && old.costType !== fresh.costType) p.costType = old.costType

  if (old.localCurrencyUsed) {
    p.localCurrencyUsed = true
    p.localCurrencyId = old.localCurrencyId
    if (old.localCurrencyExcluded) p.localCurrencyExcluded = true
    p.excluded = old.excluded
  } else if (old.autoExcludeApplied) {
    // 환불 자동 제외를 사용자가 푼 경우 — 표시를 함께 옮겨야 다시 켜지지 않는다
    if (old.excluded === false) { p.excluded = false; p.autoExcludeApplied = true }
  } else if (old.excluded === true && !isIncome(old)) {
    p.excluded = true // 수입의 제외는 자동으로 켜진 것이라 옮기지 않는다
  }
  if (old.oneOff) p.oneOff = true
  // 나누기는 금액에 묶여 있다 — 금액이 그대로일 때만 옮긴다
  if (old.splits && !freshPaired && (p.amount ?? fresh.amount) === old.amount) p.splits = old.splits
  // 환불 행의 비고는 분류기가 쓴 것이라(원본 카테고리) 옮기지 않는다
  if (old.note && old.note !== fresh.note && !old.refund) p.note = old.note

  const changed = (Object.keys(p) as (keyof Transaction)[]).some((k) => p[k] !== fresh[k])
  return changed ? { ...fresh, ...p } : fresh
}
