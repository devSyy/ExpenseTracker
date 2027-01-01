// 카드 소득공제 컴포저블 — 대시보드 거래·카드 명의자·가족 세무 정보·기준표를 묶어 근로자별 공제액을 낸다.
// 계산은 utils/cardDeduction.ts(순수 함수), 저장은 repositories/deductionRepository.ts.
// 설계: docs/카드_가족구분_소득공제_기능설계.md §4-4·§4-5·§6
//
// 카드 실적(useCards.usageStatus)과 다른 점
//  - 활성 멤버 필터를 쓰지 않는다: 공제는 가족 전체 거래를 근로자별로 나눠 계산한다(설계 §0).
//  - 금액은 카드 실적·대시보드와 같은 규칙: 지출로 집계되는 거래의 금액 크기(음수 = 지출, 차감 아님).
//    취소·환불은 환불 짝 맞춤(isExcluded)으로 결제·환불 양쪽이 함께 빠진다.
import { computed, ref } from 'vue'
import { useExpenses, isExcluded, flowKind } from '~/composables/useExpenses'
import { useFamily } from '~/composables/useFamily'
import { useTaxonomies } from '~/composables/useTaxonomies'
import { useCards } from '~/composables/useCards'
import { deductionRepo } from '~/repositories/deductionRepository'
import { prepaidRepo } from '~/repositories/prepaidRepository'
import { isLocalCurrencyTx } from '~/utils/localCurrency'
import type { Transaction } from '~/utils/types'
import {
  classifyTx, computeDeduction, merchantKey, resolveTaxProfiles, attributeEarner, projectUsage, emptyAmounts, taxSaving,
  type BucketAmounts, type Classified, type DedTx, type DeductionResult, type MonthUsage, type Projection, type TaxProfile
} from '~/utils/cardDeduction'
import { RATED_BUCKETS, rulesFor, type DeductionBucket, type RatedBucket } from '~/utils/deductionRules'
import { headroomOf, type Headroom } from '~/utils/deductionHeadroom'
import { adviseShift, type AdviceEarner, type ShiftAdvice } from '~/utils/deductionAdvice'

const state = deductionRepo.state
const { transactions } = useExpenses()

const thisYear = new Date().getFullYear()
const year = ref<number>(thisYear)

export interface DedRow {
  tx: Transaction
  /** 공제 계산에 쓰는 금액 (지출 크기) */
  amount: number
  /** 공제 계산 대상이 아니면 그 사유 (지출 제외·이체 등) */
  skipped: string | null
  cls: Classified | null
  /** 카드 명의자(없으면 거래 올린 사람, 그것도 없으면 기준 멤버) */
  ownerId: string | null
  /** 사용액이 합산되는 근로자 (없으면 귀속 없음) */
  earnerId: string | null
}

const yearOf = (t: Transaction): number => {
  const d = t.date instanceof Date ? t.date : new Date(t.date as unknown as string)
  return Number.isNaN(d.getTime()) ? Number(String(t.monthLabel ?? '').slice(0, 4)) : d.getFullYear()
}
const monthOf = (t: Transaction): number => {
  const m = Number(String(t.monthLabel ?? '').slice(5, 7))
  if (m >= 1 && m <= 12) return m
  const d = t.date instanceof Date ? t.date : new Date(t.date as unknown as string)
  return d.getMonth() + 1
}

const availableYears = computed<number[]>(() => {
  const set = new Set<number>([thisYear])
  for (const t of transactions.value) {
    const y = yearOf(t)
    if (Number.isFinite(y) && y > 2000) set.add(y)
  }
  return [...set].sort((a, b) => b - a)
})

const resolved = computed(() => rulesFor(year.value, state.value.rulesOverride as Record<number, never>))
const rules = computed(() => resolved.value.rules)

const profiles = computed<Map<string, TaxProfile>>(() => resolveTaxProfiles(useFamily().members.value))

/**
 * 결제수단 → 연결 카드 (첫 번째) — 카드 구분(하이브리드 여부) 판정용.
 * 명의(귀속)는 이걸 쓰지 않고 useCards.cardOfTx(올린 사람 범위까지 본다)를 쓴다.
 */
const cardByPayment = computed(() => {
  const map = new Map<string, ReturnType<typeof useCards>['state']['value']['cards'][number]>()
  for (const c of useCards().state.value.cards) for (const pm of c.linkedPaymentMethods ?? []) if (!map.has(pm)) map.set(pm, c)
  return map
})

