// 거래 행 클릭 → 대시보드 거래내역 표의 그 거래로 이동 (`/?tx=<거래 id>`).
// 대시보드(pages/index.vue)가 쿼리를 받아 그 거래의 연·월로 필터를 맞추고 행을 강조한다.
//
// 행 안의 버튼·체크박스·입력칸을 누른 것은 이동이 아니라 그 컨트롤의 동작이다 → 행 클릭으로 보지 않는다.
// 글자를 드래그해 고르는 중이면(복사하려는 것) 이동하지 않는다.

import { baseTxId } from '~/utils/txSplit'

/** 대시보드 거래내역에서 이 거래를 연다 */
export function openDashboardTx(id: string | null | undefined): void {
  if (!id) return
  navigateTo({ path: '/dashboard', query: { tx: baseTxId(id) } })
}

/**
 * 대시보드 거래내역에서 이 카드의 거래만 연다 (`/?card=<카드 ID>&period=<카드 페이지 기간>`).
 * 대시보드가 기간을 맞추고 카드 관리와 같은 기준(cardIdOfTx)으로 거른다 — pages/index.vue.
 * URL엔 카드 ID·기간만 싣는다 (결제수단 이름은 대시보드가 최신 연결로 다시 읽는다).
 */
export function openDashboardCard(cardId: string | null | undefined, period?: string): void {
  if (!cardId) return
  navigateTo({ path: '/dashboard', query: { card: cardId, ...(period ? { period } : {}) } })
}

const INTERACTIVE = 'button, a, input, select, textarea, label, summary, [role="button"], [contenteditable="true"]'

/** 이 클릭이 행 자체를 누른 것인지 (안의 컨트롤·글자 선택이 아닌지) */
export function isRowClick(e: Event): boolean {
  const target = e.target as Element | null
  const row = e.currentTarget as Element | null
  const hit = target?.closest?.(INTERACTIVE)
  if (hit && hit !== row && row?.contains(hit)) return false
  if (typeof window !== 'undefined' && (window.getSelection()?.toString() ?? '') !== '') return false
  return true
}

/** 행 클릭·Enter 핸들러 — `@click="onTxRow($event, t.id)" @keydown.enter.self="onTxRow($event, t.id)"` */
export function onTxRow(e: Event, id: string | null | undefined): void {
  if (!id || !isRowClick(e)) return
  openDashboardTx(id)
}

/** 클릭 가능한 거래 행에 붙이는 속성 (커서·포커스·툴팁) */
export const TX_ROW_ATTRS = { tabindex: 0, title: '대시보드 거래내역에서 보기' } as const
