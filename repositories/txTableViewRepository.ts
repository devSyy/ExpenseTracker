// 거래내역 테이블의 보기 설정 리포지토리 (컬럼 표시 여부 · 화면 표시 행 수 · 정렬 · 페이지당 행 수).
//
// 데이터가 아니라 화면 설정이지만, 매번 새로고침·메뉴 이동마다 껐던 컬럼이나 고른 정렬이 되살아나면
// 쓸모가 없으므로 영속화한다. 편집 즉시 저장(autoPersist)이라 '저장' 버튼과 무관하다
// — 거래 데이터의 명시 저장 규칙과 섞이지 않게 키를 분리해 둔 이유다. (동기화 대상 아님: syncSchema 'local')
import { createRepository } from './createRepository'
import { ALL_COLUMN_KEYS, HIDEABLE_COLUMN_KEYS, type ColumnKey, type SortDir, type SortKey } from '~/utils/txTable'

const KEY = 'expense:txTableView:v1'

/** 표 영역이 스크롤 없이 보여 주는 행 수 선택지 */
export const VISIBLE_ROW_OPTIONS = [10, 20, 30] as const
export type VisibleRows = (typeof VISIBLE_ROW_OPTIONS)[number]

/** 페이지당 행 수 선택지 */
export const PAGE_SIZE_OPTIONS = [20, 50, 100, 500] as const
export type PageSize = (typeof PAGE_SIZE_OPTIONS)[number]

const SORT_KEYS: readonly SortKey[] = ['date', 'description', 'category', 'paymentMethod', 'costType', 'amount']

export interface TxTableView {
  /** 표시할 컬럼 키 목록. 숨길 수 없는 컬럼은 여기 없어도 항상 그려진다 */
  columns: ColumnKey[]
  /** 표 영역 높이 — 행 몇 개 분량을 한 화면에 보여 줄지 (넘치면 표 안에서 스크롤) */
  visibleRows: VisibleRows
  /** 정렬 기준 · 방향 */
  sortKey: SortKey
  sortDir: SortDir
  /** 페이지당 행 수 */
  pageSize: PageSize
}

function defaultTxTableView(): TxTableView {
  return { columns: [...ALL_COLUMN_KEYS], visibleRows: 10, sortKey: 'date', sortDir: 'desc', pageSize: 20 }
}

/** 저장값 정규화 — 구버전(필드 없음)·잘못된 값은 기본값으로 */
export function normalizeTxTableView(raw: unknown): TxTableView | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Partial<TxTableView>
  const d = defaultTxTableView()
  const visibleRows: VisibleRows = VISIBLE_ROW_OPTIONS.includes(r.visibleRows as VisibleRows) ? (r.visibleRows as VisibleRows) : d.visibleRows
  const sortKey: SortKey = SORT_KEYS.includes(r.sortKey as SortKey) ? (r.sortKey as SortKey) : d.sortKey
  const sortDir: SortDir = r.sortDir === 'asc' || r.sortDir === 'desc' ? r.sortDir : d.sortDir
  const pageSize: PageSize = PAGE_SIZE_OPTIONS.includes(r.pageSize as PageSize) ? (r.pageSize as PageSize) : d.pageSize
  const rest = { visibleRows, sortKey, sortDir, pageSize }
  if (!Array.isArray(r.columns)) return { columns: d.columns, ...rest }
  // 저장된 값에 모르는 키가 섞여 있어도(구버전/수동 편집) 알려진 키만 남긴다
  const known = new Set<string>(ALL_COLUMN_KEYS)
  const cols = r.columns.filter((c): c is ColumnKey => typeof c === 'string' && known.has(c))
  // 숨길 수 없는 컬럼은 저장값과 무관하게 항상 포함
  for (const c of ALL_COLUMN_KEYS) {
    if (!HIDEABLE_COLUMN_KEYS.includes(c) && !cols.includes(c)) cols.push(c)
  }
  return { columns: cols, ...rest }
}

export const txTableViewRepo = createRepository<TxTableView>({
  key: KEY,
  default: defaultTxTableView,
  migrate: normalizeTxTableView
})

export { defaultTxTableView, KEY as TX_TABLE_VIEW_KEY }
