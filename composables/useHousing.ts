// 주택 자산 컴포저블 — housingRepo 위의 계산·액션 레이어.
// 대출 본체는 useLoans가 단일 원천이다. 여기서는 Loan.houseId로 연결된 대출 잔액만 읽고,
// 주택을 지울 때 연결(houseId)만 풀어 준다(대출은 대출 메뉴에 남는다).
import { computed } from 'vue'
import { createId } from '~/utils/id'
import { todayYmd } from '~/utils/format'
import { housingRepo, defaultHousingState } from '~/repositories/housingRepository'
import { useFamily } from '~/composables/useFamily'
import { useLoans } from '~/composables/useLoans'
import { localOnly } from '~/utils/syncEngine'
import {
  houseSummary,
  priceHistoryRows,
  type House,
  type HouseSummary,
  type LoanPayment,
  type HousingScenarios,
  type HousingAssumptions,
  type PricePoint,
  type PriceSource,
  type LoanEvent,
  type HoldingCost,
  type HoldingCostKind
} from '~/utils/housingData'
import { eventFromDraft, refinancedLoan, revertPatch, type EventDraft, type RefinanceDraft } from '~/utils/housingHistory'
import { splitKey } from '~/utils/housingLedger'
import type { Loan } from '~/composables/useLoans'

const state = housingRepo.state

/** 활성 가족 멤버의 주택만 (매도 완료 포함) */
const visibleHouses = computed<House[]>(() => {
  const fam = useFamily()
  return state.value.houses.filter((h) => fam.isMemberActive(h.memberId))
})

const summaries = computed<HouseSummary[]>(() => {
  const { state: loanState } = useLoans()
  const today = todayYmd()
  return visibleHouses.value.map((h) => houseSummary(h, state.value.prices, loanState.value.loans, today))
})

/** 보유 중(매도 안 한) 주택 합계 */
const totals = computed(() => {
  const held = summaries.value.filter((s) => !s.house.soldAt)
  const price = held.reduce((a, s) => a + s.current.price, 0)
  const loan = held.reduce((a, s) => a + s.loanBalance, 0)
  return { count: held.length, price, loan, equity: price - loan, ltv: price > 0 ? (loan / price) * 100 : null }
})

function summaryOf(id: string): HouseSummary | undefined {
  return summaries.value.find((s) => s.house.id === id)
}

function historyOf(id: string) {
  const h = state.value.houses.find((x) => x.id === id)
  return h ? priceHistoryRows(h, state.value.prices) : []
}

export type HouseInput = Omit<House, 'id'>

function addHouse(input: HouseInput, initialPrice?: { price: number; date: string; source: PriceSource } | null): House {
  const fam = useFamily()
  const house: House = { ...input, id: createId('h_'), memberId: input.memberId ?? fam.primaryMemberId.value ?? undefined }
  const prices = initialPrice
    ? [...state.value.prices, { id: createId('hp_'), houseId: house.id, ...initialPrice }]
    : state.value.prices
  state.value = { ...state.value, houses: [...state.value.houses, house], prices }
  return house
}

function updateHouse(id: string, patch: Partial<HouseInput>): boolean {
  const idx = state.value.houses.findIndex((h) => h.id === id)
  if (idx === -1) return false
  const houses = state.value.houses.slice()
  houses[idx] = { ...houses[idx], ...patch, id }
  state.value = { ...state.value, houses }
  return true
}

/** 주택과 그 시세·보유비용을 지운다. 연결된 대출은 houseId만 해제한다. 해제한 대출 수를 돌려준다 */
function removeHouse(id: string): { removed: boolean; unlinkedLoans: number } {
  if (!state.value.houses.some((h) => h.id === id)) return { removed: false, unlinkedLoans: 0 }
  const loans = useLoans()
  const linked = loans.state.value.loans.filter((l) => l.houseId === id)
  for (const l of linked) loans.updateLoan(l.id, { houseId: undefined })
  state.value = {
    ...state.value,
    houses: state.value.houses.filter((h) => h.id !== id),
    prices: state.value.prices.filter((p) => p.houseId !== id),
    costs: state.value.costs.filter((c) => c.houseId !== id)
  }
  return { removed: true, unlinkedLoans: linked.length }
}

