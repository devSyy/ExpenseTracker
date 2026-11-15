// 카드 명의자(가족 구성원) 판정 — 순수 함수.
// 설계: docs/카드_가족구분_소득공제_기능설계.md §4-1·§9(E-08)
//
// 원칙
//  - 카드 명의자의 단일 원천은 CardItem.memberId 다.
//  - memberId가 없거나(구버전·자동생성) 이미 삭제된 구성원을 가리키면 **기준 멤버 소속으로 간주**한다.
//    기준 멤버 = 가족 관리에서 정한 구성원(useFamily.baseMemberId). 아래 primaryId 인자에는 이 값을 넘긴다 —
//    사이드바 주 멤버(업로드 대상)를 넘기면 주 멤버를 고를 때마다 카드 명의자·공제 귀속이 바뀐다.
//    (예전에는 삭제된 구성원을 가리키는 카드가 활성 멤버 필터에 걸려 화면에서 조용히 사라졌다)
//  - 명의자는 거래가 누구 업로드로 들어왔는지(tx.memberId)와 다를 수 있다. 그 차이는 데이터 점검에서
//    '확인 필요'로만 보여 주고 자동으로 바꾸지 않는다.

export interface OwnerCard {
  id: string
  memberId?: string
  linkedPaymentMethods?: string[]
  /** 사용자가 명의자를 직접 확인·지정함 — 'mismatch' 경고를 다시 띄우지 않는다 */
  ownerConfirmed?: boolean
}

export interface OwnerTx {
  paymentMethod: string
  memberId?: string
}

/** 카드의 실제 명의자 ID. 없거나 사라진 구성원이면 주 멤버(그것도 없으면 null). */
export function resolveCardOwner(
  card: Pick<OwnerCard, 'memberId'>,
  memberIds: ReadonlySet<string>,
  primaryId: string | null
): string | null {
  if (card.memberId && memberIds.has(card.memberId)) return card.memberId
  return primaryId
}

/**
 * 결제수단들의 거래를 가장 많이 올린 구성원 — 자동생성 카드의 명의자 기본값.
 * tx.memberId가 없으면 주 멤버 업로드로 본다(Transaction.memberId 주석과 같은 규칙).
 * 거래가 없거나 1위가 동률이면 주 멤버.
 */
export function inferOwnerFromTxs(
  paymentMethods: readonly string[],
  txs: readonly OwnerTx[],
  memberIds: ReadonlySet<string>,
  primaryId: string | null
): string | null {
  const share = ownerShare(paymentMethods, txs, memberIds, primaryId)
  if (!share.top || share.tied) return primaryId
  return share.top
}

/**
 * 엑셀 업로드 저장 직후 명의자 자동 지정 — 이번 파일에 나온 결제수단에 연결된 카드 중
 * 명의자가 비었거나(구버전·자동생성) 삭제된 구성원을 가리키는 카드에, 그 카드 결제수단 거래를 가장 많이 올린 구성원을 채운다.
 *  - 파일에는 카드 사용자 열이 없으므로 "누구 슬롯에 올렸나"(tx.memberId)가 유일한 근거다.
 *  - 이미 명의자가 있는 카드는 절대 바꾸지 않는다 — 다르면 데이터 점검의 '거래와 다름'이 알려 준다.
 *  - 1위가 동률이거나 근거 거래가 없으면 건너뛴다 (기준 멤버로 계산되는 상태 그대로).
 *  - 소속 없는 거래(tx.memberId 없음)는 근거로 세지 않는다.
 */
export function ownersFromUpload(
  cards: readonly OwnerCard[],
  paymentMethods: Iterable<string>,
  txs: readonly OwnerTx[],
  memberIds: ReadonlySet<string>
): { cardId: string; memberId: string }[] {
  const uploaded = new Set(paymentMethods)
  const out: { cardId: string; memberId: string }[] = []
  for (const card of cards) {
    if (card.memberId && memberIds.has(card.memberId)) continue
    const linked = card.linkedPaymentMethods ?? []
    if (!linked.some((pm) => uploaded.has(pm))) continue
    const share = ownerShare(linked, txs, memberIds, null)
    if (share.top && !share.tied) out.push({ cardId: card.id, memberId: share.top })
  }
  return out
}

interface Share { top: string | null; topCount: number; total: number; tied: boolean }

