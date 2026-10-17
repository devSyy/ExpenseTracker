// 차량 데이터 이동 — 차량 전용 내보내기/업로드와 전체 백업 복원이 같은 검증·병합 규칙을 쓰도록 모은 순수 모듈.
// Vue/저장소 의존 없음. (상대 경로 + .ts 확장자 import: Node 단위 테스트가 그대로 import 하기 위함. Vite 도 그대로 해석한다)
//
// 차량 데이터 = 두 저장 키
//   carplan:state:v1      TCO 시뮬레이터 (후보 차량 · 공통 조건)
//   carpurchase:state:v1  구매 비용 비교 (입력 · 견적 스냅샷 · 프로모션 설정) + 혜택 체크리스트
//
// 규칙
//  - 읽는 모든 값은 normalize* 를 거쳐 항상 완전한 형태가 된다 → 손상/구버전 파일이 화면을 깨뜨리지 못한다.
//  - 차량 전용 파일(kind: 'car-data')과 전체 백업 파일(kind 없음, 앱 전체 키)을 모두 받는다. 전체 백업에서는 차량 키만 읽는다.
//  - 업로드는 '교체'와 '병합'. 병합은 id 기준 합집합이며 한도(후보 4 · 견적 10)를 넘으면 초과분을 알려주고 버린다.
import {
  MAX_QUOTES, PAY_METHODS, defaultMethodConfig, defaultPurchaseInput,
  type FinancedMethod, type PayMethod, type PurchaseInput, type Quote
} from './carPurchase.ts'
import { defaultChecklist, isValidChecklist, type ChecklistItem } from './carBenefits.ts'
import { FUEL_TYPES, MAX_CANDIDATES, newCandidate, type CarCandidate, type CarPlanState } from './carPlan.ts'

export const CAR_PLAN_KEY = 'carplan:state:v1'
export const CAR_PURCHASE_KEY = 'carpurchase:state:v1'
export const CAR_DATA_KEYS: readonly string[] = [CAR_PLAN_KEY, CAR_PURCHASE_KEY]
export const CAR_DATA_VERSION = 1
/** 이보다 큰 파일은 읽지 않는다 (차량 데이터는 수십 KB 수준) */
export const MAX_CAR_FILE_CHARS = 5 * 1024 * 1024

export interface PromoSetting { promo: FinancedMethod; alt: PayMethod; offeredDiscount: number }

export interface CarPurchaseState {
  input: PurchaseInput
  /** true: 미확정 혜택을 0원으로 보고 비교 */
  confirmedOnly: boolean
  checklist: ChecklistItem[]
  /** 저장한 견적 스냅샷 (입력만 저장, 결과는 항상 재계산) */
  quotes: Quote[]
  promo: PromoSetting
}

export interface CarBundle { plan: CarPlanState; purchase: CarPurchaseState }

const isObj = (x: unknown): x is Record<string, any> => !!x && typeof x === 'object' && !Array.isArray(x)
const num = (v: unknown, fallback: number, min = 0): number => (typeof v === 'number' && Number.isFinite(v) && v >= min ? v : fallback)
const genId = (prefix: string) => prefix + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-6)

// ─────────────────────────────────────────────────────────────
// 기본값 / 정규화
// ─────────────────────────────────────────────────────────────
export function defaultPromo(): PromoSetting {
  return { promo: 'autoFinance', alt: 'cardInstallment', offeredDiscount: 0 }
}

export function defaultCarPurchase(): CarPurchaseState {
  return { input: defaultPurchaseInput(), confirmedOnly: false, checklist: defaultChecklist(), quotes: [], promo: defaultPromo() }
}

export function defaultCarPlan(): CarPlanState {
  return { holdYears: 5, annualKm: 12000, currentCarMonthly: 0, readyFunds: 0, monthlySave: 0, candidates: [newCandidate(genId('car-'), '후보 1')] }
}

