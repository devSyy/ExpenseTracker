// 거래 자동 분류 규칙 — 키워드로 카테고리(와 선택적으로 결제수단·태그)를 정한다. 순수 함수.

export type RuleMode = 'contains' | 'startsWith' | 'equals' | 'regex'

export const MODE_LABEL: Record<RuleMode, string> = {
  contains: '포함', startsWith: '시작', equals: '일치', regex: '정규식'
}

export interface AutoRule {
  id: string
  /** 비교할 문구(가맹점명/내용). 여러 개를 쓰려면 쉼표로 구분: "GS25, CU, 세븐일레븐" (정규식 모드는 쉼표 분리 안 함) */
  keyword: string
  mode: RuleMode
  category: string
  /** 비어 있으면 결제수단은 건드리지 않는다 */
  paymentMethod: string
  tags: string[]
  enabled: boolean
  /** 적용 횟수(통계용) */
  hits: number
  createdAt: string
  /** 이 규칙이 이기는 게 맞다고 사용자가 확정한 아래쪽 규칙 id — 그 규칙과의 충돌은 점검에서 빼고 본다 */
  resolvedWith?: string[]
}

const normRaw = (s: string) => (s ?? '').normalize('NFC').toLowerCase().replace(/\s+/g, '')

// ── 매칭 캐시 ──
// matches()는 거래 수 × 규칙 수만큼 불린다(분류 규칙 페이지는 적용 목록·점검·미분류 가맹점에서 각각 전부 돈다).
// 예전에는 호출마다 키워드를 쪼개 NFC 정규화하고 정규식을 새로 만들어, 거래 6천 건·규칙 35개에서 페이지 이동이 2초 넘게 걸렸다.
// 규칙은 (mode, keyword)로, 문구는 원문으로 결과를 캐시한다. 둘 다 순수 변환이라 캐시가 결과를 바꾸지 않는다.
const CACHE_LIMIT = 20_000
const normCache = new Map<string, string>()
function norm(s: string): string {
  const key = s ?? ''
  let v = normCache.get(key)
  if (v === undefined) {
    if (normCache.size >= CACHE_LIMIT) normCache.clear()
    v = normRaw(key)
    normCache.set(key, v)
  }
  return v
}

// 정규식은 원문에 맞춘다(공백이 단어 경계 역할을 하는 식이 있다 — "(^|[^a-z])cu([^a-z]|$)").
// 다만 NFD로 들어온 한글(macOS에서 만든 파일 등)은 NFC로 맞춘다 — 그렇지 않으면 '마트' 같은 식이 맞지 않는다.
const nfcCache = new Map<string, string>()
function nfc(s: string): string {
  let v = nfcCache.get(s)
  if (v === undefined) {
    if (nfcCache.size >= CACHE_LIMIT) nfcCache.clear()
    v = s.normalize('NFC')
    nfcCache.set(s, v)
  }
  return v
}

/** 목록 검색용 정규화 — 포함·시작·일치 규칙과 같은 기준(NFC, 소문자, 공백 제거) */
export const normalizeForSearch = (s: string) => normRaw(s)

type Matcher = (desc: string) => boolean
const matcherCache = new Map<string, Matcher | null>()
function matcherOf(rule: Pick<AutoRule, 'keyword' | 'mode'>): Matcher | null {
  const cacheKey = `${rule.mode}\u0000${rule.keyword}`
  if (matcherCache.has(cacheKey)) return matcherCache.get(cacheKey)!
  let m: Matcher | null = null
  const keys = keywordsOf(rule)
  if (keys.length > 0) {
    if (rule.mode === 'regex') {
      const re = compileRegex(keys[0]!)
      if (re) m = (desc) => re.test(nfc(desc))
    } else if (rule.mode === 'contains') m = (desc) => { const d = norm(desc); return keys.some((k) => d.includes(k)) }
    else if (rule.mode === 'startsWith') m = (desc) => { const d = norm(desc); return keys.some((k) => d.startsWith(k)) }
    else m = (desc) => { const d = norm(desc); return keys.some((k) => d === k) }
  }
  if (matcherCache.size >= CACHE_LIMIT) matcherCache.clear()
  matcherCache.set(cacheKey, m)
  return m
}

