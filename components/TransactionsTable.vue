<script setup lang="ts">
// 거래 내역 테이블.
// 카테고리/결제수단/구분 셀은 모두 인라인 <select>로 즉시 편집 가능하다.
// 변경 즉시 useExpenses의 편집 함수를 호출해 전역 상태를 갱신한다.
// 결제수단에 카테고리 매핑(설정 > 결제수단)이 걸려 있으면 결제수단을 바꿀 때 카테고리도 함께 따라간다.
import { computed, ref, watch } from 'vue'
import { useExpenses, type UpdateScope } from '~/composables/useExpenses'
import { useTaxonomies } from '~/composables/useTaxonomies'
import { useLocalCurrency } from '~/composables/useLocalCurrency'
import { useFamily } from '~/composables/useFamily'
import { useTxMeta, normalizeTag } from '~/composables/useTxMeta'
import { useCards } from '~/composables/useCards'
import { fromRelativePeriod, toRelativePeriod, type FilterValues, type SavedFilter } from '~/utils/savedFilters'
import { isRowClick } from '~/composables/useOpenTx'
import { isLocalCurrencyTx } from '~/utils/localCurrency'
import { formatDate, formatKRW, parseInputDate } from '~/utils/format'
import { downloadTransactionsXlsx } from '~/utils/exportTransactions'
import { REFUND_CATEGORY, type CostType, type Transaction } from '~/utils/types'
import { withBackupHint } from '~/utils/backupHint'
import { useAutoRules, ruleMatchCtx } from '~/composables/useAutoRules'
import { suggestRuleFromEdit, type RuleSuggestion, type RuleTarget } from '~/utils/autoRules'
import {
  TX_COLUMNS,
  ALL_COLUMN_KEYS,
  STATUS_FILTERS,
  compareBy,
  tableMinWidth,
  parseAmountInput,
  inAmountRange,
  inDateRange,
  isBulkProtected,
  isNegativeOrRefund,
  searchTerms,
  matchesTerms,
  clampPage,
  type SortKey,
  type SortDir,
  type ColumnKey,
  type StatusFilter
} from '~/utils/txTable'
import { parseCategoryOption, withdrawOptionValue } from '~/utils/savingsWithdrawal'
import { txTableViewRepo, VISIBLE_ROW_OPTIONS, PAGE_SIZE_OPTIONS, type VisibleRows } from '~/repositories'
import { baseTxId, validParts } from '~/utils/txSplit'

const {
  filtered,
  filteredAll,
  excludedCount,
  excludedAmount,
  isExcluded,
  isCategoryExcluded,
  isRefundCategory,
  isRefundOffset,
  isAccountInflow,
  isNegativeAmount,
  flowKind,
  refundCount,
  refundAmount,
  setExcluded,
  setExcludedMany,
  removeTransactions,
  countMirrored,
  countHousingLinked,
  displayOwnerOf: ownerOf,
  updateTransactions,
  updatePaymentMethod,
  mappedCategoryOf,
  relatedPlanOf,
  updateCategoryScoped,
  updateCategoryMany,
  setOneOffMany,
  updatePaymentMany,
  withUndo,
  editTransactionCore,
  toCalcRows,
  calcFilter,
  refundedOf,
  refundBlockReason,
  addRefund,
  setSavingsWithdrawal,
  isSavingsWithdrawal,
  addTransaction,
  updateTransaction,
  saveToStorage,
  lastSavedAt,
  unsavedChanges,
  transactions,
  filters
} = useExpenses()
const { activeMemberIds, activeMembers, members, resolveEntryMember } = useFamily()
const {
  categoryNames,
  paymentNames,
  visibleCategoryNames,
  visiblePaymentNames,
  visibleIncomeCategoryNames,
  visibleExpenseCategoryNames,
  visibleTransferCategoryNames,
  visibleSavingsCategoryNames,
  visibleChargeCategoryNames,
  isChargeCategory,
  isIncomeCategory,
  isTransferCategory,
  isSavingsCategory,
  isExcludedCategory,
  isFixedCategory
} = useTaxonomies()
// 이체·저축: 수입·지출 어느 쪽 합계에도 반영되지 않는 유형
/** 드롭다운 표시용 — 지출제외가 켜진 카테고리는 이름 뒤에 (지출제외)를 붙인다 (select 값은 그대로 이름) */
const catLabel = (name: string) => (isExcludedCategory(name) ? `${name} (지출제외)` : name)
const isNeutralCategory = (name: string) => isTransferCategory(name) || isSavingsCategory(name) || isChargeCategory(name)

// ── 카테고리 칩 필터 (테이블 로컬, 다중 선택) ──
// FiltersBar의 단일 선택 카테고리 필터와 별개로, 거래내역에서 빠르게 여러 카테고리를
// 토글할 수 있도록 하는 다중 선택 필터. 빈 Set = 필터 미적용(전체).
const selectedCategories = ref<Set<string>>(new Set())

// ── 카드 필터 (카드 관리 '사용내역 확인'에서 넘어옴, 테이블 로컬) ──
// 결제수단 이름이 아니라 카드 관리와 같은 판정(useCards.cardIdOfTx — 결제수단 이름 + 올린 사람 범위)으로 거른다.
// 이름이 같은 결제수단을 구성원별로 나눈 카드도 그 카드의 거래만 보인다 (카드 사용내역과 같은 목록).
// 표의 다른 필터(칩·검색·고급)는 모두 이 결과 위에 걸린다.
const { cardIdOfTx } = useCards()
const cardFilter = ref<{ id: string; name: string } | null>(null)
function clearCardFilter() { cardFilter.value = null }
const cardRows = computed<Transaction[]>(() => {
  const f = cardFilter.value
  if (!f) return filteredAll.value
  return filteredAll.value.filter((t) => cardIdOfTx(t) === f.id)
})

function toggleCategoryChip(name: string) {
  const next = new Set(selectedCategories.value)
  if (next.has(name)) next.delete(name)
  else next.add(name)
  selectedCategories.value = next
}
function clearCategoryChips() {
  if (selectedCategories.value.size > 0) selectedCategories.value = new Set()
}

// 칩으로 노출할 카테고리: 활성 + 현재 filtered에 등장한 항목만(빈 카테고리는 노이즈가 됨).
// 각 칩에 표시할 카운트도 함께 계산.
// tone: 대시보드 수입·지출·저축 구성 패널과 같은 색(파랑·장미·청록). 이체·충전은 중립(회색).
type ChipTone = 'in' | 'out' | 'sav' | 'neutral'
function chipTone(name: string): ChipTone {
  if (isIncomeCategory(name)) return 'in'
  if (isSavingsCategory(name)) return 'sav'
  if (isTransferCategory(name) || isChargeCategory(name)) return 'neutral'
  return 'out'
}
/** 거래의 카테고리 — 나눈 거래는 몫마다의 카테고리 */
const categoriesOf = (t: Transaction): string[] => validParts(t)?.map((p) => p.category) ?? [t.category]
const categoryChips = computed<Array<{ name: string; count: number; tone: ChipTone }>>(() => {
  const counts = new Map<string, number>()
  for (const t of cardRows.value) {
    for (const c of categoriesOf(t)) counts.set(c, (counts.get(c) ?? 0) + 1)
  }
  // 선택된 칩은 지금 결과에 거래가 없어도(기간을 바꿨을 때 등) 0건으로 남겨 둔다 —
  // 목록에서 사라지면 필터는 걸린 채 칩이 안 보여 "표시할 거래가 없습니다"의 이유를 알 수도, 풀 수도 없다.
  const sel = selectedCategories.value
  return visibleCategoryNames.value
    .filter((c) => counts.has(c) || sel.has(c))
    .map((c) => ({ name: c, count: counts.get(c) ?? 0, tone: chipTone(c) }))
    .sort((a, b) => b.count - a.count)
})

// FiltersBar(전역) 위에 칩 필터를 한 번 더 적용한 결과
const chipFiltered = computed<Transaction[]>(() => {
  if (selectedCategories.value.size === 0) return cardRows.value
  return cardRows.value.filter((t) => categoriesOf(t).some((c) => selectedCategories.value.has(c)))
})

// ── 테이블 로컬 검색 ──
// FiltersBar의 전역 검색과 별도로, 거래내역 테이블에서만 빠르게 좁혀볼 수 있는 검색.
// 내용(가맹점)/카테고리/결제수단/구분/메모/금액/날짜/태그 모두 부분 일치(공백 구분 다중 토큰 지원, AND).
// '15,900원'·'2026.12.15'·'12/15' 같은 표기도 찾는다 — 표기 변환은 utils/txTable.ts searchTerms.
const tableSearch = ref<string>('')

function clearTableSearch() { tableSearch.value = '' }

const { tagsOf, tags: tagMap, addTagsMany, setTags } = useTxMeta()
const searchTokens = computed(() => searchTerms(tableSearch.value))

function matchesSearch(t: Transaction): boolean {
  if (searchTokens.value.length === 0) return true
  // 날짜는 '2026-11-15' 형식으로 넣는다 — '11-15'(그날), '2026-11'(그달)로도 찾을 수 있다
  const haystack = [
    t.description, t.category, t.paymentMethod, t.costType,
    t.note ?? '', String(t.amount), formatDate(t.date),
    ...tagsOf(t.id).map((tag) => `#${tag}`), ...(validParts(t) ?? []).map((p) => p.category)
  ].join(' ').toLowerCase()
  // 모든 토큰이 포함되어야 매치 (AND)
  return matchesTerms(haystack, searchTokens.value)
}

const searchFiltered = computed<Transaction[]>(() =>
  searchTokens.value.length === 0 ? chipFiltered.value : chipFiltered.value.filter(matchesSearch)
)

// ── 고급 필터 ──
//
// 검색창은 문자열 부분일치라 "10만원 이상", "9월 첫 주", "환불만" 같은 조건을 낼 수 없다.
// 여기서 금액 범위 · 날짜 범위 · 결제수단 다중 선택 · 상태를 따로 건다.
// 판정식은 utils/txTable.ts의 순수 함수를 쓰고, 이 블록은 입력값만 들고 있는다.
const showAdvanced = ref(false)
const advAmountMin = ref<string>('')
const advAmountMax = ref<string>('')
const advDateFrom = ref<string>('')
const advDateTo = ref<string>('')
const advPayments = ref<Set<string>>(new Set())
const advStatus = ref<StatusFilter>('all')
const advMembers = ref<Set<string>>(new Set())

const advAmountMinNum = computed(() => parseAmountInput(advAmountMin.value))
const advAmountMaxNum = computed(() => parseAmountInput(advAmountMax.value))

/** 금액 입력이 숫자가 아니거나 min > max 면 안내한다 (조용히 무시하면 필터가 안 먹는 것처럼 보인다) */
const advAmountError = computed<string>(() => {
  if (advAmountMin.value.trim() !== '' && advAmountMinNum.value == null) return '최소 금액이 숫자가 아닙니다'
  if (advAmountMax.value.trim() !== '' && advAmountMaxNum.value == null) return '최대 금액이 숫자가 아닙니다'
  const lo = advAmountMinNum.value, hi = advAmountMaxNum.value
  if (lo != null && hi != null && lo > hi) return '최소 금액이 최대 금액보다 큽니다'
  return ''
})
const advDateError = computed<string>(() =>
  advDateFrom.value && advDateTo.value && advDateFrom.value > advDateTo.value
    ? '시작일이 종료일보다 늦습니다'
    : ''
)

/**
 * 날짜 범위가 상단 기간 필터(연·월) 밖으로 나가는지.
 * 고급 필터의 날짜 범위는 상단 기간 위에 한 번 더 걸리므로, '이번 달'인 채 11/25~12/5를 넣으면 범위의 절반이 조용히 빠진다.
 * 그때 상단 기간을 범위에 맞게 넓히는 버튼을 보여 준다 (대시보드 KPI도 함께 바뀌므로 자동으로 바꾸지는 않는다).
 */
const pad2 = (n: number) => String(n).padStart(2, '0')
const periodBounds = computed<{ from: string; to: string } | null>(() => {
  const y = filters.year, m = filters.month
  if (y === 'all') return null
  if (m === 'all') return { from: `${y}-01-01`, to: `${y}-12-31` }
  const last = new Date(y, m, 0).getDate()
  return { from: `${y}-${pad2(m)}-01`, to: `${y}-${pad2(m)}-${pad2(last)}` }
})
const dateRangeOutsidePeriod = computed<boolean>(() => {
  const b = periodBounds.value
  if (!b || advDateError.value) return false
  return (!!advDateFrom.value && advDateFrom.value < b.from) || (!!advDateTo.value && advDateTo.value > b.to)
})
/**
 * 상단 기간을 날짜 범위가 들어가도록 넓힌다.
 * 시작·끝이 모두 있고 같은 해면 그 연도 전체, 그 밖(해를 넘거나 한쪽이 열린 범위)은 전체 기간.
 */
function widenPeriodToDateRange() {
  const from = advDateFrom.value, to = advDateTo.value
  const y = from && to && from.slice(0, 4) === to.slice(0, 4) ? Number(from.slice(0, 4)) : null
  filters.year = y ?? 'all'
  filters.month = 'all'
}

/** 결제수단 칩 — 현재 조회 결과에 실제로 등장한 것만 (빈 항목은 노이즈) */
const paymentChips = computed<Array<{ name: string; count: number }>>(() => {
  const counts = new Map<string, number>()
  for (const t of cardRows.value) counts.set(t.paymentMethod, (counts.get(t.paymentMethod) ?? 0) + 1)
  // 선택된 결제수단은 0건이어도 남긴다 (카테고리 칩과 같은 이유)
  return visiblePaymentNames.value
    .filter((p) => counts.has(p) || advPayments.value.has(p))
    .map((p) => ({ name: p, count: counts.get(p) ?? 0 }))
    .sort((a, b) => b.count - a.count)
})

function togglePaymentChip(name: string) {
  const next = new Set(advPayments.value)
  if (next.has(name)) next.delete(name)
  else next.add(name)
  advPayments.value = next
}

