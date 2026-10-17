<script setup lang="ts">
// 다른 화면에서 초기화했을 때 "이 기기에만 적용됨"을 알려 주는 하단 안내.
// 설정 화면에서는 기기 동기화 패널이 같은 내용을 보여 주므로 숨긴다.
import { computed } from 'vue'
import { syncStatus } from '~/utils/syncEngine'
import { keyLabel } from '~/utils/syncSchema'

const route = useRoute()
const show = computed(() => syncStatus.configured && syncStatus.held.length > 0 && !route.path.endsWith('/settings'))
const labels = computed(() => syncStatus.held.map(keyLabel).join(', '))
</script>

<template>
  <div v-if="show" class="held-notice" role="status">
    <span><b>{{ labels }}</b> 초기화는 이 기기에만 적용되었습니다.</span>
    <NuxtLink to="/settings" class="held-link">다른 기기에도 반영하기</NuxtLink>
  </div>
</template>

<style scoped>
.held-notice {
  @apply fixed z-40 left-1/2 -translate-x-1/2 bottom-4 flex items-center gap-3 flex-wrap
    max-w-[calc(100%-2rem)] px-4 py-2.5 rounded-lg border border-amber-300 bg-amber-50 text-sm text-slate-800 shadow-sm;
}
.held-link { @apply font-medium text-brand-700 underline underline-offset-2 whitespace-nowrap; }
.held-link:focus-visible { @apply outline-none ring-2 ring-brand-500 rounded; }
</style>
