// 자동 분류 규칙 컴포저블 — 규칙 CRUD + 새 거래/업로드 거래에 적용.
// useExpenses는 이 모듈을 가져다 쓰므로 여기서 useExpenses를 가져오지 않는다(순환 방지).
import { computed, watch } from 'vue'
import { createId } from '~/utils/id'
import { autoRulesRepo, unclassifiedCategoriesRepo } from '~/repositories/featureRepositories'
import { useTaxonomies } from '~/composables/useTaxonomies'
import {
  firstMatch, regexError, moveRuleTo, invalidateResolutions, mergeImportedRules, cleanConditions, stripConditions, conditionsError,
  type AutoRule, type RuleMode, type RulePosition, type RuleConditions, type MatchInput, type MatchCtx
} from '~/utils/autoRules'
import { mergeDefaultRules, upgradeDefaultRules, defaultRuleOf } from '~/utils/defaultAutoRules'

const rules = autoRulesRepo.state

/** '자동' 거래 유형 조건을 판정할 카테고리 유형 — 규칙을 쓰는 모든 곳(업로드·수기·규칙 페이지)이 같은 문맥을 쓴다 */
export const ruleMatchCtx: MatchCtx = { categoryType: (name) => useTaxonomies().categoryType(name) }

// ── 미분류로 볼 카테고리 ──
// 규칙은 이 카테고리의 거래만 바꾼다(덮어쓰기 제외). 업로드 파일이 '미분류'·'분류없음' 같은 이름을 쓰면 여기에 추가한다.
const DEFAULT_UNCLASSIFIED = ['기타']
const unclassifiedCategories = computed<string[]>(() => {
  const v = unclassifiedCategoriesRepo.state.value
  return v.length ? v : DEFAULT_UNCLASSIFIED
})
function setUnclassifiedCategories(list: string[]): Result {
  const clean = [...new Set(list.map((s) => s.trim()).filter(Boolean))]
  if (clean.length === 0) return { ok: false, error: '미분류 카테고리를 하나 이상 남겨 두세요' }
  unclassifiedCategoriesRepo.state.value = clean
  return { ok: true }
}
const isUnclassified = (category: string) => unclassifiedCategories.value.includes(category)

// 고치지 않은 기본 규칙을 최신 정의로 올린다. 동기화로 다른 기기의 옛 규칙이 들어와도 다시 맞춘다(결과가 같으면 쓰지 않는다).
watch(rules, (list) => {
  const r = upgradeDefaultRules(list)
  if (r.upgraded > 0) rules.value = r.rules
}, { immediate: true })

export interface RuleInput extends RuleConditions {
  keyword: string
  mode: RuleMode
  category: string
  paymentMethod: string
  tags: string[]
  enabled: boolean
}

type Result = { ok: boolean; error?: string }

function validate(i: Pick<AutoRule, 'keyword' | 'mode' | 'category'> & RuleConditions): string | null {
  if (!i.keyword.trim()) return '키워드를 입력하세요'
  if (!i.category.trim()) return '카테고리를 선택하세요'
  if (i.mode === 'regex') { const e = regexError(i.keyword.trim()); if (e) return e }
  return conditionsError(i)
}

/** 분류 결과를 바꾸는 필드 — 이것이 바뀌면 예전 충돌 확정은 더 이상 맞지 않는다 */
const SEMANTIC_KEYS = ['keyword', 'mode', 'category'] as const
const CONDITION_KEYS = ['exclude', 'txType', 'minAmount', 'maxAmount', 'whenPayments'] as const
const condSig = (r: RuleConditions) => JSON.stringify(cleanConditions(r))

function addRule(input: RuleInput, position: RulePosition = 'bottom'): Result & { id?: string } {
  const err = validate(input)
  if (err) return { ok: false, error: err }
  const rule: AutoRule = { ...stripConditions(input), ...cleanConditions(input), keyword: input.keyword.trim(), id: createId('ar_'), hits: 0, createdAt: new Date().toISOString() }
  rules.value = position === 'top' ? [rule, ...rules.value] : [...rules.value, rule]
  return { ok: true, id: rule.id }
}

