<script setup lang="ts">
// 기기 동기화 서버가 응답하지 않을 때 화면 맨 위에 띄우는 알림.
// 잠깐 끊겼다 바로 붙는 경우까지 알리면 소음이라, 무응답이 GRACE_MS 넘게 이어질 때만 보인다.
// 데이터는 이 기기에 그대로 있지만 다른 기기와 맞춰지지 않으므로 전체 데이터 백업을 권한다.
// '닫기'는 이번 장애에만 적용된다 — 복구됐다가 다시 끊기면 또 보인다.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { syncStatus } from '~/utils/syncEngine'

const GRACE_MS = 30_000

defineProps<{ backupState: 'idle' | 'done' | 'saveFailed' | 'error' }>()
const emit = defineEmits<{ backup: [] }>()

const now = ref(Date.now())
const online = ref(true)
let timer: ReturnType<typeof setInterval> | undefined
const syncOnline = () => (online.value = navigator.onLine)
onMounted(() => {
  syncOnline()
  timer = setInterval(() => (now.value = Date.now()), 5000)
  window.addEventListener('online', syncOnline)
  window.addEventListener('offline', syncOnline)
})
onBeforeUnmount(() => {
  if (timer) clearInterval(timer)
  window.removeEventListener('online', syncOnline)
  window.removeEventListener('offline', syncOnline)
})

const dismissedFor = ref<number | null>(null)
const since = computed(() => syncStatus.serverDownSince)
const show = computed(() =>
  syncStatus.configured && since.value !== null && dismissedFor.value !== since.value &&
  now.value - since.value >= GRACE_MS
)

const lastSyncText = computed(() => {
  const t = syncStatus.lastSyncAt
  if (!t) return null
  const m = Math.floor((now.value - t) / 60_000)
  if (m < 1) return '방금'
  if (m < 60) return `${m}분 전`
  if (m < 1440) return `${Math.floor(m / 60)}시간 전`
  return new Date(t).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
})
</script>

<template>
  <div v-if="show" class="sync-alert" role="alert">
    <svg class="sync-alert-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
    <div class="min-w-0 flex-1">
      <p class="font-semibold">
        {{ online ? '동기화 서버가 응답하지 않아 다른 기기와 동기화되지 않고 있습니다.' : '인터넷 연결이 끊겨 다른 기기와 동기화되지 않고 있습니다.' }}
      </p>
      <p class="mt-0.5 text-amber-800">
        데이터는 이 기기에 그대로 남아 있지만, 만일을 위해 <b>전체 데이터를 백업</b>해 두세요. 연결되면 자동으로 다시 동기화합니다.
        <span v-if="lastSyncText" class="text-amber-700/80">(마지막 동기화: {{ lastSyncText }})</span>
      </p>
    </div>
    <div class="flex items-center gap-2 flex-none">
      <button type="button" class="sync-alert-btn" @click="emit('backup')">
        {{ backupState === 'done' ? '백업 완료' : backupState === 'error' ? '백업 실패 · 다시 시도' : '전체 데이터 백업' }}
      </button>
      <button type="button" class="sync-alert-close" aria-label="알림 닫기" @click="dismissedFor = since">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </button>
    </div>
  </div>
</template>

<style scoped>
.sync-alert {
  @apply flex items-start sm:items-center gap-3 flex-wrap sm:flex-nowrap px-4 py-3
    border-b border-amber-300 bg-amber-50 text-sm text-amber-900;
}
.sync-alert-icon { @apply flex-none mt-0.5 sm:mt-0 text-amber-600; }
.sync-alert-btn {
  @apply px-3 py-1.5 rounded-md bg-amber-600 text-white text-xs font-semibold whitespace-nowrap hover:bg-amber-700;
}
.sync-alert-close { @apply p-1 rounded text-amber-700 hover:bg-amber-100; }
.sync-alert-btn:focus-visible, .sync-alert-close:focus-visible { @apply outline-none ring-2 ring-amber-500; }
</style>
