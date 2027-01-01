// 2027년 사용분 카드 소득공제 — 조세특례제한법 제126조의2 (법률 제22152호, 2027.1.1 시행)
// 정리: docs/2027년_카드소득공제_규정정리_2027-01-02.md
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeDeduction, emptyAmounts, type BucketAmounts } from '../utils/cardDeduction.ts'
import { rulesFor, baseLimitFor, bucketRateLabel } from '../utils/deductionRules.ts'
import { explainDeduction } from '../utils/deductionExplain.ts'

const MAN = 10_000
const { rules: R27, fallbackFrom } = rulesFor(2027)
const R26 = rulesFor(2026).rules
const amounts = (o: Partial<BucketAmounts>): BucketAmounts => ({ ...emptyAmounts(), ...o })

test('2027년 기준표가 있고 기본한도는 2026년과 같다', () => {
  assert.equal(fallbackFrom, null)
  for (const [salary, want] of [[7000 * MAN, [300, 350, 400, 400]], [7001 * MAN, [250, 275, 300, 300]]] as const) {
    want.forEach((w, kids) => assert.equal(baseLimitFor(R27, salary, kids), w * MAN))
  }
})

test('총급여 7천만 원 이하: 대중교통은 결제수단으로, 추가한도는 200만 원', () => {
  const u = amounts({ credit: 3000 * MAN, market: 600 * MAN, transit: 100 * MAN })
  const fb = { credit: 40 * MAN, debit: 60 * MAN }
  const r = computeDeduction(u, 6000 * MAN, R27, 0, undefined, fb)
  assert.deepEqual([r.usage.credit, r.usage.debit, r.usage.transit], [3040 * MAN, 60 * MAN, 0])
  // 3040×15% + 60×30% + 600×40% − 1500×15% = 456 + 18 + 240 − 225 = 489만 → 기본 300 + 추가 min(189, 200, 240)
  assert.equal(Math.round(r.deduction), 489 * MAN)
  // 전통시장을 더 쓰면 200만 원에서 멈춘다 (2026년은 300만 원)
  const more = { ...u, market: 1000 * MAN }
  assert.equal(computeDeduction(more, 6000 * MAN, R27, 0, undefined, fb).extra, 200 * MAN)
  assert.equal(computeDeduction(more, 6000 * MAN, R26, 0, undefined, fb).extra, 300 * MAN)
})

test('총급여 7천만 원 초과: 문화체육도 30%·추가한도 대상, 추가한도 100만 원', () => {
  const r = computeDeduction(amounts({ credit: 4000 * MAN, culture: 200 * MAN }), 8000 * MAN, R27)
  assert.equal(r.usage.culture, 200 * MAN)
  assert.deepEqual(r.extraBuckets, ['market', 'culture'])
  // 4000×15% + 200×30% − 2000×15% = 360만 → 기본 250 + 추가 min(110, 100, 60) = 310만
  assert.equal(Math.round(r.deduction), 310 * MAN)
  assert.equal(computeDeduction(amounts({ credit: 4000 * MAN, market: 500 * MAN }), 8000 * MAN, R27).extra, 100 * MAN)
})

/** 2027년 시행 제126조의2 제2항(1·3~6호)·제10항·제11항 제1호 문장 그대로 */
function law2027(u: BucketAmounts, transitDebit: number, S: number, kids: number): number {
  const low = S <= 70_000_000
  const D = u.debit + transitDebit
  const C = u.credit + (u.transit - transitDebit)
  const sum = u.market * 0.4 + u.culture * 0.3 + D * 0.3 + C * 0.15
  const T = S * 0.25
  let six: number
  if (T <= C) six = T * 0.15
  else if (T <= C + D + u.culture) six = C * 0.15 + (T - C) * 0.3
  else six = C * 0.15 + (D + u.culture) * 0.3 + (T - C - D - u.culture) * 0.4
  const ded = Math.max(0, sum - six)
  const k = Math.min(kids, 2)
  const lim = low ? [3_000_000, 3_500_000, 4_000_000][k]! : [2_500_000, 2_750_000, 3_000_000][k]!
  const cap = Math.min(u.market * 0.4 + u.culture * 0.3, low ? 2_000_000 : 1_000_000)
  return Math.min(ded, lim) + Math.min(Math.max(0, ded - lim), cap)
}

test('2027년 조문과 무작위 5,000건이 모두 일치', () => {
  let seed = 20270101
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  const won = (max: number) => Math.round(rnd() * max / MAN) * MAN
  for (let i = 0; i < 5000; i++) {
    const S = 10_000_000 + won(140_000_000)
    const u = amounts({ credit: rnd() < 0.3 ? won(3_000_000) : won(60_000_000), debit: won(30_000_000), culture: won(5_000_000), market: won(8_000_000), transit: won(4_000_000) })
    const td = Math.round(u.transit * rnd())
    const kids = Math.floor(rnd() * 4)
    const app = computeDeduction(u, S, R27, kids, undefined, { credit: u.transit - td, debit: td }).deduction
    const want = law2027(u, td, S, kids)
    assert.ok(Math.abs(app - want) < 0.5, `#${i} S=${S} ${JSON.stringify(u)} td=${td} kids=${kids}: ${app} vs ${want}`)
  }
})

test('구분 이름의 공제율은 연도를 따른다', () => {
  assert.equal(bucketRateLabel('transit', R26), '대중교통 40%')
  assert.equal(bucketRateLabel('transit', R27), '대중교통 (결제수단대로)')
  assert.equal(bucketRateLabel('credit', R27), '신용카드 15%')
  assert.equal(bucketRateLabel('excluded', R27), '공제 제외')
})

test('추가한도 설명: 총급여가 없어도 2027년 대상으로 안내', () => {
  const base = { name: '나', salary: null, childCount: 0, childCountIsDefault: true, marginalRatePct: 16.5, saving: 0, mode: 'actual' as const }
  const of = (rules: typeof R27) => explainDeduction('extraLimit', { ...base, rules, res: computeDeduction(emptyAmounts(), null, rules) }).summary
  assert.match(of(R27), /전통시장·문화체육 사용분/)
  assert.match(of(R26), /전통시장·대중교통 사용분/)
})