const prepaidKindById = computed(() => new Map(prepaidRepo.state.value.map((a) => [a.id, a.kind as string])))

const rows = computed<DedRow[]>(() => {
  const tax = useTaxonomies()
  const fam = useFamily()
  const cards = useCards()
  // 소속 없는 거래의 귀속 대체값 — 주 멤버(업로드 대상)가 아니라 기준 멤버. 주 멤버를 고를 때마다 공제액이 옮겨 가면 안 된다.
  const base = fam.baseMemberId.value
  const ctx = {
    paymentKind: (pm: string) => tax.paymentKind(pm),
    cardTypeOf: (pm: string) => cardByPayment.value.get(pm)?.type,
    categoryMap: state.value.categoryMap,
    paymentMap: state.value.paymentMap,
    merchantMap: state.value.merchantMap
  }
  // 숨김(비활성) 카테고리 거래는 모든 화면에서 빠진다 — 공제도 같은 규칙 (useExpenses.filterContext)
  const hiddenCats = new Set(tax.categories.value.filter((c) => c.hidden).map((c) => c.name))
  const memberIds = new Set(fam.members.value.map((m) => m.id))
  const out: DedRow[] = []
  for (const t of transactions.value) {
    if (yearOf(t) !== year.value) continue
    let skipped: string | null = null
    if (hiddenCats.has(t.category)) skipped = '숨김 카테고리'
    else if (isExcluded(t)) skipped = t.refund || t.refundPair ? '환불(짝 맞춤)' : '지출 제외'
    else {
      const kind = flowKind(t)
      if (kind !== '지출') skipped = kind === null ? '이체·충전' : kind
    }
    // 결제수단 이름 + 올린 사람 범위로 찾는다 — 이름이 같은 남편·아내 계정을 나눈 카드는 각자 명의로 귀속 (useCards.cardOfTx)
    const card = cards.cardOfTx(t)
    // 연결 카드가 없으면 거래를 올린 사람 — 비었거나 삭제된 구성원이면 기준 멤버 (카드 명의자 resolveCardOwner와 같은 규칙)
    const uploader = t.memberId && memberIds.has(t.memberId) ? t.memberId : base
    const ownerId = card ? cards.ownerIdOf(card) : uploader
    const earnerId = attributeEarner(ownerId, profiles.value)
    if (skipped) { out.push({ tx: t, amount: 0, skipped, cls: null, ownerId, earnerId }); continue }
    const ded: DedTx = {
      id: t.id,
      date: t.date,
      description: t.description,
      note: t.note,
      amount: Math.abs(Number(t.amount) || 0),
      category: t.category,
      paymentMethod: t.paymentMethod,
      memberId: t.memberId,
      prepaidKind: isLocalCurrencyTx(t) ? (prepaidKindById.value.get(t.localCurrencyId!) ?? 'LOCAL_CURRENCY') : null,
      oneOff: t.oneOff
    }
    const cls = classifyTx(ded, ctx, state.value.overrides[t.id])
    out.push({ tx: t, amount: ded.amount, skipped: null, cls, ownerId, earnerId })
  }
  return out
})

export interface EarnerSummary {
  memberId: string
  name: string
  profile: TaxProfile
  actual: DeductionResult
  projected: DeductionResult | null
  projection: Projection | null
  saving: number
  projectedSaving: number | null
  /** 구성원별 기여 (이 근로자에게 합산된 사용자) */
  contributors: { memberId: string; amount: number }[]
  /** 월별 공제 대상 사용액 누적 (1~12월) */
  monthlyCumulative: number[]
  /** 거래가 있는 달 */
  monthsWithData: number[]
  /** 지금까지 구분별 사용액 (문화 상한·대중교통 되돌리기 전) — 맞벌이 비교에서 다시 계산할 때 */
  rawUsage: BucketAmounts
  cultureFallback: { credit: number; debit: number }
  transitFallback: { credit: number; debit: number }
  /** 연말 예상에 쓴 월평균 공제 대상 사용액 (예상이 없으면 0) */
  monthlyAvg: number
}

function isRated(b: DeductionBucket): b is RatedBucket {
  return (RATED_BUCKETS as readonly string[]).includes(b)
}

