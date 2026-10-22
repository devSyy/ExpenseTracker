// 자동 분류 규칙 컴포저블 — 규칙 CRUD + 새 거래/업로드 거래에 적용.
// useExpenses는 이 모듈을 가져다 쓰므로 여기서 useExpenses를 가져오지 않는다(순환 방지).
import { computed, watch } from 'vue'
import { createId } from '~/utils/id'
import { autoRulesRepo } from '~/repositories/featureRepositories'
import { firstMatch, compileRegex, type AutoRule, type RuleMode } from '~/utils/autoRules'
import { mergeDefaultRules, upgradeDefaultRules } from '~/utils/defaultAutoRules'

const rules = autoRulesRepo.state

// 고치지 않은 기본 규칙을 최신 정의로 올린다. 동기화로 다른 기기의 옛 규칙이 들어와도 다시 맞춘다(결과가 같으면 쓰지 않는다).
watch(rules, (list) => {
  const r = upgradeDefaultRules(list)
  if (r.upgraded > 0) rules.value = r.rules
}, { immediate: true })

export interface RuleInput {
  keyword: string
  mode: RuleMode
  category: string
  paymentMethod: string
  tags: string[]
  enabled: boolean
}

function validate(i: RuleInput): string | null {
  if (!i.keyword.trim()) return '키워드를 입력하세요'
  if (!i.category.trim()) return '카테고리를 선택하세요'
  if (i.mode === 'regex' && !compileRegex(i.keyword.trim())) return '정규식이 올바르지 않습니다'
  return null
}

function addRule(input: RuleInput): { ok: boolean; error?: string } {
  const err = validate(input)
  if (err) return { ok: false, error: err }
  rules.value = [...rules.value, { ...input, keyword: input.keyword.trim(), id: createId('ar_'), hits: 0, createdAt: new Date().toISOString() }]
  return { ok: true }
}
function updateRule(id: string, patch: Partial<AutoRule>): { ok: boolean; error?: string } {
  const idx = rules.value.findIndex((r) => r.id === id)
  if (idx === -1) return { ok: false, error: '규칙을 찾을 수 없습니다' }
  const merged = { ...rules.value[idx], ...patch }
  const err = validate(merged)
  if (err) return { ok: false, error: err }
  const next = rules.value.slice(); next[idx] = merged; rules.value = next
  return { ok: true }
}
function removeRule(id: string) { rules.value = rules.value.filter((r) => r.id !== id) }
/** 규칙 목록을 통째로 바꾼다 — 충돌 해결처럼 여러 규칙(키워드·순서)을 한 번에 고칠 때 */
function replaceRules(next: AutoRule[]) { rules.value = next }
function move(id: string, dir: -1 | 1) {
  const i = rules.value.findIndex((r) => r.id === id), j = i + dir
  if (i < 0 || j < 0 || j >= rules.value.length) return
  const next = rules.value.slice(); [next[i], next[j]] = [next[j], next[i]]; rules.value = next
}
function addHits(counts: Map<string, number>) {
  if (counts.size === 0) return
  rules.value = rules.value.map((r) => (counts.has(r.id) ? { ...r, hits: r.hits + (counts.get(r.id) ?? 0) } : r))
}

/**
 * 새 거래 한 건에 적용할 카테고리·결제수단 (맞는 규칙이 없으면 null).
 * 호출 쪽이 "미분류일 때만" 쓸지 정한다.
 */
function resolve(description: string): { category: string; paymentMethod: string; tags: string[]; ruleId: string } | null {
  const r = firstMatch(rules.value, description)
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
  return { rules, addRule, updateRule, removeRule, replaceRules, move, addHits, resolve, missingDefaultCount, restoreDefaults }
}
