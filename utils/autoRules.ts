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

  // ── 추가 조건 (모두 선택. 비어 있으면 키워드만 본다) ──
  /** 제외 키워드 — 쉼표로 여러 개, 공백·대소문자 무시하고 '포함'으로 본다. 하나라도 들어 있으면 이 규칙은 맞지 않는다 (예: 카페 / 제외: 카페24) */
  exclude?: string
  /**
   * 거래 유형 조건. 비어 있으면 '자동' — 규칙 카테고리가 지출인데 거래가 수입(또는 그 반대)이면 적용하지 않는다.
   * 'any'면 유형을 보지 않는다. 거래 유형을 모르면(수기 입력 등) 조건을 통과한다.
   */
  txType?: RuleTxType
  /** 금액 범위(원, 양 끝 포함). 비어 있으면 제한 없음 */
  minAmount?: number
  maxAmount?: number
  /** 이 결제수단으로 낸 거래에만 적용 — 비어 있으면 모든 결제수단 */
  whenPayments?: string[]
}

export type RuleTxType = 'any' | '지출' | '수입' | '이체'
export const TX_TYPE_LABEL: Record<RuleTxType | 'auto', string> = {
  auto: '자동 (카테고리 유형과 같은 거래)', any: '모든 거래', 지출: '지출만', 수입: '수입만', 이체: '이체만'
}

/** 규칙에 키워드 말고 추가 조건이 있는지 (자동 유형 판정은 조건으로 치지 않는다) */
export function hasConditions(r: Pick<AutoRule, 'exclude' | 'txType' | 'minAmount' | 'maxAmount' | 'whenPayments'>): boolean {
  return !!(r.exclude?.trim() || (r.txType && r.txType !== 'any') || r.minAmount != null || r.maxAmount != null || r.whenPayments?.length)
}

/** 조건 요약 (목록 칩용) — 없으면 빈 배열 */
export function conditionLabels(r: Pick<AutoRule, 'exclude' | 'txType' | 'minAmount' | 'maxAmount' | 'whenPayments'>): string[] {
  const out: string[] = []
  if (r.txType && r.txType !== 'any') out.push(`${r.txType}만`)
  const won = (n: number) => `${n.toLocaleString('ko-KR')}원`
  if (r.minAmount != null && r.maxAmount != null) out.push(`${won(r.minAmount)}~${won(r.maxAmount)}`)
  else if (r.minAmount != null) out.push(`${won(r.minAmount)} 이상`)
  else if (r.maxAmount != null) out.push(`${won(r.maxAmount)} 이하`)
  if (r.whenPayments?.length) out.push(r.whenPayments.join('·'))
  if (r.exclude?.trim()) out.push(`제외: ${r.exclude.trim()}`)
  return out
}

export type RuleConditions = Partial<Pick<AutoRule, 'exclude' | 'txType' | 'minAmount' | 'maxAmount' | 'whenPayments'>>
const TX_TYPES: RuleTxType[] = ['any', '지출', '수입', '이체']
const isAmount = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0

/** 빈 조건을 뺀 조건 객체 — 저장값에 빈 문자열·빈 배열·undefined 필드를 남기지 않는다 */
export function cleanConditions(c: RuleConditions): RuleConditions {
  const out: RuleConditions = {}
  const ex = typeof c.exclude === 'string' ? c.exclude.trim() : ''
  if (ex) out.exclude = ex
  if (TX_TYPES.includes(c.txType as RuleTxType)) out.txType = c.txType
  if (isAmount(c.minAmount)) out.minAmount = Math.floor(c.minAmount)
  if (isAmount(c.maxAmount)) out.maxAmount = Math.floor(c.maxAmount)
  const wp = Array.isArray(c.whenPayments) ? [...new Set(c.whenPayments.filter((p): p is string => typeof p === 'string' && !!p.trim()))] : []
  if (wp.length) out.whenPayments = wp
  return out
}

/** 조건 필드를 모두 뗀 사본 */
export function stripConditions<T extends RuleConditions>(r: T): Omit<T, keyof RuleConditions> {
  const { exclude: _e, txType: _t, minAmount: _min, maxAmount: _max, whenPayments: _w, ...rest } = r
  return rest
}