/** 부분/구버전 입력을 기본값 위에 얹어 완전한 PurchaseInput 으로 복구 */
export function normalizeInput(raw: unknown): PurchaseInput {
  const def = defaultPurchaseInput()
  const inp = isObj(raw) ? raw : {}
  const com = isObj(inp.common) ? inp.common : {}
  const meth = isObj(inp.methods) ? inp.methods : {}
  const benefit = (k: 'manufacturerDiscount' | 'inventoryDiscount' | 'salesIncentive') =>
    ({ ...def.common[k], ...(isObj(com[k]) ? com[k] : {}) })
  const cfg = (k: FinancedMethod) => defaultMethodConfig({ ...def.methods[k], ...(isObj(meth[k]) ? meth[k] : {}) })
  return {
    common: { ...def.common, ...com, manufacturerDiscount: benefit('manufacturerDiscount'), inventoryDiscount: benefit('inventoryDiscount'), salesIncentive: benefit('salesIncentive') },
    methods: { cardLump: cfg('cardLump'), cardInstallment: cfg('cardInstallment'), autoFinance: cfg('autoFinance') }
  }
}

/** 후보 한 대를 완전한 형태로 복구 (숫자는 유한한 0 이상 값만, 열거형은 허용값만, 문자열은 길이 제한) */
export function normalizeCandidate(raw: Record<string, any>): CarCandidate {
  const fuel = FUEL_TYPES.includes(raw.fuel) ? raw.fuel : '가솔린'
  const base = newCandidate(String(raw.id), '', fuel)
  const out: Record<string, any> = { ...base }
  for (const k of Object.keys(base)) {
    if (typeof (base as any)[k] === 'number') out[k] = num(raw[k], (base as any)[k])
  }
  out.id = String(raw.id)
  out.fuel = fuel
  out.name = typeof raw.name === 'string' ? raw.name.slice(0, 30) : ''
  out.note = typeof raw.note === 'string' ? raw.note.slice(0, 100) : ''
  out.payMethod = raw.payMethod === '현금' || raw.payMethod === '할부' ? raw.payMethod : base.payMethod
  return out as CarCandidate
}

export function normalizePlanState(raw: unknown): CarPlanState {
  const r = isObj(raw) ? raw : {}
  const seen = new Set<string>()
  const candidates: CarCandidate[] = []
  if (Array.isArray(r.candidates)) {
    for (const c of r.candidates) {
      if (!isObj(c) || typeof c.id !== 'string' || !c.id || seen.has(c.id)) continue
      seen.add(c.id)
      candidates.push(normalizeCandidate(c))
      if (candidates.length >= MAX_CANDIDATES) break
    }
  }
  return {
    holdYears: num(r.holdYears, 5, 1),
    annualKm: num(r.annualKm, 12000),
    currentCarMonthly: num(r.currentCarMonthly, 0),
    readyFunds: num(r.readyFunds, 0),
    monthlySave: num(r.monthlySave, 0),
    candidates: candidates.length ? candidates : defaultCarPlan().candidates
  }
}

export function normalizePurchaseState(raw: unknown): CarPurchaseState {
  const r = isObj(raw) ? raw : {}
  const def = defaultCarPurchase()
  const pr = isObj(r.promo) ? r.promo : {}
  const promo: PromoSetting = {
    promo: pr.promo === 'cardLump' || pr.promo === 'cardInstallment' || pr.promo === 'autoFinance' ? pr.promo : def.promo.promo,
    alt: PAY_METHODS.includes(pr.alt) ? pr.alt : def.promo.alt,
    offeredDiscount: num(pr.offeredDiscount, 0)
  }
  if (promo.promo === promo.alt) promo.alt = promo.promo === 'cardInstallment' ? 'cash' : 'cardInstallment'

  const seen = new Set<string>()
  const quotes: Quote[] = []
  if (Array.isArray(r.quotes)) {
    for (const q of r.quotes) {
      if (!isObj(q) || typeof q.id !== 'string' || typeof q.name !== 'string' || typeof q.savedAt !== 'string' || !isObj(q.input) || seen.has(q.id)) continue
      seen.add(q.id)
      quotes.push({ id: q.id, name: q.name.slice(0, 30), savedAt: q.savedAt, input: normalizeInput(q.input) })
    }
  }
  return {
    input: normalizeInput(r.input),
    confirmedOnly: r.confirmedOnly === true,
    checklist: isValidChecklist(r.checklist) && r.checklist.length ? r.checklist : def.checklist,
    quotes: newestQuotes(quotes).kept,
    promo
  }
}

