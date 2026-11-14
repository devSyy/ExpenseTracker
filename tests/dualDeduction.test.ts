// 맞벌이 몰아주기 비교 — docs/카드_가족구분_소득공제_기능설계.md §4-7
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compareDual, type DualEarner } from '../utils/dualDeduction.ts'
import { emptyAmounts, type BucketAmounts } from '../utils/cardDeduction.ts'
import { BUILTIN_RULES } from '../utils/deductionRules.ts'

const R = BUILTIN_RULES[2026]!
const M = 10_000
const earner = (salary: number, rate: number, u: Partial<BucketAmounts>): DualEarner => ({
  usage: { ...emptyAmounts(), ...u }, salary, childCount: 0, marginalRatePct: rate
})
const byKey = (list: ReturnType<typeof compareDual>) => Object.fromEntries(list.map((s) => [s.key, s]))

test('문턱을 못 넘는 쪽에 몰면 공제가 없다 — 세율이 낮아도 문턱 넘은 쪽이 낫다', () => {
  const a = earner(4000 * M, 6.6, { credit: 1000 * M }) // 문턱 1,000만 딱 넘음
  const b = earner(8000 * M, 26.4, { credit: 500 * M }) // 문턱 2,000만
  const s = byKey(compareDual(a, b, 1200 * M, 'credit', R))
  assert.equal(s.allA!.results[0].deduction, 180 * M) // (2200−1000)×15%
  assert.equal(s.allB!.results[1].deduction, 0) // 1,700만 < 문턱 2,000만
  assert.equal(s.allA!.total, Math.round(180 * M * 0.066))
  assert.ok(s.best!.total >= s.allA!.total)
})

test('둘 다 문턱을 넘었으면 세율 높은 쪽에 몰기가 가장 유리', () => {
  const a = earner(4000 * M, 6.6, { credit: 1500 * M })
  const b = earner(6000 * M, 26.4, { credit: 2000 * M })
  const s = byKey(compareDual(a, b, 600 * M, 'credit', R))
  assert.equal(s.best!.toA, 0)
  assert.equal(s.best!.total, s.allB!.total)
  assert.ok(s.allB!.total > s.allA!.total)
})

test('지금처럼 나누기는 지금까지 사용액 비율, 몫의 합은 공용 지출과 같다', () => {
  const a = earner(5000 * M, 16.5, { credit: 300 * M })
  const b = earner(5000 * M, 16.5, { credit: 100 * M, debit: 0 })
  const list = compareDual(a, b, 400 * M, 'debit', R)
  const cur = list.find((x) => x.key === 'current')!
  assert.equal(cur.toA, 300 * M)
  for (const x of list) assert.equal(x.toA + x.toB, 400 * M)
  const best = list.find((x) => x.key === 'best')!
  for (const x of list) assert.ok(best.total >= x.total)
})

test('한도를 넘기면 나누는 편이 낫다 — 최적 몫은 양 끝이 아닐 수 있다', () => {
  // 둘 다 문턱을 넘음, 같은 세율. 한쪽에 몰면 기본한도(300만)에 막힌다
  const a = earner(4000 * M, 16.5, { credit: 2000 * M }) // E = 150만
  const b = earner(4000 * M, 16.5, { credit: 2000 * M })
  const s = byKey(compareDual(a, b, 2000 * M, 'credit', R)) // 몰면 E=450만 → 300만에 막힘
  assert.equal(s.allA!.results[0].deduction, 300 * M)
  assert.ok(s.best!.total > s.allA!.total)
  assert.ok(s.best!.toA > 0 && s.best!.toA < 2000 * M)
  assert.equal(s.best!.results[0].deduction + s.best!.results[1].deduction, 600 * M)
})

test('공용 지출 0이면 네 경우가 같다', () => {
  const a = earner(5000 * M, 16.5, { credit: 2000 * M })
  const b = earner(5000 * M, 16.5, {})
  const list = compareDual(a, b, 0, 'credit', R)
  assert.ok(list.every((x) => x.total === list[0]!.total))
})
