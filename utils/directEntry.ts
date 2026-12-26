// 직접 입력한 거래와 업로드 파일의 겹침 판정.
//
// 직접 입력 = 대시보드 [+ 추가](id 'manual-…')와 수입/지출 관리에서 넘어온 거래(ieSourceId).
// 업로드 저장은 직접 입력한 거래를 지우지 않으므로, 같은 거래가 파일에도 있으면 파일 쪽 행을 건너뛴다.
//
// 같은 거래: 날짜·내용·금액이 같고 돈의 방향과 결제수단이 어긋나지 않는 것. 업로드끼리 비교(dupKey)와 다른 점:
//  - 방향: 직접 입력한 지출은 항상 양수지만 은행 내보내기는 지출이 음수다 → 결제수단별 부호 규약으로 맞춘다.
//  - 결제수단: 고르지 않았거나(기타결제) '카드'·'계좌이체'처럼 넓은 이름이면 파일의 실제 카드·계좌와 같다고 본다.
import type { Transaction } from './types'
import { formatDate } from './format'
import { dupKey } from './dupKey'
import { detectSignConvention } from './refund'

const LOOSE_PAYMENTS = new Set(['기타결제', '기타', '카드', '계좌이체', ''])

export function isDirectEntry(t: Transaction): boolean {
  return !!t.ieSourceId || t.id.startsWith('manual-')
}

const baseKey = (t: Transaction) => dupKey({ ...t, negativeAmount: false, paymentMethod: '' })
const norm = (s: unknown) => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase()

/**
 * 파일의 행 → 같은 거래로 본 직접 입력 거래. 직접 입력 1건은 파일의 한 행하고만 짝이 된다.
 * @param uploaded 같은 구성원의 기존 업로드 거래 — 행이 적은 파일도 부호 규약을 판별할 수 있게 함께 본다
 * @param isInflow 직접 입력한 거래가 들어온 돈(수입·저축 인출)인지
 */
export function matchDirectEntries(
  direct: readonly Transaction[],
  incoming: readonly Transaction[],
  uploaded: readonly Transaction[],
  isInflow: (t: Transaction) => boolean
): Map<string, Transaction> {
  const out = new Map<string, Transaction>()
  if (direct.length === 0) return out
  const pool = new Map<string, Transaction[]>()
  for (const d of direct) {
    const k = baseKey(d)
    const list = pool.get(k)
    if (list) list.push(d)
    else pool.set(k, [d])
  }
  const conv = detectSignConvention([...incoming, ...uploaded])
  for (const r of incoming) {
    const list = pool.get(baseKey(r))
    if (!list?.length || r.refund) continue
    const sameDirection = (d: Transaction) =>
      conv.get(r.paymentMethod) === 'negative' ? isInflow(d) === !r.negativeAmount : !r.negativeAmount
    // 결제수단 매핑·분류 규칙이 바꾸기 전 이름(importKey)과도 비교한다
    const samePayment = (d: Transaction) =>
      norm(d.paymentMethod) === norm(r.paymentMethod) ||
      r.importKey === dupKey({ ...r, paymentMethod: d.paymentMethod })
    let at = list.findIndex((d) => sameDirection(d) && samePayment(d))
    if (at < 0) at = list.findIndex((d) => sameDirection(d) && LOOSE_PAYMENTS.has(norm(d.paymentMethod)))
    if (at < 0) continue
    out.set(r.id, list[at]!)
    list.splice(at, 1)
  }
  return out
}

/**
 * 겹친 파일 행을 빼고, 그 행이 맡던 환불 짝은 남긴 직접 입력 거래로 옮긴다.
 * 옮기지 않으면 환불된 결제가 다시 지출로 잡힌다. 짝이 함께 저장되지 않으면(이미 저장된 환불 등) 옮기지 않는다.
 */
export function dropMatchedRows(
  direct: readonly Transaction[],
  incoming: readonly Transaction[],
  matched: ReadonlyMap<string, Transaction>
): { direct: Transaction[]; added: Transaction[] } {
  if (matched.size === 0) return { direct: [...direct], added: [...incoming] }
  const ids = new Set(incoming.map((t) => t.id))
  const to = (id: string) => matched.get(id)?.id ?? id
  const peersOf = (t: Transaction) => [...(t.refundPeer ? [t.refundPeer] : []), ...(t.refundPeers ?? [])]
  const pairOf = (t: Transaction): Partial<Transaction> => ({
    ...(t.refundPair ? { refundPair: t.refundPair } : {}),
    ...(t.refundPeer ? { refundPeer: to(t.refundPeer) } : {}),
    ...(t.refundPeers ? { refundPeers: t.refundPeers.map(to) } : {})
  })
  const moved = new Map<string, Partial<Transaction>>()
  for (const t of incoming) {
    const d = matched.get(t.id)
    const peers = peersOf(t)
    if (d && peers.length > 0 && peers.every((p) => ids.has(p))) moved.set(d.id, pairOf(t))
  }
  return {
    direct: direct.map((d) => {
      const pair = moved.get(d.id)
      if (!pair) return d
      const { refundPair: _p, refundPeer: _q, refundPeers: _qs, ...rest } = d
      return { ...rest, ...pair } as Transaction
    }),
    added: incoming.filter((t) => !matched.has(t.id)).map((t) => (peersOf(t).some((p) => matched.has(p)) ? { ...t, ...pairOf(t) } : t))
  }
}
