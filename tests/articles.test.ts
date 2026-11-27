import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ARTICLES } from '../utils/articles.ts'
import { isContentPath } from '../utils/site.ts'

const sitemap = readFileSync(new URL('../public/sitemap.xml', import.meta.url), 'utf8')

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

test('글 필수 정보: 날짜 형식·요약 길이·본문 분량', () => {
  for (const a of ARTICLES) {
    assert.match(a.published, /^\d{4}-\d{2}-\d{2}$/)
    assert.match(a.reviewed, /^\d{4}-\d{2}-\d{2}$/)
    assert.ok(a.description.length >= 50 && a.description.length <= 160, `${a.slug} 요약 길이 ${a.description.length}`)
    const text = a.body.replace(/<[^>]+>/g, '').replace(/\s+/g, '')
    assert.ok(text.length >= 1200, `${a.slug} 본문이 짧음 (공백 제외 ${text.length}자)`)
  }
})

test('글 주소는 공개 콘텐츠 경로로 취급된다 (광고·레이아웃 판정)', () => {
  assert.equal(isContentPath('/articles'), true)
  assert.equal(isContentPath('/articles/'), true)
  assert.equal(isContentPath(`/articles/${ARTICLES[0].slug}/`), true)
  assert.equal(isContentPath('/dashboard'), false)
  assert.equal(isContentPath('/cards'), false)
})
