import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CAR_PLAN_KEY, CAR_PURCHASE_KEY, MAX_CAR_FILE_CHARS, applyCarImport, buildCarDataFile, defaultCarPlan, defaultCarPurchase,
  isCarKey, mergeCarRaw, mergePlan, mergePurchase, normalizeCarRaw, normalizePlanState, normalizePurchaseState, parseCarData,
  type CarBundle
} from '../utils/carData.ts'
import { MAX_QUOTES, makeQuote } from '../utils/carPurchase.ts'
import { MAX_CANDIDATES, newCandidate } from '../utils/carPlan.ts'

const cand = (id: string, price = 30_000_000, name = id) => ({ ...newCandidate(id, name), price })
const quote = (id: string, day: number) => makeQuote(id, id, defaultCarPurchase().input, new Date(Date.UTC(2026, 9, day)))
function bundle(over: Partial<CarBundle> = {}): CarBundle {
  return { plan: defaultCarPlan(), purchase: defaultCarPurchase(), ...over }
}
const file = (b: CarBundle) => JSON.stringify(buildCarDataFile(b))

// ── 정규화 ──
test('계획 정규화: 쓰레기 입력은 기본값, 후보는 항상 1개 이상', () => {
  for (const raw of [null, undefined, 'x', 5, [], {}, { candidates: 'no' }, { candidates: [null, 3, {}] }]) {
    const p = normalizePlanState(raw)
    assert.equal(p.candidates.length, 1, JSON.stringify(raw))
    assert.equal(p.holdYears, 5)
  }
})

test('후보 정규화: 숫자·열거형·문자열 방어, 중복 id·개수 한도', () => {
  const p = normalizePlanState({
    holdYears: -3, annualKm: 'a', readyFunds: Infinity,
    candidates: [
      { id: 'a', price: '3천', discount: -5, fuel: '증기', payMethod: '외상', name: 'x'.repeat(100), note: 'y'.repeat(500), loanMonths: 48 },
      { id: 'a', price: 1 },                          // 중복 id
      ...[1, 2, 3, 4, 5].map((n) => ({ id: 'c' + n, price: n }))
    ]
  })
  assert.equal(p.holdYears, 5)
  assert.equal(p.annualKm, 12000)
  assert.equal(p.readyFunds, 0)
  assert.equal(p.candidates.length, MAX_CANDIDATES)
  const a = p.candidates[0]
  assert.equal(a.price, 0)            // 문자열 → 기본값
  assert.equal(a.discount, 0)         // 음수 → 기본값
  assert.equal(a.fuel, '가솔린')
  assert.equal(a.payMethod, '할부')
  assert.equal(a.name.length, 30)
  assert.equal(a.note.length, 100)
  assert.equal(a.loanMonths, 48)      // 정상 값은 보존
  assert.equal(new Set(p.candidates.map((c) => c.id)).size, p.candidates.length)
})

test('구매 상태 정규화: 부분 저장값 복구, 손상 견적 제거, 중복 id 제거', () => {
  const s = normalizePurchaseState({
    input: { common: { price: 123 } },
    quotes: [null, { id: 1 }, { id: 'q', name: 'Q', savedAt: '2026-10-01T00:00:00.000Z', input: { common: { price: 7 } } }, { id: 'q', name: 'dup', savedAt: 'x', input: {} }],
    promo: { promo: 'cash', alt: 'zzz', offeredDiscount: -1 },
    checklist: 'broken'
  })
  assert.equal(s.input.common.price, 123)
  assert.equal(s.input.methods.autoFinance.termMonths, 60)
  assert.equal(s.quotes.length, 1)
  assert.equal(s.quotes[0].input.common.price, 7)
  assert.equal(s.promo.promo, 'autoFinance')
  assert.equal(s.promo.offeredDiscount, 0)
  assert.ok(s.checklist.length > 20)
})

test('견적 한도 초과는 오래된 것부터 제외하되 원래 순서 유지', () => {
  const quotes = Array.from({ length: 13 }, (_, i) => quote('q' + i, i + 1))
  const s = normalizePurchaseState({ quotes })
  assert.equal(s.quotes.length, MAX_QUOTES)
  assert.deepEqual(s.quotes.map((q) => q.id), quotes.slice(3).map((q) => q.id))
})

