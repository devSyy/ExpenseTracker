<script setup lang="ts">
import { formatDate, formatGrouped } from '~/utils/format'
// 카드 관리 페이지: 보유 카드 리스트, 사용금액 차트, 혜택 단계·달성률.
// 사용금액은 대시보드 거래(useExpenses)에 연결된 paymentMethod 합계로 자동 계산된다.
import { computed, reactive, ref, watch } from 'vue'
import { Bar } from 'vue-chartjs'
import '~/utils/chartSetup'
import { useCards, type CardItem, type CardBenefitTier } from '~/composables/useCards'
import { PAYMENT_KINDS, PAYMENT_KIND_COLORS, type PaymentKind } from '~/utils/types'
import { withBackupHint } from '~/utils/backupHint'
import { onTxRow, openDashboardCard, TX_ROW_ATTRS } from '~/composables/useOpenTx'
import { isYearPeriod } from '~/utils/cardLink'
import { useCardDeduction } from '~/composables/useCardDeduction'
import { attributeEarner } from '~/utils/cardDeduction'
import { adviceMessage, type ShiftAdvice } from '~/utils/deductionAdvice'
import { useTableSort } from '~/composables/useTableSort'
import { sortRows } from '~/utils/tableSort'
import { useFamily, type FamilyMember } from '~/composables/useFamily'

useHead({ title: '카드 관리 · 가계부' })

// ── 가족 구성원(명의자) ──
// 명의자 선택은 구성원이 2명 이상일 때만 보인다. 1명이면 지금처럼 그 사람(주 멤버)으로 저장된다.
const fam = useFamily()
const showOwner = computed(() => fam.members.value.length > 1)
function memberById(id: string | null | undefined): FamilyMember | undefined {
  return id ? fam.members.value.find((m) => m.id === id) : undefined
}

const {
  state,
  period,
  periodLabel,
  availablePeriods,
  availableYears,
  availablePaymentMethods,
  cardCount: _all_cardCount,
  linkedCardCount: _all_linkedCardCount,
  totalSpending: _all_totalSpending,
  totalBenefitTiers: _all_totalBenefitTiers,
  achievedTiers: _all_achievedTiers,
  achievedValue: _all_achievedValue,
  cardDetails,
  DORMANT_MONTHS,
  usageOf,
  linkConflictOf,
  clearUploaderScope,
  ownerIssues,
  unlinkedPaymentMethods,
  brokenLinksOf,
  suggestLinksFor,
  linkPayment,
  addCard,
  updateCard,
  removeCard,
  addBenefit,
  updateBenefit,
  removeBenefit,
  autoGenerateFromDashboard,
  sampleCards,
  removeSampleCards,
  setBaseDate
} = useCards()

// ── 페이지 탭: 카드 | 소득공제 — ?tab=deduction&view=review|rules|dual 로 링크 가능 ──
type PageTab = 'cards' | 'deduction'
type DeductionView = 'summary' | 'review' | 'rules' | 'dual'
const PAGE_TABS: { value: PageTab; label: string }[] = [
  { value: 'cards', label: '카드' },
  { value: 'deduction', label: '소득공제' }
]
const route = useRoute()
const router = useRouter()
const pageTab = computed<PageTab>({
  get: () => (route.query.tab === 'deduction' ? 'deduction' : 'cards'),
  set: (v) => { router.replace({ query: { ...route.query, tab: v === 'cards' ? undefined : v, view: undefined } }) }
})
const deductionView = computed<DeductionView>({
  get: () => (route.query.view === 'review' || route.query.view === 'rules' || route.query.view === 'dual' ? route.query.view : 'summary'),
  set: (v) => { router.replace({ query: { ...route.query, tab: 'deduction', view: v === 'summary' ? undefined : v } }) }
})

// ── 토스트 ──
const toast = ref<{ kind: 'ok' | 'err'; text: string } | null>(null)
let toastTimer: number | undefined
function notify(kind: 'ok' | 'err', text: string) {
  toast.value = { kind, text }
  if (toastTimer) window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => (toast.value = null), 3600) as unknown as number
}

// ── 카드 추가/편집 ──
const adding = ref(false)
const newCardDraft = reactive<Omit<CardItem, 'id'>>({
  name: '', issuer: '', type: '신용카드', number: '',
  color: '#3b82f6', monthlySpending: 0, benefits: [], note: '',
  linkedPaymentMethods: []
})
const TYPE_OPTIONS = ['신용카드', '체크카드', '계좌', '하이브리드', '기타']
const ISSUER_OPTIONS = ['신한카드', 'KB국민카드', '삼성카드', '현대카드', '롯데카드', '하나카드', 'NH농협카드', 'BC카드', '우리카드', '카카오뱅크', '토스뱅크']
const COLOR_PRESETS = ['#0046ff', '#1428a0', '#ffbc00', '#e60012', '#22c55e', '#0ea5e9', '#8b5cf6', '#f97316', '#0f172a']

function resetAddDraft() {
  Object.assign(newCardDraft, {
    name: '', issuer: '', type: '신용카드', number: '',
    color: '#3b82f6', monthlySpending: 0, benefits: [], note: '',
    linkedPaymentMethods: [], memberId: undefined
  })
}
/** 카드 추가를 열 때 명의자 기본값: 구성원 필터가 한 명이면 그 사람, 아니면 주 멤버 */
function openAdd() {
  resetAddDraft()
  newCardDraft.memberId = (memberFilter.value !== 'all' ? memberFilter.value : fam.primaryMemberId.value) ?? undefined
  adding.value = true
}

function onAddCard() {
  if (!newCardDraft.name || !newCardDraft.issuer) {
    notify('err', '카드 이름과 카드사를 입력하세요'); return
  }
  addCard({ ...newCardDraft, benefits: [] })
  resetAddDraft()
  adding.value = false
  notify('ok', withBackupHint('카드가 추가되었습니다'))
}

function toggleNewLink(pm: string) {
  const list = newCardDraft.linkedPaymentMethods ?? []
  newCardDraft.linkedPaymentMethods = list.includes(pm)
    ? list.filter((x) => x !== pm)
    : [...list, pm]
}

const editingCardId = ref<string | null>(null)
const editCardDraft = reactive<CardItem>({
  id: '', name: '', issuer: '', type: '신용카드', number: '',
  color: '#3b82f6', monthlySpending: 0, benefits: [], note: '',
  linkedPaymentMethods: []
})
function startEditCard(card: CardItem, ownerId: string | null) {
  editingCardId.value = card.id
  Object.assign(editCardDraft, card, {
    linkedPaymentMethods: (card.linkedPaymentMethods ?? []).slice(),
    // 삭제된 구성원을 가리키던 카드는 지금 계산에 쓰는 명의자(가족 관리의 기준 멤버)로 채워 둔다
    memberId: ownerId ?? undefined
  })
}
function cancelEditCard() { editingCardId.value = null }
function commitEditCard() {
  if (!editingCardId.value) return
  const before = state.value.cards.find((c) => c.id === editingCardId.value)
  // 편집에서 명의자를 바꿨으면 사용자가 확인한 것으로 본다 ('거래와 다름' 경고 해제)
  const ownerChanged = !!editCardDraft.memberId && editCardDraft.memberId !== before?.memberId
  updateCard(editingCardId.value, {
    name: editCardDraft.name, issuer: editCardDraft.issuer, type: editCardDraft.type,
    number: editCardDraft.number, color: editCardDraft.color,
    monthlySpending: Number(editCardDraft.monthlySpending) || 0,
    note: editCardDraft.note,
    linkedPaymentMethods: editCardDraft.linkedPaymentMethods ?? [],
    ...(editCardDraft.memberId ? { memberId: editCardDraft.memberId } : {}),
    ...(ownerChanged ? { ownerConfirmed: true } : {})
  })
  editingCardId.value = null
  notify('ok', withBackupHint('카드가 수정되었습니다'))
}
function toggleEditLink(pm: string) {
  const list = editCardDraft.linkedPaymentMethods ?? []
  editCardDraft.linkedPaymentMethods = list.includes(pm)
    ? list.filter((x) => x !== pm)
    : [...list, pm]
}
function onRemoveCard(id: string) {
  if (!window.confirm('이 카드와 모든 혜택 정보를 삭제할까요?')) return
  if (removeCard(id)) notify('ok', withBackupHint('카드가 삭제되었습니다'))
}

function onAutoGenerate() {
  if (availablePaymentMethods.value.length === 0) {
    notify('err', '대시보드에 거래 데이터가 없습니다. 먼저 엑셀을 업로드하세요.'); return
  }
  const r = autoGenerateFromDashboard()
  const samples = r.removedSamples > 0 ? ` · 예시 카드 ${r.removedSamples}장 삭제` : ''
  if (r.added > 0) {
    notify('ok', withBackupHint(`${r.added}개 카드가 자동 생성되었습니다${r.skipped > 0 ? ` · ${r.skipped}개는 이미 연결됨` : ''}${samples}`))
  } else if (r.removedSamples > 0) {
    notify('ok', withBackupHint(`이미 모든 결제수단(${r.skipped}개)이 카드에 연결되어 있습니다${samples}`))
  } else {
    notify('ok', `이미 모든 결제수단(${r.skipped}개)이 카드에 연결되어 있습니다`)
  }
}

// ── 구성원별 공제 한도·초과와 다른 근로자 카드 추천 (보고서 docs/구성원별_공제한도_초과추천_분석보고서_2026-11-15.md) ──
// 공제는 카드 페이지 기간과 무관하게 연간·근로자 기준·가족 전체로 계산한다(useCardDeduction).
const ded = useCardDeduction()
const manText = (n: number) => `${Math.round(n / 10_000).toLocaleString('ko-KR')}만`
type MemberDeduction =
  | { kind: 'earner'; noSalary: boolean; usage: number; threshold: number; reach: number; maxDeduction: number; excess: number; projectedExcess: number; status: string }
  | { kind: 'dependent'; earnerName: string }
  | null