const earners = computed<EarnerSummary[]>(() => {
  const fam = useFamily()
  const result: EarnerSummary[] = []
  // 가족 전체 거래 중 마지막 달 — 연말 예상은 이 달 이후를 월평균으로 채운다 (빈 달 포함, E-2)
  let lastDataMonth = 0
  for (const r of rows.value) lastDataMonth = Math.max(lastDataMonth, monthOf(r.tx))
  for (const m of fam.members.value) {
    const profile = profiles.value.get(m.id)
    if (!profile?.isEarner) continue
    const usage = emptyAmounts()
    const cultureFallback = { credit: 0, debit: 0 }
    const transitFallback = { credit: 0, debit: 0 }
    const months = new Map<number, MonthUsage>()
    const contrib = new Map<string, number>()
    const monthsWithData = new Set<number>()
    for (const r of rows.value) {
      if (r.earnerId !== m.id) continue
      monthsWithData.add(monthOf(r.tx))
      if (!r.cls || !isRated(r.cls.bucket)) continue
      const b = r.cls.bucket
      usage[b] += r.amount
      if (b === 'culture') cultureFallback[r.cls.fallback ?? 'credit'] += r.amount
      if (b === 'transit') transitFallback[r.cls.fallback ?? 'credit'] += r.amount
      const mo = monthOf(r.tx)
      if (!months.has(mo)) months.set(mo, { month: mo, amounts: emptyAmounts(), regular: emptyAmounts() })
      const mu = months.get(mo)!
      mu.amounts[b] += r.amount
      if (!r.tx.oneOff) mu.regular[b] += r.amount
      if (r.ownerId) contrib.set(r.ownerId, (contrib.get(r.ownerId) ?? 0) + r.amount)
    }
    const actual = computeDeduction(usage, profile.salary, rules.value, profile.childCount, cultureFallback, transitFallback)
    const monthList = [...months.values()]
    const projection = projectUsage(monthList, year.value, new Date(), lastDataMonth)
    const projected = projection && projection.remainingMonths > 0
      ? computeDeduction(projection.usage, profile.salary, rules.value, profile.childCount, cultureFallback, transitFallback)
      : null
    const monthlyCumulative: number[] = []
    let run = 0
    for (let i = 1; i <= 12; i++) {
      const mu = months.get(i)
      if (mu) run += RATED_BUCKETS.reduce((n, b) => n + mu.amounts[b], 0)
      monthlyCumulative.push(run)
    }
    result.push({
      memberId: m.id,
      name: m.name,
      profile,
      actual,
      projected,
      projection,
      saving: taxSaving(actual.deduction, profile.marginalRatePct),
      projectedSaving: projected ? taxSaving(projected.deduction, profile.marginalRatePct) : null,
      contributors: [...contrib.entries()].map(([memberId, amount]) => ({ memberId, amount })).sort((a, b) => b.amount - a.amount),
      monthlyCumulative,
      monthsWithData: [...monthsWithData].sort((a, b) => a - b),
      rawUsage: usage,
      cultureFallback,
      transitFallback,
      monthlyAvg: projection && projection.remainingMonths > 0
        ? RATED_BUCKETS.reduce((n, b) => n + projection.usage[b] - usage[b], 0) / projection.remainingMonths
        : 0
    })
  }
  return result
})

/**
 * 근로자 한 명의 그 달까지 누계 공제 결과 — 월 마감 리포트용. 선택 연도(year) 거래만 본다.
 * 계산 규칙은 earners와 같다(문화·대중교통 원래 결제수단 구분 함께).
 */
function deductionThrough(memberId: string, month: number): DeductionResult | null {
  const profile = profiles.value.get(memberId)
  if (!profile?.isEarner) return null
  const usage = emptyAmounts()
  const cultureFallback = { credit: 0, debit: 0 }
  const transitFallback = { credit: 0, debit: 0 }
  for (const r of rows.value) {
    if (r.earnerId !== memberId || !r.cls || !isRated(r.cls.bucket) || monthOf(r.tx) > month) continue
    const b = r.cls.bucket
    usage[b] += r.amount
    if (b === 'culture') cultureFallback[r.cls.fallback ?? 'credit'] += r.amount
    if (b === 'transit') transitFallback[r.cls.fallback ?? 'credit'] += r.amount
  }
  return computeDeduction(usage, profile.salary, rules.value, profile.childCount, cultureFallback, transitFallback)
}

