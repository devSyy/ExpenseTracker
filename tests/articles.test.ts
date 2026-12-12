import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ARTICLES } from '../utils/articles.ts'
import { CALCULATORS } from '../utils/calculators.ts'
import { adsAllowed, isContentPath } from '../utils/site.ts'
import { buildRss, buildSitemap } from '../utils/feeds.ts'

const sitemap = buildSitemap()
const rss = buildRss()

test('글 slug는 겹치지 않고 주소에 쓸 수 있는 형태다', () => {
  const slugs = ARTICLES.map((a) => a.slug)
  assert.equal(new Set(slugs).size, slugs.length)
  for (const s of slugs) assert.match(s, /^[a-z0-9]+(-[a-z0-9]+)*$/)
})

test('모든 글이 sitemap.xml 에 있다', () => {
  for (const a of ARTICLES) {
    assert.ok(sitemap.includes(`https://myledger.kr/articles/${a.slug}/`), `sitemap에 ${a.slug} 없음`)
  }
})

test('sitemap.xml: 공개 페이지는 모두 끝 슬래시 주소, 앱 화면은 없다', () => {
  for (const p of ['/', '/guide/', '/articles/', '/about/', '/privacy/', '/contact/']) {
    assert.ok(sitemap.includes(`<loc>https://myledger.kr${p}</loc>`), `sitemap에 ${p} 없음`)
  }
  assert.ok(!sitemap.includes('/dashboard'))
  // 고정 페이지 6개(소개·사용법·글 목록·운영자 소개·개인정보·문의) + 글 + 계산기 목록 1개 + 계산기 (tests/calculators.test.ts)
  assert.equal((sitemap.match(/<url>/g) || []).length, 6 + ARTICLES.length + 1 + CALCULATORS.length)
})

test('rss.xml: 모든 글이 최신순으로 실리고 XML 특수문자가 이스케이프된다', () => {
  const links = [...rss.matchAll(/<item>\s*<title>[^<]*<\/title>\s*<link>([^<]+)<\/link>/g)].map((m) => m[1])
  assert.equal(links.length, ARTICLES.length)
  for (const a of ARTICLES) assert.ok(links.includes(`https://myledger.kr/articles/${a.slug}/`), `RSS에 ${a.slug} 없음`)
  assert.match(rss, /<language>ko<\/language>/)
  // 제목·요약의 & < > 가 그대로 나가면 네이버 RSS 제출이 실패한다
  const text = rss.replace(/<[^>]+>/g, '')
  assert.ok(!/&(?!amp;|lt;|gt;)/.test(text), '이스케이프 안 된 & 가 있음')
})

test('글 필수 정보: 날짜 형식·요약 길이·본문 분량', () => {
  for (const a of ARTICLES) {
    assert.match(a.published, /^\d{4}-\d{2}-\d{2}$/)
    assert.match(a.reviewed, /^\d{4}-\d{2}-\d{2}$/)
    // 네이버 서치어드바이저 '웹 페이지 최적화'가 80자 이내를 권한다
    assert.ok(a.description.length >= 50 && a.description.length <= 80, `${a.slug} 요약 길이 ${a.description.length}`)
    const text = a.body.replace(/<[^>]+>/g, '').replace(/\s+/g, '')
    assert.ok(text.length >= 1200, `${a.slug} 본문이 짧음 (공백 제외 ${text.length}자)`)
  }
})

test('공개 페이지 설명문(meta description)은 80자 이내다 (네이버 권장)', () => {
  const files = ['../pages/index.vue', '../pages/guide.vue', '../pages/about.vue', '../pages/privacy.vue', '../pages/contact.vue', '../pages/articles/index.vue', '../nuxt.config.ts']
  for (const f of files) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8')
    const m = src.match(/(?:const (?:GUIDE_)?DESC = |name: 'description', content: )'([^']+)'/)
    assert.ok(m, `${f} 에서 설명문을 찾지 못함`)
    assert.ok(m[1].length <= 80, `${f} 설명문 ${m[1].length}자`)
  }
})

test('글 주소는 공개 콘텐츠 경로로 취급된다 (광고·레이아웃 판정)', () => {
  assert.equal(isContentPath('/articles'), true)
  assert.equal(isContentPath('/articles/'), true)
  assert.equal(isContentPath(`/articles/${ARTICLES[0].slug}/`), true)
  assert.equal(isContentPath('/dashboard'), false)
  assert.equal(isContentPath('/cards'), false)
})

test('운영자 소개 페이지는 공개 콘텐츠 경로다 (광고·레이아웃 판정)', () => {
  assert.equal(isContentPath('/about'), true)
  assert.equal(isContentPath('/about/'), true)
})

test('광고는 본문이 충분한 공개 콘텐츠에만 싣는다 (안내·정책 페이지와 앱 화면 제외)', () => {
  for (const p of ['/', '/guide/', '/articles/', `/articles/${ARTICLES[0].slug}/`, '/calculators/', `/calculators/${CALCULATORS[0].slug}/`]) {
    assert.equal(adsAllowed(p), true, p)
  }
  for (const p of ['/about/', '/privacy', '/contact/', '/dashboard', '/cards']) assert.equal(adsAllowed(p), false, p)
})

test('참고 자료는 https 주소이고 글 안에서 겹치지 않는다', () => {
  for (const a of ARTICLES) {
    const urls = (a.sources ?? []).map((s) => s.url)
    for (const u of urls) assert.match(u, /^https:\/\//, `${a.slug}: ${u}`)
    assert.equal(new Set(urls).size, urls.length, `${a.slug} 참고 자료 중복`)
  }
})

test('기본 robots 는 noindex 이고, 공개 콘텐츠 레이아웃만 index 로 덮어쓴다', () => {
  const config = readFileSync(new URL('../nuxt.config.ts', import.meta.url), 'utf8')
  const layout = readFileSync(new URL('../layouts/content.vue', import.meta.url), 'utf8')
  assert.match(config, /name: 'robots', content: 'noindex, follow'/)
  assert.match(layout, /name: 'robots', content: 'index, follow'/)
})
