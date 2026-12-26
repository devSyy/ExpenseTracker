// 좌측 사이드바 메뉴 정의 (단일 소스).
// 사이드바(layouts/default.vue)와 설정 > 메뉴 관리(pages/settings.vue)가 같은 목록을 쓴다.
// 메뉴를 추가할 때는 여기에 한 줄 넣고, 사이드바에 같은 key로 v-if를 걸면 된다.

export interface MenuDef {
  /** 숨김 목록에 저장되는 식별자 (라우트 경로 기준, 변경 금지) */
  key: string
  label: string
  /** 소속 그룹 (자산/일정). 없으면 최상위 메뉴 */
  group?: '자산' | '일정'
  /** true면 숨길 수 없음 — 설정·대시보드를 숨기면 되돌릴 방법이 사라진다 */
  locked?: boolean
}

export const MENU_DEFS: readonly MenuDef[] = [
  { key: '/', label: '대시보드', locked: true },
  { key: '/transactions', label: '거래내역' },
  { key: '/income-expense', label: '수입/지출' },
  { key: '/recurring', label: '정기 거래' },
  { key: '/rules', label: '분류 규칙' },
  { key: '/data-check', label: '데이터 점검' },
  { key: '/spending-goals', label: '지출 목표/추이' },
  { key: '/stats', label: '통계' },
  { key: '/assets', label: '자산 현황', group: '자산' },
  { key: '/savings', label: '예금/적금', group: '자산' },
  { key: '/housing', label: '주택', group: '자산' },
  { key: '/loans', label: '대출', group: '자산' },
  { key: '/savings-goals', label: '저축 목표', group: '자산' },
  { key: '/car-plan', label: '차량 구매', group: '자산' },
  { key: '/cards', label: '카드', group: '자산' },
  { key: '/contracts', label: '계약 관리', group: '일정' },
  { key: '/anniversaries', label: '기념일 관리', group: '일정' },
  { key: '/calendar', label: '만기·납부 캘린더', group: '일정' },
  { key: '/guide', label: '사용법' },
  { key: '/report', label: '보고서' },
  { key: '/settings', label: '설정', locked: true }
]

export const MENU_GROUPS = ['자산', '일정'] as const
