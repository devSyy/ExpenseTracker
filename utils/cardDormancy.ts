// 카드 미사용 추정 — 순수 함수.
//
// 규칙
//  - 대상: 결제수단이 연결된 카드만. 연결이 없으면(수동 입력 카드) 거래로 판단할 근거가 없어 판정하지 않는다.
//  - 사용 이력: 연결 결제수단의 거래라면 무엇이든(환불·지출 제외·숨김 카테고리 포함) — 카드를 썼다는 흔적이다.
//  - 기준일: 오늘이 아니라 **그 카드 거래를 올린 가족의 마지막 거래일**.
//    내역을 몇 달째 안 올린 경우 오늘 기준이면 모든 카드가 미사용으로 보이기 때문이다.
//    카드 거래가 한 건도 없으면 가족 전체의 마지막 거래일.
//  - 마지막 사용일이 기준일보다 N개월(기본 6) 넘게 앞서거나, 사용 이력이 아예 없으면 '미사용 추정'.

export const DORMANT_MONTHS = 6

export interface DormancyTx {
  paymentMethod: string
  memberId?: string
  date: Date | string
}

export interface Dormancy {
  /** 연결 결제수단의 마지막 거래일 (없으면 null) */
  lastUsedAt: Date | null
  /** 비교 기준일 (없으면 거래가 전혀 없는 상태) */
  refDate: Date | null
  dormant: boolean
}

const toTime = (v: Date | string): number => (v instanceof Date ? v.getTime() : new Date(v).getTime())

/** d에서 n개월 앞의 같은 날(말일 넘침은 그 달 말일로) */
export function monthsBefore(d: Date, n: number): Date {
  const y = d.getFullYear()
  const m = d.getMonth() - n
  const last = new Date(y, m + 1, 0).getDate()
  return new Date(y, m, Math.min(d.getDate(), last), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds())
}

/**
 * 거래 목록을 한 번 훑어 판정에 필요한 색인을 만든다 — 카드마다 전체 거래를 다시 훑지 않게.
 * keyOf: 거래를 묶는 열쇠. 기본은 결제수단 이름. 카드 화면은 카드 ID(utils/cardOwner.ts buildCardResolver)를 쓴다 —
 * 이름이 같은 다른 사람 계정을 '올린 사람 범위'로 나눈 카드가 서로의 사용 이력을 가져가지 않게.
 */
export function buildDormancyIndex<T extends DormancyTx>(
  txs: readonly T[],
  keyOf: (t: T) => string | null = (t) => t.paymentMethod || null
) {
  const lastByKey = new Map<string, number>()
  const lastByMember = new Map<string, number>()
  const uploadersByKey = new Map<string, Set<string>>()
  let lastAll = -Infinity
  for (const t of txs) {
    const time = toTime(t.date)
    if (!Number.isFinite(time)) continue
    if (time > lastAll) lastAll = time
    const who = t.memberId ?? ''
    if (time > (lastByMember.get(who) ?? -Infinity)) lastByMember.set(who, time)
    const key = keyOf(t)
    if (!key) continue
    if (time > (lastByKey.get(key) ?? -Infinity)) lastByKey.set(key, time)
    const s = uploadersByKey.get(key) ?? new Set<string>()
    s.add(who)
    uploadersByKey.set(key, s)
  }
  return { lastByKey, lastByMember, uploadersByKey, lastAll }
}

export type DormancyIndex = ReturnType<typeof buildDormancyIndex>

/**
 * 카드 한 장 판정. keys는 색인의 열쇠(기본: 연결 결제수단 이름들, 카드 화면: [카드 ID]).
 * 비어 있으면(결제수단 미연결 카드) null — 판정 안 함.
 */
export function dormancyOf(
  keys: readonly string[] | undefined,
  index: DormancyIndex,
  months: number = DORMANT_MONTHS
): Dormancy | null {
  const list = keys ?? []
  if (list.length === 0) return null
  let last = -Infinity
  let ref = -Infinity
  for (const k of list) {
    last = Math.max(last, index.lastByKey.get(k) ?? -Infinity)
    for (const who of index.uploadersByKey.get(k) ?? []) ref = Math.max(ref, index.lastByMember.get(who) ?? -Infinity)
  }
  if (!Number.isFinite(ref)) ref = index.lastAll
  if (!Number.isFinite(ref)) return { lastUsedAt: null, refDate: null, dormant: false }   // 거래가 전혀 없음 — 판단 보류
  const refDate = new Date(ref)
  if (!Number.isFinite(last)) return { lastUsedAt: null, refDate, dormant: true }
  const lastUsedAt = new Date(last)
  return { lastUsedAt, refDate, dormant: lastUsedAt.getTime() < monthsBefore(refDate, months).getTime() }
}
