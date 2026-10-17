<script setup lang="ts">
import { onMounted } from 'vue'
import { useBackupAutomation } from '~/composables/useBackupAutomation'

const b = useBackupAutomation()
const { meta, supported, perm, busy, message, lastBackupDays } = b

onMounted(() => { b.reload(); b.refreshPermission() })

function num(v: unknown, min: number, max: number, fallback: number): number {
  const n = Math.floor(Number(v))
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}
const lastLabel = () => {
  if (!meta.value.lastBackupAt) return '아직 백업한 적이 없습니다'
  const d = lastBackupDays.value
  const t = new Date(meta.value.lastBackupAt).toLocaleString('ko-KR')
  return `${t} (${d === 0 ? '오늘' : `${d}일 전`})`
}
</script>

<template>
  <section class="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
    <header>
      <h3 class="text-sm font-semibold text-slate-800">백업 자동화</h3>
      <p class="mt-1 text-xs text-slate-500">마지막 백업: {{ lastLabel() }}</p>
    </header>

    <div class="flex flex-wrap items-center gap-3">
      <label class="text-xs text-slate-600">백업이 없으면 알림</label>
      <input type="number" min="0" max="365" class="x-input w-20" :value="meta.remindDays"
        @change="b.update({ remindDays: num(($event.target as HTMLInputElement).value, 0, 365, 7) })" />
      <span class="text-xs text-slate-500">일 이상 (0 = 알림 끔)</span>
    </div>

    <div class="border-t border-slate-100 pt-4 space-y-3">
      <h4 class="text-xs font-semibold text-slate-700">폴더 자동 백업</h4>
      <p v-if="!supported" class="text-xs text-amber-600">이 브라우저는 폴더 접근(File System Access API)을 지원하지 않습니다. Chrome·Edge에서 사용하세요. 알림 + 수동 내려받기는 그대로 동작합니다.</p>
      <template v-else>
        <div class="flex flex-wrap items-center gap-2">
          <button type="button" class="x-btn" @click="b.connectFolder()">{{ meta.folderName ? '폴더 변경' : '폴더 선택' }}</button>
          <button v-if="meta.folderName" type="button" class="x-btn" :disabled="busy" @click="b.backupNow({ interactive: true })">지금 백업</button>
          <button v-if="meta.folderName" type="button" class="x-btn" @click="b.disconnectFolder()">연결 해제</button>
          <span v-if="meta.folderName" class="text-xs text-slate-500">
            📁 {{ meta.folderName }} ·
            <span :class="perm === 'granted' ? 'text-emerald-600' : 'text-amber-600'">{{ perm === 'granted' ? '권한 있음' : '권한 재확인 필요' }}</span>
          </span>
        </div>
        <button v-if="meta.folderName && perm === 'prompt'" type="button" class="x-btn" @click="b.grantPermission()">폴더 권한 허용하고 백업</button>

        <template v-if="meta.folderName">
          <label class="flex items-center gap-2 text-xs text-slate-700">
            <input type="checkbox" :checked="meta.autoEnabled" @change="b.update({ autoEnabled: ($event.target as HTMLInputElement).checked })" />
            앱을 열 때 간격이 지났으면 자동으로 백업
          </label>
          <div class="flex flex-wrap items-center gap-3 text-xs text-slate-600">
            <span>간격</span>
            <input type="number" min="1" max="90" class="x-input w-20" :value="meta.autoIntervalDays"
              @change="b.update({ autoIntervalDays: num(($event.target as HTMLInputElement).value, 1, 90, 1) })" />
            <span>일마다, 최근</span>
            <input type="number" min="1" max="200" class="x-input w-20" :value="meta.keepFiles"
              @change="b.update({ keepFiles: num(($event.target as HTMLInputElement).value, 1, 200, 14) })" />
            <span>개만 보관</span>
          </div>
        </template>
        <p class="text-[11px] text-slate-400 leading-relaxed">
          브라우저는 새로 열 때마다 폴더 접근 권한을 다시 확인합니다. 권한이 풀리면 상단 배너의 버튼을 한 번 눌러 허용하세요.
          파일명은 <code>expense-tracker-auto-YYYYMMDD-HHmm.json</code>이며, 보관 개수를 넘으면 이 이름의 오래된 파일만 지웁니다.
          OneDrive 같은 동기화 폴더를 고르면 오프사이트 백업이 됩니다.
        </p>
      </template>
      <p v-if="message" class="text-xs" :class="message.kind === 'ok' ? 'text-emerald-600' : 'text-rose-600'">{{ message.text }}</p>
    </div>
  </section>
</template>