/**
 * 규칙을 고친다. 조건 필드는 patch에 키가 있으면(값이 undefined여도) 그 값으로 바뀐다 — 조건을 지울 때 undefined를 넘긴다.
 */
function updateRule(id: string, patch: Partial<AutoRule>): Result {
  const idx = rules.value.findIndex((r) => r.id === id)
  if (idx === -1) return { ok: false, error: '규칙을 찾을 수 없습니다' }
  const cur = rules.value[idx]!
  let merged: AutoRule = { ...cur, ...patch }
  if (typeof patch.keyword === 'string') merged.keyword = patch.keyword.trim()
  if (CONDITION_KEYS.some((k) => k in patch)) merged = { ...stripConditions(merged), ...cleanConditions(merged) }
  // 켜기/끄기만 할 때는 검사하지 않는다 — 고장 난(정규식이 깨진·카테고리가 빈) 규칙이야말로 끌 수 있어야 한다
  const toggleOnly = Object.keys(patch).every((k) => k === 'enabled')
  if (!toggleOnly) {
    const err = validate(merged)
    if (err) return { ok: false, error: err }
  }
  let next = rules.value.slice(); next[idx] = merged
  if (SEMANTIC_KEYS.some((k) => merged[k] !== cur[k]) || condSig(merged) !== condSig(cur)) next = invalidateResolutions(next, new Set([id]))
  rules.value = next
  return { ok: true }
}

/** 삭제 되돌리기 정보 — 지운 규칙과 원래 자리, 지운 직후의 목록 */
export interface RemovedRules {
  before: AutoRule[]
  after: AutoRule[]
  removed: { rule: AutoRule; index: number }[]
}

function removeRules(ids: Iterable<string>): RemovedRules | null {
  const set = new Set(ids)
  const before = rules.value
  const removed = before.map((rule, index) => ({ rule, index })).filter((x) => set.has(x.rule.id))
  if (removed.length === 0) return null
  const after = invalidateResolutions(before.filter((r) => !set.has(r.id)))
  rules.value = after
  return { before, after, removed }
}
function removeRule(id: string) { return removeRules([id]) }

/**
 * 삭제를 되돌린다. 그 사이 목록이 안 바뀌었으면 삭제 전 목록 그대로(충돌 확정 포함),
 * 바뀌었으면(동기화·다른 편집) 지운 규칙만 원래 자리 근처에 다시 넣는다. 되살린 개수를 돌려준다.
 */
function undoRemove(token: RemovedRules): number {
  if (rules.value === token.after) { rules.value = token.before; return token.removed.length }
  const have = new Set(rules.value.map((r) => r.id))
  const next = rules.value.slice()
  let n = 0
  for (const { rule, index } of token.removed) {
    if (have.has(rule.id)) continue
    next.splice(Math.min(index, next.length), 0, rule); n++
  }
  if (n) rules.value = next
  return n
}

/** 규칙 목록을 통째로 바꾼다 — 충돌 해결처럼 여러 규칙(키워드·순서)을 한 번에 고칠 때 */
function replaceRules(next: AutoRule[]) { rules.value = next }

function move(id: string, dir: -1 | 1) {
  const i = rules.value.findIndex((r) => r.id === id)
  if (i < 0) return
  moveTo(id, i + dir)
}
function moveTo(id: string, index: number) {
  const next = moveRuleTo(rules.value, id, index)
  if (next !== rules.value) rules.value = next
}

