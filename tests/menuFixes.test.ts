// 2027-01-01 메뉴 검수에서 찾은 오류 9건의 회귀 테스트
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { nextTick } from 'vue'
import { useFamily } from '../composables/useFamily.ts'
import { useExpenses } from '../composables/useExpenses.ts'
import { useRecurring } from '../composables/useRecurring.ts'
import { useLoans } from '../composables/useLoans.ts'
import { useContracts } from '../composables/useContracts.ts'
import { useCalendarSources } from '../composables/useCalendarSources.ts'
import { usePaymentRefs } from '../composables/usePaymentRefs.ts'
import { cardsRepo } from '../repositories/cardsRepository.ts'
import { useCategoryRefs } from '../composables/useCategoryRefs.ts'
import { familyRepo, defaultFamilyState } from '../repositories/familyRepository.ts'
import { incomeExpenseRepo } from '../repositories/incomeExpenseRepository.ts'
import { loansRepo, defaultLoanState, normalizeLoan } from '../repositories/loansRepository.ts'
import { normalizeForSync } from '../repositories/createRepository.ts'
import { contractsRepo } from '../repositories/contractsRepository.ts'
import { recurringRepo, autoRulesRepo, unclassifiedCategoriesRepo } from '../repositories/featureRepositories.ts'
import { spendingGoalsRepo } from '../repositories/spendingGoalsRepository.ts'
import { savedFiltersRepo } from '../repositories/savedFiltersRepository.ts'
import { deductionRepo } from '../repositories/deductionRepository.ts'
import { normalizeSavedFilters } from '../utils/savedFilters.ts'
import { eventsForMonth, upcomingEvents, type CalendarSources } from '../utils/calendarEvents.ts'
import { currentTerm, renewedEnd, termMonths } from '../utils/contractRenewal.ts'
import { remapNameKeys, remapNameList } from '../utils/categoryRefs.ts'
import { addDaysYmd, dueDates, type RecurringRule } from '../utils/recurring.ts'
import { nextLunarOccurrence, nextYearlyOccurrence, parseYmd, toYmd } from '../utils/schedule.ts'
import { todayYmd } from '../utils/format.ts'

const H = 'm_husband', W = 'm_wife'
const fam = useFamily(), ex = useExpenses(), rec = useRecurring(), loans = useLoans()
const TODAY = todayYmd()

const rule = (over: Partial<RecurringRule> = {}): RecurringRule => ({
  id: 'r1', title: '구독', kind: '지출', category: '통신비', amount: 10000, paymentMethod: '현금', cycle: 'month', day: 5,
  startDate: '2026-01-05', endDate: '', enabled: true, auto: true, note: '', generatedThrough: '2026-06-30', lastRunAt: '', createdAt: '', ...over
})
const sources = (over: Partial<CalendarSources> = {}): CalendarSources => ({ loans: [], savings: [], contracts: [], anniversaries: [], recurring: [], ...over })
const contract = (over = {}) => ({ id: 'c1', title: '구독', counterparty: '', startDate: '2026-01-05', endDate: '', amount: 10000, cycle: '월', noticeDays: null, terminated: false, autoRenew: false, ...over })
const outflow = (src: CalendarSources, y: number, m: number) => eventsForMonth(src, y, m).filter((e) => e.outflow).reduce((s, e) => s + (e.amount ?? 0), 0)

beforeEach(async () => {
  familyRepo.state.value = defaultFamilyState()
  incomeExpenseRepo.state.value = []
  ex.transactions.value = []
  recurringRepo.state.value = []
  contractsRepo.state.value = []
  loansRepo.state.value = defaultLoanState()
  await nextTick()
})

// ── 1. 대출 금리 ──
test('대출: 금리를 비운 채 저장해도 숫자로 저장된다', () => {
  loans.updateLoan('l1', { rate: '' as unknown as number })
  assert.equal(loans.state.value.loans[0]!.rate, 0)
  const added = loans.addLoan({ ...defaultLoanState().loans[0]!, rate: '' as unknown as number })
  assert.equal(added.rate, 0)
})