// ── 올린 구성원 ──
// 거래의 소속(memberId, 없으면 주 멤버, 삭제된 구성원이면 기준 멤버)을 보여 준다 — 실제로 쓴 사람이 아니라 올린 사람이다.
// 구성원이 1명이면 모든 행이 같은 이름이라 컬럼과 필터를 모두 숨긴다.
const showMembers = computed(() => members.value.length > 1)
const memberById = computed(() => new Map(members.value.map((m) => [m.id, m])))
function memberOf(t: Transaction) {
  return memberById.value.get(ownerOf(t) ?? '')
}
/** 실제로 거는 구성원 필터 — 선택한 뒤 삭제된 구성원은 뺀다 (칩이 없어 풀 수 없으므로) */
const memberFilter = computed<Set<string>>(() =>
  showMembers.value ? new Set([...advMembers.value].filter((id) => memberById.value.has(id))) : new Set()
)
/** 구성원 칩 — 사이드바에서 체크한 구성원 + 이미 선택한 구성원(0건이어도 풀 수 있게) */
const memberChips = computed<Array<{ id: string; name: string; color: string; count: number }>>(() => {
  if (!showMembers.value) return []
  const counts = new Map<string, number>()
  for (const t of cardRows.value) {
    const id = ownerOf(t)
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return members.value
    .filter((m) => activeMemberIds.value.includes(m.id) || memberFilter.value.has(m.id))
    .map((m) => ({ id: m.id, name: m.name, color: m.color, count: counts.get(m.id) ?? 0 }))
})
function toggleMemberChip(id: string) {
  const next = new Set(memberFilter.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  advMembers.value = next
}

/** 적용 중인 고급 필터 개수 — 접어 뒀을 때도 걸려 있다는 걸 배지로 알린다 */
const advActiveCount = computed<number>(() => {
  let n = 0
  if (advAmountMinNum.value != null || advAmountMaxNum.value != null) n++
  if (advDateFrom.value || advDateTo.value) n++
  if (advPayments.value.size > 0) n++
  if (advStatus.value !== 'all') n++
  if (memberFilter.value.size > 0) n++
  return n
})

function clearAdvanced() {
  advAmountMin.value = ''
  advAmountMax.value = ''
  advDateFrom.value = ''
  advDateTo.value = ''
  advPayments.value = new Set()
  advStatus.value = 'all'
  advMembers.value = new Set()
}

// ── 저장한 필터 ── 상단 필터와 표 안 필터를 한 묶음으로 읽고 적용한다 (저장·목록은 SavedFiltersMenu)
function currentFilter(): FilterValues {
  return {
    ...toRelativePeriod(filters.year, filters.month, new Date()),
    category: filters.category, payment: filters.payment, costType: filters.costType, search: filters.search,
    categories: [...selectedCategories.value], tableSearch: tableSearch.value,
    amountMin: advAmountMin.value, amountMax: advAmountMax.value, dateFrom: advDateFrom.value, dateTo: advDateTo.value,
    payments: [...advPayments.value], status: advStatus.value, members: [...memberFilter.value]
  }
}
function applySavedFilter(f: SavedFilter) {
  const v = f.values
  // 그 사이 이름이 바뀌었거나 지워진 항목은 빼고 적용한다 — 그대로 걸면 결과가 비는 이유를 알 수 없다
  const missing: string[] = []
  const known = (list: string[], names: readonly string[]) => list.filter((n) => names.includes(n) || (missing.push(n), false))
  Object.assign(filters, fromRelativePeriod(v, new Date()), {
    category: v.category === 'all' ? 'all' : known([v.category], categoryNames.value)[0] ?? 'all',
    payment: v.payment === 'all' ? 'all' : known([v.payment], paymentNames.value)[0] ?? 'all',
    costType: v.costType, search: v.search
  })
  selectedCategories.value = new Set(known(v.categories, categoryNames.value))
  tableSearch.value = v.tableSearch
  advAmountMin.value = v.amountMin
  advAmountMax.value = v.amountMax
  advDateFrom.value = v.dateFrom
  advDateTo.value = v.dateTo
  advPayments.value = new Set(known(v.payments, paymentNames.value))
  advStatus.value = v.status
  advMembers.value = new Set(v.members.filter((id) => memberById.value.has(id)))
  page.value = 1
  if (missing.length > 0) flashMsg(`'${f.name}' 필터를 적용했습니다 — 지금 없는 항목(${missing.join(', ')})은 뺐습니다`, 'err')
}
function onFilterMessage(text: string, undo?: () => void) {
  flashMsg(text, 'ok', undo ? { label: '되돌리기', run: undo } : undefined)
}

/** 상태 필터 판정 — useExpenses의 집계 규칙과 같은 기준을 쓴다 */
function matchesStatus(t: Transaction): boolean {
  switch (advStatus.value) {
    // 지출 합계(useExpenses.filtered)와 같은 판정 — 음수 금액 지출은 포함, '음수=지출' 계좌 입금·환불 상계는 제외
    case 'expense':   return !isExcluded(t) && flowKind(t) === '지출'
    case 'income':    return isIncomeCategory(t.category)
    case 'excluded':  return isUserExcluded(t)
    case 'negative':  return isNegativeOrRefund(t)
    default:          return true
  }
}

/** 검색 결과 위에 고급 필터를 한 번 더 적용 */
const advFiltered = computed<Transaction[]>(() => {
  const lo = advAmountMinNum.value
  const hi = advAmountMaxNum.value
  const from = advDateFrom.value
  const to = advDateTo.value
  const pays = advPayments.value
  const who = memberFilter.value
  const noFilter =
    lo == null && hi == null && !from && !to && pays.size === 0 && who.size === 0 && advStatus.value === 'all'
  if (noFilter) return searchFiltered.value
  return searchFiltered.value.filter((t) => {
    if (!inAmountRange(t, lo, hi)) return false
    if (!inDateRange(t, from, to)) return false
    if (pays.size > 0 && !pays.has(t.paymentMethod)) return false
    if (who.size > 0 && !who.has(ownerOf(t) ?? '')) return false
    if (!matchesStatus(t)) return false
    return true
  })
})

// ── 정렬 ──
// 컬럼 헤더 클릭으로 토글. 같은 키 재클릭 시 방향 전환, 다른 키면 문자는 asc(가나다)·날짜/금액은 desc로 시작.
// 비교기는 utils/txTable.ts의 compareBy — 한글은 Intl.Collator로 정렬한다.
// 정렬은 보기 설정(txTableViewRepo)에 저장한다 — 메뉴를 옮기거나 새로고침해도 고른 정렬이 유지된다.
const sortKey = computed<SortKey>({
  get: () => txTableViewRepo.state.value.sortKey,
  set: (v) => { txTableViewRepo.state.value = { ...txTableViewRepo.state.value, sortKey: v } }
})
const sortDir = computed<SortDir>({
  get: () => txTableViewRepo.state.value.sortDir,
  set: (v) => { txTableViewRepo.state.value = { ...txTableViewRepo.state.value, sortDir: v } }
})

function setSort(key: SortKey) {
  if (sortKey.value === key) {
    sortDir.value = sortDir.value === 'asc' ? 'desc' : 'asc'
  } else {
    sortKey.value = key
    // 문자 컬럼(내용·카테고리·결제수단·구분)은 가나다 순(오름차순)으로, 날짜·금액은 큰 값부터 시작
    sortDir.value = key === 'date' || key === 'amount' ? 'desc' : 'asc'
  }
}
function sortIndicator(key: SortKey): string {
  if (sortKey.value !== key) return '↕'
  return sortDir.value === 'asc' ? '↑' : '↓'
}

const tableFiltered = computed<Transaction[]>(() => {
  const arr = advFiltered.value.slice()
  arr.sort(compareBy(sortKey.value, sortDir.value))
  return arr
})

// ── 컬럼 표시 설정 ──
//
// 설정은 txTableViewRepo가 즉시 영속화한다(거래 데이터의 명시 저장과 무관한 별도 키).
// '내용'과 '금액'은 이 표의 존재 이유라 끌 수 없다 — TX_COLUMNS의 hideable이 그 규칙의 단일 소스.
const showColumnMenu = ref(false)
const visibleColumns = computed<Set<ColumnKey>>(() => {
  const saved = new Set(txTableViewRepo.state.value.columns)
  // 숨길 수 없는 컬럼은 저장값과 무관하게 항상 켠다
  for (const c of TX_COLUMNS) if (!c.hideable) saved.add(c.key)
  if (!showMembers.value) saved.delete('member')
  return saved
})
function showCol(key: ColumnKey): boolean {
  return visibleColumns.value.has(key)
}
function toggleColumn(key: ColumnKey) {
  const col = TX_COLUMNS.find((c) => c.key === key)
  if (!col || !col.hideable) return
  const cur = txTableViewRepo.state.value.columns
  const next = cur.includes(key) ? cur.filter((c) => c !== key) : [...cur, key]
  // ALL_COLUMN_KEYS 순서를 유지해야 저장값을 사람이 읽었을 때도 표 순서와 같다
  txTableViewRepo.state.value = { ...txTableViewRepo.state.value, columns: ALL_COLUMN_KEYS.filter((c) => next.includes(c)) }
}
function resetColumns() {
  txTableViewRepo.state.value = { ...txTableViewRepo.state.value, columns: [...ALL_COLUMN_KEYS] }
}

/** 화면 표시 행 수 — 표 영역 높이를 이 행 수만큼 잡는다 (CSS 변수 --tx-visible-rows) */
const visibleRows = computed<VisibleRows>(() => txTableViewRepo.state.value.visibleRows ?? 10)
function setVisibleRows(n: VisibleRows) {
  txTableViewRepo.state.value = { ...txTableViewRepo.state.value, visibleRows: n }
}

// 표 영역 높이 = 헤더 + 행 × 표시 행 수. CSS의 --tx-row-h·--tx-head-h는 화면 폭별 추정값이라
// 루트 글꼴·배지·select 높이에 따라 실제 행과 몇 px씩 어긋나고, 행 수를 30으로 늘리면 그 오차가 2행 가까이 쌓인다.
// 그래서 실제로 그려진 헤더·행 높이를 재서 인라인 변수로 덮어쓴다 (측정 전에는 CSS 값이 그대로 쓰인다).
//
// 행에는 이 변수로 height가 걸려 있으므로 그대로 재면 "강제한 높이"를 다시 읽게 된다. 예전에는 그 값의 최댓값을 써서
// 한 행이라도 높아지면(긴 내용·배지 줄바꿈 등) 모든 행이 그 높이로 늘고, 그 행이 원래대로 돌아와도 줄어들지 않았다.
// 그래서 잴 때만 강제 높이를 풀고(tx-measuring) 거래 행의 **자연 높이 중앙값**을 쓴다 — 유독 높은 행은 자기 높이대로 그려진다.
const tableEl = ref<HTMLTableElement | null>(null)
const measuredRowH = ref<number | null>(null)
const measuredHeadH = ref<number | null>(null)
function measureTableRows() {
  const table = tableEl.value
  if (!table) return
  table.classList.add('tx-measuring')
  const head = table.tHead?.getBoundingClientRect().height ?? 0
  const rows: number[] = []
  for (const tr of table.tBodies[0]?.rows ?? []) {
    if (tr.dataset.txId) rows.push(tr.getBoundingClientRect().height)
  }
  table.classList.remove('tx-measuring')
  rows.sort((a, b) => a - b)
  const row = rows.length > 0 ? rows[Math.floor(rows.length / 2)]! : 0
  if (head > 0) measuredHeadH.value = Math.ceil(head)
  if (row > 0) measuredRowH.value = Math.ceil(row)
}
let rowObserver: ResizeObserver | null = null
onMounted(() => {
  if (typeof ResizeObserver === 'undefined' || !tableEl.value) return
  rowObserver = new ResizeObserver(() => measureTableRows())
  rowObserver.observe(tableEl.value)
  measureTableRows()
})
onBeforeUnmount(() => rowObserver?.disconnect())

// ── 휴대폰 목록 보기 ──
// 표는 최소 폭이 880px라 휴대폰에서는 옆으로 밀어야 금액이 보인다. 640px 이하에서는 같은 거래를 두 줄 목록으로 그린다.
// 정렬·필터·페이지·선택·편집 함수는 표와 같은 것을 쓴다. '표로 보기'로 되돌릴 수 있고 고른 값은 보기 설정에 저장된다.
const isNarrow = ref(false)
let narrowQuery: MediaQueryList | null = null
const syncNarrow = () => { isNarrow.value = narrowQuery?.matches === true }
onMounted(() => {
  narrowQuery = window.matchMedia('(max-width: 640px)')
  narrowQuery.addEventListener('change', syncNarrow)
  syncNarrow()
})
onBeforeUnmount(() => narrowQuery?.removeEventListener('change', syncNarrow))
const listMode = computed(() => isNarrow.value && txTableViewRepo.state.value.mobileList)
function toggleMobileList() {
  txTableViewRepo.state.value = { ...txTableViewRepo.state.value, mobileList: !txTableViewRepo.state.value.mobileList }
}
/** 목록에서 펼친 거래 — 결제수단·구분·지출 제외는 펼쳤을 때만 보인다 */
const openRowId = ref<string | null>(null)
function toggleRow(e: Event, id: string) {
  if (isRowClick(e)) openRowId.value = openRowId.value === id ? null : id
}
/** 목록 보기의 정렬 선택 — 표 머리글이 없으므로 select로 고른다 */
const sortChoice = computed<string>({
  get: () => `${sortKey.value}:${sortDir.value}`,
  set: (v) => {
    const [k, d] = v.split(':') as [SortKey, SortDir]
    txTableViewRepo.state.value = { ...txTableViewRepo.state.value, sortKey: k, sortDir: d }
  }
})
const SORT_CHOICES = [
  ['date:desc', '최근 날짜순'], ['date:asc', '오래된 날짜순'], ['amount:desc', '큰 금액순'], ['amount:asc', '작은 금액순'],
  ['description:asc', '내용 가나다순'], ['category:asc', '카테고리순'], ['paymentMethod:asc', '결제수단순'], ['costType:asc', '구분순']
] as const
const sortChoices = computed(() =>
  SORT_CHOICES.some(([v]) => v === sortChoice.value) ? SORT_CHOICES : [...SORT_CHOICES, [sortChoice.value, '표에서 고른 정렬'] as const]
)
const tableSizeVars = computed<Record<string, string | number>>(() => ({
  '--tx-visible-rows': visibleRows.value,
  ...(measuredRowH.value ? { '--tx-row-h': `${measuredRowH.value}px` } : {}),
  ...(measuredHeadH.value ? { '--tx-head-h': `${measuredHeadH.value}px` } : {})
}))
const hiddenColumnCount = computed(() => hideableColumns.value.filter((c) => !showCol(c.key)).length)
/** 정렬 가능한 컬럼만 헤더 버튼을 그린다 */
const columnDefs = TX_COLUMNS
const hideableColumns = computed(() => TX_COLUMNS.filter((c) => c.hideable && (c.key !== 'member' || showMembers.value)))

/** 표 최소 폭 — 컬럼을 끄면 함께 줄어든다 (table-layout:fixed라 직접 계산해야 한다) */
const tableMinWidthPx = computed(() => tableMinWidth(visibleColumns.value, deleteMode.value ? 40 : 0))
// '내용'을 뺀 나머지 컬럼의 최소 폭. 모바일 CSS가 '내용' 폭(--tx-desc-w)을 줄일 때
// min-width = 이 값 + --tx-desc-w 로 계산한다 (인라인 min-width는 데스크톱 기준 360px 포함).
const tableMinRestPx = computed(() => tableMinWidth(visibleColumns.value, deleteMode.value ? 40 : 0, 0))

// ── 엑셀 내보내기 ──
//
// 지금 테이블에 보이는 목록(전역 필터 + 카테고리 칩 + 테이블 검색 + 정렬)을 그대로 내보낸다.
// 현재 페이지가 아니라 필터 결과 **전체**가 대상이다.
// 열 구성은 업로드 양식과 같아서 내려받은 파일을 그대로 다시 올릴 수 있다.
const exporting = ref(false)
const exportError = ref('')

async function onExportXlsx() {
  if (exporting.value || tableFiltered.value.length === 0) return
  exporting.value = true
  exportError.value = ''
  try {
    await downloadTransactionsXlsx(tableFiltered.value.map((t) => ({ ...t })))
  } catch (e) {
    exportError.value = `엑셀을 만들지 못했습니다: ${(e as Error).message}`
  } finally {
    exporting.value = false
  }
}

// ── 페이지네이션 ──
// 기존엔 상위 N건만 잘라 보여줘서 500건 이후 거래에 접근할 수 없었다.
// 이제 페이지네이션으로 전체 데이터를 순회 가능.
const PAGE_SIZES = PAGE_SIZE_OPTIONS

// 페이지당 행 수도 보기 설정에 저장한다 (정렬과 같은 이유)
const pageSize = computed<number>({
  get: () => txTableViewRepo.state.value.pageSize,
  set: (v) => {
    const n = PAGE_SIZE_OPTIONS.find((x) => x === Number(v))
    if (n) txTableViewRepo.state.value = { ...txTableViewRepo.state.value, pageSize: n }
  }
})
const page = ref<number>(1)

const total = computed(() => tableFiltered.value.length)
const pageCount = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)))

const startIdx = computed(() => (page.value - 1) * pageSize.value)
const endIdx = computed(() => Math.min(startIdx.value + pageSize.value, total.value))

const visible = computed(() => tableFiltered.value.slice(startIdx.value, endIdx.value))

// 필터/페이지크기 변경 시 첫 페이지로 이동, 범위 벗어나면 보정
watch([total, pageSize], () => {
  if (page.value > pageCount.value) page.value = pageCount.value
  if (page.value < 1) page.value = 1
})
watch(pageSize, () => { page.value = 1 })
// 전역 필터(FiltersBar 기간·카테고리·결제수단·구분·검색)나 표시 가족이 바뀌면 1페이지로.
// filteredAll 자체를 보면 거래 편집(배열 교체)마다 1페이지로 튀므로 조건만 본다.
// (`/?tx=` 이동은 필터를 바꾼 뒤 nextTick 이후에 페이지를 정하므로 이 리셋보다 뒤에 적용된다)
watch(
  () => [filters.year, filters.month, filters.category, filters.payment, filters.costType, filters.search, activeMemberIds.value.join('|')],
  () => { page.value = 1 }
)
// 카드 필터 변경 시 1페이지로 리셋
watch(cardFilter, () => { page.value = 1 })
// 칩 필터 토글 시 1페이지로 리셋
watch(selectedCategories, () => { page.value = 1 })
// 정렬 변경 시 1페이지로 리셋
watch([sortKey, sortDir], () => { page.value = 1 })
// 테이블 검색어 변경 시 1페이지로 리셋
watch(tableSearch, () => { page.value = 1 })
// 고급 필터 변경 시 1페이지로 리셋
watch([advAmountMin, advAmountMax, advDateFrom, advDateTo, advPayments, advStatus, advMembers], () => { page.value = 1 })

function goFirst() { page.value = 1 }
function goPrev()  { if (page.value > 1) page.value-- }
function goNext()  { if (page.value < pageCount.value) page.value++ }
function goLast()  { page.value = pageCount.value }
function goPage(p: number) {
  const n = Math.floor(p)
  if (Number.isFinite(n) && n >= 1 && n <= pageCount.value) page.value = n
}
/** 페이지 번호 직접 입력 — 범위를 넘으면 끝 페이지로 맞추고, 입력칸도 실제 페이지로 되돌린다 */
function onPageInput(e: Event) {
  const el = e.target as HTMLInputElement
  const p = clampPage(el.value, pageCount.value)
  if (p !== null) page.value = p
  el.value = String(page.value)
}