// ── 파일 읽기/쓰기 ──
test('내보내기 → 읽기 왕복: 내용이 동일하고 kind/app 표식이 있다', () => {
  const b = bundle()
  b.plan.candidates = [cand('a', 31_000_000), cand('b', 45_000_000)]
  b.purchase.input.common.price = 40_000_000
  b.purchase.quotes = [quote('q1', 1), quote('q2', 2)]
  const f = buildCarDataFile(b, new Date('2026-10-17T00:00:00Z'))
  assert.equal(f.kind, 'car-data')
  assert.equal(f.app, 'expense-tracker')
  assert.equal(f.exportedAt, '2026-10-17T00:00:00.000Z')
  const r = parseCarData(JSON.stringify(f))
  assert.ok(r.ok)
  assert.equal(r.source, 'car-data')
  assert.deepEqual(r.warnings, [])
  assert.deepEqual(r.plan, normalizePlanState(b.plan))
  assert.deepEqual(r.purchase, normalizePurchaseState(b.purchase))
  assert.deepEqual(r.summary, { candidates: 2, quotes: 2, checklist: b.purchase.checklist.length })
})

test('읽기 오류: 빈 파일, JSON 아님, 다른 앱, 객체 아님, data 없음, 다른 kind, 차량 키 없음, 과대 파일', () => {
  const bad = (text: string) => { const r = parseCarData(text); assert.equal(r.ok, false, text.slice(0, 40)); assert.ok(r.errors.length); return r }
  bad('')
  bad('   ')
  bad('{not json')
  bad('[1,2]')
  bad('"str"')
  bad(JSON.stringify({ app: 'other', data: {} }))
  bad(JSON.stringify({ app: 'expense-tracker' }))
  bad(JSON.stringify({ app: 'expense-tracker', kind: 'tx-data', data: {} }))
  bad(JSON.stringify({ app: 'expense-tracker', kind: 'car-data', data: { 'loans:state:v1': {} } }))
  bad('x'.repeat(MAX_CAR_FILE_CHARS + 1))
})

test('전체 백업 파일에서는 차량 키만 읽고 나머지는 무시 + 안내 경고', () => {
  const b = bundle()
  b.plan.candidates = [cand('a')]
  const backup = {
    app: 'expense-tracker', version: 1, exportedAt: 'x',
    data: {
      'loans:state:v1': { loans: [{ id: 'l1' }] },
      'expense:transactions:v1': [{ id: 't' }],
      [CAR_PLAN_KEY]: b.plan
    }
  }
  const r = parseCarData(JSON.stringify(backup))
  assert.ok(r.ok)
  assert.equal(r.source, 'backup')
  assert.ok(r.warnings.some((w) => w.includes('전체 백업')))
  assert.equal(r.plan?.candidates[0].id, 'a')
  assert.equal(r.purchase, null) // 파일에 없던 부분은 null
})

test('한도 초과·형식 오류 경고', () => {
  const plan = { candidates: Array.from({ length: 6 }, (_, i) => ({ id: 'c' + i })) }
  const quotes = Array.from({ length: 12 }, (_, i) => quote('q' + i, i + 1))
  const r = parseCarData(JSON.stringify({ app: 'expense-tracker', kind: 'car-data', version: 99, data: { [CAR_PLAN_KEY]: plan, [CAR_PURCHASE_KEY]: { quotes } } }))
  assert.ok(r.ok)
  assert.ok(r.warnings.some((w) => w.includes('초과 2대')))
  assert.ok(r.warnings.some((w) => w.includes('오래된 2개')))
  assert.ok(r.warnings.some((w) => w.includes('새로운 버전')))
  const r2 = parseCarData(JSON.stringify({ app: 'expense-tracker', kind: 'car-data', data: { [CAR_PLAN_KEY]: [1], [CAR_PURCHASE_KEY]: 'x' } }))
  assert.equal(r2.ok, false) // 둘 다 형식 오류 → 차량 데이터 없음
  assert.equal(r2.warnings.length, 2)
})

