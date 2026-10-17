// 순자산 추이 — 월별 스냅샷(자산 − 부채) 계산. 순수 함수.

export interface NetSnapshot {
  /** 'YYYY-MM' */
  ym: string
  assets: number
  loans: number
  /** 예금/적금 납입 누계를 순자산에 포함했는지(포함했다면 그 금액) — 자산 항목과의 이중집계를 피하려고 따로 기록한다 */
  savings: number
}

export const netOf = (s: NetSnapshot) => s.assets + s.savings - s.loans

/** 같은 달이면 교체, 아니면 추가 후 월 오름차순 */
export function upsertSnapshot(list: NetSnapshot[], snap: NetSnapshot): NetSnapshot[] {
  const next = list.filter((s) => s.ym !== snap.ym)
  next.push({ ...snap })
  return next.sort((a, b) => a.ym.localeCompare(b.ym))
}

export interface NetRow extends NetSnapshot {
  net: number
  /** 직전 기록 대비 증감 (첫 기록은 null) */
  delta: number | null
  deltaPct: number | null
}

export function toRows(list: NetSnapshot[]): NetRow[] {
  const sorted = [...list].sort((a, b) => a.ym.localeCompare(b.ym))
  return sorted.map((s, i) => {
    const net = netOf(s)
    const prev = i > 0 ? netOf(sorted[i - 1]) : null
    const delta = prev === null ? null : net - prev
    return { ...s, net, delta, deltaPct: prev && prev !== 0 ? (net - prev) / Math.abs(prev) : null }
  })
}

export const currentYm = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