// ── 요약 팝오버에서 거래 바로 보기 ──
// 하단 타일의 항목은 모두 조회 결과(tableFiltered) 안에 있어 필터를 바꾸지 않고 그 행이 있는 페이지로 넘긴다.
// 상단 '환불'·'지출 계산 제외' 알약은 전역 필터 기준(filteredAll)이라 표의 검색·카테고리 칩·고급 필터에
// 가려진 거래일 수 있다 — 그때는 표 단계 필터만 풀고 찾는다 (전역 기간·멤버 필터는 그대로).
const focusedTxId = ref<string | null>(null)
let focusTimer: ReturnType<typeof setTimeout> | null = null
async function focusTx(row: Transaction, opts: { scroll?: boolean } = {}) {
  // 합계 팝업의 행이 나눈 몫이면 원래 거래로 이동한다
  const t = { id: baseTxId(row.id) }
  if (!tableFiltered.value.some((x) => x.id === t.id)) {
    if (!filteredAll.value.some((x) => x.id === t.id)) return
    clearTableSearch()
    clearCategoryChips()
    clearAdvanced()
    clearCardFilter()
    // 필터 감시자가 page를 1로 되돌리므로 그 뒤에 페이지를 정한다
    await nextTick()
  }
  const idx = tableFiltered.value.findIndex((x) => x.id === t.id)
  if (idx < 0) return
  page.value = Math.floor(idx / pageSize.value) + 1
  focusedTxId.value = t.id
  await nextTick()
  if (opts.scroll !== false) document.querySelector(`[data-tx-id="${CSS.escape(t.id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  if (focusTimer) clearTimeout(focusTimer)
  focusTimer = setTimeout(() => { focusedTxId.value = null }, 2400)
}
onBeforeUnmount(() => { if (focusTimer) clearTimeout(focusTimer) })

/**
 * 셀에서 값을 바꾼 뒤 그 행을 따라간다.
 * 카테고리·결제수단·구분으로 정렬 중이면 바꾼 행이 다른 위치·페이지로 옮겨 가 "어디 갔지?"가 된다.
 * focusTx와 달리 표 단계 필터는 풀지 않는다 — 필터에 맞지 않게 바뀐 행은 목록에서 빠지는 게 맞으므로 그 사실만 알린다.
 * 행이 이미 화면에 보이면 스크롤하지 않는다(block:'nearest').
 */
async function followEdited(id: string) {
  await nextTick()
  const idx = tableFiltered.value.findIndex((x) => x.id === id)
  if (idx < 0) {
    if (toast.value && !toast.value.action) {
      toast.value = { ...toast.value, text: `${toast.value.text}\n현재 필터에 맞지 않아 목록에서 빠졌습니다` }
    }
    return
  }
  page.value = Math.floor(idx / pageSize.value) + 1
  focusedTxId.value = id
  await nextTick()
  document.querySelector(`[data-tx-id="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  if (focusTimer) clearTimeout(focusTimer)
  focusTimer = setTimeout(() => { focusedTxId.value = null }, 2400)
}
/**
 * 카드 관리 '사용내역 확인' → 이 카드의 거래만 보이게 한다 (pages/index.vue `?card=`).
 * 카드 거래를 가릴 수 있는 표 단계 필터(검색·칩·고급)는 풀고, 표가 보이도록 스크롤한다.
 */
const rootEl = ref<HTMLElement | null>(null)
async function showCard(card: { id: string; name: string }) {
  clearTableSearch()
  clearCategoryChips()
  clearAdvanced()
  cardFilter.value = { id: card.id, name: card.name }
  await nextTick()
  rootEl.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}
// 대시보드의 다른 카드(수입·지출·저축 구성 팝업의 상위 거래 등)에서도 거래 행으로 이동할 수 있게 연다
defineExpose({ focusTx, showCard })

// 표시할 페이지 번호 윈도우 (현재 페이지 기준 ±2, 최대 5개)
const pageWindow = computed<number[]>(() => {
  const last = pageCount.value
  const cur = page.value
  let from = Math.max(1, cur - 2)
  let to = Math.min(last, from + 4)
  from = Math.max(1, to - 4)
  const out: number[] = []
  for (let i = from; i <= to; i++) out.push(i)
  return out
})

const COST_TYPES: CostType[] = ['고정비', '변동비']

// ───────── 합계 푸터 ─────────
//
// 대상은 **현재 페이지가 아니라 조회 결과 전체**(tableFiltered)다.
//
// 지출(headline) = 조회된 '지출 카테고리' 거래의 금액 합산
//                  − 사용자가 '지출 제외'로 표시한 거래
//                  − 환불로 상계된 행(취소된 원래 결제·환불 입금)
//   KPI·차트(useExpenses.flowKind)와 같은 기준이다. 금액은 절대값으로 저장되므로
//   음수 금액 행도 합계를 깎지 않고 더해진다 (음수 = 지출 규칙).
//   환불 상계분은 지출 합계에서 **뺀** 금액을 별도 타일로 보여 준다.
//
// 수입(headline) = 조회된 모든 '수입 카테고리' 거래 금액 합산.
// 이체는 자금 이동이므로 수입·지출 어느 쪽에도 반영하지 않는다.
type FootBucket = 'expense' | 'income' | 'excluded' | 'offset'

/** 조회된 거래 한 건이 푸터의 어느 타일로 가는지 — 합계와 호버 목록이 이 판정 하나를 공유한다 */
function footBucket(t: Transaction): FootBucket | null {
  if (isNeutralCategory(t.category)) return null // 이체는 수입·지출 어느 쪽에도 반영하지 않는다
  if (isIncomeCategory(t.category)) {
    // 환불로 자동 제외된 수입은 수입 합계에서 빼고 '제외' 쪽으로 센다
    if (t.autoExcludedIncome) return 'excluded'
    // 수입 합계는 KPI와 같은 flowKind 판정을 따른다 — 지출제외를 켠 수입 카테고리·음수 금액 수입은
    // KPI 총수입·흐름에 들어가지 않으므로 여기서도 수입으로 더하지 않는다
    return flowKind(t) === '수입' ? 'income' : null
  }
  // 지출 카테고리 — 카테고리 설정으로 빠지는 거래('환불' 카테고리의 환불 행 등)는 '제외'로 센다
  if (isCategoryExcluded(t)) return 'excluded'
  // 취소된 원래 결제·환불 입금은 서로 지워지므로 지출에 넣지 않고 상계분으로 따로 센다 (KPI와 동일).
  // 거래의 제외 플래그보다 먼저 본다 — 내용이 같은 환불 짝은 자동 제외(autoExcludeTargets)로 플래그가 켜지는데,
  // 플래그를 먼저 보면 그 짝의 원래 결제가 '제외'로 가서 상계분이 내용이 다른 짝만 세게 된다.
  if (isRefundOffset(t)) return 'offset'
  // 사용자가 명시적으로 뺀 거래는 지출 합계에서 제외하고 별도 표시
  if (isUserExcluded(t)) return 'excluded'
  // '음수 = 지출' 계좌에 들어온 입금(양수)은 메모 때문에 지출 카테고리여도 쓴 돈이 아니다 (KPI와 동일)
  if (isAccountInflow(t)) return null
  // 그 외 지출은 모두 합산 (음수 금액 행도 절대값으로 더한다)
  return 'expense'
}

/**
 * 타일별 거래 목록 (호버 팝오버용).
 * KPI(useExpenses.filteredAllCalc)와 같게 **주택 원리금 분할을 반영한 목록**으로 센다 — 분할한 상환 거래는
 * 이자 행(원래 id 그대로, 지출)과 원금 행(이체, 합계 밖)으로 나뉘므로 원금이 지출 합계에 들어가지 않는다.
 * 행 목록은 원본(분할 전) 그대로 보여 준다.
 */
const footItems = computed<Record<FootBucket, Transaction[]>>(() => {
  const out: Record<FootBucket, Transaction[]> = { expense: [], income: [], excluded: [], offset: [] }
  // 카테고리로 거르는 중이면 나눈 거래는 그 카테고리의 몫만 센다
  const chips = selectedCategories.value, matches = calcFilter()
  const inFilter = (p: Transaction) => (chips.size === 0 || chips.has(p.category)) && matches(p)
  for (const t of toCalcRows(tableFiltered.value, inFilter)) {
    const b = footBucket(t)
    if (b) out[b].push(t)
  }
  return out
})

const footerTotals = computed(() => {
  const sum = (list: Transaction[]) => list.reduce((s, t) => s + (Number(t.amount) || 0), 0)
  const { expense, income, excluded, offset } = footItems.value
  const expenseSum = sum(expense)
  const incomeSum = sum(income)
  return {
    expense: expenseSum, expenseCount: expense.length,
    income: incomeSum, incomeCount: income.length,
    excluded: sum(excluded), exCount: excluded.length,   // 사용자가 '지출 제외'한 거래 (지출 합계에서 빠진다)
    offset: sum(offset), offsetCount: offset.length,      // 환불로 상계되어 지출 합계에서 뺀 거래
    net: incomeSum - expenseSum
  }
})

// 호버 요약용 거래 목록 — 위 합계와 같은 판정식을 쓴다
/** 상단 '환불' 알약 (배지와 같은 기준: 현재 카테고리가 '환불') */
const refundItems = computed(() => filteredAll.value.filter((t) => isRefundCategory(t)))
/** 상단 '지출 계산 제외' 알약 (useExpenses.excludedCount 와 같은 기준) */
const excludedPillItems = computed(() => filteredAll.value.filter((t) => {
  if (isIncomeCategory(t.category)) return false
  if (isNeutralCategory(t.category) && t.excluded !== true) return false // 카테고리 설정만으로 제외된 이체·저축은 뺀다
  return isExcluded(t)
}))

// ───────── 지출 계산 제외 ─────────
//
// 개별 체크박스: 그 거래 1건만.
// 헤더 전체 선택: **현재 페이지에 표시된 거래만** 대상이다.
//   다른 페이지의 거래는 절대 바뀌지 않는다. 헤더의 체크/indeterminate 상태도
//   현재 페이지 기준으로만 계산하므로, 페이지를 넘기면 그 페이지의 상태를 그대로 보여준다.
//   visible은 page / pageSize / 정렬 / 필터에 따라 자동으로 다시 계산되므로
//   페이지 이동·페이지 크기 변경 시 별도 처리가 필요 없다.

/**
 * 헤더 전체 선택의 대상은 **현재 페이지의 지출 거래**뿐이다.
 * 수입 거래는 항상 제외 상태로 고정이라 켜고 끌 대상이 아니므로 대상·상태 계산 양쪽에서 뺀다.
 * (빼지 않으면 전체 해제를 눌러도 수입 행이 계속 체크돼 있어 헤더가 영원히 indeterminate가 된다)
 */
const togglableRows = computed(() => visible.value.filter((t) => !isIncomeCategory(t.category) && !isNeutralCategory(t.category) && !isCategoryExcluded(t)))

/**
 * 사용자가 직접 제외한 지출 거래인지.
 * 수입 거래도 excluded=true지만 그것은 자동 규칙이므로, 회색 처리·'제외' 배지 같은
 * "내가 뺐다"는 표시는 지출 거래에만 붙인다. (수입 행은 기존의 수입 표시를 유지)
 */
function isUserExcluded(t: Transaction): boolean {
  return isExcluded(t) && !isIncomeCategory(t.category) && !isNeutralCategory(t.category)
}
/** 현재 페이지에서 전체 선택이 건드릴 수 있는 거래 id */
const pageIds = computed<string[]>(() => togglableRows.value.map((t) => t.id))
/** 현재 페이지에서 제외 상태인 건수 */
const pageExcludedCount = computed<number>(
  () => togglableRows.value.reduce((n, t) => n + (isExcluded(t) ? 1 : 0), 0)
)
/** 현재 페이지 전부가 제외됨 → 전체 선택 체크 */
const allPageExcluded = computed<boolean>(
  () => togglableRows.value.length > 0 && pageExcludedCount.value === togglableRows.value.length
)
/** 현재 페이지 일부만 제외됨 → indeterminate */
const somePageExcluded = computed<boolean>(
  () => pageExcludedCount.value > 0 && pageExcludedCount.value < togglableRows.value.length
)

function onToggleExcludeAll(value: boolean) {
  // pageIds 이외의 거래는 setExcludedMany가 손대지 않는다 → 다른 페이지는 그대로.
  const r = setExcludedMany(pageIds.value, value)
  if (!r.ok) {
    selectRev.value++
    flashMsg(`제외 일괄 설정 실패: ${r.reason ?? '알 수 없는 오류'}`)
    return
  }
  if (r.changed === 0) {
    flashMsg('변경할 내용이 없습니다.')
    return
  }
  flashMsg(
    withBackupHint(
      value
        ? `현재 페이지 ${r.changed.toLocaleString('ko-KR')}건을 지출 계산에서 제외했습니다`
        : `현재 페이지 ${r.changed.toLocaleString('ko-KR')}건을 지출 계산에 다시 포함했습니다`
    )
  )
}

function onToggleExcluded(id: string, value: boolean) {
  const r = setExcluded(id, value)
  if (!r.ok) {
    // 실패 시 체크박스를 실제 데이터와 다시 맞춘다
    selectRev.value++
    flashMsg(`제외 설정 실패: ${r.reason ?? '알 수 없는 오류'}`)
    return
  }
  if (r.changed) {
    flashMsg(withBackupHint(value ? '지출 계산에서 제외했습니다 (1건)' : '지출 계산에 다시 포함했습니다 (1건)'))
  }
}

// ───────── 카테고리 변경 (단건 / 관련 거래 일괄) ─────────
//
// 예전에는 카테고리를 바꾸면 같은 내용의 거래가 말없이 함께 바뀌었다.
// 이제는 관련 거래가 2건 이상일 때 행 아래에 범위 선택 UI를 띄우고,
// 사용자가 "이 거래만" / "관련 거래 N건 모두" 를 고른 뒤에야 실제로 반영한다.

interface PendingCategoryEdit {
  /** 바꾸는 값 — 카테고리 또는 구분(고정비/변동비). 둘 다 같은 범위 선택 UI를 쓴다 */
  field: 'category' | 'costType'
  id: string
  /** 사용자가 드롭다운에서 고른 새 카테고리 */
  value: string
  /** 변경 전 카테고리 */
  current: string
  description: string
  /** 관련 거래 건수 (자기 자신 포함) */
  relatedCount: number
  /** 관련 거래 중 지금 표(필터 결과)에 보이는 건수 — 나머지는 다른 기간·필터 밖이다 */
  onScreenCount: number
  /** 내용은 같지만 환불·인출이라 일괄 대상에서 뺀 건수 */
  protectedCount: number
  /** 내용은 같지만 다른 가족의 거래라 뺀 건수 */
  otherOwnerCount: number
}

/** 범위 선택 UI에 쓸 관련 거래 요약. 관련 거래가 자기 자신뿐이면 null (바로 단건 적용) */
function relatedSummary(id: string): Pick<PendingCategoryEdit, 'relatedCount' | 'onScreenCount' | 'protectedCount' | 'otherOwnerCount'> | null {
  const plan = relatedPlanOf(id)
  if (!plan || plan.ids.length <= 1) return null
  const shown = new Set(tableFiltered.value.map((t) => t.id))
  return {
    relatedCount: plan.ids.length,
    onScreenCount: plan.ids.filter((x) => shown.has(x)).length,
    protectedCount: plan.protectedCount,
    otherOwnerCount: plan.otherOwnerCount
  }
}

const pendingCategory = ref<PendingCategoryEdit | null>(null)
/**
 * select는 네이티브 DOM 상태를 갖기 때문에, 변경을 취소해도 사용자가 고른 값이 화면에 남는다.
 * 이 카운터를 :key에 섞어 select를 다시 만들어 항상 실제 데이터와 일치시킨다.
 */
const selectRev = ref(0)

/** 카테고리 select의 현재 값 — 저축 인출 거래는 '저축 인출' 그룹의 option을 가리킨다 */
function categoryOptionValue(t: Transaction): string {
  return isSavingsWithdrawal(t) ? withdrawOptionValue(t.category) : t.category
}

/**
 * 저축 인출 지정/해제 — 항상 이 거래 1건만 (관련 거래 일괄 적용 없음, useExpenses.setSavingsWithdrawal 참고).
 * 같은 카테고리의 납입 ↔ 인출 전환도 여기로 온다 (카테고리 값이 같아 일반 변경 경로로는 '변경 없음'이 된다).
 */
function applyWithdrawal(id: string, category: string, on: boolean) {
  pendingCategory.value = null
  const r = setSavingsWithdrawal(id, category, on)
  selectRev.value++
  if (!r.ok) {
    flashMsg(`저축 인출 지정 실패: ${r.reason ?? '알 수 없는 오류'}`)
    return
  }
  if (!r.changed) return
  flashMsg(withBackupHint(on
    ? `저축 인출로 지정 · ${category} (1건) — 저축 합계에서 뺍니다`
    : `저축 인출 해제 · ${category} (1건)`))
  void followEdited(id)
}

function onChangeCategory(id: string, rawValue: string) {
  const tx = transactions.value.find((t) => t.id === id)
  if (!tx) {
    selectRev.value++
    flashMsg('거래를 찾을 수 없습니다.')
    return
  }
  const { category: value, withdrawal } = parseCategoryOption(rawValue)
  if (withdrawal) {
    applyWithdrawal(id, value, true)
    return
  }
  // 인출 거래를 같은 카테고리의 일반 저축(납입)으로 되돌리는 경우
  if (value && value === tx.category && isSavingsWithdrawal(tx)) {
    applyWithdrawal(id, value, false)
    return
  }
  if (!value || value === tx.category) {
    pendingCategory.value = null
    selectRev.value++
    return
  }

  const rel = relatedSummary(id)
  // 관련 거래가 자기 자신뿐이면 선택할 범위가 없으므로 바로 단건 적용
  if (!rel) {
    applyCategory(id, value, 'single')
    return
  }

  pendingCategory.value = {
    field: 'category',
    id,
    value,
    current: tx.category,
    description: tx.description,
    ...rel
  }
}

/** 범위 선택 행의 버튼 — 대기 중인 변경의 종류(카테고리/구분)에 맞는 적용 함수로 보낸다 */
function applyPending(scope: UpdateScope) {
  const p = pendingCategory.value
  if (!p) return
  if (p.field === 'costType') applyCostType(p.id, p.value as CostType, scope)
  else applyCategory(p.id, p.value, scope)
}

function applyCategory(id: string, value: string, scope: UpdateScope) {
  pendingCategory.value = null
  const r = updateCategoryScoped(id, value, scope)
  // 성공이든 실패든 select DOM을 실제 데이터와 다시 맞춘다
  selectRev.value++

  if (!r.ok) {
    flashMsg(`카테고리 변경 실패: ${r.reason ?? '알 수 없는 오류'}`)
    return
  }
  if (r.updated === 0) {
    flashMsg('변경할 내용이 없습니다.')
    return
  }
  const done = scope === 'single'
    ? `이 거래만 변경 · ${value} (1건)`
    : `관련 거래 일괄 변경 · '${r.description}' ${r.updated.toLocaleString('ko-KR')}건 → ${value}`
  // 같은 가맹점을 같은 카테고리로 여러 번 고쳤으면 규칙으로 만들자고 묻는다 — 다음 업로드부터 손으로 고칠 일이 없게
  const s = ruleSuggestionFor(id, value)
  if (s) {
    flashMsg(`${done}\n'${s.keyword}' 거래 ${s.count.toLocaleString('ko-KR')}건이 ${value}입니다 — 규칙으로 만들까요?`, 'ok', {
      label: '규칙 만들기',
      run: () => createSuggestedRule(s)
    })
  } else {
    flashMsg(withBackupHint(done))
  }
  void followEdited(id)
}

// ── 손으로 고친 분류 → 규칙 제안 ──
const autoRules = useAutoRules()
/** 이번 화면에서 "괜찮다"고 넘긴 제안 — 같은 가맹점·카테고리를 다시 묻지 않는다 */
const dismissedSuggestions = new Set<string>()
const toRuleTarget = (t: Transaction): RuleTarget => ({ id: t.id, description: t.description, category: t.category, paymentMethod: t.paymentMethod, amount: t.amount, txType: t.fileType })
function ruleSuggestionFor(id: string, category: string): RuleSuggestion | null {
  const edited = transactions.value.find((t) => t.id === id)
  if (!edited) return null
  const s = suggestRuleFromEdit(autoRules.rules.value, transactions.value.map(toRuleTarget), toRuleTarget(edited), category, { ...ruleMatchCtx, protectedCategories: [REFUND_CATEGORY] })
  if (!s) return null
  const key = `${s.keyword}\u0000${s.category}`
  if (dismissedSuggestions.has(key)) return null
  dismissedSuggestions.add(key) // 한 번만 묻는다 — 버튼을 누르지 않고 토스트가 사라져도
  return s
}
function createSuggestedRule(s: RuleSuggestion) {
  // 맨 위에 넣는다 — 지금 이 가맹점을 다른 카테고리로 잡는 규칙(기본 규칙 등)보다 먼저 걸려야 한다
  const r = autoRules.addRule({ keyword: s.keyword, mode: 'contains', category: s.category, paymentMethod: '', tags: [], enabled: true }, 'top')
  if (!r.ok) { flashMsg(`규칙을 만들지 못했습니다: ${r.error ?? ''}`, 'err'); return }
  flashMsg(withBackupHint(`'${s.keyword}' → ${s.category} 규칙을 만들었습니다 (분류 규칙 맨 위). 다음 업로드부터 자동으로 분류됩니다`))
}

function cancelCategoryEdit() {
  pendingCategory.value = null
  selectRev.value++
}

// 페이지/필터가 바뀌어 대상 행이 화면에서 사라지면 대기 중인 변경은 취소한다
watch([page, tableFiltered], () => {
  const p = pendingCategory.value
  if (p && !visible.value.some((t) => t.id === p.id)) cancelCategoryEdit()
})
/**
 * 결제수단 변경.
 *
 * 그 결제수단에 카테고리 매핑(설정 > 결제수단)이 걸려 있으면 카테고리도 함께 맞춰진다.
 * 매핑이 없으면 종전처럼 결제수단만 바뀐다. 환불 거래의 카테고리는 매핑 대상에서 제외된다.
 */
function onChangePayment(id: string, value: string) {
  const r = updatePaymentMethod(id, value)
  if (!r.ok) {
    selectRev.value++
    flashMsg(`결제수단 변경 실패: ${r.reason ?? '알 수 없는 오류'}`, 'err')
    return
  }
  if (r.category) {
    // 카테고리 select의 DOM 값을 새 카테고리와 다시 맞춘다
    selectRev.value++
    flashMsg(withBackupHint(`결제수단 '${value}' 매핑 적용 · 카테고리 → ${r.category}`))
  } else {
    // 알림이 없으면 followEdited의 "필터에서 빠졌습니다"가 이전의 다른 알림에 붙거나 아예 안 보인다
    flashMsg(withBackupHint(`결제수단 변경 · ${value} (1건)`))
  }
  void followEdited(id)
}
// ───────── 지역화폐 사용 ─────────
//
// 결제수단이 '활성 지역화폐에 연결된 카드'이고 지출 거래일 때만 체크박스를 보여준다 (이미 체크된 거래는 해제할 수 있게 계속 보인다).
// 체크해도 원본 카드 거래(금액·카테고리·결제수단)는 그대로다 — 표시만 덧붙고, 잔액이 차감되며,
// 카드 실적/결제수단 집계에서 분리된다. 소비 통계에는 같은 카테고리로 한 번만 잡힌다.
const localCurrency = useLocalCurrency()
/** 연결이 여러 개인 카드에서 체크 전에 고른 자산 (행별) */
const lcPick = ref<Record<string, string>>({})

/** 이 행에서 고를 수 있는 자산 — 새로 켤 수 있는 것 + 이미 선택된 것(꺼졌거나 연결이 풀렸어도 이름은 보여야 한다) */
function lcOptions(t: Transaction) {
  const opts = localCurrency.eligibleFor(t)
  const cur = localCurrency.currentOf(t)
  return cur && !opts.some((o) => o.id === cur.id) ? [...opts, cur] : opts
}
function lcSelectedId(t: Transaction): string {
  if (isLocalCurrencyTx(t)) return t.localCurrencyId as string
  return lcPick.value[t.id] ?? lcOptions(t)[0]?.id ?? ''
}
function onToggleLocalCurrency(t: Transaction, checked: boolean) {
  const r = localCurrency.applyToTransaction(t.id, checked ? lcSelectedId(t) || null : null)
  if (!r.ok) {
    selectRev.value++   // 체크박스를 실제 데이터와 다시 맞춘다
    flashMsg(`지역화폐 설정 실패: ${r.reason}`, 'err')
    return
  }
  const name = r.value?.name
  const base = checked
    ? `${name} 사용으로 표시했습니다 — 지출 계산에서 제외되고 잔액이 차감됩니다 (1건)`
    : '지역화폐 사용을 해제했습니다 — 지출 제외도 함께 해제했습니다 (1건)'
  flashMsg(withBackupHint(r.value?.warning ? `${base}\n⚠ ${r.value.warning}` : base))
}
function onPickLocalCurrency(t: Transaction, id: string) {
  if (!isLocalCurrencyTx(t)) { lcPick.value = { ...lcPick.value, [t.id]: id }; return }
  const r = localCurrency.applyToTransaction(t.id, id)
  if (!r.ok) { selectRev.value++; flashMsg(`지역화폐 변경 실패: ${r.reason}`, 'err'); return }
  flashMsg(withBackupHint(r.value?.warning ? `${r.value.name}(으)로 변경했습니다\n⚠ ${r.value.warning}` : `${r.value?.name}(으)로 변경했습니다`))
}

/**
 * 구분(고정비/변동비) 변경 — 카테고리와 같은 규칙이다.
 * 관련 거래(내용이 같은 거래)가 더 있으면 범위를 먼저 묻고, 없으면 이 거래만 바꾼다.
 * (예전에는 묻지 않고 다른 기간·다른 가족의 같은 내용 거래까지 함께 바꿨다)
 */
function onChangeCostType(id: string, value: string) {
  if (value !== '고정비' && value !== '변동비') return
  const tx = transactions.value.find((t) => t.id === id)
  if (!tx) { selectRev.value++; flashMsg('거래를 찾을 수 없습니다.'); return }
  if (value === tx.costType) { pendingCategory.value = null; selectRev.value++; return }
  const rel = relatedSummary(id)
  if (!rel) { applyCostType(id, value, 'single'); return }
  pendingCategory.value = { field: 'costType', id, value, current: tx.costType, description: tx.description, ...rel }
}

function applyCostType(id: string, value: CostType, scope: UpdateScope) {
  pendingCategory.value = null
  selectRev.value++
  const tx = transactions.value.find((t) => t.id === id)
  if (!tx) { flashMsg('거래를 찾을 수 없습니다.'); return }
  if (scope === 'single') {
    if (updateTransaction(id, { costType: value })) {
      flashMsg(withBackupHint(`이 거래만 변경 · ${value} (1건)`))
      void followEdited(id)
    }
    return
  }
  // 카테고리 일괄 변경과 같은 대상(같은 가족 · 환불·인출 제외)만 바꾼다
  const ids = relatedPlanOf(id)?.ids ?? [id]
  const n = updateTransactions(new Map(ids.map((x) => [x, { costType: value }]))).length
  flashMsg(withBackupHint(`관련 거래 일괄 변경 · '${tx.description}' ${n.toLocaleString('ko-KR')}건 → ${value}`))
  void followEdited(id)
}

// ───────── 선택 모드 (삭제 · 일괄 편집) ─────────
//
// 평소에는 존재하지 않는 기능이다. '선택' 버튼을 눌러야 선택 체크박스 컬럼이 나타나고,
// 모드를 끄면 표는 원래 모습·동작 그대로 돌아간다(선택 상태도 비운다).
// 선택은 id 기준이라 정렬·필터·페이지를 옮겨도 유지되지만, 목록에서 사라진 id는 정리한다.
const deleteMode = ref(false)
const selectedForDelete = ref<Set<string>>(new Set())

/**
 * colspan을 쓰는 행(빈 목록 안내·카테고리 범위 선택·합계 푸터)이 따라가야 할 컬럼 수.
 * 컬럼 토글과 삭제 모드 양쪽에 반응한다.
 */
const columnCount = computed(() => visibleColumns.value.size + (deleteMode.value ? 1 : 0))

function toggleDeleteMode() {
  deleteMode.value = !deleteMode.value
  selectedForDelete.value = new Set()
}

function toggleDeleteSelection(id: string, checked: boolean) {
  const next = new Set(selectedForDelete.value)
  if (checked) next.add(id)
  else next.delete(id)
  selectedForDelete.value = next
}

/** 현재 페이지 전체 선택/해제 — 다른 페이지의 선택은 건드리지 않는다 */
function toggleDeleteSelectAll(checked: boolean) {
  const next = new Set(selectedForDelete.value)
  for (const t of visible.value) {
    if (checked) next.add(t.id)
    else next.delete(t.id)
  }
  selectedForDelete.value = next
}

const pageSelectedCount = computed(
  () => visible.value.reduce((n, t) => n + (selectedForDelete.value.has(t.id) ? 1 : 0), 0)
)
const allPageSelected = computed(
  () => visible.value.length > 0 && pageSelectedCount.value === visible.value.length
)
const somePageSelected = computed(
  () => pageSelectedCount.value > 0 && pageSelectedCount.value < visible.value.length
)

// ── 선택한 거래 카테고리 일괄 변경 ──
// 삭제 모드의 선택을 그대로 쓴다(선택 모드가 하나라 헷갈리지 않게). 환불·환불 짝·저축 인출 행은
// 짝 판정·인출 표시가 카테고리에 묶여 있어 일괄 변경에서 빼고 건수만 알린다 — 한 건씩 고치면 된다.
const bulkCategory = ref('')
const bulkCategoryGroups = computed(() =>
  draftCategoryGroups.value
    .map((g) => ({ ...g, names: g.names.filter((c) => c !== REFUND_CATEGORY) }))
    .filter((g) => g.names.length > 0)
)
function onBulkCategory() {
  const category = bulkCategory.value
  const ids = Array.from(selectedForDelete.value)
  if (!category || ids.length === 0) return
  const selected = new Set(ids)
  const rows = transactions.value.filter((t) => selected.has(t.id))
  const targets = rows.filter((t) => !isBulkProtected(t)).map((t) => t.id)
  const skipped = rows.length - targets.length
  const skipNote = skipped > 0 ? ` (환불·저축 인출·나눈 거래 ${skipped.toLocaleString('ko-KR')}건은 제외)` : ''
  const { result: n, undo } = withUndo(() => updateCategoryMany(targets, category))
  bulkCategory.value = ''
  if (n === 0) {
    flashMsg(`바꿀 거래가 없습니다 — 이미 '${category}'이거나 제외 대상입니다${skipNote}`, 'err')
    return
  }
  flashBulk(`${n.toLocaleString('ko-KR')}건을 '${category}'(으)로 바꿨습니다${skipNote}`, undo)
}

/** 일괄 편집 결과 알림 — 되돌리기 버튼을 붙인다. 선택은 유지해 이어서 다른 항목도 바꿀 수 있다 */
function flashBulk(text: string, undo: () => void) {
  selectRev.value++
  flashMsg(`${text} — 저장 버튼으로 반영하세요`, 'ok', {
    label: '되돌리기',
    run: () => { undo(); selectRev.value++; flashMsg('일괄 변경을 되돌렸습니다') }
  })
}
const cnt = (n: number) => n.toLocaleString('ko-KR')

const bulkPayment = ref('')
function onBulkPayment() {
  const name = bulkPayment.value
  bulkPayment.value = ''
  if (!name) return
  const { result: r, undo } = withUndo(() => updatePaymentMany([...selectedForDelete.value], name))
  if (r.changed === 0) { flashMsg(`바꿀 거래가 없습니다 — 이미 '${name}'입니다`, 'err'); return }
  flashBulk(`${cnt(r.changed)}건의 결제수단을 '${name}'(으)로 바꿨습니다${r.recategorized > 0 ? ` (매핑된 카테고리도 ${cnt(r.recategorized)}건 변경)` : ''}`, undo)
}

const bulkFlag = ref('')
/** 지출 제외·일회성 켜고 끄기 */
function onBulkFlag() {
  const action = bulkFlag.value
  bulkFlag.value = ''
  const ids = [...selectedForDelete.value]
  const LABELS: Record<string, string> = { exclude: '지출 계산에서 제외', include: '지출 계산에 포함', oneOff: '일회성으로 표시', regular: '일회성 표시 해제' }
  if (!LABELS[action]) return
  const { result: n, undo } = withUndo(() =>
    action === 'exclude' || action === 'include' ? setExcludedMany(ids, action === 'exclude').changed : setOneOffMany(ids, action === 'oneOff')
  )
  const skipped = ids.length - n
  if (n === 0) { flashMsg('바꿀 거래가 없습니다 — 이미 같은 상태이거나 바꿀 수 없는 거래(수입·이체 등)입니다', 'err'); return }
  flashBulk(`${cnt(n)}건 ${LABELS[action]}${skipped > 0 ? ` (이미 같은 상태이거나 대상이 아닌 ${cnt(skipped)}건은 그대로)` : ''}`, undo)
}

const bulkTag = ref('')
/** 선택한 거래에 태그를 덧붙인다. 태그는 거래와 따로 바로 저장된다 — 되돌리면 그 사이 바뀌지 않은 거래의 태그만 원래대로 */
function onBulkTag() {
  const add = bulkTag.value.split(/[,\s]+/).map(normalizeTag).filter(Boolean)
  const ids = [...selectedForDelete.value]
  if (add.length === 0 || ids.length === 0) return
  const before = new Map(ids.map((id) => [id, tagsOf(id)]))
  const prev = tagMap.value
  addTagsMany(new Map(ids.map((id) => [id, add])))
  bulkTag.value = ''
  if (tagMap.value === prev) { flashMsg('이미 모두 붙어 있는 태그입니다', 'err'); return }
  const after = new Map(ids.map((id) => [id, tagsOf(id)]))
  const changed = ids.filter((id) => after.get(id) !== before.get(id))
  flashMsg(`${cnt(changed.length)}건에 ${add.map((t) => `#${t}`).join(' ')} 태그를 붙였습니다`, 'ok', {
    label: '되돌리기',
    run: () => {
      for (const id of changed) if (tagsOf(id) === after.get(id)) setTags(id, before.get(id)!)
      flashMsg('붙인 태그를 되돌렸습니다')
    }
  })
}
function onBulkTagEnter(e: KeyboardEvent) {
  if (!e.isComposing && e.keyCode !== 229) onBulkTag()
}

function onDeleteSelected() {
  const ids = Array.from(selectedForDelete.value)
  if (ids.length === 0) return
  // 삭제는 즉시 저장된다(removeTransactions) — 그때 아직 저장하지 않은 다른 편집도 함께 저장되므로 미리 알린다
  const unsavedNote = unsavedChanges.value ? '\n\n저장하지 않은 다른 변경도 이때 함께 저장됩니다.' : ''
  // 수입/지출 관리에서 넘어온 거래는 그 원본까지 지워진다 — 지운 뒤가 아니라 지우기 전에 알린다
  const mirrored = countMirrored(ids)
  const mirrorNote = mirrored > 0
    ? `\n\n이 중 ${mirrored.toLocaleString('ko-KR')}건은 수입/지출 관리에서 입력한 거래라 그 원본 항목도 함께 삭제됩니다.`
    : ''
  const linked = countHousingLinked(ids)
  const housingNote = linked > 0
    ? `\n\n이 중 ${linked.toLocaleString('ko-KR')}건에 연결된 대출 상환·주택 비용 기록도 함께 삭제됩니다.`
    : ''
  if (!window.confirm(`선택한 ${ids.length.toLocaleString('ko-KR')}건을 삭제합니다. 삭제 직후 알림의 '되돌리기'로만 복구할 수 있습니다. 계속할까요?${mirrorNote}${housingNote}${unsavedNote}`)) return

  const r = removeTransactions(ids)
  if (!r.ok) {
    flashMsg(`삭제 실패: ${r.reason ?? '알 수 없는 오류'}`, 'err')
    return
  }
  selectedForDelete.value = new Set()
  deleteMode.value = false
  const extra = r.removedFromIncomeExpense > 0
    ? ` (수입/지출 관리 원본 ${r.removedFromIncomeExpense.toLocaleString('ko-KR')}건 포함)`
    : ''
  const undo = r.undo
  flashMsg(`${r.removed.toLocaleString('ko-KR')}건을 삭제했습니다${extra}`, 'ok', undo
    ? {
        label: '되돌리기',
        run: () => {
          const u = undo()
          if (!u.ok) { flashMsg(`되돌리기 실패: ${u.reason ?? '알 수 없는 오류'}`, 'err'); return }
          flashMsg(withBackupHint(`삭제한 ${u.restored.toLocaleString('ko-KR')}건을 되살렸습니다`))
        }
      }
    : undefined)
}

// 필터·검색 등으로 목록에서 사라진 id는 선택에서 정리한다 (보이지 않는 행이 삭제되지 않도록)
watch(tableFiltered, (rows) => {
  if (selectedForDelete.value.size === 0) return
  const alive = new Set(rows.map((t) => t.id))
  const next = new Set([...selectedForDelete.value].filter((id) => alive.has(id)))
  if (next.size !== selectedForDelete.value.size) selectedForDelete.value = next
})

// ───────── 저장하기 ─────────
// 안내 메시지는 표 안의 인라인 블록이 아니라 화면 우측 상단 토스트로 띄운다.
// (인라인 블록은 나타날 때 아래 내용을 밀어내 표가 흔들렸다. 다른 페이지의 notify()와 같은 방식)
const toast = ref<{ kind: 'ok' | 'err'; text: string; action?: { label: string; run: () => void } } | null>(null)
let toastTimer: number | undefined
function flashMsg(msg: string, kind: 'ok' | 'err' = 'ok', action?: { label: string; run: () => void }) {
  toast.value = { kind, text: msg, action }
  if (toastTimer) window.clearTimeout(toastTimer)
  // 버튼이 있는 토스트는 읽고 누를 시간을 더 준다
  toastTimer = window.setTimeout(() => (toast.value = null), action ? 8000 : 3600) as unknown as number
}
function runToastAction() {
  const a = toast.value?.action
  toast.value = null
  a?.run()
}

function onSave() {
  // 카테고리 변경 범위 선택창이 열린 채로 저장하면, 고른 값이 아직 데이터에 반영되지 않아
  // 저장본에서 빠진다. '변경된 내용 모두' 저장되도록 대기 중인 변경을 먼저 이 거래 1건에만 적용한다
  // (일괄 변경은 의도를 확인할 수 없으므로 가장 좁은 범위인 단건으로 처리).
  let flushed = false
  const p = pendingCategory.value
  if (p) {
    if (p.field === 'costType') {
      flushed = updateTransaction(p.id, { costType: p.value as CostType })
    } else {
      const fr = updateCategoryScoped(p.id, p.value, 'single')
      flushed = fr.ok && fr.updated > 0
    }
    pendingCategory.value = null
    selectRev.value++
  }
  const r = saveToStorage()
  // 저장에 성공했을 때만 완료 알림을 띄운다. 실패는 실패대로 알려야 하므로 err 토스트.
  if (r.ok) {
    const extra = flushed ? ` · 대기 중이던 ${p?.field === 'costType' ? '구분' : '카테고리'} 변경 1건 포함` : ''
    flashMsg(withBackupHint(`저장 완료 · ${r.count.toLocaleString('ko-KR')}건${extra}`))
  } else {
    flashMsg(`저장 실패: ${r.reason ?? '알 수 없는 오류'}`, 'err')
  }
}

const lastSavedLabel = computed(() => {
  if (!lastSavedAt.value) return '저장된 데이터 없음'
  const d = lastSavedAt.value
  const pad = (n: number) => String(n).padStart(2, '0')
  return `최근 저장: ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
})

/**
 * 화면의 합계·차트는 편집 즉시 반영되지만 저장은 명시적이다.
 * 저장하지 않은 채 새로고침하면 마지막 저장 시점으로 되돌아가므로, 그 차이를 눈에 보이게 한다.
 */
const saveHint = computed(() =>
  unsavedChanges.value
    ? '저장되지 않은 변경이 있습니다 — 저장해야 다음 방문에도 유지됩니다'
    : '거래내역을 브라우저에 영구 저장합니다'
)

// ───────── 수기 추가 ─────────
const showAddForm = ref(false)
function emptyDraft() {
  return {
    date: formatDate(new Date()),
    description: '',
    amount: 0 as number | string,
    category: '기타' as string,
    paymentMethod: '기타결제' as string,
    costType: '변동비' as CostType,
    note: '',
    /** 올린 사람 — 비어 있으면 업로드 대상(주 멤버)을 따른다 */
    memberId: ''
  }
}
const draft = ref(emptyDraft())
/** 카테고리 설정의 고정비 여부를 따른 기본 구분 */
const defaultCostType = (category: string): CostType => (isFixedCategory(category) ? '고정비' : '변동비')
const addError = ref<string>('')

function toggleAddForm() {
  showAddForm.value = !showAddForm.value
  if (showAddForm.value) {
    const d = emptyDraft()
    // 기본 결제수단에 매핑이 있으면 카테고리도 그 값으로 열어준다
    d.category = mappedCategoryOf(d.paymentMethod) ?? d.category
    d.costType = defaultCostType(d.category)
    draft.value = d
  }
  addError.value = ''
}

function onSubmitAdd() {
  addError.value = ''
  const amt = Number(draft.value.amount)
  if (!draft.value.date) { addError.value = '날짜를 입력하세요'; return }
  // '0099-01-01'이 1999년으로 바뀌어 들어가지 않도록 연도·없는 날짜를 거른다
  if (!parseInputDate(draft.value.date)) { addError.value = '날짜가 올바르지 않습니다 (1900~2999년)'; return }
  if (!Number.isFinite(amt) || amt <= 0) { addError.value = '금액은 양수여야 합니다'; return }
  if (draft.value.category === REFUND_CATEGORY && refundOrigin.value) {
    const r = addRefund(refundOrigin.value, {
      date: parseInputDate(draft.value.date)!, amount: amt, description: draft.value.description,
      paymentMethod: draft.value.paymentMethod, note: draft.value.note, memberId: draft.value.memberId
    })
    if (!r.ok) { addError.value = r.reason ?? '환불을 추가하지 못했습니다'; return }
    afterAdd(transactions.value.find((t) => t.id === r.id)!)
    return
  }
  const tx = addTransaction({
    date: draft.value.date,
    description: draft.value.description,
    amount: amt,
    category: draft.value.category,
    paymentMethod: draft.value.paymentMethod,
    costType: draft.value.costType,
    note: draft.value.note,
    memberId: draft.value.memberId
  })
  if (!tx) { addError.value = '추가에 실패했습니다'; return }
  afterAdd(tx)
}

function afterAdd(tx: Transaction) {
  refundOrigin.value = ''
  if (keepAdding.value) {
    // 계속 입력 — 날짜·카테고리·결제수단·구분·올린 사람은 그대로 두고 내용·금액·메모만 비운다 (같은 날 여러 건 입력용)
    draft.value = { ...draft.value, description: '', amount: 0, note: '' }
  } else {
    draft.value = emptyDraft()
    showAddForm.value = false
  }
  void revealAdded(tx)
}

// 카테고리가 '환불'이면 원래 결제를 고를 수 있다 (고르지 않으면 예전처럼 단독 환불 거래로 추가)
const refundOrigin = ref('')
const refundSearch = ref('')
const refundCandidates = computed<Transaction[]>(() => {
  if (!showAddForm.value || draft.value.category !== REFUND_CATEGORY) return []
  const terms = searchTerms(refundSearch.value)
  const out: Transaction[] = []
  for (let i = transactions.value.length - 1; i >= 0 && out.length < 50; i--) {
    const t = transactions.value[i]!
    if (formatDate(t.date) > draft.value.date || refundedOf(t.id) >= t.amount || refundBlockReason(t)) continue
    if (matchesTerms([t.description, String(t.amount), formatKRW(t.amount), formatDate(t.date)].join(' ').toLowerCase(), terms)) out.push(t)
  }
  return out
})
watch(refundCandidates, (list) => { if (refundOrigin.value && !list.some((t) => t.id === refundOrigin.value)) refundOrigin.value = '' })
function onPickRefundOrigin() {
  const o = transactions.value.find((t) => t.id === refundOrigin.value)
  if (!o) return
  draft.value.amount = o.amount - refundedOf(o.id)
  draft.value.paymentMethod = o.paymentMethod
  if (!draft.value.description.trim()) draft.value.description = `${o.description} 환불`
  // 결제수단 매핑이 카테고리를 바꾸지 않게 환불로 되돌린다
  void nextTick(() => { draft.value.category = REFUND_CATEGORY })
}

/** '추가 후 계속 입력' — 폼을 닫지 않는다 */
const keepAdding = ref(false)

/**
 * 추가 폼의 Enter. 한글 입력 중(IME 조합 중) Enter는 글자 확정용이라 추가하지 않는다 —
 * 이때 v-model에는 마지막 글자가 아직 들어오지 않아 '광장시'처럼 잘린 내용으로 추가된다.
 */
function onAddFormEnter(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229) return
  const el = e.target as HTMLInputElement
  if (el.tagName !== 'INPUT' || el.type === 'checkbox') return
  e.preventDefault()
  onSubmitAdd()
}

/**
 * 방금 추가한 거래를 보여 준다.
 * 상단 기간·카테고리 등 전역 필터에 가리면 "추가됨"인데 표에서 보이지 않으므로, 이유를 알리고 그 달로 이동할 수 있게 한다.
 * 표 단계 필터(검색·칩·고급)에만 가린 경우는 focusTx가 그 필터를 풀고 행을 보여 준다.
 */
async function revealAdded(tx: Transaction) {
  await nextTick()
  const base = '거래 추가됨 · 1건 (저장 누름 시 영구 보관)'
  if (filteredAll.value.some((t) => t.id === tx.id)) {
    flashMsg(withBackupHint(base))
    // 계속 입력 중에는 화면을 표 쪽으로 옮기지 않는다 — 폼이 화면 밖으로 밀려나 다음 입력이 불편해진다
    await focusTx(tx, { scroll: !keepAdding.value })
    return
  }
  const label = `${tx.year}년 ${tx.month}월`
  flashMsg(`${base}\n지금 필터(기간·카테고리 등)에 가려 표에 보이지 않습니다.`, 'ok', {
    label: `${label}로 이동`,
    run: async () => {
      filters.year = tx.year
      filters.month = tx.month
      filters.category = 'all'
      filters.payment = 'all'
      filters.costType = 'all'
      filters.search = ''
      await nextTick()
      const t = filteredAll.value.find((x) => x.id === tx.id)
      if (t) await focusTx(t)
      else flashMsg('추가한 거래를 찾지 못했습니다 — 숨긴 카테고리이거나 사이드바에서 체크 해제된 가족일 수 있습니다.', 'err')
    }
  })
}

/**
 * 수기 추가 폼에서 결제수단을 고르면, 그 결제수단에 매핑된 카테고리를 자동으로 채운다.
 * 사용자가 그 뒤에 카테고리를 직접 바꾸면 그 선택이 유지된다(다시 덮어쓰지 않는다).
 */
watch(() => draft.value.paymentMethod, (pm) => {
  if (!showAddForm.value) return
  const mapped = mappedCategoryOf(pm)
  if (mapped && mapped !== draft.value.category) draft.value.category = mapped
})

// 카테고리를 고르면 구분도 그 카테고리 설정에 맞춘다 (표에서 카테고리를 바꿀 때와 같은 규칙). 그 뒤 직접 바꾼 구분은 유지된다.
watch(() => draft.value.category, (c) => { draft.value.costType = defaultCostType(c) })

/** 현재 draft의 결제수단에 걸린 매핑 카테고리 (폼 안내 문구용) */
const draftMappedCategory = computed<string | undefined>(() => mappedCategoryOf(draft.value.paymentMethod))

// 폼 카테고리 옵션: 등록된 모든 카테고리를 유형별로 묶어 보여 준다 (숨김 카테고리도 따로 묶어 고를 수 있다).
// 현재 draft 값이 목록 밖이면(결제수단 매핑 등) 맨 앞에 임시로 노출한다.
const draftCategoryGroups = computed<{ label: string; names: string[] }[]>(() => {
  const visible = new Set(visibleCategoryNames.value)
  const groups = [
    { label: '지출', names: visibleExpenseCategoryNames.value },
    { label: '수입', names: visibleIncomeCategoryNames.value },
    { label: '이체', names: visibleTransferCategoryNames.value },
    { label: '저축', names: visibleSavingsCategoryNames.value },
    { label: '충전', names: visibleChargeCategoryNames.value },
    { label: '숨김', names: categoryNames.value.filter((c) => !visible.has(c)) }
  ]
  return groups.filter((g) => g.names.length > 0)
})
/** 숨긴 카테고리는 대시보드 목록·합계에서 빠지므로, 고르면 추가 후 안 보인다고 미리 알린다 */
const draftCategoryHidden = computed<boolean>(() =>
  categoryNames.value.includes(draft.value.category) && !visibleCategoryNames.value.includes(draft.value.category)
)
const draftCategoryOutside = computed<boolean>(() =>
  !!draft.value.category && !categoryNames.value.includes(draft.value.category)
)
const draftPaymentOptions = computed<string[]>(() => {
  const list = visiblePaymentNames.value
  return list.includes(draft.value.paymentMethod) ? list : [...list, draft.value.paymentMethod]
})

const txCount = computed(() => transactions.value.length)

// ── 태그 · 메모 서랍 ──
const metaTarget = ref<Transaction | null>(null)
const metaOpen = ref(false)
const splitLabel = (t: Transaction) => { const p = validParts(t) ?? []; return `${p[0]?.category ?? ''} 외 ${p.length - 1}` }
const splitTitle = (t: Transaction) => (validParts(t) ?? []).map((p) => `${p.category} ${formatKRW(p.amount)}`).join(' · ')
function openMeta(t: Transaction) { metaTarget.value = t; metaOpen.value = true }
function saveMetaNote(v: string) {
  const t = metaTarget.value
  if (!t) return
  if (updateTransaction(t.id, { note: v || undefined })) metaTarget.value = { ...t, note: v || undefined }
}
/** 서랍의 기본 정보(날짜·금액·내용) 편집 — 미러 행은 서랍에 편집칸 자체를 내지 않는다 */
const metaCore = computed(() => {
  const t = metaTarget.value
  return t && !t.ieSourceId ? { date: t.date, amount: t.amount, description: t.description } : undefined
})
function saveMetaCore(v: { date: Date; amount: number; description: string }): { ok: boolean; text: string } {
  const t = metaTarget.value
  if (!t) return { ok: false, text: '거래를 찾지 못했습니다' }
  const r = editTransactionCore(t.id, v)
  if (!r.ok) return { ok: false, text: r.reason ?? '고치지 못했습니다' }
  if (!r.changed) return { ok: true, text: '바뀐 내용이 없습니다' }
  const fresh = transactions.value.find((x) => x.id === t.id)
  if (fresh) metaTarget.value = fresh
  // 날짜가 바뀌면 다른 달로 옮겨 필터에서 빠질 수 있다 — 표 쪽 알림이 그 사실을 알려 준다
  flashMsg('거래를 고쳤습니다 — 저장 버튼으로 반영하세요')
  void followEdited(t.id)
  return { ok: true, text: '반영했습니다 (거래내역에서 저장 필요)' }
}
</script>

<template>
  <section ref="rootEl" class="card overflow-hidden tx-card scroll-mt-4" :style="tableSizeVars">
    <!--
      헤더 영역 모바일 컴팩트화:
      - <sm: 제목/도움말 한 줄, 액션 영역(추가/저장/페이지크기)은 그 아래 한 줄로 묶음
      - 페이지크기는 모바일에서 select(공간 1/4 수준), sm+에서는 토글 버튼 4개
      - 도움말 부연(셀 직접 클릭…)은 모바일에서 숨김 — 텍스트가 화면을 잡아먹음
     -->
    <div class="mb-3 flex flex-col sm:flex-row sm:items-center sm:justify-between flex-wrap gap-2">
      <div class="min-w-0">
        <h3 class="font-semibold text-slate-900">거래 내역</h3>
        <p class="text-xs text-slate-500">
          필터 적용 결과 · 총 {{ total.toLocaleString('ko-KR') }}건
          <span class="hidden sm:inline text-slate-400">· 카테고리·결제수단·구분 셀을 직접 클릭해 변경할 수 있습니다</span>
        </p>
        <!-- 환불 · 지출 계산 제외 요약 알약 -->
        <div v-if="refundCount > 0 || excludedCount > 0" class="mt-2 flex flex-wrap gap-2">
          <TxSummaryPop v-if="refundCount > 0" pickable :items="refundItems" title="환불" @pick="focusTx">
            <span class="tx-pill bg-violet-100 text-violet-800 cursor-help">
              환불 {{ refundCount.toLocaleString('ko-KR') }}건 · {{ formatKRW(refundAmount) }}
            </span>
          </TxSummaryPop>
          <TxSummaryPop v-if="excludedCount > 0" pickable :items="excludedPillItems" title="지출 계산 제외" @pick="focusTx">
            <span class="tx-pill bg-amber-100 text-amber-900 cursor-help">
              지출 계산 제외 {{ excludedCount.toLocaleString('ko-KR') }}건 · {{ formatKRW(excludedAmount) }}
            </span>
          </TxSummaryPop>
        </div>
      </div>
      <div class="flex items-center gap-2 flex-wrap">
        <span class="hidden sm:inline text-[11px] text-slate-400 mr-1">{{ lastSavedLabel }}</span>
        <!-- 메모리와 저장소가 갈라진 상태 — 저장 전까지 표시된다 -->
        <span v-if="unsavedChanges" class="tx-unsaved" :title="saveHint">● 미저장 변경</span>
        <button type="button" class="btn-action btn-action-add" @click="toggleAddForm">
          {{ showAddForm ? '× 닫기' : '+ 추가' }}
        </button>
        <!-- 선택 모드 토글 — 모드를 켜야 선택 체크박스 컬럼이 나타난다 -->
        <button
          type="button"
          :class="['btn-action', deleteMode ? 'btn-action-add' : '']"
          :disabled="txCount === 0 && !deleteMode"
          :title="deleteMode ? '선택 모드를 끕니다 (선택은 모두 해제됩니다)' : '여러 거래를 골라 삭제하거나 카테고리·결제수단·태그·지출 제외·일회성을 한 번에 바꿉니다'"
          data-test="select-mode"
          @click="toggleDeleteMode"
        >
          {{ deleteMode ? '× 선택 취소' : '선택' }}
        </button>
        <button
          type="button"
          class="btn-action btn-action-export"
          :disabled="exporting || total === 0"
          :title="total === 0
            ? '내보낼 거래가 없습니다'
            : `필터 결과 ${total.toLocaleString('ko-KR')}건을 업로드 양식과 같은 엑셀(.xlsx)로 내려받습니다`"
          @click="onExportXlsx"
        >
          {{ exporting ? '만드는 중...' : `⬇ 엑셀 다운로드${total > 0 ? ` (${total.toLocaleString('ko-KR')})` : ''}` }}
        </button>
        <button
          type="button"
          :class="['btn-action btn-action-save', unsavedChanges ? 'btn-action-save-dirty' : '']"
          :disabled="txCount === 0"
          :title="txCount === 0 ? '저장할 거래가 없습니다' : saveHint"
          @click="onSave"
        >
          저장
        </button>
        <!-- 모바일: select / sm+: 토글 버튼 그룹 -->
        <select
          v-model.number="pageSize"
          class="sm:hidden text-xs rounded-md border-slate-300 py-1 pr-7"
          aria-label="페이지당 행 수"
        >
          <option v-for="n in PAGE_SIZES" :key="n" :value="n">{{ n }}행</option>
        </select>
        <div class="hidden sm:flex text-xs gap-1">
          <button
            v-for="n in PAGE_SIZES"
            :key="n"
            type="button"
            :class="[
              'px-2.5 py-1 rounded-md border',
              pageSize === n ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-300'
            ]"
            @click="pageSize = n"
          >
            {{ n }}행
          </button>
        </div>
      </div>
    </div>

    <!-- 선택 모드 도구줄 — 고르는 즉시 적용되고(저장은 따로) 알림에서 되돌릴 수 있다 -->
    <fieldset v-if="deleteMode" :disabled="selectedForDelete.size === 0" class="bulk-bar" data-test="bulk-bar">
      <span class="tabular-nums text-xs font-semibold text-slate-700">{{ cnt(selectedForDelete.size) }}건 선택</span>
      <select v-model="bulkCategory" class="bulk-ctl" aria-label="선택한 거래 카테고리 변경" data-test="bulk-category" @change="onBulkCategory">
        <option value="" disabled>카테고리…</option>
        <optgroup v-for="g in bulkCategoryGroups" :key="g.label" :label="g.label">
          <option v-for="c in g.names" :key="`b-${g.label}-${c}`" :value="c">{{ catLabel(c) }}</option>
        </optgroup>
      </select>
      <select v-model="bulkPayment" class="bulk-ctl" aria-label="선택한 거래 결제수단 변경" data-test="bulk-payment" @change="onBulkPayment">
        <option value="" disabled>결제수단…</option>
        <option v-for="p in visiblePaymentNames" :key="p" :value="p">{{ p }}</option>
      </select>
      <select v-model="bulkFlag" class="bulk-ctl" aria-label="선택한 거래 지출 제외·일회성 변경" data-test="bulk-flag" @change="onBulkFlag">
        <option value="" disabled>제외·일회성…</option>
        <option value="exclude">지출 제외</option>
        <option value="include">지출 제외 해제</option>
        <option value="oneOff">일회성 표시</option>
        <option value="regular">일회성 해제</option>
      </select>
      <span class="flex items-center gap-1">
        <input v-model="bulkTag" type="text" class="bulk-ctl w-28" placeholder="태그 추가" aria-label="선택한 거래에 붙일 태그" data-test="bulk-tag" @keydown.enter.prevent="onBulkTagEnter" />
        <button type="button" class="btn-action" :disabled="!bulkTag.trim()" @click="onBulkTag">붙이기</button>
      </span>
      <button type="button" class="btn-action btn-action-delete-confirm ml-auto" @click="onDeleteSelected">선택 삭제</button>
    </fieldset>
    <label v-if="deleteMode && listMode" class="mb-2 flex items-center gap-1.5 text-xs text-slate-600">
      <input type="checkbox" class="delete-check" :checked="allPageSelected" :indeterminate="somePageSelected" @change="toggleDeleteSelectAll(($event.target as HTMLInputElement).checked)" />
      이 페이지 {{ cnt(visible.length) }}건 모두 선택
    </label>

    <p v-if="exportError" class="mb-3 text-sm rounded-md bg-red-50 text-red-700 px-3 py-2">
      {{ exportError }}
    </p>

    <!-- 안내 토스트 — 화면 상단 중앙 고정. 표 레이아웃에 영향을 주지 않는다. -->
    <transition name="toast-drop">
      <div
        v-if="toast"
        :class="[
          'fixed top-6 inset-x-0 mx-auto w-fit text-center z-50 px-4 py-2 rounded-lg shadow text-sm whitespace-pre-line max-w-sm leading-relaxed',
          toast.kind === 'ok' ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
        ]"
        role="status"
        aria-live="polite"
      >{{ toast.text }}<div v-if="toast.action" class="mt-1.5 flex justify-center gap-2">
        <button type="button" class="px-2.5 py-0.5 rounded-md bg-white text-emerald-700 font-bold text-xs hover:bg-emerald-50" data-test="toast-action" @click="runToastAction">{{ toast.action.label }}</button>
        <button type="button" class="px-2 py-0.5 rounded-md text-white/80 text-xs underline hover:text-white" @click="toast = null">괜찮아요</button>
      </div></div>
    </transition>

    <!-- 카드 필터 (카드 관리 '사용내역 확인') -->
    <div
      v-if="cardFilter"
      class="mb-3 flex items-start justify-between gap-3 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm text-brand-800"
      data-test="card-filter"
    >
      <p class="leading-relaxed">
        💳 <b>{{ cardFilter.name }}</b> 거래만 보는 중 · {{ cardRows.length.toLocaleString('ko-KR') }}건
        <span class="block text-[11px] opacity-80">
          카드 관리와 같은 기준(연결 결제수단 + 올린 사람 범위)으로 걸렀습니다. 아래 합계는 대시보드 기준이라
          지역화폐 결제 등은 카드 실적과 다르게 계산될 수 있어요.
        </span>
      </p>
      <button type="button" class="shrink-0 text-xs underline whitespace-nowrap" @click="clearCardFilter">✕ 카드 필터 해제</button>
    </div>

    <!-- 거래 검색 -->
    <div class="mb-3 flex items-center gap-2 flex-wrap">
      <div class="relative flex-1 min-w-[16rem] max-w-md">
        <svg class="search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input
          v-model="tableSearch"
          type="text"
          placeholder="거래 검색 — 내용·카테고리·결제수단·메모·태그·금액·날짜(11-15)"
          class="search-input"
        />
        <button
          v-if="tableSearch"
          type="button"
          class="search-clear"
          title="검색어 지우기"
          @click="clearTableSearch"
        >×</button>
      </div>
      <span v-if="tableSearch.trim()" class="text-[11px] text-slate-500 tabular-nums">
        {{ total.toLocaleString('ko-KR') }}건 일치
      </span>
      <!-- 상단 필터바의 검색도 이 표에 걸려 있다 — 검색창이 둘이라 어느 쪽 때문에 줄었는지 헷갈리지 않게 표시한다 -->
      <span v-if="filters.search.trim()" class="text-[11px] text-amber-700 whitespace-nowrap" data-test="global-search-note">
        상단 검색 '{{ filters.search.trim() }}' 적용 중
        <button type="button" class="underline ml-0.5" @click="filters.search = ''">지우기</button>
      </span>

      <div class="ml-auto flex flex-wrap items-center gap-1.5">
        <SavedFiltersMenu :current="currentFilter" :member-name="(id) => memberById.get(id)?.name ?? ''" @apply="applySavedFilter" @message="onFilterMessage" />
        <button
          type="button"
          :class="['tool-btn', showAdvanced || advActiveCount > 0 ? 'tool-btn-on' : '']"
          :title="advActiveCount > 0 ? `고급 필터 ${advActiveCount}개 적용 중` : showMembers ? '금액·날짜 범위, 올린 사람, 결제수단, 상태로 좁히기' : '금액·날짜 범위, 결제수단, 상태로 좁히기'"
          @click="showAdvanced = !showAdvanced"
        >
          필터
          <span v-if="advActiveCount > 0" class="tool-badge">{{ advActiveCount }}</span>
          <span class="tool-caret">{{ showAdvanced ? '▴' : '▾' }}</span>
        </button>
        <div class="relative">
          <button
            type="button"
            :class="['tool-btn', showColumnMenu || hiddenColumnCount > 0 ? 'tool-btn-on' : '']"
            :title="hiddenColumnCount > 0 ? `${hiddenColumnCount}개 컬럼 숨김` : '표시할 컬럼 고르기'"
            @click="showColumnMenu = !showColumnMenu"
          >
            컬럼
            <span v-if="hiddenColumnCount > 0" class="tool-badge">-{{ hiddenColumnCount }}</span>
            <span class="tool-caret">{{ showColumnMenu ? '▴' : '▾' }}</span>
          </button>
          <!-- 컬럼 토글 메뉴 — '내용'과 '금액'은 목록에 없다(끌 수 없는 컬럼) -->
          <div v-if="showColumnMenu" class="col-menu">
            <p class="col-menu-title">표시할 컬럼</p>
            <label v-for="c in hideableColumns" :key="c.key" class="col-menu-item">
              <input type="checkbox" :checked="showCol(c.key)" @change="toggleColumn(c.key)" />
              <span>{{ c.label }}</span>
            </label>
            <p class="col-menu-note">내용·금액은 끌 수 없습니다</p>
            <button type="button" class="col-menu-reset" @click="resetColumns">전부 표시</button>
            <p class="col-menu-title col-menu-sec">화면 표시 행</p>
            <div class="col-menu-seg" role="group" aria-label="화면 표시 행 수">
              <button
                v-for="n in VISIBLE_ROW_OPTIONS"
                :key="n"
                type="button"
                :class="{ on: visibleRows === n }"
                :aria-pressed="visibleRows === n"
                @click="setVisibleRows(n)"
              >{{ n }}행</button>
            </div>
            <p class="col-menu-note">넘치는 행은 표 안에서 스크롤됩니다</p>
          </div>
        </div>
      </div>
    </div>

    <!--
      고급 필터 패널.
      검색창(문자열 부분일치)으로는 낼 수 없는 조건 — 금액 범위·날짜 범위·결제수단 다중 선택·상태 —
      을 여기서 건다. 카테고리 칩과 마찬가지로 전역 FiltersBar 위에 겹쳐 적용된다.
     -->
    <div v-if="showAdvanced" class="adv-panel">
      <div class="adv-grid">
        <div class="adv-field">
          <label class="adv-label">금액 범위</label>
          <div class="adv-row">
            <CommaInput :model-value="advAmountMinNum" nullable placeholder="최소" class="adv-input" @update:model-value="(v) => (advAmountMin = v == null ? '' : String(v))" />
            <span class="adv-tilde">~</span>
            <CommaInput :model-value="advAmountMaxNum" nullable placeholder="최대" class="adv-input" @update:model-value="(v) => (advAmountMax = v == null ? '' : String(v))" />
          </div>
          <p class="adv-hint">절대값 기준 — 환불(음수) 거래도 금액으로 찾을 수 있습니다</p>
        </div>

        <div class="adv-field">
          <label class="adv-label">날짜 범위</label>
          <div class="adv-row">
            <input v-model="advDateFrom" type="date" class="adv-input" />
            <span class="adv-tilde">~</span>
            <input v-model="advDateTo" type="date" class="adv-input" />
          </div>
          <p v-if="!dateRangeOutsidePeriod" class="adv-hint">상단 기간 필터 위에 한 번 더 적용됩니다</p>
          <p v-else class="adv-hint text-amber-700">
            범위 일부가 상단 기간 필터 밖이라 빠집니다.
            <button type="button" class="underline font-semibold" @click="widenPeriodToDateRange">상단 기간 넓히기</button>
          </p>
        </div>

        <div class="adv-field">
          <label class="adv-label">상태</label>
          <div class="adv-row flex-wrap">
            <button
              v-for="f in STATUS_FILTERS"
              :key="f.value"
              type="button"
              :class="['cat-chip', advStatus === f.value ? 'cat-chip-active' : '']"
              :title="f.title"
              @click="advStatus = f.value"
            >{{ f.label }}</button>
          </div>
        </div>
      </div>

      <div v-if="memberChips.length > 0" class="adv-field mt-2" data-test="member-filter">
        <label class="adv-label">올린 사람 <span class="adv-label-sub">(여러 명 선택 가능)</span></label>
        <div class="adv-row flex-wrap">
          <button
            type="button"
            :class="['cat-chip', memberFilter.size === 0 ? 'cat-chip-active' : '']"
            @click="advMembers = new Set()"
          >전체</button>
          <button
            v-for="m in memberChips"
            :key="m.id"
            type="button"
            :class="['cat-chip', memberFilter.has(m.id) ? 'cat-chip-active' : '']"
            :aria-pressed="memberFilter.has(m.id)"
            :title="`${m.name} · ${m.count.toLocaleString('ko-KR')}건`"
            @click="toggleMemberChip(m.id)"
          >
            <span class="member-dot" :style="{ background: m.color }" />
            {{ m.name }}
            <span class="cat-chip-count">{{ m.count }}</span>
          </button>
        </div>
      </div>

      <div v-if="paymentChips.length > 0" class="adv-field mt-2">
        <label class="adv-label">결제수단 <span class="adv-label-sub">(여러 개 선택 가능)</span></label>
        <div class="adv-row flex-wrap">
          <button
            type="button"
            :class="['cat-chip', advPayments.size === 0 ? 'cat-chip-active' : '']"
            @click="advPayments = new Set()"
          >전체</button>
          <button
            v-for="pc in paymentChips"
            :key="pc.name"
            type="button"
            :class="['cat-chip', advPayments.has(pc.name) ? 'cat-chip-active' : '']"
            :title="`${pc.name} · ${pc.count.toLocaleString('ko-KR')}건`"
            @click="togglePaymentChip(pc.name)"
          >
            {{ pc.name }}
            <span class="cat-chip-count">{{ pc.count }}</span>
          </button>
        </div>
      </div>

      <p v-if="advAmountError || advDateError" class="adv-error">
        {{ advAmountError || advDateError }}
      </p>

      <div class="adv-foot">
        <span class="text-[11px] text-slate-500 tabular-nums">
          {{ advActiveCount > 0 ? `필터 ${advActiveCount}개 적용 · ` : '' }}{{ total.toLocaleString('ko-KR') }}건
        </span>
        <button
          type="button"
          class="text-[11px] text-slate-500 hover:text-slate-700 underline"
          :disabled="advActiveCount === 0"
          @click="clearAdvanced"
        >필터 초기화</button>
      </div>
    </div>

    <!-- 카테고리 칩 필터 -->
    <div v-if="categoryChips.length > 0" class="mb-3 flex items-center gap-1.5 flex-wrap">
      <span class="text-[11px] font-medium text-slate-500 mr-1">카테고리:</span>
      <button
        type="button"
        :class="['cat-chip', selectedCategories.size === 0 ? 'cat-chip-active' : '']"
        @click="clearCategoryChips"
        title="전체 보기"
      >
        전체
      </button>
      <button
        v-for="c in categoryChips"
        :key="c.name"
        type="button"
        :class="['cat-chip', `cat-chip-${c.tone}`, selectedCategories.has(c.name) ? 'cat-chip-active' : '']"
        @click="toggleCategoryChip(c.name)"
        :title="`${c.name} · ${c.count.toLocaleString('ko-KR')}건`"
      >
        {{ c.name }}
        <span class="cat-chip-count">{{ c.count }}</span>
      </button>
      <button
        v-if="selectedCategories.size > 0"
        type="button"
        class="ml-1 text-[11px] text-slate-500 hover:text-slate-700 underline"
        @click="clearCategoryChips"
      >
        선택 해제
      </button>
    </div>

    <!-- 수기 추가 폼 -->
    <div
      v-if="showAddForm"
      class="mb-3 p-3 rounded-lg border border-slate-200 bg-slate-50/60"
    >
      <div class="text-xs font-semibold text-slate-700 mb-2">새 거래 추가</div>
      <!-- 입력칸에서 Enter = 추가 (계속 입력과 함께 쓰면 키보드만으로 여러 건을 넣을 수 있다) — onAddFormEnter -->
      <div class="grid grid-cols-1 md:grid-cols-6 gap-2 text-sm" @keydown.enter="onAddFormEnter">
        <div class="md:col-span-1">
          <label class="kpi-label">날짜</label>
          <input v-model="draft.date" type="date" class="mt-1 w-full rounded-md border-slate-300 text-sm" />
        </div>
        <div class="md:col-span-2">
          <label class="kpi-label">내용</label>
          <input v-model="draft.description" type="text" placeholder="가맹점·메모" class="mt-1 w-full rounded-md border-slate-300 text-sm" />
        </div>
        <div class="md:col-span-1">
          <label class="kpi-label">금액(원)</label>
          <CommaInput v-model="draft.amount" placeholder="0" class="mt-1 w-full rounded-md border-slate-300 text-sm text-right tabular-nums" />
        </div>
        <div class="md:col-span-1">
          <label class="kpi-label">카테고리</label>
          <select v-model="draft.category" class="mt-1 w-full rounded-md border-slate-300 text-sm">
            <option v-if="draftCategoryOutside" :value="draft.category">{{ catLabel(draft.category) }}</option>
            <optgroup v-for="g in draftCategoryGroups" :key="g.label" :label="g.label">
              <option v-for="c in g.names" :key="`${g.label}-${c}`" :value="c">{{ catLabel(c) }}</option>
            </optgroup>
          </select>
        </div>
        <div class="md:col-span-1">
          <label class="kpi-label">결제수단</label>
          <select v-model="draft.paymentMethod" class="mt-1 w-full rounded-md border-slate-300 text-sm">
            <option v-for="p in draftPaymentOptions" :key="p" :value="p">{{ p }}</option>
          </select>
        </div>
        <div class="md:col-span-1">
          <label class="kpi-label">구분</label>
          <select v-model="draft.costType" class="mt-1 w-full rounded-md border-slate-300 text-sm">
            <option value="변동비">변동비</option>
            <option value="고정비">고정비</option>
          </select>
        </div>
        <div v-if="activeMembers.length > 1" class="md:col-span-1">
          <label class="kpi-label" for="tx-add-member">올린 사람</label>
          <select
            id="tx-add-member"
            :value="resolveEntryMember(draft.memberId)"
            class="mt-1 w-full rounded-md border-slate-300 text-sm"
            @change="draft.memberId = ($event.target as HTMLSelectElement).value"
          >
            <option v-for="m in activeMembers" :key="m.id" :value="m.id">{{ m.name }}</option>
          </select>
        </div>
        <div :class="activeMembers.length > 1 ? 'md:col-span-2' : 'md:col-span-3'">
          <label class="kpi-label">메모(선택)</label>
          <input v-model="draft.note" type="text" class="mt-1 w-full rounded-md border-slate-300 text-sm" />
        </div>
        <div class="md:col-span-2 flex items-end gap-2 flex-wrap">
          <label class="flex items-center gap-1.5 text-xs text-slate-600 whitespace-nowrap" title="추가한 뒤에도 폼을 닫지 않고 날짜·카테고리·결제수단을 그대로 둡니다">
            <input v-model="keepAdding" type="checkbox" />
            계속 입력
          </label>
          <button type="button" class="btn-action btn-action-add flex-1" @click="onSubmitAdd">추가</button>
          <button type="button" class="btn-action" @click="toggleAddForm">{{ keepAdding ? '닫기' : '취소' }}</button>
        </div>
      </div>
      <div v-if="draft.category === REFUND_CATEGORY" class="mt-2 rounded-md bg-violet-50 p-2 text-xs text-violet-900" data-test="refund-link">
        <div class="font-semibold">어떤 결제의 환불인가요? <span class="font-normal">(고르면 그 결제의 지출에서 환불액을 뺍니다)</span></div>
        <div class="mt-1.5 flex flex-wrap gap-2">
          <input v-model="refundSearch" type="text" placeholder="가맹점·금액으로 찾기" aria-label="원래 결제 찾기" class="w-40 rounded-md border-slate-300 text-xs" @keydown.enter.stop.prevent />
          <select v-model="refundOrigin" aria-label="원래 결제" class="min-w-0 flex-1 rounded-md border-slate-300 text-xs" @change="onPickRefundOrigin">
            <option value="">연결 안 함</option>
            <option v-for="t in refundCandidates" :key="t.id" :value="t.id">{{ formatDate(t.date) }} · {{ t.description }} · {{ formatKRW(t.amount - refundedOf(t.id)) }}</option>
          </select>
        </div>
      </div>
      <div v-if="addError" class="mt-2 text-xs text-rose-600">{{ addError }}</div>
      <div v-if="draftCategoryHidden" class="mt-2 text-[11px] text-amber-600">
        <b>{{ draft.category }}</b>은(는) 숨긴 카테고리라 추가해도 거래내역과 합계에 보이지 않습니다 — 설정에서 숨김을 풀면 다시 보입니다.
      </div>
      <div v-if="draftMappedCategory" class="mt-2 text-[11px] text-brand-600">
        '{{ draft.paymentMethod }}'에 매핑된 카테고리 <b>{{ draftMappedCategory }}</b>가 자동 선택되었습니다 — 필요하면 직접 바꿀 수 있습니다.
      </div>
      <div class="mt-2 text-[11px] text-slate-400">
        추가만으로는 메모리에만 반영됩니다. 다음 방문에도 유지하려면 위 <b>저장하기</b>를 누르세요.
      </div>
    </div>

    <!--
      좁은 화면에서는 가로 스크롤로 처리하되, 헤더는 sticky로 고정해
      많은 행을 스크롤 시 어떤 컬럼인지 항상 보이도록.
      max-height는 viewport 비례로 두어 큰 모니터에선 더 많은 행이 보인다.
     -->
    <div v-if="isNarrow" class="mb-2 flex items-center justify-between gap-2 text-xs">
      <label v-if="listMode" class="flex items-center gap-1.5 text-slate-500">
        정렬
        <select v-model="sortChoice" class="rounded-md border-slate-300 py-1 pr-7 text-xs">
          <option v-for="[v, label] in sortChoices" :key="v" :value="v">{{ label }}</option>
        </select>
      </label>
      <button type="button" class="tool-btn ml-auto" data-test="mobile-list-toggle" @click="toggleMobileList">{{ listMode ? '표로 보기' : '목록으로 보기' }}</button>
    </div>
    <div :class="['tx-card-body -mx-1 px-1', listMode ? 'tx-list-mode' : '']">
      <!-- 휴대폰 목록 — 첫 줄 내용·금액, 둘째 줄 날짜·카테고리·결제수단. 누르면 나머지 편집칸이 펼쳐진다 -->
      <ul v-if="listMode" class="tx-list" data-test="tx-list">
        <li
          v-for="t in visible"
          :key="t.id"
          :data-tx-id="t.id"
          :class="['tx-li', focusedTxId === t.id ? 'tx-li-focused' : '', isUserExcluded(t) ? 'bg-slate-50' : '']"
          @click="toggleRow($event, t.id)"
        >
          <div class="flex items-center gap-2">
            <input
              v-if="deleteMode"
              type="checkbox"
              class="delete-check"
              :checked="selectedForDelete.has(t.id)"
              :aria-label="`${t.description} 선택`"
              @change="toggleDeleteSelection(t.id, ($event.target as HTMLInputElement).checked)"
            />
            <span :class="['flex-1 min-w-0 truncate text-sm font-medium', isUserExcluded(t) ? 'text-slate-400' : 'text-slate-900']">{{ t.description }}</span>
            <span
              :class="['shrink-0 text-sm font-semibold tabular-nums', isRefundCategory(t) ? 'text-violet-600 line-through' : isIncomeCategory(t.category) && !isNegativeAmount(t) ? 'text-blue-600' : isUserExcluded(t) ? 'text-slate-400' : 'text-slate-900']"
            >{{ isNegativeAmount(t) ? '-' : '' }}{{ formatKRW(t.amount) }}</span>
          </div>
          <div class="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500">
            <span class="tabular-nums shrink-0">{{ formatDate(t.date).slice(5) }}</span>
            <button v-if="validParts(t)" type="button" class="split-cell" @click="openMeta(t)">나눔 · {{ splitLabel(t) }}</button>
            <select
              v-else
              :key="`${t.id}:${categoryOptionValue(t)}:${selectRev}`"
              class="cell-select tx-li-cat bg-slate-100 text-slate-700"
              :value="pendingCategory && pendingCategory.field === 'category' && pendingCategory.id === t.id ? pendingCategory.value : categoryOptionValue(t)"
              :aria-label="`${t.description} 카테고리`"
              @change="onChangeCategory(t.id, ($event.target as HTMLSelectElement).value)"
            >
              <option v-if="!visibleCategoryNames.includes(t.category)" :value="categoryOptionValue(t)">{{ catLabel(t.category) }} (숨김/외부)</option>
              <template v-for="g in draftCategoryGroups" :key="g.label">
                <optgroup v-if="g.label !== '숨김'" :label="g.label">
                  <option v-for="c in g.names" :key="c" :value="c">{{ catLabel(c) }}</option>
                </optgroup>
              </template>
              <optgroup v-if="visibleSavingsCategoryNames.length > 0" label="저축 인출">
                <option v-for="c in visibleSavingsCategoryNames" :key="`w-${c}`" :value="withdrawOptionValue(c)">{{ c }} 인출</option>
              </optgroup>
            </select>
            <span class="truncate min-w-0">{{ t.paymentMethod }}</span>
            <span v-if="isUserExcluded(t)" class="tx-badge tx-badge-excluded">제외</span>
            <span v-if="refundedOf(t.id) > 0" class="tx-badge tx-badge-canceled">{{ refundedOf(t.id) >= t.amount ? '환불됨' : '일부 환불' }}</span>
            <TxMetaButton :id="t.id" class="ml-auto" @open="openMeta(t)" />
          </div>
          <div v-if="openRowId === t.id" class="mt-2 grid grid-cols-2 gap-2 text-xs text-slate-600" data-test="tx-li-detail">
            <label>결제수단
              <select :key="`${t.id}:mpm:${selectRev}`" class="mt-0.5 w-full rounded-md border-slate-300 py-1 text-xs" :value="t.paymentMethod" @change="onChangePayment(t.id, ($event.target as HTMLSelectElement).value)">
                <option v-if="!visiblePaymentNames.includes(t.paymentMethod)" :value="t.paymentMethod">{{ t.paymentMethod }} (숨김/외부)</option>
                <option v-for="p in visiblePaymentNames" :key="p" :value="p">{{ p }}</option>
              </select>
            </label>
            <label>구분
              <select :key="`${t.id}:mct:${selectRev}`" class="mt-0.5 w-full rounded-md border-slate-300 py-1 text-xs" :value="t.costType" @change="onChangeCostType(t.id, ($event.target as HTMLSelectElement).value)">
                <option v-for="ct in COST_TYPES" :key="ct" :value="ct">{{ ct }}</option>
              </select>
            </label>
            <label class="flex items-center gap-1.5">
              <input
                type="checkbox"
                class="exclude-check"
                :key="`${t.id}:mex:${selectRev}`"
                :checked="isExcluded(t)"
                :disabled="isIncomeCategory(t.category) || isNeutralCategory(t.category) || isCategoryExcluded(t)"
                @change="onToggleExcluded(t.id, ($event.target as HTMLInputElement).checked)"
              />
              지출 제외
            </label>
            <label v-if="localCurrency.showControl(t)" class="flex items-center gap-1.5">
              <input type="checkbox" :key="`${t.id}:mlc:${selectRev}`" :checked="isLocalCurrencyTx(t)" @change="onToggleLocalCurrency(t, ($event.target as HTMLInputElement).checked)" />
              지역화폐 사용
            </label>
            <span v-if="showMembers && memberOf(t)" class="truncate">올린 사람 {{ memberOf(t)!.name }}</span>
          </div>
          <div v-if="pendingCategory && pendingCategory.id === t.id" class="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-900">
            {{ pendingCategory.current }} → <b>{{ pendingCategory.value }}</b> · 어디까지 바꿀까요?
            <div class="mt-1.5 flex flex-wrap gap-1.5">
              <button type="button" class="btn-action btn-action-add" @click="applyPending('single')">이 거래만</button>
              <button type="button" class="btn-action btn-action-bulk" @click="applyPending('related')">관련 거래 {{ pendingCategory.relatedCount.toLocaleString('ko-KR') }}건 모두</button>
              <button type="button" class="btn-action" @click="cancelCategoryEdit">취소</button>
            </div>
          </div>
        </li>
        <li v-if="visible.length === 0" class="py-8 text-center text-slate-400 text-sm">표시할 거래가 없습니다.</li>
      </ul>
      <!-- 목록 보기에서는 머리글·행을 그리지 않고 합계 푸터만 쓴다 -->
      <table ref="tableEl" class="tx-table w-full text-sm" :style="listMode ? {} : { minWidth: tableMinWidthPx + 'px', '--tx-min-rest': tableMinRestPx + 'px' }">
        <!--
          컬럼 폭 고정 (table-layout: fixed).
          이 colgroup이 각 컬럼의 폭을 결정하므로, 셀 내용(내역 길이·카테고리 이름·금액 자릿수·
          배지 유무)이나 페이지 이동으로 데이터가 바뀌어도 컬럼 경계가 움직이지 않는다.
          폭을 조정할 일이 생기면 여기 한 곳만 고치면 된다.
          '내용'은 고정 폭이고, 남는 폭은 '카테고리'와 '결제수단'이 나눠 가진다.
        -->
        <colgroup v-if="!listMode">
          <col v-if="deleteMode" class="col-select" />
          <col v-if="showCol('date')" class="col-date" />
          <col class="col-desc" />
          <col v-if="showCol('category')" class="col-category" />
          <col v-if="showCol('paymentMethod')" class="col-payment" />
          <col v-if="showCol('member')" class="col-member" />
          <col v-if="showCol('costType')" class="col-costtype" />
          <col class="col-amount" />
          <col v-if="showCol('exclude')" class="col-exclude" />
        </colgroup>
        <thead v-if="!listMode" class="sticky top-0 z-10 bg-white">
          <tr class="text-left text-xs text-slate-500 uppercase border-b border-slate-200">
            <th v-if="deleteMode" class="py-2 pr-2 text-center align-middle">
              <input
                type="checkbox"
                class="delete-check"
                :checked="allPageSelected"
                :indeterminate="somePageSelected"
                :disabled="visible.length === 0"
                :title="`현재 페이지 ${visible.length}건 전체 선택`"
                aria-label="현재 페이지 전체 선택"
                @change="toggleDeleteSelectAll(($event.target as HTMLInputElement).checked)"
              />
            </th>
            <th v-if="showCol('date')" class="py-2 pr-3">
              <button
                type="button"
                :class="['sort-th', sortKey === 'date' ? 'sort-th-active' : '']"
                @click="setSort('date')"
                :title="sortKey === 'date' ? `날짜 ${sortDir === 'asc' ? '오름차순' : '내림차순'}` : '날짜로 정렬'"
              >
                날짜 <span class="sort-arrow">{{ sortIndicator('date') }}</span>
              </button>
            </th>
            <th class="py-2 pr-3">
              <button
                type="button"
                :class="['sort-th', sortKey === 'description' ? 'sort-th-active' : '']"
                @click="setSort('description')"
                title="내용(가나다)으로 정렬"
              >
                내용 <span class="sort-arrow">{{ sortIndicator('description') }}</span>
              </button>
            </th>
            <th v-if="showCol('category')" class="py-2 pr-3">
              <button
                type="button"
                :class="['sort-th', sortKey === 'category' ? 'sort-th-active' : '']"
                @click="setSort('category')"
                title="카테고리(가나다)로 정렬"
              >
                카테고리 <span class="sort-arrow">{{ sortIndicator('category') }}</span>
              </button>
            </th>
            <th v-if="showCol('paymentMethod')" class="py-2 pr-3">
              <button
                type="button"
                :class="['sort-th', sortKey === 'paymentMethod' ? 'sort-th-active' : '']"
                @click="setSort('paymentMethod')"
                title="결제수단(가나다)으로 정렬"
              >
                결제수단 <span class="sort-arrow">{{ sortIndicator('paymentMethod') }}</span>
              </button>
            </th>
            <th v-if="showCol('member')" class="py-2 pr-3 whitespace-nowrap" title="이 거래를 올리거나 입력한 구성원입니다 (실제 쓴 사람과 다를 수 있습니다)">올린 사람</th>
            <th v-if="showCol('costType')" class="py-2 pr-3">
              <button
                type="button"
                :class="['sort-th', sortKey === 'costType' ? 'sort-th-active' : '']"
                @click="setSort('costType')"
                title="고정비/변동비로 정렬"
              >
                구분 <span class="sort-arrow">{{ sortIndicator('costType') }}</span>
              </button>
            </th>
            <th class="py-2 pr-3 text-right">
              <button
                type="button"
                :class="['sort-th sort-th-right', sortKey === 'amount' ? 'sort-th-active' : '']"
                @click="setSort('amount')"
                :title="sortKey === 'amount' ? `금액 ${sortDir === 'asc' ? '오름차순' : '내림차순'} (부호 무시 — 환불·음수도 금액 크기로 정렬)` : '금액으로 정렬 (부호 무시)'"
              >
                <span class="sort-arrow">{{ sortIndicator('amount') }}</span> 금액
              </button>
            </th>
            <th v-if="showCol('exclude')" class="py-2 pr-3 text-center whitespace-nowrap align-middle">
              <!--
                헤더 전체가 하나의 클릭 영역이다 (label로 감쌌으므로 "지출 제외" 글자를 눌러도 동작).
                대상은 **현재 페이지의 지출 거래만**이다 — 다른 페이지의 행과 수입·이체·저축 행은 바뀌지 않는다 (togglableRows).
              -->
              <label
                :class="['exclude-all-label', togglableRows.length === 0 ? 'is-disabled' : '']"
                :title="togglableRows.length === 0
                  ? '전환할 수 있는 지출 거래가 없습니다. (수입 거래는 항상 제외 상태입니다)'
                  : `현재 페이지의 지출 거래 ${togglableRows.length.toLocaleString('ko-KR')}건을 ${allPageExcluded ? '지출 계산에 다시 포함' : '지출 계산에서 제외'}합니다. (수입 거래와 다른 페이지의 거래는 바뀌지 않습니다)`"
              >
                <span class="exclude-all-text">지출 제외</span>
                <input
                  type="checkbox"
                  class="exclude-check exclude-check-all"
                  :key="`exall:${selectRev}`"
                  :checked="allPageExcluded"
                  :indeterminate="somePageExcluded"
                  :disabled="togglableRows.length === 0"
                  :aria-label="`현재 페이지 지출 거래 ${togglableRows.length}건 지출 계산 제외`"
                  @change="onToggleExcludeAll(($event.target as HTMLInputElement).checked)"
                />
              </label>
            </th>
          </tr>
        </thead>
        <tbody v-if="!listMode">
          <template v-for="t in visible" :key="t.id">
          <tr :data-tx-id="t.id" :class="[
            'border-b border-slate-100 hover:bg-slate-50/60',
            focusedTxId === t.id ? 'tx-focused' : '',
            isUserExcluded(t) ? 'tx-excluded' : '',
            isNegativeAmount(t) ? 'tx-canceled' : '',
            isLocalCurrencyTx(t) ? 'tx-lc' : '',
            isRefundCategory(t) ? 'tx-refund' : '',
            !isNegativeAmount(t) && isIncomeCategory(t.category) ? 'tx-income' : ''
          ]">
            <td v-if="deleteMode" class="py-2 pr-2 text-center">
              <input
                type="checkbox"
                class="delete-check"
                :checked="selectedForDelete.has(t.id)"
                :aria-label="`${t.description} 선택`"
                @change="toggleDeleteSelection(t.id, ($event.target as HTMLInputElement).checked)"
              />
            </td>
            <td v-if="showCol('date')" class="py-2 pr-3 tabular-nums text-slate-600 whitespace-nowrap">{{ formatDate(t.date) }}</td>
            <!--
              내용 셀: [배지들] + [내용 텍스트]
              배지는 서로 독립적인 v-if 라서 "수입"과 "제외"가 동시에 표시된다.
              (예전에는 v-else-if 여서 제외된 수입 거래는 '수입' 배지가 가려졌다)
              배지 묶음은 절대 줄어들지 않고(flex:0 0 auto), 내용 텍스트만 말줄임 처리된다.
            -->
            <td class="py-2 pr-3 text-slate-900">
              <div class="desc-cell">
                <span class="desc-badges">
                  <span
                    v-if="isIncomeCategory(t.category) && t.autoExcludedIncome"
                    class="tx-badge tx-badge-excluded"
                    title="환불 거래라 수입 합계에서 자동 제외되었습니다"
                  >제외</span>
                  <!-- 수입 / 지출 — 카테고리 유형 -->
                  <span
                    v-if="isIncomeCategory(t.category)"
                    class="tx-badge tx-badge-income"
                    title="수입 카테고리입니다 — 지출 합계가 아니라 수입으로 집계됩니다"
                  >수입</span>
                  <span
                    v-else-if="isTransferCategory(t.category)"
                    class="tx-badge tx-badge-transfer"
                    title="계좌이체입니다 — 내 통장 간 이동이라 수입·지출 어느 합계에도 반영되지 않습니다"
                  >이체</span>
                  <span
                    v-else-if="isSavingsWithdrawal(t)"
                    class="tx-badge tx-badge-withdraw"
                    :title="`저축 인출입니다 — '${t.category}' 저축 합계에서 이 금액을 뺍니다 (수입·지출 합계에는 반영되지 않습니다)`"
                  >인출</span>
                  <span
                    v-else-if="isSavingsCategory(t.category)"
                    class="tx-badge tx-badge-savings"
                    title="저축 카테고리입니다 — 수입·지출 어느 합계에도 반영되지 않습니다"
                  >저축</span>
                  <span
                    v-else-if="isChargeCategory(t.category)"
                    class="tx-badge tx-badge-charge"
                    title="충전 카테고리입니다 — 수입·지출 어느 합계에도 반영되지 않습니다"
                  >충전</span>
                  <span
                    v-else
                    class="tx-badge tx-badge-expense"
                    title="지출 카테고리입니다 — 지출 합계에 반영됩니다"
                  >지출</span>

                  <!-- 환불 — 현재 카테고리가 '환불'인 거래에만 붙는다 (짝이 맞은 원래 결제 행은 카테고리가 그대로라 붙지 않는다) -->
                  <span
                    v-if="isRefundCategory(t)"
                    class="tx-badge tx-badge-canceled"
                    title="카테고리가 '환불'인 거래입니다 — 지출 합계·차트·집계에서 제외됩니다"
                  >환불</span>

                  <!-- 지출 계산 제외 — 위 배지들과 별개로 함께 표시된다 -->
                  <span
                    v-if="isUserExcluded(t)"
                    class="tx-badge tx-badge-excluded"
                    title="지출 계산에서 제외된 거래입니다 (목록에는 그대로 남습니다)"
                  >제외</span>

                  <!-- 직접 입력한 환불이 연결된 원래 결제 — 합계에는 뺀 금액이 들어간다 -->
                  <span
                    v-if="refundedOf(t.id) > 0"
                    class="tx-badge tx-badge-canceled"
                    :title="`환불 ${formatKRW(refundedOf(t.id))} — 지출 합계에는 ${formatKRW(Math.max(0, t.amount - refundedOf(t.id)))}만 들어갑니다`"
                  >{{ refundedOf(t.id) >= t.amount ? '환불됨' : '일부 환불' }}</span>

                  <!-- 지역화폐 사용 — 카드 소비가 아니라 선불 자산에서 쓴 돈 (원본 카드 거래는 그대로) -->
                  <span
                    v-if="isLocalCurrencyTx(t)"
                    class="tx-badge tx-badge-lc"
                    :title="`${localCurrency.currentOf(t)?.name ?? '지역화폐'}에서 쓴 돈입니다 — 카드 실적·결제수단 집계에서는 빠지고, 지출 통계에는 한 번만 반영됩니다`"
                  >{{ localCurrency.currentOf(t)?.name ?? '지역화폐' }}</span>
                </span>
                <span class="desc-text" :title="t.description">{{ t.description }}</span>
                <TxMetaButton :id="t.id" @open="openMeta(t)" />
              </div>
            </td>

            <!-- 카테고리: 인라인 select (chip 스타일) — 숨김 항목은 옵션에서 제외하되 현재값은 보존 -->
            <td v-if="showCol('category')" class="py-2 pr-3">
              <button v-if="validParts(t)" type="button" class="split-cell" :title="splitTitle(t)" @click="openMeta(t)">나눔 · {{ splitLabel(t) }}</button>
              <select
                v-else
                :key="`${t.id}:${categoryOptionValue(t)}:${selectRev}`"
                :class="[
                  'cell-select bg-slate-100 text-slate-700',
                  pendingCategory && pendingCategory.field === 'category' && pendingCategory.id === t.id ? 'cell-select-pending' : ''
                ]"
                :value="pendingCategory && pendingCategory.field === 'category' && pendingCategory.id === t.id ? pendingCategory.value : categoryOptionValue(t)"
                @change="onChangeCategory(t.id, ($event.target as HTMLSelectElement).value)"
              >
                <option v-if="!visibleCategoryNames.includes(t.category)" :value="categoryOptionValue(t)">
                  {{ catLabel(t.category) }}{{ isSavingsWithdrawal(t) ? ' 인출' : '' }} (숨김/외부)
                </option>
                <optgroup label="지출">
                  <option v-for="c in visibleExpenseCategoryNames" :key="`e-${c}`" :value="c">{{ catLabel(c) }}</option>
                </optgroup>
                <optgroup v-if="visibleIncomeCategoryNames.length > 0" label="수입">
                  <option v-for="c in visibleIncomeCategoryNames" :key="`i-${c}`" :value="c">{{ catLabel(c) }}</option>
                </optgroup>
                <optgroup v-if="visibleTransferCategoryNames.length > 0" label="이체">
                  <option v-for="c in visibleTransferCategoryNames" :key="`t-${c}`" :value="c">{{ catLabel(c) }}</option>
                </optgroup>
                <optgroup v-if="visibleSavingsCategoryNames.length > 0" label="저축">
                  <option v-for="c in visibleSavingsCategoryNames" :key="`s-${c}`" :value="c">{{ catLabel(c) }}</option>
                </optgroup>
                <!-- 저축 인출: 같은 저축 카테고리를 한 번 더 보여 준다 — 고르면 이 거래 1건이 그 카테고리의 저축 합계에서 빠진다 -->
                <optgroup v-if="visibleSavingsCategoryNames.length > 0" label="저축 인출">
                  <option v-for="c in visibleSavingsCategoryNames" :key="`w-${c}`" :value="withdrawOptionValue(c)">{{ c }} 인출</option>
                </optgroup>
                <optgroup v-if="visibleChargeCategoryNames.length > 0" label="충전">
                  <option v-for="c in visibleChargeCategoryNames" :key="`c-${c}`" :value="c">{{ catLabel(c) }}</option>
                </optgroup>
              </select>
            </td>

            <!-- 결제수단: 인라인 select -->
            <td v-if="showCol('paymentMethod')" class="py-2 pr-3">
              <!-- :key에 selectRev를 섞는다 — 변경이 실패하면 selectRev++로 select를 다시 만들어 고른 값이 화면에 남지 않게 (카테고리·구분과 같은 방식) -->
              <select
                :key="`${t.id}:pm:${selectRev}`"
                class="cell-select bg-white text-slate-700"
                :value="t.paymentMethod"
                @change="onChangePayment(t.id, ($event.target as HTMLSelectElement).value)"
              >
                <option v-if="!visiblePaymentNames.includes(t.paymentMethod)" :value="t.paymentMethod">
                  {{ t.paymentMethod }} (숨김/외부)
                </option>
                <option v-for="p in visiblePaymentNames" :key="p" :value="p">{{ p }}</option>
              </select>
              <!-- 지역화폐 사용: 활성 지역화폐에 연결된 카드의 지출 거래에만 나타난다. 연결이 여럿이면 선택 목록을 준다. -->
              <div v-if="localCurrency.showControl(t)" class="lc-cell">
                <label class="lc-check" :title="isLocalCurrencyTx(t) ? '지역화폐 사용 해제 — 카드 소비로 되돌립니다' : '이 거래를 지역화폐로 결제한 것으로 표시 — 카드 소비에서 분리하고 잔액을 차감합니다'">
                  <input
                    type="checkbox"
                    :key="`${t.id}:lc:${selectRev}`"
                    :checked="isLocalCurrencyTx(t)"
                    :aria-label="`${t.description} 지역화폐 사용`"
                    @change="onToggleLocalCurrency(t, ($event.target as HTMLInputElement).checked)"
                  />
                  <span>지역화폐 사용</span>
                </label>
                <select
                  v-if="lcOptions(t).length > 1"
                  class="lc-select"
                  :key="`${t.id}:lcs:${selectRev}`"
                  :value="lcSelectedId(t)"
                  :aria-label="`${t.description} 지역화폐 선택`"
                  @change="onPickLocalCurrency(t, ($event.target as HTMLSelectElement).value)"
                >
                  <option v-for="o in lcOptions(t)" :key="o.id" :value="o.id">{{ o.name }}</option>
                </select>
                <span v-else-if="lcOptions(t)[0]" class="lc-name">{{ lcOptions(t)[0]!.name }}</span>
              </div>
            </td>

            <!-- 올린 사람: 표시 전용 -->
            <td v-if="showCol('member')" class="py-2 pr-3 text-slate-600">
              <span v-if="memberOf(t)" class="member-cell" :title="memberOf(t)!.name">
                <span class="member-dot" :style="{ background: memberOf(t)!.color }" />
                <span class="truncate">{{ memberOf(t)!.name }}</span>
              </span>
            </td>

            <!-- 구분: 인라인 select (고정비/변동비 색상 유지) -->
            <td v-if="showCol('costType')" class="py-2 pr-3">
              <select
                :class="[
                  'cell-select',
                  t.costType === '고정비' ? 'bg-brand-50 text-brand-700' : 'bg-amber-50 text-amber-700',
                  pendingCategory && pendingCategory.field === 'costType' && pendingCategory.id === t.id ? 'cell-select-pending' : ''
                ]"
                :key="`${t.id}:ct:${selectRev}`"
                :value="pendingCategory && pendingCategory.field === 'costType' && pendingCategory.id === t.id ? pendingCategory.value : t.costType"
                @change="onChangeCostType(t.id, ($event.target as HTMLSelectElement).value)"
              >
                <option v-for="ct in COST_TYPES" :key="ct" :value="ct">{{ ct }}</option>
              </select>
            </td>

            <td class="py-2 pr-3 text-right tabular-nums font-medium text-slate-900 whitespace-nowrap">
              <!-- 취소 거래는 원본 금액(음수)을 그대로 보여준다 -->
              <span v-if="isNegativeAmount(t)" :title="isRefundCategory(t) ? '환불 — 원본 금액(음수)' : '원본 금액(음수)'">-{{ formatKRW(t.amount) }}</span>
              <span v-else>{{ formatKRW(t.amount) }}</span>
            </td>

            <!-- 지출 계산 제외 — 항상 이 거래 1건에만 적용된다 -->
            <td v-if="showCol('exclude')" class="py-2 pr-3 text-center">
              <input
                type="checkbox"
                class="exclude-check"
                :key="`${t.id}:ex:${selectRev}`"
                :checked="isExcluded(t)"
                :disabled="isIncomeCategory(t.category) || isNeutralCategory(t.category) || isCategoryExcluded(t)"
                :aria-label="`${t.description} 지출 계산에서 제외`"
                :title="isIncomeCategory(t.category)
                  ? '수입 거래는 항상 지출 계산에서 제외됩니다 (해제할 수 없습니다)'
                  : isNeutralCategory(t.category)
                    ? '이체·저축·충전은 지출 계산에 포함되지 않습니다'
                    : isCategoryExcluded(t)
                      ? '카테고리 설정(지출제외)으로 제외됩니다 — 설정에서 해제할 수 있습니다'
                      : (isExcluded(t) ? '지출 계산에 다시 포함하기' : '이 거래만 지출 계산에서 제외하기')"
                @change="onToggleExcluded(t.id, ($event.target as HTMLInputElement).checked)"
              />
            </td>
          </tr>

          <!--
            카테고리 변경 범위 선택 — 변경한 행 바로 아래에 붙는다.
            (모달 대신 인라인 행이라 기존 테이블 레이아웃/스타일을 그대로 유지)
          -->
          <tr v-if="pendingCategory && pendingCategory.id === t.id" class="scope-row">
            <td :colspan="columnCount" class="py-2.5 px-3">
              <div class="flex items-start sm:items-center justify-between gap-3 flex-wrap">
                <p class="text-xs text-amber-900 min-w-0">
                  <b class="font-semibold">{{ pendingCategory.description }}</b> 의 {{ pendingCategory.field === 'costType' ? '구분을' : '카테고리를' }}
                  <span class="scope-tag scope-tag-from">{{ pendingCategory.current }}</span>
                  <span class="text-amber-600">→</span>
                  <span class="scope-tag scope-tag-to">{{ pendingCategory.value }}</span>
                  (으)로 변경합니다. 적용 범위를 선택해 주세요.
                  <span class="block mt-1 text-[11px] text-amber-800/80">
                    관련 거래 {{ pendingCategory.relatedCount.toLocaleString('ko-KR') }}건 중
                    이 목록에 보이는 거래 {{ pendingCategory.onScreenCount.toLocaleString('ko-KR') }}건<template v-if="pendingCategory.relatedCount > pendingCategory.onScreenCount">
                    · 다른 기간·필터 밖 {{ (pendingCategory.relatedCount - pendingCategory.onScreenCount).toLocaleString('ko-KR') }}건</template>
                    <template v-if="pendingCategory.protectedCount > 0"> · 환불·저축 인출 {{ pendingCategory.protectedCount.toLocaleString('ko-KR') }}건은 바꾸지 않습니다</template>
                    <template v-if="pendingCategory.otherOwnerCount > 0"> · 다른 가족의 {{ pendingCategory.otherOwnerCount.toLocaleString('ko-KR') }}건은 바꾸지 않습니다</template>
                  </span>
                </p>
                <div class="flex items-center gap-2 flex-shrink-0 flex-wrap">
                  <button
                    type="button"
                    class="btn-action btn-action-add"
                    title="선택한 거래 1건만 변경합니다. 같은 내용의 다른 거래는 그대로 둡니다."
                    @click="applyPending('single')"
                  >
                    이 거래만 변경
                  </button>
                  <button
                    type="button"
                    class="btn-action btn-action-bulk"
                    :title="`내용이 '${pendingCategory.description}' 인 이 가족의 거래 ${pendingCategory.relatedCount}건을 모두 변경합니다 (환불·저축 인출 제외).`"
                    @click="applyPending('related')"
                  >
                    관련 거래 {{ pendingCategory.relatedCount.toLocaleString('ko-KR') }}건 모두 변경
                  </button>
                  <button type="button" class="btn-action" @click="cancelCategoryEdit">취소</button>
                </div>
              </div>
            </td>
          </tr>
          </template>

          <tr v-if="visible.length === 0">
            <td :colspan="columnCount" class="py-8 text-center text-slate-400 text-sm">
              표시할 거래가 없습니다.
            </td>
          </tr>
        </tbody>

        <!--
          합계 푸터 — 현재 페이지가 아니라 **조회 결과 전체**의 합이다.
          집계 규칙은 useExpenses의 filtered / incomeFiltered와 동일하므로
          필터를 대시보드와 같게 맞추면 KPI 카드의 숫자와 일치한다.
        -->
        <tfoot v-if="total > 0" class="tx-foot">
          <tr>
            <td :colspan="columnCount" class="py-2.5 px-2">
              <div class="foot-scope mb-2">조회 결과 {{ total.toLocaleString('ko-KR') }}건 합계</div>
              <div class="foot-grid">
                <TxSummaryPop block pickable placement="top" :items="footItems.expense" title="지출" @pick="focusTx">
                  <div class="foot-tile bg-orange-50 text-orange-900 cursor-help" title="조회된 '지출 카테고리' 거래의 금액 합산 (지출 제외 항목·환불 상계분은 빠짐 · 음수 금액은 지출로 반영)">
                    <span>지출 · {{ footerTotals.expenseCount.toLocaleString('ko-KR') }}건</span>
                    <b>{{ formatKRW(footerTotals.expense) }}</b>
                  </div>
                </TxSummaryPop>
                <TxSummaryPop v-if="footerTotals.incomeCount > 0" block pickable placement="top" :items="footItems.income" title="수입" @pick="focusTx">
                  <div class="foot-tile bg-blue-50 text-blue-900 cursor-help" title="조회된 모든 '수입 카테고리' 거래 합계">
                    <span>수입 · {{ footerTotals.incomeCount.toLocaleString('ko-KR') }}건</span>
                    <b>{{ formatKRW(footerTotals.income) }}</b>
                  </div>
                </TxSummaryPop>
                <div v-if="footerTotals.incomeCount > 0" class="foot-tile bg-[#101826] text-slate-300" title="수입 − 지출">
                  <span>순액</span>
                  <b :class="footerTotals.net < 0 ? 'text-orange-300' : 'text-emerald-300'">{{ footerTotals.net < 0 ? '-' : '' }}{{ formatKRW(Math.abs(footerTotals.net)) }}</b>
                </div>
                <TxSummaryPop v-if="footerTotals.exCount > 0" block pickable placement="top" :items="footItems.excluded" title="제외" @pick="focusTx">
                  <div class="foot-tile bg-amber-50 text-amber-900 cursor-help">
                    <span>제외 · {{ footerTotals.exCount.toLocaleString('ko-KR') }}건</span>
                    <b>{{ formatKRW(footerTotals.excluded) }}</b>
                  </div>
                </TxSummaryPop>
                <TxSummaryPop v-if="footerTotals.offsetCount > 0" block pickable placement="top" :items="footItems.offset" title="환불 상계분" @pick="focusTx">
                  <div class="foot-tile bg-violet-50 text-violet-900 cursor-help" title="환불과 짝이 맞은 원래 결제·환불 입금 — 서로 지워지므로 지출 합계에서 뺀 금액">
                    <span>환불 상계분 · {{ footerTotals.offsetCount.toLocaleString('ko-KR') }}건</span>
                    <b>−{{ formatKRW(footerTotals.offset) }}</b>
                  </div>
                </TxSummaryPop>
              </div>
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
    <!-- 페이지네이션 컨트롤 -->
    <div v-if="total > 0" class="mt-3 flex items-center justify-between flex-wrap gap-2 text-xs">
      <div class="text-slate-500 tabular-nums">
        {{ (startIdx + 1).toLocaleString('ko-KR') }}–{{ endIdx.toLocaleString('ko-KR') }}
        <span class="text-slate-400">/ 총 {{ total.toLocaleString('ko-KR') }}건</span>
      </div>
      <div class="flex items-center gap-1">
        <button type="button" class="page-btn" :disabled="page === 1" @click="goFirst" title="처음">«</button>
        <button type="button" class="page-btn" :disabled="page === 1" @click="goPrev" title="이전">‹</button>

        <button
          v-for="p in pageWindow"
          :key="p"
          type="button"
          :class="['page-btn', p === page ? 'page-btn-active' : '']"
          @click="goPage(p)"
        >{{ p }}</button>

        <button type="button" class="page-btn" :disabled="page === pageCount" @click="goNext" title="다음">›</button>
        <button type="button" class="page-btn" :disabled="page === pageCount" @click="goLast" title="마지막">»</button>

        <span class="ml-2 text-slate-400 tabular-nums">{{ page }} / {{ pageCount }}</span>

        <!-- 페이지 번호 직접 입력: 모바일에선 숨김 (페이지 버튼만으로 충분, 공간 절약) -->
        <input
          type="number"
          min="1"
          :max="pageCount"
          :value="page"
          @change="onPageInput"
          @keydown.enter="onPageInput"
          class="hidden sm:inline-block ml-2 w-16 rounded-md border-slate-300 text-xs text-center tabular-nums"
          title="페이지 번호로 이동"
        />
      </div>
    </div>
    <TxDetailDrawer
      v-if="metaTarget"
      v-model="metaOpen"
      :tx-id="metaTarget.id"
      :title="metaTarget.description"
      :subtitle="`${formatDate(metaTarget.date)} · ${metaTarget.category} · ${Number(metaTarget.amount).toLocaleString('ko-KR')}원`"
      :note="metaTarget.note"
      note-editable
      note-saved-message="메모를 반영했습니다 (거래내역에서 저장 필요)"
      :core="metaCore"
      :save-core="saveMetaCore"
      @save-note="saveMetaNote"
    />
  </section>
</template>

<style scoped>
/* 거래 검색 인풋 */
.search-input {
  width: 100%;
  padding: 7px 30px 7px 32px;
  border: 1px solid rgb(203 213 225);
  border-radius: 8px;
  font-size: 12.5px;
  color: rgb(15 23 42);
  background: #fff;
  transition: border-color 0.12s ease, box-shadow 0.12s ease;
}
.search-input::placeholder { color: rgb(148 163 184); }
.search-input:focus {
  outline: none;
  border-color: rgb(37 99 235);
  box-shadow: 0 0 0 2px rgb(199 210 254);
}
.search-icon {
  position: absolute;
  left: 10px;
  top: 50%;
  transform: translateY(-50%);
  color: rgb(148 163 184);
  pointer-events: none;
}
.search-clear {
  position: absolute;
  right: 6px;
  top: 50%;
  transform: translateY(-50%);
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: rgb(241 245 249);
  color: rgb(71 85 105);
  border: none;
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
  display: grid;
  place-items: center;
}
.search-clear:hover {
  background: rgb(226 232 240);
  color: rgb(15 23 42);
}

/* 정렬 가능한 컬럼 헤더 버튼 */
.sort-th {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  margin: -2px -6px;
  border-radius: 4px;
  background: transparent;
  border: none;
  color: inherit;
  font-size: inherit;
  font-weight: inherit;
  text-transform: inherit;
  letter-spacing: inherit;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}
.sort-th:hover {
  background: rgb(241 245 249);
  color: rgb(15 23 42);
}
.sort-th-right { float: right; }
.sort-th-active {
  color: rgb(37 99 235);
  font-weight: 600;
}
.sort-arrow {
  font-size: 11px;
  opacity: 0.7;
}
.sort-th-active .sort-arrow { opacity: 1; }

/* ─── 도구 버튼 (필터 / 컬럼) ─── */
.tool-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 10px;
  border: 1px solid rgb(203 213 225);
  border-radius: 8px;
  background: #fff;
  color: rgb(71 85 105);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.12s ease;
}
.tool-btn:hover { border-color: rgb(148 163 184); color: rgb(15 23 42); }
.tool-btn-on {
  border-color: rgb(37 99 235);
  color: rgb(37 99 235);
  background: rgb(239 246 255);
}
.tool-badge {
  display: inline-block;
  min-width: 16px;
  padding: 0 4px;
  border-radius: 9999px;
  background: rgb(37 99 235);
  color: #fff;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  text-align: center;
}
.tool-caret { font-size: 9px; opacity: 0.6; }

/* 컬럼 토글 메뉴 */
.col-menu {
  position: absolute;
  right: 0;
  top: calc(100% + 4px);
  z-index: 30;
  min-width: 160px;
  padding: 8px;
  border: 1px solid rgb(226 232 240);
  border-radius: 10px;
  background: #fff;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.12);
}
.col-menu-title {
  font-size: 10.5px;
  font-weight: 600;
  color: rgb(100 116 139);
  text-transform: uppercase;
  letter-spacing: 0.03em;
  margin-bottom: 6px;
}
.col-menu-item {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 4px 4px;
  border-radius: 6px;
  font-size: 12px;
  color: rgb(51 65 85);
  cursor: pointer;
}
.col-menu-item:hover { background: rgb(248 250 252); }
.col-menu-note {
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid rgb(241 245 249);
  font-size: 10.5px;
  color: rgb(148 163 184);
}
.col-menu-reset {
  margin-top: 4px;
  width: 100%;
  padding: 4px;
  border: none;
  border-radius: 6px;
  background: rgb(241 245 249);
  color: rgb(71 85 105);
  font-size: 11px;
  cursor: pointer;
}
.col-menu-reset:hover { background: rgb(226 232 240); color: rgb(15 23 42); }
.col-menu-sec {
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid rgb(241 245 249);
}
.col-menu-seg { display: flex; gap: 4px; }
.col-menu-seg button {
  flex: 1;
  padding: 4px 0;
  border: 1px solid rgb(203 213 225);
  border-radius: 6px;
  background: #fff;
  color: rgb(71 85 105);
  font-size: 11px;
}
.col-menu-seg button.on { background: rgb(15 23 42); border-color: rgb(15 23 42); color: #fff; }

/* ─── 고급 필터 패널 ─── */
.adv-panel {
  margin-bottom: 12px;
  padding: 12px;
  border: 1px solid rgb(226 232 240);
  border-radius: 10px;
  background: rgb(248 250 252);
}
.adv-grid {
  display: grid;
  gap: 12px;
  grid-template-columns: 1fr;
}
@media (min-width: 768px) {
  .adv-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
.adv-field { min-width: 0; }
.adv-label {
  display: block;
  margin-bottom: 4px;
  font-size: 11px;
  font-weight: 600;
  color: rgb(71 85 105);
}
.adv-label-sub { font-weight: 400; color: rgb(148 163 184); }
.adv-row { display: flex; align-items: center; gap: 6px; }
.adv-input {
  min-width: 0;
  flex: 1 1 0;
  padding: 5px 8px;
  border: 1px solid rgb(203 213 225);
  border-radius: 7px;
  font-size: 12px;
  color: rgb(15 23 42);
  background: #fff;
}
.adv-input:focus {
  outline: none;
  border-color: rgb(37 99 235);
  box-shadow: 0 0 0 2px rgb(199 210 254);
}
.adv-tilde { color: rgb(148 163 184); font-size: 12px; flex: 0 0 auto; }
.adv-hint { margin-top: 3px; font-size: 10.5px; color: rgb(148 163 184); }
.adv-error {
  margin-top: 8px;
  padding: 5px 9px;
  border-radius: 7px;
  background: rgb(254 242 242);
  color: rgb(185 28 28);
  font-size: 11.5px;
}
.adv-foot {
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid rgb(226 232 240);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.adv-foot button:disabled { opacity: 0.4; cursor: default; text-decoration: none; }

/* ─── 합계 푸터 ─── */
/*
 * sticky는 <tfoot>가 아니라 <td>에 건다 — 브라우저마다 tfoot 자체의 sticky 지원이
 * 갈려서, 셀에 걸어야 .tx-card-body 스크롤 중에도 합계가 바닥에 붙어 있는다.
 */
.tx-foot td {
  background: #fff;
  border-top: 2px solid rgb(226 232 240);
}
.foot-scope {
  color: rgb(100 116 139);
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
}
.foot-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 10px;
}
.foot-tile {
  display: flex;
  flex-direction: column;
  gap: 2px;
  border-radius: 14px;
  padding: 12px 16px;
}
.foot-tile span { font-size: 12px; }
.foot-tile b { font-size: 18px; font-weight: 700; font-variant-numeric: tabular-nums; }
.tx-pill {
  display: inline-block;
  font-size: 12.5px;
  font-weight: 700;
  padding: 3px 12px;
  border-radius: 9999px;
  white-space: nowrap;
}

/* 카테고리 칩 필터 */
.member-cell { display: flex; align-items: center; gap: 5px; min-width: 0; font-size: 12px; }
.member-dot { display: inline-block; flex: 0 0 auto; width: 8px; height: 8px; border-radius: 9999px; }
.cat-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 9px;
  border: 1px solid rgb(226 232 240);
  border-radius: 9999px;
  background: #fff;
  color: rgb(71 85 105);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.12s ease;
}
.cat-chip:hover {
  background: rgb(248 250 252);
  border-color: rgb(148 163 184);
  color: rgb(15 23 42);
}
.cat-chip-active,
.cat-chip-active:hover {
  background: rgb(15 23 42);
  border-color: rgb(15 23 42);
  color: #fff;
}
/* 유형별 칩 색 — 대시보드 수입(blue)·지출(rose)·저축(teal) 구성 패널과 같은 계열 */
.cat-chip-in { background: rgb(239 246 255); border-color: rgb(219 234 254); color: rgb(30 58 138); }
.cat-chip-in:hover { background: rgb(219 234 254); border-color: rgb(147 197 253); color: rgb(30 58 138); }
.cat-chip-in .cat-chip-count { background: rgb(219 234 254); color: rgb(29 78 216); }
.cat-chip-in.cat-chip-active,
.cat-chip-in.cat-chip-active:hover { background: rgb(59 130 246); border-color: rgb(59 130 246); color: #fff; }

.cat-chip-out { background: rgb(255 241 242); border-color: rgb(255 228 230); color: rgb(136 19 55); }
.cat-chip-out:hover { background: rgb(255 228 230); border-color: rgb(253 164 175); color: rgb(136 19 55); }
.cat-chip-out .cat-chip-count { background: rgb(255 228 230); color: rgb(190 18 60); }
.cat-chip-out.cat-chip-active,
.cat-chip-out.cat-chip-active:hover { background: rgb(244 63 94); border-color: rgb(244 63 94); color: #fff; }

.cat-chip-sav { background: rgb(240 253 250); border-color: rgb(204 251 241); color: rgb(19 78 74); }
.cat-chip-sav:hover { background: rgb(204 251 241); border-color: rgb(94 234 212); color: rgb(19 78 74); }
.cat-chip-sav .cat-chip-count { background: rgb(204 251 241); color: rgb(15 118 110); }
.cat-chip-sav.cat-chip-active,
.cat-chip-sav.cat-chip-active:hover { background: rgb(13 148 136); border-color: rgb(13 148 136); color: #fff; }

.cat-chip-count {
  display: inline-block;
  min-width: 18px;
  padding: 0 5px;
  border-radius: 9999px;
  background: rgb(226 232 240);
  color: rgb(71 85 105);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  text-align: center;
}
.cat-chip-active .cat-chip-count {
  background: rgba(255, 255, 255, 0.2);
  color: #fff;
}

/* 토스트 페이드 (다른 페이지의 토스트와 동일) */
.fade-enter-active, .fade-leave-active { transition: opacity 0.2s ease; }
.fade-enter-from, .fade-leave-to { opacity: 0; }

/* ─────────────────────────────────────────
 * 컬럼 폭 고정
 *
 * table-layout: fixed 이면 브라우저가 셀 내용을 재지 않고 colgroup 폭만 본다.
 * 그래서 카테고리를 '식비'에서 '여행/숙박'으로 바꾸거나, 긴 가맹점명이 들어오거나,
 * 금액 자릿수가 달라지거나, 다음 페이지로 넘어가도 컬럼이 밀리지 않는다.
 * ───────────────────────────────────────── */
.tx-table {
  table-layout: fixed;
}
.col-select   { width: 40px; }   /* 삭제 모드에서만 렌더된다 */
.col-date     { width: 88px; }
.col-desc     { width: 360px; }  /* 상한 있음 — 넓은 화면에서 내용만 계속 늘어나지 않게 */
.col-member   { width: 96px; }
.col-costtype { width: 88px; }
.col-amount   { width: 124px; }
.col-exclude  { width: 80px; }
/*
 * 남는 폭은 이 둘이 균등하게 나눠 가진다 (fixed 레이아웃의 auto 컬럼 동작).
 * 덕분에 표가 카드 폭을 꽉 채우고 '지출 제외' 컬럼도 항상 오른쪽 끝에 붙는다.
 * 고정분 합 740px + 이 둘의 최소치를 감안해 표 min-width를 980px로 둔다.
 */
.col-category { width: auto; }
.col-payment  { width: auto; }

/* 미저장 변경 배지 — 화면 값과 저장된 값이 다르다는 신호 */
.tx-unsaved {
  display: inline-block;
  padding: 1px 7px;
  border-radius: 9999px;
  background: rgb(254 243 199);
  color: rgb(146 64 14);
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}
/* 미저장 변경이 있을 때 저장 버튼을 눈에 띄게 */
.btn-action-save-dirty {
  box-shadow: 0 0 0 2px rgb(253 230 138);
}

/* 나눈 거래의 카테고리 칸 — 누르면 상세에서 고친다 */
.split-cell {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 2px 10px;
  border-radius: 9999px;
  background: rgb(239 246 255);
  color: rgb(29 78 216);
  font-size: 12px;
  font-weight: 600;
}

/* 선택 모드 도구줄 */
.bulk-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
  padding: 8px 12px;
  border-radius: 10px;
  background: rgb(239 246 255);
}
.bulk-bar:disabled > :not(:first-child) { opacity: 0.5; }
.bulk-ctl {
  height: 34px;
  border-radius: 6px;
  border-color: rgb(203 213 225);
  font-size: 13px;
  max-width: 11rem;
}

/* 삭제 선택 체크박스 */
.delete-check {
  width: 15px;
  height: 15px;
  margin: 0;
  cursor: pointer;
  accent-color: rgb(225 29 72);
}
.delete-check:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
/* 액션 버튼 (저장/추가) */
.btn-action {
  padding: 0.375rem 0.75rem;
  border-radius: 6px;
  border: 1px solid rgb(203 213 225);
  background: #fff;
  color: rgb(71 85 105);
  font-size: 0.8125rem;
  font-weight: 500;
  cursor: pointer;
}
.btn-action:hover:not(:disabled) {
  background: rgb(248 250 252);
}
.btn-action:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.btn-action-save {
  background: rgb(15 23 42);
  border-color: rgb(15 23 42);
  color: #fff;
}
.btn-action-save:hover:not(:disabled) {
  background: rgb(30 41 59);
  border-color: rgb(30 41 59);
}
.btn-action-export {
  background: rgb(240 253 250);
  border-color: rgb(153 246 228);
  color: rgb(15 118 110);
}
.btn-action-export:hover:not(:disabled) {
  background: rgb(204 251 241);
}
.btn-action-add {
  background: rgb(239 246 255);
  border-color: rgb(191 219 254);
  color: rgb(29 78 216);
}
.btn-action-add:hover:not(:disabled) {
  background: rgb(219 234 254);
}

/* 삭제 모드 버튼 — .btn-action 뒤에 와야 기본 배경/글자색을 덮어쓴다 */
.btn-action-delete-confirm {
  background: rgb(225 29 72);
  border-color: rgb(225 29 72);
  color: #fff;
}
.btn-action-delete-confirm:hover:not(:disabled) {
  background: rgb(190 18 60);
  border-color: rgb(190 18 60);
}
.btn-action-delete-confirm:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

/* 일괄 변경 버튼 — 파급 범위가 크므로 단건 버튼과 확실히 구분되는 색을 쓴다 */
.btn-action-bulk {
  background: rgb(255 251 235);
  border-color: rgb(252 211 77);
  color: rgb(146 64 14);
}
.btn-action-bulk:hover:not(:disabled) {
  background: rgb(254 243 199);
  border-color: rgb(245 158 11);
}

/* ─────────────────────────────────────────
 * 카테고리 변경 범위 선택 행
 * ───────────────────────────────────────── */
.scope-row {
  background: rgb(255 251 235);
  border-bottom: 1px solid rgb(253 230 138);
}
.scope-tag {
  display: inline-block;
  padding: 1px 6px;
  margin: 0 2px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 600;
  vertical-align: middle;
}
.scope-tag-from {
  background: rgb(241 245 249);
  color: rgb(71 85 105);
  text-decoration: line-through;
}
.scope-tag-to {
  background: rgb(37 99 235);
  color: #fff;
}

/* ─────────────────────────────────────────
 * 지출 계산 제외 행
 * 목록에는 그대로 보이되 "합계에 안 들어간다"는 것이 한눈에 보이도록.
 * ───────────────────────────────────────── */
.tx-excluded {
  background: rgb(248 250 252);
  color: rgb(148 163 184);
}
.tx-excluded td {
  opacity: 0.65;
}
/*
 * 제외 행에는 취소선을 쓰지 않는다 — 금액 취소선은 '환불' 카테고리 전용 신호다.
 * 제외 여부는 회색 배경 + 낮은 불투명도 + '제외' 배지로 충분히 구분된다.
 */
/* ─────────────────────────────────────────
 * 내용 셀 — 배지 + 내용
 * 배지는 고정 폭을 유지하고 내용만 말줄임되므로,
 * 내용이 아무리 길어도 배지가 잘리거나 밀려나지 않는다.
 * ───────────────────────────────────────── */
.desc-cell {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;          /* 자식 말줄임이 동작하려면 필요 */
  overflow: hidden;      /* 컬럼 폭이 고정이므로 배지가 옆 컬럼을 침범하지 않게 잘라낸다 */
}
.desc-badges {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;        /* 절대 줄어들지 않음 — 두 배지가 항상 온전히 보인다 */
}
.desc-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 배지 공통 */
.tx-badge {
  display: inline-block;
  padding: 1px 5px;
  border-radius: 6px;
  font-size: 10px;
  font-weight: 700;
  line-height: 1.5;
  white-space: nowrap;
  vertical-align: middle;
}
.tx-badge-income {
  background: rgb(219 234 254);
  color: rgb(29 78 216);
}
.tx-badge-transfer {
  background: rgb(237 233 254);
  color: rgb(109 40 217);
}
.tx-badge-savings {
  background: rgb(204 251 241);
  color: rgb(15 118 110);
}
.tx-badge-withdraw {
  background: rgb(254 243 199);
  color: rgb(146 64 14);
}
.tx-badge-charge {
  background: rgb(224 242 254);
  color: rgb(3 105 161);
}
/* 지출은 대부분의 행에 붙으므로 눈에 띄지 않게 — 유형은 알 수 있되 시선을 끌지 않는다 */
.tx-badge-expense {
  background: rgb(241 245 249);
  color: rgb(100 116 139);
  font-weight: 600;
}
.tx-badge-excluded {
  background: rgb(254 243 199);
  color: rgb(146 64 14);
}
.tx-badge-lc {
  background: rgb(204 251 241);
  color: rgb(15 118 110);
}
.lc-cell {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  margin-top: 4px;
  font-size: 11px;
  color: rgb(15 118 110);
}
.lc-check {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  white-space: nowrap;
  user-select: none;
}
.lc-check input { accent-color: rgb(13 148 136); }
.lc-select {
  min-width: 0;
  max-width: 100%;
  padding: 0 4px;
  height: 22px;
  font-size: 11px;
  border: 1px solid rgb(153 246 228);
  border-radius: 6px;
  background: #fff;
  color: rgb(15 118 110);
}
.lc-name { font-weight: 600; }
.tx-lc td:first-of-type { box-shadow: inset 2px 0 0 rgb(20 184 166); }
.tx-badge-canceled {
  background: rgb(237 233 254);
  color: rgb(109 40 217);
}

/* 음수 금액 행(환불 포함) — 지출이 아님을 시각적으로 구분 */
.tx-canceled {
  background: rgb(250 250 252);
}
.tx-canceled td:nth-last-child(2) {
  color: rgb(124 58 237);
}

/*
 * 금액 취소선 — 카테고리가 '환불'인 거래에만 적용된다.
 * 짝을 못 찾은 음수 지출, 수입, 일반 지출, '지출 계산 제외' 행에는 붙지 않는다.
 * 판정 기준이 거래의 현재 category 값이므로 카테고리 변경/엑셀 업로드/필터/
 * 페이지 이동/새로고침 이후에도 표시가 항상 일치한다.
 */
/* 요약 팝오버에서 고른 거래 — 잠깐 강조했다가 사라진다 */
.tx-focused td { animation: tx-focus-flash 2.4s ease-out; }
@keyframes tx-focus-flash {
  0%, 60% { background-color: rgb(237 233 254); }
  100% { background-color: transparent; }
}
.tx-refund td:nth-last-child(2) {
  text-decoration: line-through;
  text-decoration-color: rgb(196 181 253);
}

/* 수입 카테고리 행 — 금액을 파랗게 해서 지출과 구분 */
.tx-income td:nth-last-child(2) {
  color: rgb(37 99 235);
}

/* 좁은 화면에서는 배지를 조금 더 작게 (두 개가 나란히 들어가도록) */
@media (max-width: 640px) {
  .tx-badge {
    padding: 0 4px;
    font-size: 9px;
  }
  .desc-cell { gap: 4px; }
  .desc-badges { gap: 3px; }
}
.exclude-check {
  width: 15px;
  height: 15px;
  margin: 0;
  cursor: pointer;
  accent-color: rgb(217 119 6);
}
.exclude-check:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
/* 헤더 전체 선택 — 글자까지 통째로 클릭 영역 */
.exclude-check-all {
  width: 14px;
  height: 14px;
}
.exclude-all-label {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  padding: 2px 6px;
  border-radius: 6px;
  cursor: pointer;
  user-select: none;
  transition: background 0.12s ease;
}
.exclude-all-label:hover {
  background: rgb(254 243 199);
}
.exclude-all-label.is-disabled {
  cursor: not-allowed;
  opacity: 0.5;
}
.exclude-all-label.is-disabled:hover {
  background: transparent;
}
.exclude-all-text {
  line-height: 1;
}

/* 변경 대기 중인 select — 아직 반영 전임을 시각적으로 표시 */
.cell-select-pending {
  outline: 2px solid rgb(251 191 36);
  outline-offset: 1px;
}

/* 페이지네이션 버튼 */
.page-btn {
  min-width: 28px;
  height: 28px;
  padding: 0 8px;
  border: 1px solid rgb(203 213 225);
  border-radius: 6px;
  background: #fff;
  color: rgb(71 85 105);
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}
.page-btn:hover:not(:disabled) {
  background: rgb(248 250 252);
  border-color: rgb(148 163 184);
}
.page-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.page-btn-active,
.page-btn-active:hover {
  background: rgb(15 23 42);
  border-color: rgb(15 23 42);
  color: #fff;
}

/* select가 chip처럼 보이도록 — 테두리 제거하고 컴팩트하게 */
.cell-select {
  appearance: none;
  -webkit-appearance: none;
  -moz-appearance: none;
  border: 1px solid transparent;
  border-radius: 9999px;
  padding: 0.125rem 1.5rem 0.125rem 0.625rem;
  font-size: 0.75rem;
  line-height: 1.25;
  font-weight: 500;
  cursor: pointer;
  background-image: url("data:image/svg+xml;charset=US-ASCII,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2210%22%20height%3D%226%22%20viewBox%3D%220%200%2010%206%22%3E%3Cpath%20fill%3D%22%2364748b%22%20d%3D%22M0%200l5%206%205-6z%22%2F%3E%3C%2Fsvg%3E");
  background-repeat: no-repeat;
  background-position: right 0.5rem center;
  background-size: 8px 5px;
  transition: border-color 0.12s ease, box-shadow 0.12s ease;
  /* 컬럼 폭이 고정이므로 select도 그 안에 갇힌다 — 긴 카테고리명은 말줄임 처리 */
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cell-select:hover {
  border-color: rgb(203 213 225);
}
.cell-select:focus {
  outline: none;
  border-color: rgb(99 102 241);
  box-shadow: 0 0 0 2px rgb(199 210 254);
}

/* ─────────────────────────────────────────
 * 거래 내역 카드 — 고정 높이
 *
 * 예전에는 표 영역이 max-height라서 행이 3건이면 카드가 짧고 20건이면 길어져,
 * 페이지 아래 요소들이 데이터 양에 따라 위아래로 밀렸다.
 * 이제 카드 높이를 고정하고 표 영역이 남는 공간을 전부 차지한다.
 * 행이 많으면 표 안에서만 스크롤되고 카드·페이지 레이아웃은 그대로다.
 *
 * height는 clamp로 화면 높이에 비례하되 상·하한을 둬서
 * 작은 노트북에서 잘리지 않고 큰 모니터에서 과도하게 늘어나지도 않게 한다.
 * ───────────────────────────────────────── */
.tx-card {
  display: flex;
  flex-direction: column;
  /* 데스크톱도 표 영역에 "표시 행 수(기본 10행, 설정에서 10·20·30)"를 보장한다 (식은 아래 모바일 주석 참고).
   * 카드는 높이 고정이 아니라 min-height + 내용 높이(auto)로 두고,
   * 표 영역은 표시 행 수만큼의 높이를 flex-basis 로 잡아 그 안에서만 스크롤된다.
   * 화면이 커서 min-height 가 더 크면 남는 공간은 표 영역이 흡수한다. */
  /* 행·헤더 높이는 마운트 후 실제 측정값(measureTableRows)이 인라인으로 덮어쓴다 — 아래는 측정 전 추정값.
   * 루트 글꼴이 화면 폭에 따라 커지므로(셀 패딩·select 높이도 rem) 추정값도 rem으로 둔다. */
  --tx-row-h: 2.6rem;
  --tx-head-h: 3.2rem;
  --tx-pad: 24px;
  height: auto;
  min-height: clamp(34rem, 74vh, 55rem);
}
.tx-table tbody > tr:not(.scope-row) {
  height: var(--tx-row-h);
}
/* 행 높이 측정 중(measureTableRows)에는 강제 높이를 풀어 자연 높이를 읽는다 — 같은 프레임 안에서 붙였다 떼므로 화면엔 안 보인다 */
.tx-table.tx-measuring tbody > tr {
  height: auto !important;
}

/* 헤더·검색·칩·페이지네이션 등은 자기 높이를 유지 (줄어들지 않음) */
.tx-card > *:not(.tx-card-body) {
  flex: 0 0 auto;
}

/* 표 영역만 남은 공간을 채우고 내부 스크롤 */
.tx-card-body {
  /* basis = 표시 행 수 높이: 카드가 auto 높이여도 표 영역이 내용만큼 늘지 않고 이 높이에서 스크롤된다 */
  flex: 1 0 calc(var(--tx-head-h) + var(--tx-row-h) * var(--tx-visible-rows, 10) + var(--tx-pad));
  min-height: calc(var(--tx-head-h) + var(--tx-row-h) * var(--tx-visible-rows, 10) + var(--tx-pad));
  overflow: auto;
  /* 행 수가 달라져 세로 스크롤바가 생기거나 사라져도 표 폭이 흔들리지 않게 자리를 미리 확보 */
  scrollbar-gutter: stable;
}

/* ─────────────────────────────────────────
 * 모바일 — 표 영역에 "표시 행 수(기본 10행)" 보장
 *
 * 카드 높이를 고정하면 상단 헤더·검색·칩·페이지네이션이 먼저 공간을 차지해
 * 표 영역에 남는 높이가 몇 행 분량밖에 안 된다. 그래서 모바일에서는
 * 카드를 내용 높이(auto)로 두고, 표 영역 높이를 아래 식으로 직접 정한다.
 *
 *   표 영역 높이 = 헤더(--tx-head-h) + 행(--tx-row-h) × 표시 행 수(--tx-visible-rows) + 여유(--tx-pad)
 *
 * 행 높이 = 셀 세로 패딩 ×2 + 본문 line-height 20px + 하단 border 1px.
 * 폭 구간별로 셀 세로 패딩을 달리해서(좁을수록 촘촘) 같은 10행이라도
 * 작은 폰에서 카드가 화면을 과하게 먹지 않게 한다.
 *
 *   구간(px)      셀 패딩  행    헤더  여유  → 표 영역
 *   ≤ 360         6       33    29    16     375
 *   361 ~ 414     7       35    31    16     397
 *   415 ~ 480     8       37    33    16     419
 *   481 ~ 640     8       37    33    16     419
 *   가로 모드 폰   6       33    29    16     375
 *
 * 여유 16px = 가로 스크롤바(안드로이드 크롬 등) + 마지막 행 잘림 방지.
 * 행이 10개를 넘으면 표 안에서만 세로 스크롤된다.
 * ───────────────────────────────────────── */
@media (max-width: 640px), (max-height: 500px) and (orientation: landscape) and (max-width: 940px) {
  .tx-card {
    --tx-cell-py: 8px;
    --tx-row-h: 37px;
    --tx-head-h: 33px;
    --tx-pad: 16px;
    height: auto;
    min-height: 0;
  }
  .tx-card-body {
    flex: 0 0 auto;
    height: calc(var(--tx-head-h) + var(--tx-row-h) * var(--tx-visible-rows, 10) + var(--tx-pad));
    min-height: calc(var(--tx-head-h) + var(--tx-row-h) * var(--tx-visible-rows, 10) + var(--tx-pad));
  }
  /* 행 높이를 변수로 고정 — 배지·select가 있어도 표시 행 수 계산이 어긋나지 않게 */
  .tx-table tbody > tr:not(.scope-row) {
    height: var(--tx-row-h);
  }
  .tx-table tbody > tr:not(.scope-row) > td {
    padding-top: var(--tx-cell-py);
    padding-bottom: var(--tx-cell-py);
  }
  .tx-table thead th {
    padding-top: calc(var(--tx-cell-py) - 1px);
    padding-bottom: calc(var(--tx-cell-py) - 1px);
  }
}

/*
 * 모바일 '내용' 컬럼 폭 축소 (데스크톱 360px)
 * 내용은 배지 + 말줄임 텍스트라 좁아도 깨지지 않는다. 줄인 만큼 표 최소 폭도 같이 줄여야
 * (인라인 min-width 는 360px 기준이므로 !important 로 재계산) 가로 스크롤 낭비가 없다.
 *   ≤ 360: 140 · 361~414: 156 · 415~640: 176
 */
@media (max-width: 640px) {
  .tx-card { --tx-desc-w: 176px; }
  .col-desc { width: var(--tx-desc-w); }
  .tx-table { min-width: calc(var(--tx-min-rest) + var(--tx-desc-w)) !important; }
}
@media (max-width: 414px) {
  .tx-card { --tx-desc-w: 156px; }
}
@media (max-width: 360px) {
  .tx-card { --tx-desc-w: 140px; }
}

/* 휴대폰 목록 보기 — 표 높이·최소 폭 규칙을 풀고 페이지 전체가 자연스럽게 스크롤된다 */
.tx-card-body.tx-list-mode { height: auto; min-height: 0; overflow: visible; }
.tx-list-mode .tx-table { min-width: 0 !important; }
.tx-li { padding: 9px 4px; border-bottom: 1px solid rgb(241 245 249); }
.tx-li-focused { animation: tx-focus-flash 2.4s ease-out; }
.tx-li-cat { width: auto; max-width: 9.5rem; flex: 0 1 auto; }

/* 소형 폰 (iPhone SE · 갤럭시 A 소형 등) */
@media (max-width: 360px) {
  .tx-card {
    --tx-cell-py: 6px;
    --tx-row-h: 33px;
    --tx-head-h: 29px;
  }
}

/* 일반 폰 (iPhone 12~15 · 갤럭시 S 일반 폭 360~414) */
@media (min-width: 361px) and (max-width: 414px) {
  .tx-card {
    --tx-cell-py: 7px;
    --tx-row-h: 35px;
    --tx-head-h: 31px;
  }
}

/* 큰 폰 (Pro Max · Plus · 울트라 415~480) 과 481~640 은 기본값(8px / 37px / 33px) 사용 */

/* 가로 모드 폰 — 세로가 짧아 가장 촘촘하게 */
@media (max-height: 500px) and (orientation: landscape) and (max-width: 940px) {
  .tx-card {
    --tx-cell-py: 6px;
    --tx-row-h: 33px;
    --tx-head-h: 29px;
  }
}

/* 세로로 아주 짧은 데스크톱 창(가로 모드 노트북 등)에서는 최소 높이를 완화 */
@media (max-height: 640px) and (min-width: 941px) {
  .tx-card {
    min-height: clamp(20rem, 80vh, 34rem);
  }
}
</style>