/** 한도(MAX_QUOTES)를 넘으면 저장 시각이 오래된 견적부터 버린다. 원래 순서는 유지한다. */
function newestQuotes(quotes: Quote[]): { kept: Quote[]; dropped: number } {
  if (quotes.length <= MAX_QUOTES) return { kept: quotes, dropped: 0 }
  const keep = new Set([...quotes].sort((a, b) => (a.savedAt < b.savedAt ? 1 : a.savedAt > b.savedAt ? -1 : 0)).slice(0, MAX_QUOTES).map((q) => q.id))
  return { kept: quotes.filter((q) => keep.has(q.id)), dropped: quotes.length - MAX_QUOTES }
}

// ─────────────────────────────────────────────────────────────
// 차량 전용 파일: 내보내기 / 읽기
// ─────────────────────────────────────────────────────────────
export interface CarDataFile {
  app: 'expense-tracker'
  kind: 'car-data'
  version: number
  exportedAt: string
  data: Record<string, unknown>
}

export function buildCarDataFile(b: CarBundle, now: Date = new Date()): CarDataFile {
  return {
    app: 'expense-tracker',
    kind: 'car-data',
    version: CAR_DATA_VERSION,
    exportedAt: now.toISOString(),
    data: {
      [CAR_PLAN_KEY]: JSON.parse(JSON.stringify(b.plan)),
      [CAR_PURCHASE_KEY]: JSON.parse(JSON.stringify(b.purchase))
    }
  }
}

export interface CarParseResult {
  ok: boolean
  errors: string[]
  warnings: string[]
  /** 'car-data' = 차량 전용 파일, 'backup' = 전체 백업에서 차량 키만 추출 */
  source: 'car-data' | 'backup' | null
  /** 파일에 해당 부분이 없으면 null (교체 시 그 부분은 건드리지 않는다) */
  plan: CarPlanState | null
  purchase: CarPurchaseState | null
  summary: { candidates: number; quotes: number; checklist: number }
}

export function parseCarData(text: string): CarParseResult {
  const res: CarParseResult = { ok: false, errors: [], warnings: [], source: null, plan: null, purchase: null, summary: { candidates: 0, quotes: 0, checklist: 0 } }
  if (typeof text !== 'string' || !text.trim()) { res.errors.push('빈 파일입니다.'); return res }
  if (text.length > MAX_CAR_FILE_CHARS) { res.errors.push('파일이 너무 큽니다 (차량 데이터는 5MB 이하여야 합니다).'); return res }

  let parsed: unknown
  try { parsed = JSON.parse(text) } catch (e) { res.errors.push(`JSON 파싱 실패: ${(e as Error).message}`); return res }
  if (!isObj(parsed)) { res.errors.push('올바른 데이터 파일이 아닙니다.'); return res }
  if (parsed.app !== 'expense-tracker') { res.errors.push('이 앱의 데이터 파일이 아닙니다.'); return res }
  if (!isObj(parsed.data)) { res.errors.push('잘못된 파일 형식입니다 (data 필드 누락).'); return res }

  if (parsed.kind === 'car-data') res.source = 'car-data'
  else if (parsed.kind === undefined) { res.source = 'backup'; res.warnings.push('전체 백업 파일입니다. 차량 데이터만 읽고 나머지 항목은 무시합니다.') }
  else { res.errors.push('차량 데이터 파일이 아닙니다.'); return res }
  if (typeof parsed.version === 'number' && parsed.version > CAR_DATA_VERSION) res.warnings.push('더 새로운 버전의 파일입니다. 일부 항목이 무시될 수 있습니다.')

  const rawPlan = parsed.data[CAR_PLAN_KEY]
  const rawPurchase = parsed.data[CAR_PURCHASE_KEY]
  if (rawPlan !== undefined) {
    if (isObj(rawPlan)) {
      res.plan = normalizePlanState(rawPlan)
      const n = Array.isArray(rawPlan.candidates) ? rawPlan.candidates.length : 0
      if (n > MAX_CANDIDATES) res.warnings.push(`후보 차량은 최대 ${MAX_CANDIDATES}대입니다. 초과 ${n - MAX_CANDIDATES}대는 제외했습니다.`)
    } else res.warnings.push('TCO 시뮬레이터 데이터 형식이 올바르지 않아 건너뜁니다.')
  }
  if (rawPurchase !== undefined) {
    if (isObj(rawPurchase)) {
      res.purchase = normalizePurchaseState(rawPurchase)
      const n = Array.isArray(rawPurchase.quotes) ? rawPurchase.quotes.length : 0
      if (n > MAX_QUOTES) res.warnings.push(`견적은 최대 ${MAX_QUOTES}개입니다. 오래된 ${n - MAX_QUOTES}개는 제외했습니다.`)
    } else res.warnings.push('구매 비용 비교 데이터 형식이 올바르지 않아 건너뜁니다.')
  }
  if (!res.plan && !res.purchase) { res.errors.push('차량 데이터가 들어 있지 않습니다.'); return res }

  res.summary = {
    candidates: res.plan ? res.plan.candidates.length : 0,
    quotes: res.purchase ? res.purchase.quotes.length : 0,
    checklist: res.purchase ? res.purchase.checklist.length : 0
  }
  res.ok = true
  return res
}

