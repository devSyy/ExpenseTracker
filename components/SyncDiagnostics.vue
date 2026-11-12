<script setup lang="ts">
// 저장소 · 동기화 진단 — 문제가 생겼을 때 사용자가 스스로 상태를 확인하고 복구한다.
// 저장소: 어디에(IndexedDB/localStorage) 얼마나 쓰는지, 기록 실패 여부.
// 동기화: 보내지 않은 항목, 서버와 내 위치(seq), 건너뛴 레코드, 최근 오류, 전체 다시 받기.
// 접속키·암호 키는 표시하지도 복사하지도 않는다.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { estimateStorage, storageHealth } from '~/utils/storage'
import {
  clearDiagnostics, forceFullResync, syncDiagnostics, syncNow, syncStatus, type SyncDiagnostics
} from '~/utils/syncEngine'
import { formatAccessId } from '~/utils/syncCodec'
import { keyLabel } from '~/utils/syncSchema'

const emit = defineEmits<{ notify: [kind: 'ok' | 'err', msg: string] }>()

const expanded = ref(false)
const diag = ref<SyncDiagnostics | null>(null)
const usage = ref<{ usage: number; quota: number } | null>(null)
const busy = ref(false)
const showAllPending = ref(false)

async function refresh() {
  diag.value = syncDiagnostics()
  usage.value = await estimateStorage()
}
// 처음 읽기는 화면을 그린 뒤로 미룬다 — 접어 둔 패널의 '확인 필요' 표시에만 쓰이는데, 동기화 상태를 읽는 동안
// (기록이 수만 건이면 수십 ms 이상) 설정 화면 진입이 멈추지 않게 한다.
let firstRead: ReturnType<typeof setTimeout> | undefined
onMounted(() => { firstRead = setTimeout(() => void refresh(), 300) })
onBeforeUnmount(() => { if (firstRead) clearTimeout(firstRead) })
// 동기화가 끝날 때마다(진행 → 대기/오류) 다시 읽는다
watch(() => [syncStatus.phase, syncStatus.pending, syncStatus.configured], () => { if (expanded.value) void refresh() })
watch(expanded, (v) => { if (v) void refresh() })

const usagePct = computed(() => (usage.value ? Math.round((usage.value.usage / usage.value.quota) * 1000) / 10 : null))
const backendLabel = computed(() => ({ idb: 'IndexedDB', localStorage: 'localStorage (IndexedDB 사용 불가)', memory: '메모리 (저장 안 됨)' })[storageHealth.backend])

/** 서버에 있고 아직 받지 않은 변경 수 (마지막 수신 시점 기준) */
const behind = computed(() => {
  const d = diag.value
  if (!d || d.serverHead == null) return null
  return Math.max(0, d.serverHead - d.cursor.seq)
})
const pendingShown = computed(() => {
  const list = diag.value?.pending ?? []
  return showAllPending.value ? list : list.slice(0, 20)
})
const unknownList = computed(() => Object.entries(diag.value?.unknownKeys ?? {}))
const recordsList = computed(() =>
  Object.entries(diag.value?.recordsByKey ?? {}).sort((a, b) => b[1] - a[1])
)
const hasProblem = computed(() => {
  const d = diag.value
  return !!storageHealth.writeError || (usagePct.value ?? 0) >= 80 ||
    !!d && (d.decryptFailed > 0 || unknownList.value.length > 0 || d.pending.length > 0 || !!syncStatus.error)
})

async function onSyncNow() {
  busy.value = true
  try { await syncNow({ manual: true }) } finally { busy.value = false; await refresh() }
  emit('notify', syncStatus.error ? 'err' : 'ok', syncStatus.error ? syncStatus.error.message : '동기화했습니다')
}

async function onFullResync() {
  if (!window.confirm(
    '서버의 데이터를 처음부터 다시 받아 이 기기의 동기화 데이터를 새로 채웁니다.\n' +
    '보내지 않은 이 기기의 변경은 보관했다가 다시 보냅니다. 계속할까요?'
  )) return
  busy.value = true
  try { await forceFullResync() } finally { busy.value = false; await refresh() }
  emit('notify', syncStatus.error ? 'err' : 'ok', syncStatus.error ? syncStatus.error.message : '서버 데이터를 다시 받았습니다')
}

function onClearLog() {
  clearDiagnostics()
  void refresh()
  emit('notify', 'ok', '진단 기록을 지웠습니다')
}