/** 구성원별 합계 카드 아래 공제 줄 — 근로자면 한도·초과, 소득 없는 가족이면 합산 대상 */
function memberDeduction(memberId: string): MemberDeduction {
  const p = ded.profiles.value.get(memberId)
  if (!p) return null
  if (!p.isEarner) {
    return p.dependentOf ? { kind: 'dependent', earnerName: memberById(p.dependentOf)?.name ?? '' } : null
  }
  const e = ded.earners.value.find((x) => x.memberId === memberId)
  const l = ded.limits.value.get(memberId)
  if (!e || !l) return null
  const r = e.actual
  const status = r.status === 'noSalary' ? '' : l.actual.excess > 0 ? '초과' : r.base >= r.baseLimit ? '한도 도달' : r.status === 'belowThreshold' ? '기준 전' : '공제 중'
  return {
    kind: 'earner', noSalary: r.status === 'noSalary', usage: l.actual.totalUsage, threshold: l.actual.threshold,
    reach: l.actual.reachUsage, maxDeduction: l.actual.maxDeduction, excess: l.actual.excess,
    projectedExcess: l.projected?.excess ?? 0, status
  }
}

/**
 * 추천 받는 사람에게 공제가 붙는 카드 — 명의자(또는 그 공제 받는 사람)가 그 근로자, 예시·미사용 추정 제외. 체크카드 우선 여부.
 * 신용·체크카드만: 간편결제처럼 공제 구분이 정해지지 않은 결제수단은 공제 계산에서 빠지므로 추천하면 안 된다(실데이터에서 발견).
 */
function cardsForEarner(earnerId: string, preferDebit: boolean): string[] {
  const unmapped = new Set(ded.unmappedPayments.value.map((p) => p.pm))
  const list = cardDetails.value.filter((d) =>
    d.linked && !d.sample && !d.dormancy?.dormant &&
    (d.kind === '신용카드' || d.kind === '체크카드') &&
    (d.card.linkedPaymentMethods ?? []).some((pm) => !unmapped.has(pm)) &&
    attributeEarner(d.ownerId, ded.profiles.value) === earnerId)
  const rank = (d: (typeof list)[number]) => (preferDebit ? (d.kind === '체크카드' ? 0 : 1) : (d.kind === '신용카드' ? 0 : 1))
  return list.slice().sort((a, b) => rank(a) - rank(b) || b.spending - a.spending).map((d) => d.card.name)
}

// 추천 안내 줄 닫기 — 이 기기에서만, 같은 해·같은 방향 추천은 다시 띄우지 않는다
const ADVICE_DISMISS_KEY = 'cards:deduction-advice-dismissed:v1'
const dismissedAdvice = ref<string[]>([])
try { dismissedAdvice.value = JSON.parse(localStorage.getItem(ADVICE_DISMISS_KEY) ?? '[]') } catch { /* 저장소를 못 써도 안내는 동작 */ }
const adviceKey = (a: ShiftAdvice) => `${ded.year.value}:${a.fromId}>${a.toId}`
const visibleAdvice = computed(() => ded.advice.value.filter((a) => !dismissedAdvice.value.includes(adviceKey(a))))
function dismissAdvice(a: ShiftAdvice) {
  dismissedAdvice.value = [...dismissedAdvice.value, adviceKey(a)]
  try { localStorage.setItem(ADVICE_DISMISS_KEY, JSON.stringify(dismissedAdvice.value)) } catch { /* 저장 못 해도 이번 화면에선 닫힘 */ }
}
const adviceLine = (a: ShiftAdvice) => adviceMessage(a, (id) => memberById(id)?.name ?? '다른 가족', cardsForEarner(a.toId, a.preferDebit))
/** 추천 받는 사람이 사이드바에서 꺼져 있어 카드가 안 보이는지 */
const adviceTargetHidden = (a: ShiftAdvice) => !fam.isMemberActive(a.toId)
function openDual() {
  router.replace({ query: { ...route.query, tab: 'deduction', view: 'dual' } })
}

/** 예시 카드(처음 실행 시 들어간 기본 카드)를 모두 지운다 */
function onRemoveSamples() {
  const n = sampleCards.value.length
  if (n === 0) return
  if (!window.confirm(`예시 카드 ${n}장(${sampleCards.value.map((c) => c.name).join(', ')})을 삭제할까요?`)) return
  const removed = removeSampleCards()
  if (removed > 0) notify('ok', withBackupHint(`예시 카드 ${removed}장을 삭제했습니다`))
}

// ── 혜택 추가 (선택된 카드별) ──
const benefitDrafts = reactive<Record<string, { threshold: number; benefit: string; benefitValue: number }>>({})
function getBenefitDraft(cardId: string) {
  if (!benefitDrafts[cardId]) {
    benefitDrafts[cardId] = { threshold: 0, benefit: '', benefitValue: 0 }
  }
  return benefitDrafts[cardId]
}
function onAddBenefit(cardId: string) {
  const d = getBenefitDraft(cardId)
  const t = Number(d.threshold)
  if (!Number.isFinite(t) || t <= 0) { notify('err', '조건 금액을 입력하세요'); return }
  if (!d.benefit.trim()) { notify('err', '혜택 내용을 입력하세요'); return }
  addBenefit(cardId, { threshold: t, benefit: d.benefit.trim(), benefitValue: Number(d.benefitValue) || undefined })
  benefitDrafts[cardId] = { threshold: 0, benefit: '', benefitValue: 0 }
  notify('ok', withBackupHint('혜택이 추가되었습니다'))
}
function onRemoveBenefit(cardId: string, idx: number) {
  if (!window.confirm('이 혜택을 삭제할까요?')) return
  removeBenefit(cardId, idx)
}

// 인라인 혜택 편집
const editingBenefit = ref<{ cardId: string; idx: number } | null>(null)
const editBenefitDraft = reactive<CardBenefitTier>({ threshold: 0, benefit: '', benefitValue: 0 })
function startEditBenefit(cardId: string, idx: number, tier: CardBenefitTier) {
  editingBenefit.value = { cardId, idx }
  editBenefitDraft.threshold = tier.threshold
  editBenefitDraft.benefit = tier.benefit
  editBenefitDraft.benefitValue = tier.benefitValue ?? 0
}
function cancelEditBenefit() { editingBenefit.value = null }
function commitEditBenefit() {
  if (!editingBenefit.value) return
  const { cardId, idx } = editingBenefit.value
  updateBenefit(cardId, idx, {
    threshold: Number(editBenefitDraft.threshold) || 0,
    benefit: editBenefitDraft.benefit.trim(),
    benefitValue: Number(editBenefitDraft.benefitValue) || undefined
  })
  editingBenefit.value = null
  notify('ok', withBackupHint('혜택이 수정되었습니다'))
}

// ── 정렬 (사용금액 기준) ──
type SortKey = 'default' | 'spend-desc' | 'spend-asc' | 'name' | 'member'
const SORT_OPTIONS = computed<{ value: SortKey; label: string }[]>(() => [
  { value: 'default', label: '등록순' },
  { value: 'spend-desc', label: '사용금액 많은순' },
  { value: 'spend-asc', label: '사용금액 적은순' },
  { value: 'name', label: '이름순' },
  ...(showOwner.value ? [{ value: 'member' as SortKey, label: '구성원별' }] : [])
])
const sortKey = ref<SortKey>('spend-desc')
// 구성원이 1명이 되면 '구성원별' 선택지가 사라지므로 기본 정렬로 되돌린다
watch(showOwner, (on) => { if (!on && sortKey.value === 'member') sortKey.value = 'spend-desc' })

// ── 구성원 필터 (카드 페이지 안에서만 — 전역 활성 멤버 설정은 바꾸지 않는다) ──
// 후보는 전역 활성 멤버. 고른 구성원이 비활성이 되면 '전체'로 돌아간다.
const MEMBER_FILTER_KEY = 'cards:memberFilter'
function loadMemberFilter(): string {
  try { return localStorage.getItem(MEMBER_FILTER_KEY) || 'all' } catch { return 'all' }
}
const memberFilterRaw = ref<string>(import.meta.client ? loadMemberFilter() : 'all')
const memberFilter = computed<string>({
  get: () => (memberFilterRaw.value !== 'all' && fam.activeMembers.value.some((m) => m.id === memberFilterRaw.value) ? memberFilterRaw.value : 'all'),
  set: (v) => {
    memberFilterRaw.value = v
    try { localStorage.setItem(MEMBER_FILTER_KEY, v) } catch { /* 저장 못 해도 화면은 동작 */ }
  }
})
const showMemberFilter = computed(() => fam.activeMembers.value.length > 1)
const memberDetails = computed(() =>
  memberFilter.value === 'all' ? cardDetails.value : cardDetails.value.filter((d) => d.ownerId === memberFilter.value)
)
const memberChips = computed(() =>
  fam.activeMembers.value.map((m) => ({ member: m, count: cardDetails.value.filter((d) => d.ownerId === m.id).length }))
)

// ── 구분 필터 (기본: 전체) ──
// 구분·색상은 설정 > 결제수단에서 지정한 값을 따른다 (결제수단이 연결된 카드 기준).
type KindFilter = 'all' | PaymentKind
const kindFilter = ref<KindFilter>('all')
const kindCounts = computed<Record<KindFilter, number>>(() => {
  const c: Record<KindFilter, number> = { all: memberDetails.value.length, 신용카드: 0, 체크카드: 0, 계좌: 0, 기타: 0 }
  for (const d of memberDetails.value) c[d.group]++
  return c
})
const kindDetails = computed(() =>
  kindFilter.value === 'all' ? memberDetails.value : memberDetails.value.filter((d) => d.group === kindFilter.value)
)

// ── 미사용 추정 (최근 N개월 사용 이력 없음, utils/cardDormancy.ts) — 칩을 누르면 그 카드만 ──
const dormantOnly = ref(false)
const dormantCount = computed(() => kindDetails.value.filter((d) => d.dormancy?.dormant).length)
const filteredDetails = computed(() =>
  dormantOnly.value && dormantCount.value > 0 ? kindDetails.value.filter((d) => d.dormancy?.dormant) : kindDetails.value
)
/** 미사용 추정 표시의 설명 — 무엇을 기준으로 판단했는지 */
function dormantTitle(d: { dormancy: { lastUsedAt: Date | null; refDate: Date | null } | null }): string {
  const x = d.dormancy
  if (!x) return ''
  const ref = x.refDate ? fmtDate(x.refDate) : '-'
  return x.lastUsedAt
    ? `마지막 사용 ${fmtDate(x.lastUsedAt)} · 기준일 ${ref}(이 카드 거래를 올린 가족의 마지막 거래일) 전 ${DORMANT_MONTHS}개월 동안 사용 이력이 없어요`
    : `연결된 결제수단의 거래가 한 건도 없어요 · 기준일 ${ref}(가족의 마지막 거래일)`
}