// ─────────────────────────────────────────────────────────────
// 병합
// ─────────────────────────────────────────────────────────────
/** 아직 아무것도 입력하지 않은 후보 (병합 시 자리만 차지하므로 버린다) */
function isEmptyCandidate(c: CarCandidate): boolean {
  return c.price === 0 && c.discount === 0 && c.fees === 0 && c.insurance === 0 && c.annualTax === 0 && c.maintenance === 0 && !c.note
}
function isPristinePlan(p: CarPlanState): boolean {
  return p.candidates.every(isEmptyCandidate) && p.readyFunds === 0 && p.monthlySave === 0 && p.currentCarMonthly === 0
}
const touched = (it: ChecklistItem) => it.status !== 'notChecked' || it.amount > 0 || !!it.source || !!it.deadline || !!it.url

export interface MergeOutcome<T> { value: T; notes: string[] }

export function mergePlan(existing: CarPlanState, incoming: CarPlanState): MergeOutcome<CarPlanState> {
  const notes: string[] = []
  const kept = existing.candidates.filter((c) => !isEmptyCandidate(c) || incoming.candidates.some((i) => i.id === c.id))
  const byId = new Map<string, CarCandidate>(kept.map((c) => [c.id, c]))
  let replaced = 0, dropped = 0
  for (const c of incoming.candidates) {
    if (byId.has(c.id)) { byId.set(c.id, c); replaced++ }
    else if (byId.size < MAX_CANDIDATES) byId.set(c.id, c)
    else dropped++
  }
  if (replaced) notes.push(`같은 후보 ${replaced}대는 파일의 값으로 덮어썼습니다.`)
  if (dropped) notes.push(`후보는 최대 ${MAX_CANDIDATES}대라서 ${dropped}대를 가져오지 못했습니다. 기존 후보를 지우고 다시 시도하세요.`)
  const useIncomingScalars = isPristinePlan(existing)
  const src = useIncomingScalars ? incoming : existing
  const candidates = [...byId.values()]
  return {
    value: {
      holdYears: src.holdYears, annualKm: src.annualKm, currentCarMonthly: src.currentCarMonthly,
      readyFunds: src.readyFunds, monthlySave: src.monthlySave,
      candidates: candidates.length ? candidates : defaultCarPlan().candidates
    },
    notes
  }
}

