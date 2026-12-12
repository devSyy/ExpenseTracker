<script setup lang="ts">
// 공개 콘텐츠 레이아웃 — 소개('/'), 사용법, 가계부 팁, 계산기, 운영자 소개, 개인정보처리방침, 문의.
// 이 페이지들은 빌드 때 HTML로 미리 그려진다(nuxt.config.ts routeRules). 그래서 여기서는
// 브라우저 저장소·가족·거래 같은 앱 상태를 읽지 않는다 (앱 사이드바는 layouts/default.vue).
//
// 광고(AdSense)는 이 레이아웃에서만 불러온다(운영자 소개·개인정보처리방침·문의는 제외, utils/site.ts NO_AD_PATHS). 앱 화면은 방문자 데이터가 없으면 빈 화면이라
// 광고가 붙으면 '게시자 콘텐츠가 없는 화면' 정책에 걸린다. 한 번 불러온 광고 스크립트는 SPA 이동으로는
// 내려가지 않으므로, 여기서 앱 화면으로 갈 때는 페이지를 새로 불러 스크립트 없이 시작하게 한다.
import { ADSENSE_CLIENT, SITE_NAME, SITE_URL, adsAllowed, isContentPath } from '~/utils/site'

const route = useRoute()
useHead({
  // nuxt.config.ts 의 기본값(noindex)을 공개 콘텐츠 페이지에서만 덮어쓴다
  meta: [{ name: 'robots', content: 'index, follow' }],
  // 새 글 알림용 RSS (server/routes/rss.xml.ts) — 네이버 서치어드바이저에도 제출한다
  link: [{ rel: 'alternate', type: 'application/rss+xml', title: `${SITE_NAME} · 가계부 팁`, href: `${SITE_URL}/rss.xml` }],
  // 본문이 짧은 안내·정책 페이지(utils/site.ts NO_AD_PATHS)에는 광고 스크립트를 싣지 않는다
  script: computed(() => adsAllowed(route.path)
    ? [{
        src: `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE_CLIENT}`,
        async: true,
        crossorigin: 'anonymous'
      }]
    : [])
})

if (import.meta.client) {
  const router = useRouter()
  const remove = router.beforeEach((to) => {
    if (isContentPath(to.path)) return
    window.location.assign(router.resolve(to).href)
    return false
  })
  onBeforeUnmount(remove)
}

const year = new Date().getFullYear()
const nav = [
  { to: '/', label: '소개' },
  { to: '/guide/', label: '사용법' },
  { to: '/articles/', label: '가계부 팁' },
  { to: '/calculators/', label: '계산기' }
]
</script>

<template>
  <div class="min-h-screen flex flex-col bg-slate-50 text-slate-800">
    <header class="sticky top-0 z-20 bg-white/90 backdrop-blur border-b border-slate-200">
      <div class="content-wrap flex items-center gap-2 sm:gap-3 h-14">
        <NuxtLink to="/" class="flex items-center gap-2 font-bold text-slate-900 flex-none" :aria-label="SITE_NAME">
          <span class="w-8 h-8 rounded-lg bg-brand-600 text-white grid place-items-center"><AppLogo :size="18" /></span>
          <span class="hidden sm:inline">{{ SITE_NAME }}</span>
        </NuxtLink>
        <nav class="flex items-center sm:gap-1 sm:ml-2 text-sm min-w-0">
          <NuxtLink
            v-for="n in nav"
            :key="n.to"
            :to="n.to"
            class="px-2 sm:px-2.5 py-1.5 rounded-md whitespace-nowrap text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            :class="{ 'hidden sm:block': n.to === '/' }"
            :exact-active-class="n.to === '/' ? '!text-brand-700 font-semibold' : undefined"
            :active-class="n.to === '/' ? undefined : '!text-brand-700 font-semibold'"
          >{{ n.label }}</NuxtLink>
        </nav>
        <NuxtLink to="/dashboard" class="ml-auto flex-none x-btn-primary !px-3 sm:!px-4">가계부 열기</NuxtLink>
      </div>
    </header>

    <main class="flex-1">
      <slot />
    </main>

    <footer class="border-t border-slate-200 bg-white">
      <div class="content-wrap py-8 text-sm text-slate-500 space-y-3">
        <nav class="flex flex-wrap gap-x-4 gap-y-1">
          <NuxtLink to="/" class="hover:text-slate-800">소개</NuxtLink>
          <NuxtLink to="/guide/" class="hover:text-slate-800">사용법</NuxtLink>
          <NuxtLink to="/articles/" class="hover:text-slate-800">가계부 팁</NuxtLink>
          <NuxtLink to="/calculators/" class="hover:text-slate-800">계산기</NuxtLink>
          <NuxtLink to="/about/" class="hover:text-slate-800">운영자 소개</NuxtLink>
          <NuxtLink to="/privacy/" class="hover:text-slate-800 font-semibold text-slate-700">개인정보처리방침</NuxtLink>
          <NuxtLink to="/contact/" class="hover:text-slate-800">문의</NuxtLink>
        </nav>
        <p>가계부 데이터는 사용자의 브라우저에만 저장되며, 운영자는 그 내용을 볼 수 없습니다. 기기 동기화를 켠 경우에만 암호화된 사본이 서버에 보관됩니다.</p>
        <p>© {{ year }} {{ SITE_NAME }} · myledger.kr</p>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.content-wrap {
  @apply w-full max-w-5xl mx-auto px-4 sm:px-6;
}
</style>