function keywordsOf(rule: Pick<AutoRule, 'keyword' | 'mode'>): string[] {
  if (rule.mode === 'regex') return [rule.keyword.trim()].filter(Boolean)
  return rule.keyword.split(',').map((k) => normRaw(k)).filter(Boolean)
}

/** 잘못된 정규식이면 null (저장 전 검증용) */
export function compileRegex(src: string): RegExp | null {
  try { return new RegExp(src, 'i') } catch { return null }
}

export function matches(rule: Pick<AutoRule, 'keyword' | 'mode' | 'enabled'>, description: string): boolean {
  if (!rule.enabled) return false
  const m = matcherOf(rule)
  return m ? m(description ?? '') : false
}

/** 규칙 키워드를 적힌 그대로 나눈다 (정규식은 식 전체가 하나) */
function rawKeywordsOf(rule: Pick<AutoRule, 'keyword' | 'mode'>): string[] {
  if (rule.mode === 'regex') return [rule.keyword.trim()].filter(Boolean)
  return rule.keyword.split(',').map((k) => k.trim()).filter(Boolean)
}

/** 규칙 키워드 중 이 문구에 실제로 맞는 것 (적힌 표기 그대로). 충돌 화면에서 "어느 키워드끼리 부딪혔는지" 보여 줄 때 쓴다. */
export function matchedKeywords(rule: Pick<AutoRule, 'keyword' | 'mode' | 'enabled'>, description: string): string[] {
  if (!matches(rule, description)) return []
  if (rule.mode === 'regex') return rawKeywordsOf(rule)
  return rawKeywordsOf(rule).filter((k) => matches({ keyword: k, mode: rule.mode, enabled: true }, description))
}

/** 위에서부터 처음 맞는 규칙 (사용자가 목록 순서로 우선순위를 정한다) */
export function firstMatch(rules: AutoRule[], description: string): AutoRule | null {
  for (const r of rules) if (matches(r, description)) return r
  return null
}

export interface RuleTarget {
  id: string
  description: string
  category: string
  paymentMethod: string
  /** 집계용(미분류 가맹점 금액 합계). 없으면 0으로 본다 */
  amount?: number
}

export interface RuleChange {
  id: string
  rule: AutoRule
  from: string
  to: string
  paymentMethod?: string
}

/**
 * 규칙을 거래 목록에 적용했을 때의 변경 목록(미리보기).
 *  - overwrite=false(기본): 카테고리가 미분류('기타' 등 unclassified에 든 값)인 거래만 바꾼다. 사용자가 직접 고른 카테고리를 덮어쓰지 않기 위해서다.
 *  - protectedCategories(환불 등)에 속한 거래는 어떤 경우에도 건드리지 않는다.
 */
export function planChanges(
  rules: AutoRule[],
  txs: RuleTarget[],
  opts: { overwrite?: boolean; unclassified?: string[]; protectedCategories?: string[] } = {}
): RuleChange[] {
  const unclassified = new Set(opts.unclassified ?? ['기타'])
  const protectedSet = new Set(opts.protectedCategories ?? ['환불'])
  const out: RuleChange[] = []
  // 같은 가맹점 문구가 반복되므로 문구별로 한 번만 규칙을 훑는다
  const firstByDesc = new Map<string, AutoRule | null>()
  for (const t of txs) {
    if (protectedSet.has(t.category)) continue
    let rule = firstByDesc.get(t.description)
    if (rule === undefined) { rule = firstMatch(rules, t.description); firstByDesc.set(t.description, rule) }
    if (!rule || !rule.category) continue
    const catChange = rule.category !== t.category && (opts.overwrite || unclassified.has(t.category))
    const payChange = !!rule.paymentMethod && rule.paymentMethod !== t.paymentMethod && (opts.overwrite || unclassified.has(t.category))
    if (!catChange && !payChange) continue
    out.push({
      id: t.id, rule, from: t.category, to: catChange ? rule.category : t.category,
      paymentMethod: payChange ? rule.paymentMethod : undefined
    })
  }
  return out
}

/** 켜져 있는 규칙 중 이 문구에 맞는 것 전부 (목록 순서대로). 첫 번째가 실제 적용되는 규칙이다. */
export function matchingRules(rules: AutoRule[], description: string): AutoRule[] {
  return rules.filter((r) => matches(r, description))
}