/** 같은 날짜의 시세 기록(매입 행 제외) */
function priceOnDate(houseId: string, date: string): PricePoint | undefined {
  return state.value.prices.find((p) => p.houseId === houseId && p.date === date)
}

/**
 * 시세 기록 추가. 기존 행은 덮어쓰지 않는다. 같은 날짜 기록이 있으면 replace=true일 때만 교체한다.
 * 결과: 'added' | 'replaced' | 'conflict'
 */
function addPrice(houseId: string, point: { date: string; price: number; source: PriceSource }, replace = false): 'added' | 'replaced' | 'conflict' {
  const same = priceOnDate(houseId, point.date)
  if (same && !replace) return 'conflict'
  const rest = same ? state.value.prices.filter((p) => p.id !== same.id) : state.value.prices
  const next: PricePoint = { id: same?.id ?? createId('hp_'), houseId, ...point }
  state.value = { ...state.value, prices: [...rest, next] }
  return same ? 'replaced' : 'added'
}

function removePrice(id: string): boolean {
  const before = state.value.prices.length
  state.value = { ...state.value, prices: state.value.prices.filter((p) => p.id !== id) }
  return state.value.prices.length < before
}

/** 실납부 기록 — 같은 대출·회차 기록이 있으면 교체한다(회차당 1건) */
function recordPayment(loanId: string, p: Omit<LoanPayment, 'id' | 'loanId'>): LoanPayment {
  const same = state.value.payments.find((x) => x.loanId === loanId && x.seq === p.seq)
  const rec: LoanPayment = { id: same?.id ?? createId('lp_'), loanId, ...p }
  state.value = { ...state.value, payments: [...state.value.payments.filter((x) => x !== same), rec] }
  return rec
}

function removePayment(id: string): boolean {
  const before = state.value.payments.length
  state.value = { ...state.value, payments: state.value.payments.filter((x) => x.id !== id) }
  return state.value.payments.length < before
}

// ── 대출 조건 변경 이력 (설계 §4-4) ──

/** 이력 기록 — 이미 일어난 금리·방식 변경과 만기 연장은 대출 메뉴 값도 함께 바꾼다(utils/housingHistory.ts) */
function addLoanEvent(loan: Loan, draft: EventDraft): LoanEvent | null {
  const r = eventFromDraft(draft, loan, todayYmd())
  if (!r) return null
  const ev = { id: createId('le_'), loanId: loan.id, ...r.body } as LoanEvent
  state.value = { ...state.value, loanEvents: [...state.value.loanEvents, ev] }
  if (Object.keys(r.loanPatch).length) useLoans().updateLoan(loan.id, r.loanPatch)
  return ev
}

/** 이력 삭제 — 그 이력이 바꾼 대출 값이 그대로면 되돌린다 */
function removeLoanEvent(id: string): boolean {
  const ev = state.value.loanEvents.find((e) => e.id === id)
  if (!ev) return false
  const loans = useLoans()
  const loan = loans.state.value.loans.find((l) => l.id === ev.loanId)
  const patch = loan ? revertPatch(ev, loan, state.value.loanEvents) : {}
  state.value = { ...state.value, loanEvents: state.value.loanEvents.filter((e) => e.id !== id) }
  if (loan && Object.keys(patch).length) loans.updateLoan(loan.id, patch)
  return true
}

/** 계획으로 저장한 이력을 '실제로 함'으로 바꾼다(날짜가 오늘 이전일 때만 의미가 있다) */
function markEventDone(id: string): boolean {
  const idx = state.value.loanEvents.findIndex((e) => e.id === id && e.planned)
  if (idx === -1) return false
  const next = state.value.loanEvents.slice()
  next[idx] = { ...next[idx], planned: undefined }
  state.value = { ...state.value, loanEvents: next }
  return true
}

/**
 * 대환 — 새 대출을 만들고(실행일부터 계산), 기존 대출은 만기 처리(잔액 0)한 뒤 두 대출을 잇는다.
 * 기존 대출의 이력에 '대환' 기록을 남긴다. 새 대출을 돌려준다.
 */
