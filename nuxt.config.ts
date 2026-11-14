// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  devtools: { enabled: true },
  modules: ['@nuxtjs/tailwindcss'],
  ssr: false, // 클라이언트에서만 파일 파싱하므로 SPA 모드가 간단합니다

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
        },
        // Google AdSense
        {
          src: 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-8477369225432418',
          async: true,
          crossorigin: 'anonymous'
        }
      ],
      meta: [
        { charset: 'utf-8' },
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'description', content: '엑셀 파일을 업로드하면 가계 지출을 자동 분류하고 시각화합니다.' },
        // 공유 미리보기(카카오톡·SNS). 이 앱은 SPA라 스크립트를 실행하지 않는 크롤러는 이 정적 값만 본다.
        { property: 'og:type', content: 'website' },
        { property: 'og:site_name', content: '가계부' },
        { property: 'og:locale', content: 'ko_KR' },
        { property: 'og:title', content: '가계부 · Household Expense Tracker' },
        { property: 'og:description', content: '엑셀 파일을 업로드하면 가계 지출을 자동 분류하고 시각화합니다.' },
        { name: 'twitter:card', content: 'summary' },
        { name: 'theme-color', content: '#2f7bff' }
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
