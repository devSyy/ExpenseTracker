import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeDeduction, emptyAmounts, taxSaving } from '../utils/cardDeduction.ts'
import { BUILTIN_RULES, type DeductionRules } from '../utils/deductionRules.ts'
import { explainDeduction, type ExplainInput, type TermKey } from '../utils/deductionExplain.ts'

const R = BUILTIN_RULES[2026]!
const M = 10_000
const amounts = (o: Partial<Record<'credit' | 'debit' | 'culture' | 'market' | 'transit', number>>) => ({ ...emptyAmounts(), ...o })

function input(usage: ReturnType<typeof amounts>, salary: number | null, extra: Partial<ExplainInput> = {}, rules: DeductionRules = R): ExplainInput {
  const res = computeDeduction(usage, salary, rules, extra.childCount ?? 0)
  return {
    res, rules, name: '남편', salary, childCount: 0, childCountIsDefault: true, marginalRatePct: 16.5,
    saving: taxSaving(res.deduction, 16.5), mode: 'actual', ...extra
  }
}
const row = (e: ReturnType<typeof explainDeduction>, label: string) => e.rows.find((r) => r.label.startsWith(label))?.value

// 설계 §6-6 예시 1과 같은 값: 총급여 6,000만, 신용 2,000만·체크 800만·시장 200만·교통 100만
const EX1 = amounts({ credit: 2000 * M, debit: 800 * M, market: 200 * M, transit: 100 * M })

test('예상 공제액: 계산 과정이 결과 값과 같다', () => {
  const e = explainDeduction('deduction', input(EX1, 6000 * M))
  assert.equal(row(e, '사용액 × 공제율'), '6,600,000원')
  assert.equal(row(e, '공제 기준금액만큼'), '− 2,250,000원')
  assert.equal(row(e, '공제 가능액'), '4,350,000원')
  assert.equal(row(e, '기본공제'), '3,000,000원')
  assert.equal(row(e, '추가공제'), '1,200,000원')
  assert.equal(row(e, '예상 공제액'), '4,200,000원')
})

test('예상 절세액: 공제액 × 세율', () => {
  const e = explainDeduction('saving', input(EX1, 6000 * M))
  assert.equal(row(e, '세율'), '16.5%')
  assert.equal(row(e, '예상 절세액'), '693,000원')
})

test('공제 기준금액: 총급여 × 25%, 공제 기준금액을 채운 구분은 신용카드부터', () => {
  const e = explainDeduction('threshold', input(EX1, 6000 * M))
  assert.equal(row(e, '공제 기준금액 (×'), '15,000,000원')
  assert.equal(row(e, '공제 기준금액을 넘은 금액'), '16,000,000원')
  assert.equal(row(e, '공제 기준금액에 쓰인 신용카드'), '15,000,000원')
  assert.equal(row(e, '공제 기준금액에 쓰인 체크'), undefined)
  assert.match(e.formula, /25%/)
})

test('공제 기준금액 전이면 남은 금액을 보여 준다', () => {
  const e = explainDeduction('threshold', input(amounts({ credit: 1000 * M }), 6000 * M))
  assert.equal(row(e, '공제 기준금액까지 남은 금액'), '5,000,000원')
})

test('기본한도: 해당 총급여 구간을 표시하고 자녀 가산을 더한다', () => {
  const e = explainDeduction('baseLimit', input(EX1, 6000 * M, { childCount: 1 }))
  const active = e.rows.filter((r) => r.active)
  assert.equal(active.length, 1)
  assert.match(active[0]!.label, /7,000만원 이하/)
  assert.equal(row(e, '자녀 가산'), '+ 500,000원')
  assert.equal(row(e, '남편의 기본한도'), '3,500,000원')
})

test('기본한도: 7천만 초과 구간', () => {
  const e = explainDeduction('baseLimit', input(EX1, 9000 * M))
  assert.match(e.rows.find((r) => r.active)!.label, /7,000만원 초과/)
  assert.equal(row(e, '남편의 기본한도'), '2,500,000원')
})

test('추가한도: 세 값 중 가장 작은 값', () => {
  const e = explainDeduction('extraLimit', input(EX1, 6000 * M))
  assert.equal(row(e, '기본한도를 넘은'), '1,350,000원')
  assert.equal(row(e, '추가한도'), '3,000,000원')
  assert.equal(row(e, '추가 대상 공제액'), '1,200,000원')
  assert.equal(row(e, '추가공제'), '1,200,000원')
})

