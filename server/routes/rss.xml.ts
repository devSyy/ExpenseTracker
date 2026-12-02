// /rss.xml — 가계부 팁 글 RSS. 빌드 때 정적 파일로 미리 만들어진다 (nuxt.config.ts nitro.prerender).
import { buildRss } from '../../utils/feeds'

export default defineEventHandler((event) => {
  setHeader(event, 'Content-Type', 'application/rss+xml; charset=utf-8')
  return buildRss()
})
