<script setup lang="ts">
// 분류 규칙 — 가맹점/내용에 키워드가 들어 있으면 카테고리(와 결제수단·태그)를 자동으로 정한다.
// 업로드·수기 추가 때 자동으로 쓰이고, 이미 있는 거래에도 미리보기를 거쳐 일괄 적용할 수 있다.
import { computed, reactive, ref } from 'vue'
import { useAutoRules } from '~/composables/useAutoRules'
import { useExpenses } from '~/composables/useExpenses'
import { useTaxonomies } from '~/composables/useTaxonomies'
import { useTxMeta, normalizeTag } from '~/composables/useTxMeta'
import { MODE_LABEL, matchingRules, planChanges, previewRuleImpact, auditRules, unclassifiedMerchants, compileRegex, planConflictResolution, type RuleMode, type AutoRule, type RuleConflict, type UnclassifiedMerchant } from '~/utils/autoRules'
import { isDefaultRuleId } from '~/utils/defaultAutoRules'
import { REFUND_CATEGORY, type TxType } from '~/utils/types'
import { withBackupHint } from '~/utils/backupHint'

useHead({ title: '분류 규칙 · 가계부' })

const { rules, addRule, updateRule, removeRule, replaceRules, move, addHits, missingDefaultCount, restoreDefaults } = useAutoRules()
const { transactions, updateTransaction, saveToStorage } = useExpenses()
const tax = useTaxonomies()
const meta = useTxMeta()

const categoryOptions = computed(() => tax.categories.value.filter((c) => !c.hidden).map((c) => c.name))
// 카테고리 선택지를 유형별로 묶는다 — 한 줄로 섞여 있으면 수입·저축 카테고리를 찾기 어렵다
const CATEGORY_GROUP_ORDER: TxType[] = ['지출', '수입', '저축', '이체', '충전']
const categoryGroups = computed(() =>
  CATEGORY_GROUP_ORDER
    .map((type) => ({ type, names: categoryOptions.value.filter((n) => tax.categoryType(n) === type) }))
    .filter((g) => g.names.length > 0)
)
const paymentOptions = computed(() => tax.visiblePaymentNames.value)

const toast = ref<{ kind: 'ok' | 'err'; text: string } | null>(null)
let tt: ReturnType<typeof setTimeout> | undefined
function notify(kind: 'ok' | 'err', text: string) {
  toast.value = { kind, text }
  if (tt) clearTimeout(tt)
  tt = setTimeout(() => (toast.value = null), 3600)
}

// ── 탭 ──
type Tab = 'rules' | 'audit' | 'unclassified' | 'apply'
const tab = ref<Tab>('rules')

// ── 폼 ──
const blank = () => ({ keyword: '', mode: 'contains' as RuleMode, category: '', paymentMethod: '', tagText: '', enabled: true })
const draft = reactive(blank())
const editingId = ref<string | null>(null)
const tagsOf = (text: string) => [...new Set(text.split(/[,\s]+/).map(normalizeTag).filter(Boolean))]

const formOpen = ref(false)
function reset() { Object.assign(draft, blank()); draft.category = categoryOptions.value[0] ?? ''; editingId.value = null; formOpen.value = false }
reset()
function openNew() { Object.assign(draft, blank()); draft.category = categoryOptions.value[0] ?? ''; editingId.value = null; formOpen.value = true }
function startEdit(r: AutoRule) {
  editingId.value = r.id
  formOpen.value = true
  tab.value = 'rules'
  Object.assign(draft, { keyword: r.keyword, mode: r.mode, category: r.category, paymentMethod: r.paymentMethod, tagText: r.tags.join(' '), enabled: r.enabled })
}
function submit() {
  const body = { keyword: draft.keyword, mode: draft.mode, category: draft.category, paymentMethod: draft.paymentMethod, tags: tagsOf(draft.tagText), enabled: draft.enabled }
  const r = editingId.value ? updateRule(editingId.value, body) : addRule(body)
  if (!r.ok) { notify('err', r.error ?? '저장하지 못했습니다'); return }
  notify('ok', withBackupHint(editingId.value ? '규칙을 수정했습니다' : '규칙을 추가했습니다'))
  reset()
}
function onRemove(r: AutoRule) {
  if (!window.confirm(`'${r.keyword}' 규칙을 삭제할까요?\n이미 분류된 거래는 그대로 남습니다.`)) return
  removeRule(r.id)
  if (editingId.value === r.id) reset()
}

function onRestoreDefaults() {
  const n = restoreDefaults()
  notify('ok', withBackupHint(n > 0 ? `기본 규칙 ${n}개를 목록 맨 아래에 추가했습니다` : '이미 모든 기본 규칙이 들어 있습니다'))
}

// ── 시험 ──
const probe = ref('')
const probeHits = computed(() => (probe.value.trim() ? matchingRules(rules.value, probe.value) : []))

// ── 기존 거래에 적용 ──
const overwrite = ref(false)
const showAll = ref(false)
const targets = computed(() => transactions.value.map((t) => ({ id: t.id, description: t.description, category: t.category, paymentMethod: t.paymentMethod, amount: t.amount })))
const baseOpts = { unclassified: ['기타'], protectedCategories: [REFUND_CATEGORY] }
const plan = computed(() => planChanges(rules.value, targets.value, { ...baseOpts, overwrite: overwrite.value }))

// ── 저장 전 영향 미리보기 (폼에 입력 중인 규칙이 과거 거래에 미칠 영향) ──
const impact = computed(() => {
  const kw = draft.keyword.trim()
  if (!kw || !draft.category) return null
  if (draft.mode === 'regex' && !compileRegex(kw)) return null
  return previewRuleImpact(rules.value, { id: editingId.value ?? undefined, keyword: kw, mode: draft.mode, category: draft.category }, targets.value, { ...baseOpts, overwrite: overwrite.value })
})

