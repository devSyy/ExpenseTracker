// 카드 명의자(가족 구성원) 판정 · 거래 → 카드 연결 — 순수 함수.
// 설계: docs/카드_가족구분_소득공제_기능설계.md §4-1·§9(E-08), docs/카드명의_추천분석_결제수단검토_2026-11-15.md §6
//
// 원칙
//  - 카드 명의자의 단일 원천은 CardItem.memberId 다. 단, '올린 사람 범위'(uploaderScope)가 있는 카드는 그 구성원이 명의자다.
//  - memberId가 없거나(구버전·자동생성) 이미 삭제된 구성원을 가리키면 **기준 멤버 소속으로 간주**한다.
//    기준 멤버 = 가족 관리에서 정한 구성원(useFamily.baseMemberId). 아래 fallbackId 인자에는 이 값을 넘긴다 —
//    사이드바 주 멤버(업로드 대상)를 넘기면 주 멤버를 고를 때마다 카드 명의자·공제 귀속이 바뀐다.
//  - 명의자는 거래가 누구 업로드로 들어왔는지(tx.memberId)와 다를 수 있다. 그 차이는 데이터 점검에서
//    '확인 필요'로만 보여 주고 자동으로 바꾸지 않는다.
//
// 거래 → 카드 연결
//  - 결제수단 이름만으로는 부족하다: 남편·아내가 '네이버페이 간편결제'처럼 **이름이 같은 다른 계정**을 쓴다.
//  - 카드에 uploaderScope(구성원 ID)가 있으면 그 구성원이 올린 거래만 그 카드 거래다.
//    같은 결제수단에 범위가 다른 카드가 여러 장 있을 수 있다.
//  - 찾는 순서: ① 같은 결제수단 + 범위 = 거래 올린 사람  ② 같은 결제수단 + 범위 없음.
//    거래 올린 사람이 없거나 삭제된 구성원이면 기준 멤버가 올린 것으로 본다.
//  - 범위가 삭제된 구성원을 가리키면 범위 없는 카드처럼 다룬다 (거래가 조용히 사라지지 않게).

export interface OwnerCard {
  id: string
  memberId?: string
  linkedPaymentMethods?: string[]
  /** 사용자가 명의자를 직접 확인·지정함 — 'mismatch' 경고를 다시 띄우지 않는다 */
  ownerConfirmed?: boolean
  /** 이 구성원이 올린 거래만 이 카드 거래 (이름이 같은 다른 사람 계정과 나눌 때) */
  uploaderScope?: string
  /** 여러 구성원이 함께 쓰는 카드로 사용자가 확인함 — '여러 구성원 사용' 경고를 끈다 */
  allowShared?: boolean
}

export interface OwnerTx {
  paymentMethod: string
  memberId?: string
}

/** 카드의 유효한 범위 구성원 (없거나 삭제된 구성원이면 null) */
export function scopeOf(card: Pick<OwnerCard, 'uploaderScope'>, memberIds: ReadonlySet<string>): string | null {
  return card.uploaderScope && memberIds.has(card.uploaderScope) ? card.uploaderScope : null
}

/** 카드의 실제 명의자 ID. 범위가 있으면 범위 구성원, 없거나 사라진 구성원이면 기준 멤버(그것도 없으면 null). */
export function resolveCardOwner(
  card: Pick<OwnerCard, 'memberId' | 'uploaderScope'>,
  memberIds: ReadonlySet<string>,
  fallbackId: string | null
): string | null {
  const scope = scopeOf(card, memberIds)
  if (scope) return scope
  if (card.memberId && memberIds.has(card.memberId)) return card.memberId
  return fallbackId
}

/** 거래를 올린 구성원 — 없거나 삭제된 구성원이면 기준 멤버 */
export function uploaderOf(t: Pick<OwnerTx, 'memberId'>, memberIds: ReadonlySet<string>, fallbackId: string | null): string | null {
  return t.memberId && memberIds.has(t.memberId) ? t.memberId : fallbackId
}

