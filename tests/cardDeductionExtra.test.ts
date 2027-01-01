// 추가한도(전통시장·대중교통·문화체육) 고정 테스트 — docs/카드_추가한도_알고리즘_분석_2026-11-14.md
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computeDeduction, classifyTx, spendToFillBase, spendToFillExtra, emptyAmounts, type BucketAmounts } from '../utils/cardDeduction.ts'
import { BUILTIN_RULES, baseLimitFor, type DeductionRules } from '../utils/deductionRules.ts'

const R = BUILTIN_RULES[2026]!
const M = 10_000
const amounts = (o: Partial<BucketAmounts>): BucketAmounts => ({ ...emptyAmounts(), ...o })

// ── 세 가지 상한이 각각 결과를 정하는 경우 (리포트 §4-3) ──

test('추가공제가 추가한도(300만)에 걸림 — 총급여 6,000만', () => {
  const r = computeDeduction(amounts({ credit: 2000 * M, debit: 1000 * M, culture: 100 * M, market: 500 * M, transit: 300 * M }), 6000 * M, R)
  assert.equal(r.eligible, 725 * M)
  assert.equal(r.base, 300 * M)
  assert.equal(r.extraCap, 350 * M) // 500×40% + 300×40% + 100×30%
  assert.equal(r.extra, 300 * M)
  assert.equal(r.deduction, 600 * M)
  assert.equal(r.status, 'full')
})

test('총급여 7천만 초과 — 문화는 결제수단 공제율로, 추가 대상은 전통시장·대중교통, 추가한도 200만', () => {
  const r = computeDeduction(amounts({ credit: 3000 * M, debit: 1000 * M, culture: 100 * M, market: 500 * M, transit: 200 * M }), 8000 * M, R, 0, { credit: 100 * M, debit: 0 })
  assert.deepEqual(r.extraBuckets, ['market', 'transit'])
  assert.equal(r.usage.culture, 0)
  assert.equal(r.base, 250 * M)
  assert.equal(r.extraCap, 280 * M)
  assert.equal(r.extraLimit, 200 * M)
  assert.equal(r.extra, 200 * M)
  assert.equal(r.deduction, 450 * M)
})

test('총급여 정확히 7,000만 원은 7천만 이하 구간 (문화 포함, 추가한도 300만)', () => {
  const r = computeDeduction(amounts({ credit: 3000 * M, culture: 200 * M }), 7000 * M, R)
  assert.deepEqual(r.extraBuckets, ['market', 'transit', 'culture'])
  assert.equal(r.extraLimit, 300 * M)
  assert.equal(r.usage.culture, 200 * M)
})

// ── 안내용 계산 (A-1·A-2) ──

test('spendToFillExtra: 기본한도가 찬 뒤 추가한도까지 더 써야 하는 금액 = (추가한도 − 추가) ÷ 공제율', () => {
  // 설계 예시 1: 추가 120만, 추가한도 300만 → 전통시장 40%로 450만
  const r = computeDeduction(amounts({ credit: 2000 * M, debit: 800 * M, market: 200 * M, transit: 100 * M }), 6000 * M, R)
  assert.equal(r.status, 'extraRoom')
  assert.equal(spendToFillExtra(r, R, 'market'), 450 * M)
  assert.equal(spendToFillExtra(r, R, 'culture'), 600 * M) // 문화 30%
  assert.equal(spendToFillExtra(r, R, 'credit'), 0) // 추가 대상 아님
  // 실제로 그만큼 쓰면 추가한도가 찬다
  const after = computeDeduction(amounts({ credit: 2000 * M, debit: 800 * M, market: 650 * M, transit: 100 * M }), 6000 * M, R)
  assert.equal(after.extra, 300 * M)
  assert.equal(after.status, 'full')
})

test('spendToFillBase: 기본한도 여유일 때 전통시장(40%)이 체크(30%)·신용(15%)보다 적게 써도 찬다', () => {
  const r = computeDeduction(amounts({ credit: 1800 * M }), 6000 * M, R) // E 45만, 여유 255만
  assert.equal(spendToFillBase(r, R, 'market'), Math.ceil(255 * M / 0.4))
  assert.equal(spendToFillBase(r, R, 'debit'), 850 * M)
  assert.equal(spendToFillBase(r, R, 'credit'), 1700 * M)
})

// ── 대중교통 결제수단 공제율 (2027년 사용분부터) ──

