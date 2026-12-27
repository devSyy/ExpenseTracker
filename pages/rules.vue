<script setup lang="ts">
// 분류 규칙 — 가맹점/내용에 키워드가 들어 있으면 카테고리(와 결제수단·태그)를 자동으로 정한다.
// 업로드·수기 추가 때 자동으로 쓰이고, 이미 있는 거래에도 미리보기를 거쳐 일괄 적용할 수 있다.
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useAutoRules, ruleMatchCtx, type RemovedRules } from '~/composables/useAutoRules'
import { useExpenses } from '~/composables/useExpenses'
import { useTaxonomies } from '~/composables/useTaxonomies'
import { useTxMeta, normalizeTag } from '~/composables/useTxMeta'
import {
  MODE_LABEL, matches, matchingRules, planChanges, previewRuleImpact, auditRules, unclassifiedMerchants, regexError, planConflictResolution,
  normalizeForSearch, ruleMatches, matchedKeywords, exportRulesJson, parseRulesImport, conditionLabels, hasConditions, conditionsError, isWeakMerchantKey,
  type AutoRule, type RuleConflict, type UnclassifiedMerchant, type RuleConditions
} from '~/utils/autoRules'
import { isDefaultRuleId, isModifiedDefault } from '~/utils/defaultAutoRules'
import { REFUND_CATEGORY, type TxType } from '~/utils/types'
import { withBackupHint } from '~/utils/backupHint'
import { createId } from '~/utils/id'
import { downloadBytes } from '~/utils/download'
import { todayYmd } from '~/utils/format'
import type { RuleDraft } from '~/components/AutoRuleForm.vue'

useHead({ title: '분류 규칙 · 가계부' })

const {
  rules, addRule, updateRule, removeRule, removeRules, undoRemove, replaceRules, move, moveTo, duplicateRule,
  setEnabled, setCategory, resetToDefault, importRules, addHits, missingDefaultCount, restoreDefaults,
  unclassifiedCategories, setUnclassifiedCategories
} = useAutoRules()
const { transactions, updateTransactions, saveToStorage } = useExpenses()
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

const toast = ref<{ kind: 'ok' | 'err'; text: string; action?: { label: string; run: () => void } } | null>(null)
let tt: ReturnType<typeof setTimeout> | undefined
function notify(kind: 'ok' | 'err', text: string, action?: { label: string; run: () => void }) {
  toast.value = { kind, text, action }
  if (tt) clearTimeout(tt)
  tt = setTimeout(() => (toast.value = null), action ? 7000 : 3600)
}
function runToastAction() {
  const a = toast.value?.action
  toast.value = null
  a?.run()
}

// ── 탭 ──
type Tab = 'rules' | 'audit' | 'unclassified' | 'apply'
const tab = ref<Tab>('rules')

// ── 폼 ──
// 새 규칙은 기본으로 맨 위에 넣는다 — 직접 만든 규칙이 넓은 기본 규칙(커피·마트…)에 가려지지 않게
const blank = (): RuleDraft => ({
  keyword: '', mode: 'contains', category: '', paymentMethod: '', tagText: '', enabled: true, position: 'top',
  exclude: '', txType: 'auto', minAmount: '', maxAmount: '', whenPayments: []
})
const draft = reactive<RuleDraft>(blank())
const editingId = ref<string | null>(null)
const tagsOf = (text: string) => [...new Set(text.split(/[,\s]+/).map(normalizeTag).filter(Boolean))]
/** 금액 입력 → 숫자. 비면 undefined, 숫자가 아니면 NaN(검사에서 걸린다). '12,900원'처럼 써도 된다 */
const toAmount = (s: string): number | undefined => {
  const t = String(s ?? '').replace(/[,\s원]/g, '')
  if (!t) return undefined
  const n = Number(t)
  return Number.isFinite(n) ? n : NaN
}
/** 폼의 조건 입력값 — 빈 값도 키를 남긴다(수정할 때 조건을 지우려면 키가 있어야 한다) */
function draftConditions(src: Pick<RuleDraft, 'exclude' | 'txType' | 'minAmount' | 'maxAmount' | 'whenPayments'> = draft): RuleConditions {
  return {
    exclude: src.exclude.trim() || undefined,
    txType: src.txType === 'auto' ? undefined : src.txType,
    minAmount: toAmount(src.minAmount),
    maxAmount: toAmount(src.maxAmount),
    whenPayments: src.whenPayments.length ? [...src.whenPayments] : undefined
  }
}
/** 조건 칸을 하나라도 채웠는지 — 폼에서 조건 영역을 펼쳐 둘지 정한다 */
const draftHasConditions = computed(() => !!(draft.exclude.trim() || draft.txType !== 'auto' || draft.minAmount.trim() || draft.maxAmount.trim() || draft.whenPayments.length))

/** 새 규칙 폼(목록 위)이 열렸는지. 수정 폼은 editingId가 있을 때 그 규칙 행 바로 아래에 열린다 */
const formOpen = ref(false)
function reset() { Object.assign(draft, blank()); draft.category = categoryOptions.value[0] ?? ''; editingId.value = null; formOpen.value = false }
reset()
function openNew() { Object.assign(draft, blank()); draft.category = categoryOptions.value[0] ?? ''; editingId.value = null; formOpen.value = true }
const extraCategoryLabel = computed(() =>
  draft.category && !categoryOptions.value.includes(draft.category)
    ? `${draft.category} (${tax.categoryNames.value.includes(draft.category) ? '숨김' : '카테고리 목록에 없음'})`
    : null
)

/** 규칙 행으로 스크롤하고 잠깐 강조한다 (수정 폼이 그 아래에 열리므로 화면 밖에서 열리지 않게) */
const flashId = ref<string | null>(null)
let ft: ReturnType<typeof setTimeout> | undefined
async function revealRule(id: string, flash = true) {
  // 필터에 가려 있으면 필터를 푼다 — 고치는 규칙이 안 보이면 폼도 안 보인다
  if (!rows.value.some((x) => x.r.id === id)) clearListFilter()
  await nextTick()
  // 표(넓은 화면)와 카드(좁은 화면) 중 지금 보이는 쪽
  const el = [...document.querySelectorAll<HTMLElement>(`[data-rule-id="${id}"]`)].find((e) => e.offsetParent !== null)
  el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  if (flash) {
    flashId.value = id
    if (ft) clearTimeout(ft)
    ft = setTimeout(() => (flashId.value = null), 1800)
  }
}
function startEdit(r: AutoRule) {
  editingId.value = r.id
  formOpen.value = false
  tab.value = 'rules'
  Object.assign(draft, {
    keyword: r.keyword, mode: r.mode, category: r.category, paymentMethod: r.paymentMethod, tagText: r.tags.join(' '), enabled: r.enabled,
    exclude: r.exclude ?? '', txType: r.txType ?? 'auto',
    minAmount: r.minAmount != null ? String(r.minAmount) : '', maxAmount: r.maxAmount != null ? String(r.maxAmount) : '',
    whenPayments: [...(r.whenPayments ?? [])]
  })
  revealRule(r.id, false)
}
function submit() {
  const conds = draftConditions()
  const condErr = conditionsError(conds)
  if (condErr) { notify('err', condErr); return }
  const body = { keyword: draft.keyword, mode: draft.mode, category: draft.category, paymentMethod: draft.paymentMethod, tags: tagsOf(draft.tagText), enabled: draft.enabled, ...conds }
  const id = editingId.value
  const before = rules.value
  const r: { ok: boolean; error?: string; id?: string } = id ? updateRule(id, body) : addRule(body, draft.position)
  if (!r.ok) { notify('err', r.error ?? '저장하지 못했습니다'); return }
  notifyUndoable(withBackupHint(id ? '규칙을 수정했습니다' : draft.position === 'top' ? '규칙을 맨 위에 추가했습니다' : '규칙을 맨 아래에 추가했습니다'), before, id ? '수정 전으로 되돌렸습니다' : '추가를 취소했습니다')
  const newId = id ?? r.id
  reset()
  if (newId) revealRule(newId)
}
/**
 * 규칙 목록을 바꾼 작업에 '되돌리기'를 붙인다. 그 사이 목록이 또 바뀌었으면(다른 편집·동기화) 되돌리지 않는다 —
 * 통째로 되돌리면 그 사이의 변경까지 지워진다.
 */