// ── 규칙 점검 (가려진 규칙 · 충돌 · 미사용 · 중복) ──
const audit = computed(() => auditRules(rules.value, targets.value, baseOpts))
const auditIssueCount = computed(() => audit.value.shadowed.length + audit.value.conflicts.length + audit.value.duplicates.length)
function editRule(r: AutoRule) { startEdit(r); window.scrollTo({ top: 0, behavior: 'smooth' }) }
const shadowedIds = computed(() => new Set(audit.value.shadowed.map((x) => x.rule.id)))
const unusedIds = computed(() => new Set(audit.value.unused.map((r) => r.id)))
const dupIds = computed(() => new Set(audit.value.duplicates.flat().map((r) => r.id)))
const conflictIds = computed(() => new Set(audit.value.conflicts.flatMap((c) => [c.winner.id, c.loser.id])))
/** 충돌 한 쌍을 keep 규칙의 카테고리 하나로 정리한다 — 부딪힌 키워드를 상대 규칙에서 빼거나, 순서를 올리거나, 확정한다 */
function resolveConflict(c: RuleConflict, keep: AutoRule) {
  const plan = planConflictResolution(rules.value, c, keep.id, targets.value, baseOpts)
  if (!plan) return
  const other = keep.id === c.winner.id ? c.loser : c.winner
  if (plan.sideEffects > 0 && !window.confirm(
    `'${keep.category}' 규칙을 '${other.category}' 규칙 위로 올립니다.\n충돌한 ${c.count}건 말고도 다른 거래 ${plan.sideEffects}건의 분류가 바뀝니다. 계속할까요?`
  )) return
  replaceRules(plan.rules)
  const msg = plan.method === 'strip'
    ? `'${other.category}' 규칙에서 키워드 '${plan.removed.join(', ')}' 삭제 — 이제 '${keep.category}' 카테고리로만 분류됩니다`
    : plan.method === 'reorder'
      ? `'${keep.category}' 규칙을 위로 올렸습니다 — 이제 '${keep.category}' 카테고리로 분류됩니다`
      : `지금처럼 '${keep.category}' 카테고리로 분류하도록 확정했습니다`
  notify('ok', withBackupHint(`${msg}. 이미 있는 거래는 '기존 거래에 적용'에서 반영하세요`))
}
function issuesOf(r: AutoRule): { key: string; label: string; cls: string; title: string }[] {
  const out: { key: string; label: string; cls: string; title: string }[] = []
  if (shadowedIds.value.has(r.id)) out.push({ key: 's', label: '가려짐', cls: 'bg-amber-100 text-amber-800', title: '맞는 거래가 있지만 위쪽 규칙이 항상 먼저 잡습니다' })
  if (conflictIds.value.has(r.id)) out.push({ key: 'c', label: '충돌', cls: 'bg-rose-100 text-rose-700', title: '같은 거래에 카테고리가 다른 규칙이 함께 맞습니다' })
  if (dupIds.value.has(r.id)) out.push({ key: 'd', label: '중복', cls: 'bg-amber-100 text-amber-800', title: '같은 키워드·방식의 규칙이 더 있습니다' })
  if (r.enabled && unusedIds.value.has(r.id)) out.push({ key: 'u', label: '미사용', cls: 'bg-slate-100 text-slate-500', title: '현재 거래 중 맞는 것이 없습니다' })
  return out
}

// ── 목록 필터 ──
const q = ref('')
const catFilter = ref('')
const onlyIssues = ref(false)
const filterActive = computed(() => !!q.value.trim() || !!catFilter.value || onlyIssues.value)
const rows = computed(() => {
  const kw = q.value.trim().toLowerCase()
  return rules.value
    .map((r, i) => ({ r, no: i + 1 }))
    .filter(({ r }) => (!catFilter.value || r.category === catFilter.value)
      && (!kw || r.keyword.toLowerCase().includes(kw) || r.category.toLowerCase().includes(kw) || r.tags.some((t) => t.toLowerCase().includes(kw)))
      && (!onlyIssues.value || issuesOf(r).length > 0))
})
const usedCategories = computed(() => [...new Set(rules.value.map((r) => r.category))].sort((a, b) => a.localeCompare(b, 'ko')))
const maxHits = computed(() => Math.max(1, ...rules.value.map((r) => r.hits)))
const keywordChips = (r: AutoRule) => (r.mode === 'regex' ? [r.keyword] : r.keyword.split(',').map((k) => k.trim()).filter(Boolean))
const enabledCount = computed(() => rules.value.filter((r) => r.enabled).length)

// ── 미분류 가맹점 → 규칙 만들기 ──
const unclassified = computed(() => unclassifiedMerchants(rules.value, targets.value, baseOpts))
const pickCat = reactive<Record<string, string>>({})
const showAllUn = ref(false)
const shownUn = computed(() => (showAllUn.value ? unclassified.value : unclassified.value.slice(0, 10)))
function createFromMerchant(g: UnclassifiedMerchant) {
  const category = pickCat[g.key]
  if (!category) return
  const r = addRule({ keyword: g.key, mode: 'contains', category, paymentMethod: '', tags: [], enabled: true })
  if (!r.ok) { notify('err', r.error ?? '저장하지 못했습니다'); return }
  delete pickCat[g.key]
  notify('ok', withBackupHint(`'${g.key}' 규칙을 추가했습니다 — 아래 '이미 있는 거래에 적용'에서 반영하세요`))
}

const txById = computed(() => new Map(transactions.value.map((t) => [t.id, t])))
const descOf = (id: string) => txById.value.get(id)?.description ?? ''
const dateOf = (id: string) => {
  const d = txById.value.get(id)?.date
  return d ? `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}` : ''
}