function refinance(old: Loan, d: RefinanceDraft): Loan {
  const loans = useLoans()
  const created = loans.addLoan(refinancedLoan(old, d))
  loans.updateLoan(old.id, {
    status: '만기', balance: 0, balanceAsOf: d.date,
    note: [old.note, `${d.date} 대환 → ${created.institution || created.product}`].filter(Boolean).join(' · ')
  })
  const ev: LoanEvent = { id: createId('le_'), loanId: old.id, date: d.date, kind: 'refinance', newLoanId: created.id }
  // 대환 뒤로 잡아 둔 기존 대출의 계획(예정 중도상환 등)은 더 이상 의미가 없어 지운다
  const kept = state.value.loanEvents.filter((e) => !(e.loanId === old.id && e.planned && e.date > d.date))
  state.value = { ...state.value, loanEvents: [...kept, ev] }
  return created
}

// ── 가계부 거래 연동 (설계 §8) ──

/**
 * 원리금 한 건 출금을 원금/이자로 나누고, 그 회차의 실납부 기록으로도 연결한다.
 * 같은 회차에 직접 입력한 기록이 있으면 거래 연결로 바꾼다(거래 연결 우선 — §8-4).
 */
function splitTx(txId: string, date: string, loanId: string, seq: number, s: { principal: number; interest: number; fee: number }) {
  const key = splitKey(txId)
  const payments = state.value.payments.filter((p) => !(p.loanId === loanId && p.seq === seq) && p.txId !== key)
  const rec: LoanPayment = { id: createId('lp_'), loanId, seq, date, principal: s.principal, interest: s.interest, ...(s.fee ? { fee: s.fee } : {}), txId: key }
  state.value = {
    ...state.value,
    txSplits: { ...state.value.txSplits, [key]: { loanId, principal: s.principal, interest: s.interest, ...(s.fee ? { fee: s.fee } : {}) } },
    payments: [...payments, rec]
  }
}

/** 분할 해제 — 이 거래로 만든 실납부 기록도 지운다 */
function unsplitTx(txId: string) {
  const key = splitKey(txId)
  const { [key]: _drop, ...rest } = state.value.txSplits
  state.value = { ...state.value, txSplits: rest, payments: state.value.payments.filter((p) => p.txId !== key) }
}

/** 거래를 주택 보유비용(재산세·관리비 등)으로 기록. 같은 거래 기록이 있으면 바꾼다 */
function linkCost(txId: string, houseId: string, date: string, kind: HoldingCostKind, amount: number) {
  const key = splitKey(txId)
  const same = state.value.costs.find((c) => c.txId === key)
  const rec: HoldingCost = { id: same?.id ?? createId('hc_'), houseId, date, kind, amount, txId: key }
  state.value = { ...state.value, costs: [...state.value.costs.filter((c) => c !== same), rec] }
}

function unlinkCost(txId: string) {
  const key = splitKey(txId)
  state.value = { ...state.value, costs: state.value.costs.filter((c) => c.txId !== key) }
}

/** 시나리오 상승률·구간 저장(시뮬레이션 탭에서 고친 값을 다음에도 쓴다) */
function setScenarios(patch: Partial<HousingScenarios>) {
  state.value = { ...state.value, scenarios: { ...state.value.scenarios, ...patch } }
}

function setAssumptions(patch: Partial<HousingAssumptions>) {
  state.value = { ...state.value, assumptions: { ...state.value.assumptions, ...patch } }
}

function resetToDefaultsHere() {
  state.value = defaultHousingState()
}

// 초기화는 이 기기에만 적용한다 (utils/syncEngine.ts localOnly)
function resetToDefaults() {
  return localOnly(() => resetToDefaultsHere())
}

export function useHousing() {
  return {
    state,
    visibleHouses,
    summaries,
    totals,
    summaryOf,
    historyOf,
    addHouse,
    updateHouse,
    removeHouse,
    priceOnDate,
    addPrice,
    removePrice,
    recordPayment,
    removePayment,
    setScenarios,
    setAssumptions,
    addLoanEvent,
    removeLoanEvent,
    markEventDone,
    splitTx,
    unsplitTx,
    linkCost,
    unlinkCost,
    refinance,
    resetToDefaults
  }
}
