<script setup lang="ts">
// 차량 데이터 업로드/내보내기 — 거래 엑셀과 별개로 차량 데이터(TCO 시뮬레이터 · 구매 비용 비교 · 견적 · 혜택 체크리스트)만 따로 옮긴다.
// 차량 전용 파일(.json)과 설정의 "전체 백업" 파일을 모두 받는다 (전체 백업에서는 차량 부분만 읽는다).
// 검증·병합 규칙은 utils/carData.ts — 전체 백업 복원(utils/backup.ts)과 같은 코드를 쓴다.
import { onBeforeUnmount, ref } from 'vue'
import { carPlanRepo } from '~/repositories/carPlanRepository'
import { carPurchaseRepo } from '~/repositories/carPurchaseRepository'
import { MAX_CAR_FILE_CHARS, applyCarImport, buildCarDataFile, parseCarData, type CarImportStrategy, type CarParseResult } from '~/utils/carData'
import { withBackupHint } from '~/utils/backupHint'
import { todayYmd } from '~/utils/format'

const fileInput = ref<HTMLInputElement | null>(null)
const strategy = ref<CarImportStrategy>('merge')
const pending = ref<{ name: string; parsed: CarParseResult } | null>(null)
const message = ref<{ kind: 'ok' | 'err'; text: string } | null>(null)
let timer: ReturnType<typeof setTimeout> | null = null

function notify(kind: 'ok' | 'err', text: string) {
  message.value = { kind, text }
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => { message.value = null }, kind === 'ok' ? 6000 : 9000)
}
onBeforeUnmount(() => { if (timer) clearTimeout(timer) })

const clone = (v: unknown): any => JSON.parse(JSON.stringify(v))

function exportFile() {
  try {
    const payload = buildCarDataFile({ plan: carPlanRepo.state.value, purchase: carPurchaseRepo.state.value })
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `car-data-${todayYmd().replace(/-/g, '')}.json`
    a.click()
    URL.revokeObjectURL(url)
    notify('ok', '차량 데이터 파일이 다운로드되었습니다')
  } catch (e) {
    notify('err', `내보내기 실패: ${(e as Error).message}`)
  }
}

async function onPick(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = '' // 같은 파일을 다시 고를 수 있게
  if (!file) return
  pending.value = null
  if (file.size > MAX_CAR_FILE_CHARS) return notify('err', '파일이 너무 큽니다 (5MB 이하)')
  try {
    const parsed = parseCarData(await file.text())
    if (!parsed.ok) return notify('err', `불러오지 못했습니다 · ${parsed.errors[0]}`)
    message.value = null
    pending.value = { name: file.name, parsed }
  } catch (err) {
    notify('err', `파일을 읽지 못했습니다: ${(err as Error).message}`)
  }
}

function apply() {
  const p = pending.value
  if (!p) return
  try {
    // 복사본으로 계산한 뒤 한 번에 반영 (중간에 실패해도 현재 데이터는 그대로)
    const current = { plan: clone(carPlanRepo.state.value), purchase: clone(carPurchaseRepo.state.value) }
    const r = applyCarImport(current, p.parsed, strategy.value)
    if (r.plan) carPlanRepo.state.value = r.bundle.plan
    if (r.purchase) carPurchaseRepo.state.value = r.bundle.purchase
    const s = p.parsed.summary
    const parts = [
      r.plan ? `후보 ${s.candidates}대` : '',
      r.purchase ? `견적 ${s.quotes}개 · 체크리스트 ${s.checklist}개` : ''
    ].filter(Boolean).join(' · ')
    const label = strategy.value === 'replace' ? '교체' : '병합'
    notify('ok', withBackupHint(`차량 데이터를 ${label}했습니다 (${parts})${r.notes.length ? '\n' + r.notes.join('\n') : ''}`))
    pending.value = null
  } catch (e) {
    notify('err', `적용 실패: ${(e as Error).message}`)
  }
}
</script>

<template>
  <div class="card !py-3">
    <div class="flex items-center justify-between gap-2 flex-wrap">
      <div class="min-w-0">
        <span class="text-sm font-semibold text-slate-800">차량 데이터</span>
        <span class="ml-2 text-xs text-slate-500">후보 · 견적 · 체크리스트를 파일로 옮깁니다. 거래 데이터와는 별개이며 전체 백업에도 포함됩니다.</span>
      </div>
      <div class="flex gap-2">
        <button type="button" class="x-btn-sm" @click="exportFile">내보내기</button>
        <button type="button" class="x-btn-sm" @click="fileInput?.click()">업로드</button>
        <input ref="fileInput" type="file" accept="application/json,.json" class="hidden" @change="onPick" />
      </div>
    </div>

    <p v-if="message" :class="['mt-2 rounded-lg px-3 py-2 text-sm whitespace-pre-line', message.kind === 'ok' ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-700']" role="status" aria-live="polite">{{ message.text }}</p>

    <!-- 적용 전 확인 -->
    <div v-if="pending" class="mt-3 rounded-xl border border-brand-200 bg-brand-50/40 p-3 text-sm" role="dialog" aria-label="차량 데이터 업로드 확인">
      <div class="font-semibold text-slate-900">{{ pending.name }}</div>
      <div class="mt-0.5 text-xs text-slate-600">
        {{ pending.parsed.source === 'backup' ? '전체 백업 파일 — 차량 데이터만 읽었습니다' : '차량 데이터 파일' }} ·
        <template v-if="pending.parsed.plan">TCO 후보 {{ pending.parsed.summary.candidates }}대</template>
        <template v-if="pending.parsed.plan && pending.parsed.purchase"> · </template>
        <template v-if="pending.parsed.purchase">견적 {{ pending.parsed.summary.quotes }}개 · 체크리스트 {{ pending.parsed.summary.checklist }}개</template>
      </div>
      <ul v-if="pending.parsed.warnings.length" class="mt-1.5 space-y-0.5 text-xs text-amber-800">
        <li v-for="(w, i) in pending.parsed.warnings" :key="i">확인 · {{ w }}</li>
      </ul>

      <fieldset class="mt-2.5 flex flex-wrap gap-x-5 gap-y-1">
        <legend class="sr-only">적용 방식</legend>
        <label class="inline-flex items-center gap-2 cursor-pointer">
          <input v-model="strategy" type="radio" value="merge" class="h-4 w-4 text-brand-600" />
          <span><b>병합</b> <span class="text-xs text-slate-500">기존 데이터에 합칩니다 (같은 항목은 파일 값 우선)</span></span>
        </label>
        <label class="inline-flex items-center gap-2 cursor-pointer">
          <input v-model="strategy" type="radio" value="replace" class="h-4 w-4 text-brand-600" />
          <span><b>교체</b> <span class="text-xs text-slate-500">파일에 있는 부분을 통째로 바꿉니다</span></span>
        </label>
      </fieldset>
      <p v-if="strategy === 'replace'" class="mt-1.5 text-xs text-rose-700">교체하면 현재 차량 데이터가 사라집니다. 필요하면 먼저 "내보내기"로 저장해 두세요.</p>

      <div class="mt-3 flex gap-2">
        <button type="button" :class="strategy === 'replace' ? 'x-btn x-btn-danger' : 'x-btn-primary'" @click="apply">{{ strategy === 'replace' ? '교체 적용' : '병합 적용' }}</button>
        <button type="button" class="x-btn" @click="pending = null">취소</button>
      </div>
    </div>
  </div>
</template>
