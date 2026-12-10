import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { CALCULATORS } from '../utils/calculators.ts'
import { ARTICLES } from '../utils/articles.ts'
import { isContentPath } from '../utils/site.ts'
import { buildSitemap } from '../utils/feeds.ts'
import { simulate, compare } from '../utils/loanSim.ts'
import { requiredMonthly, futureValue } from '../utils/goalPlan.ts'

const sitemap = buildSitemap()

test('계산기 slug는 겹치지 않고, 같은 이름의 페이지 파일이 있다', () => {
  const slugs = CALCULATORS.map((c) => c.slug)
  assert.equal(new Set(slugs).size, slugs.length)
  for (const s of slugs) {
    assert.match(s, /^[a-z0-9]+(-[a-z0-9]+)*$/)
    assert.ok(existsSync(new URL(`../pages/calculators/${s}.vue`, import.meta.url)), `pages/calculators/${s}.vue 없음`)
    const src = readFileSync(new URL(`../pages/calculators/${s}.vue`, import.meta.url), 'utf8')
    assert.ok(src.includes(`<CalcShell slug="${s}"`), `${s}.vue 가 같은 slug로 CalcShell 을 쓰지 않음`)
  }
})

test('계산기 정보: 날짜 형식·설명문 길이·관련 글', () => {
  const articleSlugs = new Set(ARTICLES.map((a) => a.slug))
  for (const c of CALCULATORS) {
    assert.match(c.published, /^\d{4}-\d{2}-\d{2}$/)
    assert.match(c.reviewed, /^\d{4}-\d{2}-\d{2}$/)
    // 네이버 서치어드바이저 '웹 페이지 최적화'가 80자 이내를 권한다
    assert.ok(c.description.length >= 30 && c.description.length <= 80, `${c.slug} 설명문 ${c.description.length}자`)
    for (const a of c.relatedArticles) assert.ok(articleSlugs.has(a), `${c.slug} 관련 글 ${a} 없음`)
  }
  const idx = readFileSync(new URL('../pages/calculators/index.vue', import.meta.url), 'utf8')
  const m = idx.match(/const DESC = '([^']+)'/)
  assert.ok(m && m[1].length <= 80)
})

test('계산기 주소는 sitemap 에 있고 공개 콘텐츠 경로로 취급된다', () => {
  assert.ok(sitemap.includes('<loc>https://myledger.kr/calculators/</loc>'))
  for (const c of CALCULATORS) {
    assert.ok(sitemap.includes(`<loc>https://myledger.kr/calculators/${c.slug}/</loc>`), `sitemap에 ${c.slug} 없음`)
    assert.equal(isContentPath(`/calculators/${c.slug}/`), true)
  }
  assert.equal(isContentPath('/calculators'), true)
  assert.equal(isContentPath('/calculatorsx'), false)
})

test('대출 이자 계산기 기본값: 3억·4%·30년 원리금균등 월 상환액은 약 143만 원', () => {
  const r = simulate({ balance: 300_000_000, rate: 4, method: '원리금균등', remainingMonths: 360 })
  assert.equal(Math.round(r.rows[0]!.payment), 1_432_246)
  assert.equal(r.months, 360)
  // 원금균등이 총이자가 더 적다
  const ep = simulate({ balance: 300_000_000, rate: 4, method: '원금균등', remainingMonths: 360 })
  assert.ok(ep.totalInterest < r.totalInterest)
})

test('중도상환 계산기 기본값: 기간 단축이 월 상환액 감소보다 이자를 더 아낀다', () => {
  const loan = { balance: 100_000_000, rate: 4, method: '원리금균등', remainingMonths: 240 }
  const s = compare(loan, { lumpSum: 20_000_000, lumpMonth: 1, after: 'shorten' })
  const r = compare(loan, { lumpSum: 20_000_000, lumpMonth: 1, after: 'reduce' })
  assert.ok(s.interestSaved > r.interestSaved)
  assert.ok(s.monthsSaved > 0)
  assert.equal(r.monthsSaved, 0)
})

test('목표 저축 계산기: 필요한 월 저축액을 넣으면 기한에 목표 금액이 된다', () => {
  const need = requiredMonthly(5_000_000, 50_000_000, 3, 36)
  assert.ok(Math.abs(futureValue(5_000_000, need, 3, 36) - 50_000_000) < 1)
  assert.equal(requiredMonthly(0, 36_000, 0, 36), 1000)
})