async function onCopy() {
  const d = diag.value
  const lines = [
    `저장소: ${backendLabel.value}${usage.value ? ` · ${fmtBytes(usage.value.usage)} / ${fmtBytes(usage.value.quota)} (${usagePct.value}%)` : ''}`,
    storageHealth.writeError ? `저장 오류: ${storageHealth.writeError}` : ''
  ]
  if (d) {
    lines.push(
      `공간: ${formatAccessId(d.syncId)} · 기기: ${d.deviceId.slice(0, 8)}`,
      `커서 seq ${d.cursor.seq} / 서버 head ${d.serverHead ?? '-'} · epoch ${d.cursor.epoch}`,
      `마지막 동기화: ${d.cursor.lastSyncAt ? fmtTime(d.cursor.lastSyncAt) : '-'}`,
      `보내지 않은 변경: ${d.pending.length}건`,
      ...d.pending.slice(0, 20).map((p) => `  - [${keyLabel(p.key)}] ${p.deleted ? '(삭제) ' : ''}${p.title}`),
      `복호화 실패: ${d.decryptFailed}건`,
      unknownList.value.length ? `모르는 저장 키: ${unknownList.value.map(([k, n]) => `${k} ${n}건`).join(', ')}` : '',
      ...d.errors.slice(-5).map((e) => `오류 ${fmtTime(e.at)} ${e.code}: ${e.message}`)
    )
  }
  const text = lines.filter(Boolean).join('\n')
  try {
    await navigator.clipboard.writeText(text)
    copyFallback.value = ''
    emit('notify', 'ok', '진단 정보를 복사했습니다 (접속키는 들어 있지 않습니다)')
  } catch {
    // 클립보드 권한이 없는 환경(일부 브라우저·앱 내 웹뷰) — 직접 복사할 수 있게 글상자로 보여 준다
    copyFallback.value = text
    await nextTick()
    fallbackEl.value?.focus()
    fallbackEl.value?.select()
    emit('notify', 'err', '자동 복사가 막혀 있습니다. 아래 글상자에서 직접 복사하세요')
  }
}
const copyFallback = ref('')
const fallbackEl = ref<HTMLTextAreaElement | null>(null)

function fmtBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.round(n / 1024).toLocaleString('ko-KR')}KB`
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(1)}MB`
  return `${(n / 1024 ** 3).toFixed(1)}GB`
}
function fmtTime(t: number): string {
  return new Date(t).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })
}
</script>

