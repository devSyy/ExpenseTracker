<script setup lang="ts">
// 주택 탭(?tab=homes) — 목록 카드 → 선택한 주택 상세. 등록·수정 폼은 목록 위에 연다.
// 선택한 주택은 URL 쿼리(?house=)에 실어 새로고침해도 유지한다.
import { computed, ref, watch } from 'vue'
import { formatEokMan } from '~/utils/format'
import { withBackupHint } from '~/utils/backupHint'
import { PRICE_STALE_DAYS, type PriceSource } from '~/utils/housingData'
import { useHousing, type HouseInput } from '~/composables/useHousing'

const emit = defineEmits<{ (e: 'notify', kind: 'ok' | 'err', text: string): void }>()
const housing = useHousing()
const { summaries, totals } = housing

const route = useRoute()
const router = useRouter()
const selectedId = computed<string | null>(() => {
  const q = Array.isArray(route.query.house) ? route.query.house[0] : route.query.house
  if (q && summaries.value.some((s) => s.house.id === q)) return q as string
  return summaries.value[0]?.house.id ?? null
})
function select(id: string) {
  if (id !== route.query.house) router.replace({ query: { ...route.query, house: id } })
}
const selected = computed(() => (selectedId.value ? housing.summaryOf(selectedId.value) : undefined))

// ── 폼 ──
const formMode = ref<'none' | 'add' | 'edit'>('none')
const formKey = ref(0)
const top = ref<HTMLElement | null>(null)
function openAdd() { formMode.value = 'add'; formKey.value++; top.value?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }
function openEdit() { formMode.value = 'edit'; formKey.value++; top.value?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }
function closeForm() { formMode.value = 'none' }
// 다른 주택을 고르면 수정 폼은 닫는다(엉뚱한 주택을 고치지 않게)
watch(selectedId, () => { if (formMode.value === 'edit') formMode.value = 'none' })

function onSave(input: HouseInput, initialPrice: { price: number; date: string; source: PriceSource } | null) {
  if (formMode.value === 'edit' && selectedId.value) {
    housing.updateHouse(selectedId.value, input)
    emit('notify', 'ok', withBackupHint('주택 정보를 저장했습니다'))
  } else {
    const h = housing.addHouse(input, initialPrice)
    select(h.id)
    emit('notify', 'ok', withBackupHint(`'${h.name}'을(를) 등록했습니다`))
  }
  formMode.value = 'none'
}

function onRemove() {
  const s = selected.value
  if (!s) return
  const loanNote = s.loanCount > 0 ? `\n연결된 대출 ${s.loanCount}건은 연결만 풀리고 대출 메뉴에 남습니다.` : ''
  if (!window.confirm(`'${s.house.name}'과(와) 시세 이력을 삭제할까요?${loanNote}\n되돌릴 수 없습니다.`)) return
  const r = housing.removeHouse(s.house.id)
  if (!r.removed) return
  formMode.value = 'none'
  const rest = summaries.value[0]?.house.id
  router.replace({ query: { ...route.query, house: rest } })
  emit('notify', 'ok', withBackupHint(r.unlinkedLoans ? `삭제했습니다 · 대출 ${r.unlinkedLoans}건은 대출 메뉴에 남아 있습니다` : '삭제했습니다'))
}

const staleLabel = (days: number | null) => (days !== null && days > PRICE_STALE_DAYS ? `${Math.floor(days / 30)}개월 전 시세` : '')
</script>