// 적용 대기 목록 정렬 — 헤더를 누르면 오름/내림 전환, 기본은 규칙 계산 순서
type ApplySortKey = 'date' | 'description' | 'amount' | 'from' | 'to' | 'rule'
const applySort = ref<{ key: ApplySortKey; dir: 1 | -1 } | null>(null)
function sortBy(key: ApplySortKey) {
  const cur = applySort.value
  if (cur?.key === key) applySort.value = cur.dir === (key === 'date' || key === 'amount' ? -1 : 1) ? { key, dir: (-cur.dir) as 1 | -1 } : null
  else applySort.value = { key, dir: key === 'date' || key === 'amount' ? -1 : 1 }
}
const sortMark = (key: ApplySortKey) => (applySort.value?.key === key ? (applySort.value.dir === 1 ? '▲' : '▼') : '')
// 적용 대기 목록 필터 — 걸러진 거래만 보이고, 선택·적용도 보이는 거래에만 한다
const applyQ = ref('')
const applyFrom = ref('')
const applyTo = ref('')
// 날짜 범위 (input[type=date] 값, 'YYYY-MM-DD') — 비어 있으면 그쪽 끝은 열려 있다. 양끝 날짜 포함
const applyDateFrom = ref('')
const applyDateTo = ref('')
const applyDateError = computed(() =>
  applyDateFrom.value && applyDateTo.value && applyDateFrom.value > applyDateTo.value ? '시작일이 종료일보다 늦습니다' : ''
)
const applyFilterActive = computed(() => !!applyQ.value.trim() || !!applyFrom.value || !!applyTo.value || !!applyDateFrom.value || !!applyDateTo.value)
const fromOptions = computed(() => [...new Set(plan.value.map((c) => c.from))].sort((a, b) => a.localeCompare(b, 'ko')))
const toOptions = computed(() => [...new Set(plan.value.map((c) => c.to))].sort((a, b) => a.localeCompare(b, 'ko')))
function clearApplyFilter() { applyQ.value = ''; applyFrom.value = ''; applyTo.value = ''; applyDateFrom.value = ''; applyDateTo.value = '' }
const ymdOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
/** 날짜 빠른 선택 — 이번 달 / 지난달 / 최근 3개월 (오늘 기준) */
function setApplyRange(kind: 'thisMonth' | 'lastMonth' | 'last3') {
  const now = new Date()
  const y = now.getFullYear(), m = now.getMonth()
  if (kind === 'thisMonth') { applyDateFrom.value = ymdOf(new Date(y, m, 1)); applyDateTo.value = ymdOf(new Date(y, m + 1, 0)) }
  else if (kind === 'lastMonth') { applyDateFrom.value = ymdOf(new Date(y, m - 1, 1)); applyDateTo.value = ymdOf(new Date(y, m, 0)) }
  else { applyDateFrom.value = ymdOf(new Date(y, m - 2, 1)); applyDateTo.value = ymdOf(new Date(y, m + 1, 0)) }
}
const filteredPlan = computed(() => {
  const kw = applyQ.value.trim().toLowerCase()
  const lo = applyDateFrom.value, hi = applyDateTo.value
  return plan.value.filter((c) => {
    if (applyFrom.value && c.from !== applyFrom.value) return false
    if (applyTo.value && c.to !== applyTo.value) return false
    if (lo || hi) {
      const d = txById.value.get(c.id)?.date
      if (!d) return false
      const ymd = ymdOf(d)
      if (lo && ymd < lo) return false
      if (hi && ymd > hi) return false
    }
    return !kw || descOf(c.id).toLowerCase().includes(kw) || c.rule.keyword.toLowerCase().includes(kw)
  })
})
const sortedPlan = computed(() => {
  const s = applySort.value
  if (!s) return filteredPlan.value
  const val = (c: (typeof plan.value)[number]): string | number => {
    const t = txById.value.get(c.id)
    switch (s.key) {
      case 'date': return t ? t.date.getTime() : 0
      case 'amount': return t?.amount ?? 0
      case 'description': return t?.description ?? ''
      case 'from': return c.from
      case 'to': return c.to
      case 'rule': return c.rule.keyword
    }
  }
  return [...filteredPlan.value].sort((a, b) => {
    const x = val(a), y = val(b)
    const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'ko')
    return r * s.dir
  })
})
const shown = computed(() => (showAll.value ? sortedPlan.value : sortedPlan.value.slice(0, 12)))

// 적용할 거래 선택 — 체크를 해제한 거래만 기억한다 (새로 생긴 대기 거래는 기본 선택)
const excluded = ref(new Set<string>())
const selected = computed(() => filteredPlan.value.filter((c) => !excluded.value.has(c.id)))
const allSelected = computed(() => filteredPlan.value.length > 0 && selected.value.length === filteredPlan.value.length)
const someSelected = computed(() => selected.value.length > 0 && !allSelected.value)
function toggleOne(id: string) {
  const s = new Set(excluded.value)
  if (s.has(id)) s.delete(id); else s.add(id)
  excluded.value = s
}
// 전체 선택은 필터에 걸린 거래에만 — 숨은 거래의 선택 상태는 그대로 둔다
function toggleAll() {
  const s = new Set(excluded.value)
  const all = allSelected.value
  for (const c of filteredPlan.value) { if (all) s.add(c.id); else s.delete(c.id) }
  excluded.value = s
}

function onApply() {
  const list = selected.value
  if (list.length === 0) return
  if (!window.confirm(`${list.length}건의 카테고리를 변경할까요?\n변경은 바로 저장됩니다.`)) return
  const hits = new Map<string, number>()
  const applied: typeof list = []
  for (const c of list) {
    const patch: { category?: string; paymentMethod?: string; costType?: '고정비' | '변동비' } = {}
    if (c.to !== c.from) { patch.category = c.to; patch.costType = tax.isFixedCategory(c.to) ? '고정비' : '변동비' }
    if (c.paymentMethod) patch.paymentMethod = c.paymentMethod
    if (updateTransaction(c.id, patch)) applied.push(c)
  }
  if (applied.length === 0) return
  // 거래를 바로 저장한다 — 적용 횟수·태그는 즉시 저장되므로, 거래만 메모리에 남으면 새로고침 때 서로 어긋난다
  const r = saveToStorage()
  if (!r.ok) { notify('err', r.reason ?? '저장에 실패했습니다 — 거래내역에서 저장을 눌러 주세요'); return }
  for (const c of applied) {
    hits.set(c.rule.id, (hits.get(c.rule.id) ?? 0) + 1)
    if (c.rule.tags.length) meta.setTags(c.id, [...meta.tagsOf(c.id), ...c.rule.tags])
  }
  addHits(hits)
  notify('ok', withBackupHint(`${applied.length}건에 규칙을 적용했습니다`))
}
</script>