/** 귀속 근로자가 없는 공제 대상 사용액 (공제 받는 사람 미지정 등) */
const unattributed = computed(() => {
  let amount = 0
  const members = new Set<string>()
  for (const r of rows.value) {
    if (r.earnerId || !r.cls || !isRated(r.cls.bucket)) continue
    amount += r.amount
    if (r.ownerId) members.add(r.ownerId)
  }
  return { amount, memberIds: [...members] }
})

const dismissed = computed(() => new Set(state.value.dismissedReview))
/** 확인 필요 — 애매한 자동 판정 중 아직 확인하지 않은 것 */
const reviewRows = computed(() => rows.value.filter((r) => r.cls?.review && !dismissed.value.has(r.tx.id) && !(r.tx.id in state.value.overrides)))

function setOverride(txId: string, bucket: DeductionBucket | null) {
  const next = { ...state.value.overrides }
  if (bucket === null) delete next[txId]
  else next[txId] = bucket
  state.value = { ...state.value, overrides: next }
}
/** 여러 거래를 한 번에 지정 — 묶음 처리용 (저장 한 번) */
function setOverrides(txIds: readonly string[], bucket: DeductionBucket | null) {
  const next = { ...state.value.overrides }
  for (const id of txIds) {
    if (bucket === null) delete next[id]
    else next[id] = bucket
  }
  state.value = { ...state.value, overrides: next }
}
function dismissReview(txIds: readonly string[]) {
  const set = new Set(state.value.dismissedReview)
  for (const id of txIds) set.add(id)
  state.value = { ...state.value, dismissedReview: [...set] }
}
function setCategoryMap(category: string, bucket: DeductionBucket | 'default') {
  const next = { ...state.value.categoryMap }
  if (bucket === 'default') delete next[category]
  else next[category] = bucket
  state.value = { ...state.value, categoryMap: next }
}
function setPaymentMap(pm: string, bucket: DeductionBucket | 'default') {
  const next = { ...state.value.paymentMap }
  if (bucket === 'default') delete next[pm]
  else next[pm] = bucket
  state.value = { ...state.value, paymentMap: next }
}

/** 올해 거래가 있는 결제수단별 사용액·자동 구분 — 결제수단 매핑 화면과 '구분 미정' 안내용 */
/** 결제수단 구분이 카드(신용·체크)이고 연결 카드 type이 하이브리드 — classifyTx와 같은 조건 */
function isHybridPayment(pm: string, kind: string): boolean {
  return (kind === '신용카드' || kind === '체크카드') && cardByPayment.value.get(pm)?.type === '하이브리드'
}

const paymentUsage = computed(() => {
  const tax = useTaxonomies()
  const map = new Map<string, { pm: string; kind: string; hybrid: boolean; amount: number; count: number; mapped: DeductionBucket | null }>()
  for (const r of rows.value) {
    if (r.skipped || !r.cls) continue
    const pm = r.tx.paymentMethod
    if (!map.has(pm)) map.set(pm, { pm, kind: tax.paymentKind(pm), hybrid: isHybridPayment(pm, tax.paymentKind(pm)), amount: 0, count: 0, mapped: (state.value.paymentMap[pm] && state.value.paymentMap[pm] !== 'default' ? state.value.paymentMap[pm] : null) as DeductionBucket | null })
    const e = map.get(pm)!
    e.amount += r.amount
    e.count++
  }
  return [...map.values()].sort((a, b) => b.amount - a.amount)
})
/**
 * 공제 구분을 사람이 한 번 정해야 하는 결제수단 (아직 매핑 안 함)
 *  - 구분 '기타'(간편결제·페이 등): 사용액이 공제 계산에서 빠져 있다
 *  - 하이브리드 카드: 결제수단 구분(신용/체크)대로 잠정 계산 중 — 거래마다 묻지 않고 여기서 한 번 정한다
 */
const unmappedPayments = computed(() => paymentUsage.value.filter((p) => (p.kind === '기타' || p.hybrid) && !p.mapped))

/**
 * 가맹점 규칙 저장 — 거래 내용(가맹점)마다 하나. bucket null이면 규칙 삭제.
 * 저장 뒤에도 규칙이 적용되지 않는 거래(카드 결제가 아니거나 선불 제외)는 고른 구분이 그대로 보이도록 거래별 지정을 함께 남긴다.
 */
