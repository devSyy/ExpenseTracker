// 대시보드 거래 컴포저블 — 영속화는 transactionsRepo에 위임.
// 비영속 상태(필터, 경고, 검출 컬럼 등)만 이 모듈에서 관리한다.
import { computed, reactive, ref, toRaw, watch } from 'vue'
import { classifyCategory, deriveFields } from '~/utils/classify'
import { computeSavings } from '~/utils/aggregate'
import { pickAppendable } from '~/utils/dupKey'
import { incomeExpenseRepo } from '~/repositories/incomeExpenseRepository'
import {
  transactionsRepo,
  transactionsMetaRepo,
  saveTransactions as repoSaveTransactions,
  clearTransactions as repoClearTransactions,
  memberMeta as repoMemberMeta,
  serializeTransactions,
  type MetaShape,
  type MemberMeta
} from '~/repositories/transactionsRepository'
import { useTaxonomies } from '~/composables/useTaxonomies'
import { useFamily } from '~/composables/useFamily'
import { useAutoRules } from '~/composables/useAutoRules'
import { useTxMeta } from '~/composables/useTxMeta'
import { applyCoreEdit, autoExcludeTargets, isBulkProtected, mergeUndoDelete, planRelated, type CoreEdit, type RelatedPlan } from '~/utils/txTable'
import { progressCutoff, withinCutoff, cutoffSuffix, type DayCutoff } from '~/utils/periodCompare'
import { mirroredInflowIds, signedSavingsAmount } from '~/utils/savingsWithdrawal'
import { dropMatchedRows, isDirectEntry, matchDirectEntries } from '~/utils/directEntry'
import { linkLegacyRefundPeers, negativeConventionInflowIds, reclassifyRefunds, unlinkStaleRefunds, type ReclassifyResult } from '~/utils/refund'
import { REFUND_CATEGORY, DEFAULT_INCOME_CATEGORIES, type TxType } from '~/utils/types'
import type {
  Category,
  CostType,
  ParseResult,
  PaymentMethod,
  Transaction
} from '~/utils/types'
import { localOnly } from '~/utils/syncEngine'
import { storage } from '~/utils/storage'
import { housingRepo } from '~/repositories/housingRepository'
import { applyLoanSplits, detachTxRecords, reattachTxRecords, splitKey, type TxHousingRecords } from '~/utils/housingLedger'
import { baseTxId, expandParts, partRows, partsError, remapParts, type TxPart } from '~/utils/txSplit'
import { applyManualRefunds, refundedAmounts } from '~/utils/manualRefund'
import { mirrorPatch, type IePatch } from '~/utils/ieMirror'
import { carryUserEdits, matchReplaced } from '~/utils/replaceCarry'

interface Filters {
  year: 'all' | number
  month: 'all' | number          // 1..12
  category: 'all' | Category
  payment: 'all' | PaymentMethod
  costType: 'all' | CostType
  search: string
}

// 영속 상태
const transactions = transactionsRepo.state

/**
 * 계산용 거래 목록 — 주택 메뉴에서 원리금을 원금/이자로 나눈 거래를 두 행으로 펼친다(utils/housingLedger.ts).
 * 이자 행은 '대출이자'(지출), 원금 행은 '대출원금상환'(이체)라 원금이 지출로 잡히지 않는다.
 * 거래 목록 표시는 원본(transactions·filteredAll)을 쓰고, 합계·차트·보고서는 이 목록을 쓴다.
 */
const calcTransactions = computed<Transaction[]>(() => toCalcRows(transactions.value))

/** 원래 결제 id → 직접 입력한 환불 합계. 필터와 무관하게 전체 거래로 센다 (환불이 다른 달이어도 원래 결제에서 뺀다) */
const manualRefunded = computed(() => refundedAmounts(transactions.value))

/** 목록 → 계산용 행: 수동 환불과 카테고리 나누기, 주택 원리금 분할을 반영한다. keep은 나눠서 생긴 몫에만 적용한다 */
function toCalcRows(list: Transaction[], keep?: (t: Transaction) => boolean): Transaction[] {
  const loans = housingRepo.state.value.txSplits
  const isLoan = (t: Transaction) => !!loans[splitKey(t.id)]
  return applyLoanSplits(expandParts(applyManualRefunds(list, manualRefunded.value, isLoan), costTypeForCategory, keep, isLoan), loans)
}

// 비영속 상태
const warnings = ref<string[]>([])
const detectedColumns = ref<Record<string, string>>({})
const fileName = ref<string>(transactionsMetaRepo.state.value?.fileName ?? '')
const loadedAt = ref<Date | null>(transactions.value.length > 0 ? new Date() : null)
const lastSavedAt = ref<Date | null>(
  transactionsMetaRepo.state.value?.savedAt ? new Date(transactionsMetaRepo.state.value.savedAt) : null
)

// ── 미저장 변경 추적 ──
//
// 저장은 명시적이다(autoPersist:false). 그래서 "화면에 보이는 값"과 "저장된 값"이
// 갈라질 수 있고, 그 상태로 새로고침하면 대시보드가 옛 저장값으로 되돌아간다.
// 편집 함수마다 플래그를 세우면 새 편집 경로가 생길 때 빠뜨리기 쉬우므로,
// 거래 배열 교체를 한 곳에서 감시한다. (모든 편집 함수는 배열을 통째로 교체한다)
// flush:'sync' — 저장 직후 markSaved()가 이 감시자보다 뒤에 실행되도록 보장한다.
const unsavedChanges = ref(false)
watch(transactions, () => { unsavedChanges.value = true }, { flush: 'sync' })

/** 메모리 = 저장소 상태로 표시 */
function markSaved() {
  unsavedChanges.value = false
}

/** 저장 시점의 멤버별 건수 (memberId → 건수) — 저장 메타를 실제 데이터와 맞추는 데 쓴다 */
function memberCountsOf(txs: Transaction[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const t of toRaw(txs)) {   // 저장 때마다 전체를 훑는다 — 반응형 프록시를 거치지 않는다
    const owner = ownerOf(t)
    if (!owner) continue
    counts[owner] = (counts[owner] ?? 0) + 1
  }
  return counts
}

// ── 기간 필터 기본값 ──
// 페이지를 열 때의 실제 날짜를 기준으로 "올해 / 이번 달"을 기본 선택한다.
// 특정 연·월을 하드코딩하지 않으므로 해가 바뀌거나 달이 바뀌면 자동으로 따라간다.
function currentYear(): number { return new Date().getFullYear() }
function currentMonth(): number { return new Date().getMonth() + 1 }

/** 기간 필터를 현재 연·월로 되돌린다 (여러 곳에서 동일한 기본값을 쓰기 위한 단일 지점) */
function defaultPeriodFilters(): { year: number; month: number } {
  return { year: currentYear(), month: currentMonth() }
}

const filters = reactive<Filters>({
  ...defaultPeriodFilters(),
  category: 'all',
  payment: 'all',
  costType: 'all',
  search: ''
})

/** 거래가 "지출 계산 제외" 상태인지 — 값이 없으면(구버전 포함) 포함(false)이 기본 */
export function isExcluded(t: Transaction): boolean {
  return t.excluded === true || isCategoryExcluded(t)
}

/**
 * 카테고리 설정(지출 계산 제외)으로 제외되는 거래인지.
 * 거래의 excluded 플래그와 무관하게 카테고리 설정을 그대로 따르므로 설정을 끄면 즉시 복귀한다.
 * (거래 플래그를 건드리지 않으므로 사용자가 개별로 켠 제외는 그대로 보존된다)
 */
export function isCategoryExcluded(t: Transaction): boolean {
  return useTaxonomies().isExcludedCategory(t.category)
}

/**
 * 수입 카테고리에 속한 거래인지.
 * 유형의 단일 진실의 원천은 useTaxonomies().categoryType() 이므로 그것만 본다
 * (카테고리 유형을 설정에서 바꾸면 이 판정도 함께 따라간다).
 */
export function isIncomeTransaction(t: Transaction): boolean {
  return useTaxonomies().isIncomeCategory(t.category)
}

/**
 * 수입 거래는 "지출 계산 제외"를 항상 켠 상태로 유지한다 (사용자가 끌 수 없다).
 *
 * 강제 지점을 편집 함수마다 두면 새 경로(엑셀 업로드·수기 추가·카테고리 변경·
 * 설정에서의 유형 변경 등)가 생길 때 빠뜨리기 쉬우므로, 거래 배열과 카테고리 유형
 * 두 가지를 한 곳에서 감시해 정규화한다. 이미 켜져 있으면 아무것도 하지 않으므로
 * (멱등) 자기 자신을 다시 트리거해도 즉시 멈춘다.
 */
let enforcingIncomeExclusion = false
function enforceIncomeExclusion(): void {
  if (enforcingIncomeExclusion) return
  enforcingIncomeExclusion = true
  try {
    const tax = useTaxonomies()
    let changed = 0
    const next = transactions.value.map((t) => {
      if (t.excluded === true) return t
      if (!tax.isIncomeCategory(t.category)) return t
      changed++
      return { ...t, excluded: true }
    })
    if (changed > 0) transactions.value = next
  } finally {
    enforcingIncomeExclusion = false
  }
}

/**
 * 저축 거래의 "지출 계산 제외" 플래그는 환불 자동 제외(autoExcludeApplied)로 켜진 경우에만 유지한다.
 *
 * 저축은 지출 합계에 원래 들어가지 않으므로 거래내역에서 저축 행의 제외 체크박스는 비활성이다.
 * 그런데 지출(직접 제외)·수입(강제 제외)이던 거래를 저축 카테고리로 옮기면 그때의 플래그가 남아
 * 대시보드 저축 구성·저축 비율에서 빠지고, 사용자는 그 표시를 풀 방법이 없다.
 * 카테고리 변경 경로·설정의 유형 변경·이미 저장된 데이터 모두를 덮도록 한 곳에서 정규화한다 (멱등).
 */
let releasingSavingsExclusion = false
function releaseSavingsExclusion(): void {
  if (releasingSavingsExclusion) return
  releasingSavingsExclusion = true
  try {
    const tax = useTaxonomies()
    let changed = 0
    const next = transactions.value.map((t) => {
      if (t.excluded !== true || t.autoExcludeApplied) return t
      if (tax.categoryType(t.category) !== '저축') return t
      changed++
      return { ...t, excluded: false }
    })
    if (changed > 0) transactions.value = next
  } finally {
    releasingSavingsExclusion = false
  }
}

// 거래가 바뀌거나(업로드·편집·로드) 카테고리 유형이 바뀔 때마다 정규화한다.
watch(
  [transactions, () => useTaxonomies().categories.value],
  () => { enforceIncomeExclusion(); releaseSavingsExclusion() },
  { flush: 'sync', immediate: true }
)

/** 저축 유형 카테고리의 거래인지 — 환불 태그·환불 상계 대상이 아니다 */
export function isSavingsCategoryTx(t: Transaction): boolean {
  return useTaxonomies().categoryType(t.category) === '저축'
}

/**
 * 환불 짝 표시 정리 — 환불 행이 삭제되거나 '환불' 카테고리를 벗어나면 짝 상대(원래 결제)의 표시까지 푼다.
 * 그대로 두면 원래 결제가 refundPair='origin' 때문에 KPI·지출 합계에서 계속 빠진다.
 * 편집 경로(카테고리 변경·일괄 변경·규칙 적용·삭제·업로드)가 많아 함수마다 넣지 않고 배열 교체를 한 곳에서 감시한다.
 * 아래 자동 제외 감시자보다 먼저 등록해야 정리된 표시를 기준으로 자동 제외가 원복된다.
 */
let refundTidying = false
function tidyRefundPairs(): void {
  if (refundTidying) return
  refundTidying = true
  try {
    // 구버전 데이터는 refundPeer가 없다 — 먼저 금액·날짜로 다시 잇는다.
    // 다시 잇기만 한 것은 저장값에서 언제든 똑같이 재계산되므로 '미저장 변경'으로 치지 않는다.
    const wasUnsaved = unsavedChanges.value
    const linked = linkLegacyRefundPeers(transactions.value)
    const tidied = unlinkStaleRefunds(linked)
    if (tidied !== transactions.value) {
      transactions.value = tidied
      if (tidied === linked) unsavedChanges.value = wasUnsaved
    }
  } finally {
    refundTidying = false
  }
}
watch(transactions, () => tidyRefundPairs(), { flush: 'sync', immediate: true })

/**
 * '환불' 태그가 붙고 내용이 같은 거래를 "지출 계산 제외"로 **자동 체크**한다.
 * 대상 판정은 autoExcludeTargets(순수 함수). 거래당 한 번만 적용하고 autoExcludeApplied 마커를 남기므로
 * 사용자가 나중에 체크를 해제하면 다시 켜지지 않는다. (업로드·수기 추가·기존 데이터 로드 모두 이 감시자를 지난다)
 */
let autoExcluding = false
function applyAutoExclusion(): void {
  if (autoExcluding) return
  autoExcluding = true
  try {
    const targets = autoExcludeTargets(transactions.value, isSavingsCategoryTx)
    let changed = 0
    const next = transactions.value.map((t) => {
      // 판정 규칙이 바뀌어 더 이상 대상이 아닌데 예전에 자동 제외된 거래는 원복한다
      // (예: 예전 '중복' 규칙으로 자동 제외됐던 거래 — 중복 판정은 제거되어 이 경로로 원복된다). 사용자가 해제한 거래(excluded=false)는 마커만 정리된다.
      if (t.autoExcludeApplied && !targets.has(t.id)) {
        changed++
        const { autoExcludeApplied: _a, autoExcludedIncome: _b, ...rest } = t
        return { ...rest, excluded: isIncomeTransaction(t) ? true : false }
      }
      if (!targets.has(t.id) || t.autoExcludeApplied) return t
      changed++
      // 수입 거래는 excluded가 원래 항상 true라 지출 쪽 플래그로는 수입 합계에서 못 뺀다 → 수입용 플래그를 따로 켠다
      return isIncomeTransaction(t)
        ? { ...t, excluded: true, autoExcludeApplied: true, autoExcludedIncome: true }
        : { ...t, excluded: true, autoExcludeApplied: true }
    })
    if (changed > 0) transactions.value = next
  } finally {
    autoExcluding = false
  }
}
watch(transactions, () => applyAutoExclusion(), { flush: 'sync', immediate: true })

