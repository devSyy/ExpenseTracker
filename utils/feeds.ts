// 검색엔진용 목록 파일 — sitemap.xml 과 rss.xml.
// 둘 다 utils/articles.ts 의 글 목록에서 만들어지므로 글을 추가해도 손으로 고칠 곳이 없다.
// server/routes/*.xml.ts 가 이 함수를 부르고, nuxt.config.ts 가 빌드 때 정적 파일로 떨어뜨린다(prerender).
// 네이버는 RSS로 새 글을 알아채므로 서치어드바이저에 rss.xml 도 제출한다.
import { ARTICLES, sortedArticles } from './articles'
import { CALCULATORS } from './calculators'
import { ABOUT_UPDATED, CONTENT_UPDATED, PRIVACY_EFFECTIVE_DATE, SITE_NAME, SITE_URL } from './site'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** 공개 페이지의 대표 주소 — canonical(app.vue)과 같게 끝에 슬래시를 붙인다 */
export const pageUrl = (path: string) => SITE_URL + path.replace(/\/?$/, '/')

const newest = (dates: string[]) => dates.reduce((a, b) => (a > b ? a : b))

/** 글 중 가장 최근에 게시·확인한 날 */
export function latestArticleDate(): string {
  return newest(ARTICLES.map((a) => a.reviewed))
}

export function buildSitemap(): string {
  const articlesUpdated = newest([CONTENT_UPDATED, latestArticleDate()])
  const pages: Array<[path: string, lastmod: string, priority: string]> = [
    ['/', CONTENT_UPDATED, '1.0'],
    ['/guide', CONTENT_UPDATED, '0.8'],
    ['/articles', articlesUpdated, '0.8'],
    ...sortedArticles().map((a): [string, string, string] => [`/articles/${a.slug}`, a.reviewed, '0.7']),
    ['/calculators', newest(CALCULATORS.map((c) => c.reviewed)), '0.8'],
    ...CALCULATORS.map((c): [string, string, string] => [`/calculators/${c.slug}`, c.reviewed, '0.8']),
    ['/about', ABOUT_UPDATED, '0.5'],
    ['/privacy', PRIVACY_EFFECTIVE_DATE, '0.3'],
    ['/contact', CONTENT_UPDATED, '0.3']
  ]
  const urls = pages
    .map(([p, lastmod, priority]) => `  <url><loc>${pageUrl(p)}</loc><lastmod>${lastmod}</lastmod><priority>${priority}</priority></url>`)
    .join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- 공개 콘텐츠 페이지만 싣는다. 앱 화면은 방문자 데이터 없이는 빈 화면이라 noindex다. utils/feeds.ts 가 만든다. -->
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`
}

/** 한국 시간 오전 9시를 게시 시각으로 본다 */
const rfc822 = (date: string) => new Date(`${date}T09:00:00+09:00`).toUTCString()

export function buildRss(): string {
  const items = sortedArticles()
    .map((a) => {
      const url = pageUrl(`/articles/${a.slug}`)
      return `    <item>
      <title>${esc(a.title)}</title>
      <link>${url}</link>
      <guid isPermaLink="true">${url}</guid>
      <description>${esc(a.description)}</description>
      <category>${esc(a.category)}</category>
      <pubDate>${rfc822(a.published)}</pubDate>
    </item>`
    })
    .join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${esc(SITE_NAME)} · 가계부 팁</title>
    <link>${pageUrl('/articles')}</link>
    <atom:link href="${SITE_URL}/rss.xml" rel="self" type="application/rss+xml" />
    <description>연말정산 카드 소득공제, 맞벌이 공제 전략, 고정비 줄이기, 대출 중도상환 등 생활 속 돈 관리 글</description>
    <language>ko</language>
    <lastBuildDate>${rfc822(latestArticleDate())}</lastBuildDate>
${items}
  </channel>
</rss>
`
}