<template>
  <div ref="top" class="section-gap scroll-mt-4">
    <!-- 빈 상태 (E-01) -->
    <section v-if="summaries.length === 0 && formMode !== 'add'" class="card text-center py-12">
      <div class="mx-auto w-12 h-12 rounded-full bg-brand-50 text-brand-700 grid place-items-center" aria-hidden="true">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9.5L12 3l9 6.5V21H3z" /><path d="M9 21V12h6v9" /></svg>
      </div>
      <p class="mt-4 text-slate-800 font-bold">집을 등록하면 지금 순자산과 10년 뒤 모습을 보여 드려요.</p>
      <p class="mt-1 text-sm text-slate-500">매입가·매입일만 있으면 시작할 수 있어요.</p>
      <button type="button" class="btn-primary mt-5" @click="openAdd">+ 주택 등록</button>
    </section>

    <template v-else>
      <HousingHomeForm
        v-if="formMode !== 'none'"
        :key="formKey"
        :house="formMode === 'edit' ? selected?.house : null"
        @save="onSave"
        @cancel="closeForm"
      />

      <section v-if="summaries.length" class="card">
        <div class="flex items-center justify-between flex-wrap gap-2 mb-4">
          <h3 class="text-lg font-extrabold text-slate-900 flex items-center gap-2">
            내 주택 <span class="count-pill">{{ summaries.length }}채</span>
          </h3>
          <button v-if="formMode === 'none'" type="button" class="btn-primary" @click="openAdd">+ 주택 등록</button>
        </div>

        <div v-if="totals.count > 1" class="mb-4 grid grid-cols-3 gap-3 text-sm">
          <div class="rounded-lg bg-slate-50 p-3"><div class="text-xs font-bold text-slate-500">시세 합계</div><b class="tabular-nums">{{ formatEokMan(totals.price) }}</b></div>
          <div class="rounded-lg bg-slate-50 p-3"><div class="text-xs font-bold text-slate-500">대출 합계</div><b class="tabular-nums">{{ formatEokMan(totals.loan) }}</b></div>
          <div class="rounded-lg bg-slate-50 p-3"><div class="text-xs font-bold text-slate-500">순자산 합계</div><b :class="['tabular-nums', totals.equity < 0 && 'neg']">{{ formatEokMan(totals.equity) }}</b></div>
        </div>

        <div class="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">
          <button
            v-for="s in summaries" :key="s.house.id" type="button"
            :class="['text-left rounded-xl border p-4 transition-colors',
              s.house.id === selectedId ? 'border-brand-500 bg-brand-50/40 ring-1 ring-brand-500' : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50']"
            :aria-pressed="s.house.id === selectedId"
            @click="select(s.house.id)"
          >
            <div class="flex items-center justify-between gap-2">
              <b class="text-slate-900 truncate">{{ s.house.name }}</b>
              <span v-if="s.house.soldAt" class="badge badge-ok">매도 완료</span>
              <span v-else-if="s.current.fallback" class="badge badge-warn">시세 미입력</span>
              <span v-else-if="staleLabel(s.staleDays)" class="badge badge-warn">{{ staleLabel(s.staleDays) }}</span>
            </div>
            <div class="mt-2 text-xl font-extrabold tabular-nums text-slate-900">{{ formatEokMan(s.current.price) }}</div>
            <div class="text-[11px] text-slate-500">{{ s.current.fallback ? '매입가 기준' : `${s.current.date} 시세` }}</div>
            <dl class="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
              <dt class="text-slate-500">대출 잔액</dt><dd class="text-right tabular-nums">{{ s.loanCount ? formatEokMan(s.loanBalance) : '연결 없음' }}</dd>
              <dt class="text-slate-500">순자산</dt><dd :class="['text-right tabular-nums font-bold', s.equity < 0 && 'neg']">{{ formatEokMan(s.equity) }}</dd>
            </dl>
            <div v-if="s.ltv !== null && s.loanCount" class="mt-3">
              <div class="flex justify-between text-[11px] text-slate-500"><span>LTV</span><span class="tabular-nums">{{ s.ltv.toFixed(1) }}%</span></div>
              <div class="mt-1 h-1.5 rounded-full bg-slate-100 overflow-hidden">
                <div :class="['h-full rounded-full', s.ltv > 70 ? 'bg-rose-500' : s.ltv > 50 ? 'bg-amber-500' : 'bg-brand-500']" :style="{ width: Math.min(100, s.ltv) + '%' }" />
              </div>
            </div>
          </button>
        </div>
      </section>

      <HousingHomeDetail
        v-if="selected"
        :key="selected.house.id"
        :summary="selected"
        @edit="openEdit"
        @remove="onRemove"
        @notify="(k, t) => emit('notify', k, t)"
      />
    </template>
  </div>
</template>

<style scoped src="./housing.css"></style>
