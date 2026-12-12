// 공개 사이트(소개·사용법·정책 페이지) 공통 값.
// 이 모듈은 서버(빌드 시 prerender)에서도 불리므로 브라우저 API를 쓰지 않는다.

/** 운영 도메인 (public/CNAME) */
export const SITE_URL = 'https://myledger.kr'
export const SITE_NAME = '가계부'

/**
 * 문의·개인정보 보호책임자 연락처. 개인정보처리방침과 문의 페이지에 그대로 공개된다.
 * TODO: 공개해도 되는 문의용 이메일로 바꿀 것 — 비어 있으면 '준비 중'으로 표시된다.
 */
export const CONTACT_EMAIL = ''

/** Google AdSense 게시자 ID (public/ads.txt 와 같아야 한다) */
export const ADSENSE_CLIENT = 'ca-pub-8477369225432418'

/** 앱을 한 번이라도 쓴 브라우저 표시 (localStorage). 소개 페이지가 이 값으로 대시보드로 바로 보낸다 */
export const APP_USER_KEY = 'et:appUser'

/** 개인정보처리방침 시행일 — 내용을 고치면 함께 바꾼다 */
export const PRIVACY_EFFECTIVE_DATE = '2026-11-27'

/** 소개·사용법·문의 페이지 내용을 마지막으로 고친 날 — sitemap.xml lastmod 로 나간다 */
export const CONTENT_UPDATED = '2026-11-27'

/** 운영자 소개 페이지(/about)를 마지막으로 고친 날 — 페이지 상단과 sitemap.xml lastmod 로 나간다 */
export const ABOUT_UPDATED = '2026-12-12'

/**
 * 네이버 서치어드바이저 소유 확인 값 (사이트 등록 → 소유 확인 → HTML 태그의 content 값).
 * 비어 있으면 메타 태그를 싣지 않는다. 값을 넣고 배포한 뒤 서치어드바이저에서 '소유 확인'을 누른다.
 */
export const NAVER_SITE_VERIFICATION = '6fd265ff65c2c8d91b8450a93d5bc8f96c4aff54'

/** 공유 미리보기·검색 결과 썸네일용 대표 이미지 (public/og-default.png, 1200×630 PNG) */
export const OG_IMAGE = { path: '/og-default.png', width: 1200, height: 630 }

/**
 * 공개 콘텐츠 경로 (layouts/content.vue). nuxt.config.ts 의 routeRules(prerender)와 public/sitemap.xml 도 같이 맞춘다.
 * 이 경로들에서만 광고 스크립트를 불러온다.
 */
export const CONTENT_PATHS = ['/', '/guide', '/about', '/privacy', '/contact', '/articles', '/calculators'] as const

/**
 * 공개 콘텐츠 중 광고를 싣지 않는 경로 — 본문이 짧은 안내·정책 페이지.
 * '콘텐츠보다 광고가 많은 화면'으로 보일 여지를 없앤다.
 */
export const NO_AD_PATHS = ['/about', '/privacy', '/contact'] as const

/** 이 경로에 광고 스크립트를 실어도 되는지 (공개 콘텐츠이면서 NO_AD_PATHS가 아닌 곳) */
export function adsAllowed(path: string): boolean {
  const p = path.replace(/\/+$/, '') || '/'
  return isContentPath(p) && !(NO_AD_PATHS as readonly string[]).includes(p)
}

export function isContentPath(path: string): boolean {
  const p = path.replace(/\/+$/, '') || '/'
  return (CONTENT_PATHS as readonly string[]).includes(p) || p.startsWith('/articles/') || p.startsWith('/calculators/')
}
