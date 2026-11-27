<script setup lang="ts">
// 주택 — 한 페이지 안에서 탭으로 나눈다(차량 구매 /car-plan?tab= 패턴). 설계: docs/주택자산_주택담보대출_기능설계.md §3
//   overview : 주택 자산 대시보드(카드 8개 + 그래프)
//   homes : 주택 목록 · 상세 · 등록/수정 · 시세 이력
//   loans : 주택에 연결한 대출 현황 · 기존 대출 연결 · 새 대출 추가
//   schedule : 회차별 상환 스케줄 · 실납부 기록
//   price : 주택 가격 시뮬레이션 + 미래 자산 시뮬레이션
//   rate : 금리 변동 시뮬레이션
//   prepay : 조기상환 분석 A/B · 계획 저장
//   sell : 매도 손익 · 손익분기
//   cashflow : 월별 현금흐름 · LTV · DSR
// 금리·조기상환·매도 분석 탭(P1)은 이후 단계에서 여기에 더한다.
import { computed, ref } from 'vue'

useHead({ title: '주택 · 가계부' })

const TABS = [
  { key: 'overview', label: '대시보드' },
  { key: 'homes', label: '주택' },
  { key: 'loans', label: '대출' },
  { key: 'schedule', label: '상환 스케줄' },
  { key: 'price', label: '시뮬레이션' },
  { key: 'rate', label: '금리 변동' },
  { key: 'prepay', label: '조기상환' },
  { key: 'sell', label: '매도 손익' },
  { key: 'cashflow', label: '현금흐름' }
] as const
type TabKey = typeof TABS[number]['key']

const route = useRoute()
const router = useRouter()
const tab = computed<TabKey>(() => {
  const q = Array.isArray(route.query.tab) ? route.query.tab[0] : route.query.tab
  return TABS.some((t) => t.key === q) ? (q as TabKey) : 'overview'
})
function setTab(k: TabKey) {
  if (k !== tab.value) router.replace({ query: { ...route.query, tab: k } })
}

const toast = ref<{ kind: 'ok' | 'err'; text: string } | null>(null)
let toastTimer: number | undefined
function notify(kind: 'ok' | 'err', text: string) {
  toast.value = { kind, text }
  if (toastTimer) window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => (toast.value = null), 3600) as unknown as number
}
</script>

<template>
  <div class="page-shell section-gap">
    <div class="flex items-center justify-between flex-wrap gap-3">
      <h1 class="text-2xl font-bold text-slate-900">주택</h1>
      <nav class="text-xs text-slate-400 flex items-center gap-1.5">
        <NuxtLink to="/dashboard" class="hover:text-slate-700">홈</NuxtLink>
        <span>›</span>
        <span class="text-slate-700 font-medium">주택</span>
      </nav>
    </div>

    <transition name="toast-drop">
      <div
        v-if="toast"
        role="status"
        :class="[
          'fixed top-6 inset-x-0 mx-auto w-fit text-center z-50 px-4 py-2 rounded-lg shadow text-sm whitespace-pre-line max-w-sm leading-relaxed',
          toast.kind === 'ok' ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
        ]"
      >{{ toast.text }}</div>
    </transition>

    <div v-if="TABS.length > 1" class="flex gap-1 border-b border-slate-200 overflow-x-auto" role="tablist" aria-label="주택 메뉴">
      <button
        v-for="t in TABS" :key="t.key" type="button" role="tab" :aria-selected="tab === t.key"
        :class="['whitespace-nowrap px-4 py-2.5 text-sm font-semibold border-b-2 -mb-px transition-colors',
          tab === t.key ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800']"
        @click="setTab(t.key)"
      >{{ t.label }}</button>
    </div>

    <HousingOverviewTab v-if="tab === 'overview'" />
    <HousingHomesTab v-else-if="tab === 'homes'" @notify="notify" />
    <HousingLoansTab v-else-if="tab === 'loans'" @notify="notify" />
    <HousingScheduleTab v-else-if="tab === 'schedule'" @notify="notify" />
    <HousingSimTab v-else-if="tab === 'price'" />
    <HousingRateTab v-else-if="tab === 'rate'" />
    <HousingPrepayTab v-else-if="tab === 'prepay'" @notify="notify" />
    <HousingSellTab v-else-if="tab === 'sell'" />
    <HousingCashflowTab v-else-if="tab === 'cashflow'" @notify="notify" />

    <p class="text-[11px] text-slate-400">시세·순자산은 입력한 값 기준이에요. 외부 시세를 자동으로 가져오지 않습니다.</p>
  </div>
</template>