test('대출: 이미 깨진 채 저장된 값도 불러올 때 고쳐진다', () => {
  const broken = { ...defaultLoanState().loans[0]!, rate: '', limit: null, monthlyPayment: undefined }
  const s = normalizeForSync('loans:state:v1', { baseDate: '2026-01-01', loans: [broken] }) as { loans: { rate: number; limit: number; monthlyPayment: number }[] }
  assert.deepEqual([s.loans[0]!.rate, s.loans[0]!.limit, s.loans[0]!.monthlyPayment], [0, 0, 0])
  assert.equal(normalizeLoan({ ...defaultLoanState().loans[0]!, rate: '3.45' as unknown as number }).rate, 3.45)
})

// ── 2. 구성원 삭제 ──
const addTx = (memberId: string, amount: number) =>
  ex.addTransaction({ date: '2026-12-10', description: `거래${amount}`, amount, category: '식비', paymentMethod: '현금', memberId })!

test('구성원 삭제: 거래가 화면에 남고 기준 멤버의 거래로 보인다', () => {
  const t = addTx(W, 48800)
  assert.equal(fam.heirOf(W)?.id, H)
  fam.removeMember(W)
  assert.equal(fam.isMemberActive(t.memberId), true)
  assert.equal(ex.displayOwnerOf(t), H)
  assert.equal(ex.transactions.value[0]!.memberId, W, '저장된 소속은 그대로')
})

test('구성원 삭제: 기준 멤버의 교체 저장이 삭제된 구성원의 거래를 지우지 않는다', () => {
  addTx(W, 48800)
  fam.removeMember(W)
  assert.equal(ex.countOfMember(H), 0)
  assert.equal(ex.ownerOf(ex.transactions.value[0]!), W)
})

test('구성원 삭제: 기준 멤버를 지우면 남은 첫 구성원이 이어받는다', () => {
  assert.equal(fam.heirOf(H)?.id, W)
  fam.removeMember(H)
  assert.equal(fam.resolveOwner(H), W)
  assert.equal(fam.resolveOwner(undefined), W)
})

test('체크를 끈 구성원의 거래는 여전히 숨긴다', () => {
  fam.toggleActive(W)
  assert.equal(fam.isMemberActive(W), false)
})

// ── 3. 정기 거래 껐다 켜기 ──
test('정기 거래: 다시 켜면 쉬던 기간은 건너뛰고 켠 날 분부터 만든다', () => {
  recurringRepo.state.value = [rule()]
  rec.updateRule('r1', { enabled: false }, '2026-06-30')
  assert.equal(rec.rules.value[0]!.pausedAt, '2026-06-30')
  rec.updateRule('r1', { enabled: true }, '2027-01-05')
  assert.deepEqual(dueDates(rec.rules.value[0]!, '2027-01-05'), ['2027-01-05'])
  assert.equal(rec.runDue({ today: '2027-01-05' }).created, 1)
})

test('정기 거래: 끈 날을 모르는 예전 규칙도 쉬던 분을 만들지 않는다', () => {
  recurringRepo.state.value = [rule({ enabled: false })]
  rec.updateRule('r1', { enabled: true }, '2027-01-01')
  assert.deepEqual(dueDates(rec.rules.value[0]!, '2027-01-01'), [])
})

test('정기 거래: 같은 날 껐다 켜면 입력 대기 중이던 분이 남고, 끄지 않은 수정은 기준선을 바꾸지 않는다', () => {
  recurringRepo.state.value = [rule({ auto: false })]
  rec.updateRule('r1', { enabled: false }, '2026-08-10')
  rec.updateRule('r1', { enabled: true }, '2026-08-10')
  assert.deepEqual(dueDates(rec.rules.value[0]!, '2026-08-10'), ['2026-07-05', '2026-08-05'])
  rec.updateRule('r1', { amount: 20000 }, '2026-08-10')
  assert.equal(rec.rules.value[0]!.generatedThrough, '2026-06-30')
})

// ── 4. 캘린더 중복 ──
test('캘린더: 계약에서 가져온 정기 거래는 한 번만 센다', () => {
  const linked = rule({ origin: 'contract:c1' })
  const src = sources({ contracts: [contract()], recurring: [linked] })
  assert.equal(outflow(src, 2027, 1), 10000)
  assert.deepEqual(eventsForMonth(src, 2027, 1).map((e) => e.type), ['recurring-out'])
  // 꺼진 규칙, 기간이 끝난 규칙, 연결되지 않은 규칙은 계약 결제를 대신하지 않는다
  assert.equal(outflow(sources({ contracts: [contract()], recurring: [{ ...linked, enabled: false }] }), 2027, 1), 10000)
  assert.equal(outflow(sources({ contracts: [contract()], recurring: [{ ...linked, endDate: '2026-12-31' }] }), 2027, 1), 10000)
  assert.equal(outflow(sources({ contracts: [contract()], recurring: [rule()] }), 2027, 1), 20000)
})

