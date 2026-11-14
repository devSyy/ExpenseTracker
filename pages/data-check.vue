<script setup lang="ts">
// 데이터 점검 — 집계를 흔드는 거래를 찾아 바로잡는다.
//  ① 이체 미분류 : '입금 내역/출금 내역'·개인 송금을 급여/내 계좌/타인 송금/기타로 일괄 분류 (+ 규칙 저장)
//  ①-2 계좌 간 이체 : A통장 출금 ↔ B통장 입금 짝(같은 금액·1일 이내)을 추천 → 두 행을 함께 계좌이체로
//  ② 급여 탐지   : 매달 비슷한 날짜·금액의 입금을 급여 후보로 제안 → 급여 분류, 정기 거래 등록
//  ③ 수집 공백   : 결제수단별 월 건수 급감 = 연동 누락 의심 (소비 감소로 오독하지 않게)
//  ④ 환불 다시 판정 : 저장된 거래를 지금 환불 규칙(부호 규약 판별·이체 제외)으로 다시 판정 → 미리보기 후 적용
//                     (예전 판정은 '음수 = 지출' 통장 내역에서 결제를 환불로, 송금을 환불로 바꾸곤 했다)
// 판정은 utils/dataCheck.ts(순수 함수)에 있고, 여기서는 화면과 적용만 맡는다.
import { computed, reactive, ref, watch } from 'vue'
import { useExpenses } from '~/composables/useExpenses'
import { useTaxonomies } from '~/composables/useTaxonomies'
import { useAutoRules } from '~/composables/useAutoRules'
import { useRecurring } from '~/composables/useRecurring'
import { useFamily } from '~/composables/useFamily'
import { useTriageDismissed } from '~/composables/useTriageDismissed'
import { TRIAGE_TARGETS, DEFAULT_UNCLASSIFIED, splitTriage, detectOwnTransferPairs, detectSalary, detectCollectionGaps, monthlyCounts, type TriageChoice, type TriageGroup, type SalaryCandidate } from '~/utils/dataCheck'
import { TRANSFER_CATEGORY } from '~/utils/types'
import { formatKRW, formatDate } from '~/utils/format'
import { todayYmd } from '~/utils/format'
import { withBackupHint } from '~/utils/backupHint'
import { onTxRow, TX_ROW_ATTRS } from '~/composables/useOpenTx'
import { useCardDeduction } from '~/composables/useCardDeduction'

useHead({ title: '데이터 점검 · 가계부' })

const { transactions, updateCategoryMany, saveToStorage, planRefundReclassify } = useExpenses()
const tax = useTaxonomies()
const autoRules = useAutoRules()
const recurring = useRecurring()
const family = useFamily()

const toast = ref<{ kind: 'ok' | 'err'; text: string; undo?: () => void } | null>(null)
let tt: ReturnType<typeof setTimeout> | undefined
function notify(kind: 'ok' | 'err', text: string, undo?: () => void) {
  toast.value = { kind, text, undo }
  if (tt) clearTimeout(tt)
  // 되돌리기가 있는 알림은 누를 시간을 넉넉히 준다
  tt = setTimeout(() => (toast.value = null), undo ? 8000 : 4200)
}

type Tab = 'triage' | 'pairs' | 'salary' | 'gaps' | 'refund' | 'loan' | 'cardOwner' | 'deduction'
const TABS: readonly Tab[] = ['triage', 'pairs', 'salary', 'gaps', 'refund', 'loan', 'cardOwner', 'deduction']
/** 카드 공제 구분에서 사람이 볼 것 — 확인 필요 거래 + 구분 미정 간편결제 (탭 이름 옆 숫자) */
const deduction = useCardDeduction()
const deductionTodo = computed(() => deduction.reviewRows.value.length + deduction.unmappedPayments.value.length)
// ?tab= 으로 다른 메뉴에서 특정 점검 탭을 바로 열 수 있다 (예: 카드 → /data-check?tab=cardOwner)
const route = useRoute()
const tabFromQuery = (q: unknown): Tab | null => {
  const v = String(q ?? '')
  return (TABS as readonly string[]).includes(v) ? (v as Tab) : null
}
const tab = ref<Tab>(tabFromQuery(route.query.tab) ?? 'triage')
// 이미 이 페이지에 있을 때 다른 ?tab= 링크로 와도 탭을 따라간다
watch(() => route.query.tab, (q) => { const t = tabFromQuery(q); if (t) tab.value = t })

// 수입/지출 관리에서 미러링된 수기 거래는 점검 대상이 아니다 (사용자가 직접 분류한 것)
const source = computed(() => transactions.value.filter((t) => !t.ieSourceId))

// ── 본인 이름 (송금 상대가 본인이면 '내 계좌'로 추천) ──
// 가족 구성원 이름 + 직접 입력한 이름. 직접 입력은 이 브라우저에만 남는 편의 설정이다.
const NAMES_KEY = 'expense:dataCheck:ownNames'
function readNames(): string {
  try { return localStorage.getItem(NAMES_KEY) ?? '' } catch { return '' }
}
const extraNames = ref(readNames())
watch(extraNames, (v) => { try { localStorage.setItem(NAMES_KEY, v) } catch { /* 저장 불가 환경 — 이번 세션만 쓴다 */ } })
const ownNames = computed(() => [...new Set([
  ...family.members.value.map((m) => m.name),
  ...extraNames.value.split(/[,\s]+/)
].map((s) => s.trim()).filter((s) => s.length >= 2))])

// ── ② 급여 탐지 (①의 추천에도 쓰인다) ──
const minAmount = ref(300000)
const unclassifiedSet = new Set<string>(DEFAULT_UNCLASSIFIED)
const salary = computed(() => detectSalary(source.value, {
  minAmount: Math.max(0, Number(minAmount.value) || 0),
  isCandidate: (t) => !t.negativeAmount && !t.refund && !t.refundPair && (unclassifiedSet.has(t.category) || tax.isIncomeCategory(t.category))
}))
const salaryIds = computed(() => new Set(salary.value.flatMap((c) => c.ids)))
const salaryCategory = TRIAGE_TARGETS.salary.category
const pendingSalaryIds = (c: SalaryCandidate) => {
  const byId = new Map(source.value.map((t) => [t.id, t]))
  return c.ids.filter((id) => byId.get(id)?.category !== salaryCategory)
}
const recurringOrigin = (c: SalaryCandidate) => `salary:${c.paymentMethod}|${c.description}`
const hasRecurring = (c: SalaryCandidate) => recurring.rules.value.some((r) => r.origin === recurringOrigin(c))