<template>
  <section class="card diag">
    <button type="button" class="diag-toggle" :aria-expanded="expanded" @click="expanded = !expanded">
      <div class="text-left">
        <h3 class="font-semibold text-slate-900">
          저장소 · 동기화 진단
          <span v-if="hasProblem" class="badge-warn">확인 필요</span>
        </h3>
        <p class="text-xs text-slate-500 mt-0.5">
          데이터가 어디에 얼마나 저장돼 있는지, 다른 기기로 보내지 못한 항목이 있는지 확인하고 복구합니다.
        </p>
      </div>
      <span class="chev" aria-hidden="true">{{ expanded ? '▲' : '▼' }}</span>
    </button>

    <div v-if="expanded" class="diag-body">
      <!-- 저장소 -->
      <div class="block">
        <h4>브라우저 저장소</h4>
        <dl class="grid-dl">
          <dt>저장 위치</dt><dd>{{ backendLabel }}</dd>
          <dt>사용량</dt>
          <dd>
            <template v-if="usage">
              {{ fmtBytes(usage.usage) }} / {{ fmtBytes(usage.quota) }}
              <span :class="(usagePct ?? 0) >= 80 ? 'text-rose-700 font-semibold' : 'text-slate-500'">({{ usagePct }}%)</span>
              <div class="meter" role="meter" :aria-valuenow="usagePct ?? 0" aria-valuemin="0" aria-valuemax="100" aria-label="저장 공간 사용률">
                <div class="meter-fill" :data-high="(usagePct ?? 0) >= 80" :style="{ width: Math.min(100, usagePct ?? 0) + '%' }" />
              </div>
            </template>
            <span v-else class="text-slate-500">이 브라우저는 사용량을 알려 주지 않습니다</span>
          </dd>
        </dl>
        <p v-if="storageHealth.writeError" class="problem">{{ storageHealth.writeError }} 백업(JSON 내보내기)을 먼저 받아 두세요.</p>
        <p v-else-if="(usagePct ?? 0) >= 80" class="problem">저장 공간이 거의 찼습니다. 백업을 받은 뒤 쓰지 않는 데이터를 정리하세요.</p>
      </div>

      <!-- 동기화 -->
      <div v-if="!diag" class="block">
        <h4>기기 동기화</h4>
        <p class="text-sm text-slate-500">이 기기는 동기화를 쓰지 않습니다.</p>
      </div>
      <template v-else>
        <div class="block">
          <h4>기기 동기화</h4>
          <dl class="grid-dl">
            <dt>공간 / 기기</dt><dd><span class="mono">{{ formatAccessId(diag.syncId) }}</span> · 기기 <span class="mono">{{ diag.deviceId.slice(0, 8) }}</span></dd>
            <dt>받은 위치</dt>
            <dd>
              <span class="mono">seq {{ diag.cursor.seq.toLocaleString('ko-KR') }}</span>
              <span class="text-slate-500"> / 서버 {{ diag.serverHead != null ? diag.serverHead.toLocaleString('ko-KR') : '-' }} · epoch {{ diag.cursor.epoch }}</span>
              <span v-if="behind" class="text-amber-700"> · 받지 않은 변경 약 {{ behind.toLocaleString('ko-KR') }}건</span>
            </dd>
            <dt>마지막 동기화</dt><dd>{{ diag.cursor.lastSyncAt ? fmtTime(diag.cursor.lastSyncAt) : '아직 없음' }}</dd>
            <dt>현재 상태</dt>
            <dd :class="syncStatus.error ? 'text-rose-700' : ''">{{ syncStatus.error ? `${syncStatus.error.message} (${syncStatus.error.code})` : syncStatus.deferred ? '저장하지 않은 거래 편집이 있어 받기를 미뤘습니다' : '정상' }}</dd>
          </dl>
          <div class="actions">
            <button type="button" class="btn-primary" :disabled="busy || syncStatus.phase === 'syncing'" @click="onSyncNow">지금 동기화</button>
            <button type="button" class="btn-secondary" :disabled="busy || syncStatus.phase === 'syncing'" @click="onFullResync">서버에서 전체 다시 받기</button>
            <button type="button" class="btn-secondary" @click="onCopy">진단 정보 복사</button>
          </div>
          <textarea
            v-if="copyFallback" ref="fallbackEl" class="copy-fallback" readonly rows="8"
            aria-label="진단 정보 (직접 복사)" :value="copyFallback"
          />
        </div>

        <div class="block">
          <h4>보내지 않은 변경 <span class="count">{{ diag.pending.length.toLocaleString('ko-KR') }}건</span></h4>
          <p v-if="!diag.pending.length" class="text-sm text-slate-500">모든 변경을 서버에 보냈습니다.</p>
          <ul v-else class="pending">
            <li v-for="p in pendingShown" :key="p.rid">
              <span class="chip">{{ keyLabel(p.key) }}</span>
              <span v-if="p.deleted" class="chip chip-del">삭제</span>
              <span class="title">{{ p.title }}</span>
              <time class="when">{{ fmtTime(p.updatedAt) }}</time>
            </li>
          </ul>
          <button v-if="diag.pending.length > 20" type="button" class="btn-mini mt-2" @click="showAllPending = !showAllPending">
            {{ showAllPending ? '20건만 보기' : `전체 ${diag.pending.length.toLocaleString('ko-KR')}건 보기` }}
          </button>
          <p v-if="diag.held.length" class="text-xs text-amber-800 mt-2">
            이 기기에서만 초기화해 보류 중: {{ diag.held.map(keyLabel).join(', ') }} — 위 기기 동기화의 '동기화 저장'으로 보냅니다.
          </p>
        </div>

        <div class="block">
          <h4>동기화된 항목</h4>
          <ul class="records">
            <li v-for="[k, n] in recordsList" :key="k"><span>{{ keyLabel(k) }}</span><b>{{ n.toLocaleString('ko-KR') }}</b></li>
          </ul>
        </div>

        <div class="block">
          <h4>건너뛴 레코드 · 최근 오류</h4>
          <p v-if="diag.decryptFailed" class="problem">
            복호화하지 못한 레코드 {{ diag.decryptFailed }}건 — 다른 접속키로 쓰였거나 손상된 데이터입니다. 계속 늘면 이 기기를 해제하고 다시 참여하세요.
          </p>
          <p v-if="unknownList.length" class="problem">
            이 앱 버전이 모르는 데이터 {{ unknownList.reduce((s, [, n]) => s + n, 0) }}건을 건너뛰었습니다
            ({{ unknownList.map(([k]) => k).join(', ') }}). 앱을 새로고침해 최신 버전으로 바꾼 뒤 '서버에서 전체 다시 받기'를 누르세요.
          </p>
          <ul v-if="diag.errors.length" class="errors">
            <li v-for="(e, i) in [...diag.errors].reverse()" :key="i">
              <time>{{ fmtTime(e.at) }}</time> <span class="mono">{{ e.code }}</span> {{ e.message }}
            </li>
          </ul>
          <p v-if="!diag.decryptFailed && !unknownList.length && !diag.errors.length" class="text-sm text-slate-500">기록된 문제가 없습니다.</p>
          <button v-else type="button" class="btn-mini mt-2" @click="onClearLog">기록 지우기</button>
        </div>
      </template>
    </div>
  </section>