type PlanOpts = { overwrite?: boolean; unclassified?: string[]; protectedCategories?: string[] }
const unclassifiedOf = (o: PlanOpts) => new Set(o.unclassified ?? ['기타'])
const protectedOf = (o: PlanOpts) => new Set(o.protectedCategories ?? ['환불'])

export interface RuleImpact {
  /** 이 규칙의 키워드에 맞는 거래 수(우선순위 무관) */
  matched: number
  /** 그중 이 규칙이 실제로 이기는(= 첫 번째로 맞는) 거래 수 */
  wins: number
  /** wins 중 카테고리가 실제로 바뀌는 거래 수 (overwrite=false면 미분류만) */
  changes: number
  /** 다른 규칙에 먼저 잡혀서 이 규칙이 못 쓰이는 거래 수, 잡은 규칙별 */
  shadowed: { rule: AutoRule; count: number }[]
  /** 바뀌는 거래 예시(최대 5) */
  samples: { description: string; from: string; to: string }[]
}

/**
 * 규칙을 저장하기 전에 과거 거래에 미칠 영향을 계산한다 (순수 함수, 저장하지 않는다).
 * draft.id가 기존 규칙이면 그 자리에서 교체한 목록으로, 없으면 추가될 자리(position, 기본 맨 아래)에 넣은 목록으로 판정한다.
 */
export function previewRuleImpact(
  rules: AutoRule[],
  draft: Pick<AutoRule, 'keyword' | 'mode' | 'category'> & { id?: string; position?: RulePosition },
  txs: RuleTarget[],
  opts: PlanOpts = {}
): RuleImpact {
  const probeId = draft.id ?? '__draft__'
  const cand: AutoRule = { id: probeId, keyword: draft.keyword, mode: draft.mode, category: draft.category, paymentMethod: '', tags: [], enabled: true, hits: 0, createdAt: '' }
  const list = draft.id && rules.some((r) => r.id === draft.id)
    ? rules.map((r) => (r.id === draft.id ? { ...r, ...cand, paymentMethod: r.paymentMethod, tags: r.tags } : r))
    : draft.position === 'top' ? [cand, ...rules] : [...rules, cand]
  const un = unclassifiedOf(opts), prot = protectedOf(opts)
  const out: RuleImpact = { matched: 0, wins: 0, changes: 0, shadowed: [], samples: [] }
  const shadow = new Map<string, { rule: AutoRule; count: number }>()
  for (const t of txs) {
    if (prot.has(t.category)) continue
    if (!matches(cand, t.description)) continue
    out.matched++
    const win = firstMatch(list, t.description)
    if (win && win.id === probeId) {
      out.wins++
      if (cand.category && cand.category !== t.category && (opts.overwrite || un.has(t.category))) {
        out.changes++
        if (out.samples.length < 5) out.samples.push({ description: t.description, from: t.category, to: cand.category })
      }
    } else if (win) {
      const cur = shadow.get(win.id) ?? { rule: win, count: 0 }
      cur.count++; shadow.set(win.id, cur)
    }
  }
  out.shadowed = [...shadow.values()].sort((a, b) => b.count - a.count)
  return out
}

export interface RuleStat { rule: AutoRule; matched: number; wins: number }
export interface RuleConflict {
  winner: AutoRule
  loser: AutoRule
  count: number
  example: string
  /** 충돌한 거래에서 실제로 맞은 키워드 — 이긴 규칙 쪽 / 진 규칙 쪽 */
  winnerKeys: string[]
  loserKeys: string[]
}
export interface RuleAudit {
  stats: RuleStat[]
  /** 거래에 맞긴 하지만 항상 위쪽 규칙에 먼저 잡혀 한 번도 적용되지 않는 규칙 (가려진 규칙) */
  shadowed: { rule: AutoRule; matched: number; by: AutoRule }[]
  /** 켜져 있는데 어떤 거래에도 맞지 않는 규칙 */
  unused: AutoRule[]
  /** 같은 거래에 둘 이상 맞는데 카테고리가 서로 다른 규칙 쌍 (이긴 규칙 기준) */
  conflicts: RuleConflict[]
  /** 키워드·방식이 완전히 같은 규칙 묶음 */
  duplicates: AutoRule[][]
}