function registerRecurring(c: SalaryCandidate) {
  ensureCategory(salaryCategory, '수입')
  const r = recurring.addRule({
    title: `급여 (${c.paymentMethod})`,
    kind: '수입',
    category: salaryCategory,
    amount: c.medianAmount,
    paymentMethod: c.paymentMethod,
    cycle: 'month',
    day: c.typicalDay,
    startDate: todayYmd(),
    endDate: '',
    enabled: true,
    // 은행 업로드에 실제 입금이 들어오므로 자동 생성은 끈다 (켜면 같은 급여가 두 번 잡힌다). 예상 월 수입·캘린더용
    auto: false,
    note: '데이터 점검 > 급여 탐지에서 등록',
    origin: recurringOrigin(c)
  })
  if (!r.ok) { notify('err', r.error ?? '등록하지 못했습니다'); return }
  notify('ok', withBackupHint(`정기 거래에 '${r.rule?.title}'를 등록했습니다 (자동 생성 꺼짐)`))
}

// ── ① 이체 미분류 ──
// 비활성화 = 이 큐에서만 내려 두는 표시. 거래·집계·다른 탭(계좌 간 이체·급여 탐지)은 그대로다
const triageDismissed = useTriageDismissed()
const triage = computed(() => splitTriage(source.value, triageDismissed.ids.value, { ownNames: ownNames.value, salaryIds: salaryIds.value }))
const groups = computed(() => triage.value.active)
const dismissedGroups = computed(() => triage.value.dismissed)
const queueCount = computed(() => groups.value.reduce((n, g) => n + g.ids.length, 0))
const dismissedCount = computed(() => dismissedGroups.value.reduce((n, g) => n + g.ids.length, 0))
const showDismissed = ref(false)
const suggested = computed(() => groups.value.filter((g) => g.suggestion))
const showAll = ref(false)
const shownGroups = computed(() => (showAll.value ? groups.value : groups.value.slice(0, 20)))

const open = reactive<Record<string, boolean>>({})
const picked = reactive<Record<string, string[]>>({})       // 그룹 key → 선택한 거래 id (비어 있으면 그룹 전체)
const otherCat = reactive<Record<string, string>>({})
const saveRule = reactive<Record<string, boolean>>({})
const txById = computed(() => new Map(source.value.map((t) => [t.id, t])))
const rowsOf = (g: TriageGroup) => g.ids.map((id) => txById.value.get(id)!).filter(Boolean).sort((a, b) => b.date.getTime() - a.date.getTime())
// 직접 고른 거래가 없으면 그룹 전체 — 단 추천 버튼은 추천이 해당하는 거래만 (급여+이자가 섞인 묶음에서 이자까지 급여가 되지 않게)
const targetIds = (g: TriageGroup, choice?: TriageChoice | 'other') =>
  picked[g.key]?.length ? picked[g.key]! : choice && choice === g.suggestion ? g.suggestedIds : g.ids
const partialSuggestion = (g: TriageGroup) => g.suggestion && g.suggestedIds.length < g.ids.length

const otherOptions = computed(() => tax.categories.value.filter((c) => !c.hidden && !unclassifiedSet.has(c.name)).map((c) => c.name))

function ensureCategory(name: string, type: '수입' | '이체') {
  tax.addCategory(name, false, type)   // 이미 있으면 그대로 (사용자가 정한 유형을 덮어쓰지 않는다)
}

/** 카테고리 적용 + 즉시 저장. 저장까지 해야 새로고침해도 남는다 */
function commit(ids: readonly string[], category: string): number {
  const n = updateCategoryMany(ids, category)
  if (n > 0) {
    const r = saveToStorage()
    if (!r.ok) notify('err', r.reason ?? '저장에 실패했습니다 — 거래내역에서 저장을 눌러 주세요')
  }
  return n
}

function applyGroup(g: TriageGroup, choice: TriageChoice | 'other') {
  let category: string
  if (choice === 'other') {
    category = otherCat[g.key] ?? ''
    if (!category) { notify('err', '바꿀 카테고리를 고르세요'); return }
  } else {
    const t = TRIAGE_TARGETS[choice]
    ensureCategory(t.category, t.type)
    category = t.category
    if (tax.categoryType(category) !== t.type) notify('err', `'${category}' 카테고리의 유형이 '${tax.categoryType(category)}'입니다 — 설정에서 '${t.type}'로 바꿔야 집계가 맞습니다`)
  }
  const ids = targetIds(g, choice)
  const n = commit(ids, category)
  let ruleMsg = ''
  if (saveRule[g.key] && g.ruleable) {
    const exists = autoRules.rules.value.some((r) => r.keyword === g.description && r.mode === 'equals')
    if (!exists) {
      const r = autoRules.addRule({ keyword: g.description, mode: 'equals', category, paymentMethod: '', tags: [], enabled: true })
      ruleMsg = r.ok ? ` · 규칙 '${g.description}' → ${category} 추가` : ` · 규칙 추가 실패: ${r.error}`
    }
  }
  delete picked[g.key]
  notify('ok', withBackupHint(`${n}건을 '${category}'(으)로 분류했습니다${ruleMsg}`))
}

function applyAllSuggestions() {
  const list = suggested.value
  if (list.length === 0) return
  const total = list.reduce((n, g) => n + g.suggestedIds.length, 0)
  if (!window.confirm(`추천이 있는 ${list.length}개 묶음, ${total}건을 추천대로 분류할까요?\n(급여 ${list.filter((g) => g.suggestion === 'salary').length} · 내 계좌 ${list.filter((g) => g.suggestion === 'own').length} · 타인 송금 ${list.filter((g) => g.suggestion === 'personal').length}묶음)`)) return
  const byCat = new Map<string, string[]>()
  for (const g of list) {
    const t = TRIAGE_TARGETS[g.suggestion!]
    ensureCategory(t.category, t.type)
    byCat.set(t.category, [...(byCat.get(t.category) ?? []), ...g.suggestedIds])
  }
  let n = 0
  for (const [cat, ids] of byCat) n += updateCategoryMany(ids, cat)
  if (n > 0) {
    const r = saveToStorage()
    if (!r.ok) { notify('err', r.reason ?? '저장에 실패했습니다'); return }
  }
  notify('ok', withBackupHint(`${n}건을 추천대로 분류했습니다`))
}