test('캘린더: 대출에서 가져온 정기 거래도 한 번만 세고 만기 일정은 남는다', () => {
  const loan = { id: 'x', product: '신용', institution: 'A', payDay: 20, monthlyPayment: 500000, maturityDate: '2027-01-20', status: '정상', balance: 1000000 }
  const ev = eventsForMonth(sources({ loans: [loan], recurring: [rule({ origin: 'loan:x', amount: 500000, day: 25 })] }), 2027, 1)
  assert.deepEqual(ev.map((e) => e.type).sort(), ['loan-maturity', 'recurring-out'])
})

// ── 5. 카테고리 이름 변경·삭제 ──
const seedRefs = () => {
  recurringRepo.state.value = [rule({ category: '의료' }), rule({ id: 'r2', category: '통신비' })]
  autoRulesRepo.state.value = [{ id: 'a1', keyword: '약국', mode: 'contains', category: '의료', paymentMethod: '', tags: [], enabled: true, hits: 0, createdAt: '' }]
  unclassifiedCategoriesRepo.state.value = ['기타', '의료']
  spendingGoalsRepo.state.value = { monthly: 0, overrides: { quarter: null, half: null, year: null }, categories: { 의료: 50000, 식비: 1000 } }
  deductionRepo.state.value = { ...deductionRepo.state.value, categoryMap: { 의료: 'default' } }
  savedFiltersRepo.state.value = normalizeSavedFilters([{ id: 'f1', name: '병원', values: { category: '의료', categories: ['의료', '식비'] } }])
}

test('카테고리 이름 변경: 정기 거래·분류 규칙·예산·필터가 새 이름을 따라간다', () => {
  seedRefs()
  const refs = useCategoryRefs()
  assert.equal(refs.countRules('의료'), 2)
  refs.renameRefs('의료', '병원비')
  assert.deepEqual(rec.rules.value.map((r) => r.category), ['병원비', '통신비'])
  assert.equal(autoRulesRepo.state.value[0]!.category, '병원비')
  assert.deepEqual(unclassifiedCategoriesRepo.state.value, ['기타', '병원비'])
  assert.deepEqual(spendingGoalsRepo.state.value.categories, { 식비: 1000, 병원비: 50000 })
  assert.deepEqual(deductionRepo.state.value.categoryMap, { 병원비: 'default' })
  assert.equal(savedFiltersRepo.state.value[0]!.values.category, '병원비')
  assert.deepEqual(savedFiltersRepo.state.value[0]!.values.categories, ['병원비', '식비'])
})

test('카테고리 삭제: 규칙은 기타로 옮기고 예산·필터 조건은 지운다', () => {
  seedRefs()
  useCategoryRefs().removeRefs('의료', '기타')
  assert.deepEqual(rec.rules.value.map((r) => r.category), ['기타', '통신비'])
  assert.equal(autoRulesRepo.state.value[0]!.category, '기타')
  assert.deepEqual(spendingGoalsRepo.state.value.categories, { 식비: 1000 })
  assert.equal(savedFiltersRepo.state.value[0]!.values.category, 'all')
  assert.deepEqual(savedFiltersRepo.state.value[0]!.values.categories, ['식비'])
})

test('이름 바꾸기 도우미: 새 이름에 값이 있으면 지키고, 해당 없으면 받은 값을 그대로 돌려준다', () => {
  assert.deepEqual(remapNameKeys({ a: 1, b: 2 }, 'a', 'b'), { b: 2 })
  const list = ['x']
  assert.equal(remapNameList(list, 'a', 'b'), list)
  assert.deepEqual(remapNameList(['a', 'b'], 'a', 'b'), ['b'])
})