/** 구성원별 합계 — 구성원 필터가 '전체'일 때만 (구분 필터는 반영) */
const memberTotals = computed(() => {
  if (!showMemberFilter.value || memberFilter.value !== 'all') return []
  const total = countedDetails.value.reduce((n, d) => n + d.spending, 0)
  return fam.activeMembers.value.map((m) => {
    const mine = countedDetails.value.filter((d) => d.ownerId === m.id)
    const spending = mine.reduce((n, d) => n + d.spending, 0)
    return { member: m, cards: mine.length, spending, ratio: total > 0 ? spending / total : 0 }
  })
})
/** 구성원별 합계 정렬 — 가족 페이지 순서 / 사용금액 많은순 */
const memberTotalsSort = ref<'member' | 'spend'>('member')
const sortedMemberTotals = computed(() =>
  memberTotalsSort.value === 'spend' ? sortRows(memberTotals.value, (t) => t.spending, 'desc') : memberTotals.value
)
const kindChips = computed(() => [
  { value: 'all' as KindFilter, label: '전체', color: '#0f172a' },
  ...PAYMENT_KINDS.map((k) => ({ value: k as KindFilter, label: k as string, color: PAYMENT_KIND_COLORS[k] }))
])

// ── 상단 요약: 필터에 맞춰 다시 계산 (전체일 때는 composable 합계와 동일) ──
// 예시 카드(처음 실행 시 들어간 기본 카드)는 실제 거래가 아닌 예시 금액이라 합계·구성원별 합계에서 뺀다
const countedDetails = computed(() => filteredDetails.value.filter((d) => !d.sample))
const cardCount = computed(() => countedDetails.value.length)
const linkedCardCount = computed(() => countedDetails.value.filter((d) => d.linked).length)
const totalSpending = computed(() => countedDetails.value.reduce((n, d) => n + d.spending, 0))
const totalBenefitTiers = computed(() => countedDetails.value.reduce((n, d) => n + d.achievements.length, 0))
const achievedTiers = computed(() =>
  countedDetails.value.reduce((n, d) => n + d.achievements.filter((a) => a.achieved).length, 0)
)
const achievedValue = computed(() =>
  countedDetails.value.reduce((n, d) =>
    n + d.achievements.reduce((m, a) => m + (a.achieved ? Number(a.tier.benefitValue) || 0 : 0), 0), 0)
)

const sortedDetails = computed(() => {
  const list = filteredDetails.value.slice() // 원본 순서(등록순)는 건드리지 않는다
  switch (sortKey.value) {
    case 'spend-desc': return list.sort((a, b) => b.spending - a.spending || a.card.name.localeCompare(b.card.name, 'ko'))
    case 'spend-asc': return list.sort((a, b) => a.spending - b.spending || a.card.name.localeCompare(b.card.name, 'ko'))
    case 'name': return list.sort((a, b) => a.card.name.localeCompare(b.card.name, 'ko'))
    case 'member': {
      // 가족 페이지의 구성원 순서 → 같은 구성원 안에서는 사용금액 많은순
      const order = new Map(fam.members.value.map((m, i) => [m.id, i]))
      const rank = (id: string | null) => (id != null && order.has(id) ? order.get(id)! : 999)
      return list.sort((a, b) => rank(a.ownerId) - rank(b.ownerId) || b.spending - a.spending)
    }
    default: return list
  }
})

// ── 혜택 달성 현황 정렬 (기본: 보유 카드 정렬을 따름) ──
type BenefitSort = 'grid' | 'ratio' | 'next' | 'value' | 'name'
const BENEFIT_SORTS: { value: BenefitSort; label: string }[] = [
  { value: 'grid', label: '보유 카드 정렬 따름' },
  { value: 'ratio', label: '달성률 높은순' },
  { value: 'next', label: '다음 혜택까지 적게 남은순' },
  { value: 'value', label: '달성 혜택 가치 큰순' },
  { value: 'name', label: '이름순' }
]
const benefitSort = ref<BenefitSort>('grid')
const achievedValueOf = (d: (typeof sortedDetails.value)[number]) =>
  d.achievements.reduce((n, a) => n + (a.achieved && Number.isFinite(a.tier.benefitValue) ? Number(a.tier.benefitValue) || 0 : 0), 0)
const benefitDetails = computed(() => {
  const list = sortedDetails.value
  switch (benefitSort.value) {
    case 'ratio': return sortRows(list, (d) => d.achievedRatio, 'desc')
    // 다음 단계가 없는(모두 달성·혜택 없음) 카드는 맨 아래
    case 'next': return sortRows(list, (d) => (d.nextTier ? d.remainingToNext : null), 'asc')
    case 'value': return sortRows(list, achievedValueOf, 'desc')
    case 'name': return sortRows(list, (d) => d.card.name, 'asc')
    default: return list
  }
})

// ── 카드별 사용금액 차트 정렬 ──
type ChartSort = 'spend-desc' | 'spend-asc' | 'name' | 'grid'
const CHART_SORTS: { value: ChartSort; label: string }[] = [
  { value: 'spend-desc', label: '사용금액 많은순' },
  { value: 'spend-asc', label: '사용금액 적은순' },
  { value: 'name', label: '이름순' },
  { value: 'grid', label: '보유 카드 정렬 따름' }
]
const chartSort = ref<ChartSort>('spend-desc')

// ── 사용내역 (선택한 카드) ──
const selectedId = ref<string | null>(null)
const selected = computed(() => {
  const list = filteredDetails.value
  return list.find((d) => d.card.id === selectedId.value) ?? list[0] ?? null
})
const usage = computed(() => (selected.value ? usageOf(selected.value.card) : null))
const usageSearch = ref('')
const showExcluded = ref(true)
const PAGE = 30
const usageLimit = ref(PAGE)
const usageFiltered = computed(() => {
  const u = usage.value
  if (!u) return []
  const q = usageSearch.value.trim().toLowerCase()
  return u.rows.filter((r) => {
    if (!showExcluded.value && !r.counted) return false
    if (q && !`${r.tx.description} ${r.tx.category}`.toLowerCase().includes(q)) return false
    return true
  })
})
type UsageRow = (typeof usageFiltered.value)[number]
const usageTime = (r: UsageRow) => new Date(r.tx.date as unknown as string).getTime()
/** 사용내역 표 정렬 — 머리글 클릭. 동점이면 최신 거래가 위로 */
const usageSorter = useTableSort(
  () => usageFiltered.value,
  {
    date: (r: UsageRow) => usageTime(r),
    desc: (r: UsageRow) => r.tx.description,
    category: (r: UsageRow) => r.tx.category,
    payment: (r: UsageRow) => r.tx.paymentMethod,
    amount: (r: UsageRow) => Number(r.tx.amount) || 0
  },
  { key: 'date', dir: 'desc' },
  (a, b) => usageTime(b) - usageTime(a)
)
const usageRows = usageSorter.sorted
watch([selectedId, period, usageSearch, showExcluded, usageSorter.key, usageSorter.dir], () => { usageLimit.value = PAGE })
const maxMonth = computed(() => Math.max(1, ...(usage.value?.byMonth ?? []).map((m) => m.amount)))

function fmtDate(v: unknown): string {
  const d = v instanceof Date ? v : new Date(v as string)
  if (Number.isNaN(d.getTime())) return '-'
  return formatDate(d)
}
/** 이미 다른 카드가 쓰는 결제수단인지 (이중 집계 방지) */
/** 다른 카드가 같은 결제수단을 이미 쓰는지 — 올린 사람 범위가 서로 다르면 겹치지 않는다 (useCards.linkConflictOf) */
function takenByOther(pm: string, cardId: string | null): boolean {
  const scope = cardId ? state.value.cards.find((c) => c.id === cardId)?.uploaderScope : undefined
  return !!linkConflictOf(pm, cardId, scope)
}
function conflictName(pm: string, cardId: string | null): string {
  const scope = cardId ? state.value.cards.find((c) => c.id === cardId)?.uploaderScope : undefined
  return linkConflictOf(pm, cardId, scope)?.name ?? ''
}
function onClearScope(cardId: string) {
  if (!window.confirm('올린 사람 범위를 풀까요? 이 카드가 다시 이 결제수단의 모든 사람 거래를 받습니다(같은 결제수단의 다른 범위 카드는 그대로).')) return
  if (clearUploaderScope(cardId)) notify('ok', withBackupHint('올린 사람 범위를 풀었습니다'))
}
function onLinkSuggested(cardId: string, pm: string) {
  if (linkPayment(cardId, pm)) notify('ok', withBackupHint(`'${pm}' 연결됨 — 사용내역이 동기화되었습니다`))
}
// ── 포맷터 ──
const fmtKRW = (n: number): string => formatGrouped(n, true)
function fmtMan(n: number): string {
  // 1만원 이상은 만원 단위, 미만은 원 단위
  if (n >= 10_000) return `${Math.round(n / 10_000).toLocaleString('ko-KR')}만원`
  return `${fmtKRW(n)}원`
}
function pctText(p: number): string {
  return `${(p * 100).toFixed(0)}%`
}

// ── 차트: 카드별 사용금액 (수평 바) ──
// d.spending(계산된 사용금액)을 사용해 대시보드 데이터에 따라 자동 갱신.
const spendingChartData = computed(() => {
  const sorted = chartSort.value === 'grid' ? sortedDetails.value
    : chartSort.value === 'name' ? sortRows(filteredDetails.value, (d) => d.card.name, 'asc')
    : sortRows(filteredDetails.value, (d) => d.spending, chartSort.value === 'spend-asc' ? 'asc' : 'desc')
  return {
    labels: sorted.map((d) => d.card.name),
    datasets: [
      {
        label: `사용금액 (${periodLabel.value})`,
        data: sorted.map((d) => Math.round(d.spending / 10_000)),
        backgroundColor: sorted.map((d) => d.color),
        borderRadius: 6,
        maxBarThickness: 24
      }
    ]
  }
})

