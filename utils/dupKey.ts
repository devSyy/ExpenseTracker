// 거래 중복 판정 키 — append 업로드와 파일 내 중복 안내가 같은 기준을 쓴다.
//
// 키: 로컬 날짜 | 내용 | 금액 | 부호(취소/환불 여부) | 결제수단
//  - 날짜는 로컬 기준이다 (toISOString은 UTC라 KST에서 하루 밀린다).
//  - amount는 절대값으로 저장되므로 부호(negativeAmount)를 키에 넣어야 결제와 취소가 구분된다.
//  - 같은 키가 정상적으로 여러 건일 수 있다(같은 날 같은 가게 같은 금액 2회) → 키 일치만으로 버리지 말고
//    건수(multiset)로 비교한다: countByKey().
import type { Transaction } from './types'
import { formatDate } from './format'

export function dupKey(t: Transaction): string {
  return [
    formatDate(t.date),
    t.description,
    t.amount,
    t.negativeAmount ? '-' : '+',
    t.paymentMethod
  ].join('|')
}

/** 키별 건수 */
export function countByKey(list: Transaction[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const t of list) {
    const k = dupKey(t)
    m.set(k, (m.get(k) ?? 0) + 1)
  }
  return m
}
