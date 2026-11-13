// 거래 중복 판정 키 — append 업로드와 파일 내 중복 안내가 같은 기준을 쓴다.
//
// 키: 로컬 날짜 | 내용 | 금액 | 부호(취소/환불 여부) | 결제수단
//  - 날짜는 로컬 기준이다 (toISOString은 UTC라 KST에서 하루 밀린다).
//  - amount는 절대값으로 저장되므로 부호(negativeAmount)를 키에 넣어야 결제와 취소가 구분된다.
//  - 내용·결제수단은 유니코드(NFC)·공백·대소문자를 정규화한다 — 카드사 내보내기 형식이 조금 달라도 같은 행으로 본다.
//  - 카테고리·비고는 키에 없다 — 분류가 바뀌어도 같은 거래다.
//  - 같은 키가 정상적으로 여러 건일 수 있다(같은 날 같은 가게 같은 금액 2회) → 키 일치만으로 버리지 말고
//    건수(multiset)로 비교한다: pickAppendable().
//
// 업로드 원본 키(importKey):
//  결제수단 매핑·분류 규칙은 결제수단을 바꿀 수 있고, 사용자는 저장 후 내용·결제수단을 고칠 수 있다.
//  지금 값으로만 비교하면 같은 파일을 다시 추가 저장할 때 같은 행을 새 거래로 넣는다.
//  그래서 업로드 직후(매핑·규칙 적용 전) 키를 거래에 남겨 두고 그 값으로 비교한다 — withImportKey().
import type { Transaction } from './types'
import { formatDate } from './format'

function norm(s: unknown): string {
  return String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase()
}

/** 거래의 **지금 값**으로 만든 중복 판정 키 */
export function dupKey(t: Transaction): string {
  return [
    formatDate(t.date),
    norm(t.description),
    t.amount,
    t.negativeAmount ? '-' : '+',
    norm(t.paymentMethod)
  ].join('|')
}

/** 중복 비교에 쓰는 키 — 업로드 원본 키가 있으면 그것, 없으면(구버전·수기 입력) 지금 값 */
export function matchKey(t: Transaction): string {
  return t.importKey ?? dupKey(t)
}

/** 파싱 직후의 거래에 업로드 원본 키를 남긴다. 결제수단 매핑·분류 규칙을 적용하기 **전에** 불러야 한다. */
export function withImportKey<T extends Transaction>(txs: T[]): T[] {
  return txs.map((t) => (t.importKey ? t : { ...t, importKey: dupKey(t) }))
}

/** 키별 건수 */
export function countByKey(list: Transaction[], keyOf: (t: Transaction) => string = matchKey): Map<string, number> {
  const m = new Map<string, number>()
  for (const t of list) {
    const k = keyOf(t)
    m.set(k, (m.get(k) ?? 0) + 1)
  }
  return m
}

/** 파일 안에서 앞 행과 키가 같은 행 수 (안내용 — 저장 시 걸러지지 않는다) */
export function countDuplicatesInFile(list: Transaction[]): number {
  const seen = new Set<string>()
  let dup = 0
  for (const t of list) {
    const k = matchKey(t)
    if (seen.has(k)) dup++
    else seen.add(k)
  }
  return dup
}

/**
 * 추가 저장 — 기존 거래에 이미 있는 행을 건수만큼 걸러 낸다.
 * 기존에 같은 키가 n건 있으면 새 파일의 같은 키는 n건까지만 중복으로 본다
 * (같은 날 같은 가게 같은 금액의 정상 2건, 결제/취소 쌍이 하나로 합쳐지지 않게).
 * 새 파일 안의 중복끼리는 서로 지우지 않는다.
 *
 * 비교 순서: ① 업로드 원본 키끼리 ② 원본 키가 없는 구버전 기존 거래와는 지금 값 키끼리.
 * ②는 importKey가 생기기 전에 저장된 거래(매핑·규칙이 적용된 값만 남아 있음)와도 예전처럼 맞추기 위한 것이다.
 */
export function pickAppendable<T extends Transaction>(existing: Transaction[], incoming: T[]): { added: T[]; skipped: number } {
  const byOrigin = countByKey(existing.filter((t) => t.importKey), (t) => t.importKey!)
  const byCurrent = countByKey(existing.filter((t) => !t.importKey), dupKey)
  const take = (m: Map<string, number>, k: string | undefined): boolean => {
    if (k === undefined) return false
    const left = m.get(k) ?? 0
    if (left <= 0) return false
    m.set(k, left - 1)
    return true
  }
  const added: T[] = []
  let skipped = 0
  for (const t of incoming) {
    if (take(byOrigin, matchKey(t)) || take(byCurrent, dupKey(t)) || take(byCurrent, t.importKey)) { skipped++; continue }
    added.push(t)
  }
  return { added, skipped }
}