/** 조건 값 검사 — 저장 전 */
export function conditionsError(c: RuleConditions): string | null {
  if (c.minAmount != null && !isAmount(c.minAmount)) return '최소 금액이 올바르지 않습니다'
  if (c.maxAmount != null && !isAmount(c.maxAmount)) return '최대 금액이 올바르지 않습니다'
  if (c.minAmount != null && c.maxAmount != null && c.minAmount > c.maxAmount) return '최소 금액이 최대 금액보다 큽니다'
  return null
}

/** 규칙과 맞춰 볼 거래. 문구만 넘기면(분류 시험 등) 금액·결제수단·유형 조건은 보지 않는다 */
export interface MatchTarget {
  description: string
  amount?: number
  paymentMethod?: string
  /** 거래 유형 — 파일의 '타입' 열 등. 모르면 비워 둔다 */
  txType?: string
}
export type MatchInput = string | MatchTarget
/** 매칭 문맥 — 카테고리 유형을 알면 '자동' 유형 조건을 판정한다 */
export interface MatchCtx {
  categoryType?: (category: string) => string | undefined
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
function matcherOf(rule: Pick<AutoRule, 'keyword' | 'mode' | 'exclude'>): Matcher | null {
  const ex = rule.exclude ?? ''
  const cacheKey = `${rule.mode}\u0000${rule.keyword}\u0000${ex}`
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
  // 제외 키워드는 방식과 관계없이 '포함'으로 본다
  const exKeys = ex.split(',').map((k) => normRaw(k)).filter(Boolean)
  if (m && exKeys.length) {
    const base = m
    m = (desc) => { if (!base(desc)) return false; const d = norm(desc); return !exKeys.some((k) => d.includes(k)) }
  }
  if (matcherCache.size >= CACHE_LIMIT) matcherCache.clear()
  matcherCache.set(cacheKey, m)
  return m
}

function keywordsOf(rule: Pick<AutoRule, 'keyword' | 'mode'>): string[] {
  if (rule.mode === 'regex') return [rule.keyword.trim()].filter(Boolean)
  return rule.keyword.split(',').map((k) => normRaw(k)).filter(Boolean)
}

/**
 * 되돌아가기 폭발(ReDoS)을 일으킬 수 있는 식인지 — 끝없는 반복(+, *, {n,})이 든 묶음을 다시 끝없이 반복하는 꼴.
 * 예: (a+)+, (a*)*, (\w+\s?)*, (x|y+){2,}. 이런 식은 맞지 않는 문구 한 건에 수 초가 걸려 화면 전체가 멈춘다.
 * 정적 검사라 일부 안전한 식도 거부할 수 있지만, 가맹점 분류에는 이런 형태가 필요 없다.
 */
export function isUnsafeRegex(src: string): boolean {
  const stack: boolean[] = [] // 열린 묶음마다 "안에 끝없는 반복이 있는지"
  let inClass = false
  const unboundedAt = (i: number): number => {
    // i 위치의 수량자가 끝없는 반복이면 수량자 길이, 아니면 0
    const c = src[i]
    if (c === '+' || c === '*') return 1
    if (c === '{') { const m = /^\{\d*,\}/.exec(src.slice(i)); return m ? m[0].length : 0 }
    return 0
  }
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (c === '\\') { i++; continue }
    if (inClass) { if (c === ']') inClass = false; continue }
    if (c === '[') { inClass = true; continue }
    if (c === '(') { stack.push(false); continue }
    if (c === ')') {
      const inner = stack.pop() ?? false
      if (inner && unboundedAt(i + 1)) return true
      // 바깥 묶음에도 "안에 끝없는 반복이 있음"을 넘긴다 — 이 묶음 자체가 반복되는 경우 포함
      if (stack.length && (inner || unboundedAt(i + 1))) stack[stack.length - 1] = true
      continue
    }
    if (unboundedAt(i) && stack.length) stack[stack.length - 1] = true
  }
  return false
}

/** 잘못된 정규식이거나 되돌아가기 폭발 위험이 있으면 null (저장 전 검증용) */
export function compileRegex(src: string): RegExp | null {
  if (isUnsafeRegex(src)) return null
  try { return new RegExp(src, 'i') } catch { return null }
}