const spendingChartOptions = {
  indexAxis: 'y' as const,
  responsive: true,
  maintainAspectRatio: false,
  plugins: {
    legend: { display: false },
    tooltip: {
      callbacks: {
        label: (ctx: any) => `${Number(ctx.parsed.x).toLocaleString('ko-KR')}만원`
      }
    }
  },
  scales: {
    x: {
      beginAtZero: true,
      ticks: { callback: (v: any) => Number(v).toLocaleString('ko-KR') + '만' },
      grid: { color: 'rgba(148,163,184,0.2)' }
    },
    y: { grid: { display: false } }
  }
}

// 막대 끝에 값 라벨
const valueLabelsPlugin = {
  id: 'valueLabels',
  afterDatasetsDraw(chart: any) {
    const { ctx } = chart
    chart.data.datasets.forEach((dataset: any, di: number) => {
      const meta = chart.getDatasetMeta(di)
      meta.data.forEach((bar: any, i: number) => {
        const v = dataset.data[i]
        if (v == null || v === 0) return
        ctx.save()
        ctx.fillStyle = '#475569'
        ctx.font = '11px Pretendard, sans-serif'
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.fillText(`${Number(v).toLocaleString('ko-KR')}만원`, bar.x + 6, bar.y)
        ctx.restore()
      })
    })
  }
}

// ── 카드 비주얼 헬퍼 ──
function lightenColor(hex: string | undefined, amount = 30): string {
  // 카드 그라데이션 보조색 — hex를 살짝 밝게 (색이 없거나 hex가 아니면 회색)
  const c = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex ?? '') ? hex!.replace('#', '') : '64748b'
  const num = parseInt(c.length === 3 ? c.split('').map(x => x + x).join('') : c, 16)
  let r = (num >> 16) + amount
  let g = ((num >> 8) & 0xff) + amount
  let b = (num & 0xff) + amount
  r = Math.max(0, Math.min(255, r))
  g = Math.max(0, Math.min(255, g))
  b = Math.max(0, Math.min(255, b))
  return `rgb(${r},${g},${b})`
}
</script>