export function mergePurchase(existing: CarPurchaseState, incoming: CarPurchaseState): MergeOutcome<CarPurchaseState> {
  const notes: string[] = []
  // 견적: id 합집합, 같은 id 는 파일 값 우선. 한도 초과 시 오래된 것부터 제외
  const qMap = new Map<string, Quote>(existing.quotes.map((q) => [q.id, q]))
  for (const q of incoming.quotes) qMap.set(q.id, q)
  const { kept, dropped } = newestQuotes([...qMap.values()])
  if (dropped) notes.push(`견적은 최대 ${MAX_QUOTES}개라서 오래된 ${dropped}개를 제외했습니다.`)

  // 체크리스트: id 합집합. 같은 id 는 파일 값 우선이되, 파일 쪽이 손대지 않은 항목이고 기존이 진행 중이면 기존을 지킨다
  const cMap = new Map<string, ChecklistItem>(existing.checklist.map((c) => [c.id, c]))
  let kept_progress = 0
  for (const it of incoming.checklist) {
    const cur = cMap.get(it.id)
    if (cur && touched(cur) && !touched(it)) { kept_progress++; continue }
    cMap.set(it.id, it)
  }
  if (kept_progress) notes.push(`체크리스트 ${kept_progress}개는 기존에 진행한 내용을 유지했습니다.`)

  // 단일 슬롯(입력·프로모션·토글): 기존에 차량가를 입력해 뒀다면 기존 유지, 비어 있으면 파일 값
  const existingFilled = Number(existing.input.common.price) > 0
  const base = existingFilled ? existing : incoming
  if (existingFilled && Number(incoming.input.common.price) > 0) notes.push('현재 입력 중인 비용 비교 값은 유지했습니다.')
  return {
    value: { input: base.input, confirmedOnly: base.confirmedOnly, promo: base.promo, checklist: [...cMap.values()], quotes: kept },
    notes
  }
}

export type CarImportStrategy = 'replace' | 'merge'

export interface CarApplyResult { bundle: CarBundle; notes: string[]; plan: boolean; purchase: boolean }

/** 읽은 파일을 현재 상태에 적용한 결과를 계산한다 (저장은 호출 쪽이 한다). 파일에 없는 부분은 현재 값을 그대로 둔다. */
export function applyCarImport(current: CarBundle, parsed: CarParseResult, strategy: CarImportStrategy): CarApplyResult {
  const notes: string[] = []
  let plan = current.plan, purchase = current.purchase
  if (parsed.plan) {
    if (strategy === 'replace') plan = parsed.plan
    else { const m = mergePlan(current.plan, parsed.plan); plan = m.value; notes.push(...m.notes) }
  }
  if (parsed.purchase) {
    if (strategy === 'replace') purchase = parsed.purchase
    else { const m = mergePurchase(current.purchase, parsed.purchase); purchase = m.value; notes.push(...m.notes) }
  }
  return { bundle: { plan, purchase }, notes, plan: !!parsed.plan, purchase: !!parsed.purchase }
}

// ─────────────────────────────────────────────────────────────
// 전체 백업(utils/backup.ts) 연동 — 저장소 raw 값 기준
// ─────────────────────────────────────────────────────────────
export const isCarKey = (key: string): boolean => CAR_DATA_KEYS.includes(key)

/** 복원할 raw 값을 검증·정규화한다. 객체가 아니면 null (호출 쪽이 건너뜀) */
export function normalizeCarRaw(key: string, raw: unknown): unknown | null {
  if (!isObj(raw)) return null
  if (key === CAR_PLAN_KEY) return normalizePlanState(raw)
  if (key === CAR_PURCHASE_KEY) return normalizePurchaseState(raw)
  return null
}

/** 병합 복원: 기존 저장값과 백업 값을 도메인 규칙으로 합친다. 기존이 없으면 백업 값을 그대로 정규화해서 쓴다. */
export function mergeCarRaw(key: string, existing: unknown, incoming: unknown): unknown | null {
  const inc = normalizeCarRaw(key, incoming)
  if (inc == null) return null
  if (!isObj(existing)) return inc
  if (key === CAR_PLAN_KEY) return mergePlan(normalizePlanState(existing), inc as CarPlanState).value
  if (key === CAR_PURCHASE_KEY) return mergePurchase(normalizePurchaseState(existing), inc as CarPurchaseState).value
  return null
}