</template>

<style scoped>
.diag-toggle { @apply w-full flex items-start justify-between gap-3; }
.diag-toggle:focus-visible { @apply outline-none ring-2 ring-brand-500 rounded-md; }
.chev { @apply text-xs text-slate-400 mt-1; }
.badge-warn { @apply ml-2 align-middle text-xs font-medium px-1.5 py-0.5 rounded bg-amber-100 text-amber-800; }
.diag-body { @apply mt-4 flex flex-col gap-4; }
.block { @apply border border-slate-200 rounded-lg p-3; }
.block h4 { @apply text-sm font-semibold text-slate-800 mb-2; }
.count { @apply ml-1 text-xs font-medium text-slate-500; }
.grid-dl { @apply grid gap-x-4 gap-y-1.5 text-sm; grid-template-columns: max-content 1fr; }
.grid-dl dt { @apply text-slate-500; }
.grid-dl dd { @apply text-slate-800 min-w-0 break-words; }
.mono { font-variant-numeric: tabular-nums; @apply font-mono text-[13px]; }
.meter { @apply mt-1 h-1.5 w-full max-w-xs rounded-full bg-slate-100 overflow-hidden; }
.meter-fill { @apply h-full bg-brand-500; }
.meter-fill[data-high='true'] { @apply bg-rose-500; }
.problem { @apply mt-2 text-sm text-rose-800 bg-rose-50 border border-rose-200 rounded-md px-3 py-2; }
.actions { @apply mt-3 flex flex-wrap gap-2; }
.copy-fallback { @apply mt-3 w-full rounded-md border border-slate-300 bg-slate-50 p-2 font-mono text-xs text-slate-800; }
.pending { @apply flex flex-col divide-y divide-slate-100 text-sm max-h-72 overflow-auto; }
.pending li { @apply flex items-center gap-2 py-1.5 min-w-0; }
.pending .title { @apply flex-1 min-w-0 truncate text-slate-800; }
.pending .when { @apply text-xs text-slate-500 whitespace-nowrap; }
.chip { @apply text-xs px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 whitespace-nowrap; }
.chip-del { @apply bg-rose-100 text-rose-800; }
.records { @apply grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2; }
.records li { @apply flex justify-between gap-2; }
.records b { font-variant-numeric: tabular-nums; @apply font-semibold text-slate-800; }
.errors { @apply flex flex-col gap-1 text-sm text-slate-700; }
.errors time { @apply text-xs text-slate-500; }
@media (max-width: 480px) { .grid-dl { grid-template-columns: 1fr; } .grid-dl dt { @apply mt-1; } }

.btn-primary { @apply px-3 py-1.5 rounded-md bg-brand-600 text-white text-sm font-medium hover:bg-brand-700 disabled:opacity-50; }
.btn-secondary { @apply px-3 py-1.5 rounded-md border border-slate-300 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50 disabled:opacity-50; }
.btn-mini { @apply px-2 py-0.5 rounded border border-slate-300 bg-white text-slate-600 text-xs hover:bg-slate-50; }
:is(.btn-primary, .btn-secondary, .btn-mini):focus-visible { @apply outline-none ring-2 ring-brand-500 ring-offset-1; }
</style>