/** 현재 거래 데이터 기준으로 규칙 목록을 점검한다 (순수 함수). */
export function auditRules(rules: AutoRule[], txs: RuleTarget[], opts: PlanOpts = {}): RuleAudit {
  const prot = protectedOf(opts)
  const enabled = rules.filter((r) => r.enabled)
  const stat = new Map<string, RuleStat>(rules.map((r) => [r.id, { rule: r, matched: 0, wins: 0 }]))
  const byWinner = new Map<string, Map<string, number>>() // loser(가려진 규칙) id → 이긴 규칙 id → 횟수
  const pair = new Map<string, RuleConflict>()
  // 같은 가맹점 문구가 반복되므로 문구별로 한 번만 규칙을 훑는다
  const hitsByDesc = new Map<string, AutoRule[]>()
  for (const t of txs) {
    if (prot.has(t.category)) continue
    let hit = hitsByDesc.get(t.description)
    if (!hit) { hit = enabled.filter((r) => matches(r, t.description)); hitsByDesc.set(t.description, hit) }
    if (hit.length === 0) continue
    const [win, ...rest] = hit
    stat.get(win.id)!.wins++
    for (const r of hit) stat.get(r.id)!.matched++
    for (const r of rest) {
      const m = byWinner.get(r.id) ?? new Map<string, number>()
      m.set(win.id, (m.get(win.id) ?? 0) + 1); byWinner.set(r.id, m)
      if (r.category !== win.category && !win.resolvedWith?.includes(r.id)) {
        const k = win.id + '>' + r.id
        const c = pair.get(k) ?? { winner: win, loser: r, count: 0, example: t.description, winnerKeys: [], loserKeys: [] }
        c.count++
        for (const kw of matchedKeywords(win, t.description)) if (!c.winnerKeys.includes(kw)) c.winnerKeys.push(kw)
        for (const kw of matchedKeywords(r, t.description)) if (!c.loserKeys.includes(kw)) c.loserKeys.push(kw)
        pair.set(k, c)
      }
    }
  }
  const stats = rules.map((r) => stat.get(r.id)!)
  const shadowed: RuleAudit['shadowed'] = []
  for (const s of stats) {
    if (!s.rule.enabled || s.matched === 0 || s.wins > 0) continue
    const m = byWinner.get(s.rule.id)
    const top = m ? [...m.entries()].sort((a, b) => b[1] - a[1])[0] : undefined
    const by = top ? rules.find((r) => r.id === top[0]) : undefined
    if (by) shadowed.push({ rule: s.rule, matched: s.matched, by })
  }
  const dup = new Map<string, AutoRule[]>()
  for (const r of rules) {
    const k = r.mode + '|' + (r.mode === 'regex' ? r.keyword.trim() : keywordsOf(r).slice().sort().join(','))
    dup.set(k, [...(dup.get(k) ?? []), r])
  }
  return {
    stats,
    shadowed,
    unused: stats.filter((s) => s.rule.enabled && s.matched === 0).map((s) => s.rule),
    conflicts: [...pair.values()].sort((a, b) => b.count - a.count),
    duplicates: [...dup.values()].filter((g) => g.length > 1)
  }
}

export interface ConflictResolution {
  /** 해결 뒤의 규칙 목록 (저장하지 않는다 — 호출 쪽이 반영) */
  rules: AutoRule[]
  /**
   * strip: 다른 규칙에서 부딪힌 키워드를 뺐다
   * reorder: 고른 규칙을 상대 규칙 바로 위로 올렸다
   * accept: 지금 이기는 규칙이 맞다고 확정만 했다 (분류 결과는 그대로)
   */
  method: 'strip' | 'reorder' | 'accept'
  /** strip일 때 상대 규칙에서 뺀 키워드 */
  removed: string[]
  /** 충돌한 거래 밖에서 카테고리가 바뀌는 거래 수 — 0이 아니면 사용자에게 확인을 받는다 */
  sideEffects: number
}