/**
 * 환불로 분류된 거래인지.
 * 음수라고 무조건 true가 아니다 — 지출 유형이면서 같은 금액의 양수 지출과 짝이 맞은 것만 해당.
 */
export function isRefund(t: Transaction): boolean {
  return t.refund === true && !isSavingsCategoryTx(t)
}

/**
 * 환불 짝의 상대편 행(원래 결제 / 환불 입금)인지 — '환불' 배지 표시용.
 * 카테고리·집계에는 영향이 없다. 반환값은 배지 툴팁 구분에 쓴다.
 */
export function refundLinkOf(t: Transaction): 'origin' | 'deposit' | null {
  if (isSavingsCategoryTx(t)) return null // 저축 카테고리 거래에는 환불 태그가 없다
  return t.refundPair === 'origin' || t.refundPair === 'deposit' ? t.refundPair : null
}

/**
 * 거래의 **현재 카테고리**가 '환불'인지.
 *
 * isRefund()는 엑셀 업로드 시점의 짝 매칭 결과(refund 플래그)를 본다. 사용자가 환불 행을
 * '환불' 밖으로 옮기면 tidyRefundPairs가 플래그를 풀지만, 반대로 다른 행을 '환불'로 옮기면 플래그가 없다.
 * 화면 표시(예: 금액 취소선)는 언제나 "지금 이 거래가 무슨 카테고리인가"를 따라야 하므로
 * 플래그가 아니라 category 값으로 판정한다. 카테고리 변경/필터/페이지 이동/새로고침
 * 어느 경로로 와도 결과가 동일하다.
 */
export function isRefundCategory(t: Transaction): boolean {
  return t.category === REFUND_CATEGORY
}

/** 원본 금액이 음수였는지 (환불로 분류되지 않은 음수도 포함) */
export function isNegativeAmount(t: Transaction): boolean {
  return t.negativeAmount === true
}

/**
 * 환불로 **상계된** 행인지 — 환불 짝의 상대편(취소된 원래 결제 / 환불 입금).
 * 취소된 결제와 환불은 서로 지워지므로 두 행 모두 합계에서 빼야 한다.
 * ('환불' 카테고리 행은 기본값인 카테고리 지출제외로 빠지고, 이 행들이 짝을 맞춰 준다)
 */
export function isRefundOffset(t: Transaction): boolean {
  return refundLinkOf(t) !== null
}

/**
 * 거래가 수입/지출 흐름에서 어느 쪽으로 집계되는지 — **KPI와 수입지출 흐름(Sankey)이 공유하는 단일 규칙.**
 *  - 이체 카테고리, 환불로 상계된 행(취소된 원래 결제·환불 입금): 어느 쪽에도 넣지 않는다 (null)
 *  - 음수 금액 거래: 저축 유형 카테고리가 아니면 '지출' (사용자 규칙: 음수 = 지출, 차감 아님)
 *  - 그 외: 카테고리 유형 그대로 (수입/지출/저축)
 * 지출의 "지출 계산 제외" 플래그는 여기서 보지 않는다 — 지출 합계를 내는 쪽에서 isExcluded()로 거른다
 * (수입은 excluded가 항상 켜져 있어 플래그를 볼 수 없다).
 */
export type FlowKind = '수입' | '지출' | '저축'

/**
 * 저축 이중 집계 방지 — A통장에서 음수로 빠진 저축 행과 적금통장에 양수로 들어온 행은 **같은 돈**이다.
 * 둘 다 저축 유형 카테고리면 합치면 2배가 되므로, 같은 날짜·같은 금액으로 1:1 짝이 맞는
 * (음수 행, 양수 행) 쌍에서는 **양수(입금) 행을 집계에서 뺀다** (음수 행 쪽을 저축으로 센다).
 * 짝이 없는 양수 저축 행(상대편이 다른 카테고리·다른 날짜)은 그대로 저축으로 센다.
 * 필터와 무관하게 전체 거래로 짝을 맞추므로 짝이 필터 밖에 있어도 결과가 같다.
 */
const savingsMirrorIds = computed<Set<string>>(() => {
  const tax = useTaxonomies()
  const savings = transactions.value.filter((t) => tax.categoryType(t.category) === '저축' && t.excluded !== true)
  // 납입과 인출은 따로 짝짓는다. 섞으면 '해지 후 재예치'(인출 음수 + 다른 저축의 입금 양수)가 같은 돈으로 묶여
  // 재예치가 사라진다. 인출끼리도 같은 규칙을 쓴다 — 적금 통장의 출금 행과 입출금 통장의 입금 행을 둘 다
  // 인출로 지정했을 때 한 번만 빼기 위해서다.
  const out = mirroredInflowIds(savings.filter((t) => t.savingsWithdrawal !== true))
  for (const id of mirroredInflowIds(savings.filter((t) => t.savingsWithdrawal === true))) out.add(id)
  return out
})

/**
 * 저축 인출 거래인지 — 사용자가 '저축 인출'로 지정했고 **지금도** 카테고리 유형이 저축인 거래.
 * 표시만 보지 않고 유형을 함께 보는 이유: 설정에서 그 카테고리의 유형을 저축이 아닌 것으로 바꾸면
 * 거래의 표시는 남지만 더 이상 저축 집계 대상이 아니다 (isRefund가 저축 카테고리를 거르는 것과 같은 방식).
 */
export function isSavingsWithdrawal(t: Transaction): boolean {
  return t.savingsWithdrawal === true && isSavingsCategoryTx(t)
}

/**
 * 저축 합계에 더할 금액 — **저축 합계를 내는 모든 곳이 이 함수를 쓴다** (KPI·저축 구성·기간 비교·월 리포트).
 * 인출은 음수, 그 외(납입·저축 태그 결제수단 거래)는 금액 그대로다.
 */
export function savingsAmountOf(t: Transaction): number {
  return signedSavingsAmount(t.amount, isSavingsWithdrawal(t))
}

/**
 * '음수 = 지출' 규약 결제수단에 **양수(입금)로 들어온** 업로드 거래 id.
 * 은행 입출금·뱅크샐러드류 내보내기에서 양수는 들어온 돈이다 — '가스,전기요금 +110,000'처럼 메모 때문에
 * 지출 카테고리가 붙어 있어도 쓴 돈이 아니다. 규약은 환불 판정과 같은 detectSignConvention으로
 * 소유자(멤버)·결제수단별로 판별한다. 수기 입력(양수 = 지출)과 수입/지출 관리 미러 행은 판별·대상 모두에서 뺀다.
 */
const accountInflowIds = computed<Set<string>>(() =>
  negativeConventionInflowIds(transactions.value.filter((t) => !t.ieSourceId && !t.id.startsWith('manual-')))
)

/** 지출 유형 카테고리지만 '음수 = 지출' 계좌에 들어온 입금이라 지출로 세지 않는 거래인지 */
export function isAccountInflow(t: Transaction): boolean {
  return accountInflowIds.value.has(baseTxId(t.id)) && useTaxonomies().categoryType(t.category) === '지출'
}

export function flowKind(t: Transaction): FlowKind | null {
  const type = useTaxonomies().categoryType(t.category)
  if (type === '이체' || type === '충전' || isRefundOffset(t)) return null
  // '음수 = 지출' 계좌의 입금(양수)은 지출 카테고리여도 쓴 돈이 아니다 (수입·저축 카테고리는 아래 규칙대로)
  if (type === '지출' && accountInflowIds.value.has(baseTxId(t.id))) return null
  // 설정에서 '지출제외'를 켠 수입 카테고리는 수입 합계에서 뺀다 (지출은 filtered 쪽에서 isExcluded로 거른다).
  // 저축은 지출제외를 켜도 저축 집계(저축 구성)에 그대로 들어간다 — 지출제외는 '지출 계산'에서만 뺀다는 뜻이다.
  if (type === '수입' && isCategoryExcluded(t)) return null
  // 음수 = 지출. 단 저축 유형 카테고리는 음수여도 저축이다 (통장에서 저축으로 빠져나간 돈이 음수로 기록되므로)
  if (isNegativeAmount(t) && type !== '저축') return '지출'
  if (type === '수입' && t.autoExcludedIncome) return null // 중복/환불 자동 제외된 수입
  if (type === '저축' && t.excluded === true) return null // 중복/환불 자동 제외된 저축 거래 (카테고리 설정이 아니라 거래 플래그)
  if (type === '저축' && !isNegativeAmount(t) && savingsMirrorIds.value.has(t.id)) return null // 음수 출금 행과 짝이 맞는 입금 행 — 같은 돈이라 한 번만 센다
  return type === '수입' || type === '저축' ? type : '지출'
}

/**
 * 저축으로 집계되는 거래인지 (지출과 별개의 흐름).
 *  - 저축 유형 카테고리의 거래, 또는
 *  - 저축 태그 결제수단으로 나간 (제외되지 않은) 지출 거래
 */
export function isSavingsFlow(t: Transaction): boolean {
  const kind = flowKind(t)
  if (kind === '저축') return true
  return kind === '지출' && !isExcluded(t) && useTaxonomies().isSavingsPayment(t.paymentMethod)
}

/**
 * 필터를 통과한 모든 거래 (지출 계산 제외 항목 **포함**).
 * 거래 내역 테이블처럼 "제외된 거래도 보여야 하는" 화면에서만 사용한다.
 */
/**
 * **기간을 제외한** 모든 필터 조건을 한 곳에 모은 판정 함수.
 *
 * 기간만 바꿔치기해 "직전 기간"을 뽑으려면 나머지 조건(멤버·숨김 카테고리·카테고리·
 * 결제수단·구분·검색)이 현재 화면과 정확히 같아야 한다. 조건을 두 군데 적으면
 * 한쪽만 고쳐져 비교값이 조용히 어긋나므로, 여기 하나만 둔다.
 */
function matchesNonPeriodFilters(t: Transaction, hiddenCats: Set<string>, q: string): boolean {
  const fam = useFamily()
  // 활성 멤버 필터 (memberId 없으면 primary 소속으로 간주 — 레거시 호환)
  if (!fam.isMemberActive(t.memberId)) return false
  if (hiddenCats.has(t.category)) return false
  if (filters.category !== 'all' && t.category !== filters.category) return false
  if (filters.payment !== 'all' && t.paymentMethod !== filters.payment) return false
  if (filters.costType !== 'all' && t.costType !== filters.costType) return false
  if (q && !(`${t.description} ${t.category} ${t.paymentMethod}`.toLowerCase().includes(q))) return false
  return true
}

/** 현재 숨김 카테고리 집합 + 정규화된 검색어 — 필터 판정에 반복해서 필요하다 */
function filterContext(): { hiddenCats: Set<string>; q: string } {
  const tax = useTaxonomies()
  return {
    hiddenCats: new Set(tax.categories.value.filter((c) => c.hidden).map((c) => c.name)),
    q: filters.search.trim().toLowerCase()
  }
}

const filteredAll = computed<Transaction[]>(() => {
  // 비활성화(숨김) 카테고리 거래는 모든 화면에서 제외
  const { hiddenCats, q } = filterContext()
  return transactions.value.filter((t) => {
    if (filters.year !== 'all' && t.year !== filters.year) return false
    if (filters.month !== 'all' && t.month !== filters.month) return false
    // 나눈 거래는 몫 하나라도 조건에 맞으면 보인다
    return partRows(t, costTypeForCategory).some((p) => matchesNonPeriodFilters(p, hiddenCats, q))
  })
})

/**
 * 지출 계산의 단일 소스.
 * KPI·차트·카테고리/결제수단 집계 등 **모든 지출 계산은 이 목록만 사용**한다.
 *
 * 여기 한 곳에서 걸러낸다:
 *  1) 지출 계산 제외 플래그가 켜진 거래 (카테고리 지출제외 포함 — 기본값으로 '환불' 카테고리)
 *  2) flowKind가 '지출'이 아닌 거래 — 수입·저축·이체 유형, 환불로 상계된 행(취소된 원래 결제·환불 입금)
 * 음수 금액 거래는 저축 유형이 아니면 '지출'로 남는다 (음수 = 지출 규칙, flowKind 참고).
 * 덕분에 집계 컴포넌트를 따로 수정하지 않아도 모든 계산이 자동으로 같은 규칙을 존중한다.
 */
/** filteredAll + 나누기·원리금 분할 반영(나눈 거래는 필터에 맞는 몫만) — 지출·수입·저축 계산은 모두 이 목록에서 시작한다 */
const filteredAllCalc = computed<Transaction[]>(() => toCalcRows(filteredAll.value, calcFilter()))

/** 나눈 몫 하나가 현재 상단 필터에 맞는지 판정하는 함수 — 표의 합계 푸터도 이것을 써서 KPI와 같은 값을 낸다 */
function calcFilter(): (part: Transaction) => boolean {
  const { hiddenCats, q } = filterContext()
  return (part) => matchesNonPeriodFilters(part, hiddenCats, q)
}

const filtered = computed<Transaction[]>(() =>
  filteredAllCalc.value.filter((t) => !isExcluded(t) && flowKind(t) === '지출')
)

/**
 * 수입 카테고리로 분류된 거래.
 *
 * 수입 거래는 위 규칙에 따라 excluded가 **항상 true**다. 그 플래그는 "지출 계산에서 뺀다"는
 * 뜻일 뿐 수입 집계와는 무관하므로, 여기서는 excluded를 보지 않는다.
 * (음수 금액 거래는 지출 쪽과 동일하게 뺀다 — 실제로 들어온 돈이 아니다)
 */
const incomeFiltered = computed<Transaction[]>(() =>
  filteredAllCalc.value.filter((t) => flowKind(t) === '수입')
)

/** 수입 합계 — 수입 카테고리 거래의 금액 합 */
const incomeTotal = computed<number>(() =>
  incomeFiltered.value.reduce((s, t) => s + (Number(t.amount) || 0), 0)
)
/** 지출 합계 */
const expenseTotal = computed<number>(() =>
  filtered.value.reduce((s, t) => s + (Number(t.amount) || 0), 0)
)
/** 순수익 = 수입 − 지출 */
const netTotal = computed<number>(() => incomeTotal.value - expenseTotal.value)