<template>
  <div class="page-shell section-gap">
    <!-- 헤더 -->
    <div class="flex items-center justify-between flex-wrap gap-3">
      <div class="flex items-center gap-2">
        <div class="w-8 h-8 rounded-md bg-blue-50 text-blue-600 grid place-items-center">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>
        </div>
        <h1 class="text-2xl font-bold text-slate-900">카드 관리</h1>
      </div>
      <div v-if="pageTab === 'cards'" class="flex items-center gap-2 text-xs text-slate-500 flex-wrap">
        <span class="inline-flex items-center gap-1.5 px-2 py-1 rounded-full bg-emerald-50 text-emerald-700 font-medium" title="대시보드 거래가 바뀌면 사용내역이 즉시 반영됩니다">
          <span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>대시보드 연동 · 결제수단 {{ linkedCardCount }}/{{ cardCount }}
        </span>
        <span>기간:</span>
        <select v-model="period" class="form-input-sm">
          <option value="current">이번 달</option>
          <option value="all">전체</option>
          <optgroup v-if="availableYears.length" label="연도">
            <option v-for="y in availableYears" :key="y" :value="y">{{ y }}년</option>
          </optgroup>
          <optgroup v-if="availablePeriods.length" label="월">
            <option v-for="ym in availablePeriods" :key="ym" :value="ym">{{ ym }}</option>
          </optgroup>
        </select>
        <span class="text-slate-300 mx-1">·</span>
        <span>기준일:</span>
        <input
          type="date"
          :value="state.baseDate"
          @change="setBaseDate(($event.target as HTMLInputElement).value)"
          class="form-input-sm"
        />
      </div>
    </div>

    <!-- 토스트 -->
    <transition name="toast-drop">
      <div
        v-if="toast"
        :class="[
          'fixed top-6 inset-x-0 mx-auto w-fit text-center z-50 px-4 py-2 rounded-lg shadow text-sm whitespace-pre-line max-w-sm leading-relaxed',
          toast.kind === 'ok' ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
        ]"
      >{{ toast.text }}</div>
    </transition>

    <!-- 탭: 카드 | 소득공제 (설계 §3) -->
    <div class="flex gap-1 border-b border-slate-200" role="tablist" aria-label="카드 메뉴">
      <button
        v-for="t in PAGE_TABS"
        :key="t.value"
        type="button"
        role="tab"
        :aria-selected="pageTab === t.value"
        :class="['px-4 py-2 text-sm font-semibold border-b-2 -mb-px', pageTab === t.value ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-500 hover:text-slate-700']"
        @click="pageTab = t.value"
      >{{ t.label }}</button>
    </div>

    <CardsDeductionPanel
      v-if="pageTab === 'deduction'"
      :view="deductionView"
      @update:view="(v) => (deductionView = v)"
      @notify="notify"
    />

    <template v-else>
    <!-- 4개 요약 카드 -->
    <!-- 카드 KPI: 모바일 2장 → 태블릿/데스크톱 4장 (기본은 sm부터 4로 가도 카드 폭 충분) -->
    <div class="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-4 gap-4">
      <div class="card">
        <div class="text-xs font-semibold text-blue-600 mb-1">보유 카드</div>
        <div class="text-2xl font-bold text-slate-900 tabular-nums">{{ cardCount }}<span class="text-sm font-medium ml-1">장</span></div>
      </div>
      <div class="card">
        <div class="text-xs font-semibold text-rose-600 mb-1">{{ period === 'all' ? '전체' : period === 'current' ? '이번 달' : isYearPeriod(period) ? `${period}년` : period }} 사용금액</div>
        <div class="text-2xl font-bold text-rose-600 tabular-nums">{{ fmtKRW(totalSpending) }}<span class="text-sm font-medium ml-1">원</span></div>
      </div>
      <div class="card">
        <div class="text-xs font-semibold text-emerald-600 mb-1">달성한 혜택</div>
        <div class="text-2xl font-bold text-slate-900 tabular-nums">{{ achievedTiers }}<span class="text-sm font-medium text-slate-500 ml-1">/ {{ totalBenefitTiers }}</span></div>
        <div v-if="totalBenefitTiers > 0" class="mt-2 h-1.5 rounded-full bg-slate-100 overflow-hidden">
          <div class="h-full bg-emerald-500 transition-all" :style="{ width: (achievedTiers / Math.max(1, totalBenefitTiers) * 100) + '%' }"></div>
        </div>
      </div>
      <div class="card">
        <div class="text-xs font-semibold text-amber-600 mb-1">예상 혜택 가치</div>
        <div class="text-2xl font-bold text-amber-600 tabular-nums">{{ fmtKRW(achievedValue) }}<span class="text-sm font-medium ml-1">원</span></div>
        <div class="text-[11px] text-slate-500 mt-1">달성 단계 기준</div>
      </div>
    </div>

    <!-- 명의자 확인 안내 (데이터 점검 연동) -->
    <div v-if="showOwner && ownerIssues.length > 0" class="rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-900 flex items-center gap-3 flex-wrap">
      <div class="flex-1 min-w-[240px]">
        <b>명의자 확인이 필요한 카드 {{ ownerIssues.length }}장</b> — 명의자가 없거나, 삭제된 구성원이거나, 거래를 올린 구성원과 다릅니다.
      </div>
      <NuxtLink to="/data-check?tab=cardOwner" class="btn-secondary text-xs px-3 py-1.5">확인하기</NuxtLink>
    </div>

    <!-- 미연결 결제수단 안내 -->
    <div v-if="unlinkedPaymentMethods.length > 0" class="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex items-start gap-3 flex-wrap">
      <div class="flex-1 min-w-[240px]">
        <b>카드에 연결되지 않은 결제수단 {{ unlinkedPaymentMethods.length }}개</b> — 이 결제수단의 거래는 카드 실적에 잡히지 않습니다.
        <div class="mt-1.5 flex flex-wrap gap-1.5">
          <span v-for="pm in [...unlinkedPaymentMethods].sort((a, b) => a.localeCompare(b, 'ko'))" :key="pm" class="px-2 py-0.5 rounded-full bg-white border border-amber-200">{{ pm }}</span>
        </div>
      </div>
      <button type="button" class="btn-secondary text-xs px-3 py-1.5" @click="onAutoGenerate">⚡ 카드로 자동생성</button>
    </div>

    <!-- 보유 카드 리스트 (카드 비주얼 그리드) -->
    <section class="card">
      <div class="flex items-center justify-between mb-3 flex-wrap gap-2">
        <div>
          <h3 class="font-semibold text-slate-900">보유 카드</h3>
          <p class="text-[11px] text-slate-500 mt-0.5">
            대시보드 결제수단
            <b class="text-slate-700">{{ availablePaymentMethods.length }}개</b>
            중
            <b class="text-blue-600">{{ linkedCardCount }}/{{ cardCount }}</b>
            개의 카드가 연결되어 자동 계산됩니다.
          </p>
        </div>
        <div class="flex gap-2 items-center flex-wrap">
          <label class="text-[11px] text-slate-500 flex items-center gap-1">정렬
            <select v-model="sortKey" class="form-input-sm">
              <option v-for="o in SORT_OPTIONS" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </label>
          <button
            type="button"
            class="btn-secondary text-xs px-3 py-1.5"
            :disabled="availablePaymentMethods.length === 0"
            title="대시보드의 결제수단마다 카드를 자동 생성"
            @click="onAutoGenerate"
          >⚡ 결제수단으로 자동생성</button>
          <button v-if="!adding" type="button" class="btn-primary text-xs px-3 py-1.5" @click="openAdd">+ 카드 추가</button>
        </div>
      </div>

      <!-- 예시 카드 안내 (utils/sampleCards.ts) -->
      <div
        v-if="sampleCards.length > 0"
        class="mb-3 flex items-start justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600"
        data-test="sample-notice"
      >
        <p class="leading-relaxed">
          🧪 처음 실행 시 들어간 <b class="text-slate-800">예시 카드 {{ sampleCards.length }}장</b>이 남아 있어요
          ({{ sampleCards.map((c) => c.name).join(', ') }}).
          실제 거래가 아닌 예시 금액이라 합계에서 뺐습니다.
          <b class="text-slate-800">⚡ 결제수단으로 자동생성</b>을 실행하면 함께 삭제됩니다.
        </p>
        <button type="button" class="btn-mini shrink-0" @click="onRemoveSamples">예시 카드 삭제</button>
      </div>

      <!-- 구성원 필터: 이 페이지 안에서만 적용 (전역 활성 멤버 설정은 그대로) -->
      <div v-if="showMemberFilter" class="flex items-center gap-1.5 flex-wrap mb-2" role="group" aria-label="구성원 필터">
        <button
          type="button"
          :class="['kind-chip', memberFilter === 'all' ? 'kind-chip-on' : '']"
          :style="memberFilter === 'all' ? { background: '#0f172a', borderColor: '#0f172a' } : undefined"
          @click="memberFilter = 'all'"
        >구성원 전체 <b class="tabular-nums">{{ cardDetails.length }}</b></button>
        <button
          v-for="c in memberChips"
          :key="c.member.id"
          type="button"
          :class="['kind-chip', memberFilter === c.member.id ? 'kind-chip-on' : '']"
          :style="memberFilter === c.member.id ? { background: c.member.color, borderColor: c.member.color } : undefined"
          :disabled="c.count === 0 && memberFilter !== c.member.id"
          @click="memberFilter = c.member.id"
        >
          <span v-if="c.member.emoji" aria-hidden="true">{{ c.member.emoji }}</span>
          {{ c.member.name }} <b class="tabular-nums">{{ c.count }}</b>
        </button>
      </div>

      <!-- 구분 필터: 기본 전체 · 설정 > 결제수단의 구분(신용카드/체크카드/계좌/기타)과 색상을 따른다 -->
      <div class="flex items-center gap-1.5 flex-wrap mb-3" role="group" aria-label="구분 필터">
        <button
          v-for="k in kindChips"
          :key="k.value"
          type="button"
          :class="['kind-chip', kindFilter === k.value ? 'kind-chip-on' : '']"
          :style="kindFilter === k.value ? { background: k.color, borderColor: k.color } : undefined"
          :disabled="k.value !== 'all' && kindCounts[k.value] === 0 && kindFilter !== k.value"
          @click="kindFilter = k.value"
        >
          <i v-if="k.value !== 'all'" class="kind-dot" :style="{ background: kindFilter === k.value ? '#fff' : k.color }"></i>
          {{ k.label }} <b class="tabular-nums">{{ kindCounts[k.value] }}</b>
        </button>
        <button
          v-if="dormantCount > 0"
          type="button"
          :class="['kind-chip ml-auto', dormantOnly ? 'kind-chip-on' : '']"
          :style="dormantOnly ? { background: '#64748b', borderColor: '#64748b' } : undefined"
          :aria-pressed="dormantOnly"
          :title="`최근 ${DORMANT_MONTHS}개월 넘게 사용 이력이 없는 카드만 보기`"
          @click="dormantOnly = !dormantOnly"
        >💤 미사용 추정 <b class="tabular-nums">{{ dormantCount }}</b></button>
      </div>

      <!-- 구성원별 합계 (구성원 전체일 때) — 카드 명의 기준이라 대시보드(거래 올린 사람 기준)와 다를 수 있다 -->
      <p v-if="memberTotals.length" class="mb-1 text-[11px] text-slate-500">
        구성원별 합계 · <span class="font-semibold">카드 명의 기준</span>
        <span
          class="ml-0.5 cursor-help text-slate-400"
          title="카드 명의자별로 묶은 합계예요. 대시보드·리포트의 구성원 구분은 거래를 올린 사람 기준이라, 공유 카드가 있으면 숫자가 다를 수 있어요."
          aria-label="카드 명의 기준 설명: 대시보드·리포트는 거래를 올린 사람 기준이라 공유 카드가 있으면 숫자가 다를 수 있어요"
        >ⓘ</span>
        <button
          type="button"
          class="ml-2 text-[11px] text-slate-500 underline-offset-2 hover:underline"
          :aria-label="`구성원별 합계 정렬: 지금 ${memberTotalsSort === 'member' ? '구성원순' : '사용금액순'}`"
          @click="memberTotalsSort = memberTotalsSort === 'member' ? 'spend' : 'member'"
        >정렬: {{ memberTotalsSort === 'member' ? '구성원순' : '사용금액 많은순' }} ⇅</button>
      </p>
      <div v-if="memberTotals.length" class="mb-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
        <button
          v-for="t in sortedMemberTotals"
          :key="t.member.id"
          type="button"
          class="text-left rounded-lg border border-slate-200 bg-white px-3 py-2 hover:border-slate-300 transition-colors"
          :title="`${t.member.name} 카드만 보기`"
          @click="memberFilter = t.member.id"
        >
          <div class="flex items-center justify-between gap-2 text-xs">
            <span class="font-semibold text-slate-700 truncate">
              <span v-if="t.member.emoji" aria-hidden="true">{{ t.member.emoji }}</span> {{ t.member.name }}
              <span class="font-normal text-slate-400 ml-1">카드 {{ t.cards }}장</span>
            </span>
            <span class="tabular-nums text-slate-500">{{ pctText(t.ratio) }}</span>
          </div>
          <div class="text-base font-bold text-slate-900 tabular-nums mt-0.5">{{ fmtKRW(t.spending) }}원</div>
          <div class="mt-1 h-1.5 rounded-full bg-slate-100 overflow-hidden">
            <div class="h-full transition-all" :style="{ width: (t.ratio * 100) + '%', background: t.member.color }"></div>
          </div>
          <!-- 올해 공제 (카드 페이지 기간과 무관한 연간 값) -->
          <template v-for="md in [memberDeduction(t.member.id)]" :key="'ded-' + t.member.id">
            <div v-if="md?.kind === 'earner'" class="mt-2 pt-2 border-t border-slate-100 text-[11px] text-slate-500" data-test="member-deduction">
              <div v-if="md.noSalary">{{ ded.year.value }}년 공제 · 총급여를 넣으면 한도를 계산해요</div>
              <template v-else>
                <div class="flex items-center justify-between gap-2">
                  <span :title="'공제 대상 사용액 — 지역화폐·공과금 등은 빠져 카드 사용금액과 다를 수 있어요'">{{ ded.year.value }}년 공제 대상 <b class="text-slate-700 tabular-nums">{{ manText(md.usage) }}</b></span>
                  <span
                    :class="['shrink-0 px-1.5 py-0.5 rounded-full font-semibold', md.status === '초과' ? 'bg-rose-100 text-rose-700' : md.status === '한도 도달' ? 'bg-blue-100 text-blue-700' : md.status === '공제 중' ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600']"
                  >{{ md.status === '초과' ? `초과 ${manText(md.excess)}` : md.status }}</span>
                </div>
                <!-- 막대: 0 ~ max(한도 도달, 사용액), 세로선 = 공제 기준금액·한도 도달 사용액 -->
                <div class="relative mt-1 h-1.5 rounded-full bg-slate-100 overflow-hidden" role="img" :aria-label="`공제 대상 ${manText(md.usage)}, 공제 기준금액 ${manText(md.threshold)}, 한도 도달 ${manText(md.reach)}`">
                  <div class="h-full bg-slate-400" :style="{ width: Math.min(100, md.usage / Math.max(1, md.reach, md.usage) * 100) + '%' }"></div>
                  <div class="absolute top-0 bottom-0 w-px bg-slate-700" :style="{ left: (md.threshold / Math.max(1, md.reach, md.usage) * 100) + '%' }"></div>
                  <div class="absolute top-0 bottom-0 w-px bg-rose-500" :style="{ left: (md.reach / Math.max(1, md.reach, md.usage) * 100) + '%' }"></div>
                </div>
                <div class="mt-1 tabular-nums">
                  공제 기준금액 {{ manText(md.threshold) }} · 한도 도달 {{ manText(md.reach) }} · 최대 공제 {{ manText(md.maxDeduction) }}
                </div>
                <div v-if="md.excess === 0 && md.projectedExcess > 0" class="mt-0.5 text-rose-600">연말 예상 초과 {{ manText(md.projectedExcess) }}</div>
              </template>
            </div>
            <div v-else-if="md?.kind === 'dependent' && md.earnerName" class="mt-2 pt-2 border-t border-slate-100 text-[11px] text-slate-400">
              공제는 {{ md.earnerName }}에게 합산
            </div>
          </template>
        </button>
      </div>

      <!-- 다른 근로자 카드 추천 (연말 예상 기준, utils/deductionAdvice.ts) -->
      <div
        v-for="a in visibleAdvice"
        :key="adviceKey(a)"
        class="mb-3 flex items-start justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900"
        data-test="card-deduction-advice"
      >
        <p class="leading-relaxed">
          💡 {{ adviceLine(a) }}
          <span class="text-emerald-700">({{ ded.year.value }}년 연말 예상 기준 · 카드 실적 구간도 함께 확인하세요)</span>
          <span v-if="adviceTargetHidden(a)" class="block text-emerald-700">사이드바에서 {{ memberById(a.toId)?.name }}을(를) 체크하면 그 카드가 보여요.</span>
          <button type="button" class="ml-1 underline" @click="openDual">맞벌이 비교에서 자세히 →</button>
        </p>
        <button type="button" class="shrink-0 text-emerald-700 hover:text-emerald-900" aria-label="이 추천 닫기" @click="dismissAdvice(a)">×</button>
      </div>

      <!-- 카드 추가 폼 -->
      <div v-if="adding" class="mb-4 p-3 rounded-lg border border-slate-200 bg-slate-50/60">
        <div v-if="showOwner" class="mb-2 flex items-center gap-1.5 flex-wrap" role="radiogroup" aria-label="명의자">
          <span class="text-xs text-slate-600 mr-1">명의자</span>
          <button
            v-for="m in fam.members.value"
            :key="m.id"
            type="button"
            role="radio"
            :aria-checked="newCardDraft.memberId === m.id"
            :class="['kind-chip', newCardDraft.memberId === m.id ? 'kind-chip-on' : '']"
            :style="newCardDraft.memberId === m.id ? { background: m.color, borderColor: m.color } : undefined"
            @click="newCardDraft.memberId = m.id"
          ><span v-if="m.emoji" aria-hidden="true">{{ m.emoji }}</span> {{ m.name }}</button>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-3 gap-2">
          <input v-model="newCardDraft.name" type="text" placeholder="카드 이름" class="form-input-sm" />
          <select v-model="newCardDraft.issuer" class="form-input-sm">
            <option value="">카드사 선택</option>
            <option v-for="i in ISSUER_OPTIONS" :key="i" :value="i">{{ i }}</option>
          </select>
          <select v-model="newCardDraft.type" class="form-input-sm">
            <option v-for="t in TYPE_OPTIONS" :key="t" :value="t">{{ t }}</option>
          </select>
          <input v-model="newCardDraft.number" type="text" placeholder="카드번호 (예: **** **** **** 1234)" class="form-input-sm" />
          <div class="relative">
            <CommaInput v-model="newCardDraft.monthlySpending" placeholder="이번 달 사용금액" class="form-input-sm pr-8 text-right tabular-nums" />
            <span class="suffix">원</span>
          </div>
          <div class="flex items-center gap-1">
            <span class="text-xs text-slate-500 mr-1">색상:</span>
            <button
              v-for="c in COLOR_PRESETS"
              :key="c"
              type="button"
              :class="['w-5 h-5 rounded-full border-2', newCardDraft.color === c ? 'border-slate-900' : 'border-white']"
              :style="{ background: c }"
              @click="newCardDraft.color = c"
            ></button>
          </div>
        </div>

        <!-- 결제수단 연결 -->
        <div v-if="availablePaymentMethods.length > 0" class="mt-3">
          <div class="text-xs text-slate-600 mb-1.5">
            대시보드 결제수단 연결 <span class="text-slate-400">— 사용금액 자동 계산</span>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="pm in availablePaymentMethods"
              :key="pm"
              type="button"
              :class="[
                'pm-chip',
                (newCardDraft.linkedPaymentMethods ?? []).includes(pm) ? 'pm-chip-active' : ''
              ]"
              :disabled="takenByOther(pm, null)"
              :title="takenByOther(pm, null) ? `'${conflictName(pm, null)}' 카드에 연결됨` : ''"
              @click="toggleNewLink(pm)"
            >{{ pm }}</button>
          </div>
        </div>

        <div class="mt-2 flex justify-end gap-2">
          <button type="button" class="btn-mini" @click="adding = false; resetAddDraft()">취소</button>
          <button type="button" class="btn-mini-primary" @click="onAddCard">추가</button>
        </div>
      </div>

      <!-- 카드 그리드 -->
      <div v-if="state.cards.length === 0" class="py-10 text-center text-slate-400 text-sm">
        등록된 카드가 없습니다.
      </div>
      <!--
        카드 그리드: 모바일 1, 태블릿 2, 데스크톱 3, FHD 4, QHD 5
        화면이 넓을수록 한 번에 더 많은 카드를 비교할 수 있게 한다
       -->
      <div v-else-if="filteredDetails.length === 0" class="py-10 text-center text-slate-400 text-sm">
        <template v-if="memberFilter !== 'all'">{{ memberById(memberFilter)?.name }} 명의의 </template><template v-if="kindFilter !== 'all'">'{{ kindFilter }}' 구분 </template>카드가 없습니다.
        <button type="button" class="btn-mini ml-2" @click="kindFilter = 'all'; memberFilter = 'all'">전체 보기</button>
      </div>
      <div v-else class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 3xl:grid-cols-5 gap-4">
        <article
          v-for="d in sortedDetails"
          :key="d.card.id"
          :class="['card-visual relative rounded-2xl shadow-md text-white p-4 overflow-hidden cursor-pointer transition-all',
            selected && selected.card.id === d.card.id ? 'ring-4 ring-offset-2 ring-brand-500 -translate-y-0.5 shadow-xl' : 'hover:-translate-y-0.5 hover:shadow-lg']"
          @click="editingCardId !== d.card.id && (selectedId = d.card.id)"
          :style="{ background: `linear-gradient(135deg, ${d.color} 0%, ${lightenColor(d.color, 40)} 100%)` }"
        >
          <!-- 편집 모드 -->
          <div v-if="editingCardId === d.card.id" class="space-y-2 text-slate-900">
            <!-- 올린 사람 범위가 있는 카드는 명의자 = 범위 구성원 (구성원별로 나눈 카드) -->
            <div v-if="showOwner && d.card.uploaderScope && memberById(d.card.uploaderScope)" class="flex items-center gap-1.5 flex-wrap text-[11px] text-slate-600">
              <span>명의자 {{ memberById(d.card.uploaderScope)!.name }} · 올린 사람이 {{ memberById(d.card.uploaderScope)!.name }}인 거래만 계산</span>
              <button type="button" class="btn-mini" @click="onClearScope(d.card.id)">범위 풀기</button>
            </div>
            <div v-else-if="showOwner" class="flex items-center gap-1 flex-wrap" role="radiogroup" aria-label="명의자">
              <span class="text-[11px] text-slate-500 mr-0.5">명의자</span>
              <button
                v-for="m in fam.members.value"
                :key="m.id"
                type="button"
                role="radio"
                :aria-checked="editCardDraft.memberId === m.id"
                :class="['pm-chip pm-chip-sm', editCardDraft.memberId === m.id ? 'pm-chip-active' : '']"
                @click="editCardDraft.memberId = m.id"
              ><span v-if="m.emoji" aria-hidden="true">{{ m.emoji }}</span> {{ m.name }}</button>
            </div>
            <input v-model="editCardDraft.name" type="text" class="form-input-sm w-full" placeholder="카드 이름" />
            <input v-model="editCardDraft.issuer" type="text" class="form-input-sm w-full" placeholder="카드사" />
            <input v-model="editCardDraft.number" type="text" class="form-input-sm w-full" placeholder="카드번호" />
            <div class="relative">
              <CommaInput v-model="editCardDraft.monthlySpending" placeholder="0" class="form-input-sm w-full pr-8 text-right tabular-nums" />
              <span class="suffix">원</span>
            </div>
            <div class="flex items-center gap-1 flex-wrap">
              <span class="text-xs text-slate-500 mr-1">색상:</span>
              <button
                v-for="c in COLOR_PRESETS"
                :key="c"
                type="button"
                :class="['w-5 h-5 rounded-full border-2', editCardDraft.color === c ? 'border-slate-900' : 'border-white']"
                :style="{ background: c }"
                @click="editCardDraft.color = c"
              ></button>
            </div>
            <div v-if="availablePaymentMethods.length > 0" class="pt-1">
              <div class="text-[11px] text-slate-500 mb-1">결제수단 연결</div>
              <div class="flex flex-wrap gap-1">
                <button
                  v-for="pm in availablePaymentMethods"
                  :key="pm"
                  type="button"
                  :class="[
                    'pm-chip pm-chip-sm',
                    (editCardDraft.linkedPaymentMethods ?? []).includes(pm) ? 'pm-chip-active' : ''
                  ]"
                  :disabled="takenByOther(pm, editingCardId)"
                  :title="takenByOther(pm, editingCardId) ? `'${conflictName(pm, editingCardId)}' 카드에 연결됨` : ''"
                  @click="toggleEditLink(pm)"
                >{{ pm }}</button>
              </div>
            </div>
            <div class="flex justify-end gap-1.5">
              <button type="button" class="btn-mini" @click="cancelEditCard">취소</button>
              <button type="button" class="btn-mini-primary" @click="commitEditCard">저장</button>
            </div>
          </div>

          <!-- 보기 모드 -->
          <template v-else>
            <div class="flex items-start justify-between mb-2">
              <div>
                <div class="text-xs flex items-center gap-1.5 min-w-0">
                  <span
                    v-if="showOwner && memberById(d.ownerId)"
                    class="shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-white/90"
                    :style="{ color: memberById(d.ownerId)!.color }"
                    :title="`명의자: ${memberById(d.ownerId)!.name}`"
                  >{{ memberById(d.ownerId)!.emoji }} {{ memberById(d.ownerId)!.name }}</span>
                  <span class="opacity-80 truncate">{{ d.card.issuer }}</span>
                </div>
                <div class="text-base font-bold mt-0.5">{{ d.card.name }}</div>
                <span
                  v-if="d.dormancy?.dormant"
                  class="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-slate-900/45 text-white"
                  :title="dormantTitle(d)"
                >💤 미사용 추정</span>
                <span
                  v-if="d.sample"
                  class="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-slate-900/45 text-white"
                  title="처음 실행 시 들어간 예시 카드예요. 실제 거래가 아닌 예시 금액이라 합계에서 빠집니다. 이름·금액을 고치거나 결제수단을 연결하면 내 카드로 계산돼요."
                  data-test="sample-badge"
                >🧪 예시 카드</span>
              </div>
              <span class="text-[10px] px-2 py-0.5 rounded-full bg-white/20 backdrop-blur-sm">{{ d.kind }}</span>
            </div>

            <div v-if="d.linked" class="mt-2 flex flex-wrap gap-1">
              <span v-for="pm in d.card.linkedPaymentMethods" :key="pm" class="text-[10px] px-1.5 py-0.5 rounded bg-black/20" :class="brokenLinksOf(d.card).includes(pm) ? 'line-through opacity-70' : ''">{{ pm }}</span>
              <span
                v-if="showOwner && d.card.uploaderScope && memberById(d.card.uploaderScope)"
                class="text-[10px] px-1.5 py-0.5 rounded bg-white/25"
                :title="`이름이 같은 결제수단이라도 올린 사람이 ${memberById(d.card.uploaderScope)!.name}인 거래만 이 카드로 계산해요 (데이터 점검에서 구성원별로 나눔)`"
              >{{ memberById(d.card.uploaderScope)!.name }} 거래만</span>
            </div>

            <div class="mt-3 pt-3 border-t border-white/30">
              <div class="text-[11px] opacity-80 flex items-center justify-between">
                <span>{{ periodLabel }} 사용금액</span>
                <span v-if="d.sample" class="text-[10px] opacity-90 bg-white/20 rounded-full px-1.5 py-0.5">예시 · 합계 제외</span>
                <span v-else-if="!d.linked" class="text-[10px] opacity-90 bg-white/20 rounded-full px-1.5 py-0.5">수동</span>
              </div>
              <div class="text-lg font-bold tabular-nums">{{ fmtKRW(d.spending) }}원</div>
            </div>

            <!-- 다음 혜택 진행률 -->
            <div v-if="d.nextTier" class="mt-3 text-xs">
              <div class="flex justify-between mb-1 opacity-90">
                <span>다음: {{ d.nextTier.benefit }}</span>
                <span class="tabular-nums">{{ fmtKRW(d.remainingToNext) }}원 남음</span>
              </div>
              <div class="h-1.5 rounded-full bg-white/30 overflow-hidden">
                <div class="h-full bg-white transition-all" :style="{ width: (d.progressToNext * 100) + '%' }"></div>
              </div>
            </div>
            <div v-else class="mt-3 text-xs flex items-center gap-1.5 bg-white/15 rounded-lg px-2 py-1.5">
              <span>✓</span>
              <span>모든 단계 달성</span>
            </div>

            <!-- 대시보드 거래내역에서 이 카드 거래만 보기 (결제수단이 연결된 카드만) -->
            <button
              v-if="d.linked"
              type="button"
              class="mt-3 w-full text-xs font-semibold rounded-lg bg-white/20 hover:bg-white/30 px-2 py-1.5 transition-colors"
              :title="`대시보드 거래내역에서 ${d.card.name} 거래만 보기 (${periodLabel})`"
              data-test="card-open-dashboard"
              @click.stop="openDashboardCard(d.card.id, period)"
            >사용내역 확인 →</button>

            <!-- 우상단 액션 -->
            <div class="absolute top-2 right-2 flex gap-1">
              <button type="button" class="card-action" title="편집" @click.stop="startEditCard(d.card, d.ownerId)">✎</button>
              <button type="button" class="card-action" title="삭제" @click.stop="onRemoveCard(d.card.id)">×</button>
            </div>
          </template>
        </article>
      </div>
    </section>

    <!-- 사용내역 (대시보드 거래 동기화) -->
    <section v-if="selected && usage" class="card">
      <div class="flex items-start justify-between gap-3 flex-wrap mb-4">
        <div class="flex items-center gap-3">
          <span class="w-10 h-6 rounded-md shadow-sm" :style="{ background: `linear-gradient(135deg, ${selected.color}, ${lightenColor(selected.color, 40)})` }"></span>
          <div>
            <h3 class="font-semibold text-slate-900">{{ selected.card.name }} 사용내역</h3>
            <p class="text-[11px] text-slate-500 mt-0.5">
              {{ periodLabel }} ·
              <template v-if="selected.linked">대시보드 거래 {{ usage.rows.length }}건 동기화 (실적 반영 {{ usage.countedCount }}건)</template>
              <template v-else>결제수단이 연결되지 않아 수동 입력값을 사용 중입니다</template>
            </p>
          </div>
        </div>
        <div v-if="selected.linked" class="flex items-center gap-2 text-xs flex-wrap">
          <input v-model="usageSearch" type="text" placeholder="가맹점·카테고리 검색" class="form-input-sm w-44" />
          <label class="inline-flex items-center gap-1 text-slate-600 cursor-pointer select-none">
            <input v-model="showExcluded" type="checkbox" class="rounded border-slate-300" /> 제외 항목 표시
          </label>
          <button type="button" class="btn-mini" @click="openDashboardCard(selected.card.id, period)">대시보드에서 보기 →</button>
        </div>
      </div>

      <div v-if="selected.dormancy?.dormant" class="mb-3 rounded-md bg-slate-100 border border-slate-200 px-3 py-2 text-xs text-slate-700">
        💤 <b>미사용 추정</b> · {{ dormantTitle(selected) }}. 해지했거나 더 쓰지 않는 카드라면 정리해도 됩니다.
      </div>

      <!-- 연결 깨짐 / 추천 -->
      <div v-if="brokenLinksOf(selected.card).length > 0" class="mb-3 rounded-md bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700">
        대시보드에서 사라진 결제수단: <b>{{ brokenLinksOf(selected.card).join(', ') }}</b> — 이름이 바뀌었다면 카드 편집에서 다시 연결하세요.
      </div>
      <div v-if="suggestLinksFor(selected.card).length > 0" class="mb-3 rounded-md bg-blue-50 border border-blue-200 px-3 py-2 text-xs text-blue-800 flex items-center gap-2 flex-wrap">
        <span>연결 추천:</span>
        <button v-for="pm in suggestLinksFor(selected.card)" :key="pm" type="button" class="pm-chip" @click="onLinkSuggested(selected.card.id, pm)">+ {{ pm }}</button>
      </div>

      <div v-if="!selected.linked" class="py-10 text-center text-sm text-slate-400">
        카드 우측 상단 ✎ 로 편집해 <b class="text-slate-600">대시보드 결제수단</b>을 연결하면 거래가 자동으로 이 카드의 사용내역이 됩니다.
      </div>

      <template v-else>
        <!-- 요약 타일 -->
        <div class="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
          <div class="rounded-lg bg-slate-50 px-3 py-2.5">
            <div class="text-[11px] text-slate-500">실적 반영 금액</div>
            <div class="text-lg font-bold text-rose-600 tabular-nums">{{ fmtKRW(usage.countedTotal) }}원</div>
          </div>
          <div class="rounded-lg bg-slate-50 px-3 py-2.5">
            <div class="text-[11px] text-slate-500">반영 건수</div>
            <div class="text-lg font-bold text-slate-900 tabular-nums">{{ usage.countedCount }}건</div>
          </div>
          <div class="rounded-lg bg-slate-50 px-3 py-2.5">
            <div class="text-[11px] text-slate-500">제외된 거래</div>
            <div class="text-lg font-bold text-slate-500 tabular-nums">{{ usage.excludedCount }}건 <span class="text-xs font-medium">({{ fmtKRW(usage.excludedTotal) }}원)</span></div>
          </div>
          <div class="rounded-lg bg-slate-50 px-3 py-2.5">
            <div class="text-[11px] text-slate-500">마지막 사용일</div>
            <div class="text-lg font-bold text-slate-900 tabular-nums">{{ usage.lastUsedAt ? fmtDate(usage.lastUsedAt) : '-' }}</div>
          </div>
        </div>

        <!-- 월별 추이 + 카테고리 -->
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-5">
          <div>
            <div class="text-xs font-semibold text-slate-700 mb-2">최근 6개월 사용금액</div>
            <div class="flex items-end gap-2 h-28">
              <div v-for="m in usage.byMonth" :key="m.ym" class="flex-1 flex flex-col items-center justify-end h-full gap-1">
                <span class="text-[10px] text-slate-500 tabular-nums">{{ m.amount ? fmtMan(m.amount) : '' }}</span>
                <div class="w-full rounded-t" :style="{ height: Math.max(m.amount ? 4 : 1, (m.amount / maxMonth) * 80) + '%', background: m.amount ? selected.color : '#e2e8f0' }"></div>
                <span class="text-[10px] text-slate-400">{{ m.ym.slice(5) }}월</span>
              </div>
            </div>
          </div>
          <div>
            <div class="text-xs font-semibold text-slate-700 mb-2">카테고리별 비중 <span class="text-slate-400 font-normal">· {{ periodLabel }}</span></div>
            <ul v-if="usage.byCategory.length" class="space-y-1.5">
              <li v-for="c in usage.byCategory.slice(0, 5)" :key="c.name" class="flex items-center gap-2 text-xs">
                <span class="w-20 truncate text-slate-600">{{ c.name }}</span>
                <div class="flex-1 h-2 rounded-full bg-slate-100 overflow-hidden"><div class="h-full" :style="{ width: (c.ratio * 100) + '%', background: selected.color }"></div></div>
                <span class="w-24 text-right tabular-nums text-slate-700">{{ fmtKRW(c.amount) }}원</span>
                <span class="w-9 text-right tabular-nums text-slate-400">{{ pctText(c.ratio) }}</span>
              </li>
            </ul>
            <p v-else class="text-xs text-slate-400 py-4">이 기간에 반영된 거래가 없습니다.</p>
          </div>
        </div>

        <!-- 거래 테이블 -->
        <div class="overflow-x-auto -mx-1">
          <table class="w-full text-xs">
            <thead>
              <tr class="text-left text-slate-500 border-b border-slate-200">
                <SortTh :sorter="usageSorter" k="date" label="일자" class="py-2 px-1 w-24" />
                <SortTh :sorter="usageSorter" k="desc" label="내용" class="py-2 px-1" />
                <SortTh :sorter="usageSorter" k="category" label="카테고리" class="py-2 px-1 w-28" />
                <SortTh :sorter="usageSorter" k="payment" label="결제수단" class="py-2 px-1 w-28 hidden md:table-cell" />
                <SortTh :sorter="usageSorter" k="amount" label="금액" align="right" class="py-2 px-1 w-28" />
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="r in usageRows.slice(0, usageLimit)" :key="r.tx.id" v-bind="TX_ROW_ATTRS"
                :class="['x-tx-row border-b border-slate-100', r.counted ? '' : 'text-slate-400 bg-slate-50/60']"
                @click="onTxRow($event, r.tx.id)" @keydown.enter.self="onTxRow($event, r.tx.id)"
              >
                <td class="py-1.5 px-1 tabular-nums whitespace-nowrap">{{ fmtDate(r.tx.date) }}</td>
                <td class="py-1.5 px-1 truncate max-w-[260px]">
                  {{ r.tx.description }}
                  <span v-if="!r.counted" class="ml-1 px-1.5 py-0.5 rounded-full bg-slate-200 text-slate-600 text-[10px]">{{ r.reason }}</span>
                </td>
                <td class="py-1.5 px-1 truncate">{{ r.tx.category }}</td>
                <td class="py-1.5 px-1 truncate hidden md:table-cell">{{ r.tx.paymentMethod }}</td>
                <td :class="['py-1.5 px-1 text-right tabular-nums font-medium', r.counted ? 'text-slate-900' : 'line-through']">{{ fmtKRW(r.tx.amount) }}원</td>
              </tr>
              <tr v-if="usageRows.length === 0">
                <td colspan="5" class="py-8 text-center text-slate-400">표시할 거래가 없습니다.</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="usageRows.length > usageLimit" class="mt-3 text-center">
          <button type="button" class="btn-mini" @click="usageLimit += PAGE">더 보기 ({{ usageRows.length - usageLimit }}건 남음)</button>
        </div>
      </template>
    </section>

    <!-- 카드별 사용금액 차트 -->
    <section v-if="state.cards.length > 0" class="card">
      <div class="flex items-center justify-between mb-2">
        <h3 class="font-semibold text-slate-900">카드별 사용금액</h3>
        <div class="flex items-center gap-2">
          <select v-model="chartSort" class="form-input-sm" aria-label="카드별 사용금액 정렬">
            <option v-for="o in CHART_SORTS" :key="o.value" :value="o.value">{{ o.label }}</option>
          </select>
          <span class="text-[11px] text-slate-400">단위: 만원</span>
        </div>
      </div>
      <div :style="{ height: Math.max(180, filteredDetails.length * 38) + 'px' }">
        <Bar :data="spendingChartData" :options="spendingChartOptions" :plugins="[valueLabelsPlugin]" />
      </div>
    </section>

    <!-- 혜택 단계·달성률 -->
    <section v-if="state.cards.length > 0" class="card">
      <div class="flex items-center justify-between gap-2 flex-wrap mb-3">
        <h3 class="font-semibold text-slate-900">혜택 달성 현황</h3>
        <select v-model="benefitSort" class="form-input-sm" aria-label="혜택 달성 현황 정렬">
          <option v-for="o in BENEFIT_SORTS" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
      </div>
      <p class="text-xs text-slate-500 mb-4">각 카드의 금액별 혜택 단계와 현재 사용금액 기준 달성 여부입니다.</p>

      <div class="space-y-5">
        <div v-for="d in benefitDetails" :key="d.card.id" class="border-b border-slate-100 pb-5 last:border-b-0 last:pb-0">
          <header class="flex items-center justify-between mb-3 flex-wrap gap-2">
            <div class="flex items-center gap-2">
              <span class="inline-block w-3 h-3 rounded-sm" :style="{ background: d.color }"></span>
              <span class="font-semibold text-slate-900">{{ d.card.name }}</span>
              <span class="text-[11px] text-slate-500">· {{ d.card.issuer }}</span>
            </div>
            <div class="text-xs text-slate-600 flex items-center gap-3">
              <span>사용 <b class="text-slate-900 tabular-nums">{{ fmtKRW(d.spending) }}원</b></span>
              <span class="text-slate-300">|</span>
              <span>달성 <b class="text-emerald-600 tabular-nums">{{ d.achievements.filter(a => a.achieved).length }}/{{ d.achievements.length }}</b></span>
            </div>
          </header>

          <!-- 단계 막대 -->
          <ul v-if="d.achievements.length > 0" class="space-y-2">
            <li
              v-for="(a, idx) in d.achievements"
              :key="idx"
              class="grid grid-cols-12 gap-3 items-center text-sm"
            >
              <!-- 인라인 편집 -->
              <template v-if="editingBenefit && editingBenefit.cardId === d.card.id && editingBenefit.idx === idx">
                <div class="col-span-12 grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
                  <div class="md:col-span-3 relative">
                    <CommaInput v-model="editBenefitDraft.threshold" placeholder="0" class="form-input-sm w-full pr-8 text-right tabular-nums" />
                    <span class="suffix">원</span>
                  </div>
                  <input v-model="editBenefitDraft.benefit" type="text" placeholder="혜택" class="md:col-span-5 form-input-sm" />
                  <div class="md:col-span-2 relative">
                    <CommaInput v-model="editBenefitDraft.benefitValue" placeholder="가치" class="form-input-sm w-full pr-8 text-right tabular-nums" />
                    <span class="suffix">원</span>
                  </div>
                  <div class="md:col-span-2 flex justify-end gap-1">
                    <button type="button" class="btn-mini-primary" @click="commitEditBenefit">저장</button>
                    <button type="button" class="btn-mini" @click="cancelEditBenefit">취소</button>
                  </div>
                </div>
              </template>
              <template v-else>
                <!-- 조건 금액 -->
                <div class="col-span-2 text-xs tabular-nums whitespace-nowrap" :class="a.achieved ? 'text-emerald-700 font-semibold' : 'text-slate-500'">
                  {{ fmtMan(a.tier.threshold) }}
                </div>
                <!-- 진행률 + 혜택 -->
                <div class="col-span-7">
                  <div class="flex items-center gap-2 mb-0.5">
                    <span class="text-xs flex-1" :class="a.achieved ? 'text-slate-700' : 'text-slate-500'">{{ a.tier.benefit }}</span>
                    <span v-if="a.tier.benefitValue" class="text-[11px] text-amber-600 tabular-nums">≈ {{ fmtKRW(a.tier.benefitValue) }}원</span>
                  </div>
                  <div class="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      :class="['h-full transition-all', a.achieved ? 'bg-emerald-500' : 'bg-slate-300']"
                      :style="{ width: Math.min(100, (d.spending / Math.max(1, a.tier.threshold)) * 100) + '%' }"
                    ></div>
                  </div>
                </div>
                <!-- 상태 배지 -->
                <div class="col-span-1 text-center">
                  <span :class="['benefit-badge', a.achieved ? 'b-ok' : 'b-pending']">
                    {{ a.achieved ? '✓ 달성' : '진행' }}
                  </span>
                </div>
                <!-- 액션 -->
                <div class="col-span-2 flex justify-end gap-1">
                  <button type="button" class="btn-mini" @click="startEditBenefit(d.card.id, idx, a.tier)">편집</button>
                  <button type="button" class="btn-mini-danger" @click="onRemoveBenefit(d.card.id, idx)">삭제</button>
                </div>
              </template>
            </li>
          </ul>
          <p v-else class="text-xs text-slate-400 text-center py-2">등록된 혜택이 없습니다.</p>

          <!-- 혜택 추가 폼 -->
          <div class="mt-3 grid grid-cols-1 md:grid-cols-12 gap-2 items-center bg-slate-50/60 rounded-lg p-2">
            <div class="md:col-span-3 relative">
              <CommaInput
                v-model="getBenefitDraft(d.card.id).threshold"
                placeholder="조건 금액"
                class="form-input-sm w-full pr-8 text-right tabular-nums"
              />
              <span class="suffix">원</span>
            </div>
            <input
              v-model="getBenefitDraft(d.card.id).benefit"
              type="text" placeholder="혜택 내용 (예: 카페 10% 할인)"
              class="md:col-span-5 form-input-sm"
              @keydown.enter="onAddBenefit(d.card.id)"
            />
            <div class="md:col-span-2 relative">
              <CommaInput
                v-model="getBenefitDraft(d.card.id).benefitValue"
                placeholder="가치(선택)"
                class="form-input-sm w-full pr-8 text-right tabular-nums"
                @keydown.enter="onAddBenefit(d.card.id)"
              />
              <span class="suffix">원</span>
            </div>
            <div class="md:col-span-2 flex justify-end">
              <button type="button" class="btn-mini-primary" @click="onAddBenefit(d.card.id)">+ 혜택 추가</button>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- 안내 -->
    <p class="text-xs text-slate-500 flex items-start gap-1.5 px-1">
      <svg class="mt-0.5 flex-shrink-0" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
      혜택 가치는 사용자가 입력한 추정치입니다. 카드사 약관에 따라 실제 혜택은 다를 수 있습니다.
    </p>
    </template>
  </div>