test('결제수단 이름 변경: 정기 거래가 새 이름으로 입력된다', () => {
  recurringRepo.state.value = [rule({ paymentMethod: '신한카드', generatedThrough: '2026-12-31' }), rule({ id: 'r2', enabled: false })]
  assert.equal(rec.countByPayment('신한카드'), 1)
  assert.equal(rec.remapPayment('신한카드', '신한 체크'), 1)
  assert.deepEqual(rec.rules.value.map((r) => r.paymentMethod), ['신한 체크', '현금'])
  assert.equal(rec.rules.value[0]!.generatedThrough, '2026-12-31', '처리 기준선은 그대로')
  rec.runDue({ today: '2027-01-05' })
  assert.equal(incomeExpenseRepo.state.value[0]!.paymentMethod, '신한 체크')
  assert.equal(rec.remapPayment('없는카드', '기타'), 0)
})

const seedPaymentRefs = () => {
  const auto = (id: string, over = {}) => ({ id, keyword: id, mode: 'contains' as const, category: '식비', paymentMethod: '', tags: [], enabled: true, hits: 0, createdAt: '', ...over })
  autoRulesRepo.state.value = [auto('a1', { paymentMethod: '신한카드' }), auto('a2', { whenPayments: ['신한카드', '현금'] }), auto('a3')]
  savedFiltersRepo.state.value = normalizeSavedFilters([{ id: 'f1', name: '신한', values: { payment: '신한카드', payments: ['신한카드', '현금'] } }])
  deductionRepo.state.value = { ...deductionRepo.state.value, paymentMap: { 신한카드: 'default' } }
  const base = cardsRepo.state.value.cards[0]!
  cardsRepo.state.value = { ...cardsRepo.state.value, cards: [{ ...base, id: 'k1', linkedPaymentMethods: ['신한카드', '현금'] }, { ...base, id: 'k2', linkedPaymentMethods: undefined }] }
}

test('결제수단 이름 변경: 분류 규칙·필터·소득공제 구분·카드 연결이 새 이름을 따라간다', () => {
  seedPaymentRefs()
  const untouched = autoRulesRepo.state.value[2]
  usePaymentRefs().renamePaymentRefs('신한카드', '신한 체크')
  const rules = autoRulesRepo.state.value
  assert.equal(rules[0]!.paymentMethod, '신한 체크')
  assert.equal('whenPayments' in rules[0]!, false, '없던 조건을 만들지 않는다')
  assert.deepEqual(rules[1]!.whenPayments, ['신한 체크', '현금'])
  assert.deepEqual(rules[2], untouched)
  assert.equal(savedFiltersRepo.state.value[0]!.values.payment, '신한 체크')
  assert.deepEqual(savedFiltersRepo.state.value[0]!.values.payments, ['신한 체크', '현금'])
  assert.deepEqual(deductionRepo.state.value.paymentMap, { '신한 체크': 'default' })
  assert.deepEqual(cardsRepo.state.value.cards.map((c) => c.linkedPaymentMethods), [['신한 체크', '현금'], undefined])
})

test('이름 변경: 거래내역에 걸어 둔 필터도 따라간다', () => {
  ex.filters.payment = '신한카드'
  ex.filters.category = '의료'
  ex.remapPayment('신한카드', '신한 체크')
  ex.remapPayment('다른카드', '기타결제')
  ex.remapCategory('의료', '병원비')
  assert.deepEqual([ex.filters.payment, ex.filters.category], ['신한 체크', '병원비'])
  ex.filters.payment = 'all'
  ex.filters.category = 'all'
})

test('결제수단 삭제: 규칙의 지정과 필터 조건은 풀고, 규칙 조건과 카드 연결은 남긴다', () => {
  seedPaymentRefs()
  usePaymentRefs().removePaymentRefs('신한카드')
  assert.equal(autoRulesRepo.state.value[0]!.paymentMethod, '')
  assert.deepEqual(autoRulesRepo.state.value[1]!.whenPayments, ['신한카드', '현금'])
  assert.equal(savedFiltersRepo.state.value[0]!.values.payment, 'all')
  assert.deepEqual(savedFiltersRepo.state.value[0]!.values.payments, ['현금'])
  assert.deepEqual(cardsRepo.state.value.cards[0]!.linkedPaymentMethods, ['신한카드', '현금'])
})

// ── 6. 아직 오지 않은 기념일 ──
test('기념일: 원래 날짜가 미래면 그 날짜가 첫 발생일', () => {
  const from = parseYmd('2027-01-01')!
  assert.equal(toYmd(nextYearlyOccurrence('2028-05-05', from)!), '2028-05-05')
  assert.equal(toYmd(nextLunarOccurrence('2028-05-05', from)!), '2028-05-05')
  assert.equal(toYmd(nextYearlyOccurrence('2020-05-05', from)!), '2027-05-05')
})

