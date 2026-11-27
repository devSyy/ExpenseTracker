<script setup lang="ts">
// 대표 주소(canonical) — 쿼리(?tab= 등)가 붙은 주소도 같은 페이지 하나로 색인되도록 경로만 쓴다.
// 운영 도메인은 public/CNAME 의 myledger.kr 이다.
const SITE_URL = 'https://myledger.kr'
const route = useRoute()
// GitHub Pages는 /guide 를 /guide/ 로 리다이렉트하므로 끝 슬래시를 붙여 sitemap.xml 주소와 맞춘다
const canonical = computed(() => SITE_URL + route.path.replace(/\/?$/, '/'))

useHead({
  title: '가계부 · Household Expense Tracker',
  link: [{ rel: 'canonical', href: canonical }],
  meta: [{ property: 'og:url', content: canonical }]
})
</script>

<template>
  <!-- 페이지 이동 진행 막대 — 이동마다 바로 나타난다(throttle 0). 데이터가 로컬이라 이동은 대개 즉시 끝나서
       지연을 두면 거의 보이지 않는다. 끝나면 100%까지 찬 뒤 0.5초 머물다 사라진다.
       새 페이지 렌더 전에 막대가 칠해지도록 middleware/page-progress.global.ts가 한 프레임 양보한다. 색은 brand-500 → brand-400 -->
  <NuxtLoadingIndicator color="linear-gradient(to right, #2f7bff, #599eff)" :height="3" :throttle="0" />
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
  <!-- 공개 콘텐츠 페이지는 서버(빌드)에서 미리 그려지므로, 브라우저 저장소·동기화 상태를 읽는 안내는 브라우저에서만 그린다 -->
  <ClientOnly>
    <SyncHeldNotice />
    <StorageNotice />
  </ClientOnly>
</template>