/**
 * 거래 → 카드 ID 찾기 함수를 만든다 (위 '거래 → 카드 연결' 규칙). 연결 카드가 없으면 null.
 * 같은 조건의 카드가 여럿이면 먼저 등록된 카드 — 결제수단 중복 연결은 화면에서 막는다.
 */
export function buildCardResolver(
  cards: readonly OwnerCard[],
  memberIds: ReadonlySet<string>,
  fallbackId: string | null
): (t: OwnerTx) => string | null {
  const byPm = new Map<string, { scoped: Map<string, string>; open: string | null }>()
  for (const c of cards) {
    const scope = scopeOf(c, memberIds)
    for (const pm of c.linkedPaymentMethods ?? []) {
      const e = byPm.get(pm) ?? { scoped: new Map<string, string>(), open: null }
      if (scope) { if (!e.scoped.has(scope)) e.scoped.set(scope, c.id) }
      else if (!e.open) e.open = c.id
      byPm.set(pm, e)
    }
  }
  return (t) => {
    const e = byPm.get(t.paymentMethod)
    if (!e) return null
    const who = uploaderOf(t, memberIds, fallbackId)
    return (who ? e.scoped.get(who) : undefined) ?? e.open
  }
}

/** 카드별 거래 묶음 (cardId → 거래) — 한 번만 훑는다 */
export function groupTxsByCard<T extends OwnerTx>(txs: readonly T[], resolve: (t: OwnerTx) => string | null): Map<string, T[]> {
  const out = new Map<string, T[]>()
  for (const t of txs) {
    const id = resolve(t)
    if (!id) continue
    const list = out.get(id)
    if (list) list.push(t)
    else out.set(id, [t])
  }
  return out
}

/**
 * 결제수단들의 거래를 가장 많이 올린 구성원 — 자동생성 카드의 명의자 기본값.
 * tx.memberId가 없으면 기준 멤버 업로드로 본다. 거래가 없거나 1위가 동률이면 기준 멤버.
 */
export function inferOwnerFromTxs(
  paymentMethods: readonly string[],
  txs: readonly OwnerTx[],
  memberIds: ReadonlySet<string>,
  fallbackId: string | null
): string | null {
  const pms = new Set(paymentMethods)
  const share = shareOf(txs.filter((t) => pms.has(t.paymentMethod)), memberIds, fallbackId)
  if (!share.top || share.tied) return fallbackId
  return share.top
}

// ── 여러 구성원 사용 ──

/** '여러 구성원 사용' 판정 — 두 명 이상이 각각 이 비율 이상 · 이 건수 이상 올렸으면 (기본 5% · 2건) */
export const SHARED_MIN_RATIO = 0.05
export const SHARED_MIN_COUNT = 2

export interface MemberCount { memberId: string; count: number }

interface Share { top: string | null; topCount: number; total: number; tied: boolean; counts: MemberCount[] }

/**
 * 구성원별 거래 수. fallbackId가 null이면 소속 없는 거래는 세지 않는다.
 * 삭제된 구성원이 올린 거래는 세지 않는다 — 1위·비율 모두 지금 있는 구성원 기준.
 */
function shareOf(txs: readonly OwnerTx[], memberIds: ReadonlySet<string>, fallbackId: string | null): Share {
  const count = new Map<string, number>()
  let total = 0
  for (const t of txs) {
    const id = t.memberId || fallbackId
    if (!id || !memberIds.has(id)) continue
    count.set(id, (count.get(id) ?? 0) + 1)
    total++
  }
  let top: string | null = null, topCount = 0, tied = false
  for (const [id, n] of count) {
    if (n > topCount) { top = id; topCount = n; tied = false } else if (n === topCount) tied = true
  }
  const counts = [...count].map(([memberId, n]) => ({ memberId, count: n })).sort((a, b) => b.count - a.count)
  return { top, topCount, total, tied, counts }
}

/**
 * 두 명 이상이 각각 minRatio·SHARED_MIN_COUNT 이상 올렸으면 구성원별 거래 수 전체 (아니면 빈 배열).
 * 한두 건 섞인 것(잘못 올린 거래 등)은 '거래와 다름' 쪽에서 다룬다.
 */