// ── 교체 / 병합 ──
test('교체: 파일에 있는 부분만 바꾸고 없는 부분은 현재 값을 유지', () => {
  const cur = bundle()
  cur.plan.candidates = [cand('mine', 20_000_000)]
  cur.purchase.input.common.price = 11
  const incoming = bundle()
  incoming.plan.candidates = [cand('theirs', 50_000_000)]
  const onlyPlan = parseCarData(JSON.stringify({ app: 'expense-tracker', kind: 'car-data', data: { [CAR_PLAN_KEY]: incoming.plan } }))
  const r = applyCarImport(cur, onlyPlan, 'replace')
  assert.deepEqual(r.bundle.plan.candidates.map((c) => c.id), ['theirs'])
  assert.equal(r.bundle.purchase.input.common.price, 11) // 구매 비용 비교는 그대로
  assert.equal(r.plan, true)
  assert.equal(r.purchase, false)
})

test('후보 병합: 합집합, 같은 id 는 파일 값, 비어 있는 기존 후보는 자리를 비운다', () => {
  const existing = { ...defaultCarPlan(), candidates: [cand('a', 1_000), newCandidate('blank', '후보 1')] }
  const incoming = { ...defaultCarPlan(), candidates: [cand('a', 2_000), cand('b', 3_000)] }
  const m = mergePlan(existing, incoming)
  assert.deepEqual(m.value.candidates.map((c) => [c.id, c.price]), [['a', 2_000], ['b', 3_000]])
  assert.ok(m.notes.some((n) => n.includes('덮어썼')))
})

test('후보 병합: 한도(4대) 초과분은 가져오지 않고 알려준다. 기존 후보는 지키고 숫자 설정도 유지', () => {
  const existing = { ...defaultCarPlan(), holdYears: 8, readyFunds: 5_000_000, candidates: [cand('a'), cand('b'), cand('c')] }
  const incoming = { ...defaultCarPlan(), holdYears: 2, candidates: [cand('d'), cand('e')] }
  const m = mergePlan(existing, incoming)
  assert.equal(m.value.candidates.length, MAX_CANDIDATES)
  assert.deepEqual(m.value.candidates.map((c) => c.id), ['a', 'b', 'c', 'd'])
  assert.ok(m.notes.some((n) => n.includes('1대')))
  assert.equal(m.value.holdYears, 8) // 기존이 채워져 있으면 기존 설정
})

test('후보 병합: 기존이 비어 있으면(초기 상태) 파일의 숫자 설정을 가져온다', () => {
  const incoming = { ...defaultCarPlan(), holdYears: 7, annualKm: 20000, candidates: [cand('x')] }
  const m = mergePlan(defaultCarPlan(), incoming)
  assert.equal(m.value.holdYears, 7)
  assert.equal(m.value.annualKm, 20000)
  assert.deepEqual(m.value.candidates.map((c) => c.id), ['x'])
})

test('구매 병합: 견적 합집합 + 한도 초과 시 오래된 것 제외', () => {
  const ex = { ...defaultCarPurchase(), quotes: Array.from({ length: 8 }, (_, i) => quote('e' + i, i + 1)) }
  const inc = { ...defaultCarPurchase(), quotes: [quote('e0', 20), ...Array.from({ length: 4 }, (_, i) => quote('n' + i, 10 + i))] }
  const m = mergePurchase(ex, inc)
  assert.equal(m.value.quotes.length, MAX_QUOTES)
  assert.ok(m.value.quotes.some((q) => q.id === 'n3'))
  assert.equal(m.value.quotes.find((q) => q.id === 'e0')!.savedAt, quote('e0', 20).savedAt) // 같은 id 는 파일 값
  assert.ok(m.notes.some((n) => n.includes('제외')))
})

