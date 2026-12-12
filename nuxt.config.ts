// https://nuxt.com/docs/api/configuration/nuxt-config
import { ARTICLES } from './utils/articles'
import { CALCULATORS } from './utils/calculators'
import { NAVER_SITE_VERIFICATION, OG_IMAGE, SITE_URL } from './utils/site'

export default defineNuxtConfig({
  devtools: { enabled: true },
  modules: ['@nuxtjs/tailwindcss'],
  /*
   * 렌더링 방식은 경로마다 다르다 (routeRules).
   *  - 앱 화면(대시보드·자산·설정 등): SPA(ssr:false). 데이터가 브라우저 저장소에만 있어 서버에서 그릴 것이 없다.
   *  - 공개 콘텐츠(소개 '/', 사용법, 개인정보처리방침, 문의, 가계부 팁, 계산기): 빌드 때 HTML로 미리 그린다(prerender).
   *    검색엔진·애드센스 심사 봇이 JS 없이도 본문을 읽게 하기 위해서다. 이 페이지들은 layouts/content.vue를 쓰고
   *    브라우저 저장소를 건드리지 않아야 한다(서버에서 그려지므로).
   */
  ssr: true,
  routeRules: {
    '/**': { ssr: false },
    '/': { ssr: true, prerender: true },
    '/guide': { ssr: true, prerender: true },
    '/guide/**': { ssr: true, prerender: true },
    '/privacy': { ssr: true, prerender: true },
    '/privacy/**': { ssr: true, prerender: true },
    '/about': { ssr: true, prerender: true },
    '/about/**': { ssr: true, prerender: true },
    '/contact': { ssr: true, prerender: true },
    '/contact/**': { ssr: true, prerender: true },
    '/articles': { ssr: true, prerender: true },
    '/articles/**': { ssr: true, prerender: true },
    '/calculators': { ssr: true, prerender: true },
    '/calculators/**': { ssr: true, prerender: true }
  },
  nitro: {
    prerender: {
      // 글·계산기 주소를 빠짐없이 미리 그린다 (링크 크롤링에만 기대지 않도록).
      // sitemap.xml·rss.xml 은 server/routes 가 글 목록으로 만들고, 여기서 정적 파일로 떨어진다.
      routes: [
        '/articles', '/calculators', '/sitemap.xml', '/rss.xml',
        ...ARTICLES.map((a) => `/articles/${a.slug}`),
        ...CALCULATORS.map((c) => `/calculators/${c.slug}`)
      ]
    }
  },

  /*
   * nitro preset을 여기 고정하지 않는다.
   *
   * 이 프로젝트는 배포 대상이 둘이다:
   *  - Docker(self-hosted): `npm run build` → Node 서버 출력(.output/server)
   *  - GitHub Pages:        `npm run generate` + NITRO_PRESET=github-pages → 정적 출력(.output/public)
   *
   * preset을 config에 박으면 Nitro가 환경변수보다 config를 우선하므로
   * Docker 빌드까지 정적 출력으로 바뀌어 `node output/server/index.mjs`가 죽는다.
   * 그래서 Pages 배포 스크립트(gh-pages-deploy.bat)에서만 NITRO_PRESET을 준다.
   * 그 preset이 .nojekyll 생성(_nuxt 폴더가 Jekyll에 먹히는 것 방지)과
   * /404.html 프리렌더(딥링크 새로고침 시 SPA 복구)를 대신해 준다.
   */

  app: {
    /*
     * 하위 경로 배포용 기준 경로. 기본은 루트('/').
     * GitHub Pages는 커스텀 도메인 https://myledger.kr/ (public/CNAME) 루트에서 열리므로
     * 지금은 모든 배포(dev·Docker·Pages)가 '/'다. 커스텀 도메인 없이
     * https://<user>.github.io/<repo>/ 로 되돌린다면 NUXT_APP_BASE_URL=/<repo>/ 를 주고 generate 한다.
     */
    baseURL: process.env.NUXT_APP_BASE_URL || '/',
    head: {
      // app.vue 의 useHead 제목과 같게 둔다 — 정적 HTML(검색엔진·공유 미리보기가 먼저 읽는 것)에도 같은 제목이 실리도록
      title: '가계부 · Household Expense Tracker',
      htmlAttrs: { lang: 'ko' },
      // 파비콘은 public/favicon.svg — AppLogo.vue 와 같은 마크다.
      // baseURL 이 붙어야 Pages 하위 경로에서도 잡히므로 app.baseURL 값을 앞에 붙인다.
      link: [
        {
          rel: 'icon',
          type: 'image/svg+xml',
          href: `${process.env.NUXT_APP_BASE_URL || '/'}favicon.svg`
        }
      ],
      // Google Analytics (gtag.js)
      script: [
        { src: 'https://www.googletagmanager.com/gtag/js?id=G-MV0LGVBHMB', async: true },
        {
          innerHTML: `window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
gtag('config', 'G-MV0LGVBHMB');`
        }
        // Google AdSense 스크립트는 여기 두지 않는다 — 공개 콘텐츠 페이지(layouts/content.vue)에서만 불러온다.
        // 데이터가 없는 앱 화면에 광고가 붙으면 '게시자 콘텐츠가 없는 화면' 정책 위반이 된다.
      ],
      meta: [
        { charset: 'utf-8' },
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        // 기본은 색인 제외. 앱 화면(SPA)의 정적 HTML은 본문이 비어 있어, 스크립트를 실행하지 않는 크롤러에겐
        // '내용 없는 중복 페이지'로 보인다. 공개 콘텐츠 페이지만 layouts/content.vue 에서 index 로 덮어쓴다.
        { name: 'robots', content: 'noindex, follow' },
        { name: 'description', content: '엑셀을 올리면 지출을 자동 분류하고 카드 소득공제·대출·자산까지 관리하는 무료 가계부. 데이터는 내 브라우저에만 저장됩니다.' },
        // 공유 미리보기(카카오톡·SNS). 이 앱은 SPA라 스크립트를 실행하지 않는 크롤러는 이 정적 값만 본다.
        { property: 'og:type', content: 'website' },
        { property: 'og:site_name', content: '가계부' },
        { property: 'og:locale', content: 'ko_KR' },
        { property: 'og:title', content: '가계부 · Household Expense Tracker' },
        { property: 'og:description', content: '엑셀 파일을 업로드하면 가계 지출을 자동 분류하고 시각화합니다.' },
        // 대표 이미지 — 네이버·카카오톡은 SVG를 못 쓰므로 PNG, 주소는 절대 경로여야 한다
        { property: 'og:image', content: SITE_URL + OG_IMAGE.path },
        { property: 'og:image:width', content: String(OG_IMAGE.width) },
        { property: 'og:image:height', content: String(OG_IMAGE.height) },
        { property: 'og:image:alt', content: '가계부 — 엑셀로 시작하는 무료 우리 집 가계부' },
        { name: 'twitter:card', content: 'summary_large_image' },
        { name: 'theme-color', content: '#2f7bff' },
        // 네이버 서치어드바이저 소유 확인 (utils/site.ts 에 값을 넣으면 실린다)
        ...(NAVER_SITE_VERIFICATION ? [{ name: 'naver-site-verification', content: NAVER_SITE_VERIFICATION }] : [])
      ]
    }
  },
  runtimeConfig: {
    public: {
      // 동기화 API(Cloudflare Worker) 주소. 비어 있으면 동기화 기능이 꺼진다.
      // 빌드 시 NUXT_PUBLIC_SYNC_API=https://expense-sync.<계정>.workers.dev 로 준다.
      syncApi: process.env.NUXT_PUBLIC_SYNC_API || ''
    }
  },
  typescript: {
    // sync/ 는 Cloudflare Worker 프로젝트(별도 tsconfig·의존성) — 앱 타입 검사에서 뺀다
    tsConfig: { exclude: ['../sync'] },
    strict: true,
    typeCheck: false
  },
  tailwindcss: {
    viewer: false
  }
})