// ── 저축 ──
//
// "저축"의 판정 기준은 **결제수단의 저축 태그** 하나다 (설정 > 결제수단).
// 카테고리가 아니라 결제수단을 보는 이유: 같은 '입출금' 카테고리라도 어떤 수단으로
// 옮겼는지에 따라 소비와 저축이 갈리기 때문이다.
//
// 주의: 저축 태그 거래도 지출 유형이므로 `filtered`에 그대로 남아 **총 지출에 포함된다.**
// 총 지출의 정의를 바꾸면 기존 집계·차트가 전부 따라 움직이므로 여기서는 건드리지 않고,
// 저축 금액을 별도 지표로만 더한다.
const savingsFiltered = computed<Transaction[]>(() => filteredAllCalc.value.filter(isSavingsFlow))

/** 필터 범위의 저축 합계 — 저축 인출은 뺀다 (음수가 될 수 있다) */
const savingsTotal = computed<number>(() =>
  savingsFiltered.value.reduce((s, t) => s + savingsAmountOf(t), 0)
)

/** 저축 집계 (합계 · 월 환산 · 건수) — computeSavings와 같은 규칙 */
const savingsSummary = computed(() =>
  computeSavings(savingsFiltered.value, [...filtered.value, ...savingsFiltered.value].map((t) => t.monthLabel), savingsAmountOf)
)

/** 저축률 = 저축 ÷ 수입. 수입이 없으면 비율을 낼 수 없으므로 null */
const savingsRate = computed<number | null>(() => {
  if (incomeTotal.value <= 0) return null
  return savingsTotal.value / incomeTotal.value
})

/**
 * 현재 필터 범위의 환불 거래 수 — 거래의 **현재 카테고리가 '환불'** 인 것만 센다.
 * (배지·취소선과 같은 기준. 업로드 시점의 refund 플래그로 세면 사용자가 카테고리를 바꾼 뒤 숫자가 어긋난다)
 */
const refundCount = computed<number>(() => filteredAll.value.reduce((n, t) => n + (isRefundCategory(t) ? 1 : 0), 0))

/** 환불 카테고리 거래의 금액 합계 (환불 입금액) */
const refundAmount = computed<number>(() =>
  filteredAll.value.reduce((s, t) => s + (isRefundCategory(t) ? (Number(t.amount) || 0) : 0), 0)
)

/**
 * "지출 계산 제외" 요약 — **사용자가 직접 제외한 지출 거래만** 센다.
 * 수입 거래는 자동으로 항상 제외 상태이므로 여기 포함하면 요약이 늘 부풀어 의미를 잃는다.
 */
function isUserExcludedExpense(t: Transaction): boolean {
  const type = useTaxonomies().categoryType(t.category)
  if (type === '수입') return false
  // 카테고리 설정으로만 제외된 이체·저축은 '지출 제외 N건'에 넣지 않는다 (지출이 아니므로)
  if (type !== '지출' && t.excluded !== true) return false
  return isExcluded(t)
}

/** 현재 필터 범위에서 "지출 계산 제외"로 표시된 거래 수 */
const excludedCount = computed<number>(() =>
  filteredAll.value.reduce((n, t) => n + (isUserExcludedExpense(t) ? 1 : 0), 0)
)

/** 현재 필터 범위에서 제외 처리되어 합계에 반영되지 않은 금액 */
const excludedAmount = computed<number>(() =>
  filteredAll.value.reduce((s, t) => s + (isUserExcludedExpense(t) ? (Number(t.amount) || 0) : 0), 0)
)

// ── 기간 비교 (직전 기간 / 전년 동기) ──
//
// KPI가 현재 값만 보여주면 "늘었는지 줄었는지"를 알 수 없다. 여기서는 기간 필터만
// 바꿔치기해 같은 조건의 과거 구간을 뽑아 비교한다. 집계식은 현재 화면과 동일하다
// (제외 플래그 · 음수 금액 · 수입 카테고리 규칙을 그대로 통과시킨다).
//
// 비교 가능 조건:
//  - 연 + 월이 선택된 경우 → 직전 달, 전년 같은 달
//  - 연만 선택된 경우      → 직전 해, (전년 동기는 직전 해와 같으므로 생략)
//  - 연이 '전체'인 경우    → 비교 대상이 정의되지 않으므로 비교 없음

export interface PeriodTotals {
  /** 사람이 읽는 기간 이름 (2026-09 / 2026년) */
  label: string
  /** 지출 합계 */
  expense: number
  fixed: number
  variable: number
  /** 수입 합계 */
  income: number
  /** 저축 합계 — 결제수단에 '저축' 태그가 붙은 거래 */
  savings: number
  /** 지출로 집계된 거래 수 */
  count: number
}

export interface PeriodComparison {
  /** 비교 단위 — 비교가 불가능하면 null */
  unit: 'month' | 'year' | null
  /** 현재 기간이 진행 중이라 비교 대상을 같은 날짜까지만 잘라 셌는지 ("지난달 같은 기간") */
  partial: boolean
  current: PeriodTotals
  /** 직전 기간 (지난달 / 지난해) */
  previous: PeriodTotals | null
  /** 전년 동월 — 월 단위 비교일 때만 */
  lastYear: PeriodTotals | null
}

/**
 * 특정 (연, 월) 구간의 합계를 현재 필터 조건 그대로 계산한다.
 * cutoff를 주면 그 (월, 일)까지만 센다 — 진행 중인 현재 기간과 "같은 기간"끼리 비교하기 위해서다.
 */
function totalsFor(year: number, month: number | null, label: string, cutoff: DayCutoff | null = null): PeriodTotals {
  const tax = useTaxonomies()
  const { hiddenCats, q } = filterContext()
  const out: PeriodTotals = { label, expense: 0, fixed: 0, variable: 0, income: 0, savings: 0, count: 0 }

  for (const t of calcTransactions.value) {
    if (t.year !== year) continue
    if (month !== null && t.month !== month) continue
    if (!withinCutoff(t, cutoff)) continue
    if (!matchesNonPeriodFilters(t, hiddenCats, q)) continue

    const amount = Number(t.amount) || 0
    const kind = flowKind(t)
    if (kind === null) continue // 이체·환불 상계 행은 어느 쪽 합계에도 넣지 않는다
    if (kind === '수입') { out.income += amount; continue } // 수입은 excluded 플래그를 보지 않는다 (incomeFiltered와 동일)
    if (kind === '저축') { out.savings += savingsAmountOf(t); continue } // 저축 유형 카테고리 — 지출과 별개 (인출은 뺀다)
    if (isExcluded(t)) continue
    out.expense += amount
    out.count += 1
    if (t.costType === '고정비') out.fixed += amount
    else out.variable += amount
    // 저축 태그 결제수단으로 나간 돈 — 지출 합계와 별도로 함께 센다
    if (tax.isSavingsPayment(t.paymentMethod)) out.savings += amount
  }
  return out
}

/**
 * 특정 (연, 월)의 수입·지출 요약.
 *
 * totalsFor()와 달리 **화면 필터(연/월/카테고리/결제수단/구분/검색)를 보지 않는다.**
 * 사이드바 '이번 달 요약'처럼 어느 화면에 있든 같은 값을 보여야 하는 곳을 위한 집계다.
 * 적용하는 규칙은 두 가지뿐이며, 대시보드 KPI와 동일한 판정을 그대로 쓴다.
 *  - 활성 가족 멤버의 거래만 (isMemberActive)
 *  - 숨김 카테고리 제외
 *  - 지출: 제외 플래그·음수 금액을 뺀 '지출' 유형 / 수입: 음수를 뺀 '수입' 유형
 *
 * 저장소(transactionsRepo)를 직접 읽으므로 엑셀 업로드·거래 추가/편집/삭제·
 * 수입/지출 관리의 미러링까지 모든 변경이 자동으로 반영된다(컴포저블 밖에서 계산하지 말 것).
 */
export interface MonthSummary {
  income: number
  expense: number
  /** 순수익 = 수입 − 지출 */
  net: number
  /** 지출로 집계된 거래 수 */
  count: number
}

function monthSummary(year: number, month: number): MonthSummary {
  const tax = useTaxonomies()
  const fam = useFamily()
  const hiddenCats = new Set(tax.categories.value.filter((c) => c.hidden).map((c) => c.name))

  let income = 0
  let expense = 0
  let count = 0

  for (const t of calcTransactions.value) {
    if (t.year !== year || t.month !== month) continue
    if (!fam.isMemberActive(t.memberId)) continue
    if (hiddenCats.has(t.category)) continue

    const amount = Number(t.amount) || 0
    const kind = flowKind(t)
    if (kind === null || kind === '저축') continue // 이체·저축·환불 상계는 수입·지출 어디에도 넣지 않는다
    if (kind === '수입') { income += amount; continue }
    if (isExcluded(t)) continue
    expense += amount
    count += 1
  }

  return { income, expense, net: income - expense, count }
}