function notifyUndoable(text: string, before: AutoRule[], undoneText = '되돌렸습니다') {
  if (rules.value === before) { notify('ok', text); return }
  // 고치지 않은 옛 기본 규칙은 감시자가 곧바로 최신 정의로 올리므로, 그 뒤의 목록을 기준으로 삼는다
  let after = rules.value
  nextTick(() => { after = rules.value })
  notify('ok', text, {
    label: '되돌리기',
    run: () => {
      if (rules.value !== after) { notify('err', '그 사이 규칙이 바뀌어 되돌리지 못했습니다'); return }
      if (editingId.value) reset()
      replaceRules(before)
      notify('ok', undoneText)
    }
  })
}
/** 삭제 후 되돌리기 토스트 */
function notifyRemoved(token: RemovedRules | null, label: string) {
  if (!token) return
  if (editingId.value && token.removed.some((x) => x.rule.id === editingId.value)) reset()
  notify('ok', withBackupHint(`${label} 삭제했습니다`), {
    label: '되돌리기',
    run: () => {
      const n = undoRemove(token)
      notify(n ? 'ok' : 'err', n ? `규칙 ${n}개를 되살렸습니다` : '되살릴 규칙이 없습니다')
    }
  })
}
function onRemove(r: AutoRule) {
  if (!window.confirm(`'${r.keyword}' 규칙을 삭제할까요?\n이미 분류된 거래는 그대로 남습니다.`)) return
  notifyRemoved(removeRule(r.id), `'${r.keyword}' 규칙을`)
}
function onToggle(r: AutoRule, ev: Event) {
  const el = ev.target as HTMLInputElement
  const res = updateRule(r.id, { enabled: el.checked })
  // 실패하면 체크 표시를 실제 값으로 되돌린다 — 화면과 저장값이 어긋나지 않게
  if (!res.ok) { el.checked = r.enabled; notify('err', res.error ?? '바꾸지 못했습니다') }
}
function onDuplicate(r: AutoRule) {
  const id = duplicateRule(r.id)
  if (!id) return
  const copy = rules.value.find((x) => x.id === id)
  if (copy) startEdit(copy)
  notify('ok', '바로 아래에 복제했습니다 — 키워드를 고쳐 저장하세요')
}
function onResetDefault(r: AutoRule) {
  if (!window.confirm(`'${r.keyword}' 기본 규칙을 처음 정의로 되돌릴까요?\n키워드·방식·카테고리·결제수단·태그가 바뀌고, 순서·사용 여부·적용 횟수는 그대로입니다.`)) return
  const before = rules.value
  const res = resetToDefault(r.id)
  if (!res.ok) { notify('err', res.error ?? '되돌리지 못했습니다'); return }
  if (editingId.value === r.id) reset()
  notifyUndoable(withBackupHint('기본값으로 되돌렸습니다'), before, '고친 내용으로 되돌렸습니다')
}
function onMoveTo(r: AutoRule, index: number) {
  moveTo(r.id, index)
  revealRule(r.id)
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
// txType: 파일의 '타입' 열(수입·지출·이체) — 규칙의 유형 조건과 '자동' 판정(수입 거래에 지출 규칙 금지)에 쓴다
const targets = computed(() => transactions.value.map((t) => ({ id: t.id, description: t.description, category: t.category, paymentMethod: t.paymentMethod, amount: t.amount, txType: t.fileType })))
const baseOpts = computed(() => ({ ...ruleMatchCtx, unclassified: unclassifiedCategories.value, protectedCategories: [REFUND_CATEGORY] }))
/** 미분류 카테고리 이름 (안내 문구용) — "'기타'" 또는 "'기타'·'미분류'" */
const unclassifiedLabel = computed(() => unclassifiedCategories.value.map((c) => `'${c}'`).join('·'))
const unclassifiedPick = ref('')
/** 추가 후보 — 이미 있는 카테고리 + 흔한 미분류 이름 (환불·이미 고른 것 제외) */
const unclassifiedChoices = computed(() =>
  [...new Set([...tax.categoryNames.value, '미분류', '분류없음', '기타지출'])]
    .filter((n) => !unclassifiedCategories.value.includes(n) && n !== REFUND_CATEGORY)
)
function addUnclassified() {
  const c = unclassifiedPick.value.trim()
  unclassifiedPick.value = ''
  if (!c || unclassifiedCategories.value.includes(c)) return
  if (c === REFUND_CATEGORY) { notify('err', '환불은 미분류로 볼 수 없습니다 — 환불 거래는 규칙이 건드리지 않습니다'); return }
  const r = setUnclassifiedCategories([...unclassifiedCategories.value, c])
  if (!r.ok) notify('err', r.error ?? '바꾸지 못했습니다')
}
function removeUnclassified(c: string) {
  const r = setUnclassifiedCategories(unclassifiedCategories.value.filter((x) => x !== c))
  if (!r.ok) notify('err', r.error ?? '바꾸지 못했습니다')
}
const plan = computed(() => planChanges(rules.value, targets.value, { ...baseOpts.value, overwrite: overwrite.value }))

// ── 저장 전 영향 미리보기 (폼에 입력 중인 규칙이 과거 거래에 미칠 영향) ──
// 미리보기는 모든 거래를 훑으므로 입력이 멈춘 뒤에 계산한다 — 키를 누를 때마다 돌면 거래가 많을 때 입력이 끊긴다
const IMPACT_DELAY = 250
const impactDraft = ref<({ id?: string; keyword: string; mode: RuleDraft['mode']; category: string; position: RuleDraft['position'] } & RuleConditions) | null>(null)
let impactTimer: ReturnType<typeof setTimeout> | undefined
watch(
  () => [draft.keyword, draft.mode, draft.category, draft.position, editingId.value, draft.exclude, draft.txType, draft.minAmount, draft.maxAmount, draft.whenPayments.join('\u0000')] as const,
  () => {
    if (impactTimer) clearTimeout(impactTimer)
    impactTimer = setTimeout(() => {
      const conds = draftConditions()
      impactDraft.value = conditionsError(conds)
        ? null
        : { id: editingId.value ?? undefined, keyword: draft.keyword.trim(), mode: draft.mode, category: draft.category, position: draft.position, ...conds }
    }, IMPACT_DELAY)
  },
  { immediate: true }
)
/** 조건 입력 오류 — 금액 칸은 바로 알려 준다 */
const draftConditionError = computed(() => conditionsError(draftConditions()))
onBeforeUnmount(() => { if (impactTimer) clearTimeout(impactTimer) })
/** 정규식 오류 — 정적 검사라 바로 보여 준다 */
const draftRegexError = computed(() => (draft.mode === 'regex' && draft.keyword.trim() ? regexError(draft.keyword.trim()) : null))
const impact = computed(() => {
  const d = impactDraft.value
  if (!d || !d.keyword || !d.category) return null
  if (d.mode === 'regex' && regexError(d.keyword)) return null
  return previewRuleImpact(rules.value, d, targets.value, { ...baseOpts.value, overwrite: overwrite.value })
})

// ── 규칙 점검 (가려진 규칙 · 충돌 · 미사용 · 중복) ──
const audit = computed(() => auditRules(rules.value, targets.value, baseOpts.value))
const auditIssueCount = computed(() => audit.value.shadowed.length + audit.value.conflicts.length + audit.value.duplicates.length)
function editRule(r: AutoRule) { startEdit(r) }
const shadowedIds = computed(() => new Set(audit.value.shadowed.map((x) => x.rule.id)))
const unusedIds = computed(() => new Set(audit.value.unused.map((r) => r.id)))
const dupIds = computed(() => new Set(audit.value.duplicates.flat().map((r) => r.id)))
const conflictIds = computed(() => new Set(audit.value.conflicts.flatMap((c) => [c.winner.id, c.loser.id])))
/** 충돌 한 쌍을 keep 규칙의 카테고리 하나로 정리한다 — 부딪힌 키워드를 상대 규칙에서 빼거나, 순서를 올리거나, 확정한다 */
function resolveConflict(c: RuleConflict, keep: AutoRule) {
  const plan = planConflictResolution(rules.value, c, keep.id, targets.value, baseOpts.value)
  if (!plan) return
  const other = keep.id === c.winner.id ? c.loser : c.winner
  if (plan.sideEffects > 0 && !window.confirm(
    `'${keep.category}' 규칙을 '${other.category}' 규칙 위로 올립니다.\n충돌한 ${c.count}건 말고도 다른 거래 ${plan.sideEffects}건의 분류가 바뀝니다. 계속할까요?`
  )) return
  const before = rules.value
  replaceRules(plan.rules)
  const msg = plan.method === 'strip'
    ? `'${other.category}' 규칙에서 키워드 '${plan.removed.join(', ')}' 삭제 — 이제 '${keep.category}' 카테고리로만 분류됩니다`
    : plan.method === 'reorder'
      ? `'${keep.category}' 규칙을 위로 올렸습니다 — 이제 '${keep.category}' 카테고리로 분류됩니다`
      : `지금처럼 '${keep.category}' 카테고리로 분류하도록 확정했습니다`
  notifyUndoable(withBackupHint(`${msg}. 이미 있는 거래는 '거래에 적용' 탭에서 반영하세요`), before, '충돌 정리 전으로 되돌렸습니다')
}
/** 점검 탭의 충돌 목록 — 기본 10건, 더 보기로 전부 */
const CONFLICT_LIMIT = 10
const showAllConflicts = ref(false)
const shownConflicts = computed(() => (showAllConflicts.value ? audit.value.conflicts : audit.value.conflicts.slice(0, CONFLICT_LIMIT)))
type Issue = { key: string; label: string; cls: string; title: string }
/** 규칙별 점검 배지 — 행마다 여러 번 계산하지 않게 한 번에 만든다 */
const issuesById = computed(() => {
  const m = new Map<string, Issue[]>()
  for (const r of rules.value) {
    const out: Issue[] = []
    if (shadowedIds.value.has(r.id)) out.push({ key: 's', label: '가려짐', cls: 'bg-amber-100 text-amber-800', title: '맞는 거래가 있지만 위쪽 규칙이 항상 먼저 잡습니다' })
    if (conflictIds.value.has(r.id)) out.push({ key: 'c', label: '충돌', cls: 'bg-rose-100 text-rose-700', title: '같은 거래에 카테고리가 다른 규칙이 함께 맞습니다' })
    if (dupIds.value.has(r.id)) out.push({ key: 'd', label: '중복', cls: 'bg-amber-100 text-amber-800', title: '같은 키워드·방식의 규칙이 더 있습니다' })
    if (r.enabled && unusedIds.value.has(r.id)) out.push({ key: 'u', label: '미사용', cls: 'bg-slate-100 text-slate-500', title: '현재 거래 중 맞는 것이 없습니다' })
    if (out.length) m.set(r.id, out)
  }
  return m
})
const NO_ISSUES: Issue[] = []
const issuesOf = (r: AutoRule) => issuesById.value.get(r.id) ?? NO_ISSUES
/** 규칙별 "지금 거래 기준" 통계 — 맞는 거래 / 실제로 분류하는 거래 (환불 제외) */
const statOf = computed(() => new Map(audit.value.stats.map((s) => [s.rule.id, s])))
const winsOf = (r: AutoRule) => statOf.value.get(r.id)?.wins ?? 0
const matchedOf = (r: AutoRule) => statOf.value.get(r.id)?.matched ?? 0

// ── 목록 필터 · 정렬 ──
const q = ref('')
const catFilter = ref('')
const kindFilter = ref<'' | 'user' | 'default'>('')
const stateFilter = ref<'' | 'on' | 'off'>('')
const onlyIssues = ref(false)
type ListSort = 'priority' | 'wins' | 'hits' | 'category' | 'keyword'
const LIST_SORT_LABEL: Record<ListSort, string> = { priority: '우선순위 순', wins: '지금 분류하는 거래 많은 순', hits: '누적 적용 많은 순', category: '카테고리 이름 순', keyword: '키워드 이름 순' }
const listSort = ref<ListSort>('priority')
const filterActive = computed(() => !!q.value.trim() || !!catFilter.value || !!kindFilter.value || !!stateFilter.value || onlyIssues.value)
/** 좁은 화면에서 필터·정렬 칸을 펼쳤는지 — 접어 두면 검색창만 보인다 */
const showListFilters = ref(false)
/** 검색어를 뺀 필터·정렬 중 기본값이 아닌 것 수 (접힌 필터 버튼에 표시) */
const listFilterCount = computed(() => [catFilter.value, kindFilter.value, stateFilter.value, onlyIssues.value, listSort.value !== 'priority'].filter(Boolean).length)
/** 순서를 바꿀 수 있는지 — 일부만 보이거나 다른 기준으로 정렬하면 화면 순서가 우선순위와 달라 헷갈린다 */
const reorderable = computed(() => !filterActive.value && listSort.value === 'priority')
function clearListFilter() { q.value = ''; catFilter.value = ''; kindFilter.value = ''; stateFilter.value = ''; onlyIssues.value = false }
const rows = computed(() => {
  // 분류 시험과 같은 기준(공백·대소문자 무시)으로 찾는다
  const kw = normalizeForSearch(q.value)
  const list = rules.value
    .map((r, i) => ({ r, no: i + 1 }))
    .filter(({ r }) => (!catFilter.value || r.category === catFilter.value)
      && (!kindFilter.value || (kindFilter.value === 'default') === isDefaultRuleId(r.id))
      && (!stateFilter.value || (stateFilter.value === 'on') === r.enabled)
      // 검색어를 가맹점명으로 보고 이 규칙이 맞는지도 본다 — 'GS 25'로 정규식 규칙(gs\s?25)도 찾게
      && (!kw || normalizeForSearch(r.keyword).includes(kw) || normalizeForSearch(r.category).includes(kw) || r.tags.some((t) => normalizeForSearch(t).includes(kw)) || matches({ ...r, enabled: true }, q.value.trim()))
      && (!onlyIssues.value || issuesOf(r).length > 0))
  const s = listSort.value
  if (s === 'priority') return list
  const ko = (a: string, b: string) => a.localeCompare(b, 'ko')
  return list.slice().sort((a, b) =>
    s === 'wins' ? winsOf(b.r) - winsOf(a.r) || a.no - b.no
      : s === 'hits' ? b.r.hits - a.r.hits || a.no - b.no
        : s === 'category' ? ko(a.r.category, b.r.category) || a.no - b.no
          : ko(a.r.keyword, b.r.keyword) || a.no - b.no)
})
// 고른 카테고리의 마지막 규칙을 고치거나 지워도 선택값이 빈칸으로 보이지 않게 선택지에 남긴다
const usedCategories = computed(() => {
  const s = new Set(rules.value.map((r) => r.category))
  if (catFilter.value) s.add(catFilter.value)
  return [...s].sort((a, b) => a.localeCompare(b, 'ko'))
})
const ruleCountOfCat = computed(() => {
  const m = new Map<string, number>()
  for (const r of rules.value) m.set(r.category, (m.get(r.category) ?? 0) + 1)
  return m
})
const maxHits = computed(() => Math.max(1, ...rules.value.map((r) => r.hits)))
const keywordChips = (r: AutoRule) => (r.mode === 'regex' ? [r.keyword] : r.keyword.split(',').map((k) => k.trim()).filter(Boolean))
const enabledCount = computed(() => rules.value.filter((r) => r.enabled).length)
const userRuleCount = computed(() => rules.value.filter((r) => !isDefaultRuleId(r.id)).length)

// ── 우선순위 번호 직접 입력 ──
const posEditId = ref<string | null>(null)
const posValue = ref('')
// 번호는 실제 우선순위라서 필터·정렬 중에도 헷갈리지 않는다 — 언제나 입력할 수 있다
function startPosEdit(r: AutoRule, no: number) {
  posEditId.value = r.id; posValue.value = String(no)
  nextTick(() => (document.querySelector('[data-pos-input]') as HTMLInputElement | null)?.select())
}
function commitPosEdit(r: AutoRule) {
  if (posEditId.value !== r.id) return
  posEditId.value = null
  const n = Number(posValue.value)
  if (!Number.isFinite(n) || n < 1) return
  const to = Math.min(rules.value.length, Math.round(n)) - 1
  if (to !== rules.value.findIndex((x) => x.id === r.id)) onMoveTo(r, to)
}

// ── 끌어서 순서 바꾸기 (넓은 화면 표) — 손잡이를 잡았을 때만 행을 끌 수 있게 해 글자 선택을 막지 않는다 ──
const dragArmed = ref<string | null>(null)
const dragId = ref<string | null>(null)
const dropAt = ref<{ id: string; after: boolean } | null>(null)
function onDragStart(r: AutoRule, ev: DragEvent) {
  if (!reorderable.value || dragArmed.value !== r.id) { ev.preventDefault(); return }
  dragId.value = r.id
  ev.dataTransfer?.setData('text/plain', r.id)
  if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'move'
}
function onDragOver(r: AutoRule, ev: DragEvent) {
  if (!dragId.value) return
  ev.preventDefault()
  const el = ev.currentTarget as HTMLElement
  const box = el.getBoundingClientRect()
  dropAt.value = { id: r.id, after: ev.clientY > box.top + box.height / 2 }
}
function onDrop(r: AutoRule) {
  const id = dragId.value, at = dropAt.value
  onDragEnd()
  if (!id || !at || id === r.id) return
  const from = rules.value.findIndex((x) => x.id === id)
  let to = rules.value.findIndex((x) => x.id === at.id) + (at.after ? 1 : 0)
  if (from < to) to--
  const moved = rules.value.find((x) => x.id === id)
  if (moved && to !== from) onMoveTo(moved, to)
}
function onDragEnd() { dragId.value = null; dropAt.value = null; dragArmed.value = null }

// ── 여러 규칙 선택 · 일괄 작업 ──
const picked = ref(new Set<string>())
const pickedIds = computed(() => rules.value.filter((r) => picked.value.has(r.id)).map((r) => r.id)) // 지워진 규칙은 빠진다
const allRowsPicked = computed(() => rows.value.length > 0 && rows.value.every(({ r }) => picked.value.has(r.id)))
const someRowsPicked = computed(() => !allRowsPicked.value && rows.value.some(({ r }) => picked.value.has(r.id)))
function togglePick(id: string) {
  const s = new Set(picked.value)
  if (s.has(id)) s.delete(id); else s.add(id)
  picked.value = s
}
function togglePickAll() {
  const s = new Set(picked.value)
  const all = allRowsPicked.value
  for (const { r } of rows.value) { if (all) s.delete(r.id); else s.add(r.id) }
  picked.value = s
}
function clearPicked() { picked.value = new Set() }
const bulkCat = ref('')
function bulkEnable(on: boolean) {
  const before = rules.value
  const n = setEnabled(pickedIds.value, on)
  notifyUndoable(withBackupHint(n ? `규칙 ${n}개를 ${on ? '켰' : '껐'}습니다` : `이미 모두 ${on ? '켜져' : '꺼져'} 있습니다`), before)
}
function bulkSetCategory() {
  if (!bulkCat.value) return
  const before = rules.value
  const n = setCategory(pickedIds.value, bulkCat.value)
  notifyUndoable(withBackupHint(n ? `규칙 ${n}개의 카테고리를 '${bulkCat.value}'(으)로 바꿨습니다. 이미 있는 거래는 '거래에 적용' 탭에서 반영하세요` : '바뀐 규칙이 없습니다'), before, '카테고리 변경 전으로 되돌렸습니다')
  bulkCat.value = ''
}
function bulkRemove() {
  const ids = pickedIds.value
  if (ids.length === 0 || !window.confirm(`선택한 규칙 ${ids.length}개를 삭제할까요?\n이미 분류된 거래는 그대로 남습니다.`)) return
  notifyRemoved(removeRules(ids), `규칙 ${ids.length}개를`)
  clearPicked()
}

// ── 규칙 상세 (맞는 거래 · 더 많은 작업) ──
const detailId = ref<string | null>(null)
function toggleDetail(r: AutoRule) { detailId.value = detailId.value === r.id ? null : r.id }
const DETAIL_LIMIT = 15
const detail = computed(() => {
  const id = detailId.value
  if (!id) return null
  const list = ruleMatches(rules.value, id, targets.value, baseOpts.value)
  const own = list.filter((x) => x.winner.id === id).length
  const sorted = list.slice().sort((a, b) => (txById.value.get(b.id)?.date.getTime() ?? 0) - (txById.value.get(a.id)?.date.getTime() ?? 0))
  return { total: list.length, own, shadowed: list.length - own, items: sorted.slice(0, DETAIL_LIMIT) }
})
function openTx(id: string) { navigateTo({ path: '/dashboard', query: { tx: id } }) }

// ── 내보내기 · 가져오기 ──
function onExport() {
  const ymd = todayYmd()
  downloadBytes(new TextEncoder().encode(exportRulesJson(rules.value)), `분류규칙_${ymd}.json`, 'application/json')
}
const importInput = ref<HTMLInputElement | null>(null)
async function onImportFile(ev: Event) {
  const input = ev.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  const parsed = parseRulesImport(await file.text(), () => createId('ar_'))
  if (!parsed.ok) { notify('err', parsed.error); return }
  if (parsed.rules.length === 0) { notify('err', '가져올 수 있는 규칙이 없습니다'); return }
  pendingImport.value = { name: file.name, rules: parsed.rules, skipped: parsed.skipped }
}
/** 파일을 읽은 뒤 합칠지 바꿀지 고르는 동안 들고 있는 규칙 */
const pendingImport = ref<{ name: string; rules: AutoRule[]; skipped: number } | null>(null)
function doImport(mode: 'merge' | 'replace') {
  const p = pendingImport.value
  pendingImport.value = null
  if (!p) return
  const replace = mode === 'replace'
  const before = rules.value
  const r = importRules(p.rules, mode)
  // 가져온 옛 기본 규칙은 watch가 곧바로 최신 정의로 올리므로, 그 뒤의 목록을 기준으로 삼는다
  let after = rules.value
  nextTick(() => { after = rules.value })
  clearPicked()
  notify('ok', withBackupHint(replace ? `규칙 ${r.added}개로 바꿨습니다` : `새 규칙 ${r.added}개 추가, ${r.updated}개 갱신`), {
    label: '되돌리기',
    run: () => {
      if (rules.value !== after) { notify('err', '그 사이 규칙이 바뀌어 되돌리지 못했습니다'); return }
      replaceRules(before)
      notify('ok', '가져오기 전으로 되돌렸습니다')
    }
  })
}

// ── 미분류 가맹점 → 규칙 만들기 ──
const unclassified = computed(() => unclassifiedMerchants(rules.value, targets.value, baseOpts.value))
const pickCat = reactive<Record<string, string>>({})
const showAllUn = ref(false)
const shownUn = computed(() => (showAllUn.value ? unclassified.value : unclassified.value.slice(0, 10)))
function createFromMerchant(g: UnclassifiedMerchant) {
  const category = pickCat[g.key]
  if (!category) return
  const r = addRule({ keyword: g.key, mode: 'contains', category, paymentMethod: '', tags: [], enabled: true })
  if (!r.ok) { notify('err', r.error ?? '저장하지 못했습니다'); return }
  delete pickCat[g.key]
  notify('ok', withBackupHint(`'${g.key}' 규칙을 추가했습니다 — '거래에 적용' 탭에서 반영하세요`))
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
/** 좁은 화면(표 머리글이 없는 카드 목록)용 정렬 선택 — 'key:dir' 문자열, 빈 값은 기본 순서 */
const APPLY_SORT_OPTIONS: [string, string][] = [
  ['', '기본 순서'], ['date:-1', '최근 날짜 순'], ['date:1', '오래된 날짜 순'], ['amount:-1', '금액 큰 순'], ['amount:1', '금액 작은 순'],
  ['description:1', '내용 이름 순'], ['to:1', '변경 카테고리 순'], ['from:1', '현재 카테고리 순']
]
const applySortSel = computed({
  get: () => (applySort.value ? `${applySort.value.key}:${applySort.value.dir}` : ''),
  set: (v: string) => {
    if (!v) { applySort.value = null; return }
    const [key, dir] = v.split(':')
    applySort.value = { key: key as ApplySortKey, dir: (Number(dir) === -1 ? -1 : 1) }
  }
})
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
/**
 * 이 거래를 바꾸는 규칙 키워드 중 **실제로 맞은 것**. 규칙 키워드 칸 전체('보험, 연회비, 대출이자, …')로 찾으면
 * '이자' 검색에 '보험료' 거래가 걸리므로, 검색·규칙 칸 표시는 맞은 키워드만 쓴다. 못 찾으면(조건 규칙 등) 키워드 칸 그대로.
 */
function hitKeywordsOf(c: (typeof plan.value)[number]): string[] {
  const hit = matchedKeywords({ ...c.rule, enabled: true }, descOf(c.id))
  return hit.length ? hit : [c.rule.keyword]
}
const filteredPlan = computed(() => {
  const kw = normalizeForSearch(applyQ.value)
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
    return !kw || normalizeForSearch(descOf(c.id)).includes(kw) || hitKeywordsOf(c).some((k) => normalizeForSearch(k).includes(kw))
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
      case 'rule': return hitKeywordsOf(c).join(', ')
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
  // 한 번에 고친다 — 건마다 고치면 그때마다 거래 전체를 다시 훑어 수백 건 적용이 몇 초씩 걸린다.
  // 카테고리를 바꾸면 고정/변동 구분은 updateTransactions(withCategory)가 새 카테고리에 맞춘다
  const patches = new Map<string, { category?: string; paymentMethod?: string }>()
  for (const c of list) {
    const patch: { category?: string; paymentMethod?: string } = {}
    if (c.to !== c.from) patch.category = c.to
    if (c.paymentMethod) patch.paymentMethod = c.paymentMethod
    patches.set(c.id, patch)
  }
  const done = new Set(updateTransactions(patches))
  const applied = list.filter((c) => done.has(c.id))
  if (applied.length === 0) return
  // 거래를 바로 저장한다 — 적용 횟수·태그는 즉시 저장되므로, 거래만 메모리에 남으면 새로고침 때 서로 어긋난다
  const r = saveToStorage()
  if (!r.ok) { notify('err', r.reason ?? '저장에 실패했습니다 — 거래내역에서 저장을 눌러 주세요'); return }
  const hits = new Map<string, number>()
  const tagAdds = new Map<string, string[]>()
  for (const c of applied) {
    hits.set(c.rule.id, (hits.get(c.rule.id) ?? 0) + 1)
    if (c.rule.tags.length) tagAdds.set(c.id, c.rule.tags)
  }
  meta.addTagsMany(tagAdds)
  addHits(hits)
  notify('ok', withBackupHint(`${applied.length}건에 규칙을 적용했습니다`))
}
</script>

<template>
  <div class="page-shell section-gap">
    <transition name="toast-drop">
      <div v-if="toast" :class="['x-toast', toast.kind === 'ok' ? 'x-toast-ok' : 'x-toast-err']" role="status">
        {{ toast.text }}
        <button v-if="toast.action" type="button" class="ml-2 underline font-bold" data-test="toast-action" @click="runToastAction">{{ toast.action.label }}</button>
      </div>
    </transition>

    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0">
        <div class="text-xs text-slate-500">수입/지출 › 분류 규칙</div>
        <h1 class="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">분류 규칙</h1>
        <p class="text-xs sm:text-sm text-slate-500 mt-0.5">가맹점·내용에 키워드가 있으면 카테고리를 자동으로 정합니다. <b class="text-slate-700">목록 위쪽 규칙이 먼저</b> 적용됩니다.</p>
      </div>
      <button v-if="!formOpen" type="button" class="x-btn-primary shrink-0" data-test="rule-new" @click="openNew">+ 새 규칙</button>
    </div>

    <!-- 요약 — 좁은 화면에서는 이 카드가 곧 탭이다 (아래 탭 줄은 sm 이상에서만) -->
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
      <button type="button" class="x-kpi text-left hover:border-brand-300 transition-colors max-sm:!px-3 max-sm:!py-2" :class="tab === 'rules' ? '!border-brand-500 ring-1 ring-brand-500/30' : ''" :aria-pressed="tab === 'rules'" @click="tab = 'rules'">
        <div class="x-kpi-label">규칙</div>
        <div class="x-kpi-num max-sm:!mt-0.5">{{ rules.length }}<span class="text-sm font-bold text-slate-400 ml-1">개</span></div>
        <div class="text-[11px] text-slate-500 mt-0.5 truncate">사용 중 {{ enabledCount }} · 꺼짐 {{ rules.length - enabledCount }}</div>
      </button>
      <button type="button" class="x-kpi text-left hover:border-brand-300 transition-colors max-sm:!px-3 max-sm:!py-2" :class="tab === 'audit' ? '!border-brand-500 ring-1 ring-brand-500/30' : ''" :aria-pressed="tab === 'audit'" @click="tab = 'audit'">
        <div class="x-kpi-label">점검 필요</div>
        <div class="x-kpi-num max-sm:!mt-0.5" :class="auditIssueCount ? '!text-amber-600' : '!text-emerald-600'">{{ auditIssueCount }}<span class="text-sm font-bold text-slate-400 ml-1">건</span></div>
        <div class="text-[11px] text-slate-500 mt-0.5 truncate">{{ auditIssueCount ? '가려짐 · 충돌 · 중복' : '이상 없음' }}</div>
      </button>
      <button type="button" class="x-kpi text-left hover:border-brand-300 transition-colors max-sm:!px-3 max-sm:!py-2" :class="tab === 'unclassified' ? '!border-brand-500 ring-1 ring-brand-500/30' : ''" :aria-pressed="tab === 'unclassified'" @click="tab = 'unclassified'">
        <div class="x-kpi-label">미분류 가맹점</div>
        <div class="x-kpi-num max-sm:!mt-0.5">{{ unclassified.length }}<span class="text-sm font-bold text-slate-400 ml-1">곳</span></div>
        <div class="text-[11px] text-slate-500 mt-0.5 truncate">{{ unclassifiedLabel }}이고 규칙 없음</div>
      </button>
      <button type="button" class="x-kpi text-left hover:border-brand-300 transition-colors max-sm:!px-3 max-sm:!py-2" :class="tab === 'apply' ? '!border-brand-500 ring-1 ring-brand-500/30' : ''" :aria-pressed="tab === 'apply'" @click="tab = 'apply'">
        <div class="x-kpi-label">적용 대기 거래</div>
        <div class="x-kpi-num max-sm:!mt-0.5" :class="plan.length ? '!text-brand-700' : ''">{{ plan.length }}<span class="text-sm font-bold text-slate-400 ml-1">건</span></div>
        <div class="text-[11px] text-slate-500 mt-0.5 truncate">{{ plan.length ? '규칙대로 바꿀 수 있음' : '모두 반영됨' }}</div>
      </button>
    </div>

    <!-- 새 규칙 폼 (필요할 때만 펼침). 규칙 수정 폼은 목록에서 그 규칙 바로 아래에 열린다 -->
    <AutoRuleForm
      v-if="formOpen && !editingId"
      :draft="draft" :editing="false" :category-groups="categoryGroups" :extra-category-label="extraCategoryLabel"
      :payment-options="paymentOptions" :impact="impact" :regex-error="draftRegexError" :condition-error="draftConditionError" :has-conditions="draftHasConditions" @submit="submit" @cancel="reset"
    />

    <!-- 탭 -->
    <div class="x-seg self-start overflow-x-auto max-w-full max-sm:!hidden" role="tablist">
      <button type="button" role="tab" :class="{ on: tab === 'rules' }" :aria-selected="tab === 'rules'" @click="tab = 'rules'">규칙 목록</button>
      <button type="button" role="tab" :class="{ on: tab === 'audit' }" :aria-selected="tab === 'audit'" @click="tab = 'audit'">점검<span v-if="auditIssueCount" class="ml-1 text-[11px] text-amber-600">{{ auditIssueCount }}</span></button>
      <button type="button" role="tab" :class="{ on: tab === 'unclassified' }" :aria-selected="tab === 'unclassified'" @click="tab = 'unclassified'">미분류 가맹점<span v-if="unclassified.length" class="ml-1 text-[11px] text-slate-400">{{ unclassified.length }}</span></button>
      <button type="button" role="tab" :class="{ on: tab === 'apply' }" :aria-selected="tab === 'apply'" @click="tab = 'apply'">거래에 적용<span v-if="plan.length" class="ml-1 text-[11px] text-brand-600">{{ plan.length }}</span></button>
    </div>

    <!-- ① 규칙 목록 -->
    <section v-show="tab === 'rules'" class="card" :class="pickedIds.length ? 'max-md:!pb-32' : ''">
      <!-- 분류 시험 -->
      <div class="rounded-xl border border-slate-200 bg-slate-50/60 p-3 mb-4">
        <label class="flex items-center gap-3 flex-wrap"><span class="x-label whitespace-nowrap">분류 시험</span><input v-model="probe" type="text" class="x-input flex-1 min-w-[12rem] !bg-white" placeholder="가맹점명을 입력하면 어떤 규칙이 적용되는지 보여줍니다" /></label>
        <div v-if="probe.trim()" class="mt-2 text-sm rounded-lg px-3 py-2" :class="probeHits.length ? 'bg-emerald-50 text-emerald-800' : 'bg-white text-slate-500 border border-slate-200'">
          <template v-if="probeHits.length">
            '{{ probe }}' → <b>{{ probeHits[0].category }}</b> <button type="button" class="text-xs underline hover:text-emerald-950" @click="revealRule(probeHits[0].id)">({{ rules.indexOf(probeHits[0]) + 1 }}번 규칙 '{{ probeHits[0].keyword }}')</button>
            <div v-if="probeHits.length > 1" class="mt-1 text-xs text-slate-600">함께 맞지만 적용 안 됨:
              <button v-for="r in probeHits.slice(1)" :key="r.id" type="button" class="x-chip ml-1 hover:bg-slate-200" @click="revealRule(r.id)">{{ rules.indexOf(r) + 1 }}번 · {{ r.keyword }} → {{ r.category }}</button>
            </div>
            <div v-if="probeHits.some(hasConditions)" class="mt-1 text-[11px] text-slate-500" data-test="probe-cond-note">조건이 붙은 규칙은 실제 거래의 유형·금액·결제수단도 맞아야 적용됩니다 (분류 시험은 가맹점명만 봅니다).</div>
          </template>
          <template v-else>맞는 규칙이 없습니다.</template>
        </div>
      </div>

      <!-- 필터 · 정렬 -->
      <!-- 좁은 화면은 검색창 + '필터' 버튼만 두고, 누르면 선택 칸이 2열로 펼쳐진다 (sm 이상은 항상 한 줄에) -->
      <div class="flex items-center gap-2 flex-wrap">
        <div class="flex items-center gap-2 w-full sm:w-auto">
          <input v-model="q" type="search" class="x-input flex-1 min-w-0 sm:!w-56 sm:flex-none" placeholder="키워드·카테고리·태그·가맹점명 검색" data-test="rule-q" />
          <button
            type="button" class="x-btn-sm !min-h-10 !px-3 sm:!hidden" :class="listFilterCount ? '!border-brand-400 !text-brand-700 !bg-brand-50' : ''"
            :aria-expanded="showListFilters" data-test="rule-filter-toggle" @click="showListFilters = !showListFilters"
          >필터<span v-if="listFilterCount" class="ml-1 tabular-nums">{{ listFilterCount }}</span><span class="ml-1 text-[10px]">{{ showListFilters ? '▴' : '▾' }}</span></button>
        </div>
        <div class="w-full grid-cols-2 gap-2 sm:contents" :class="showListFilters ? 'grid' : 'hidden'">
          <select v-model="catFilter" class="x-input sm:!w-44" aria-label="카테고리"><option value="">모든 카테고리</option><option v-for="c in usedCategories" :key="c" :value="c">{{ c }} ({{ ruleCountOfCat.get(c) ?? 0 }})</option></select>
          <select v-model="kindFilter" class="x-input sm:!w-36" aria-label="종류" data-test="rule-kind"><option value="">모든 규칙</option><option value="user">직접 만든 규칙 ({{ userRuleCount }})</option><option value="default">기본 규칙 ({{ rules.length - userRuleCount }})</option></select>
          <select v-model="stateFilter" class="x-input sm:!w-32" aria-label="사용 여부"><option value="">사용·꺼짐</option><option value="on">사용 중만</option><option value="off">꺼진 것만</option></select>
          <select v-model="listSort" class="x-input sm:!w-52" aria-label="정렬" data-test="rule-sort"><option v-for="(l, k) in LIST_SORT_LABEL" :key="k" :value="k">{{ l }}</option></select>
          <label class="inline-flex items-center gap-1.5 text-sm text-slate-700 max-sm:h-9"><input v-model="onlyIssues" type="checkbox" class="rounded border-slate-300 text-brand-600" /> 점검 필요만</label>
          <button v-if="filterActive" type="button" class="x-btn-sm max-sm:!min-h-9" @click="clearListFilter">필터 해제</button>
        </div>
      </div>
      <div class="flex items-center gap-2 flex-wrap mt-2 mb-3">
        <span class="text-xs text-slate-500 max-sm:basis-full">
          <template v-if="filterActive">{{ rows.length }} / {{ rules.length }}개 · </template>
          <template v-if="reorderable"><span class="hidden lg:inline">⠿를 끌거나 </span>번호를 눌러 순서를 바꿉니다</template>
          <template v-else>필터·정렬 중에는 ↑↓·끌기가 꺼집니다 (번호 입력·맨 위로는 됩니다)</template>
        </span>
        <span class="flex-1"></span>
        <button v-if="missingDefaultCount > 0" type="button" class="x-btn-sm" title="일반 가맹점 키워드로 만든 기본 규칙 — 목록 맨 아래(가장 낮은 우선순위)에 추가됩니다" @click="onRestoreDefaults">기본 규칙 {{ missingDefaultCount }}개 추가</button>
        <button type="button" class="x-btn-sm" :disabled="rules.length === 0" title="규칙을 JSON 파일로 저장 — 다른 기기·가계부로 옮길 때" @click="onExport">내보내기</button>
        <button type="button" class="x-btn-sm" title="내보낸 규칙 JSON 파일 불러오기" @click="importInput?.click()">가져오기</button>
        <input ref="importInput" type="file" accept=".json,application/json" class="hidden" data-test="rule-import" @change="onImportFile" />
      </div>

      <!-- 가져오기 확인 -->
      <div v-if="pendingImport" class="mb-3 rounded-xl border border-brand-200 bg-brand-50/50 p-3 text-sm" data-test="import-confirm">
        <div class="text-slate-800"><b>{{ pendingImport.name }}</b>에서 규칙 <b>{{ pendingImport.rules.length }}</b>개를 읽었습니다<span v-if="pendingImport.skipped" class="text-amber-700"> · 잘못된 항목 {{ pendingImport.skipped }}개는 건너뜀</span>.</div>
        <div class="flex flex-wrap gap-2 mt-2">
          <button type="button" class="x-btn-sm !bg-brand-600 !text-white !border-brand-600" @click="doImport('merge')">지금 목록에 합치기</button>
          <button type="button" class="x-btn-sm x-btn-danger" @click="doImport('replace')">이 파일로 바꾸기</button>
          <button type="button" class="x-btn-sm" @click="pendingImport = null">취소</button>
        </div>
        <p class="text-[11px] text-slate-500 mt-1.5">합치기: 같은 규칙은 내용만 갱신하고 새 규칙은 맨 아래에 붙입니다. 바꾸기: 지금 규칙을 모두 지우고 파일의 순서대로 둡니다.</p>
      </div>

      <!-- 일괄 작업 -->
      <!-- 좁은 화면(상단 바가 붙어 있는 md 미만)에서는 화면 아래에 띄워 엄지로 누르기 쉽게 한다 -->
      <div
        v-if="pickedIds.length"
        class="fixed inset-x-3 bottom-3 z-30 md:sticky md:inset-x-auto md:bottom-auto md:top-[calc(0.5rem+var(--sync-alert-h,0px))] md:z-20 mb-3 flex items-center gap-2 flex-wrap rounded-xl border border-brand-200 bg-white/95 backdrop-blur px-3 py-2 shadow-lg md:shadow-sm text-sm"
        data-test="bulk-bar"
      >
        <b class="text-brand-700">{{ pickedIds.length }}개 선택</b>
        <button type="button" class="x-btn-sm" @click="bulkEnable(true)">켜기</button>
        <button type="button" class="x-btn-sm" @click="bulkEnable(false)">끄기</button>
        <select v-model="bulkCat" class="x-input !h-[30px] !w-36 sm:!w-40 !text-xs" aria-label="바꿀 카테고리">
          <option value="">카테고리 바꾸기…</option>
          <optgroup v-for="g in categoryGroups" :key="g.type" :label="g.type"><option v-for="c in g.names" :key="c" :value="c">{{ c }}</option></optgroup>
        </select>
        <button v-if="bulkCat" type="button" class="x-btn-sm !bg-brand-600 !text-white !border-brand-600" @click="bulkSetCategory">적용</button>
        <button type="button" class="x-btn-sm x-btn-danger" data-test="bulk-remove" @click="bulkRemove">삭제</button>
        <span class="flex-1"></span>
        <button type="button" class="text-xs text-slate-500 hover:text-slate-800" @click="clearPicked">선택 해제 ✕</button>
      </div>

      <div v-if="rules.length === 0" class="x-empty">등록된 규칙이 없습니다. '+ 새 규칙'으로 첫 규칙을 만들어 보세요.</div>
      <div v-else-if="rows.length === 0" class="x-empty !py-8">조건에 맞는 규칙이 없습니다. <button type="button" class="underline" @click="clearListFilter">필터 해제</button></div>
      <!-- 넓은 화면은 표, 좁은 화면은 카드 — 같은 마크업을 lg 그리드로 바꿔 보여 준다 -->
      <div v-else class="rounded-xl border border-slate-200 divide-y divide-slate-100 text-sm" data-test="rule-list">
        <div class="hidden lg:grid rule-grid bg-slate-50 rounded-t-xl text-xs font-bold text-slate-500">
          <div class="px-3 py-2.5"><input type="checkbox" :checked="allRowsPicked" :indeterminate="someRowsPicked" class="rounded border-slate-300 text-brand-600" aria-label="보이는 규칙 전체 선택" @change="togglePickAll" /></div>
          <div class="px-3 py-2.5">우선순위</div><div class="px-3 py-2.5">키워드</div><div class="px-3 py-2.5">→ 카테고리</div><div class="px-3 py-2.5">결제수단 · 태그</div>
          <div class="px-3 py-2.5" title="지금 있는 거래 중 이 규칙이 실제로 분류하는 거래 (환불 제외)">지금 분류</div><div class="px-3 py-2.5" title="업로드·수기 입력·일괄 적용으로 이 규칙이 거래를 분류한 누적 횟수">누적 적용</div>
          <div class="px-3 py-2.5 text-center">사용</div><div class="px-3 py-2.5"></div>
        </div>
        <label class="lg:hidden flex items-center gap-2 px-3 py-2 bg-slate-50 rounded-t-xl text-xs font-bold text-slate-500"><input type="checkbox" :checked="allRowsPicked" :indeterminate="someRowsPicked" class="rounded border-slate-300 text-brand-600" @change="togglePickAll" /> 보이는 규칙 전체 선택</label>

        <div
          v-for="{ r, no } in rows" :key="r.id"
          :data-rule-id="r.id"
          :draggable="reorderable && dragArmed === r.id"
          class="transition-colors"
          :class="[
            r.enabled ? '' : 'bg-slate-50/60',
            editingId === r.id ? '!bg-amber-50/70' : '',
            flashId === r.id ? '!bg-brand-50' : '',
            dragId === r.id ? 'opacity-40' : '',
            dropAt?.id === r.id ? (dropAt.after ? 'drop-after' : 'drop-before') : ''
          ]"
          @dragstart="onDragStart(r, $event)" @dragover="onDragOver(r, $event)" @drop.prevent="onDrop(r)" @dragend="onDragEnd"
        >
          <div class="rule-row flex flex-wrap items-center gap-x-2 gap-y-1.5 p-3 lg:grid rule-grid lg:gap-0 lg:p-0 hover:bg-slate-50/60">
            <!-- 선택 -->
            <div class="order-1 lg:order-none lg:col-start-1 lg:row-start-1 lg:px-3 lg:py-3"><input type="checkbox" :checked="picked.has(r.id)" class="rounded border-slate-300 text-brand-600 max-lg:h-5 max-lg:w-5" :aria-label="`'${r.keyword}' 선택`" @change="togglePick(r.id)" /></div>
            <!-- 키워드 · 점검 배지 -->
            <div class="order-2 lg:order-none lg:col-start-3 lg:row-start-1 flex-1 min-w-0 lg:px-3 lg:py-3" :class="r.enabled ? '' : 'opacity-50'">
              <div class="flex flex-wrap items-center gap-1">
                <span v-for="(k, ki) in keywordChips(r)" :key="ki" class="inline-flex items-center px-2 py-0.5 rounded-md bg-white border border-slate-300 text-slate-800 font-bold text-[13px] break-all">{{ k }}</span>
                <span class="text-[11px] font-bold text-slate-400">{{ MODE_LABEL[r.mode] }}</span>
                <span v-if="isDefaultRuleId(r.id)" class="x-chip !text-[10px] !py-0" :title="isModifiedDefault(r) ? '기본 규칙을 고친 것' : '기본 규칙'">기본{{ isModifiedDefault(r) ? '·수정' : '' }}</span>
              </div>
              <div v-if="hasConditions(r)" class="flex flex-wrap gap-1 mt-1" data-test="rule-conds">
                <span v-for="(c, ci) in conditionLabels(r)" :key="ci" class="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-bold break-all">{{ c }}</span>
              </div>
              <div v-if="issuesOf(r).length" class="flex flex-wrap gap-1 mt-1">
                <span v-for="b in issuesOf(r)" :key="b.key" class="px-1.5 py-0.5 rounded text-[10px] font-extrabold" :class="b.cls" :title="b.title">{{ b.label }}</span>
              </div>
            </div>
            <!-- 사용 -->
            <div class="order-3 lg:order-none lg:col-start-8 lg:row-start-1 lg:px-3 lg:py-3 lg:text-center">
              <label class="inline-flex items-center gap-1.5 text-xs text-slate-500"><input type="checkbox" :checked="r.enabled" class="rounded border-slate-300 text-brand-600" :aria-label="`'${r.keyword}' 사용`" data-test="rule-enabled" @change="onToggle(r, $event)" /><span class="lg:hidden">사용</span></label>
            </div>
            <!-- 카테고리 -->
            <div class="order-4 basis-full lg:basis-auto lg:order-none lg:col-start-4 lg:row-start-1 lg:px-3 lg:py-3 flex items-center gap-1.5 flex-wrap" :class="r.enabled ? '' : 'opacity-50'">
              <span class="text-slate-400 lg:hidden">→</span>
              <span class="inline-flex items-center px-2.5 py-1 rounded-lg bg-brand-50 text-brand-700 font-extrabold text-[13px]">{{ r.category }}</span>
              <!-- 좁은 화면은 결제수단·태그를 카테고리 옆에 -->
              <span v-if="r.paymentMethod" class="x-chip lg:hidden">{{ r.paymentMethod }}</span><span v-for="t in r.tags" :key="t" class="x-chip lg:hidden">#{{ t }}</span>
            </div>
            <!-- 결제수단 · 태그 (넓은 화면) -->
            <div class="hidden lg:block lg:col-start-5 lg:row-start-1 px-3 py-3 text-xs text-slate-500" :class="r.enabled ? '' : 'opacity-50'"><span v-if="r.paymentMethod" class="x-chip">{{ r.paymentMethod }}</span><span v-for="t in r.tags" :key="t" class="x-chip ml-1">#{{ t }}</span><span v-if="!r.paymentMethod && r.tags.length === 0" class="text-slate-300">–</span></div>
            <!-- 지금 분류 -->
            <div class="order-5 lg:order-none lg:col-start-6 lg:row-start-1 lg:px-3 lg:py-3" :class="r.enabled ? '' : 'opacity-50'">
              <button type="button" class="text-left hover:text-brand-700" :title="'맞는 거래 보기'" :aria-expanded="detailId === r.id" data-test="rule-wins" @click="toggleDetail(r)">
                <span class="lg:hidden text-xs text-slate-500">지금 분류 </span><b class="tabular-nums text-slate-800">{{ winsOf(r).toLocaleString('ko-KR') }}</b><span class="text-xs text-slate-400">건</span>
                <div v-if="matchedOf(r) > winsOf(r)" class="text-[10px] text-amber-700 lg:mt-0.5 inline lg:block ml-1 lg:ml-0">가려짐 {{ (matchedOf(r) - winsOf(r)).toLocaleString('ko-KR') }}</div>
              </button>
            </div>
            <!-- 누적 적용 -->
            <div class="order-6 lg:order-none lg:col-start-7 lg:row-start-1 lg:px-3 lg:py-3" :class="r.enabled ? '' : 'opacity-50'">
              <div class="text-xs lg:text-sm"><span class="lg:hidden text-slate-500">· 누적 </span><span class="tabular-nums text-slate-700 font-bold">{{ r.hits.toLocaleString('ko-KR') }}</span><span class="text-xs font-medium text-slate-400"> 회</span></div>
              <div class="hidden lg:block h-1 mt-1 rounded-full bg-slate-100 overflow-hidden"><div class="h-full rounded-full bg-brand-400" :style="{ width: Math.max(r.hits ? 4 : 0, Math.round((r.hits / maxHits) * 100)) + '%' }"></div></div>
            </div>
            <!-- 우선순위 -->
            <div class="order-7 lg:order-none lg:col-start-2 lg:row-start-1 lg:px-3 lg:py-3 basis-full lg:basis-auto flex items-center gap-1">
              <span
                v-if="reorderable" class="hidden lg:inline cursor-grab active:cursor-grabbing text-slate-300 hover:text-slate-500 select-none px-0.5 text-base leading-none"
                title="끌어서 순서 바꾸기" aria-hidden="true" @mousedown="dragArmed = r.id" @mouseup="dragArmed = null"
              >⠿</span>
              <input
                v-if="posEditId === r.id" v-model="posValue" data-pos-input type="number" min="1" :max="rules.length" inputmode="numeric"
                class="x-input !h-7 !w-14 !text-xs text-center tabular-nums" :aria-label="`'${r.keyword}' 순서 번호`"
                @keydown.enter.prevent="commitPosEdit(r)" @keydown.esc="posEditId = null" @blur="commitPosEdit(r)"
              />
              <button v-else type="button" class="inline-grid place-items-center min-w-9 h-9 lg:min-w-7 lg:h-7 px-1 rounded-md bg-slate-100 text-xs font-extrabold text-slate-600 tabular-nums hover:bg-brand-100 hover:text-brand-700" :title="`${no}번 — 눌러서 순서 번호 입력`" data-test="rule-no" @click="startPosEdit(r, no)">{{ no }}</button>
              <button type="button" class="x-btn-sm !px-1.5 max-lg:!min-h-9 max-lg:!min-w-9" :disabled="!reorderable || no === 1" :aria-label="`'${r.keyword}' 위로`" @click="move(r.id, -1)">↑</button>
              <button type="button" class="x-btn-sm !px-1.5 max-lg:!min-h-9 max-lg:!min-w-9" :disabled="!reorderable || no === rules.length" :aria-label="`'${r.keyword}' 아래로`" @click="move(r.id, 1)">↓</button>
              <!-- 좁은 화면은 관리 버튼을 같은 줄 오른쪽에 (손가락으로 누르기 쉽게 높이를 키운다) -->
              <span class="flex-1 lg:hidden"></span>
              <span class="lg:hidden whitespace-nowrap">
                <button type="button" class="x-btn-sm !min-h-9 !px-3" @click="startEdit(r)">수정</button>
                <button type="button" class="x-btn-sm !min-h-9 !min-w-9 ml-1" :aria-expanded="detailId === r.id" :aria-label="`'${r.keyword}' 더 보기`" @click="toggleDetail(r)">{{ detailId === r.id ? '▴' : '▾' }}</button>
              </span>
            </div>
            <!-- 관리 (넓은 화면) -->
            <div class="hidden lg:block lg:col-start-9 lg:row-start-1 px-3 py-3 text-right whitespace-nowrap">
              <button type="button" class="x-btn-sm" data-test="rule-edit" @click="startEdit(r)">수정</button>
              <button type="button" class="x-btn-sm x-btn-danger ml-1" @click="onRemove(r)">삭제</button>
              <button type="button" class="x-btn-sm ml-1 !px-1.5" :aria-expanded="detailId === r.id" :aria-label="`'${r.keyword}' 더 보기`" title="맞는 거래 · 더 많은 작업" data-test="rule-more" @click="toggleDetail(r)">{{ detailId === r.id ? '▴' : '▾' }}</button>
            </div>
          </div>

          <!-- 규칙 상세 — 맞는 거래와 더 많은 작업 -->
          <div v-if="detailId === r.id && detail" class="border-t border-slate-100 bg-slate-50/70 px-3 py-3 lg:px-4" data-test="rule-detail">
            <div class="flex flex-wrap items-center gap-1.5">
              <button type="button" class="x-btn-sm" :disabled="no === 1" @click="onMoveTo(r, 0)">맨 위로</button>
              <button type="button" class="x-btn-sm" :disabled="no === rules.length" @click="onMoveTo(r, rules.length - 1)">맨 아래로</button>
              <button type="button" class="x-btn-sm" data-test="rule-duplicate" @click="onDuplicate(r)">복제</button>
              <button v-if="isModifiedDefault(r)" type="button" class="x-btn-sm" data-test="rule-reset-default" @click="onResetDefault(r)">기본값으로 되돌리기</button>
              <button type="button" class="x-btn-sm x-btn-danger lg:hidden" @click="onRemove(r)">삭제</button>
            </div>
            <div class="mt-3 text-xs text-slate-600">
              <template v-if="detail.total === 0">지금 있는 거래 중 이 키워드에 맞는 거래가 없습니다.</template>
              <template v-else>
                맞는 거래 <b class="tabular-nums">{{ detail.total.toLocaleString('ko-KR') }}</b>건 ·
                <template v-if="r.enabled">이 규칙이 분류 <b class="tabular-nums text-brand-700">{{ detail.own.toLocaleString('ko-KR') }}</b>건</template>
                <template v-else>꺼져 있음 — 켜면 <b class="tabular-nums text-brand-700">{{ detail.own.toLocaleString('ko-KR') }}</b>건을 분류</template>
                <template v-if="detail.shadowed"> · 위 규칙에 가려짐 <b class="tabular-nums text-amber-700">{{ detail.shadowed.toLocaleString('ko-KR') }}</b>건</template>
                <span class="text-slate-400"> · 최근 {{ Math.min(DETAIL_LIMIT, detail.total) }}건, 누르면 거래내역에서 봅니다 (환불 제외)</span>
              </template>
            </div>
            <ul v-if="detail.items.length" class="mt-1.5 rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
              <li v-for="x in detail.items" :key="x.id">
                <button type="button" class="w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-xs hover:bg-brand-50/60" @click="openTx(x.id)">
                  <span class="tabular-nums text-slate-400 w-20 shrink-0">{{ dateOf(x.id) }}</span>
                  <span class="truncate flex-1 text-slate-700">{{ x.description }}</span>
                  <span class="tabular-nums text-slate-600 whitespace-nowrap hidden sm:inline">{{ (txById.get(x.id)?.amount ?? 0).toLocaleString('ko-KR') }}원</span>
                  <span class="x-chip !text-[10px]" :class="x.category === (x.winner.id === r.id ? r.category : x.winner.category) ? '' : '!bg-amber-50 !text-amber-800'" :title="'지금 카테고리'">{{ x.category }}</span>
                  <span v-if="x.winner.id !== r.id" class="text-[10px] text-amber-700 whitespace-nowrap truncate max-w-[10rem]" :title="`'${x.winner.keyword}' → ${x.winner.category}`">← {{ rules.indexOf(x.winner) + 1 }}번 규칙이 먼저</span>
                </button>
              </li>
            </ul>
          </div>

          <!-- 규칙 수정 폼 — 그 규칙 바로 아래에 연다 -->
          <div v-if="editingId === r.id" class="border-t border-amber-200 bg-amber-50/40 p-2 lg:p-3">
            <AutoRuleForm
              :draft="draft" :editing="true" :category-groups="categoryGroups" :extra-category-label="extraCategoryLabel"
              :payment-options="paymentOptions" :impact="impact" :regex-error="draftRegexError" :condition-error="draftConditionError" :has-conditions="draftHasConditions" @submit="submit" @cancel="reset"
            />
          </div>
        </div>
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
            <b class="text-slate-800 break-all">{{ x.rule.keyword }}</b><span class="text-slate-400">→ {{ x.rule.category }}</span>
            <span class="text-xs text-amber-800">{{ x.matched }}건 전부 '{{ x.by.keyword }}' → {{ x.by.category }} 에 가려짐</span>
            <span class="flex-1"></span><button type="button" class="x-btn-sm" @click="editRule(x.rule)">수정</button>
          </li>
        </ul>
      </div>
      <div v-if="audit.conflicts.length" class="mt-3 rounded-xl border border-rose-200 bg-rose-50/40 p-3">
        <div class="font-bold text-sm text-rose-900">충돌 <span class="x-chip !bg-rose-100 !text-rose-700 ml-1">{{ audit.conflicts.length }}</span></div>
        <p class="text-xs text-rose-800/80 mb-2">같은 거래에 부딪힌 키워드의 카테고리가 다릅니다. 지금은 위쪽(진한 칩) 규칙이 적용됩니다. 카테고리를 하나 고르면 그 카테고리로만 분류되게 정리합니다.</p>
        <ul class="divide-y divide-rose-100 text-sm">
          <li v-for="c in shownConflicts" :key="c.winner.id + c.loser.id" class="py-2 flex items-center gap-2 flex-wrap" data-test="conflict">
            <!-- 키워드가 길면 좁은 화면에서 칩이 화면 밖으로 나가므로 줄바꿈을 허용한다 -->
            <span class="x-chip !bg-brand-50 !text-brand-700 max-w-full !whitespace-normal break-all" :title="c.winner.keyword">{{ c.winnerKeys.join(', ') }} → {{ c.winner.category }}</span><span class="text-slate-400 text-xs">vs</span><span class="x-chip max-w-full !whitespace-normal break-all" :title="c.loser.keyword">{{ c.loserKeys.join(', ') }} → {{ c.loser.category }}</span>
            <span class="text-xs text-slate-500 max-sm:basis-full break-all">{{ c.count }}건 · 예: {{ c.example }}</span>
            <span class="flex-1 max-sm:hidden"></span>
            <span class="text-xs text-slate-500">하나로 정리:</span>
            <button type="button" class="x-btn-sm" :title="`부딪힌 거래를 '${c.winner.category}' 카테고리로만 분류`" @click="resolveConflict(c, c.winner)">{{ c.winner.category }}</button>
            <button type="button" class="x-btn-sm" :title="`부딪힌 거래를 '${c.loser.category}' 카테고리로만 분류`" @click="resolveConflict(c, c.loser)">{{ c.loser.category }}</button>
            <button type="button" class="x-btn-sm" @click="editRule(c.loser)">수정</button>
          </li>
        </ul>
        <button v-if="audit.conflicts.length > CONFLICT_LIMIT" type="button" class="x-btn-sm mt-2" data-test="conflict-more" @click="showAllConflicts = !showAllConflicts">{{ showAllConflicts ? '접기' : `${audit.conflicts.length - CONFLICT_LIMIT}건 더 보기` }}</button>
      </div>
      <div v-if="audit.duplicates.length" class="mt-3 rounded-xl border border-amber-200 bg-amber-50/40 p-3">
        <div class="font-bold text-sm text-amber-900">중복 규칙 <span class="x-chip !bg-amber-100 !text-amber-800 ml-1">{{ audit.duplicates.length }}</span></div>
        <ul class="text-sm mt-1"><li v-for="(g, i) in audit.duplicates" :key="i" class="py-1">{{ g[0].keyword }} <span class="text-xs text-slate-500">· {{ g.length }}개 ({{ g.map((r) => r.category).join(', ') }})</span></li></ul>
      </div>
      <details v-if="audit.unused.length" class="mt-3 text-sm rounded-xl border border-slate-200 p-3">
        <summary class="cursor-pointer font-bold text-slate-700">어떤 거래에도 맞지 않는 규칙 <span class="x-chip ml-1">{{ audit.unused.length }}</span> <span class="text-xs font-medium text-slate-400">· 문제는 아니며 정리 후보입니다</span></summary>
        <div class="mt-2 flex flex-wrap gap-1.5"><button v-for="r in audit.unused" :key="r.id" type="button" class="x-chip hover:bg-brand-50 max-w-full !whitespace-normal break-all text-left" @click="editRule(r)">{{ r.keyword }} <span class="text-slate-400 font-medium">→ {{ r.category }}</span></button></div>
      </details>
    </section>

    <!-- ③ 미분류 가맹점 -->
    <section v-show="tab === 'unclassified'" class="card">
      <h3 class="font-bold text-slate-900">미분류 가맹점</h3>
      <p class="text-xs text-slate-500 mt-0.5">{{ unclassifiedLabel }}(으)로 남았고 어떤 규칙에도 안 걸린 거래를 가맹점별로 묶었습니다. 카테고리를 고르고 규칙을 만들면 이름이 포함된 모든 거래에 적용됩니다. 네이버페이·카카오페이 같은 결제대행 이름은 건너뛰고 뒤의 가맹점으로 묶습니다.</p>
      <div v-if="unclassified.length === 0" class="mt-4 rounded-xl bg-emerald-50 text-emerald-800 px-4 py-6 text-center text-sm font-bold">✓ 미분류로 남은 가맹점이 없습니다</div>
      <template v-else>
        <!-- 좁은 화면: 표 대신 카드 — 가맹점 · 건수/금액, 그 아래 카테고리 선택과 만들기 버튼 -->
        <ul class="sm:hidden mt-3 rounded-xl border border-slate-200 divide-y divide-slate-100" data-test="unclassified-cards">
          <li v-for="g in shownUn" :key="g.key" class="p-3">
            <div class="flex items-start gap-3">
              <div class="min-w-0 flex-1">
                <b class="text-slate-800 break-all">{{ g.key }}</b>
                <span v-if="isWeakMerchantKey(g.key)" class="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold whitespace-nowrap" title="이름이 짧거나 결제대행 이름이라 다른 가맹점까지 넓게 걸릴 수 있습니다 — 규칙을 만든 뒤 키워드를 구체적으로 고치세요">넓게 걸릴 수 있음</span>
                <div class="text-[11px] text-slate-400 truncate">{{ g.samples.join(' · ') }}</div>
              </div>
              <div class="shrink-0 text-right">
                <div class="text-sm font-bold tabular-nums text-slate-800">{{ g.count }}<span class="text-xs font-medium text-slate-400">건</span></div>
                <div class="text-xs tabular-nums text-slate-500">{{ g.total.toLocaleString('ko-KR') }}원</div>
              </div>
            </div>
            <div class="mt-2 flex items-center gap-2">
              <select v-model="pickCat[g.key]" class="x-input flex-1 min-w-0" :aria-label="`'${g.key}' 카테고리`"><option :value="undefined" disabled>카테고리 선택</option><optgroup v-for="cg in categoryGroups" :key="cg.type" :label="cg.type"><option v-for="c in cg.names" :key="c" :value="c">{{ c }}</option></optgroup></select>
              <button type="button" class="x-btn-sm !min-h-10 shrink-0" :class="pickCat[g.key] ? '!bg-brand-600 !text-white !border-brand-600 hover:!bg-brand-700' : ''" :disabled="!pickCat[g.key]" @click="createFromMerchant(g)">규칙 만들기</button>
            </div>
          </li>
        </ul>
        <div class="hidden sm:block mt-3 overflow-x-auto rounded-xl border border-slate-200">
          <table class="w-full text-sm min-w-[40rem]">
            <thead class="bg-slate-50"><tr class="text-left"><th class="x-th">가맹점</th><th class="x-th text-right">건수</th><th class="x-th text-right">금액 합계</th><th class="x-th w-48">카테고리</th><th class="x-th w-28"></th></tr></thead>
            <tbody>
              <tr v-for="g in shownUn" :key="g.key" class="border-t border-slate-100 hover:bg-slate-50/60">
                <td class="x-td"><b class="text-slate-800">{{ g.key }}</b><span v-if="isWeakMerchantKey(g.key)" class="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold" title="이름이 짧거나 결제대행 이름이라 다른 가맹점까지 넓게 걸릴 수 있습니다 — 규칙을 만든 뒤 키워드를 구체적으로 고치세요" data-test="weak-key">넓게 걸릴 수 있음</span><div class="text-[11px] text-slate-400 truncate max-w-xs">{{ g.samples.join(' · ') }}</div></td>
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
          <p class="text-xs text-slate-500 mt-0.5">기본은 카테고리가 {{ unclassifiedLabel }}(미분류)인 거래만 바꿉니다. 직접 고른 카테고리나 환불 거래는 건드리지 않습니다.</p>
        </div>
        <!-- 좁은 화면은 목록 아래에 따라다니는 버튼을 쓴다 -->
        <button type="button" class="x-btn-primary max-sm:!hidden" :disabled="selected.length === 0" data-test="apply-btn" @click="onApply">{{ selected.length }}건 적용</button>
      </div>
      <!-- 미분류로 볼 카테고리 — 업로드·수기 입력의 자동 분류에도 같이 쓰인다 -->
      <div class="mt-3 flex items-center gap-1.5 flex-wrap text-sm" data-test="unclassified-setting">
        <span class="text-xs text-slate-500" title="규칙은 이 카테고리의 거래만 바꿉니다 (업로드·수기 입력·여기서 적용 모두). 파일이 '미분류' 같은 이름을 쓰면 추가하세요">미분류로 볼 카테고리</span>
        <span v-for="c in unclassifiedCategories" :key="c" class="x-chip inline-flex items-center gap-1">{{ c }}<button v-if="unclassifiedCategories.length > 1" type="button" class="text-slate-400 hover:text-rose-600" :aria-label="`'${c}' 미분류에서 빼기`" @click="removeUnclassified(c)">✕</button></span>
        <!-- 목록에서 고르거나 직접 입력 — 업로드 파일의 '미분류' 같은 이름은 첫 저장 전에는 카테고리 목록에 없다 -->
        <form class="inline-flex items-center gap-1" @submit.prevent="addUnclassified">
          <input
            v-model="unclassifiedPick" list="unclassified-options" class="x-input !h-[30px] !w-36 !text-xs" placeholder="+ 추가 (입력·선택)"
            aria-label="미분류 카테고리 추가" data-test="unclassified-add"
          />
          <datalist id="unclassified-options"><option v-for="c in unclassifiedChoices" :key="c" :value="c" /></datalist>
          <button v-if="unclassifiedPick.trim()" type="submit" class="x-btn-sm" data-test="unclassified-add-btn">추가</button>
        </form>
      </div>
      <label class="inline-flex items-center gap-2 text-sm text-slate-700 mt-3"><input v-model="overwrite" type="checkbox" class="rounded border-slate-300 text-brand-600" /> 이미 분류된 거래도 규칙대로 덮어쓰기 <span class="text-xs text-amber-600">(환불 제외)</span></label>
      <div v-if="plan.length === 0" class="x-empty !py-6">{{ rules.length === 0 ? '규칙을 먼저 등록하세요.' : '적용할 거래가 없습니다.' }}</div>
      <template v-else>
        <div class="mt-3 flex items-center gap-2 flex-wrap">
          <input v-model="applyQ" type="search" class="x-input !w-full sm:!w-56" placeholder="내용·규칙 키워드 검색" data-test="apply-q" />
          <select v-model="applyFrom" class="x-input !w-[calc(50%-0.25rem)] sm:!w-40" aria-label="현재 카테고리" data-test="apply-from"><option value="">현재: 전체</option><option v-for="c in fromOptions" :key="c" :value="c">{{ c }}</option></select>
          <select v-model="applyTo" class="x-input !w-[calc(50%-0.25rem)] sm:!w-40" aria-label="변경 카테고리" data-test="apply-to"><option value="">변경: 전체</option><option v-for="c in toOptions" :key="c" :value="c">{{ c }}</option></select>
          <!-- 좁은 화면에는 표 머리글이 없으므로 정렬을 선택 칸으로 고른다 -->
          <select v-model="applySortSel" class="x-input sm:!hidden" aria-label="정렬" data-test="apply-sort-select"><option v-for="[v, l] in APPLY_SORT_OPTIONS" :key="v" :value="v">{{ l }}</option></select>
          <button v-if="applyFilterActive" type="button" class="x-btn-sm" @click="clearApplyFilter">필터 해제</button>
        </div>
        <div class="mt-2 flex items-center gap-2 flex-wrap text-sm">
          <div class="flex items-center gap-2 w-full sm:w-auto">
            <span class="text-xs text-slate-500 shrink-0">날짜</span>
            <input v-model="applyDateFrom" type="date" class="x-input flex-1 min-w-0 sm:!w-40 sm:flex-none" aria-label="시작일" data-test="apply-date-from" />
            <span class="text-slate-400">~</span>
            <input v-model="applyDateTo" type="date" class="x-input flex-1 min-w-0 sm:!w-40 sm:flex-none" aria-label="종료일" data-test="apply-date-to" />
          </div>
          <button type="button" class="x-btn-sm max-sm:flex-1" @click="setApplyRange('thisMonth')">이번 달</button>
          <button type="button" class="x-btn-sm max-sm:flex-1" @click="setApplyRange('lastMonth')">지난달</button>
          <button type="button" class="x-btn-sm max-sm:flex-1" @click="setApplyRange('last3')">최근 3개월</button>
          <span v-if="applyDateError" class="text-xs text-rose-600">{{ applyDateError }}</span>
        </div>
        <div class="mt-2 flex items-center gap-2 text-xs text-slate-500">
          <!-- 좁은 화면의 전체 선택 (넓은 화면은 표 머리글의 체크박스) -->
          <input type="checkbox" :checked="allSelected" :indeterminate="someSelected" class="sm:hidden rounded border-slate-300 text-brand-600 h-5 w-5" aria-label="전체 선택" data-test="apply-all-mobile" @change="toggleAll" />
          <span>{{ selected.length }} / {{ filteredPlan.length }}건 선택<template v-if="applyFilterActive"> · 전체 {{ plan.length }}건 중 필터됨</template></span>
          <span class="flex-1"></span>
          <span v-if="applySort" class="max-sm:hidden">정렬 중 · <button type="button" class="underline hover:text-slate-800" @click="applySort = null">기본 순서</button></span>
        </div>
        <div v-if="filteredPlan.length === 0" class="x-empty !py-6">조건에 맞는 거래가 없습니다.</div>
        <!-- 좁은 화면: 카드 목록. 카드를 누르면 적용 선택, 내용 글자를 누르면 대시보드 거래내역으로 간다 -->
        <ul v-if="filteredPlan.length" class="sm:hidden mt-1.5 rounded-xl border border-slate-200 divide-y divide-slate-100" data-test="apply-cards">
          <li v-for="c in shown" :key="c.id" class="flex items-start gap-3 p-3 cursor-pointer active:bg-slate-50" :class="excluded.has(c.id) ? 'opacity-50' : ''" @click="toggleOne(c.id)">
            <input type="checkbox" :checked="!excluded.has(c.id)" class="mt-0.5 rounded border-slate-300 text-brand-600 h-5 w-5 shrink-0" :aria-label="descOf(c.id) + ' 적용'" @click.stop @change="toggleOne(c.id)" />
            <div class="min-w-0 flex-1">
              <div class="flex items-baseline gap-2">
                <button type="button" class="min-w-0 flex-1 truncate text-left text-sm text-slate-800 font-bold" title="대시보드 거래내역에서 보기" @click.stop="openTx(c.id)">{{ descOf(c.id) }}</button>
                <span class="shrink-0 text-sm tabular-nums text-slate-700">{{ (txById.get(c.id)?.amount ?? 0).toLocaleString('ko-KR') }}원</span>
              </div>
              <div class="mt-1 flex items-center gap-1.5 flex-wrap text-xs">
                <span class="tabular-nums text-slate-400">{{ dateOf(c.id) }}</span>
                <span class="x-chip line-through opacity-60">{{ c.from }}</span><span class="text-slate-400">→</span><span class="x-chip !bg-brand-50 !text-brand-700">{{ c.to }}</span>
              </div>
              <div class="mt-0.5 text-[11px] text-slate-400 truncate" :title="c.rule.keyword">규칙: {{ hitKeywordsOf(c).join(', ') }}</div>
            </div>
          </li>
        </ul>
        <div v-if="filteredPlan.length" class="max-sm:hidden mt-1.5 overflow-x-auto rounded-xl border border-slate-200">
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
                <!-- 행 클릭은 적용 선택이라, 내용 글자를 누르면 대시보드 거래내역으로 간다 -->
                <td class="x-td text-slate-700"><button type="button" class="block truncate max-w-[18rem] text-left hover:text-brand-700 hover:underline" title="대시보드 거래내역에서 보기" data-test="apply-open-tx" @click.stop="openTx(c.id)">{{ descOf(c.id) }}</button></td>
                <td class="x-td text-right tabular-nums whitespace-nowrap">{{ (txById.get(c.id)?.amount ?? 0).toLocaleString('ko-KR') }}원</td>
                <td class="x-td"><span class="x-chip line-through opacity-60">{{ c.from }}</span></td>
                <td class="x-td"><span class="x-chip !bg-brand-50 !text-brand-700">{{ c.to }}</span></td>
                <td class="x-td text-[11px] text-slate-400"><div class="truncate max-w-[9rem]" :title="c.rule.keyword">{{ hitKeywordsOf(c).join(', ') }}</div></td>
              </tr>
            </tbody>
          </table>
        </div>
        <button v-if="sortedPlan.length > 12" type="button" class="x-btn-sm mt-2 max-sm:w-full max-sm:!min-h-9" @click="showAll = !showAll">{{ showAll ? '접기' : `${sortedPlan.length - 12}건 더 보기` }}</button>
        <!-- 좁은 화면: 스크롤해도 화면 아래에 붙어 있는 적용 버튼 -->
        <div class="sm:hidden sticky bottom-3 z-20 mt-3">
          <button type="button" class="x-btn-primary w-full shadow-lg" :disabled="selected.length === 0" data-test="apply-btn-mobile" @click="onApply">{{ selected.length }}건 적용</button>
        </div>
      </template>
    </section>
  </div>
</template>

<style scoped>
/* 규칙 목록 — 넓은 화면에서 표처럼 칸을 맞춘다 (좁은 화면은 카드) */
@media (min-width: 1024px) {
  .rule-grid { grid-template-columns: 2.75rem 9.75rem minmax(0, 1.7fr) minmax(0, 1fr) minmax(0, 1fr) 6.5rem 6.5rem 3.5rem 9.75rem; }
}
/* 끌어서 놓을 자리 표시 */
.drop-before { box-shadow: inset 0 2px 0 0 theme('colors.brand.500'); }
.drop-after { box-shadow: inset 0 -2px 0 0 theme('colors.brand.500'); }
</style>
