// /sitemap.xml — 공개 콘텐츠 페이지 목록. 빌드 때 정적 파일로 미리 만들어진다 (nuxt.config.ts nitro.prerender).
import { buildSitemap } from '../../utils/feeds'

export default defineEventHandler((event) => {
  setHeader(event, 'Content-Type', 'application/xml; charset=utf-8')
  return buildSitemap()
})
