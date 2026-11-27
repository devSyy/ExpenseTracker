<script setup lang="ts">
// 차량 구매 — 한 페이지 안에서 탭으로 나눈다. 탭은 URL 쿼리(?tab=)에 실려서 새로고침·링크 공유에도 유지된다.
//   tco       : 후보 차량의 보유 기간 총 소유비용(TCO) 시뮬레이터
//   compare   : 현금 / 카드 일시불 / 카드 할부 / 오토금융 구매 비용 비교
//   checklist : 혜택·할인 체크리스트
// 차량 데이터 업로드/내보내기(CarDataTransfer)는 세 탭 공통으로 위에 둔다.
import { computed } from 'vue'

useHead({ title: '차량 구매 · 가계부' })

const TABS = [
  { key: 'tco', label: 'TCO 시뮬레이터' },
  { key: 'compare', label: '구매 비용 비교' },
  { key: 'checklist', label: '혜택 체크리스트' }
] as const
type TabKey = typeof TABS[number]['key']

const route = useRoute()
const router = useRouter()
const tab = computed<TabKey>(() => {
  const q = Array.isArray(route.query.tab) ? route.query.tab[0] : route.query.tab
  return TABS.some((t) => t.key === q) ? (q as TabKey) : 'tco'
})
function setTab(k: TabKey) {
  if (k !== tab.value) router.replace({ query: { ...route.query, tab: k } })
}
</script>

<template>
  <div class="page-shell section-gap">
    <div class="flex items-center justify-between flex-wrap gap-3">
      <h1 class="text-2xl font-bold text-slate-900">차량 구매</h1>
      <nav class="text-xs text-slate-400 flex items-center gap-1.5">
        <NuxtLink to="/dashboard" class="hover:text-slate-700">홈</NuxtLink>
        <span>›</span>
        <span class="text-slate-700 font-medium">차량 구매</span>
      </nav>
    </div>

    <div class="flex gap-1 border-b border-slate-200 overflow-x-auto" role="tablist" aria-label="차량 구매 메뉴">
      <button
        v-for="t in TABS" :key="t.key" type="button" role="tab" :aria-selected="tab === t.key"
        :class="['whitespace-nowrap px-4 py-2.5 text-sm font-semibold border-b-2 -mb-px transition-colors',
          tab === t.key ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800']"
        @click="setTab(t.key)"
      >{{ t.label }}</button>
    </div>

    <CarDataTransfer />

    <CarTcoSimulator v-if="tab === 'tco'" />
    <CarPurchaseCompare v-else-if="tab === 'compare'" />
    <CarBenefitChecklist v-else />
  </div>
</template>
