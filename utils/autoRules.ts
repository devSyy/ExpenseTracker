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
}

const norm = (s: string) => (s ?? '').normalize('NFC').toLowerCase().replace(/\s+/g, '')

function keywordsOf(rule: Pick<AutoRule, 'keyword' | 'mode'>): string[] {
  if (rule.mode === 'regex') return [rule.keyword.trim()].filter(Boolean)
  return rule.keyword.split(',').map((k) => norm(k)).filter(Boolean)
}

/** 잘못된 정규식이면 null (저장 전 검증용) */
export function compileRegex(src: string): RegExp | null {
  try { return new RegExp(src, 'i') } catch { return null }
}

export function matches(rule: Pick<AutoRule, 'keyword' | 'mode' | 'enabled'>, description: string): boolean {
  if (!rule.enabled) return false
  const desc = description ?? ''
  const keys = keywordsOf(rule)
  if (keys.length === 0) return false
  if (rule.mode === 'regex') {
    const re = compileRegex(keys[0])
    return re ? re.test(desc) : false
  }
  const d = norm(desc)
  return keys.some((k) =>
    rule.mode === 'contains' ? d.includes(k) : rule.mode === 'startsWith' ? d.startsWith(k) : d === k
  )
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
  for (const t of txs) {
    if (protectedSet.has(t.category)) continue
    const rule = firstMatch(rules, t.description)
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
 * draft.id가 기존 규칙이면 그 자리에서 교체한 목록으로, 없으면 맨 아래에 추가한 목록으로 판정한다
 * (addRule이 맨 아래에 추가하기 때문).
 */
export function previewRuleImpact(
  rules: AutoRule[],
  draft: Pick<AutoRule, 'keyword' | 'mode' | 'category'> & { id?: string },
  txs: RuleTarget[],
  opts: PlanOpts = {}
): RuleImpact {
  const probeId = draft.id ?? '__draft__'
  const cand: AutoRule = { id: probeId, keyword: draft.keyword, mode: draft.mode, category: draft.category, paymentMethod: '', tags: [], enabled: true, hits: 0, createdAt: '' }
  const list = draft.id && rules.some((r) => r.id === draft.id) ? rules.map((r) => (r.id === draft.id ? { ...r, ...cand, paymentMethod: r.paymentMethod, tags: r.tags } : r)) : [...rules, cand]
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
  for (const t of txs) {
    if (prot.has(t.category)) continue
    const hit = enabled.filter((r) => matches(r, t.description))
    if (hit.length === 0) continue
    const [win, ...rest] = hit
    stat.get(win.id)!.wins++
    for (const r of hit) stat.get(r.id)!.matched++
    for (const r of rest) {
      const m = byWinner.get(r.id) ?? new Map<string, number>()
      m.set(win.id, (m.get(win.id) ?? 0) + 1); byWinner.set(r.id, m)
      if (r.category !== win.category) {
        const k = win.id + '>' + r.id
        const c = pair.get(k) ?? { winner: win, loser: r, count: 0, example: t.description }
        c.count++; pair.set(k, c)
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