/** 규칙을 바로 아래에 복제한다 (적용 횟수·충돌 확정은 새로 시작). 새 id를 돌려준다. */
function duplicateRule(id: string): string | null {
  const i = rules.value.findIndex((r) => r.id === id)
  if (i < 0) return null
  const { resolvedWith: _, ...src } = rules.value[i]!
  const copy: AutoRule = { ...src, tags: [...src.tags], id: createId('ar_'), hits: 0, createdAt: new Date().toISOString() }
  const next = rules.value.slice(); next.splice(i + 1, 0, copy); rules.value = next
  return copy.id
}

/** 여러 규칙 켜기/끄기 — 바뀐 개수 */
function setEnabled(ids: Iterable<string>, enabled: boolean): number {
  const set = new Set(ids)
  let n = 0
  const next = rules.value.map((r) => (set.has(r.id) && r.enabled !== enabled ? (n++, { ...r, enabled }) : r))
  if (n) rules.value = next
  return n
}

/** 여러 규칙의 카테고리를 한 번에 바꾼다 — 바뀐 개수 */
function setCategory(ids: Iterable<string>, category: string): number {
  if (!category.trim()) return 0
  const set = new Set(ids)
  const changed = new Set<string>()
  const next = rules.value.map((r) => (set.has(r.id) && r.category !== category ? (changed.add(r.id), { ...r, category }) : r))
  if (changed.size) rules.value = invalidateResolutions(next, changed)
  return changed.size
}

/** 기본 규칙을 지금 정의(키워드·방식·카테고리·결제수단·태그, 조건 없음)로 되돌린다. 자리·켜짐·적용 횟수는 그대로. */
function resetToDefault(id: string): Result {
  const def = defaultRuleOf(id)
  if (!def) return { ok: false, error: '기본 규칙이 아닙니다' }
  return updateRule(id, {
    keyword: def.keyword, mode: def.mode, category: def.category, paymentMethod: def.paymentMethod, tags: [...def.tags],
    exclude: undefined, txType: undefined, minAmount: undefined, maxAmount: undefined, whenPayments: undefined
  })
}

function importRules(incoming: AutoRule[], mode: 'merge' | 'replace') {
  const r = mergeImportedRules(rules.value, incoming, mode)
  rules.value = r.rules
  return { added: r.added, updated: r.updated }
}

function addHits(counts: Map<string, number>) {
  if (counts.size === 0) return
  rules.value = rules.value.map((r) => (counts.has(r.id) ? { ...r, hits: r.hits + (counts.get(r.id) ?? 0) } : r))
}

/**
 * 새 거래 한 건에 적용할 카테고리·결제수단 (맞는 규칙이 없으면 null).
 * 호출 쪽이 "미분류일 때만" 쓸지 정한다. 거래(금액·결제수단·유형)를 넘기면 규칙의 추가 조건도 본다.
 */
function resolve(input: MatchInput): { category: string; paymentMethod: string; tags: string[]; ruleId: string } | null {
  const r = firstMatch(rules.value, input, ruleMatchCtx)
  if (!r || !r.category) return null
  return { category: r.category, paymentMethod: r.paymentMethod, tags: r.tags, ruleId: r.id }
}

/** 기본 규칙 중 지금 목록에 없는 개수 (삭제했거나 아직 안 넣은 것) */
const missingDefaultCount = computed(() => mergeDefaultRules(rules.value).added)

/** 빠진 기본 규칙을 목록 맨 아래에 추가한다. 이미 있는 규칙(수정본 포함)은 건드리지 않는다. 추가된 개수를 돌려준다. */
function restoreDefaults(): number {
  const r = mergeDefaultRules(rules.value)
  if (r.added > 0) rules.value = r.rules
  return r.added
}

export function useAutoRules() {
  return {
    rules, addRule, updateRule, removeRule, removeRules, undoRemove, replaceRules, move, moveTo, duplicateRule,
    setEnabled, setCategory, resetToDefault, importRules, addHits, resolve, missingDefaultCount, restoreDefaults,
    unclassifiedCategories, setUnclassifiedCategories, isUnclassified
  }
}