test('캘린더: 기념일은 원래 연도부터 표시한다', () => {
  for (const calendar of ['solar', 'lunar']) {
    const src = sources({ anniversaries: [{ id: 'a', title: '결혼식', date: '2028-05-05', calendar, repeatYearly: true, person: '' }] })
    const count = (y: number) => Array.from({ length: 12 }, (_, i) => eventsForMonth(src, y, i + 1).length).reduce((a, b) => a + b, 0)
    assert.deepEqual([count(2027), count(2028), count(2029)], [0, 1, 1], calendar)
  }
})

// ── 7. 자동 갱신 계약 ──
test('계약 기간: 같은 길이만큼 이어지고 말일은 말일로', () => {
  assert.equal(termMonths('2025-12-20', '2026-12-20'), 12)
  assert.equal(termMonths('2026-01-01', '2026-12-31'), 12)
  assert.equal(termMonths('', '2026-12-31'), 12)
  assert.equal(renewedEnd('2026-01-01', '2026-06-30', 1), '2026-12-31')
  assert.deepEqual(currentTerm('2024-12-20', '2025-12-20', '2027-01-01'), { startDate: '2026-12-21', endDate: '2027-12-20', renewals: 2 })
  assert.equal(currentTerm('2025-12-20', '2026-12-20', '2026-12-20').renewals, 0)
})

test('계약: 자동 갱신이면 종료일이 지나도 진행 중이고, 아니면 만료', () => {
  const c = useContracts()
  const base = { startDate: addDaysYmd(TODAY, -400), endDate: addDaysYmd(TODAY, -35), amount: 30000 }
  c.addContract({ ...base, title: '자동', autoRenew: true })
  c.addContract({ ...base, title: '일반' })
  const by = (t: string) => c.views.value.find((v) => v.contract.title === t)!
  assert.equal(by('자동').status, '진행중')
  assert.equal(by('자동').renewals, 1)
  assert.ok(by('자동').daysLeft! > 0)
  assert.equal(by('일반').status, '만료')
  assert.equal(c.summary.value.monthlyTotal, 30000)
})

test('캘린더: 자동 갱신 계약은 결제·갱신일·통보 기한이 계속 나온다', () => {
  const c = contract({ startDate: '2025-12-20', endDate: '2026-12-20', noticeDays: 30 })
  assert.deepEqual(eventsForMonth(sources({ contracts: [c] }), 2027, 12), [])
  const auto = sources({ contracts: [{ ...c, autoRenew: true }] })
  assert.deepEqual(eventsForMonth(auto, 2027, 12).map((e) => e.type), ['contract-end', 'contract-pay'])
  assert.deepEqual(eventsForMonth(auto, 2027, 11).map((e) => e.type), ['contract-pay', 'contract-notice'].sort((a) => (a === 'contract-notice' ? -1 : 1)))
})

// ── 8. 앞으로 30일 ──
test('캘린더: 1월 31일에도 3월 초 일정까지 나온다', () => {
  const src = sources({ recurring: [rule({ day: 1 }), rule({ id: 'r3', title: '이틀', day: 2 }), rule({ id: 'r4', title: '사흘', day: 3 })] })
  const dates = (today: string) => upcomingEvents((y, m) => eventsForMonth(src, y, m), today, 30).map((e) => e.date)
  assert.deepEqual(dates('2027-01-31'), ['2027-02-01', '2027-02-02', '2027-02-03', '2027-03-01', '2027-03-02'])
  assert.deepEqual(dates('2026-12-15'), ['2027-01-01', '2027-01-02', '2027-01-03'])
})

// ── 9. 예시 대출 ──
test('예시 대출: 캘린더에서 빠지고, 고치면 실제 대출로 센다', () => {
  const { sources: src } = useCalendarSources()
  assert.equal(loans.visibleLoans.value.length, 5)
  assert.equal(src.value.loans.length, 0)
  loans.updateLoan('l1', { payDay: null })
  assert.equal(src.value.loans.length, 0, '내용이 같으면 예시')
  loans.updateLoan('l1', { balance: 300_000_000 })
  loans.updateLoan('l2', { payDay: 10 })
  assert.deepEqual(src.value.loans.map((l) => l.id), ['l1', 'l2'])
})