<template>
  <div class="page-shell section-gap">
    <transition name="toast-drop">
      <div v-if="toast" :class="['x-toast', toast.kind === 'ok' ? 'x-toast-ok' : 'x-toast-err']">{{ toast.text }}</div>
    </transition>

    <div class="flex items-start justify-between flex-wrap gap-3">
      <div>
        <div class="text-xs text-slate-500">수입/지출 › 분류 규칙</div>
        <h2 class="text-2xl font-extrabold text-slate-900 tracking-tight">분류 규칙</h2>
        <p class="text-sm text-slate-500 mt-0.5">가맹점·내용에 키워드가 있으면 카테고리를 자동으로 정합니다. <b class="text-slate-700">목록 위쪽 규칙이 먼저</b> 적용됩니다.</p>
      </div>
      <button v-if="!formOpen" type="button" class="x-btn-primary" @click="openNew">+ 새 규칙</button>
    </div>

    <!-- 요약 -->
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <button type="button" class="x-kpi text-left hover:border-brand-300 transition-colors" :class="tab === 'rules' ? '!border-brand-500 ring-1 ring-brand-500/30' : ''" @click="tab = 'rules'">
        <div class="x-kpi-label">규칙</div>
        <div class="x-kpi-num">{{ rules.length }}<span class="text-sm font-bold text-slate-400 ml-1">개</span></div>
        <div class="text-[11px] text-slate-500 mt-0.5">사용 중 {{ enabledCount }} · 꺼짐 {{ rules.length - enabledCount }}</div>
      </button>
      <button type="button" class="x-kpi text-left hover:border-brand-300 transition-colors" :class="tab === 'audit' ? '!border-brand-500 ring-1 ring-brand-500/30' : ''" @click="tab = 'audit'">
        <div class="x-kpi-label">점검 필요</div>
        <div class="x-kpi-num" :class="auditIssueCount ? '!text-amber-600' : '!text-emerald-600'">{{ auditIssueCount }}<span class="text-sm font-bold text-slate-400 ml-1">건</span></div>
        <div class="text-[11px] text-slate-500 mt-0.5">{{ auditIssueCount ? '가려짐 · 충돌 · 중복' : '이상 없음' }}</div>
      </button>
      <button type="button" class="x-kpi text-left hover:border-brand-300 transition-colors" :class="tab === 'unclassified' ? '!border-brand-500 ring-1 ring-brand-500/30' : ''" @click="tab = 'unclassified'">
        <div class="x-kpi-label">미분류 가맹점</div>
        <div class="x-kpi-num">{{ unclassified.length }}<span class="text-sm font-bold text-slate-400 ml-1">곳</span></div>
        <div class="text-[11px] text-slate-500 mt-0.5">'기타'이고 규칙 없음</div>
      </button>
      <button type="button" class="x-kpi text-left hover:border-brand-300 transition-colors" :class="tab === 'apply' ? '!border-brand-500 ring-1 ring-brand-500/30' : ''" @click="tab = 'apply'">
        <div class="x-kpi-label">적용 대기 거래</div>
        <div class="x-kpi-num" :class="plan.length ? '!text-brand-700' : ''">{{ plan.length }}<span class="text-sm font-bold text-slate-400 ml-1">건</span></div>
        <div class="text-[11px] text-slate-500 mt-0.5">{{ plan.length ? '규칙대로 바꿀 수 있음' : '모두 반영됨' }}</div>
      </button>
    </div>

    <!-- 규칙 폼 (필요할 때만 펼침) -->
    <form v-if="formOpen" class="x-panel" @submit.prevent="submit">
      <div class="flex items-center justify-between mb-3">
        <b class="text-sm text-slate-900">{{ editingId ? '규칙 수정' : '새 규칙' }}</b>
        <button type="button" class="text-xs text-slate-500 hover:text-slate-800" @click="reset">{{ editingId ? '수정 취소' : '닫기' }} ✕</button>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-3">
        <label class="x-field lg:col-span-2"><span class="x-label">키워드 (쉼표로 여러 개)</span><input v-model="draft.keyword" type="text" class="x-input" placeholder="예: GS25, CU, 세븐일레븐" /></label>
        <label class="x-field"><span class="x-label">일치 방식</span>
          <select v-model="draft.mode" class="x-input"><option v-for="(l, k) in MODE_LABEL" :key="k" :value="k">{{ l }}</option></select>
        </label>
        <label class="x-field"><span class="x-label">카테고리</span>
          <select v-model="draft.category" class="x-input">
            <!-- 숨겼거나 삭제된 카테고리를 쓰는 규칙을 수정할 때도 현재 값이 비어 보이지 않게 -->
            <option v-if="draft.category && !categoryOptions.includes(draft.category)" :value="draft.category">{{ draft.category }} ({{ tax.categoryNames.value.includes(draft.category) ? '숨김' : '카테고리 목록에 없음' }})</option>
            <optgroup v-for="g in categoryGroups" :key="g.type" :label="g.type"><option v-for="c in g.names" :key="c" :value="c">{{ c }}</option></optgroup>
          </select>
        </label>
        <label class="x-field"><span class="x-label">결제수단 (선택)</span>
          <select v-model="draft.paymentMethod" class="x-input"><option value="">변경 안 함</option><option v-for="p in paymentOptions" :key="p" :value="p">{{ p }}</option></select>
        </label>
        <label class="x-field lg:col-span-2"><span class="x-label">태그 (선택, 공백/쉼표로 구분)</span><input v-model="draft.tagText" type="text" class="x-input" placeholder="예: 편의점 생활비" /></label>
        <label class="inline-flex items-center gap-2 text-sm text-slate-700 self-end h-10"><input v-model="draft.enabled" type="checkbox" class="rounded border-slate-300 text-brand-600" /> 사용</label>
      </div>
      <p class="text-[11px] text-slate-400 mt-2">공백과 대소문자는 무시하고 비교합니다. '정규식'은 고급 사용자용입니다 (예: <code>^스타벅스|이디야</code>).</p>
      <div v-if="impact" class="mt-3 rounded-lg border bg-white px-3 py-2.5 text-sm text-slate-700" :class="impact.shadowed.length ? 'border-amber-300' : 'border-slate-200'" data-test="impact">
        <div class="x-label mb-1.5">저장 전 미리보기</div>
        <template v-if="impact.matched === 0"><span class="text-slate-500">현재 거래 중 이 키워드에 맞는 거래가 없습니다.</span></template>
        <template v-else>
          <div class="flex flex-wrap gap-x-5 gap-y-1">
            <span>맞는 거래 <b class="tabular-nums">{{ impact.matched }}</b>건</span>
            <span>이 규칙이 적용 <b class="tabular-nums">{{ impact.wins }}</b>건</span>
            <span>카테고리가 바뀜 <b class="tabular-nums text-brand-700">{{ impact.changes }}</b>건</span>
          </div>
          <div v-for="x in impact.shadowed.slice(0, 3)" :key="x.rule.id" class="mt-1.5 text-xs rounded-md bg-amber-50 text-amber-800 px-2 py-1">⚠ {{ x.count }}건은 위쪽 규칙 '{{ x.rule.keyword }}' → {{ x.rule.category }} 에 먼저 잡혀 적용되지 않습니다</div>
          <ul v-if="impact.samples.length" class="mt-2 text-xs text-slate-500 space-y-0.5">
            <li v-for="(x, i) in impact.samples" :key="i" class="flex items-center gap-2"><span class="truncate flex-1">{{ x.description }}</span><span class="x-chip line-through opacity-60">{{ x.from }}</span><span class="text-slate-400">→</span><span class="x-chip !bg-brand-50 !text-brand-700">{{ x.to }}</span></li>
          </ul>
        </template>
      </div>
      <div class="flex justify-end gap-2 mt-3"><button type="button" class="x-btn" @click="reset">취소</button><button type="submit" class="x-btn-primary">{{ editingId ? '저장' : '규칙 추가' }}</button></div>
    </form>

    <!-- 탭 -->
    <div class="x-seg self-start overflow-x-auto max-w-full" role="tablist">
      <button type="button" role="tab" :class="{ on: tab === 'rules' }" :aria-selected="tab === 'rules'" @click="tab = 'rules'">규칙 목록</button>
      <button type="button" role="tab" :class="{ on: tab === 'audit' }" :aria-selected="tab === 'audit'" @click="tab = 'audit'">점검<span v-if="auditIssueCount" class="ml-1 text-[11px] text-amber-600">{{ auditIssueCount }}</span></button>
      <button type="button" role="tab" :class="{ on: tab === 'unclassified' }" :aria-selected="tab === 'unclassified'" @click="tab = 'unclassified'">미분류 가맹점<span v-if="unclassified.length" class="ml-1 text-[11px] text-slate-400">{{ unclassified.length }}</span></button>
      <button type="button" role="tab" :class="{ on: tab === 'apply' }" :aria-selected="tab === 'apply'" @click="tab = 'apply'">거래에 적용<span v-if="plan.length" class="ml-1 text-[11px] text-brand-600">{{ plan.length }}</span></button>
    </div>

    <!-- ① 규칙 목록 -->
    <section v-show="tab === 'rules'" class="card">
      <!-- 분류 시험 -->
      <div class="rounded-xl border border-slate-200 bg-slate-50/60 p-3 mb-4">
        <label class="flex items-center gap-3 flex-wrap"><span class="x-label whitespace-nowrap">분류 시험</span><input v-model="probe" type="text" class="x-input flex-1 min-w-[12rem] !bg-white" placeholder="가맹점명을 입력하면 어떤 규칙이 적용되는지 보여줍니다" /></label>
        <div v-if="probe.trim()" class="mt-2 text-sm rounded-lg px-3 py-2" :class="probeHits.length ? 'bg-emerald-50 text-emerald-800' : 'bg-white text-slate-500 border border-slate-200'">
          <template v-if="probeHits.length">
            '{{ probe }}' → <b>{{ probeHits[0].category }}</b> <span class="text-xs">({{ rules.indexOf(probeHits[0]) + 1 }}번 규칙 '{{ probeHits[0].keyword }}')</span>
            <div v-if="probeHits.length > 1" class="mt-1 text-xs text-slate-600">함께 맞지만 적용 안 됨:
              <span v-for="r in probeHits.slice(1)" :key="r.id" class="x-chip ml-1">{{ rules.indexOf(r) + 1 }}번 · {{ r.keyword }} → {{ r.category }}</span>
            </div>
          </template>
          <template v-else>맞는 규칙이 없습니다.</template>
        </div>
      </div>

      <!-- 필터 -->
      <div class="flex items-center gap-2 flex-wrap mb-3">
        <input v-model="q" type="search" class="x-input !w-56" placeholder="키워드·카테고리·태그 검색" />
        <select v-model="catFilter" class="x-input !w-44"><option value="">모든 카테고리</option><option v-for="c in usedCategories" :key="c" :value="c">{{ c }}</option></select>
        <label class="inline-flex items-center gap-1.5 text-sm text-slate-700"><input v-model="onlyIssues" type="checkbox" class="rounded border-slate-300 text-brand-600" /> 점검 필요만</label>
        <span class="flex-1"></span>
        <span v-if="filterActive" class="text-xs text-slate-500">{{ rows.length }} / {{ rules.length }}개 · 필터 중에는 순서 변경이 꺼집니다</span>
        <button v-if="missingDefaultCount > 0" type="button" class="x-btn-sm" title="일반 가맹점 키워드로 만든 기본 규칙 — 목록 맨 아래(가장 낮은 우선순위)에 추가됩니다" @click="onRestoreDefaults">기본 규칙 {{ missingDefaultCount }}개 추가</button>
      </div>

      <div v-if="rules.length === 0" class="x-empty">등록된 규칙이 없습니다. '+ 새 규칙'으로 첫 규칙을 만들어 보세요.</div>
      <div v-else-if="rows.length === 0" class="x-empty !py-8">조건에 맞는 규칙이 없습니다.</div>
      <div v-else class="overflow-x-auto rounded-xl border border-slate-200">
        <table class="w-full text-sm min-w-[52rem]">
          <thead class="bg-slate-50"><tr class="text-left">
            <th class="x-th w-24">우선순위</th><th class="x-th">키워드</th><th class="x-th">→ 카테고리</th><th class="x-th">결제수단 · 태그</th><th class="x-th w-36">적용 횟수</th><th class="x-th text-center w-14">사용</th><th class="x-th w-28"></th>
          </tr></thead>
          <tbody>
            <tr v-for="{ r, no } in rows" :key="r.id" class="border-t border-slate-100 hover:bg-slate-50/60" :class="[r.enabled ? '' : 'bg-slate-50/50', editingId === r.id ? '!bg-amber-50/70' : '']">
              <td class="x-td">
                <div class="flex items-center gap-1">
                  <span class="inline-grid place-items-center w-7 h-7 rounded-md bg-slate-100 text-xs font-extrabold text-slate-600 tabular-nums">{{ no }}</span>
                  <button type="button" class="x-btn-sm !px-1.5" :disabled="filterActive || no === 1" aria-label="위로" @click="move(r.id, -1)">↑</button>
                  <button type="button" class="x-btn-sm !px-1.5" :disabled="filterActive || no === rules.length" aria-label="아래로" @click="move(r.id, 1)">↓</button>
                </div>
              </td>
              <td class="x-td" :class="r.enabled ? '' : 'opacity-50'">
                <div class="flex flex-wrap items-center gap-1">
                  <span v-for="(k, ki) in keywordChips(r)" :key="ki" class="inline-flex items-center px-2 py-0.5 rounded-md bg-white border border-slate-300 text-slate-800 font-bold text-[13px] break-all">{{ k }}</span>
                  <span class="text-[11px] font-bold text-slate-400">{{ MODE_LABEL[r.mode] }}</span>
                  <span v-if="isDefaultRuleId(r.id)" class="x-chip !text-[10px] !py-0">기본</span>
                </div>
                <div v-if="issuesOf(r).length" class="flex flex-wrap gap-1 mt-1">
                  <span v-for="b in issuesOf(r)" :key="b.key" class="px-1.5 py-0.5 rounded text-[10px] font-extrabold" :class="b.cls" :title="b.title">{{ b.label }}</span>
                </div>
              </td>
              <td class="x-td" :class="r.enabled ? '' : 'opacity-50'"><span class="inline-flex items-center px-2.5 py-1 rounded-lg bg-brand-50 text-brand-700 font-extrabold text-[13px]">{{ r.category }}</span></td>
              <td class="x-td text-xs text-slate-500" :class="r.enabled ? '' : 'opacity-50'"><span v-if="r.paymentMethod" class="x-chip">{{ r.paymentMethod }}</span><span v-for="t in r.tags" :key="t" class="x-chip ml-1">#{{ t }}</span><span v-if="!r.paymentMethod && r.tags.length === 0" class="text-slate-300">–</span></td>
              <td class="x-td" :class="r.enabled ? '' : 'opacity-50'">
                <div class="tabular-nums text-slate-700 font-bold">{{ r.hits.toLocaleString('ko-KR') }}<span class="text-xs font-medium text-slate-400"> 회</span></div>
                <div class="h-1 mt-1 rounded-full bg-slate-100 overflow-hidden"><div class="h-full rounded-full bg-brand-400" :style="{ width: Math.max(r.hits ? 4 : 0, Math.round((r.hits / maxHits) * 100)) + '%' }"></div></div>
              </td>
              <td class="x-td text-center"><input type="checkbox" :checked="r.enabled" class="rounded border-slate-300 text-brand-600" :aria-label="r.keyword + ' 사용'" @change="updateRule(r.id, { enabled: ($event.target as HTMLInputElement).checked })" /></td>
              <td class="x-td text-right whitespace-nowrap"><button type="button" class="x-btn-sm" @click="startEdit(r)">수정</button><button type="button" class="x-btn-sm x-btn-danger ml-1" @click="onRemove(r)">삭제</button></td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- ② 점검 -->
    <section v-show="tab === 'audit'" class="card">
      <h3 class="font-bold text-slate-900">규칙 점검</h3>
      <p class="text-xs text-slate-500 mt-0.5">현재 거래 기준으로 규칙끼리 부딪히거나 쓰이지 않는 것을 찾습니다.</p>
      <div v-if="!auditIssueCount && !audit.unused.length" class="mt-4 rounded-xl bg-emerald-50 text-emerald-800 px-4 py-6 text-center text-sm font-bold">✓ 문제가 없습니다</div>
      <div v-if="audit.shadowed.length" class="mt-4 rounded-xl border border-amber-200 bg-amber-50/40 p-3">
        <div class="font-bold text-sm text-amber-900">가려진 규칙 <span class="x-chip !bg-amber-100 !text-amber-800 ml-1">{{ audit.shadowed.length }}</span></div>
        <p class="text-xs text-amber-800/80 mb-2">맞는 거래는 있지만 위쪽 규칙이 항상 먼저 잡아 한 번도 적용되지 않습니다. 순서를 바꾸거나 키워드를 구체화하세요.</p>
        <ul class="divide-y divide-amber-100 text-sm">
          <li v-for="x in audit.shadowed" :key="x.rule.id" class="py-2 flex items-center gap-2 flex-wrap">
            <b class="text-slate-800">{{ x.rule.keyword }}</b><span class="text-slate-400">→ {{ x.rule.category }}</span>
            <span class="text-xs text-amber-800">{{ x.matched }}건 전부 '{{ x.by.keyword }}' → {{ x.by.category }} 에 가려짐</span>
            <span class="flex-1"></span><button type="button" class="x-btn-sm" @click="editRule(x.rule)">수정</button>
          </li>
        </ul>
      </div>
      <div v-if="audit.conflicts.length" class="mt-3 rounded-xl border border-rose-200 bg-rose-50/40 p-3">
        <div class="font-bold text-sm text-rose-900">충돌 <span class="x-chip !bg-rose-100 !text-rose-700 ml-1">{{ audit.conflicts.length }}</span></div>
        <p class="text-xs text-rose-800/80 mb-2">같은 거래에 부딪힌 키워드의 카테고리가 다릅니다. 지금은 위쪽(진한 칩) 규칙이 적용됩니다. 카테고리를 하나 고르면 그 카테고리로만 분류되게 정리합니다.</p>
        <ul class="divide-y divide-rose-100 text-sm">
          <li v-for="c in audit.conflicts.slice(0, 10)" :key="c.winner.id + c.loser.id" class="py-2 flex items-center gap-2 flex-wrap" data-test="conflict">
            <span class="x-chip !bg-brand-50 !text-brand-700" :title="c.winner.keyword">{{ c.winnerKeys.join(', ') }} → {{ c.winner.category }}</span><span class="text-slate-400 text-xs">vs</span><span class="x-chip" :title="c.loser.keyword">{{ c.loserKeys.join(', ') }} → {{ c.loser.category }}</span>
            <span class="text-xs text-slate-500">{{ c.count }}건 · 예: {{ c.example }}</span>
            <span class="flex-1"></span>
            <span class="text-xs text-slate-500">하나로 정리:</span>
            <button type="button" class="x-btn-sm" :title="`부딪힌 거래를 '${c.winner.category}' 카테고리로만 분류`" @click="resolveConflict(c, c.winner)">{{ c.winner.category }}</button>
            <button type="button" class="x-btn-sm" :title="`부딪힌 거래를 '${c.loser.category}' 카테고리로만 분류`" @click="resolveConflict(c, c.loser)">{{ c.loser.category }}</button>
            <button type="button" class="x-btn-sm" @click="editRule(c.loser)">수정</button>
          </li>
        </ul>
      </div>
      <div v-if="audit.duplicates.length" class="mt-3 rounded-xl border border-amber-200 bg-amber-50/40 p-3">
        <div class="font-bold text-sm text-amber-900">중복 규칙 <span class="x-chip !bg-amber-100 !text-amber-800 ml-1">{{ audit.duplicates.length }}</span></div>
        <ul class="text-sm mt-1"><li v-for="(g, i) in audit.duplicates" :key="i" class="py-1">{{ g[0].keyword }} <span class="text-xs text-slate-500">· {{ g.length }}개 ({{ g.map((r) => r.category).join(', ') }})</span></li></ul>
      </div>
      <details v-if="audit.unused.length" class="mt-3 text-sm rounded-xl border border-slate-200 p-3">
        <summary class="cursor-pointer font-bold text-slate-700">어떤 거래에도 맞지 않는 규칙 <span class="x-chip ml-1">{{ audit.unused.length }}</span> <span class="text-xs font-medium text-slate-400">· 문제는 아니며 정리 후보입니다</span></summary>
        <div class="mt-2 flex flex-wrap gap-1.5"><button v-for="r in audit.unused" :key="r.id" type="button" class="x-chip hover:bg-brand-50" @click="editRule(r)">{{ r.keyword }} <span class="text-slate-400 font-medium">→ {{ r.category }}</span></button></div>
      </details>
    </section>

    <!-- ③ 미분류 가맹점 -->
    <section v-show="tab === 'unclassified'" class="card">
      <h3 class="font-bold text-slate-900">미분류 가맹점</h3>
      <p class="text-xs text-slate-500 mt-0.5">'기타'로 남았고 어떤 규칙에도 안 걸린 거래를 가맹점별로 묶었습니다. 카테고리를 고르고 규칙을 만들면 이름이 포함된 모든 거래에 적용됩니다.</p>
      <div v-if="unclassified.length === 0" class="mt-4 rounded-xl bg-emerald-50 text-emerald-800 px-4 py-6 text-center text-sm font-bold">✓ 미분류로 남은 가맹점이 없습니다</div>
      <template v-else>
        <div class="mt-3 overflow-x-auto rounded-xl border border-slate-200">
          <table class="w-full text-sm min-w-[40rem]">
            <thead class="bg-slate-50"><tr class="text-left"><th class="x-th">가맹점</th><th class="x-th text-right">건수</th><th class="x-th text-right">금액 합계</th><th class="x-th w-48">카테고리</th><th class="x-th w-28"></th></tr></thead>
            <tbody>
              <tr v-for="g in shownUn" :key="g.key" class="border-t border-slate-100 hover:bg-slate-50/60">
                <td class="x-td"><b class="text-slate-800">{{ g.key }}</b><div class="text-[11px] text-slate-400 truncate max-w-xs">{{ g.samples.join(' · ') }}</div></td>
                <td class="x-td text-right tabular-nums font-bold">{{ g.count }}</td>
                <td class="x-td text-right tabular-nums">{{ g.total.toLocaleString('ko-KR') }}원</td>
                <td class="x-td"><select v-model="pickCat[g.key]" class="x-input"><option :value="undefined" disabled>카테고리 선택</option><optgroup v-for="cg in categoryGroups" :key="cg.type" :label="cg.type"><option v-for="c in cg.names" :key="c" :value="c">{{ c }}</option></optgroup></select></td>
                <td class="x-td text-right"><button type="button" class="x-btn-sm" :class="pickCat[g.key] ? '!bg-brand-600 !text-white !border-brand-600 hover:!bg-brand-700' : ''" :disabled="!pickCat[g.key]" @click="createFromMerchant(g)">규칙 만들기</button></td>
              </tr>
            </tbody>
          </table>
        </div>
        <button v-if="unclassified.length > 10" type="button" class="x-btn-sm mt-2" @click="showAllUn = !showAllUn">{{ showAllUn ? '접기' : `${unclassified.length - 10}곳 더 보기` }}</button>
      </template>
    </section>

    <!-- ④ 기존 거래에 적용 -->
    <section v-show="tab === 'apply'" class="card">
      <div class="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h3 class="font-bold text-slate-900">이미 있는 거래에 적용</h3>
          <p class="text-xs text-slate-500 mt-0.5">기본은 카테고리가 '기타'(미분류)인 거래만 바꿉니다. 직접 고른 카테고리나 환불 거래는 건드리지 않습니다.</p>
        </div>
        <button type="button" class="x-btn-primary" :disabled="selected.length === 0" data-test="apply-btn" @click="onApply">{{ selected.length }}건 적용</button>
      </div>
      <label class="inline-flex items-center gap-2 text-sm text-slate-700 mt-3"><input v-model="overwrite" type="checkbox" class="rounded border-slate-300 text-brand-600" /> 이미 분류된 거래도 규칙대로 덮어쓰기 <span class="text-xs text-amber-600">(환불 제외)</span></label>
      <div v-if="plan.length === 0" class="x-empty !py-6">{{ rules.length === 0 ? '규칙을 먼저 등록하세요.' : '적용할 거래가 없습니다.' }}</div>
      <template v-else>
        <div class="mt-3 flex items-center gap-2 flex-wrap">
          <input v-model="applyQ" type="search" class="x-input !w-56" placeholder="내용·규칙 키워드 검색" data-test="apply-q" />
          <select v-model="applyFrom" class="x-input !w-40" data-test="apply-from"><option value="">현재: 전체</option><option v-for="c in fromOptions" :key="c" :value="c">{{ c }}</option></select>
          <select v-model="applyTo" class="x-input !w-40" data-test="apply-to"><option value="">변경: 전체</option><option v-for="c in toOptions" :key="c" :value="c">{{ c }}</option></select>
          <button v-if="applyFilterActive" type="button" class="x-btn-sm" @click="clearApplyFilter">필터 해제</button>
        </div>
        <div class="mt-2 flex items-center gap-2 flex-wrap text-sm">
          <span class="text-xs text-slate-500">날짜</span>
          <input v-model="applyDateFrom" type="date" class="x-input !w-40" aria-label="시작일" data-test="apply-date-from" />
          <span class="text-slate-400">~</span>
          <input v-model="applyDateTo" type="date" class="x-input !w-40" aria-label="종료일" data-test="apply-date-to" />
          <button type="button" class="x-btn-sm" @click="setApplyRange('thisMonth')">이번 달</button>
          <button type="button" class="x-btn-sm" @click="setApplyRange('lastMonth')">지난달</button>
          <button type="button" class="x-btn-sm" @click="setApplyRange('last3')">최근 3개월</button>
          <span v-if="applyDateError" class="text-xs text-rose-600">{{ applyDateError }}</span>
        </div>
        <div class="mt-2 flex items-center gap-2 text-xs text-slate-500">
          <span>{{ selected.length }} / {{ filteredPlan.length }}건 선택<template v-if="applyFilterActive"> · 전체 {{ plan.length }}건 중 필터됨</template></span>
          <span class="flex-1"></span>
          <span v-if="applySort">정렬 중 · <button type="button" class="underline hover:text-slate-800" @click="applySort = null">기본 순서</button></span>
        </div>
        <div v-if="filteredPlan.length === 0" class="x-empty !py-6">조건에 맞는 거래가 없습니다.</div>
        <div v-else class="mt-1.5 overflow-x-auto rounded-xl border border-slate-200">
          <table class="w-full text-sm min-w-[44rem]">
            <thead class="bg-slate-50"><tr class="text-left">
              <th class="x-th w-10"><input type="checkbox" :checked="allSelected" :indeterminate="someSelected" class="rounded border-slate-300 text-brand-600" aria-label="전체 선택" data-test="apply-all" @change="toggleAll" /></th>
              <th v-for="h in ([['date', '날짜', 'w-28'], ['description', '내용', ''], ['amount', '금액', 'w-28 text-right'], ['from', '현재', 'w-28'], ['to', '→ 변경', 'w-28'], ['rule', '규칙', 'w-36']] as const)" :key="h[0]" class="x-th" :class="h[2]" :aria-sort="applySort?.key === h[0] ? (applySort.dir === 1 ? 'ascending' : 'descending') : 'none'">
                <button type="button" class="inline-flex items-center gap-1 hover:text-slate-900" :class="applySort?.key === h[0] ? 'text-brand-700' : ''" :data-test="'apply-sort-' + h[0]" @click="sortBy(h[0])">{{ h[1] }}<span class="text-[10px] w-2">{{ sortMark(h[0]) }}</span></button>
              </th>
            </tr></thead>
            <tbody>
              <tr v-for="c in shown" :key="c.id" class="border-t border-slate-100 hover:bg-slate-50/60 cursor-pointer" :class="excluded.has(c.id) ? 'opacity-50' : ''" @click="toggleOne(c.id)">
                <td class="x-td"><input type="checkbox" :checked="!excluded.has(c.id)" class="rounded border-slate-300 text-brand-600" :aria-label="descOf(c.id) + ' 적용'" data-test="apply-row" @click.stop @change="toggleOne(c.id)" /></td>
                <td class="x-td text-xs text-slate-500 tabular-nums whitespace-nowrap">{{ dateOf(c.id) }}</td>
                <td class="x-td text-slate-700"><div class="truncate max-w-[18rem]">{{ descOf(c.id) }}</div></td>
                <td class="x-td text-right tabular-nums whitespace-nowrap">{{ (txById.get(c.id)?.amount ?? 0).toLocaleString('ko-KR') }}원</td>
                <td class="x-td"><span class="x-chip line-through opacity-60">{{ c.from }}</span></td>
                <td class="x-td"><span class="x-chip !bg-brand-50 !text-brand-700">{{ c.to }}</span></td>
                <td class="x-td text-[11px] text-slate-400"><div class="truncate max-w-[9rem]">{{ c.rule.keyword }}</div></td>
              </tr>
            </tbody>
          </table>
        </div>
        <button v-if="sortedPlan.length > 12" type="button" class="x-btn-sm mt-2" @click="showAll = !showAll">{{ showAll ? '접기' : `${sortedPlan.length - 12}건 더 보기` }}</button>
      </template>
    </section>
  </div>
</template>