test('transitFollowsPayment: 대중교통을 원래 결제수단 공제율로, 추가 대상에서도 빠짐', () => {
  const R27: DeductionRules = { ...R, year: 2027, transitFollowsPayment: true }
  const u = amounts({ credit: 2000 * M, debit: 800 * M, market: 200 * M, transit: 100 * M })
  const r = computeDeduction(u, 6000 * M, R27, 0, undefined, { credit: 40 * M, debit: 60 * M })
  assert.equal(r.usage.transit, 0)
  assert.equal(r.usage.credit, 2040 * M)
  assert.equal(r.usage.debit, 860 * M)
  assert.deepEqual(r.extraBuckets, ['market', 'culture'])
  // G = 2040×15% + 860×30% + 200×40% = 306 + 258 + 80 = 644, D_T = 1500×15% = 225 → E = 419
  assert.equal(Math.round(r.eligible), 419 * M)
  assert.equal(r.extra, 80 * M) // 전통시장 80만만 추가 대상
  // 끄면 그대로 40%
  assert.equal(computeDeduction(u, 6000 * M, R).extra, 120 * M)
})

test('classifyTx: 대중교통 판정에도 원래 결제수단 구분을 함께 들고 다닌다', () => {
  const ctx = { paymentKind: (pm: string) => (pm === '체크' ? '체크카드' : '신용카드') }
  const tx = { id: 'x', date: new Date(2027, 0, 1), description: '서울버스', amount: 1000, category: '교통', paymentMethod: '체크' }
  const c = classifyTx(tx, ctx)
  assert.equal(c.bucket, 'transit')
  assert.equal(c.fallback, 'debit')
  assert.equal(classifyTx({ ...tx, paymentMethod: '신용' }, ctx).fallback, 'credit')
  assert.equal(classifyTx(tx, ctx, 'transit').fallback, 'debit') // 직접 지정도
})

// ── 법 조문 오라클 대조 (리포트 §4-1, 고정 시드) ──

/** 조세특례제한법 제126조의2 제2항(1~6호)·제10항·제11항 문장 그대로 */
function lawDeduction(u: BucketAmounts, S: number, kids: number): number {
  const low = S <= 70_000_000
  const Cu = low ? u.culture : 0
  const C = u.credit + (low ? 0 : u.culture) // 7천만 초과: 문화는 신용카드사용분(제5호)에 포함 (여기선 신용 결제로 가정)
  const D = u.debit
  const sum = u.market * 0.4 + u.transit * 0.4 + Cu * 0.3 + D * 0.3 + C * 0.15
  const T = S * 0.25
  let six: number
  if (T <= C) six = T * 0.15 // 가목
  else if (T <= C + D + Cu) six = C * 0.15 + (T - C) * 0.3 // 나목
  else six = C * 0.15 + (D + Cu) * 0.3 + (T - C - D - Cu) * 0.4 // 다목
  const ded = Math.max(0, sum - six)
  const lim = baseLimitFor(R, S, kids)
  const over = Math.max(0, ded - lim)
  const cap = Math.min(u.market * 0.4 + u.transit * 0.4 + Cu * 0.3, low ? 3_000_000 : 2_000_000) // 제11항 제1호
  return Math.min(ded, lim) + Math.min(over, cap)
}

/** 재현 가능한 의사 난수 (mulberry32) */
function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

test('법 조문 오라클과 무작위 5,000건이 모두 일치 (문턱이 30·40% 구간까지 가는 경우 포함)', () => {
  const r = rng(20261115)
  const won = (max: number) => Math.round(r() * max / 10_000) * 10_000
  for (let i = 0; i < 5000; i++) {
    const S = 10_000_000 + won(140_000_000)
    const u = amounts({ credit: r() < 0.3 ? won(3_000_000) : won(60_000_000), debit: r() < 0.2 ? won(2_000_000) : won(30_000_000), culture: won(3_000_000), market: won(8_000_000), transit: won(4_000_000) })
    const kids = Math.floor(r() * 3)
    const app = computeDeduction(u, S, R, kids, { credit: u.culture, debit: 0 }).deduction
    const expected = lawDeduction(u, S, kids)
    assert.ok(Math.abs(app - expected) < 0.5, `#${i} S=${S} ${JSON.stringify(u)} kids=${kids}: app ${app} vs law ${expected}`)
  }
})