/** 정규식 오류 문구 — 문법 오류와 위험한 식을 구분해 알려 준다 */
export function regexError(src: string): string | null {
  if (isUnsafeRegex(src)) return '반복 안에 반복이 든 정규식은 화면을 멈추게 할 수 있어 쓸 수 없습니다 (예: (a+)+)'
  try { new RegExp(src, 'i'); return null } catch { return '정규식이 올바르지 않습니다' }
}

type MatchableRule = Pick<AutoRule, 'keyword' | 'mode' | 'enabled'> & Partial<Pick<AutoRule, 'category' | 'exclude' | 'txType' | 'minAmount' | 'maxAmount' | 'whenPayments'>>

/** 키워드 밖의 조건(유형·금액·결제수단). 거래 쪽 값을 모르면 그 조건은 통과한다 */
function conditionsOk(rule: MatchableRule, t: MatchTarget, ctx?: MatchCtx): boolean {
  if (t.amount != null && (rule.minAmount != null || rule.maxAmount != null)) {
    const a = Math.abs(t.amount)
    if (rule.minAmount != null && a < rule.minAmount) return false
    if (rule.maxAmount != null && a > rule.maxAmount) return false
  }
  if (rule.whenPayments?.length && t.paymentMethod != null && !rule.whenPayments.includes(t.paymentMethod)) return false
  if (t.txType) {
    if (rule.txType && rule.txType !== 'any') return t.txType === rule.txType
    if (!rule.txType && rule.category && ctx?.categoryType) {
      // 자동: 지출 카테고리 규칙이 수입 거래를(또는 그 반대를) 바꾸지 않게. 저축·이체 등은 파일 타입과 1:1이 아니라 막지 않는다
      const want = ctx.categoryType(rule.category)
      if ((want === '지출' && t.txType === '수입') || (want === '수입' && t.txType === '지출')) return false
    }
  }
  return true
}

/**
 * 규칙이 이 거래(또는 문구)에 맞는지. 문구만 넘기면 키워드·제외 키워드만 본다.
 * ctx.categoryType을 주면 거래 유형 '자동' 조건도 판정한다.
 */