function monthLabelOf(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`
}

/** 한 달 앞으로 (1월 → 전년 12월) */
function shiftMonth(year: number, month: number, by: number): { year: number; month: number } {
  const zero = year * 12 + (month - 1) + by
  return { year: Math.floor(zero / 12), month: (zero % 12 + 12) % 12 + 1 }
}

const periodComparison = computed<PeriodComparison>(() => {
  const y = filters.year
  const m = filters.month

  // 연 + 월 → 직전 달 / 전년 동월
  // 이번 달을 보고 있으면 아직 끝나지 않았으므로 직전 달·전년 동월도 오늘 날짜(일)까지만 센다.
  if (typeof y === 'number' && typeof m === 'number') {
    const prev = shiftMonth(y, m, -1)
    const ly = shiftMonth(y, m, -12)
    const cut = progressCutoff(y, m, new Date())
    const sfx = cutoffSuffix(cut, 'month')
    return {
      unit: 'month',
      partial: cut !== null,
      current: totalsFor(y, m, monthLabelOf(y, m)),
      previous: totalsFor(prev.year, prev.month, monthLabelOf(prev.year, prev.month) + sfx, cut && { month: prev.month, day: cut.day }),
      lastYear: totalsFor(ly.year, ly.month, monthLabelOf(ly.year, ly.month) + sfx, cut)
    }
  }

  // 연만 → 직전 해. 올해를 보고 있으면 지난해도 오늘 날짜(월/일)까지만 센다.
  if (typeof y === 'number') {
    const cut = progressCutoff(y, null, new Date())
    return {
      unit: 'year',
      partial: cut !== null,
      current: totalsFor(y, null, `${y}년`),
      previous: totalsFor(y - 1, null, `${y - 1}년` + cutoffSuffix(cut, 'year'), cut),
      lastYear: null
    }
  }

  // 전체 기간 — 비교 대상이 없다
  return {
    unit: null,
    partial: false,
    current: {
      label: '전체 기간',
      expense: expenseTotal.value,
      fixed: filtered.value.reduce((s, t) => s + (t.costType === '고정비' ? (Number(t.amount) || 0) : 0), 0),
      variable: filtered.value.reduce((s, t) => s + (t.costType === '변동비' ? (Number(t.amount) || 0) : 0), 0),
      income: incomeTotal.value,
      savings: savingsTotal.value,
      count: filtered.value.length
    },
    previous: null,
    lastYear: null
  }
})

/**
 * 증감률(%) — 기준값이 0이면 비율을 낼 수 없으므로 null.
 * (0 → 100,000원을 "+∞%"나 "+100%"로 적으면 거짓말이 된다)
 */
export function changeRate(current: number, base: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(base) || base === 0) return null
  return ((current - base) / Math.abs(base)) * 100
}

const availableYears = computed<number[]>(() => {
  const s = new Set<number>()
  transactions.value.forEach((t) => s.add(t.year))
  // 기본값이 현재 연도이므로, 해당 연도 데이터가 아직 없어도 선택지에 항상 포함한다.
  s.add(currentYear())
  return Array.from(s).sort()
})

/** 선택된 연도(또는 전체)에서 데이터가 있는 월(1..12) 목록 */
const availableMonths = computed<number[]>(() => {
  const s = new Set<number>()
  for (const t of transactions.value) {
    if (filters.year !== 'all' && t.year !== filters.year) continue
    s.add(t.month)
  }
  // 현재 연도를 보고 있을 때는 이번 달을 항상 선택지에 포함한다.
  if (filters.year === 'all' || filters.year === currentYear()) s.add(currentMonth())
  return Array.from(s).sort((a, b) => a - b)
})

/** 현재 기간 필터가 적용된 상태인지 (전체 기간이 아닌지) */
const hasPeriodFilter = computed<boolean>(() => filters.year !== 'all' || filters.month !== 'all')

/** 기간 필터를 해제해 전체 기간을 본다 */
function clearPeriodFilter() {
  filters.year = 'all'
  filters.month = 'all'
}

/** 기간 필터를 현재 연·월로 되돌린다 */
function resetPeriodFilter() {
  const p = defaultPeriodFilters()
  filters.year = p.year
  filters.month = p.month
}

/**
 * @deprecated 전체 거래를 파싱 결과로 "교체"하는 레거시 경로.
 * 멤버별 독립 저장을 위해 업로드는 useMemberUploads()의 임시 상태 → saveMemberTransactions() 경로를 사용한다.
 * (외부 호환을 위해 남겨두지만 앱 내부에서는 더 이상 호출하지 않는다.)
 */
/**
 * 업로드된 거래에 자동 분류 규칙(설정 > 분류 규칙)을 적용한다.
 * 규칙은 아직 분류되지 않은('기타') 거래에만 쓰고 환불 거래는 건드리지 않는다 — 파일에 적힌/사용자가 고른 카테고리를 덮어쓰지 않기 위해서다.
 *
 * 계산만 하고 **부작용이 없다**. 규칙이 정한 거래에는 autoRuleId 표시만 남기고, 규칙 태그·적용 횟수는
 * 저장이 끝난 뒤 commitAutoRuleEffects가 반영한다 — 파싱 단계의 id는 저장할 때 새로 발급되고,
 * 사용자가 미리보기만 보고 저장하지 않을 수도 있기 때문이다.
 */
export function applyAutoRules<T extends Transaction>(list: T[]): (T & AutoRuleMarked)[] {
  const ar = useAutoRules()
  if (ar.rules.value.length === 0) return list
  return list.map((t) => {
    // 미분류 카테고리(기본 '기타', 분류 규칙 > 거래에 적용에서 바꿀 수 있음)인 거래만
    if (!ar.isUnclassified(t.category)) return t
    // 금액·결제수단·파일 타입도 넘긴다 — 규칙의 추가 조건과 '자동' 유형 판정(수입 거래에 지출 규칙 금지)에 쓴다
    const hit = ar.resolve({ description: t.description, amount: t.amount, paymentMethod: t.paymentMethod, txType: t.fileType })
    if (!hit || hit.category === t.category) return t
    return { ...t, category: hit.category, paymentMethod: hit.paymentMethod || t.paymentMethod, costType: costTypeForCategory(hit.category), autoRuleId: hit.ruleId }
  })
}

/** applyAutoRules가 붙이는 임시 표시 — 저장 전에 떼어 낸다(영속 데이터에는 남지 않는다) */
export type AutoRuleMarked = { autoRuleId?: string }

/** 거래에서 autoRuleId 표시를 떼어 낸 사본과, 떼어 낸 규칙 id */
function unmark<T extends Transaction>(t: T & AutoRuleMarked): { tx: T; ruleId?: string } {
  if (!('autoRuleId' in t)) return { tx: t }
  const { autoRuleId, ...rest } = t
  return { tx: rest as unknown as T, ruleId: autoRuleId }
}

/**
 * 실제로 저장된 거래 중 규칙이 분류한 것(거래 id → 규칙 id)에 규칙 태그를 붙이고 적용 횟수를 센다.
 * 그 사이 지워진 규칙은 건너뛴다. 예전 업로드가 임시 id에 남긴 태그 잔재도 함께 정리한다.
 */
function commitAutoRuleEffects(applied: Map<string, string>) {
  const ar = useAutoRules()
  const meta = useTxMeta()
  const byId = new Map(ar.rules.value.map((r) => [r.id, r]))
  const hits = new Map<string, number>()
  for (const [txId, ruleId] of applied) {
    const rule = byId.get(ruleId)
    if (!rule) continue
    hits.set(ruleId, (hits.get(ruleId) ?? 0) + 1)
    if (rule.tags.length) meta.setTags(txId, [...meta.tagsOf(txId), ...rule.tags])
  }
  ar.addHits(hits)
  meta.pruneParseIdOrphans(new Set(transactions.value.map((t) => t.id)))
}

function setParseResult(r: ParseResult, name: string) {
  // 신규로 파싱된 거래는 모두 현재 primary 멤버로 태깅
  const fam = useFamily()
  const primaryId = fam.primaryMemberId.value ?? undefined
  const ruleOf = new Map<string, string>()
  const applied = applyAutoRules(r.transactions.map((t) => ({ ...t, memberId: t.memberId ?? primaryId }))).map((t) => {
    const { tx, ruleId } = unmark(t)
    if (ruleId) ruleOf.set(tx.id, ruleId)
    return tx
  })
  transactions.value = applied
  commitAutoRuleEffects(ruleOf)
  warnings.value = r.warnings
  detectedColumns.value = r.detectedColumns
  fileName.value = name
  loadedAt.value = new Date()
  const period = defaultPeriodFilters()
  filters.year = period.year
  filters.month = period.month
  filters.category = 'all'
  filters.payment = 'all'
  filters.costType = 'all'
  filters.search = ''
  registerDiscoveredTaxonomies(applied)
}

/**
 * 새로 발견된 카테고리의 유형 추정 — 파일의 '타입' 열(가장 많은 값)과 이름으로 판단한다.
 *  수입 → 수입 / 이체 → (저축·적금·투자 등 이름이면 저축, 아니면 이체) / 그 외 → 지출
 * 타입 열이 없는 파일은 예전처럼 지출이다. 이름이 기본 수입 카테고리면 수입으로 둔다.
 * 추정이 틀렸다면 설정 > 카테고리에서 유형을 바꾸면 모든 거래가 바로 따라간다.
 */
const SAVINGS_NAME_RE = /저축|적금|예금|투자|펀드|연금|청약|ISA|비상금/i
function inferCategoryType(name: string, byType: Map<string, number>): TxType {
  let top: string | null = null
  let n = 0
  for (const [k, v] of byType) if (v > n) { top = k; n = v }
  if (top === '수입') return '수입'
  if (top === '이체') return SAVINGS_NAME_RE.test(name) ? '저축' : '이체'
  if (top === '지출') return '지출'
  return (DEFAULT_INCOME_CATEGORIES as readonly string[]).includes(name) ? '수입' : '지출'
}

function registerDiscoveredTaxonomies(txs: Transaction[]) {
  const tax = useTaxonomies()
  const cats = new Map<string, Map<string, number>>()   // 카테고리 → (파일 타입 → 건수)
  const pays = new Set<string>()
  for (const t of toRaw(txs)) {   // 저장·불러오기 때마다 전체를 훑는다 — 반응형 프록시를 거치지 않는다
    if (t.category) {
      const m = cats.get(t.category) ?? new Map<string, number>()
      if (t.fileType) m.set(t.fileType, (m.get(t.fileType) ?? 0) + 1)
      cats.set(t.category, m)
    }
    if (t.paymentMethod) pays.add(t.paymentMethod)
  }
  // 새 카테고리만 등록된다(이미 있으면 addCategory가 거절) — 사용자가 정한 유형은 절대 덮어쓰지 않는다
  for (const [c, byType] of cats) tax.addCategory(c, false, inferCategoryType(c, byType))
  for (const p of pays) tax.addPayment(p)
}

function resetHere() {
  transactionsRepo.reset()   // 저장소도 함께 비운다 (autoPersist:false → storage.remove)
  warnings.value = []
  detectedColumns.value = {}
  fileName.value = ''
  loadedAt.value = null
  markSaved()
}

// ── 거래 단위 편집 ──

/**
 * 카테고리가 바뀌면 그 카테고리의 설정(고정비 여부)으로 구분(고정비/변동비)도 다시 맞춘다.
 * 구분은 거래마다 저장되는 값이라 카테고리만 바꾸면 고정비/변동비 집계가 예전 값으로 남기 때문이다.
 * (수입/지출은 카테고리 유형, 카테고리·결제수단 집계는 카테고리/결제수단 값에서 바로 계산되므로 따로 맞출 것이 없다)
 */
function costTypeForCategory(category: Category): CostType {
  return useTaxonomies().isFixedCategory(category) ? '고정비' : '변동비'
}

/**
 * 카테고리를 바꾼 거래를 돌려준다. 거래 카테고리를 바꾸는 편집 경로는 모두 이 함수를 지난다.
 *  - 구분(고정비/변동비)은 새 카테고리 설정을 따른다.
 *  - 수입 거래의 '지출 계산 제외'는 사용자가 켠 것이 아니라 enforceIncomeExclusion이 강제로 켠 것이므로,
 *    수입이 아닌 카테고리로 옮기면 함께 푼다. 그대로 두면 지출·저축 어디에도 집계되지 않는다
 *    (예: 수입 → 저축 카테고리로 바꾸고 저장해도 대시보드 저축 구성에 나타나지 않던 문제).
 *    환불 자동 제외(autoExcludeApplied)로 켜진 것은 그대로 둔다.
 */
function withCategory<T extends Transaction>(t: T, category: Category): T {
  const tax = useTaxonomies()
  const next: T = { ...t, category, costType: costTypeForCategory(category) }
  // 저축 인출 표시는 '저축 인출 > 그 카테고리'로 지정한 것이다 — 카테고리가 바뀌면 함께 푼다
  // (인출로 다시 지정하는 경로는 setSavingsWithdrawal이 이 함수 뒤에 표시를 다시 붙인다)
  if (t.savingsWithdrawal) delete next.savingsWithdrawal
  if (t.excluded === true && !t.autoExcludeApplied && tax.isIncomeCategory(t.category) && !tax.isIncomeCategory(category)) {
    next.excluded = false
  }
  return next
}

/**
 * 설정에서 카테고리의 '고정비' 체크가 바뀌면 그 카테고리 거래의 구분도 즉시 따라간다.
 * 이름이 바뀌거나 새로 생긴 카테고리는 비교 대상이 아니므로(체크 변화가 아님) 거래의 구분을 건드리지 않는다.
 */
const fixedSnapshot = () => new Map(useTaxonomies().categories.value.map((c) => [c.name, c.isFixed === true]))
let prevFixed = fixedSnapshot()
watch(
  () => useTaxonomies().categories.value,
  () => {
    const cur = fixedSnapshot()
    const flipped = new Map<string, CostType>()
    for (const [name, fixed] of cur) {
      if (prevFixed.has(name) && prevFixed.get(name) !== fixed) flipped.set(name, fixed ? '고정비' : '변동비')
    }
    prevFixed = cur
    if (flipped.size === 0) return
    transactions.value = transactions.value.map((t) => {
      const ct = flipped.get(t.category)
      return ct && t.costType !== ct ? { ...t, costType: ct } : t
    })
  },
  { flush: 'sync' }
)
type EditablePatch = Partial<Pick<Transaction, 'category' | 'paymentMethod' | 'costType' | 'note'>>

/**
 * 수입/지출 관리에서 미러링된 거래(ieSourceId)의 카테고리(와 그에 따른 수입/지출 구분)·결제수단·비고 편집을 **원본 항목에 되돌려 쓴다.**
 * 미러는 원본에서 매번 다시 만들어지므로(syncMirrorToDashboard) 대시보드 쪽만 고치면 즉시 원복된다.
 * 편집 함수가 배열을 교체하기 직전에 prev → next 차이를 넘기면 된다. 미러가 아닌 행은 건드리지 않는다.
 */
function propagateToIncomeExpense(prev: Transaction[], next: Transaction[]): void {
  const before = new Map(prev.filter((t) => t.ieSourceId).map((t) => [t.id, t]))
  if (before.size === 0) return
  const patches = new Map<string, IePatch>()
  const { isIncomeCategory } = useTaxonomies()
  for (const t of next) {
    const o = before.get(t.id)
    if (!o || !t.ieSourceId || o === t) continue
    const p = mirrorPatch(o, t, isIncomeCategory)
    if (p) patches.set(t.ieSourceId, p)
  }
  if (patches.size === 0) return
  incomeExpenseRepo.state.value = incomeExpenseRepo.state.value.map((e) => {
    const p = patches.get(e.id)
    return p ? { ...e, ...p } : e
  })
}


function updateTransaction(id: string, patch: EditablePatch): boolean {
  const idx = transactions.value.findIndex((t) => t.id === id)
  if (idx === -1) return false
  const next = transactions.value.slice()
  const { category, ...rest } = patch
  // 사용자가 직접 고른 카테고리 — 내용 기반 재분류가 덮어쓰지 않도록 표시한다
  next[idx] = { ...(category && category !== next[idx].category ? { ...withCategory(next[idx], category), categoryManual: true } : next[idx]), ...rest }
  propagateToIncomeExpense(transactions.value, next)
  transactions.value = next
  return true
}

/**
 * 여러 거래를 한 번에 고친다 (거래 id → 패치). 고친 거래 id를 돌려준다(없는 id는 빠진다).
 * updateTransaction을 건마다 부르면 그때마다 배열을 새로 만들고 동기 감시자(환불 짝 정리·자동 제외)가 거래 전체를 다시 훑는다 —
 * 규칙 일괄 적용처럼 수백 건을 고칠 때는 이 함수로 배열을 한 번만 바꾼다.
 */
function updateTransactions(patches: ReadonlyMap<string, EditablePatch>): string[] {
  if (patches.size === 0) return []
  const applied: string[] = []
  const next = transactions.value.map((t) => {
    const patch = patches.get(t.id)
    if (!patch) return t
    applied.push(t.id)
    const { category, ...rest } = patch
    return { ...(category && category !== t.category ? withCategory(t, category) : t), ...rest }
  })
  if (applied.length > 0) { propagateToIncomeExpense(transactions.value, next); transactions.value = next }
  return applied
}

/**
 * 거래의 날짜·금액·내용을 고친다 (규칙은 utils/txTable.ts applyCoreEdit).
 * 다른 편집처럼 메모리만 바꾸고 저장은 명시 저장이 맡는다. 미러 행은 거부한다.
 */
function editTransactionCore(id: string, edit: CoreEdit): { ok: boolean; changed: boolean; reason?: string } {
  // 대출 상환 분할(원금·이자)은 거래 금액을 나눈 값이라, 금액만 바뀌면 집계가 옛 분할 금액을 그대로 쓴다
  const splits = housingRepo.state.value.txSplits
  const r = applyCoreEdit(transactions.value, id, edit, (t) =>
    splits[splitKey(t.id)] ? '대출 상환 분할(원금·이자)이 걸린 거래입니다 — 아래 주택 칸에서 분할을 먼저 풀고 금액을 고쳐 주세요' : null
  )
  if (!r.ok) return { ok: false, changed: false, reason: r.reason }
  if (r.changed) transactions.value = r.list
  return { ok: true, changed: r.changed }
}

/** 이 거래에 직접 입력한 환불의 합계 */
function refundedOf(id: string): number {
  return manualRefunded.value.get(id) ?? 0
}

/** 이 거래에 환불을 입력할 수 없는 이유 — 입력할 수 있으면 null */
function refundBlockReason(t: Transaction): string | null {
  if (flowKind(t) !== '지출' || t.category === REFUND_CATEGORY) return '지출 거래에만 환불을 입력할 수 있습니다'
  if (housingRepo.state.value.txSplits[splitKey(t.id)]) return '대출 상환 분할(원금·이자)이 걸린 거래입니다'
  return null
}

/** 원래 결제에 연결된 환불 거래를 추가한다 (전액·일부). 원래 결제의 금액은 바꾸지 않는다 */
function addRefund(originId: string, input: { date: Date; amount: number; description?: string; paymentMethod?: string; note?: string; memberId?: string }): { ok: boolean; id?: string; reason?: string } {
  const o = transactions.value.find((t) => t.id === originId)
  if (!o) return { ok: false, reason: '원래 결제를 찾지 못했습니다' }
  const blocked = refundBlockReason(o)
  if (blocked) return { ok: false, reason: blocked }
  const left = o.amount - refundedOf(originId)
  if (!Number.isFinite(input.amount) || input.amount <= 0) return { ok: false, reason: '환불 금액은 0보다 커야 합니다' }
  if (input.amount > left) return { ok: false, reason: `환불할 수 있는 금액은 ${left.toLocaleString('ko-KR')}원까지입니다` }
  if (input.date.getTime() < new Date(o.date.getFullYear(), o.date.getMonth(), o.date.getDate()).getTime()) return { ok: false, reason: '환불 날짜가 결제일보다 빠릅니다' }
  const id = `manual-${input.date.getTime()}-${Math.random().toString(36).slice(2, 8)}`
  const tx: Transaction = {
    id, date: input.date, description: input.description?.trim() || `${o.description} 환불`, amount: input.amount, category: REFUND_CATEGORY,
    paymentMethod: input.paymentMethod || o.paymentMethod, costType: costTypeForCategory(REFUND_CATEGORY), memberId: input.memberId || o.memberId, refundOf: originId,
    ...(input.note?.trim() ? { note: input.note.trim() } : {}),
    ...deriveFields(input.date)
  }
  transactions.value = [...transactions.value, tx].sort((a, b) => a.date.getTime() - b.date.getTime())
  return { ok: true, id }
}

/** 이 거래를 나눌 수 없는 이유 — 나눌 수 있으면 null */
function splitBlockReason(t: Transaction): string | null {
  if (t.ieSourceId) return '수입/지출 관리에서 입력한 거래는 그 화면에서 두 건으로 나눠 입력해 주세요'
  if (flowKind(t) !== '지출' || t.category === REFUND_CATEGORY) return '지출 거래만 나눌 수 있습니다'
  if (housingRepo.state.value.txSplits[splitKey(t.id)]) return '대출 상환 분할(원금·이자)이 걸린 거래입니다'
  return null
}

/** 거래를 카테고리별로 나누거나(parts) 나누기를 푼다(null). 거래의 금액·카테고리는 바꾸지 않는다 */
function setSplits(id: string, parts: TxPart[] | null): { ok: boolean; reason?: string } {
  const t = transactions.value.find((x) => x.id === id)
  if (!t) return { ok: false, reason: '거래를 찾지 못했습니다' }
  const reason = parts ? splitBlockReason(t) ?? partsError(t.amount, parts) : null
  if (reason) return { ok: false, reason }
  const { splits: _drop, ...rest } = t
  const next: Transaction = parts ? { ...rest, splits: parts.map((p) => ({ category: p.category, amount: p.amount })) } : rest
  transactions.value = transactions.value.map((x) => (x.id === id ? next : x))
  return { ok: true }
}

function updateByDescription(description: string, patch: EditablePatch): number {
  if (!description) return 0
  let count = 0
  const next = transactions.value.map((t) => {
    if (t.description === description) {
      count++
      const { category, ...rest } = patch
      return { ...(category && category !== t.category ? withCategory(t, category) : t), ...rest }
    }
    return t
  })
  if (count > 0) { propagateToIncomeExpense(transactions.value, next); transactions.value = next }
  return count
}

// ── 결제수단 → 카테고리 자동 배정 ──
//
// 결제수단은 설정 화면에서 소비/저축 태그를 갖고, 태그별로 카테고리를 매핑할 수 있다.
// 그 매핑이 있는 결제수단이 거래에 선택되면 카테고리를 함께 맞춰준다.
//
// 규칙은 아래 두 함수에만 있다 (적용 경로가 늘어도 규칙은 한 곳이다):
//  - 매핑이 없는 결제수단은 아무 일도 하지 않는다 → 매핑을 쓰지 않는 사용자는 기존 동작 그대로다.
//  - 매핑이 있으면 현재 카테고리를 덮어쓴다. 단 **'환불' 거래는 건드리지 않는다** —
//    환불 카테고리는 음수 결제 취소 짝 매칭의 결과이므로 결제수단 때문에 바뀌면 안 된다.

/** 결제수단에 매핑된 카테고리 (없으면 undefined) — 판정은 useTaxonomies에 위임 */
function mappedCategoryOf(paymentMethod: PaymentMethod): Category | undefined {
  const name = (paymentMethod ?? '').trim()
  if (!name) return undefined
  return useTaxonomies().paymentMappedCategory(name)
}

/** 이 거래의 카테고리를 매핑으로 덮어써도 되는지 */
function mappingAppliesTo(t: Pick<Transaction, 'category'>): boolean {
  return t.category !== REFUND_CATEGORY
}

/**
 * 결제수단 매핑을 적용한 거래를 돌려준다. 바꿀 것이 없으면 **원본 객체 그대로** 반환한다
 * (참조가 유지되므로 불필요한 재렌더·변경 감지가 생기지 않는다).
 */
function withMappedCategory<T extends Transaction>(t: T): T {
  if (!mappingAppliesTo(t)) return t
  const mapped = mappedCategoryOf(t.paymentMethod)
  if (!mapped || mapped === t.category) return t
  return withCategory(t, mapped)
}

/**
 * 거래 목록 전체에 결제수단 매핑을 적용한다 (엑셀 업로드 결과처럼 일괄 처리용).
 * 바뀐 것이 없으면 입력 배열을 그대로 돌려준다.
 */
export function applyPaymentMappings<T extends Transaction>(txs: T[]): T[] {
  if (!Array.isArray(txs) || txs.length === 0) return txs
  let changed = 0
  const next = txs.map((t) => {
    const m = withMappedCategory(t)
    if (m !== t) changed++
    return m
  })
  return changed > 0 ? next : txs
}

/**
 * 이미 있는 거래에 결제수단 매핑을 소급 적용할 때의 대상인지.
 * 결제수단을 직접 고를 때와 달리 사용자가 거래를 하나하나 보지 않으므로 더 보수적으로 고른다:
 * 지출·저축 유형 거래만 바꾸고, 수입·이체·충전 거래는 두며(예: 같은 계좌로 들어온 급여가 '적금'이 되지 않게),
 * '환불' 거래도 건드리지 않는다.
 */
function backfillAppliesTo(t: Transaction): boolean {
  if (!mappingAppliesTo(t)) return false
  const type = useTaxonomies().categoryType(t.category)
  return type === '지출' || type === '저축'
}

/**
 * 설정에서 매핑한 카테고리를 그 결제수단의 기존 거래에 반영한다.
 * names를 주면 그 결제수단만, 생략하면 매핑이 있는 모든 결제수단이 대상이다. 바뀐 건수를 돌려준다.
 * persist가 true면 바뀐 거래를 곧바로 저장소에 저장한다 — 설정에서 매핑을 바꾸는 것은
 * "앞으로와 지금의 데이터를 이렇게 맞춰라"는 지시이므로, 거래내역에서 따로 '저장'을 누르지 않아도
 * 새로고침 후에도 반영된 상태가 유지되어야 한다. (저장하지 않은 다른 편집도 이때 함께 저장된다 —
 * 메뉴 이동 시 자동 저장과 같은 동작이다)
 */
function applyPaymentMappingToExisting(
  names?: readonly PaymentMethod[],
  opts: { persist?: boolean } = {}
): number {
  const only = names ? new Set(names) : null
  let count = 0
  const next = transactions.value.map((t) => {
    if (only && !only.has(t.paymentMethod)) return t
    if (!backfillAppliesTo(t)) return t
    const m = withMappedCategory(t)
    if (m !== t) count++
    return m
  })
  if (count > 0) {
    propagateToIncomeExpense(transactions.value, next)
    transactions.value = next
    if (opts.persist) saveToStorage()
  }
  return count
}

// 결제수단 → 카테고리 매핑이 **실제로 적용되는 값**이 바뀌면 그 결제수단의 기존 거래에 반영하고 저장한다.
// 설정 화면의 매핑 지정·태그 전환은 화면 쪽에서 즉시 반영(안내 문구용 건수 포함)하므로 여기서는 0건으로 끝나고,
// 그 밖의 경로 — 비활성 카테고리를 다시 활성화해 매핑이 되살아날 때, 다른 기기의 설정이 동기화로 들어올 때 —
// 도 빠짐없이 같은 규칙으로 데이터가 맞춰진다. 매핑 해제(값이 사라짐)는 앞으로의 자동 배정만 멈춘다.
function effectivePaymentMappings(): Map<string, string> {
  const tax = useTaxonomies()
  const m = new Map<string, string>()
  for (const name of tax.paymentNames.value) {
    const c = tax.paymentMappedCategory(name)
    if (c) m.set(name, c)
  }
  return m
}
if (typeof window !== 'undefined') {
  let prevMappings = effectivePaymentMappings()
  watch(
    () => [...effectivePaymentMappings()].map(([k, v]) => `${k}\u0000${v}`).join('\u0001'),
    () => {
      const now = effectivePaymentMappings()
      const changed = [...now].filter(([k, v]) => prevMappings.get(k) !== v).map(([k]) => k)
      prevMappings = now
      if (changed.length > 0 && transactions.value.length > 0) {
        applyPaymentMappingToExisting(changed, { persist: true })
      }
    }
  )
}

// 소급 적용이 생기기 전에 만들어 둔 매핑도 기존 거래에 한 번 반영한다 (이 브라우저에서 1회).
// 이후로는 매핑을 바꿀 때마다 설정 화면이 applyPaymentMappingToExisting을 부르므로 다시 돌 필요가 없다.
// 거래가 아직 없으면(첫 방문·동기화 전) 표시를 남기지 않아 데이터가 생긴 뒤에 적용된다.
const MAPPING_BACKFILL_KEY = 'expense:migr:payment-mapping-backfill:v1'
if (typeof window !== 'undefined' && !storage.has(MAPPING_BACKFILL_KEY) && transactions.value.length > 0) {
  applyPaymentMappingToExisting()
  storage.set(MAPPING_BACKFILL_KEY, true)
}

export interface PaymentUpdateResult {
  ok: boolean
  paymentMethod?: PaymentMethod
  /** 매핑에 의해 함께 바뀐 카테고리 (바뀌지 않았으면 undefined) */
  category?: Category
  reason?: string
}

/**
 * 한 거래의 결제수단을 변경한다. 그 결제수단에 카테고리 매핑이 있으면 카테고리도 함께 맞춘다.
 *
 * 항상 **단건 전용**이다 — 해당 인덱스 1개만 교체하므로 내용·결제수단이 같은 다른 거래는
 * 구조적으로 영향받을 수 없다. 실패 시 상태를 원복한다.
 */
function updatePaymentMethod(id: string, paymentMethod: PaymentMethod): PaymentUpdateResult {
  const idx = transactions.value.findIndex((t) => t.id === id)
  if (idx === -1) return { ok: false, reason: '거래를 찾을 수 없습니다. 목록을 새로고침해 주세요.' }

  const name = (paymentMethod ?? '').trim()
  if (!name) return { ok: false, reason: '결제수단 값이 비어 있습니다.' }

  const current = transactions.value[idx]!
  const mapped = mappingAppliesTo(current) ? mappedCategoryOf(name) : undefined
  const nextCategory = mapped && mapped !== current.category ? mapped : undefined

  if (current.paymentMethod === name && !nextCategory) {
    return { ok: true, paymentMethod: name }
  }

  const snapshot = transactions.value
  try {
    const arr = snapshot.slice()
    arr[idx] = { ...(nextCategory ? withCategory(current, nextCategory) : current), paymentMethod: name }
    propagateToIncomeExpense(snapshot, arr)
    transactions.value = arr
    return { ok: true, paymentMethod: name, category: nextCategory }
  } catch (e) {
    transactions.value = snapshot // 롤백
    return { ok: false, reason: (e as Error).message }
  }
}

// ── 지출 계산 제외 플래그 ──
//
// 항상 **단건 전용**이다. 내용·결제수단이 같은 다른 거래는 어떤 경우에도 함께 바뀌지 않는다
// (배열에서 해당 인덱스 1개만 교체하므로 구조적으로 불가능).

export interface ExcludeUpdateResult {
  ok: boolean
  /** 적용된 값 */
  excluded?: boolean
  /** 실제로 값이 바뀌었는지 (이미 같은 값이면 false) */
  changed?: boolean
  reason?: string
}

/**
 * 한 거래의 "지출 계산 제외" 플래그를 설정한다.
 * 거래는 삭제되지 않으며 목록에는 계속 표시된다. 실패 시 상태를 원복한다.
 */
function setExcluded(id: string, excluded: boolean): ExcludeUpdateResult {
  const idx = transactions.value.findIndex((t) => t.id === id)
  if (idx === -1) return { ok: false, reason: '거래를 찾을 수 없습니다. 목록을 새로고침해 주세요.' }

  const current = transactions.value[idx]!
  // 수입 거래는 항상 제외 상태다 — 해제 요청은 무시한다(UI에서도 체크박스가 비활성).
  if (isIncomeTransaction(current)) return { ok: true, excluded: true, changed: false }
  // 카테고리 설정으로 제외된 거래는 개별로 바꿀 수 없다 — 설정에서 카테고리 플래그를 해제해야 한다.
  if (isCategoryExcluded(current)) return { ok: true, excluded: true, changed: false }

  const next = excluded === true
  if (isExcluded(current) === next) return { ok: true, excluded: next, changed: false }

  const snapshot = transactions.value
  try {
    const arr = snapshot.slice()
    arr[idx] = { ...current, excluded: next } // 해당 인덱스 1건만 교체
    transactions.value = arr
    return { ok: true, excluded: next, changed: true }
  } catch (e) {
    transactions.value = snapshot // 롤백 — 실패 시 UI가 잘못 갱신되지 않게
    return { ok: false, reason: (e as Error).message }
  }
}

export interface BulkExcludeResult {
  ok: boolean
  /** 실제로 값이 바뀐 건수 */
  changed: number
  reason?: string
}

/**
 * 여러 거래의 "지출 계산 제외" 플래그를 한 번에 설정한다. (표의 전체 선택용)
 *
 * 대상은 **넘겨받은 id 목록으로만** 정해진다. 목록에 없는 거래는 원본 객체를 그대로 반환하므로
 * 내용·결제수단이 같아도 영향받지 않으며, 대상 거래도 excluded 외의 필드는 건드리지 않는다.
 */
function setExcludedMany(ids: string[], excluded: boolean): BulkExcludeResult {
  if (!Array.isArray(ids) || ids.length === 0) return { ok: true, changed: 0 }

  const targets = new Set(ids)
  const next = excluded === true
  const snapshot = transactions.value
  try {
    let changed = 0
    const arr = snapshot.map((t) => {
      if (!targets.has(t.id)) return t          // 대상 외 — 원본 그대로
      if (isIncomeTransaction(t)) return t      // 수입 거래 — 항상 제외 상태 유지
      if (isCategoryExcluded(t)) return t       // 카테고리 설정으로 제외 — 개별 변경 불가
      if (isExcluded(t) === next) return t      // 이미 같은 값 — 그대로
      changed++
      return { ...t, excluded: next }           // excluded만 변경, 나머지 필드 보존
    })
    if (changed > 0) transactions.value = arr
    return { ok: true, changed }
  } catch (e) {
    transactions.value = snapshot // 롤백
    return { ok: false, changed: 0, reason: (e as Error).message }
  }
}

// ── 일회성 지출 표시 ──
// 합계에는 그대로 남고, 평균·추이·월 비교의 "정상 기준선"에서만 빠진다 (지출제외와 별개).
// 미러 행(ieSourceId)에 붙여도 syncMirrorToDashboard가 기존 행 필드를 이어받으므로 유지된다.

/** 일회성으로 표시된 거래 id — 행마다 배열을 뒤지지 않도록 한 번만 모은다 */
const oneOffIds = computed<Set<string>>(() => new Set(transactions.value.filter((t) => t.oneOff === true).map((t) => t.id)))

/** 한 거래의 일회성 표시를 켜거나 끈다. 거래를 찾지 못하면 false (저장은 호출 쪽 — 다른 편집과 같다) */
function setOneOff(id: string, on: boolean): boolean {
  const idx = transactions.value.findIndex((t) => t.id === id)
  if (idx === -1) return false
  const cur = transactions.value[idx]!
  if ((cur.oneOff === true) === on) return true
  const arr = transactions.value.slice()
  const { oneOff: _drop, ...rest } = cur
  arr[idx] = (on ? { ...rest, oneOff: true } : rest) as Transaction
  transactions.value = arr
  return true
}

/** 여러 거래의 일회성 표시를 한 번에 켜거나 끈다. 바뀐 건수를 돌려준다 */
function setOneOffMany(ids: readonly string[], on: boolean): number {
  const targets = new Set(ids)
  let count = 0
  const next = transactions.value.map((t) => {
    if (!targets.has(t.id) || (t.oneOff === true) === on) return t
    count++
    const { oneOff: _drop, ...rest } = t
    return (on ? { ...rest, oneOff: true } : rest) as Transaction
  })
  if (count > 0) transactions.value = next
  return count
}

/**
 * 여러 거래의 결제수단을 한 번에 바꾼다. 카테고리 매핑은 한 건 변경(updatePaymentMethod)과 같은 규칙으로 따라간다.
 * 바뀐 건수와, 그중 매핑으로 카테고리까지 바뀐 건수를 돌려준다.
 */
function updatePaymentMany(ids: readonly string[], paymentMethod: PaymentMethod): { changed: number; recategorized: number } {
  const name = (paymentMethod ?? '').trim()
  const targets = new Set(ids)
  const out = { changed: 0, recategorized: 0 }
  if (!name || targets.size === 0) return out
  const mapped = mappedCategoryOf(name)
  const next = transactions.value.map((t) => {
    if (!targets.has(t.id) || t.paymentMethod === name) return t
    out.changed++
    const follow = mapped && mapped !== t.category && mappingAppliesTo(t) && !isBulkProtected(t)
    if (follow) out.recategorized++
    return { ...(follow ? withCategory(t, mapped) : t), paymentMethod: name }
  })
  if (out.changed > 0) { propagateToIncomeExpense(transactions.value, next); transactions.value = next }
  return out
}

/**
 * 일괄 편집을 실행하고 되돌리는 함수를 함께 돌려준다.
 * 되돌리기는 편집 뒤 손대지 않은 거래만 편집 전으로 돌린다 — 그 사이 다시 고친 거래는 지킨다 (utils/txTable.ts mergeUndoDelete).
 */
function withUndo<T>(run: () => T): { result: T; undo: () => void } {
  const before = transactions.value
  const result = run()
  const after = transactions.value
  return {
    result,
    undo: () => {
      const cur = transactions.value
      const next = mergeUndoDelete(cur, before, after, new Set())
      propagateToIncomeExpense(cur, next)
      transactions.value = next
    }
  }
}

// ── 선불 자산(지역화폐) 사용 표시 ──
//
// 원본 카드 거래는 **삭제·수정하지 않고** localCurrencyUsed/localCurrencyId 두 필드만 덧붙이거나 뗀다.
// 카테고리·금액·결제수단은 그대로. 사용 체크 시 excluded=true(지출 제외)도 함께 켜고, 해제 시 localCurrencyExcluded 마커가 있을 때만 원복한다.
// 어느 자산을 고를 수 있는지(활성·연결 여부)는 판정이 반응형 설정을 필요로 하므로
// useLocalCurrency().applyToTransaction()이 맡고, 여기서는 단건 쓰기만 한다.
// 항상 **단건 전용**이다 — 해당 인덱스 1개만 교체한다.

export interface LocalCurrencyUpdateResult {
  ok: boolean
  changed?: boolean
  reason?: string
}

/** currencyId가 문자열이면 해당 자산 사용으로 표시, null이면 표시를 뗀다. */
function setLocalCurrency(id: string, currencyId: string | null): LocalCurrencyUpdateResult {
  const idx = transactions.value.findIndex((t) => t.id === id)
  if (idx === -1) return { ok: false, reason: '거래를 찾을 수 없습니다. 목록을 새로고침해 주세요.' }

  const current = transactions.value[idx]!
  const nextId = typeof currencyId === 'string' && currencyId !== '' ? currencyId : null
  const sameId = (current.localCurrencyId ?? null) === nextId
  if (sameId && (current.localCurrencyUsed === true) === (nextId !== null)) {
    return { ok: true, changed: false }
  }

  const snapshot = transactions.value
  try {
    const arr = snapshot.slice()
    const { localCurrencyUsed: _u, localCurrencyId: _i, localCurrencyExcluded: _x, ...rest } = current
    if (nextId) {
      // 사용 체크 → '지출 제외' 자동 ON. 이미 제외 상태였다면(수동·중복/환불 자동·카테고리) 마커를 남기지 않아 해제 시 그대로 둔다.
      // 자산만 바꾸는 경우(이미 사용 중)에는 기존 마커를 유지한다.
      const wasLc = current.localCurrencyUsed === true
      const markerOn = wasLc ? current.localCurrencyExcluded === true : !isExcluded(current)
      arr[idx] = {
        ...rest,
        localCurrencyUsed: true,
        localCurrencyId: nextId,
        excluded: true,
        ...(markerOn ? { localCurrencyExcluded: true } : {})
      }
    } else {
      // 체크 해제 → 우리가 켠 제외만 원복
      arr[idx] = (current.localCurrencyExcluded === true ? { ...rest, excluded: false } : rest) as Transaction
    }
    transactions.value = arr
    return { ok: true, changed: true }
  } catch (e) {
    transactions.value = snapshot // 롤백
    return { ok: false, reason: (e as Error).message }
  }
}

// ── 거래 삭제 ──

export interface RemoveResult {
  ok: boolean
  /** 실제로 지워진 대시보드 거래 수 */
  removed: number
  /** 함께 지워진 수입/지출 관리 원본 항목 수 */
  removedFromIncomeExpense: number
  reason?: string
  /**
   * 방금 지운 거래(와 미러 원본)를 되살린다 — 삭제 직후 '되돌리기'용.
   * 삭제 뒤에 한 다른 편집은 그대로 두고 지운 행만 다시 넣은 뒤 저장한다.
   */
  undo?: () => { ok: boolean; restored: number; reason?: string }
}

type IncomeExpenseItem = (typeof incomeExpenseRepo.state.value)[number]

/** 지운 행을 되살린다. 순서는 삭제 전 순서를 따르고, 그 뒤에 생긴 행은 뒤에 붙인다 */
function restoreRemoved(
  doomed: Transaction[],
  doomedIe: IncomeExpenseItem[],
  ieSnapshot: IncomeExpenseItem[],
  snapshot: Transaction[],
  afterDelete: Transaction[],
  housing: TxHousingRecords | null
): { ok: boolean; restored: number; reason?: string } {
  const prevTx = transactions.value
  const prevIe = incomeExpenseRepo.state.value
  const prevHousing = housingRepo.state.value
  try {
    if (housing) housingRepo.state.value = reattachTxRecords(prevHousing, housing)
    // 1) 미러 원본을 먼저 되살린다 — 미러 동기화가 대시보드 행을 새로 만든다
    if (doomedIe.length > 0) {
      const back = new Map(doomedIe.map((e) => [e.id, e]))
      const cur = new Map(prevIe.map((e) => [e.id, e]))
      const ordered = ieSnapshot
        .filter((e) => cur.has(e.id) || back.has(e.id))
        .map((e) => cur.get(e.id) ?? back.get(e.id)!)
      const known = new Set(ieSnapshot.map((e) => e.id))
      incomeExpenseRepo.state.value = [...ordered, ...prevIe.filter((e) => !known.has(e.id))]
    }
    // 2) 대시보드 행 — 지운 행과, 삭제 때문에 정규화로 바뀐 짝 상대(환불 짝 등)를 삭제 전 상태로 (utils/txTable.ts)
    transactions.value = mergeUndoDelete(transactions.value, snapshot, afterDelete, new Set(doomed.map((t) => t.id)))

    const saved = saveToStorage()
    if (!saved.ok) {
      transactions.value = prevTx
      incomeExpenseRepo.state.value = prevIe
      if (housing) housingRepo.state.value = prevHousing
      return { ok: false, restored: 0, reason: saved.reason ?? '저장에 실패했습니다.' }
    }
    return { ok: true, restored: doomed.length }
  } catch (e) {
    transactions.value = prevTx
    incomeExpenseRepo.state.value = prevIe
    if (housing) housingRepo.state.value = prevHousing
    return { ok: false, restored: 0, reason: (e as Error).message }
  }
}

/** 지울 거래 중 수입/지출 관리에서 미러링된 거래 수 — 삭제 확인창에서 원본도 지워진다고 미리 알린다 */
function countMirrored(ids: readonly string[]): number {
  const set = new Set(ids)
  return transactions.value.reduce((n, t) => n + (set.has(t.id) && t.ieSourceId ? 1 : 0), 0)
}

/** 지울 거래 중 대출 상환 분할·주택 비용이 걸린 거래 수 — 그 기록도 함께 지워진다고 미리 알린다 */
function countHousingLinked(ids: readonly string[]): number {
  return detachTxRecords(housingRepo.state.value, ids).txCount
}

/**
 * 거래를 영구 삭제한다. 삭제 직후에만 결과의 undo()로 되살릴 수 있다 (화면을 떠나면 방법이 없다).
 *
 * 세 가지를 함께 처리한다:
 *  1) 수입/지출 관리에서 미러링된 거래(ieSourceId 보유)는 **원본 항목까지** 지운다.
 *     대시보드 쪽만 지우면 미러 동기화가 곧바로 되살리기 때문이다.
 *  2) 거래에 걸린 대출 상환 분할·납부 기록·주택 비용도 지운다 (주택 계산에 없는 거래가 남지 않게).
 *  3) 삭제 결과를 즉시 저장소에 반영한다 — 지운 거래가 새로고침 후 되살아나지 않도록.
 * 저장에 실패하면 메모리 상태를 원래대로 되돌려 화면과 저장소가 어긋나지 않게 한다.
 */
function removeTransactions(ids: string[]): RemoveResult {
  const noop: RemoveResult = { ok: true, removed: 0, removedFromIncomeExpense: 0 }
  if (!Array.isArray(ids) || ids.length === 0) return noop

  const targets = new Set(ids)
  const snapshot = transactions.value
  const doomed = snapshot.filter((t) => targets.has(t.id))
  if (doomed.length === 0) return noop

  const ieSnapshot = incomeExpenseRepo.state.value
  const housingSnapshot = housingRepo.state.value
  const housing = detachTxRecords(housingSnapshot, doomed.map((t) => t.id))
  const restoreHousing = () => { if (housing.txCount > 0) housingRepo.state.value = housingSnapshot }
  try {
    // 1) 미러 거래의 원본부터 제거 (동기화가 되살리지 못하게 먼저)
    const ieIds = new Set(doomed.map((t) => t.ieSourceId).filter((x): x is string => Boolean(x)))
    let removedFromIncomeExpense = 0
    const doomedIe = ieSnapshot.filter((t) => ieIds.has(t.id))
    if (ieIds.size > 0) {
      const nextIe = ieSnapshot.filter((t) => !ieIds.has(t.id))
      removedFromIncomeExpense = ieSnapshot.length - nextIe.length
      incomeExpenseRepo.state.value = nextIe
    }

    // 2) 대시보드 거래와 딸린 주택 기록 제거
    if (housing.txCount > 0) housingRepo.state.value = housing.state
    transactions.value = transactions.value.filter((t) => !targets.has(t.id))

    // 3) 즉시 영속화 — 실패하면 전부 원복
    const saved = saveToStorage()
    if (!saved.ok) {
      transactions.value = snapshot
      incomeExpenseRepo.state.value = ieSnapshot
      restoreHousing()
      return { ok: false, removed: 0, removedFromIncomeExpense: 0, reason: saved.reason ?? '저장에 실패했습니다.' }
    }

    // 정규화 감시자(flush:'sync')까지 끝난 삭제 직후 목록 — 되돌릴 때 "그 뒤 손대지 않은 행"을 가리는 기준
    const afterDelete = transactions.value
    let undone = false
    const undo = () => {
      if (undone) return { ok: true, restored: 0 }
      const r = restoreRemoved(doomed, doomedIe, ieSnapshot, snapshot, afterDelete, housing.txCount > 0 ? housing.removed : null)
      if (r.ok) undone = true
      return r
    }
    return { ok: true, removed: doomed.length, removedFromIncomeExpense, undo }
  } catch (e) {
    transactions.value = snapshot
    incomeExpenseRepo.state.value = ieSnapshot
    restoreHousing()
    return { ok: false, removed: 0, removedFromIncomeExpense: 0, reason: (e as Error).message }
  }
}

// ── 카테고리 변경: 단건 / 관련 거래 일괄 ──
//
// "관련 거래"의 판정은 utils/txTable.ts의 planRelated() 한 곳에만 있고, UI(건수)와 갱신(대상)이 같은 결과를 쓴다:
//  내용이 같고 · 같은 가족 소유이며 · 환불·환불 짝·저축 인출이 아닌 거래.
//  (예전에는 내용만 봐서 같은 가맹점의 환불 행까지 바뀌어 환불 짝이 풀리고 지출이 이중 집계됐고,
//   사이드바에서 체크 해제한 다른 가족의 거래까지 바뀌었다)
// 단건/일괄은 서로 다른 함수가 아니라 scope 인자로 명시적으로 구분하며,
// scope='single'은 오직 id로만 대상을 고르므로 내용·결제수단이 같아도 다른 행을 건드릴 수 없다.

/** 특정 거래의 일괄 변경 계획 (대상 id + 뺀 건수). 거래가 없으면 null */
function relatedPlanOf(id: string): RelatedPlan | null {
  const target = transactions.value.find((t) => t.id === id)
  return target ? planRelated(transactions.value, target, ownerOf) : null
}

/** 특정 거래와 관련된(= 일괄 변경 대상이 되는) 거래 목록 */
function relatedTransactions(id: string): Transaction[] {
  const ids = new Set(relatedPlanOf(id)?.ids ?? [])
  return transactions.value.filter((t) => ids.has(t.id))
}

/** 관련 거래 건수 (자기 자신 포함). 1이면 일괄 변경해도 단건과 동일하다. */
function countRelated(id: string): number {
  return relatedPlanOf(id)?.ids.length ?? 0
}

/** 카테고리 변경 범위 */
export type UpdateScope = 'single' | 'related'

export interface CategoryUpdateResult {
  ok: boolean
  scope: UpdateScope
  /** 실제로 값이 바뀐 건수 */
  updated: number
  category?: Category
  /** 일괄 변경의 기준이 된 내용 */
  description?: string
  reason?: string
}

/**
 * 카테고리를 지정한 범위로만 변경한다.
 * - scope 'single' : 해당 id 거래 1건만. 내용/결제수단이 같은 다른 거래는 절대 바뀌지 않는다.
 * - scope 'related': planRelated() 기준의 관련 거래 (같은 가족 · 환불·인출 제외).
 * 실패 시 상태를 원복해 UI가 잘못 갱신되지 않게 한다.
 */
function updateCategoryScoped(id: string, category: Category, scope: UpdateScope): CategoryUpdateResult {
  const fail = (reason: string): CategoryUpdateResult => ({ ok: false, scope, updated: 0, reason })

  if (scope !== 'single' && scope !== 'related') return fail('변경 범위가 올바르지 않습니다.')
  const name = (category ?? '').trim()
  if (!name) return fail('카테고리 값이 비어 있습니다.')

  const target = transactions.value.find((t) => t.id === id)
  if (!target) return fail('거래를 찾을 수 없습니다. 목록을 새로고침해 주세요.')

  const snapshot = transactions.value
  const scopeIds = new Set(scope === 'single' ? [id] : planRelated(snapshot, target, ownerOf).ids)
  try {
    let updated = 0
    const next = snapshot.map((t) => {
      if (!scopeIds.has(t.id) || t.category === name) return t
      updated++
      return { ...withCategory(t, name), categoryManual: true }
    })
    if (updated > 0) { propagateToIncomeExpense(snapshot, next); transactions.value = next }
    return { ok: true, scope, updated, category: name, description: target.description }
  } catch (e) {
    transactions.value = snapshot // 롤백
    return fail((e as Error).message)
  }
}

/**
 * 거래 1건을 저축 인출로 지정하거나(on) 인출 지정을 푼다(off). 카테고리가 다르면 함께 바꾼다.
 *
 * **항상 단건이다.** 카테고리 변경과 달리 '내용이 같은 거래 일괄 적용'을 두지 않는다 — 매달 납입 행과
 * 해지 행은 내용이 같은 경우가 많아, 일괄로 적용하면 납입까지 인출로 뒤집혀 저축 합계가 크게 틀어진다.
 */
function setSavingsWithdrawal(id: string, category: Category, on: boolean): { ok: boolean; changed: boolean; reason?: string } {
  const fail = (reason: string) => ({ ok: false, changed: false, reason })
  const name = (category ?? '').trim()
  if (!name) return fail('카테고리 값이 비어 있습니다.')
  const target = transactions.value.find((t) => t.id === id)
  if (!target) return fail('거래를 찾을 수 없습니다. 목록을 새로고침해 주세요.')
  if (on && useTaxonomies().categoryType(name) !== '저축') return fail(`'${name}'은(는) 저축 카테고리가 아닙니다.`)
  if (on && target.ieSourceId) return fail('수입/지출 관리에서 입력한 거래는 저축 인출로 지정할 수 없습니다.')
  if (target.category === name && (target.savingsWithdrawal === true) === on) return { ok: true, changed: false }

  const snapshot = transactions.value
  const next = snapshot.map((t) => {
    if (t.id !== id) return t
    const moved: Transaction = t.category === name ? { ...t } : { ...withCategory(t, name), categoryManual: true }
    if (on) moved.savingsWithdrawal = true
    else delete moved.savingsWithdrawal
    return moved
  })
  propagateToIncomeExpense(snapshot, next)
  transactions.value = next
  return { ok: true, changed: true }
}

/**
 * 여러 거래의 카테고리를 한 번에 바꾼다 (데이터 점검의 일괄 분류용). 대상은 넘겨받은 id 목록으로만 정해진다.
 * 구분(고정비/변동비)도 새 카테고리 설정을 따른다. 바뀐 건수를 돌려준다.
 */
function updateCategoryMany(ids: readonly string[], category: Category): number {
  const name = (category ?? '').trim()
  if (!name || ids.length === 0) return 0
  const targets = new Set(ids)
  let count = 0
  const next = transactions.value.map((t) => {
    if (!targets.has(t.id) || t.category === name) return t
    count++
    return { ...withCategory(t, name), categoryManual: true }
  })
  if (count > 0) { propagateToIncomeExpense(transactions.value, next); transactions.value = next }
  return count
}

/**
 * 환불 판정을 지금 규칙으로 다시 했을 때의 결과 (데이터 점검 > 환불 다시 판정). 적용은 하지 않는다.
 * 수입/지출 관리에서 미러링된 수기 거래는 대상이 아니다. transactions는 전체 거래 배열 기준이다.
 */
function planRefundReclassify(): ReclassifyResult {
  const tax = useTaxonomies()
  const own = transactions.value.filter((t) => !t.ieSourceId)
  const r = reclassifyRefunds(own, { isExpenseCategory: (name) => tax.categoryType(name) === '지출' })
  if (r.transactions === own) return { ...r, transactions: transactions.value }
  const byId = new Map(r.transactions.map((t) => [t.id, t]))
  return { ...r, transactions: transactions.value.map((t) => byId.get(t.id) ?? t) }
}

function remapCategory(from: Category, to: Category): number {
  if (from === to) return 0
  if (filters.category === from) filters.category = to // 걸어 둔 필터가 옛 이름에 남아 목록이 비지 않게
  let count = 0
  const next = transactions.value.map((t) => {
    const parted = remapParts(t, from, to)
    if (parted.category === from) { count++; return withCategory(parted, to) }
    if (parted !== t) count++
    return parted
  })
  if (count > 0) transactions.value = next
  return count
}

function remapPayment(from: PaymentMethod, to: PaymentMethod): number {
  if (from === to) return 0
  if (filters.payment === from) filters.payment = to // 걸어 둔 필터가 옛 이름에 남아 목록이 비지 않게
  let count = 0
  const next = transactions.value.map((t) => {
    if (t.paymentMethod === from) { count++; return { ...t, paymentMethod: to } }
    return t
  })
  if (count > 0) transactions.value = next
  return count
}

function reapplyDescriptionRules(): number {
  let changed = 0
  const next = transactions.value.map((t) => {
    // 내용 기반 룰은 아직 분류되지 않은('기타') 거래에만 적용한다.
    // 엑셀 업로드 시점에 parseExcel이 이미 룰을 적용했으므로, 여기서 사용자가 직접 고른
    // 카테고리까지 덮어쓰면 안 된다. (예전에는 대시보드 화면에 들어올 때마다 실행되어
    // "출금 내역"/"입금 내역" 거래의 카테고리를 바꿔 저장해도 '입출금'으로 되돌아갔다)
    if (t.category !== '기타') return t
    // 사용자가 일부러 '기타'로 고른 거래는 건드리지 않는다 (거래를 추가·삭제할 때마다 규칙 카테고리로 되돌아가던 문제)
    if (t.categoryManual) return t
    const newCat = classifyCategory(t.category, t.description)
    if (newCat !== t.category) { changed++; return withCategory(t, newCat) }
    return t
  })
  if (changed > 0) transactions.value = next
  return changed
}

function countByCategory(name: Category): number {
  return transactions.value.reduce((n, t) => n + (t.category === name || t.splits?.some((p) => p.category === name) ? 1 : 0), 0)
}
function countByPayment(name: PaymentMethod): number {
  return transactions.value.reduce((n, t) => n + (t.paymentMethod === name ? 1 : 0), 0)
}

// ── 수기 추가 ──

/**
 * 'YYYY-MM-DD'는 **현지 날짜**로 읽는다. `new Date('2026-01-01')`은 UTC 자정이라
 * UTC보다 느린 시간대에서는 하루 전(12/31)·전월로 저장된다. 다른 형식은 Date 파서에 맡긴다.
 */
function parseLocalDate(s: string): Date {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s.trim())
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(s)
}

export interface NewTransactionInput {
  date: Date | string
  description: string
  amount: number
  category?: Category
  paymentMethod?: PaymentMethod
  costType?: CostType
  note?: string
  /** 올린 사람 — 없거나 표시 중이 아닌 구성원이면 업로드 대상 (useFamily.resolveEntryMember) */
  memberId?: string
}

function addTransaction(input: NewTransactionInput): Transaction | null {
  const d = input.date instanceof Date ? input.date : parseLocalDate(input.date)
  if (isNaN(d.getTime())) return null
  const amt = Number(input.amount)
  if (!Number.isFinite(amt) || amt <= 0) return null

  const description = (input.description ?? '').trim() || '(내용 없음)'
  const pickedPayment = (input.paymentMethod ?? '').trim()
  // 카테고리 결정 순서는 업로드와 같다: 고른 카테고리 > 결제수단 매핑 > 분류 규칙 > '기타'.
  // 폼은 카테고리 기본값이 '기타'라서 '기타'(와 미분류로 지정한 카테고리)는 "고르지 않음"으로 본다.
  const ar = useAutoRules()
  const picked = (input.category ?? '').trim()
  const chosen = picked && picked !== '기타' && !ar.isUnclassified(picked) ? picked : ''
  const mapped = chosen ? undefined : mappedCategoryOf(pickedPayment || '기타결제')
  // 수기 입력은 거래 유형을 모르므로 유형 조건은 보지 않고, 금액·결제수단 조건은 본다
  const ruleHit = chosen || mapped ? null : ar.resolve({ description, amount: Math.abs(amt), paymentMethod: pickedPayment || '기타결제' })
  const category = chosen || mapped || ruleHit?.category || picked || '기타'
  // 규칙의 결제수단은 사용자가 결제수단을 고르지 않았을 때(기본값)만 채운다
  const paymentMethod = (pickedPayment && pickedPayment !== '기타결제' ? pickedPayment : ruleHit?.paymentMethod) || pickedPayment || '기타결제'
  // 매핑·규칙이 카테고리를 정했으면 고정/변동도 그 카테고리를 따른다 (사용자가 '고정비'를 고른 경우는 존중).
  // 카테고리를 직접 골랐으면 폼의 구분을 그대로 쓴다 — 폼이 카테고리에 맞춰 채우고 사용자가 바꿀 수 있다
  const costType: CostType = input.costType === '고정비' ? '고정비'
    : mapped || ruleHit ? costTypeForCategory(category) : input.costType ?? costTypeForCategory(category)

  const id = `manual-${d.getTime()}-${Math.random().toString(36).slice(2, 8)}`
  const fam = useFamily()
  const tx: Transaction = {
    id, date: d, description, amount: Math.abs(amt),
    // 내용 기반 분류('출금 내역' → 입출금)는 사용자가 카테고리를 고르지 않았을 때만 적용한다
    category: chosen || classifyCategory(category, description),
    paymentMethod, costType,
    note: input.note?.trim() || undefined,
    // 업로드와 같은 대상 — 주 멤버가 체크 해제돼 있으면 체크된 가족 중 첫 번째.
    // 주 멤버로 고정하면 화면에 보이지 않는 가족에게 들어가 "추가됨"인데 표에서 사라진다.
    memberId: fam.resolveEntryMember(input.memberId),
    ...deriveFields(d)
  }
  // 날짜 순서를 유지해 끼워 넣는다 (업로드·미러 동기화도 날짜순으로 저장한다)
  const list = transactions.value
  let at = list.length
  while (at > 0 && list[at - 1]!.date.getTime() > d.getTime()) at--
  transactions.value = [...list.slice(0, at), tx, ...list.slice(at)]
  // 입출금 예외(classifyCategory)가 규칙을 이기면 규칙이 쓰인 것이 아니다
  if (ruleHit && tx.category === ruleHit.category) commitAutoRuleEffects(new Map([[id, ruleHit.ruleId]]))
  return tx
}

// ── 멤버 단위 조회/저장 ──
//
// 저장소는 "memberId가 태깅된 단일 거래 배열"이다. 멤버별 저장이란
// 그 배열에서 해당 멤버의 행만 교체(또는 추가)하고 나머지 멤버의 행은 손대지 않는 것을 뜻한다.
// 따라서 멤버별 데이터는 서로 완전히 독립적이며, 화면 표시(filtered)에서만 활성 멤버 기준으로 합산된다.

/** 거래의 소속 멤버. 태깅이 없는 레거시 거래는 주 멤버 소속으로 간주한다(isMemberActive와 동일 규칙). */
function ownerOf(t: Transaction): string | undefined {
  return t.memberId ?? (useFamily().primaryMemberId.value ?? undefined)
}

/**
 * 화면에 보일 올린 사람. 삭제된 구성원의 거래는 기준 멤버로 보여 준다.
 * 저장(planMemberSave)은 ownerOf를 쓴다 — 여기처럼 합치면 기준 멤버의 '교체 저장'이 삭제된 구성원의 거래까지 지운다.
 */
function displayOwnerOf(t: Transaction): string | undefined {
  return useFamily().resolveOwner(t.memberId)
}

/** 특정 멤버에게 귀속된 거래 목록 (메모리 기준 = 저장소와 동일) */
function transactionsOf(memberId: string): Transaction[] {
  return transactions.value.filter((t) => ownerOf(t) === memberId)
}

function countOfMember(memberId: string): number {
  return transactionsOf(memberId).length
}

/** 그 멤버의 직접 입력 거래 수 — 교체 저장해도 지워지지 않는다 */
function directCountOfMember(memberId: string): number {
  return transactionsOf(memberId).filter(isDirectEntry).length
}

/** 특정 멤버의 마지막 저장 메타 */
function memberMeta(memberId: string) {
  return repoMemberMeta(memberId)
}

export type SaveMode = 'replace' | 'append'

export interface MemberSaveResult {
  ok: boolean
  /** 저장된 해당 멤버의 총 건수 */
  count: number
  /** 저장소 전체 건수 */
  total: number
  /** replace 모드에서 교체(제거)된 기존 건수 */
  replaced: number
  /** 이미 있는 거래와 같아 건너뛴 파일 행 수 (append는 기존 업로드, 두 모드 모두 직접 입력한 거래) */
  skipped: number
  /** replace 모드에서 지우지 않고 남긴 직접 입력 거래 수 */
  kept: number
  /** replace 모드에서 사용자가 고친 내용을 새 행으로 옮긴 거래 수 */
  carried: number
  reason?: string
}

/** 업로드 저장 계획 — 저장(saveMemberTransactions)과 저장 전 미리보기(previewMemberSave)가 같은 계산을 쓴다 */
interface MemberSavePlan {
  others: Transaction[]
  mine: Transaction[]
  ruleOf: Map<string, string>
  /** 새로 들어가는 거래 (기존 거래의 id를 이어받지 않은 행) */
  created: Transaction[]
  /** 교체 저장에서 파일에 없어 사라지는 기존 업로드 거래 */
  removed: Transaction[]
  /** 교체 저장에서 기존 거래와 같은 것으로 이어진 행 수 (고친 내용을 옮긴 행 포함) */
  same: number
  replaced: number
  skipped: number
  kept: number
  carried: number
}

export interface MemberSavePreview {
  created: number
  same: number
  carried: number
  skipped: number
  kept: number
  removed: Transaction[]
}

/** 지금 저장하면 무엇이 바뀌는지 — 상태를 바꾸지 않는다 */
function previewMemberSave(memberId: string, incoming: Transaction[], mode: SaveMode): MemberSavePreview {
  const p = planMemberSave(memberId, incoming, mode)
  return { created: p.created.length, same: p.same, carried: p.carried, skipped: p.skipped, kept: p.kept, removed: p.removed }
}

/**
 * 업로드된 임시 거래를 "해당 멤버에게만" 영속화한다.
 * - replace: 그 멤버의 기존 업로드 거래를 새 데이터로 교체 (다른 멤버 데이터는 그대로).
 *   파일에 같은 거래가 있으면 id와 직접 고친 내용을 이어받는다 (utils/replaceCarry.ts)
 * - append : 그 멤버의 기존 거래에 추가 (날짜·내용·금액·부호·결제수단이 같은 행은 기존 건수만큼 건너뜀 — 업로드 원본 값 기준)
 * 두 모드 모두 직접 입력한 거래는 남기고, 같은 거래가 파일에 있으면 파일 쪽 행을 건너뛴다 (utils/directEntry.ts)
 */
function saveMemberTransactions(
  memberId: string | null | undefined,
  incoming: Transaction[],
  name: string,
  mode: SaveMode = 'replace'
): MemberSaveResult {
  const empty: MemberSaveResult = { ok: false, count: 0, total: transactions.value.length, replaced: 0, skipped: 0, kept: 0, carried: 0 }
  if (!memberId) {
    return { ...empty, reason: '가족 구성원이 선택되지 않았습니다.' }
  }
  if (!Array.isArray(incoming) || incoming.length === 0) {
    return { ...empty, reason: '저장할 데이터가 없습니다.' }
  }
  const { others, mine, ruleOf, replaced, skipped, kept, carried } = planMemberSave(memberId, incoming, mode)
  const merged = [...others, ...mine].sort((a, b) => a.date.getTime() - b.date.getTime())
  const r = repoSaveTransactions(merged, name || fileName.value, {
    memberId,
    fileName: name,
    count: mine.length
  })
  if (!r.ok) {
    return { ...empty, reason: r.reason ?? '저장에 실패했습니다.' }
  }

  transactions.value = merged
  fileName.value = name || fileName.value
  loadedAt.value = new Date()
  lastSavedAt.value = new Date()
  registerDiscoveredTaxonomies(mine)
  markSaved()   // 방금 저장한 배열이 곧 메모리 상태다
  // 중복으로 건너뛴 행은 저장되지 않았으므로 빠진다
  commitAutoRuleEffects(new Map(mine.filter((t) => ruleOf.has(t.id)).map((t) => [t.id, ruleOf.get(t.id)!])))

  return { ok: true, count: mine.length, total: merged.length, replaced, skipped, kept, carried }
}

function planMemberSave(memberId: string, incoming: Transaction[], mode: SaveMode): MemberSavePlan {
  const others = transactions.value.filter((t) => ownerOf(t) !== memberId)
  const existing = transactions.value.filter((t) => ownerOf(t) === memberId)

  // 새로 들어온 행은 멤버 스코프로 재태깅 + ID 재발급.
  // (parseExcel의 ID는 행 인덱스 기반이라 멤버 간 충돌 가능 — 반드시 네임스페이스를 준다.)
  // 분류 규칙 표시(autoRuleId)는 여기서 떼어 내 새 id 기준으로 모아 둔다 — 저장이 성공하면 태그·적용 횟수에 반영.
  const stamp = Date.now().toString(36)
  const ruleOf = new Map<string, string>()
  const direct = existing.filter(isDirectEntry)
  const uploaded = existing.filter((t) => !isDirectEntry(t))
  // 교체: 기존 거래와 같은 행은 기존 id를 이어받는다 — 태그·대출 분할·주택 비용이 id로 이어져 있다
  const oldOf = mode === 'replace' ? matchReplaced(uploaded, incoming) : new Map<string, Transaction>()
  const oldById = new Map([...oldOf.values()].map((t) => [t.id, t]))
  const newIdOf = new Map<string, string>(incoming.map((t, i) => [t.id, oldOf.get(t.id)?.id ?? `${memberId}::${stamp}::${i}`]))
  const tagged: Transaction[] = (incoming as (Transaction & AutoRuleMarked)[]).map((t) => {
    const { tx, ruleId } = unmark(t)
    const id = newIdOf.get(tx.id)!
    // 사용자가 카테고리를 직접 고른 거래에는 규칙 결과를 쓰지 않는다
    if (ruleId && !oldById.get(id)?.categoryManual) ruleOf.set(id, ruleId)
    // 환불 짝이 가리키는 상대 id도 새 id로 옮긴다 (안 옮기면 짝 정리가 상대를 '삭제됨'으로 보고 표시를 푼다)
    const peer = tx.refundPeer ? newIdOf.get(tx.refundPeer) : undefined
    const peers = tx.refundPeers?.map((p) => newIdOf.get(p)).filter((p): p is string => !!p)
    return { ...tx, memberId, id, ...(tx.refundPeer ? { refundPeer: peer } : {}), ...(tx.refundPeers ? { refundPeers: peers } : {}) }
  })

  let fresh = tagged
  let skipped = 0
  if (mode === 'append') {
    // 기존에 같은 키가 n건 있으면 새 파일의 같은 키는 n건까지만 중복으로 본다 (utils/dupKey.ts)
    const picked = pickAppendable(uploaded, tagged)
    fresh = picked.added
    skipped = picked.skipped
  }
  const matched = matchDirectEntries(direct, fresh, uploaded, (t) => isIncomeTransaction(t) || isSavingsWithdrawal(t))
  const result = dropMatchedRows(direct, fresh, matched)
  skipped += matched.size
  const replaced = mode === 'append' ? 0 : uploaded.length
  const kept = mode === 'append' ? 0 : direct.length
  // 직접 입력 거래와의 비교는 파일 원본 값으로 끝냈으므로, 고친 내용은 여기서 옮긴다
  let carried = 0
  const added = result.added.map((t) => {
    const old = oldById.get(t.id)
    if (!old) return t
    const next = carryUserEdits(old, t, isIncomeTransaction)
    if (next !== t) carried++
    return next
  })
  const mine = [...(mode === 'append' ? uploaded : []), ...result.direct, ...added]
  const addedIds = new Set(added.map((t) => t.id))
  const created = added.filter((t) => !oldById.has(t.id))
  return {
    others, mine, ruleOf, created,
    removed: mode === 'append' ? [] : uploaded.filter((t) => !addedIds.has(t.id)),
    same: added.length - created.length,
    replaced, skipped, kept, carried
  }
}

// ── 영속화 ──
/**
 * 현재 메모리 상태를 그대로 저장한다.
 * 저장이 성공하면 저장소에서 파생되는 것들도 같은 데이터 기준으로 맞춘다:
 *  - 멤버별 저장 메타(건수·저장시각) — 편집으로 건수가 바뀌어도 가족 패널이 옛 값을 보이지 않도록
 *  - 카테고리/결제수단 목록 — 편집 중 생긴 값이 필터·설정 화면에서 누락되지 않도록
 *  - 미저장 변경 표시 해제
 * 이로써 저장 직후에는 화면의 모든 합계·요약이 "가장 최근 저장된 데이터"와 일치한다.
 */
function saveToStorage(): { ok: boolean; count: number; reason?: string } {
  const txs = transactions.value
  const r = repoSaveTransactions(txs, fileName.value, undefined, memberCountsOf(txs))
  if (r.ok) {
    lastSavedAt.value = new Date()
    registerDiscoveredTaxonomies(txs)
    markSaved()
  }
  return r
}

function loadFromStorage(): { ok: boolean; count: number } {
  const before = transactions.value.length
  transactionsRepo.load()
  const meta = transactionsMetaRepo.state.value
  fileName.value = meta?.fileName ?? ''
  if (meta?.savedAt) lastSavedAt.value = new Date(meta.savedAt)
  loadedAt.value = transactions.value.length > 0 ? new Date() : null
  if (transactions.value.length > 0) registerDiscoveredTaxonomies(transactions.value)
  markSaved()
  return { ok: true, count: transactions.value.length - before }
}

/**
 * **현재 메모리 상태**를 저장소에 쓰지 않고 백업 형식으로 만들어 돌려준다.
 *
 * 대시보드 거래는 '저장' 버튼을 눌러야만 localStorage에 기록되므로, 백업이 저장소만 읽으면
 * 아직 저장하지 않은 편집·추가·삭제와 **수입/지출 관리에서 미러링된 거래**가 파일에서 빠진다.
 * 내보내기는 이 스냅샷을 써서 "화면에 보이는 그대로"를 담는다 (저장소는 건드리지 않는다).
 *
 * 반환 형태는 저장소 키 → 값이라 백업 모듈이 그대로 덮어쓰기만 하면 된다.
 */
function exportSnapshot(): Record<string, unknown> {
  const txs = transactions.value
  const counts = memberCountsOf(txs)
  const prevByMember = transactionsMetaRepo.state.value?.byMember ?? {}
  const snapshotAt = new Date().toISOString()

  const byMember: Record<string, MemberMeta> = {}
  for (const [id, count] of Object.entries(counts)) {
    byMember[id] = {
      savedAt: snapshotAt,
      fileName: prevByMember[id]?.fileName ?? fileName.value,
      count
    }
  }

  return {
    [transactionsRepo.key]: serializeTransactions(txs, fileName.value),
    [transactionsMetaRepo.key]: {
      savedAt: snapshotAt,
      fileName: fileName.value,
      count: txs.length,
      byMember
    } satisfies MetaShape
  }
}

function clearStorageHere(): void {
  repoClearTransactions()
  fileName.value = ''
  lastSavedAt.value = null
  loadedAt.value = null
  markSaved()
}

// 모듈 초기화 시 한 번 더 분류 자동 등록 (auto-load는 이미 repo 생성 시 수행됨)
if (transactions.value.length > 0) registerDiscoveredTaxonomies(transactions.value)

export function useExpenses() {
  return {
    transactions,
    planRefundReclassify,
    filtered,
    filteredAll,
    filteredAllCalc,
    calcTransactions,
    incomeFiltered,
    incomeTotal,
    expenseTotal,
    netTotal,
    savingsFiltered,
    savingsTotal,
    savingsSummary,
    savingsRate,
    excludedCount,
    excludedAmount,
    isExcluded,
    isCategoryExcluded,
    isIncomeTransaction,
    isRefund,
    isRefundCategory,
    refundLinkOf,
    isRefundOffset,
    isAccountInflow,
    isNegativeAmount,
    flowKind,
    isSavingsFlow,
    refundCount,
    refundAmount,
    setExcluded,
    setExcludedMany,
    oneOffIds,
    setOneOff,
    setOneOffMany,
    updatePaymentMany,
    withUndo,
    setLocalCurrency,
    removeTransactions,
    countMirrored,
    countHousingLinked,
    warnings,
    detectedColumns,
    fileName,
    loadedAt,
    lastSavedAt,
    unsavedChanges,
    filters,
    periodComparison,
    monthSummary,
    changeRate,
    availableYears,
    availableMonths,
    hasPeriodFilter,
    clearPeriodFilter,
    resetPeriodFilter,
    setParseResult,
    reset,
    updateTransaction,
    updateTransactions,
    updateByDescription,
    updatePaymentMethod,
    mappedCategoryOf,
    applyPaymentMappingToExisting,
    applyPaymentMappings,
    relatedPlanOf,
    relatedTransactions,
    countRelated,
    updateCategoryScoped,
    setSavingsWithdrawal,
    isSavingsWithdrawal,
    savingsAmountOf,
    updateCategoryMany,
    editTransactionCore,
    splitBlockReason,
    refundedOf,
    refundBlockReason,
    addRefund,
    setSplits,
    toCalcRows,
    calcFilter,
    remapCategory,
    remapPayment,
    reapplyDescriptionRules,
    countByCategory,
    countByPayment,
    addTransaction,
    transactionsOf,
    ownerOf,
    displayOwnerOf,
    countOfMember,
    directCountOfMember,
    memberMeta,
    saveMemberTransactions,
    previewMemberSave,
    saveToStorage,
    loadFromStorage,
    exportSnapshot,
    clearStorage
  }
}

// 초기화는 이 기기에만 적용한다. 다른 기기 반영은 설정 > 기기 동기화의 '동기화 저장'으로 (utils/syncEngine.ts localOnly)
function reset(...args: Parameters<typeof resetHere>): ReturnType<typeof resetHere> {
  return localOnly(() => resetHere(...args))
}
function clearStorage(...args: Parameters<typeof clearStorageHere>): ReturnType<typeof clearStorageHere> {
  return localOnly(() => clearStorageHere(...args))
}
