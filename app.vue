<script setup lang="ts">
useHead({
  title: '가계부 · Household Expense Tracker'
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
  <SyncHeldNotice />
  <StorageNotice />
</template>