/**
 * 충돌 한 쌍을 "이 거래들은 keepId 규칙의 카테고리"로 정리하는 방법을 계산한다 (순수 함수, 저장하지 않는다).
 *
 * 부딪힌 키워드가 하나의 카테고리에만 남게 하는 것이 목표이고, 다른 거래의 분류는 되도록 건드리지 않는다:
 *  1) 상대 규칙에서 부딪힌 키워드를 빼도 다른 거래가 바뀌지 않으면 뺀다.
 *     ("쿠팡 → 온라인쇼핑" vs 사용자 "쿠팡 → 생활"처럼 같은 키워드가 두 카테고리에 있는 경우)
 *  2) 겹치는 키워드가 아니거나(예: '관리실' vs '주차') 빼면 다른 거래까지 바뀌는데, 고른 규칙이 이미 위에 있으면
 *     분류는 그대로 두고 확정 표시만 남긴다.
 *  3) 고른 규칙이 아래에 있으면 상대 규칙 바로 위로 올린다. 다른 거래가 바뀌는 수는 sideEffects로 알린다.
 */
export function planConflictResolution(
  rules: AutoRule[],
  conflict: { winner: Pick<AutoRule, 'id'>; loser: Pick<AutoRule, 'id'> },
  keepId: string,
  txs: RuleTarget[],
  opts: PlanOpts = {}
): ConflictResolution | null {
  const otherId = keepId === conflict.winner.id ? conflict.loser.id : keepId === conflict.loser.id ? conflict.winner.id : null
  const keep = rules.find((r) => r.id === keepId)
  const other = rules.find((r) => r.id === otherId)
  if (!keep || !other) return null

  const prot = protectedOf(opts)
  const pool = txs.filter((t) => !prot.has(t.category))
  const clash = pool.filter((t) => matches(keep, t.description) && matches(other, t.description))
  const clashIds = new Set(clash.map((t) => t.id))
  const catOf = (list: AutoRule[], d: string) => firstMatch(list, d)?.category ?? null
  const before = new Map(pool.map((t) => [t.id, catOf(rules, t.description)]))
  const evaluate = (next: AutoRule[]) => ({
    resolved: clash.every((t) => catOf(next, t.description) === keep.category),
    sideEffects: pool.filter((t) => !clashIds.has(t.id) && catOf(next, t.description) !== before.get(t.id)).length
  })

  // 1) 상대 규칙에서 부딪힌 키워드 빼기 — 고른 규칙의 키워드와 겹치는 것만(같은 말이 두 카테고리에 있는 경우).
  //    '관리실' vs '주차'처럼 서로 다른 말이면 빼지 않는다: 지금 거래에 다른 예가 없어도 '주차'는 앞으로 올 공영주차장에 필요하다
  if (other.mode !== 'regex') {
    const keepKeys = clash.flatMap((t) => matchedKeywords(keep, t.description)).map(norm)
    const overlaps = (k: string) => matches({ ...keep, enabled: true }, k) || keepKeys.some((kk) => kk.includes(norm(k)))
    const hit = new Set(clash.flatMap((t) => matchedKeywords(other, t.description)).filter(overlaps).map(norm))
    const rest = rawKeywordsOf(other).filter((k) => !hit.has(norm(k)))
    const removed = rawKeywordsOf(other).filter((k) => hit.has(norm(k)))
    if (removed.length && rest.length) {
      const next = rules.map((r) => (r.id === other.id ? { ...r, keyword: rest.join(', ') } : r))
      const e = evaluate(next)
      if (e.resolved && e.sideEffects === 0) return { rules: next, method: 'strip', removed, sideEffects: 0 }
    }
  }

  // 2)·3) 고른 규칙이 상대보다 위에 있다는 확정 표시 — 두 규칙은 여전히 같은 거래에 맞으므로 점검에서 다시 띄우지 않게 한다
  const confirmed: AutoRule = { ...keep, resolvedWith: [...new Set([...(keep.resolvedWith ?? []), other.id])] }

  // 2) 이미 이기고 있으면 확정만
  if (rules.indexOf(keep) < rules.indexOf(other)) {
    return { rules: rules.map((r) => (r.id === keep.id ? confirmed : r)), method: 'accept', removed: [], sideEffects: 0 }
  }

  // 3) 상대 규칙 바로 위로 올리기
  const without = rules.filter((r) => r.id !== keep.id)
  const at = without.findIndex((r) => r.id === other.id)
  const next = [...without.slice(0, at), confirmed, ...without.slice(at)]
  return { rules: next, method: 'reorder', removed: [], sideEffects: evaluate(next).sideEffects }
}