/** 묶음(또는 펼쳐서 고른 거래)을 이 큐에서 내린다 — 카테고리는 바꾸지 않는다 */
function dismissGroup(g: TriageGroup) {
  const ids = picked[g.key]?.length ? picked[g.key]! : g.ids
  const n = triageDismissed.setDismissed(ids, true)
  delete picked[g.key]
  notify('ok', `${n}건을 비활성화했습니다 — 아래 '비활성화된 내역'에서 다시 꺼낼 수 있습니다`, () => {
    triageDismissed.setDismissed(ids, false)
    notify('ok', `${n}건을 다시 활성화했습니다`)
  })
}

function restoreGroups(list: readonly TriageGroup[]) {
  const ids = list.flatMap((g) => g.ids)
  const n = triageDismissed.setDismissed(ids, false)
  notify('ok', `${n}건을 다시 활성화했습니다`, () => {
    triageDismissed.setDismissed(ids, true)
    notify('ok', `${n}건을 다시 비활성화했습니다`)
  })
}

function restoreAll() {
  const list = dismissedGroups.value
  if (list.length === 0) return
  if (!window.confirm(`비활성화된 ${list.length}개 묶음, ${dismissedCount.value}건을 모두 다시 활성화할까요?`)) return
  restoreGroups(list)
}

function togglePick(g: TriageGroup, id: string, on: boolean) {
  const cur = new Set(picked[g.key] ?? [])
  if (on) cur.add(id); else cur.delete(id)
  picked[g.key] = [...cur]
}

// ── ①-2 내 계좌 간 이체 짝 ──
const pairs = computed(() => detectOwnTransferPairs(source.value))
const pairCount = computed(() => pairs.value.length)
const ambiguousCount = computed(() => pairs.value.filter((p) => p.ambiguous).length)
// 체크 해제한 짝 key — 기본은 전부 선택, 애매한 짝만 처음부터 빼 둔다
const pairOff = reactive<Record<string, boolean>>({})
const pairChecked = (key: string, ambiguous: boolean) => pairOff[key] === undefined ? !ambiguous : !pairOff[key]
const selectedPairs = computed(() => pairs.value.filter((p) => pairChecked(p.key, p.ambiguous)))
const showAllPairs = ref(false)
// 출금일 정렬 — 누를 때마다 최신순 → 오래된순 → 기본 순서
const pairSort = ref<1 | -1 | null>(null)
const togglePairSort = () => { pairSort.value = pairSort.value === null ? -1 : pairSort.value === -1 ? 1 : null }
const sortedPairs = computed(() => {
  const dir = pairSort.value
  return dir === null ? pairs.value : [...pairs.value].sort((a, b) => dir * (a.date.getTime() - b.date.getTime()))
})
const shownPairs = computed(() => (showAllPairs.value ? sortedPairs.value : sortedPairs.value.slice(0, 50)))
const allPairsChecked = computed(() => pairs.value.length > 0 && selectedPairs.value.length === pairs.value.length)
function setAllPairs(on: boolean) {
  for (const p of pairs.value) pairOff[p.key] = !on
}

function applyPairs() {
  const list = selectedPairs.value
  if (list.length === 0) return
  if (!window.confirm(`고른 이체 짝 ${list.length}개(${list.length * 2}건)를 '${TRANSFER_CATEGORY}'(으)로 분류할까요?\n이체는 수입·지출 어디에도 집계되지 않습니다.`)) return
  ensureCategory(TRANSFER_CATEGORY, '이체')
  if (tax.categoryType(TRANSFER_CATEGORY) !== '이체') notify('err', `'${TRANSFER_CATEGORY}' 카테고리의 유형이 '${tax.categoryType(TRANSFER_CATEGORY)}'입니다 — 설정에서 '이체'로 바꿔야 집계에서 빠집니다`)
  const ids = list.flatMap((p) => [p.outId, p.inId])
  // 되돌리기용 — 바꾸기 전 카테고리
  const before = new Map<string, string[]>()
  for (const id of ids) {
    const cat = txById.value.get(id)?.category
    if (cat !== undefined) before.set(cat, [...(before.get(cat) ?? []), id])
  }
  const n = commit(ids, TRANSFER_CATEGORY)
  notify('ok', withBackupHint(`이체 짝 ${list.length}개, ${n}건을 '${TRANSFER_CATEGORY}'(으)로 분류했습니다`), () => {
    let m = 0
    for (const [cat, catIds] of before) m += updateCategoryMany(catIds, cat)
    if (m > 0) saveToStorage()
    notify('ok', `${m}건을 원래 카테고리로 되돌렸습니다`)
  })
}

const SUGGEST_CLS: Record<TriageChoice, string> = {
  salary: 'bg-emerald-100 text-emerald-800',
  own: 'bg-sky-100 text-sky-800',
  personal: 'bg-violet-100 text-violet-800'
}

// ── ③ 수집 공백 ──
const gaps = computed(() => detectCollectionGaps(source.value))
const gapMonths = computed(() => new Set(gaps.value.filter((g) => g.paymentMethod === '').map((g) => g.month)))
const counts = computed(() => monthlyCounts(source.value))
const recentMonths = computed(() => {
  const { months, total } = counts.value
  return months.map((m, i) => ({ month: m, count: total[i]! })).slice(-13)
})
const maxCount = computed(() => Math.max(1, ...recentMonths.value.map((r) => r.count)))
const paymentGaps = computed(() => gaps.value.filter((g) => g.paymentMethod !== ''))

// ── ④ 환불 다시 판정 ──
const refundPlan = computed(() => planRefundReclassify())
const refundChangeCount = computed(() => refundPlan.value.unrefunded.length + refundPlan.value.refunded.length + refundPlan.value.relinked.length)
const refundTab = ref<'unrefunded' | 'refunded' | 'relinked'>('unrefunded')
const showAllRefund = ref(false)
const refundRows = computed(() => {
  const before = new Map(transactions.value.map((t) => [t.id, t]))
  const after = new Map(refundPlan.value.transactions.map((t) => [t.id, t]))
  return refundPlan.value[refundTab.value]
    .map((id) => ({ id, before: before.get(id)!, after: after.get(id)! }))
    .filter((r) => r.before && r.after)
    .sort((a, b) => b.before.date.getTime() - a.before.date.getTime())
})
const shownRefundRows = computed(() => (showAllRefund.value ? refundRows.value : refundRows.value.slice(0, 50)))
/** 짝 표시 — 원래 결제는 나눠서 받은 환불이면 건수를, 환불 입금은 원래 결제를 못 찾았으면 '짝 없음'을 붙인다 */
const pairLabel = (t: Transaction) => {
  if (t.refundPair === 'origin') return (t.refundPeers?.length ?? 0) > 1 ? `원래 결제 (나눠서 환불 ${t.refundPeers!.length}건)` : '원래 결제'
  if (t.refundPair === 'deposit') return t.refundPeer ? '환불 입금' : '환불 입금 (짝 없음)'
  return t.refund ? '환불 (짝 없음)' : '—'
}