function sharedCounts(share: Share, minRatio: number): MemberCount[] {
  if (share.total === 0) return []
  const big = share.counts.filter((c) => c.count >= SHARED_MIN_COUNT && c.count / share.total >= minRatio)
  return big.length >= 2 ? share.counts : []
}

/**
 * 엑셀 업로드 저장 직후 명의자 자동 지정 — 이번 파일에 나온 결제수단에 연결된 카드 중
 * 명의자가 비었거나(구버전·자동생성) 삭제된 구성원을 가리키는 카드에, 그 카드 거래를 가장 많이 올린 구성원을 채운다.
 *  - 파일에는 카드 사용자 열이 없으므로 "누구 슬롯에 올렸나"(tx.memberId)가 유일한 근거다.
 *  - 이미 명의자가 있는 카드·범위가 있는 카드는 절대 바꾸지 않는다.
 *  - **여러 구성원이 올린 카드는 지정하지 않고 shared로 돌려준다** — 다수결로 한 사람에게 몰면
 *    이름이 같은 다른 사람 계정의 지출이 엉뚱한 명의로 굳는다. 데이터 점검의 '구성원별로 나누기'로 안내한다.
 *  - 1위가 동률이거나 근거 거래가 없으면 건너뛴다. 소속 없는 거래는 근거로 세지 않는다.
 */
export function ownersFromUpload(
  cards: readonly OwnerCard[],
  paymentMethods: Iterable<string>,
  txs: readonly OwnerTx[],
  memberIds: ReadonlySet<string>,
  fallbackId: string | null = null,
  minRatio: number = SHARED_MIN_RATIO
): { assigned: { cardId: string; memberId: string }[]; shared: string[] } {
  const uploaded = new Set(paymentMethods)
  const groups = groupTxsByCard(txs, buildCardResolver(cards, memberIds, fallbackId))
  const assigned: { cardId: string; memberId: string }[] = []
  const shared: string[] = []
  for (const card of cards) {
    if (scopeOf(card, memberIds)) continue
    if (!(card.linkedPaymentMethods ?? []).some((pm) => uploaded.has(pm))) continue
    const share = shareOf(groups.get(card.id) ?? [], memberIds, null)
    if (!card.allowShared && sharedCounts(share, minRatio).length) { shared.push(card.id); continue }
    if (card.memberId && memberIds.has(card.memberId)) continue
    if (share.top && !share.tied) assigned.push({ cardId: card.id, memberId: share.top })
  }
  return { assigned, shared }
}

/**
 * '구성원별로 나누기' 계획 — 이 카드 거래를 올린 구성원마다 카드 한 장씩.
 *  - keep: 지금 카드를 넘겨받을 구성원 (지금 명의자가 거래를 올렸으면 그대로, 아니면 가장 많이 올린 구성원)
 *  - others: 새 카드를 만들 구성원 (거래 많은 순)
 * 소속 없는 거래는 기준 멤버 몫으로 센다 — 나눈 뒤에도 기준 멤버 카드로 연결되므로.
 * 올린 구성원이 한 명 이하면 null (나눌 것 없음).
 */
export function planSplit(
  card: OwnerCard,
  cardTxs: readonly OwnerTx[],
  memberIds: ReadonlySet<string>,
  fallbackId: string | null
): { keep: string; others: string[] } | null {
  const share = shareOf(cardTxs, memberIds, fallbackId)
  if (share.counts.length < 2) return null
  const current = resolveCardOwner(card, memberIds, fallbackId)
  const keep = current && share.counts.some((c) => c.memberId === current) ? current : share.counts[0]!.memberId
  return { keep, others: share.counts.map((c) => c.memberId).filter((id) => id !== keep) }
}

export type OwnerIssueKind = 'orphan' | 'shared' | 'unset' | 'mismatch'

export interface OwnerIssue {
  cardId: string
  kind: OwnerIssueKind
  /** 지금 계산에 쓰이는 명의자 */
  currentOwnerId: string | null
  /** 추천 명의자 (거래를 가장 많이 올린 구성원) — 없으면 null. shared는 한 사람을 추천하지 않는다 */
  suggestedOwnerId: string | null
  /** mismatch일 때 추천 구성원의 거래 비율(0~1) */
  ratio?: number
  /** shared일 때 구성원별 거래 수 (많은 순) */
  counts?: MemberCount[]
}