</template>

<style scoped>
.form-input-sm {
  @apply rounded-md border-slate-300 text-xs py-1.5 focus:border-brand-500 focus:ring-brand-500;
}
.suffix {
  position: absolute;
  right: 0.5rem;
  top: 50%;
  transform: translateY(-50%);
  font-size: 11px;
  color: rgb(148 163 184);
  pointer-events: none;
}
.btn-primary {
  @apply px-4 py-2 rounded-md bg-brand-600 text-white text-sm font-medium hover:bg-brand-700 disabled:opacity-50;
}
.btn-mini {
  @apply px-2 py-0.5 rounded border border-slate-300 bg-white text-slate-600 text-xs hover:bg-slate-50;
}
.btn-mini-primary {
  @apply px-2 py-0.5 rounded bg-brand-600 text-white text-xs hover:bg-brand-700;
}
.btn-mini-danger {
  @apply px-2 py-0.5 rounded border border-rose-200 bg-white text-rose-600 text-xs hover:bg-rose-50;
}
.kind-chip {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 3px 11px; font-size: 12px; border-radius: 9999px;
  border: 1px solid rgb(203 213 225); background: #fff; color: rgb(71 85 105);
  cursor: pointer; transition: all .12s;
}
.kind-chip:hover:not(:disabled) { border-color: rgb(100 116 139); color: rgb(15 23 42); }
.kind-chip:disabled { opacity: .45; cursor: not-allowed; }
.kind-chip-on, .kind-chip-on:hover:not(:disabled) { color: #fff; font-weight: 600; }
.kind-dot { display: inline-block; width: 8px; height: 8px; border-radius: 9999px; }
.card-visual {
  min-height: 200px;
}
.card-chip {
  width: 30px;
  height: 22px;
  border-radius: 5px;
  background: linear-gradient(135deg, #f5deb3 0%, #d4af37 100%);
  box-shadow: inset 0 0 0 1px rgba(0,0,0,0.15);
}
.pm-chip:disabled { opacity: 0.4; cursor: not-allowed; }
.card-action {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  background: rgba(255,255,255,0.18);
  color: #fff;
  font-size: 12px;
  cursor: pointer;
  border: none;
  display: inline-grid;
  place-items: center;
}
.card-action:hover { background: rgba(255,255,255,0.28); }
.benefit-badge {
  display: inline-block;
  padding: 1px 8px;
  border-radius: 9999px;
  font-size: 10.5px;
  font-weight: 500;
}
.pm-chip {
  display: inline-block;
  padding: 3px 9px;
  border: 1px solid rgb(226 232 240);
  border-radius: 9999px;
  background: #fff;
  color: rgb(71 85 105);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.12s ease;
}
.pm-chip:hover {
  background: rgb(248 250 252);
  border-color: rgb(148 163 184);
  color: rgb(15 23 42);
}
.pm-chip-active,
.pm-chip-active:hover {
  background: rgb(37 99 235);
  border-color: rgb(37 99 235);
  color: #fff;
}
.pm-chip-sm {
  padding: 2px 7px;
  font-size: 10.5px;
}
.b-ok { background: rgb(220 252 231); color: rgb(21 128 61); }
.b-pending { background: rgb(241 245 249); color: rgb(71 85 105); }
.fade-enter-active, .fade-leave-active { transition: opacity 0.2s ease; }
.fade-enter-from, .fade-leave-to { opacity: 0; }
</style>