/** 가맹점 묶음 키: 괄호·(주)·숫자만 있는 토큰을 걷어내고 첫 토큰을 쓴다 ("(주)그린카 서울 12" → "그린카") */
export function merchantKey(description: string): string {
  const cleaned = (description ?? '').normalize('NFC').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/㈜|주식회사/g, ' ')
  const tokens = cleaned.split(/\s+/).filter((tk) => tk && !/^[\d\-_*#.,/:]+$/.test(tk))
  return tokens[0] ?? ''
}

export interface UnclassifiedMerchant {
  key: string
  count: number
  total: number
  samples: string[]
  ids: string[]
}

/** 미분류('기타') 거래 중 어떤 규칙에도 안 걸리는 것을 가맹점별로 묶는다 — 건수, 금액 순. */
export function unclassifiedMerchants(rules: AutoRule[], txs: RuleTarget[], opts: PlanOpts = {}): UnclassifiedMerchant[] {
  const un = unclassifiedOf(opts), prot = protectedOf(opts)
  const map = new Map<string, UnclassifiedMerchant>()
  for (const t of txs) {
    if (prot.has(t.category) || !un.has(t.category)) continue
    if (firstMatch(rules, t.description)) continue
    const key = merchantKey(t.description)
    if (!key) continue
    const g = map.get(key) ?? { key, count: 0, total: 0, samples: [], ids: [] }
    g.count++; g.total += Math.abs(t.amount ?? 0); g.ids.push(t.id)
    if (g.samples.length < 3 && !g.samples.includes(t.description)) g.samples.push(t.description)
    map.set(key, g)
  }
  return [...map.values()].sort((a, b) => b.count - a.count || b.total - a.total)
}

// ── 규칙 목록 편집 (순수 함수) ──

/** 새 규칙을 넣을 자리 — 맨 위(가장 먼저 적용) / 맨 아래(가장 나중) */
export type RulePosition = 'top' | 'bottom'

/** id 규칙을 toIndex(0부터) 자리로 옮긴 새 목록. 범위를 벗어나면 끝에 붙인다. 없는 id면 그대로. */
export function moveRuleTo(rules: AutoRule[], id: string, toIndex: number): AutoRule[] {
  const from = rules.findIndex((r) => r.id === id)
  if (from < 0) return rules
  const to = Math.max(0, Math.min(rules.length - 1, Math.trunc(toIndex)))
  if (to === from) return rules
  const next = rules.slice()
  const [r] = next.splice(from, 1)
  next.splice(to, 0, r!)
  return next
}

/**
 * 충돌 확정(resolvedWith)을 정리한다.
 *  - changedIds 규칙은 키워드·방식·카테고리가 바뀌었으므로 스스로의 확정을 풀고, 다른 규칙이 그 규칙과 맺은 확정도 푼다
 *    (예전 키워드 기준으로 한 확정이 새 충돌을 가리지 않게).
 *  - 목록에 없는 규칙을 가리키는 확정은 지운다.
 * 바뀐 것이 없으면 원래 객체를 그대로 돌려준다.
 */
export function invalidateResolutions(rules: AutoRule[], changedIds: ReadonlySet<string> = new Set()): AutoRule[] {
  const alive = new Set(rules.map((r) => r.id))
  let touched = false
  const next = rules.map((r) => {
    if (!r.resolvedWith) return r
    const keep = changedIds.has(r.id) ? [] : r.resolvedWith.filter((id) => alive.has(id) && !changedIds.has(id))
    if (keep.length === r.resolvedWith.length) return r
    touched = true
    const { resolvedWith: _, ...rest } = r
    return keep.length ? { ...rest, resolvedWith: keep } : rest
  })
  return touched ? next : rules
}

export interface RuleMatchRow {
  id: string
  description: string
  category: string
  /** 이 거래를 실제로 분류하는 규칙 — 이 규칙이면 적용, 다른 규칙이면 가려짐 */
  winner: AutoRule
}

/** 이 규칙의 키워드에 맞는 거래(환불 제외)와 각 거래를 실제로 잡는 규칙. 규칙 상세에서 쓴다. */
export function ruleMatches(rules: AutoRule[], ruleId: string, txs: RuleTarget[], opts: PlanOpts = {}): RuleMatchRow[] {
  const rule = rules.find((r) => r.id === ruleId)
  if (!rule) return []
  const prot = protectedOf(opts)
  const probe = { ...rule, enabled: true } // 꺼진 규칙도 "켜면 무엇에 맞는지" 보여 준다
  const out: RuleMatchRow[] = []
  for (const t of txs) {
    if (prot.has(t.category) || !matches(probe, t.description)) continue
    const winner = (rule.enabled ? firstMatch(rules, t.description) : firstMatch(rules.map((r) => (r.id === ruleId ? probe : r)), t.description)) ?? probe
    out.push({ id: t.id, description: t.description, category: t.category, winner })
  }
  return out
}

// ── 내보내기 / 가져오기 ──

export const RULES_EXPORT_KIND = 'expense-tracker/auto-rules'

export function exportRulesJson(rules: AutoRule[], now = new Date()): string {
  return JSON.stringify({ kind: RULES_EXPORT_KIND, version: 1, exportedAt: now.toISOString(), rules }, null, 2)
}

const MODES: RuleMode[] = ['contains', 'startsWith', 'equals', 'regex']

/**
 * 내보낸 규칙 파일(또는 규칙 배열 JSON)을 읽는다. 잘못된 항목은 건너뛰고 개수를 센다.
 * id가 없는 항목은 makeId로 새로 만든다.
 */
export function parseRulesImport(text: string, makeId: () => string): { ok: true; rules: AutoRule[]; skipped: number } | { ok: false; error: string } {
  let data: unknown
  try { data = JSON.parse(text) } catch { return { ok: false, error: 'JSON 파일이 아닙니다' } }
  const list = Array.isArray(data) ? data : data && typeof data === 'object' && Array.isArray((data as { rules?: unknown }).rules) ? (data as { rules: unknown[] }).rules : null
  if (!list) return { ok: false, error: '규칙 목록을 찾지 못했습니다' }
  const out: AutoRule[] = []
  const seen = new Set<string>()
  let skipped = 0
  for (const x of list) {
    const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
    const keyword = typeof o.keyword === 'string' ? o.keyword.trim() : ''
    const category = typeof o.category === 'string' ? o.category.trim() : ''
    const mode = MODES.includes(o.mode as RuleMode) ? (o.mode as RuleMode) : 'contains'
    if (!keyword || !category || (mode === 'regex' && !compileRegex(keyword))) { skipped++; continue }
    let id = typeof o.id === 'string' && o.id ? o.id : makeId()
    if (seen.has(id)) id = makeId()
    seen.add(id)
    out.push({
      id, keyword, mode, category,
      paymentMethod: typeof o.paymentMethod === 'string' ? o.paymentMethod : '',
      tags: Array.isArray(o.tags) ? o.tags.filter((t): t is string => typeof t === 'string' && !!t.trim()) : [],
      enabled: o.enabled !== false,
      hits: typeof o.hits === 'number' && Number.isFinite(o.hits) && o.hits >= 0 ? Math.floor(o.hits) : 0,
      createdAt: typeof o.createdAt === 'string' ? o.createdAt : new Date().toISOString(),
      ...(Array.isArray(o.resolvedWith) ? { resolvedWith: o.resolvedWith.filter((s): s is string => typeof s === 'string') } : {})
    })
  }
  return { ok: true, rules: out, skipped }
}

/**
 * 가져온 규칙을 합친다 — 같은 id는 그 자리에서 내용만 바꾸고(적용 횟수는 큰 쪽), 새 규칙은 맨 아래에 붙인다.
 * mode='replace'면 가져온 목록으로 통째로 바꾼다.
 */
export function mergeImportedRules(existing: AutoRule[], incoming: AutoRule[], mode: 'merge' | 'replace' = 'merge'): { rules: AutoRule[]; added: number; updated: number } {
  if (mode === 'replace') return { rules: invalidateResolutions(incoming), added: incoming.length, updated: 0 }
  const byId = new Map(incoming.map((r) => [r.id, r]))
  let updated = 0
  const kept = existing.map((r) => {
    const n = byId.get(r.id)
    if (!n) return r
    byId.delete(r.id)
    updated++
    return { ...n, hits: Math.max(r.hits, n.hits) }
  })
  const added = [...byId.values()]
  return { rules: invalidateResolutions([...kept, ...added]), added: added.length, updated }
}