function setMerchantRules(descriptions: readonly string[], bucket: DeductionBucket | null, txIds: readonly string[] = []) {
  const next = { ...state.value.merchantMap }
  for (const desc of descriptions) {
    const k = merchantKey(desc)
    if (!k) continue
    if (bucket === null) delete next[k]
    else next[k] = bucket
  }
  // 규칙이 거래별 지정보다 뒤에 오므로, 같은 가맹점의 기존 거래별 지정은 지워야 규칙이 보인다
  const keys = new Set(descriptions.map(merchantKey))
  const overrides = { ...state.value.overrides }
  if (bucket !== null) for (const r of rows.value) if (keys.has(merchantKey(r.tx.description))) delete overrides[r.tx.id]
  state.value = { ...state.value, merchantMap: next, overrides }
  if (bucket === null) return
  const ids = new Set(txIds)
  const stuck = rows.value.filter((r) => ids.has(r.tx.id) && r.cls && r.cls.source !== 'merchant' && r.cls.bucket !== bucket).map((r) => r.tx.id)
  if (stuck.length) setOverrides(stuck, bucket)
}

/** 가맹점 규칙 목록 — 선택한 연도에 이 규칙이 적용된 거래 수·금액 */
const merchantRules = computed(() => {
  const usage = new Map<string, { count: number; amount: number; sample: string }>()
  for (const r of rows.value) {
    if (r.cls?.source !== 'merchant') continue
    const k = merchantKey(r.tx.description)
    const u = usage.get(k) ?? { count: 0, amount: 0, sample: r.tx.description }
    u.count++
    u.amount += r.amount
    usage.set(k, u)
  }
  return Object.entries(state.value.merchantMap).map(([key, bucket]) => ({
    key, bucket, label: usage.get(key)?.sample ?? key, count: usage.get(key)?.count ?? 0, amount: usage.get(key)?.amount ?? 0
  }))
})

// ── 공제 여유·초과와 다른 근로자 카드 추천 (보고서 docs/구성원별_공제한도_초과추천_분석보고서_2026-11-15.md) ──

export interface EarnerLimits {
  /** 현재까지 기준 */
  actual: Headroom
  /** 연말 예상 기준 (예상이 없으면 null) */
  projected: Headroom | null
}

/** 근로자별 공제 기준금액·한도 도달 사용액·최대 공제액·초과분 */
const limits = computed<Map<string, EarnerLimits>>(() => {
  const out = new Map<string, EarnerLimits>()
  for (const e of earners.value) {
    const base = { salary: e.profile.salary, childCount: e.profile.childCount, cultureFallback: e.cultureFallback, transitFallback: e.transitFallback }
    out.set(e.memberId, {
      actual: headroomOf({ ...base, usage: e.rawUsage }, rules.value, e.actual),
      projected: e.projected && e.projection ? headroomOf({ ...base, usage: e.projection.usage }, rules.value, e.projected) : null
    })
  }
  return out
})

/**
 * 남은 기간 지출을 다른 근로자 카드로 옮기라는 추천 — 올해, 연말 예상이 있고 남은 개월이 있을 때만.
 * 지난해는 이미 끝나 옮길 지출이 없다.
 */
const advice = computed<ShiftAdvice[]>(() => {
  if (year.value !== new Date().getFullYear()) return []
  const list: AdviceEarner[] = []
  for (const e of earners.value) {
    if (!e.projection || e.projection.remainingMonths <= 0) continue
    list.push({
      id: e.memberId,
      name: e.name,
      salary: e.profile.salary,
      childCount: e.profile.childCount,
      marginalRatePct: e.profile.marginalRatePct,
      projectedUsage: e.projection.usage,
      remaining: e.monthlyAvg * e.projection.remainingMonths,
      cultureFallback: e.cultureFallback,
      transitFallback: e.transitFallback
    })
  }
  return adviseShift(list, rules.value)
})

function setRulesOverride(y: number, patch: Record<string, unknown> | null) {
  const next = { ...state.value.rulesOverride }
  if (patch === null) delete next[String(y)]
  else next[String(y)] = { ...(next[String(y)] ?? {}), ...patch }
  state.value = { ...state.value, rulesOverride: next }
}

export function useCardDeduction() {
  return {
    state,
    year,
    availableYears,
    rules,
    rulesFallbackFrom: computed(() => resolved.value.fallbackFrom),
    profiles,
    rows,
    earners,
    unattributed,
    reviewRows,
    setOverride,
    setOverrides,
    dismissReview,
    setCategoryMap,
    setPaymentMap,
    paymentUsage,
    unmappedPayments,
    setRulesOverride,
    setMerchantRules,
    merchantRules,
    deductionThrough,
    limits,
    advice
  }
}