export interface OwnerIssueOptions {
  /** mismatch 판정 최소 거래 수 (기본 5) */
  minTxs?: number
  /** mismatch 판정 최소 비율 (기본 0.7) */
  minRatio?: number
  /** shared 판정 — 두 명 이상이 각각 이 비율 이상 (기본 SHARED_MIN_RATIO) */
  sharedMinRatio?: number
}

/**
 * 명의자 확인이 필요한 카드. 범위가 있는 카드는 명의자가 범위로 정해져 있어 검사하지 않는다.
 *  - orphan  : memberId가 삭제된 구성원을 가리킴 → 기준 멤버로 계산 중
 *  - shared  : 두 명 이상이 각각 5%·2건 이상 올림 — 이름이 같은 다른 계정이 섞였을 수 있다.
 *              **확정(ownerConfirmed)한 카드도 검사한다**. 함께 쓰는 카드로 확인(allowShared)하면 건너뛴다.
 *  - unset   : memberId 없음 + 추천 명의자가 지금 계산 중인 명의자(기준 멤버)와 다름
 *              (추천이 없거나 같으면 결과가 바뀔 근거가 없어 문제 아님 — unsetCardIds로 따로 센다)
 *  - mismatch: 카드 거래의 대부분(기본 70%·5건 이상)을 다른 구성원이 올림. 확정한 카드는 건너뛴다.
 * 구성원이 1명이면 어떤 카드도 문제 아님.
 */
export function cardOwnerIssues(
  cards: readonly OwnerCard[],
  txs: readonly OwnerTx[],
  memberIds: ReadonlySet<string>,
  fallbackId: string | null,
  opts: OwnerIssueOptions = {}
): OwnerIssue[] {
  if (memberIds.size <= 1) return []
  const minTxs = opts.minTxs ?? 5
  const minRatio = opts.minRatio ?? 0.7
  const sharedMin = opts.sharedMinRatio ?? SHARED_MIN_RATIO
  const groups = groupTxsByCard(txs, buildCardResolver(cards, memberIds, fallbackId))
  const out: OwnerIssue[] = []
  for (const card of cards) {
    if (scopeOf(card, memberIds)) continue
    const current = resolveCardOwner(card, memberIds, fallbackId)
    const share = shareOf(groups.get(card.id) ?? [], memberIds, fallbackId)
    const suggested = share.top && !share.tied ? share.top : null
    const shared = card.allowShared ? [] : sharedCounts(share, sharedMin)
    if (card.memberId && !memberIds.has(card.memberId)) {
      out.push({ cardId: card.id, kind: 'orphan', currentOwnerId: current, suggestedOwnerId: shared.length ? null : suggested, ...(shared.length ? { counts: shared } : {}) })
    } else if (shared.length) {
      out.push({ cardId: card.id, kind: 'shared', currentOwnerId: current, suggestedOwnerId: null, counts: shared })
    } else if (!card.memberId) {
      if (!suggested || suggested === current) continue
      out.push({ cardId: card.id, kind: 'unset', currentOwnerId: current, suggestedOwnerId: suggested })
    } else if (!card.ownerConfirmed && !card.allowShared && suggested && suggested !== current && share.total >= minTxs && share.topCount / share.total >= minRatio) {
      out.push({ cardId: card.id, kind: 'mismatch', currentOwnerId: current, suggestedOwnerId: suggested, ratio: share.topCount / share.total })
    }
  }
  return out
}

/** 명의자가 비어 있지만 문제는 아닌 카드(기준 멤버로 계산 중) — 데이터 점검의 접힌 안내용 */
export function unsetCardIds(
  cards: readonly OwnerCard[],
  issues: readonly OwnerIssue[],
  memberIds: ReadonlySet<string>
): string[] {
  if (memberIds.size <= 1) return []
  const flagged = new Set(issues.map((i) => i.cardId))
  return cards.filter((c) => !c.memberId && !scopeOf(c, memberIds) && !flagged.has(c.id)).map((c) => c.id)
}
