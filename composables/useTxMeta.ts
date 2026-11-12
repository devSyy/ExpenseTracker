// 거래 태그 — 거래 id를 키로 하는 부가 정보.
// 대시보드 거래(id)와 수입/지출 관리에서 미러링된 거래('ie::<id>')가 같은 키를 쓰도록 접두사를 걷어 낸다.
import { computed } from 'vue'
import { txTagsRepo } from '~/repositories/featureRepositories'

const tags = txTagsRepo.state

export const metaKey = (id: string) => (id.startsWith('ie::') ? id.slice(4) : id)

export function normalizeTag(raw: string): string {
  return (raw ?? '').replace(/^#+/, '').trim().replace(/\s+/g, '').slice(0, 20)
}

const allTags = computed(() => {
  const m = new Map<string, number>()
  for (const list of Object.values(tags.value)) for (const t of list) m.set(t, (m.get(t) ?? 0) + 1)
  return [...m.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ko'))
})

function tagsOf(id: string): string[] { return tags.value[metaKey(id)] ?? [] }

function setTags(id: string, list: string[]) {
  const k = metaKey(id)
  const clean = [...new Set(list.map(normalizeTag).filter(Boolean))].slice(0, 12)
  const next = { ...tags.value }
  if (clean.length) next[k] = clean; else delete next[k]
  tags.value = next
}

/** 여러 거래에 태그를 덧붙인다 (거래 id → 붙일 태그). 객체를 한 번만 바꾼다 — 규칙 일괄 적용용 */
function addTagsMany(add: ReadonlyMap<string, string[]>) {
  if (add.size === 0) return
  const next = { ...tags.value }
  let changed = false
  for (const [id, list] of add) {
    const k = metaKey(id)
    const cur = next[k] ?? []
    const clean = [...new Set([...cur, ...list].map(normalizeTag).filter(Boolean))].slice(0, 12)
    if (clean.length === cur.length && clean.every((t, i) => t === cur[i])) continue
    if (clean.length) next[k] = clean; else delete next[k]
    changed = true
  }
  if (changed) tags.value = next
}

/** 존재하지 않는 거래를 가리키는 태그 정리 — 정리한 개수를 돌려준다 */
function pruneOrphans(validKeys: Set<string>): number {
  let n = 0
  const t = { ...tags.value }
  for (const k of Object.keys(t)) if (!validKeys.has(k)) { delete t[k]; n++ }
  if (n > 0) tags.value = t
  return n
}

/** 업로드 파싱 단계의 임시 거래 id 모양 (parseExcel: `s<시트>r<행>-<시각>`) — 저장할 때 새 id로 바뀐다 */
const PARSE_ID_RE = /^s\d+r\d+-\d+$/

/**
 * 파싱 단계 임시 id를 키로 남은 태그 중 실제 거래가 없는 것을 지운다.
 * 예전 업로드가 저장 전 id에 규칙 태그를 붙여 두던 잔재다. 다른 모양의 키는 건드리지 않는다.
 */
function pruneParseIdOrphans(validIds: Set<string>): number {
  const stale = (k: string) => PARSE_ID_RE.test(k) && !validIds.has(k)
  const t = { ...tags.value }
  let n = 0
  for (const k of Object.keys(t)) if (stale(k)) { delete t[k]; n++ }
  if (n > 0) tags.value = t
  return n
}

function renameTag(from: string, to: string): number {
  const target = normalizeTag(to)
  if (!target || target === from) return 0
  let n = 0
  const next: Record<string, string[]> = {}
  for (const [k, list] of Object.entries(tags.value)) {
    if (list.includes(from)) { next[k] = [...new Set(list.map((t) => (t === from ? target : t)))]; n++ } else next[k] = list
  }
  if (n > 0) tags.value = next
  return n
}
function deleteTag(name: string): number {
  let n = 0
  const next: Record<string, string[]> = {}
  for (const [k, list] of Object.entries(tags.value)) {
    if (list.includes(name)) {
      n++
      const rest = list.filter((t) => t !== name)
      if (rest.length) next[k] = rest
    } else next[k] = list
  }
  if (n > 0) tags.value = next
  return n
}

export function useTxMeta() {
  return { tags, allTags, tagsOf, setTags, addTagsMany, pruneOrphans, pruneParseIdOrphans, renameTag, deleteTag }
}