export function matches(rule: MatchableRule, input: MatchInput, ctx?: MatchCtx): boolean {
  if (!rule.enabled) return false
  const m = matcherOf(rule)
  if (!m) return false
  if (typeof input === 'string') return m(input ?? '')
  return m(input.description ?? '') && conditionsOk(rule, input, ctx)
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
export function firstMatch(rules: AutoRule[], input: MatchInput, ctx?: MatchCtx): AutoRule | null {
  for (const r of rules) if (matches(r, input, ctx)) return r
  return null
}

export interface RuleTarget {
  id: string
  description: string
  category: string
  paymentMethod: string
  /** 집계용(미분류 가맹점 금액 합계). 없으면 0으로 본다 */
  amount?: number
  /** 거래 유형(파일의 '타입' 열). 모르면 비워 둔다 */
  txType?: string
}

/**
 * 같은 문구가 반복되므로 판정 결과를 거래별이 아니라 "판정에 쓰이는 값" 묶음별로 캐시한다.
 * 금액 조건이 있는 규칙이 있을 때만 금액을 키에 넣는다 — 없으면 문구·결제수단·유형만으로 충분하다.
 */
function matchKeyFn(rules: AutoRule[]): (t: RuleTarget) => string {
  const byAmount = rules.some((r) => r.minAmount != null || r.maxAmount != null)
  return byAmount
    ? (t) => `${t.description}\u0000${t.paymentMethod}\u0000${t.txType ?? ''}\u0000${Math.abs(t.amount ?? 0)}`
    : (t) => `${t.description}\u0000${t.paymentMethod}\u0000${t.txType ?? ''}`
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
  opts: PlanOpts = {}
): RuleChange[] {
  const unclassified = unclassifiedOf(opts)
  const protectedSet = protectedOf(opts)
  const out: RuleChange[] = []
  // 같은 가맹점 문구가 반복되므로 판정값 묶음별로 한 번만 규칙을 훑는다
  const firstByKey = new Map<string, AutoRule | null>()
  const keyOf = matchKeyFn(rules)
  for (const t of txs) {
    if (protectedSet.has(t.category)) continue
    const k = keyOf(t)
    let rule = firstByKey.get(k)
    if (rule === undefined) { rule = firstMatch(rules, t, opts); firstByKey.set(k, rule) }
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

/** 켜져 있는 규칙 중 이 문구(거래)에 맞는 것 전부 (목록 순서대로). 첫 번째가 실제 적용되는 규칙이다. */
export function matchingRules(rules: AutoRule[], input: MatchInput, ctx?: MatchCtx): AutoRule[] {
  return rules.filter((r) => matches(r, input, ctx))
}

export type PlanOpts = MatchCtx & { overwrite?: boolean; unclassified?: string[]; protectedCategories?: string[] }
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
  draft: Pick<AutoRule, 'keyword' | 'mode' | 'category'> & RuleConditions & { id?: string; position?: RulePosition },
  txs: RuleTarget[],
  opts: PlanOpts = {}
): RuleImpact {
  const probeId = draft.id ?? '__draft__'
  const cand: AutoRule = {
    id: probeId, keyword: draft.keyword, mode: draft.mode, category: draft.category, paymentMethod: '', tags: [], enabled: true, hits: 0, createdAt: '',
    ...cleanConditions(draft)
  }
  const list = draft.id && rules.some((r) => r.id === draft.id)
    ? rules.map((r) => (r.id === draft.id ? { ...stripConditions(r), ...cand, paymentMethod: r.paymentMethod, tags: r.tags } : r))
    : draft.position === 'top' ? [cand, ...rules] : [...rules, cand]
  const un = unclassifiedOf(opts), prot = protectedOf(opts)
  const out: RuleImpact = { matched: 0, wins: 0, changes: 0, shadowed: [], samples: [] }
  const shadow = new Map<string, { rule: AutoRule; count: number }>()
  for (const t of txs) {
    if (prot.has(t.category)) continue
    if (!matches(cand, t, opts)) continue
    out.matched++
    const win = firstMatch(list, t, opts)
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
  // 같은 가맹점 문구가 반복되므로 판정값 묶음별로 한 번만 규칙을 훑는다
  const hitsByKey = new Map<string, AutoRule[]>()
  const keyOf = matchKeyFn(rules)
  for (const t of txs) {
    if (prot.has(t.category)) continue
    const key = keyOf(t)
    let hit = hitsByKey.get(key)
    if (!hit) { hit = enabled.filter((r) => matches(r, t, opts)); hitsByKey.set(key, hit) }
    if (hit.length === 0) continue
    const [win, ...rest] = hit
    stat.get(win.id)!.wins++
    for (const r of hit) stat.get(r.id)!.matched++
    for (const r of rest) {
      const m = byWinner.get(r.id) ?? new Map<string, number>()
      m.set(win.id, (m.get(win.id) ?? 0) + 1); byWinner.set(r.id, m)
      // 조건(금액·결제수단·유형·제외어)이 붙은 규칙이 위에서 이기는 것은 일부러 만든 예외다
      // ("시험구독 1만 원 이상 → 문화/여가"를 "시험구독 → 식비" 위에 두는 식). 충돌로 띄우면 정리 버튼이 일반 규칙의 키워드를 지워 버린다
      if (r.category !== win.category && !win.resolvedWith?.includes(r.id) && !hasConditions(win)) {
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
    // 정규식은 대소문자를 무시하고 맞추므로 소문자로 비교한다. 조건이 다르면 같은 키워드라도 중복이 아니다
    const kw = r.mode === 'regex' ? r.keyword.trim().toLowerCase() : keywordsOf(r).slice().sort().join(',')
    const k = r.mode + '|' + kw + '|' + JSON.stringify(cleanConditions(r))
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
  const clash = pool.filter((t) => matches(keep, t, opts) && matches(other, t, opts))
  const clashIds = new Set(clash.map((t) => t.id))
  const catOf = (list: AutoRule[], t: RuleTarget) => firstMatch(list, t, opts)?.category ?? null
  const before = new Map(pool.map((t) => [t.id, catOf(rules, t)]))
  const evaluate = (next: AutoRule[]) => ({
    resolved: clash.every((t) => catOf(next, t) === keep.category),
    sideEffects: pool.filter((t) => !clashIds.has(t.id) && catOf(next, t) !== before.get(t.id)).length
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

/**
 * 결제대행(PG)·간편결제 이름 — 실제 가맹점이 아니라 결제 통로라서 가맹점 키로 쓰지 않는다.
 * "NAVERPAY 스타벅스"를 'NAVERPAY'로 묶어 규칙을 만들면 네이버페이 결제 전체가 한 카테고리로 묶인다.
 */
const PG_PREFIXES = [
  'naverpay', '네이버페이', 'npay', '카카오페이', 'kakaopay', '토스페이', 'tosspay', '토스페이먼츠', 'payco', '페이코',
  'kg이니시스', '이니시스', 'inicis', 'nhnkcp', 'kcp', 'kicc', '나이스페이', 'nicepay', '다날', 'danal', '스마일페이', 'smilepay',
  '삼성페이', 'samsungpay', '애플페이', 'applepay', 'paypal', '페이팔'
].map((s) => normRaw(s))

/** 가맹점 묶음 키: 괄호·(주)·숫자만 있는 토큰과 앞쪽 PG 이름을 걷어내고 첫 토큰을 쓴다 ("(주)그린카 서울 12" → "그린카", "NAVERPAY 스타벅스" → "스타벅스") */
export function merchantKey(description: string): string {
  const cleaned = (description ?? '').normalize('NFC').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/㈜|주식회사/g, ' ')
  const tokens = cleaned.split(/\s+/).filter((tk) => tk && !/^[\d\-_*#.,/:]+$/.test(tk))
  // PG 이름 뒤에 가맹점이 이어지면 그것을 쓴다. PG 이름만 있으면 그대로 둔다(더 나은 키가 없다)
  let i = 0
  while (i < tokens.length - 1 && PG_PREFIXES.includes(normRaw(tokens[i]!))) i++
  return tokens[i] ?? ''
}

/** 가맹점 키가 규칙 키워드로 쓰기에 너무 짧거나 PG 이름이라 넓게 걸릴 위험이 있는지 */
export function isWeakMerchantKey(key: string): boolean {
  const k = normRaw(key)
  return !k || PG_PREFIXES.includes(k) || (/^[a-z0-9]+$/.test(k) && k.length <= 2) || k.length < 2
}

export interface RuleSuggestion {
  keyword: string
  category: string
  /** 이 가맹점 키로 같은 카테고리에 있는 거래 수 (방금 고친 것 포함) */
  count: number
  /** 지금 이 거래를 다른 카테고리로 잡고 있는 규칙 — 있으면 새 규칙은 맨 위에 넣어야 이긴다 */
  overriding: AutoRule | null
}

/**
 * 사용자가 거래 카테고리를 손으로 고친 뒤 "규칙으로 만들까요?"를 물을지 정한다 (순수 함수).
 *  - 같은 가맹점(merchantKey)이 고친 카테고리로 minCount건 이상 있어야 한다 — 한 번 고친 것은 일회성일 수 있다
 *  - 이미 규칙이 같은 카테고리로 잡고 있으면 묻지 않는다
 *  - 가맹점 키가 너무 짧거나 PG 이름이면 묻지 않는다
 */
export function suggestRuleFromEdit(
  rules: AutoRule[],
  txs: RuleTarget[],
  edited: RuleTarget,
  category: string,
  opts: PlanOpts & { minCount?: number } = {}
): RuleSuggestion | null {
  const key = merchantKey(edited.description)
  if (isWeakMerchantKey(key) || protectedOf(opts).has(category)) return null
  const cur = firstMatch(rules, edited, opts)
  if (cur && cur.category === category) return null
  const probe = { keyword: key, mode: 'contains' as const, enabled: true }
  let count = 0
  for (const t of txs) if (t.category === category && matches(probe, t.description)) count++
  if (count < (opts.minCount ?? 2)) return null
  return { keyword: key, category, count, overriding: cur }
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
    if (firstMatch(rules, t, opts)) continue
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
    if (prot.has(t.category) || !matches(probe, t, opts)) continue
    const winner = (rule.enabled ? firstMatch(rules, t, opts) : firstMatch(rules.map((r) => (r.id === ruleId ? probe : r)), t, opts)) ?? probe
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
    const conds = cleanConditions(o as RuleConditions)
    if (!keyword || !category || (mode === 'regex' && !compileRegex(keyword)) || conditionsError(conds)) { skipped++; continue }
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
      ...(Array.isArray(o.resolvedWith) ? { resolvedWith: o.resolvedWith.filter((s): s is string => typeof s === 'string') } : {}),
      ...conds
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