/** 삭제된 구성원이 올린 거래는 세지 않는다 — 1위·비율 모두 지금 있는 구성원 기준 */
function ownerShare(
  paymentMethods: readonly string[],
  txs: readonly OwnerTx[],
  memberIds: ReadonlySet<string>,
  primaryId: string | null
): Share {
  const pms = new Set(paymentMethods)
  const count = new Map<string, number>()
  let total = 0
  for (const t of txs) {
    if (!pms.has(t.paymentMethod)) continue
    const id = t.memberId || primaryId
    if (!id || !memberIds.has(id)) continue
    count.set(id, (count.get(id) ?? 0) + 1)
    total++
  }
  let top: string | null = null, topCount = 0, tied = false
  for (const [id, n] of count) {
    if (n > topCount) { top = id; topCount = n; tied = false } else if (n === topCount) tied = true
  }
  return { top, topCount, total, tied }
}

export type OwnerIssueKind = 'orphan' | 'unset' | 'mismatch'

export interface OwnerIssue {
  cardId: string
  kind: OwnerIssueKind
  /** 지금 계산에 쓰이는 명의자 */
  currentOwnerId: string | null
  /** 추천 명의자 (거래를 가장 많이 올린 구성원) — 없으면 null */
  suggestedOwnerId: string | null
  /** mismatch일 때 추천 구성원의 거래 비율(0~1) */
  ratio?: number
}

export interface OwnerIssueOptions {
  /** mismatch 판정 최소 거래 수 (기본 5) */
  minTxs?: number
  /** mismatch 판정 최소 비율 (기본 0.7) */
  minRatio?: number
}

/**
 * 명의자 확인이 필요한 카드.
 *  - orphan  : memberId가 삭제된 구성원을 가리킴 → 주 멤버로 계산 중
 *  - unset   : memberId 없음 + 추천 명의자가 지금 계산 중인 명의자(주 멤버)와 다름
 *              (추천이 없거나 같으면 결과가 바뀔 근거가 없어 문제 아님 — unsetCardIds로 따로 센다)
 *  - mismatch: 연결 결제수단 거래의 대부분(기본 70%·5건 이상)을 다른 구성원이 올림.
 *              사용자가 확인한 카드(ownerConfirmed)는 건너뛴다.
 * 구성원이 1명이면 어떤 카드도 문제 아님.
 */
export function cardOwnerIssues(
  cards: readonly OwnerCard[],
  txs: readonly OwnerTx[],
  memberIds: ReadonlySet<string>,
  primaryId: string | null,
  opts: OwnerIssueOptions = {}
): OwnerIssue[] {
  if (memberIds.size <= 1) return []
  const minTxs = opts.minTxs ?? 5
  const minRatio = opts.minRatio ?? 0.7
  const out: OwnerIssue[] = []
  for (const card of cards) {
    const current = resolveCardOwner(card, memberIds, primaryId)
    const share = ownerShare(card.linkedPaymentMethods ?? [], txs, memberIds, primaryId)
    const suggested = share.top && !share.tied ? share.top : null
    if (card.memberId && !memberIds.has(card.memberId)) {
      out.push({ cardId: card.id, kind: 'orphan', currentOwnerId: current, suggestedOwnerId: suggested })
    } else if (!card.memberId) {
      if (!suggested || suggested === current) continue
      out.push({ cardId: card.id, kind: 'unset', currentOwnerId: current, suggestedOwnerId: suggested })
    } else if (!card.ownerConfirmed && suggested && suggested !== current && share.total >= minTxs && share.topCount / share.total >= minRatio) {
      out.push({ cardId: card.id, kind: 'mismatch', currentOwnerId: current, suggestedOwnerId: suggested, ratio: share.topCount / share.total })
    }
  }
  return out
}

/** 명의자가 비어 있지만 문제는 아닌 카드(주 멤버로 계산 중) — 데이터 점검의 접힌 안내용 */
export function unsetCardIds(
  cards: readonly OwnerCard[],
  issues: readonly OwnerIssue[],
  memberIds: ReadonlySet<string>
): string[] {
  if (memberIds.size <= 1) return []
  const flagged = new Set(issues.map((i) => i.cardId))
  return cards.filter((c) => !c.memberId && !flagged.has(c.id)).map((c) => c.id)
}
