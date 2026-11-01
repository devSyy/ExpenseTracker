<script setup lang="ts">
// 브라우저 저장소 경고 — 기록 실패(용량 초과 등)는 즉시, 사용량 80% 이상은 하루 한 번 화면 상단에 알린다.
// 저장은 메모리에 먼저 반영되므로 기록이 실패해도 화면은 멀쩡해 보인다. 새로고침하면 사라질 수 있어 바로 알려야 한다.
import { onMounted, ref } from 'vue'
import { estimateStorage, storageHealth } from '~/utils/storage'

const SNOOZE_KEY = 'et:storageNotice:snooze'
const nearFull = ref<number | null>(null)

onMounted(async () => {
  const est = await estimateStorage()
  if (!est) return
  const pct = Math.round((est.usage / est.quota) * 100)
  let snoozed = ''
  try { snoozed = localStorage.getItem(SNOOZE_KEY) ?? '' } catch { /* ignore */ }
  if (pct >= 80 && snoozed !== new Date().toDateString()) nearFull.value = pct
})

function snooze() {
  try { localStorage.setItem(SNOOZE_KEY, new Date().toDateString()) } catch { /* ignore */ }
  nearFull.value = null
}
</script>

<template>
  <div v-if="storageHealth.writeError" class="st-notice st-bad" role="alert">
    <span>{{ storageHealth.writeError }} 지금 바뀐 내용은 새로고침하면 사라질 수 있습니다.</span>
    <NuxtLink to="/settings" class="st-link">백업하기</NuxtLink>
  </div>
  <div v-else-if="nearFull != null" class="st-notice st-warn" role="status">
    <span>브라우저 저장 공간을 {{ nearFull }}% 쓰고 있습니다. 백업을 받아 두세요.</span>
    <NuxtLink to="/settings" class="st-link">설정</NuxtLink>
    <button type="button" class="st-link" @click="snooze">오늘은 닫기</button>
  </div>
</template>

<style scoped>
.st-notice {
  @apply fixed z-50 left-1/2 -translate-x-1/2 top-3 flex items-center gap-3 flex-wrap
    max-w-[calc(100%-2rem)] px-4 py-2.5 rounded-lg border text-sm text-slate-800 shadow-sm;
}
.st-bad { @apply border-rose-300 bg-rose-50; }
.st-warn { @apply border-amber-300 bg-amber-50; }
.st-link { @apply font-medium text-brand-700 underline underline-offset-2 whitespace-nowrap; }
.st-link:focus-visible { @apply outline-none ring-2 ring-brand-500 rounded; }
</style>
