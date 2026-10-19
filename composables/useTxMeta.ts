// 거래 태그 · 영수증 · 메모 — 거래 id를 키로 하는 부가 정보.
// 대시보드 거래(id)와 수입/지출 관리에서 미러링된 거래('ie::<id>')가 같은 키를 쓰도록 접두사를 걷어 낸다.
import { computed } from 'vue'
import { txTagsRepo, txReceiptsRepo } from '~/repositories/featureRepositories'

const tags = txTagsRepo.state
const receipts = txReceiptsRepo.state

export const metaKey = (id: string) => (id.startsWith('ie::') ? id.slice(4) : id)

export function normalizeTag(raw: string): string {
  return (raw ?? '').replace(/^#+/, '').trim().replace(/\s+/g, '').slice(0, 20)
}

/** 영수증 한 장의 최대 크기(바이트, data URL 길이 기준) — localStorage 용량(보통 5MB)을 지키기 위한 상한 */
export const MAX_RECEIPT_BYTES = 180_000
export const MAX_RECEIPTS_PER_TX = 3

/** 이미지 파일 → 긴 변 1000px·JPEG로 줄인 data URL. 상한을 넘으면 품질을 낮춰 다시 시도하고, 그래도 크면 null */
export async function compressImage(file: File): Promise<string | null> {
  if (!file.type.startsWith('image/')) return null
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 1000 / Math.max(bitmap.width, bitmap.height))
  const w = Math.max(1, Math.round(bitmap.width * scale)), h = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w; canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h)
  ctx.drawImage(bitmap, 0, 0, w, h)
  for (const q of [0.7, 0.55, 0.4, 0.3]) {
    const url = canvas.toDataURL('image/jpeg', q)
    if (url.length <= MAX_RECEIPT_BYTES) return url
  }
  return null
}

const allTags = computed(() => {
  const m = new Map<string, number>()
  for (const list of Object.values(tags.value)) for (const t of list) m.set(t, (m.get(t) ?? 0) + 1)
  return [...m.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ko'))
})

/** 영수증 총 용량(대략, KB) */
const receiptKB = computed(() => Math.round(Object.values(receipts.value).reduce((s, l) => s + l.reduce((a, u) => a + u.length, 0), 0) / 1024))

function tagsOf(id: string): string[] { return tags.value[metaKey(id)] ?? [] }
function receiptsOf(id: string): string[] { return receipts.value[metaKey(id)] ?? [] }

function setTags(id: string, list: string[]) {
  const k = metaKey(id)
  const clean = [...new Set(list.map(normalizeTag).filter(Boolean))].slice(0, 12)
  const next = { ...tags.value }
  if (clean.length) next[k] = clean; else delete next[k]
  tags.value = next
}

/** 저장 실패(용량 초과)면 false — 호출 쪽에서 안내한다 */
function addReceipt(id: string, dataUrl: string): boolean {
  const k = metaKey(id)
  const cur = receipts.value[k] ?? []
  if (cur.length >= MAX_RECEIPTS_PER_TX) return false
  const before = receipts.value
  receipts.value = { ...before, [k]: [...cur, dataUrl] }
  return true
}
function removeReceipt(id: string, index: number) {
  const k = metaKey(id)
  const cur = (receipts.value[k] ?? []).filter((_, i) => i !== index)
  const next = { ...receipts.value }
  if (cur.length) next[k] = cur; else delete next[k]
  receipts.value = next
}

/** 존재하지 않는 거래를 가리키는 태그·영수증 정리 — 정리한 개수를 돌려준다 */
function pruneOrphans(validKeys: Set<string>): number {
  let n = 0
  const t = { ...tags.value }, r = { ...receipts.value }
  for (const k of Object.keys(t)) if (!validKeys.has(k)) { delete t[k]; n++ }
  for (const k of Object.keys(r)) if (!validKeys.has(k)) { delete r[k]; n++ }
  if (n > 0) { tags.value = t; receipts.value = r }
  return n
}

/** 업로드 파싱 단계의 임시 거래 id 모양 (parseExcel: `s<시트>r<행>-<시각>`) — 저장할 때 새 id로 바뀐다 */
const PARSE_ID_RE = /^s\d+r\d+-\d+$/

/**
 * 파싱 단계 임시 id를 키로 남은 태그·영수증 중 실제 거래가 없는 것을 지운다.
 * 예전 업로드가 저장 전 id에 규칙 태그를 붙여 두던 잔재다. 다른 모양의 키는 건드리지 않는다.
 */
function pruneParseIdOrphans(validIds: Set<string>): number {
  const stale = (k: string) => PARSE_ID_RE.test(k) && !validIds.has(k)
  const t = { ...tags.value }, r = { ...receipts.value }
  let n = 0
  for (const k of Object.keys(t)) if (stale(k)) { delete t[k]; n++ }
  for (const k of Object.keys(r)) if (stale(k)) { delete r[k]; n++ }
  if (n > 0) { tags.value = t; receipts.value = r }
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
  return { tags, receipts, allTags, receiptKB, tagsOf, receiptsOf, setTags, addReceipt, removeReceipt, pruneOrphans, pruneParseIdOrphans, renameTag, deleteTag }
}