test('추가한도: 7천만 초과면 문화체육 제외 안내', () => {
  const e = explainDeduction('extraLimit', input(EX1, 9000 * M))
  assert.ok(e.notes.some((n) => n.includes('문화체육은 추가한도 대상이 아니에요')))
})

test('추가한도: 기본한도 여유면 추가공제 없음 안내', () => {
  const e = explainDeduction('extraLimit', input(amounts({ credit: 1800 * M }), 6000 * M))
  assert.equal(row(e, '추가공제'), '0원')
  assert.ok(e.notes.some((n) => n.includes('아직 기본한도를 다 채우지 않아')))
})

test('추가한도: 대중교통을 결제수단 공제율로 계산하면 대상에서 빠진다', () => {
  const rules = { ...R, transitFollowsPayment: true }
  const e = explainDeduction('extraLimit', input(EX1, 6000 * M, {}, rules))
  assert.ok(!row(e, '추가 대상 공제액')!.includes('대중교통') && !e.summary.includes('대중교통'))
  assert.ok(e.notes.some((n) => n.includes('대중교통은 결제수단 공제율로 계산해서 추가한도 대상이 아니에요')))
})

test('총급여가 없으면 계산 줄 없이 입력 안내', () => {
  for (const k of ['deduction', 'saving', 'threshold'] as TermKey[]) {
    const e = explainDeduction(k, input(EX1, null))
    assert.equal(e.rows.length, 0, k)
    assert.ok(e.links.some((l) => l.to === '/family#tax'), k)
  }
})

test('공제 대상 사용액: 구분별 사용액·합계, 연말 예상이면 채운 기간', () => {
  const e = explainDeduction('usage', input(EX1, 6000 * M, { mode: 'projected', remainingMonths: 1.5, coverage: '1~11월 거래' }))
  assert.equal(row(e, '신용카드'), '20,000,000원')
  assert.equal(row(e, '합계'), '31,000,000원')
  assert.equal(row(e, '월평균으로 채운 기간'), '약 1.5개월')
  assert.match(e.basis, /연말 예상/)
  assert.ok(e.links.some((l) => l.view === 'review'))
})

test('연말 예상이면 제목이 연말 예상 공제액', () => {
  assert.equal(explainDeduction('deduction', input(EX1, 6000 * M, { mode: 'projected' })).title, '연말 예상 공제액')
})

test('기준표 대체 연도 안내', () => {
  const rules = { ...R, year: 2028 }
  const e = explainDeduction('threshold', input(EX1, 6000 * M, { fallbackFrom: 2027 }, rules))
  assert.ok(e.notes.some((n) => n.includes('2028년 기준표가 아직 없어 2027년 값')))
})

test('최대 공제액·한도 도달 사용액·초과분 팝업', async () => {
  const { headroomOf } = await import('../utils/deductionHeadroom.ts')
  const usage = amounts({ credit: 4000 * M })
  const base = input(usage, 5130 * M)
  const headroom = headroomOf({ usage, salary: 5130 * M, childCount: 0 }, R, base.res)
  const x = { ...base, headroom, hasOtherEarner: true }
  const mx = explainDeduction('maxDeduction', x)
  assert.equal(row(mx, '최대 공제액'), '6,000,000원')
  const ru = explainDeduction('reachUsage', x)
  assert.equal(row(ru, '한도 도달 사용액'), '32,825,000원')
  assert.equal(row(ru, '한도를 넘은 금액'), '7,175,000원')
  const ex = explainDeduction('excess', x)
  assert.equal(row(ex, '초과분'), '7,175,000원')
  assert.ok(ex.links.some((l) => l.view === 'dual'))
  // 초과가 없으면 맞벌이 비교 링크 없음
  const small = input(amounts({ credit: 2000 * M }), 5130 * M)
  const ex2 = explainDeduction('excess', { ...small, headroom: headroomOf({ usage: amounts({ credit: 2000 * M }), salary: 5130 * M, childCount: 0 }, R, small.res), hasOtherEarner: true })
  assert.equal(row(ex2, '초과분'), '0원')
  assert.equal(ex2.links.length, 0)
})
