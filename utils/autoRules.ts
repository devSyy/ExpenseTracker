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