test('구매 병합: 체크리스트는 id 합집합, 기존 진행 내용은 손대지 않은 파일 항목으로 덮지 않는다', () => {
  const ex = defaultCarPurchase()
  const inc = defaultCarPurchase()
  ex.checklist[0] = { ...ex.checklist[0], status: 'confirmed', amount: 500_000 }          // 내가 진행한 항목
  inc.checklist[1] = { ...inc.checklist[1], status: 'applied', source: '카드사' }         // 파일에서 진행된 항목
  inc.checklist.push({ id: 'c-new', category: 'card', title: '직접 추가', status: 'inProgress', amount: 1, source: '', deadline: '', note: '', url: '', custom: true })
  const m = mergePurchase(ex, inc)
  const byId = new Map(m.value.checklist.map((c) => [c.id, c]))
  assert.equal(byId.get(ex.checklist[0].id)!.status, 'confirmed') // 파일은 미확인 → 기존 유지
  assert.equal(byId.get(inc.checklist[1].id)!.status, 'applied')  // 파일 값 채택
  assert.ok(byId.has('c-new'))                                    // 파일에만 있던 사용자 항목 추가
  assert.equal(m.value.checklist.length, ex.checklist.length + 1)
})

test('구매 병합: 입력 중인 비교 값은 유지, 비어 있으면 파일 값', () => {
  const filled = defaultCarPurchase(); filled.input.common.price = 40_000_000; filled.confirmedOnly = true
  const other = defaultCarPurchase(); other.input.common.price = 99_000_000; other.promo.offeredDiscount = 7
  const keep = mergePurchase(filled, other).value
  assert.equal(keep.input.common.price, 40_000_000)
  assert.equal(keep.confirmedOnly, true)
  const take = mergePurchase(defaultCarPurchase(), other).value
  assert.equal(take.input.common.price, 99_000_000)
  assert.equal(take.promo.offeredDiscount, 7)
})

test('같은 파일을 병합으로 두 번 올려도 결과가 늘지 않는다 (멱등)', () => {
  const b = bundle()
  b.plan.candidates = [cand('a'), cand('b')]
  b.purchase.quotes = [quote('q1', 1)]
  const parsed = parseCarData(file(b))
  const once = applyCarImport(bundle(), parsed, 'merge').bundle
  const twice = applyCarImport(once, parsed, 'merge').bundle
  assert.deepEqual(twice.plan.candidates, once.plan.candidates)
  assert.deepEqual(twice.purchase.quotes, once.purchase.quotes)
  assert.equal(twice.purchase.checklist.length, once.purchase.checklist.length)
})

// ── 전체 백업(raw) 연동 ──
test('백업 raw 헬퍼: 차량 키 판별, 객체가 아니면 null, 정상 값은 정규화', () => {
  assert.ok(isCarKey(CAR_PLAN_KEY) && isCarKey(CAR_PURCHASE_KEY))
  assert.ok(!isCarKey('loans:state:v1'))
  for (const raw of [null, 'x', 3, [], undefined]) {
    assert.equal(normalizeCarRaw(CAR_PLAN_KEY, raw), null)
    assert.equal(mergeCarRaw(CAR_PURCHASE_KEY, defaultCarPurchase(), raw), null)
  }
  const n = normalizeCarRaw(CAR_PLAN_KEY, { candidates: [{ id: 'a', price: 5 }] }) as any
  assert.equal(n.candidates[0].price, 5)
  assert.equal(n.holdYears, 5)
})

test('백업 병합: 저장소에 기존 값이 없으면 백업 값을 그대로(정규화) 사용', () => {
  const m = mergeCarRaw(CAR_PLAN_KEY, null, { candidates: [{ id: 'z', price: 1 }] }) as any
  assert.deepEqual(m.candidates.map((c: any) => c.id), ['z'])
})

test('백업 병합: 기존 저장 raw 와 백업 raw 를 도메인 규칙으로 합친다 (배열을 통째로 덮지 않음)', () => {
  const existing = { candidates: [cand('a', 1_000)] }
  const m = mergeCarRaw(CAR_PLAN_KEY, existing, { candidates: [cand('b', 2_000)] }) as any
  assert.deepEqual(m.candidates.map((c: any) => c.id), ['a', 'b'])
  const pe = { quotes: [quote('q1', 1)] }
  const pm = mergeCarRaw(CAR_PURCHASE_KEY, pe, { quotes: [quote('q2', 2)] }) as any
  assert.deepEqual(pm.quotes.map((q: any) => q.id).sort(), ['q1', 'q2'])
})