function applyRefundPlan() {
  const plan = refundPlan.value
  if (refundChangeCount.value === 0) return
  if (!window.confirm(`환불 판정을 다시 합니다.\n· 환불 → 원래 카테고리 ${plan.unrefunded.length}건\n· 새로 환불 ${plan.refunded.length}건\n· 짝 표시 변경 ${plan.relinked.length}건\n바로 저장됩니다. 적용할까요?`)) return
  const prev = transactions.value
  transactions.value = plan.transactions
  const r = saveToStorage()
  if (!r.ok) { notify('err', r.reason ?? '저장에 실패했습니다 — 거래내역에서 저장을 눌러 주세요'); return }
  notify('ok', withBackupHint(`환불 ${plan.unrefunded.length}건을 원래 카테고리로, ${plan.refunded.length}건을 환불로 다시 분류했습니다`), () => {
    transactions.value = prev
    saveToStorage()
    notify('ok', '환불 판정을 적용 전으로 되돌렸습니다')
  })
}
</script>

<template>
  <div class="page-shell section-gap">
    <transition name="toast-drop">
      <div v-if="toast" :class="['x-toast', toast.kind === 'ok' ? 'x-toast-ok' : 'x-toast-err']" role="status">
        {{ toast.text }}
        <button v-if="toast.undo" type="button" class="ml-2 underline font-semibold" @click="toast.undo()">되돌리기</button>
      </div>
    </transition>

    <div>
      <div class="text-xs text-slate-500">수입/지출 › 데이터 점검</div>
      <h1 class="text-2xl font-extrabold text-slate-900 tracking-tight">데이터 점검</h1>
      <p class="text-sm text-slate-500 mt-0.5">성격을 알 수 없는 입출금, 이체에 묻힌 급여, 연동이 빠진 달을 찾아 집계를 바로잡습니다.</p>
    </div>

    <!-- 카드 명의자 점검은 거래가 없어도 할 수 있다 (카드 → '확인하기'로 들어온 경우) -->
    <section v-if="source.length === 0 && tab === 'cardOwner'" class="card">
      <CardsOwnerCheck @notify="(k, t) => notify(k, withBackupHint(t))" />
    </section>
    <div v-else-if="source.length === 0" class="x-panel text-sm text-slate-500">점검할 거래가 없습니다. 대시보드에서 거래 파일을 먼저 올려 주세요.</div>

    <template v-else>
      <!-- 요약 -->
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <button type="button" class="x-kpi text-left hover:border-brand-300 transition-colors" :class="tab === 'triage' ? '!border-brand-500 ring-1 ring-brand-500/30' : ''" @click="tab = 'triage'">
          <div class="x-kpi-label">이체 미분류</div>
          <div class="x-kpi-num" :class="queueCount ? '!text-amber-600' : '!text-emerald-600'">{{ queueCount }}<span class="text-sm font-bold text-slate-400 ml-1">건</span></div>
          <div class="text-[11px] text-slate-500 mt-0.5">{{ groups.length }}개 묶음 · 추천 {{ suggested.length }}<template v-if="dismissedCount"> · 비활성 {{ dismissedCount }}</template></div>
        </button>
        <button type="button" class="x-kpi text-left hover:border-brand-300 transition-colors" :class="tab === 'pairs' ? '!border-brand-500 ring-1 ring-brand-500/30' : ''" @click="tab = 'pairs'">
          <div class="x-kpi-label">계좌 간 이체 짝</div>
          <div class="x-kpi-num" :class="pairCount ? '!text-sky-600' : '!text-emerald-600'">{{ pairCount }}<span class="text-sm font-bold text-slate-400 ml-1">쌍</span></div>
          <div class="text-[11px] text-slate-500 mt-0.5">A통장 출금 ↔ B통장 입금<template v-if="ambiguousCount"> · 확인 필요 {{ ambiguousCount }}</template></div>
        </button>
        <button type="button" class="x-kpi text-left hover:border-brand-300 transition-colors" :class="tab === 'salary' ? '!border-brand-500 ring-1 ring-brand-500/30' : ''" @click="tab = 'salary'">
          <div class="x-kpi-label">급여 후보</div>
          <div class="x-kpi-num">{{ salary.length }}<span class="text-sm font-bold text-slate-400 ml-1">개</span></div>
          <div class="text-[11px] text-slate-500 mt-0.5">매달 비슷한 날짜·금액의 입금</div>
        </button>
        <button type="button" class="x-kpi text-left hover:border-brand-300 transition-colors" :class="tab === 'gaps' ? '!border-brand-500 ring-1 ring-brand-500/30' : ''" @click="tab = 'gaps'">
          <div class="x-kpi-label">수집 공백 의심</div>
          <div class="x-kpi-num" :class="gaps.length ? '!text-rose-600' : '!text-emerald-600'">{{ gapMonths.size }}<span class="text-sm font-bold text-slate-400 ml-1">개월</span></div>
          <div class="text-[11px] text-slate-500 mt-0.5">결제수단별 {{ paymentGaps.length }}건</div>
        </button>
        <button type="button" class="x-kpi text-left hover:border-brand-300 transition-colors" :class="tab === 'refund' ? '!border-brand-500 ring-1 ring-brand-500/30' : ''" @click="tab = 'refund'">
          <div class="x-kpi-label">환불 다시 판정</div>
          <div class="x-kpi-num" :class="refundChangeCount ? '!text-amber-600' : '!text-emerald-600'">{{ refundChangeCount }}<span class="text-sm font-bold text-slate-400 ml-1">건</span></div>
          <div class="text-[11px] text-slate-500 mt-0.5">환불 해제 {{ refundPlan.unrefunded.length }} · 새 환불 {{ refundPlan.refunded.length }}</div>
        </button>
      </div>

      <div class="x-seg self-start overflow-x-auto max-w-full" role="tablist">
        <button type="button" role="tab" :class="{ on: tab === 'triage' }" :aria-selected="tab === 'triage'" @click="tab = 'triage'">이체 미분류</button>
        <button type="button" role="tab" :class="{ on: tab === 'pairs' }" :aria-selected="tab === 'pairs'" @click="tab = 'pairs'">계좌 간 이체</button>
        <button type="button" role="tab" :class="{ on: tab === 'salary' }" :aria-selected="tab === 'salary'" @click="tab = 'salary'">급여 탐지</button>
        <button type="button" role="tab" :class="{ on: tab === 'gaps' }" :aria-selected="tab === 'gaps'" @click="tab = 'gaps'">수집 공백</button>
        <button type="button" role="tab" :class="{ on: tab === 'refund' }" :aria-selected="tab === 'refund'" @click="tab = 'refund'">환불 다시 판정</button>
        <button type="button" role="tab" :class="{ on: tab === 'loan' }" :aria-selected="tab === 'loan'" @click="tab = 'loan'">대출 상환 분할</button>
        <button type="button" role="tab" :class="{ on: tab === 'cardOwner' }" :aria-selected="tab === 'cardOwner'" @click="tab = 'cardOwner'">카드 명의자</button>
        <button type="button" role="tab" :class="{ on: tab === 'deduction' }" :aria-selected="tab === 'deduction'" @click="tab = 'deduction'">카드 공제 구분<template v-if="deductionTodo"> ({{ deductionTodo }})</template></button>
      </div>

      <!-- ⑧ 카드 공제 구분 (카드 > 소득공제 연동, components/cards/DeductionCheck.vue) -->
      <section v-if="tab === 'deduction'" class="card">
        <CardsDeductionCheck @notify="(k, t) => notify(k, withBackupHint(t))" />
      </section>

      <!-- ⑦ 카드 명의자 확인 (카드 메뉴 연동, components/cards/OwnerCheck.vue) -->
      <section v-if="tab === 'cardOwner'" class="card">
        <CardsOwnerCheck @notify="(k, t) => notify(k, withBackupHint(t))" />
      </section>

      <!-- ⑥ 분할 안 된 대출 상환 (주택 메뉴 연동, components/housing/LoanTxCheck.vue) -->
      <section v-if="tab === 'loan'" class="card">
        <HousingLoanTxCheck @notify="(k, t) => notify(k, withBackupHint(t))" />
      </section>

      <!-- ④ 환불 다시 판정 -->
      <section v-show="tab === 'refund'" class="card">
        <div class="flex flex-wrap items-end justify-between gap-3 mb-3">
          <p class="text-[11px] text-slate-500 flex-1 min-w-[14rem]">
            저장된 거래를 지금 환불 규칙으로 다시 판정합니다. 통장·카드마다 <b>음수가 지출인지 양수가 지출인지</b>를 이자·급여 같은 입금 표현과 부호 비율로 가려내고,
            계좌이체·송금은 환불로 보지 않습니다. 환불에서 풀린 거래는 업로드 때의 원래 카테고리(비고의 '원본 카테고리')로 돌아갑니다.
            직접 '환불'로 바꾼 거래는 그대로 둡니다. 적용하면 바로 저장되며 알림에서 되돌릴 수 있습니다.
          </p>
          <button type="button" class="x-btn-primary" :disabled="refundChangeCount === 0" @click="applyRefundPlan">다시 판정 적용 ({{ refundChangeCount }}건)</button>
        </div>

        <div v-if="refundChangeCount === 0" class="text-sm text-emerald-700 bg-emerald-50 rounded-lg px-3 py-2">지금 규칙과 다르게 판정된 거래가 없습니다.</div>

        <template v-else>
          <div class="x-seg self-start mb-2" role="tablist">
            <button type="button" role="tab" :class="{ on: refundTab === 'unrefunded' }" :aria-selected="refundTab === 'unrefunded'" @click="refundTab = 'unrefunded'">환불 → 원래 카테고리 {{ refundPlan.unrefunded.length }}</button>
            <button type="button" role="tab" :class="{ on: refundTab === 'refunded' }" :aria-selected="refundTab === 'refunded'" @click="refundTab = 'refunded'">새로 환불 {{ refundPlan.refunded.length }}</button>
            <button type="button" role="tab" :class="{ on: refundTab === 'relinked' }" :aria-selected="refundTab === 'relinked'" @click="refundTab = 'relinked'">짝 표시 변경 {{ refundPlan.relinked.length }}</button>
          </div>
          <div class="overflow-x-auto">
            <table class="w-full text-sm">
              <thead>
                <tr class="text-left text-xs text-slate-500 border-b border-slate-200">
                  <th class="py-1.5 pr-3">날짜</th>
                  <th class="py-1.5 pr-3">내용</th>
                  <th class="py-1.5 pr-3">결제수단</th>
                  <th class="py-1.5 pr-3 text-right">금액</th>
                  <th class="py-1.5 pr-3">지금 → 다시 판정</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="r in shownRefundRows" :key="r.id" v-bind="TX_ROW_ATTRS" class="x-tx-row border-b border-slate-100"
                  @click="onTxRow($event, r.id)" @keydown.enter.self="onTxRow($event, r.id)"
                >
                  <td class="py-1.5 pr-3 tabular-nums text-slate-600 whitespace-nowrap">{{ formatDate(r.before.date) }}</td>
                  <td class="py-1.5 pr-3">{{ r.before.description }}</td>
                  <td class="py-1.5 pr-3 text-xs text-slate-500">{{ r.before.paymentMethod }}</td>
                  <td class="py-1.5 pr-3 text-right tabular-nums font-semibold" :class="r.before.negativeAmount ? 'text-rose-600' : 'text-emerald-700'">{{ r.before.negativeAmount ? '-' : '+' }}{{ formatKRW(r.before.amount) }}</td>
                  <td class="py-1.5 pr-3 text-xs whitespace-nowrap">
                    <template v-if="refundTab === 'relinked'">{{ pairLabel(r.before) }} → <b>{{ pairLabel(r.after) }}</b> <span class="text-slate-400">({{ r.before.category }})</span></template>
                    <template v-else>{{ r.before.category }} → <b>{{ r.after.category }}</b></template>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <button v-if="refundRows.length > 50" type="button" class="mt-2 text-xs text-brand-700 hover:underline" @click="showAllRefund = !showAllRefund">{{ showAllRefund ? '접기' : `나머지 ${refundRows.length - 50}건 더 보기` }}</button>
        </template>
      </section>

      <!-- ① 이체 미분류 -->
      <section v-show="tab === 'triage'" class="card">
        <div class="flex flex-wrap items-end justify-between gap-3 mb-3">
          <label class="x-field flex-1 min-w-[14rem]">
            <span class="x-label">본인 이름 (송금 상대가 본인이면 '내 계좌'로 추천 · 쉼표로 여러 명)</span>
            <input v-model="extraNames" type="text" class="x-input" placeholder="예: 홍길동" />
          </label>
          <button type="button" class="x-btn-primary" :disabled="suggested.length === 0" @click="applyAllSuggestions">추천대로 일괄 분류 ({{ suggested.length }}묶음)</button>
        </div>
        <p class="text-[11px] text-slate-500 mb-3">
          '입금 내역/출금 내역'·개인 송금은 이체로 잡혀 수입·지출 어디에도 들어가지 않습니다. 급여가 섞여 있으면 수입과 저축률이 틀어집니다.
          묶음을 펼쳐 일부만 고르면 고른 거래에만 적용됩니다. 분류하면 바로 저장됩니다.
          분류할 필요가 없는 묶음은 <b>비활성화</b>하면 이 목록에서만 아래로 내려갑니다 (거래·카테고리·집계는 그대로).
        </p>

        <div v-if="groups.length === 0" class="text-sm text-emerald-700 bg-emerald-50 rounded-lg px-3 py-2">분류할 입출금이 없습니다.</div>

        <ul class="divide-y divide-slate-100">
          <li v-for="g in shownGroups" :key="g.key" class="py-3">
            <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
              <button type="button" class="text-left flex-1 min-w-[14rem]" :aria-expanded="!!open[g.key]" @click="open[g.key] = !open[g.key]">
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="x-chip" :class="g.direction === '입금' ? '!bg-emerald-50 !text-emerald-700' : '!bg-rose-50 !text-rose-700'">{{ g.direction }}</span>
                  <b class="text-sm text-slate-900">{{ g.description || '(내용 없음)' }}</b>
                  <span class="text-xs text-slate-500">{{ g.paymentMethod }} · {{ g.category }}</span>
                  <span v-if="g.suggestion" class="text-[11px] font-semibold rounded px-1.5 py-0.5" :class="SUGGEST_CLS[g.suggestion]">추천: {{ TRIAGE_TARGETS[g.suggestion].label }}<template v-if="partialSuggestion(g)"> {{ g.suggestedIds.length }}/{{ g.ids.length }}건</template></span>
                </div>
                <div class="text-xs text-slate-500 mt-0.5 tabular-nums">
                  {{ g.ids.length }}건 · {{ formatKRW(g.total) }} · {{ formatDate(g.first) }} ~ {{ formatDate(g.last) }}
                  <span v-if="picked[g.key]?.length" class="text-brand-700 font-semibold"> · {{ picked[g.key]!.length }}건 선택</span>
                  <span class="ml-1 text-slate-400">{{ open[g.key] ? '접기 ▲' : '펼치기 ▼' }}</span>
                </div>
              </button>
              <div class="flex flex-wrap items-center gap-1.5">
                <button v-for="(t, k) in TRIAGE_TARGETS" :key="k" type="button" class="x-btn-sm" :class="g.suggestion === k ? '!border-brand-400 !text-brand-700' : ''" @click="applyGroup(g, k)">{{ t.label }}</button>
                <select v-model="otherCat[g.key]" class="x-input !h-8 !py-0 text-xs !w-28" aria-label="다른 카테고리">
                  <option :value="undefined" disabled>기타…</option>
                  <option v-for="c in otherOptions" :key="c" :value="c">{{ c }}</option>
                </select>
                <button type="button" class="x-btn-sm" :disabled="!otherCat[g.key]" @click="applyGroup(g, 'other')">적용</button>
                <label v-if="g.ruleable" class="inline-flex items-center gap-1 text-[11px] text-slate-600" title="같은 내용의 거래는 앞으로 업로드할 때 자동 분류합니다">
                  <input v-model="saveRule[g.key]" type="checkbox" class="rounded border-slate-300 text-brand-600" /> 규칙 저장
                </label>
                <button type="button" class="x-btn-sm !text-slate-500" title="분류하지 않고 이 목록에서만 내립니다 (거래는 그대로)" @click="dismissGroup(g)">비활성화<template v-if="picked[g.key]?.length"> ({{ picked[g.key]!.length }})</template></button>
              </div>
            </div>
            <div v-if="open[g.key]" class="mt-2 max-h-64 overflow-y-auto rounded-lg border border-slate-200">
              <table class="w-full text-xs">
                <tbody>
                  <tr
                    v-for="t in rowsOf(g)" :key="t.id" v-bind="TX_ROW_ATTRS" class="x-tx-row border-b border-slate-100 last:border-0"
                    @click="onTxRow($event, t.id)" @keydown.enter.self="onTxRow($event, t.id)"
                  >
                    <td class="px-2 py-1.5 w-8" @click.stop><input type="checkbox" class="rounded border-slate-300 text-brand-600" :checked="picked[g.key]?.includes(t.id)" :aria-label="`${formatDate(t.date)} ${formatKRW(t.amount)} 선택`" @change="togglePick(g, t.id, ($event.target as HTMLInputElement).checked)" /></td>
                    <td class="px-2 py-1.5 tabular-nums text-slate-600">{{ formatDate(t.date) }}</td>
                    <td class="px-2 py-1.5 text-right tabular-nums font-semibold" :class="t.negativeAmount ? 'text-rose-600' : 'text-emerald-700'">{{ t.negativeAmount ? '-' : '+' }}{{ formatKRW(t.amount) }}</td>
                    <td class="px-2 py-1.5 text-slate-500">
                      {{ t.note }}
                      <span v-if="salaryIds.has(t.id)" class="text-emerald-700 font-semibold">급여 후보</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </li>
        </ul>
        <button v-if="groups.length > 20" type="button" class="mt-2 text-xs text-brand-700 hover:underline" @click="showAll = !showAll">{{ showAll ? '접기' : `나머지 ${groups.length - 20}개 묶음 더 보기` }}</button>

        <!-- 비활성화된 내역 — 이 큐에서만 내려 둔 묶음 -->
        <div v-if="dismissedGroups.length" class="mt-4 pt-3 border-t border-slate-200">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <button type="button" class="text-left text-sm font-semibold text-slate-600" :aria-expanded="showDismissed" @click="showDismissed = !showDismissed">
              비활성화된 내역 <span class="text-xs font-medium text-slate-500 tabular-nums">{{ dismissedGroups.length }}개 묶음 · {{ dismissedCount }}건</span>
              <span class="ml-1 text-xs text-slate-400">{{ showDismissed ? '접기 ▲' : '펼치기 ▼' }}</span>
            </button>
            <button v-if="showDismissed" type="button" class="x-btn-sm" @click="restoreAll">모두 다시 활성화</button>
          </div>
          <ul v-if="showDismissed" class="mt-2 divide-y divide-slate-100 opacity-80">
            <li v-for="g in dismissedGroups" :key="g.key" class="py-2.5">
              <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
                <button type="button" class="text-left flex-1 min-w-[14rem]" :aria-expanded="!!open[`off:${g.key}`]" @click="open[`off:${g.key}`] = !open[`off:${g.key}`]">
                  <div class="flex items-center gap-2 flex-wrap">
                    <span class="x-chip !bg-slate-100 !text-slate-500">{{ g.direction }}</span>
                    <b class="text-sm text-slate-600">{{ g.description || '(내용 없음)' }}</b>
                    <span class="text-xs text-slate-400">{{ g.paymentMethod }} · {{ g.category }}</span>
                  </div>
                  <div class="text-xs text-slate-400 mt-0.5 tabular-nums">
                    {{ g.ids.length }}건 · {{ formatKRW(g.total) }} · {{ formatDate(g.first) }} ~ {{ formatDate(g.last) }}
                    <span class="ml-1">{{ open[`off:${g.key}`] ? '접기 ▲' : '펼치기 ▼' }}</span>
                  </div>
                </button>
                <button type="button" class="x-btn-sm" @click="restoreGroups([g])">다시 활성화</button>
              </div>
              <div v-if="open[`off:${g.key}`]" class="mt-2 max-h-64 overflow-y-auto rounded-lg border border-slate-200">
                <table class="w-full text-xs">
                  <tbody>
                    <tr
                      v-for="t in rowsOf(g)" :key="t.id" v-bind="TX_ROW_ATTRS" class="x-tx-row border-b border-slate-100 last:border-0"
                      @click="onTxRow($event, t.id)" @keydown.enter.self="onTxRow($event, t.id)"
                    >
                      <td class="px-2 py-1.5 tabular-nums text-slate-600">{{ formatDate(t.date) }}</td>
                      <td class="px-2 py-1.5 text-right tabular-nums font-semibold" :class="t.negativeAmount ? 'text-rose-600' : 'text-emerald-700'">{{ t.negativeAmount ? '-' : '+' }}{{ formatKRW(t.amount) }}</td>
                      <td class="px-2 py-1.5 text-slate-500">{{ t.note }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </li>
          </ul>
        </div>
      </section>

      <!-- ①-2 계좌 간 이체 짝 -->
      <section v-show="tab === 'pairs'" class="card">
        <div class="flex flex-wrap items-end justify-between gap-3 mb-3">
          <p class="text-[11px] text-slate-500 flex-1 min-w-[14rem]">
            미분류 출금과 미분류 입금이 <b>금액이 같고 · 통장(결제수단)이 다르고 · 날짜가 1일 이내</b>면 내 계좌 사이를 옮긴 돈으로 보고 짝지어 보여 줍니다.
            '{{ TRANSFER_CATEGORY }}'(으)로 바꾸면 두 행 모두 수입·지출 집계에서 빠집니다. 같은 조건의 다른 후보가 있던 짝은 <span class="text-amber-700 font-semibold">확인 필요</span>로 표시하고 처음엔 선택하지 않습니다.
          </p>
          <button type="button" class="x-btn-primary" :disabled="selectedPairs.length === 0" @click="applyPairs">선택한 짝 계좌이체로 분류 ({{ selectedPairs.length }}쌍)</button>
        </div>

        <div v-if="pairs.length === 0" class="text-sm text-emerald-700 bg-emerald-50 rounded-lg px-3 py-2">짝이 맞는 미분류 계좌 간 이체가 없습니다. 상대 통장 내역이 없으면 짝을 찾을 수 없으니 '이체 미분류'에서 분류해 주세요.</div>

        <div v-else class="overflow-x-auto">
          <table class="w-full text-sm">
            <thead>
              <tr class="text-left text-xs text-slate-500 border-b border-slate-200">
                <th class="py-1.5 pr-2 w-8"><input type="checkbox" class="rounded border-slate-300 text-brand-600" :checked="allPairsChecked" aria-label="전체 선택" @change="setAllPairs(($event.target as HTMLInputElement).checked)" /></th>
                <th class="py-1.5 pr-3" :aria-sort="pairSort === null ? 'none' : pairSort === 1 ? 'ascending' : 'descending'">
                  <button type="button" class="inline-flex items-center gap-1 hover:text-slate-900" :class="pairSort !== null ? 'text-brand-700' : ''" :title="pairSort === null ? '출금일로 정렬' : pairSort === -1 ? '최신순 (누르면 오래된순)' : '오래된순 (누르면 기본 순서)'" @click="togglePairSort">출금일<span class="text-[10px] w-2">{{ pairSort === null ? '' : pairSort === 1 ? '▲' : '▼' }}</span></button>
                </th>
                <th class="py-1.5 pr-3">보낸 통장 → 받은 통장</th>
                <th class="py-1.5 pr-3 text-right">금액</th>
                <th class="py-1.5 pr-3">내용 (출금 / 입금)</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="p in shownPairs" :key="p.key" class="border-b border-slate-100">
                <td class="py-1.5 pr-2"><input type="checkbox" class="rounded border-slate-300 text-brand-600" :checked="pairChecked(p.key, p.ambiguous)" :aria-label="`${formatDate(p.date)} ${formatKRW(p.amount)} 선택`" @change="pairOff[p.key] = !($event.target as HTMLInputElement).checked" /></td>
                <td class="py-1.5 pr-3 tabular-nums text-slate-600 whitespace-nowrap">
                  {{ formatDate(p.date) }}
                  <span v-if="p.dayGap !== 0" class="text-[11px] text-slate-400">(입금 {{ p.dayGap > 0 ? `+${p.dayGap}` : p.dayGap }}일)</span>
                </td>
                <td class="py-1.5 pr-3 whitespace-nowrap">
                  <span class="text-rose-700">{{ p.outAccount }}</span> → <span class="text-emerald-700">{{ p.inAccount }}</span>
                  <span v-if="p.ambiguous" class="ml-1 text-[11px] font-semibold rounded px-1.5 py-0.5 bg-amber-100 text-amber-800" title="같은 금액·날짜 차이로 맞는 다른 후보가 있었습니다 — 짝이 맞는지 확인하세요">확인 필요</span>
                </td>
                <td class="py-1.5 pr-3 text-right tabular-nums font-semibold">{{ formatKRW(p.amount) }}</td>
                <td class="py-1.5 pr-3 text-xs text-slate-500">{{ txById.get(p.outId)?.description }} / {{ txById.get(p.inId)?.description }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <button v-if="pairs.length > 50" type="button" class="mt-2 text-xs text-brand-700 hover:underline" @click="showAllPairs = !showAllPairs">{{ showAllPairs ? '접기' : `나머지 ${pairs.length - 50}쌍 더 보기` }}</button>
      </section>

      <!-- ② 급여 탐지 -->
      <section v-show="tab === 'salary'" class="card">
        <div class="flex flex-wrap items-end gap-3 mb-3">
          <label class="x-field w-44">
            <span class="x-label">최소 금액 (원)</span>
            <CommaInput v-model="minAmount" placeholder="0" class="x-input" />
          </label>
          <p class="text-[11px] text-slate-500 flex-1 min-w-[14rem]">같은 계좌에 ±20% 이내 금액이 서로 다른 3개월 이상, ±4일 이내 날짜에 들어오면 후보로 봅니다. 미분류 입출금과 수입 카테고리 입금만 봅니다.</p>
        </div>

        <div v-if="salary.length === 0" class="text-sm text-slate-500 bg-slate-50 rounded-lg px-3 py-2">
          조건에 맞는 반복 입금이 없습니다. 급여가 다른 계좌로 들어온다면 그 계좌 내역도 올려 주세요. 최소 금액을 낮춰 볼 수도 있습니다.
        </div>

        <ul class="space-y-3">
          <li v-for="c in salary" :key="c.key" class="rounded-xl border border-slate-200 p-3">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div class="flex items-center gap-2 flex-wrap">
                  <b class="text-sm text-slate-900">{{ c.paymentMethod }}</b>
                  <span class="text-xs text-slate-500">'{{ c.description }}'</span>
                  <span class="text-[11px] font-semibold rounded px-1.5 py-0.5" :class="c.ongoing ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'">{{ c.ongoing ? '최근까지 이어짐' : '중단됨' }}</span>
                </div>
                <div class="text-sm text-slate-700 mt-1 tabular-nums">매월 <b>{{ c.typicalDay }}일</b> 전후 · 중앙값 <b>{{ formatKRW(c.medianAmount) }}</b> · {{ c.months.length }}개월</div>
                <div class="flex flex-wrap gap-1 mt-1.5">
                  <span v-for="m in c.months" :key="m" class="x-chip !text-[10px]">{{ m }}</span>
                </div>
              </div>
              <div class="flex flex-wrap gap-1.5">
                <button type="button" class="x-btn-primary !py-1.5 text-xs" :disabled="pendingSalaryIds(c).length === 0" @click="ensureCategory(salaryCategory, '수입'); notify('ok', withBackupHint(`${commit(pendingSalaryIds(c), salaryCategory)}건을 '급여'로 분류했습니다`))">
                  {{ pendingSalaryIds(c).length ? `급여로 분류 (${pendingSalaryIds(c).length}건)` : '급여로 분류됨' }}
                </button>
                <button type="button" class="x-btn-sm" :disabled="hasRecurring(c)" @click="registerRecurring(c)">{{ hasRecurring(c) ? '정기 거래 등록됨' : '정기 수입으로 등록' }}</button>
              </div>
            </div>
          </li>
        </ul>
        <p class="text-[11px] text-slate-400 mt-3">정기 수입 등록은 예상 월 수입·캘린더용입니다. 실제 입금은 은행 업로드로 들어오므로 자동 생성은 꺼진 채로 등록합니다.</p>
      </section>

      <!-- ③ 수집 공백 -->
      <section v-show="tab === 'gaps'" class="card">
        <p class="text-[11px] text-slate-500 mb-3">월 거래 건수가 직전 3개월 중앙값의 절반 미만이면 표시합니다. 소비가 줄었을 수도 있지만 카드·간편결제 연동이 빠진 경우가 많으니 먼저 연동 설정을 확인하세요. 첫 달과 마지막 달은 기간이 잘려 있을 수 있어 판정하지 않습니다.</p>

        <div class="x-label mb-1.5">월별 거래 건수 (전체)</div>
        <div class="space-y-1 mb-4" role="table" aria-label="월별 거래 건수">
          <div v-for="r in recentMonths" :key="r.month" class="flex items-center gap-2 text-xs" role="row">
            <span class="w-16 tabular-nums text-slate-600" role="cell">{{ r.month }}</span>
            <div class="flex-1 h-3 rounded bg-slate-100 overflow-hidden" role="presentation">
              <div class="h-full rounded" :class="gapMonths.has(r.month) ? 'bg-rose-400' : 'bg-brand-400'" :style="{ width: `${(r.count / maxCount) * 100}%` }" />
            </div>
            <span class="w-14 text-right tabular-nums" :class="gapMonths.has(r.month) ? 'text-rose-600 font-semibold' : 'text-slate-700'" role="cell">{{ r.count }}건</span>
          </div>
        </div>

        <div class="x-label mb-1.5">결제수단별 공백 의심</div>
        <div v-if="paymentGaps.length === 0" class="text-sm text-emerald-700 bg-emerald-50 rounded-lg px-3 py-2">결제수단별로 급감한 달이 없습니다.</div>
        <div v-else class="overflow-x-auto">
          <table class="w-full text-sm">
            <thead><tr class="text-left text-xs text-slate-500 border-b border-slate-200"><th class="py-1.5 pr-3">달</th><th class="py-1.5 pr-3">결제수단</th><th class="py-1.5 pr-3 text-right">건수</th><th class="py-1.5 pr-3 text-right">직전 3개월 중앙값</th><th class="py-1.5 text-right">비율</th></tr></thead>
            <tbody>
              <tr v-for="g in paymentGaps" :key="`${g.paymentMethod}|${g.month}`" class="border-b border-slate-100">
                <td class="py-1.5 pr-3 tabular-nums">{{ g.month }}</td>
                <td class="py-1.5 pr-3">{{ g.paymentMethod }}</td>
                <td class="py-1.5 pr-3 text-right tabular-nums font-semibold text-rose-600">{{ g.count }}</td>
                <td class="py-1.5 pr-3 text-right tabular-nums">{{ g.baseline }}</td>
                <td class="py-1.5 text-right tabular-nums">{{ Math.round(g.ratio * 100) }}%</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>
  </div>
</template>
