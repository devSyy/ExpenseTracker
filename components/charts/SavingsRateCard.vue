<script setup lang="ts">
// 저축 비율 카드 — 수입 중 저축으로 빠진 비율 (저축 ÷ 수입).
// useExpenses().savingsRate 와 같은 값이고, 수입지출 흐름의 '총저축 · 수입의 N%'와 일치한다.
// 전역 필터(연·월·가족)를 그대로 따르며, 연/월이 지정돼 있으면 직전 기간 비율과 비교한다.
import { computed } from 'vue'
import { useExpenses } from '~/composables/useExpenses'
import { useFlowSummary } from '~/composables/useFlowSummary'
import { formatKRW, formatPercent } from '~/utils/format'
import { useMonthlySavingsGoal } from '~/composables/useSavingsGoals'

const { periodComparison, filteredAll } = useExpenses()
// 순수지 Hero · 수입은 어디로 갔나 · 흐름과 같은 값(저축 ÷ 수입)을 쓴다
const { income: incomeTotal, savings: savingsTotal, savingsRate, expense: expenseTotal, remaining, savingsGroups, periodLabel } = useFlowSummary()
const { monthlyGoal } = useMonthlySavingsGoal()

const rate = computed<number | null>(() => (savingsRate.value === null ? null : savingsRate.value * 100))
// 저축이 수입을 넘을 수 있으므로(예: 적금 해지 후 재예치) 게이지는 0~100%로 자른다
const meterPct = computed(() => (rate.value === null ? 0 : Math.min(100, Math.max(0, rate.value))))

// 월 저축 목표 기준선 — 기간 내 거래가 있는 월 수 × 월 목표 = 기간 목표 금액, 이를 수입으로 나눈 값이 기준선 위치(%)
const monthCount = computed(() => Math.max(1, new Set(filteredAll.value.map((t) => t.monthLabel)).size))
const goalTotal = computed(() => monthlyGoal.value * monthCount.value)
const goalPct = computed<number | null>(() =>
  monthlyGoal.value > 0 && incomeTotal.value > 0 ? (goalTotal.value / incomeTotal.value) * 100 : null
)
const goalLinePct = computed(() => (goalPct.value === null ? null : Math.min(100, goalPct.value)))
const goalGap = computed(() => savingsTotal.value - goalTotal.value)

// 진행 중인 기간이면 직전 기간도 같은 날짜까지만 잘라 비교한다 (useExpenses.periodComparison)
const prevName = computed(() =>
  (periodComparison.value.unit === 'month' ? '지난달' : '지난해') + (periodComparison.value.partial ? ' 같은 기간' : '')
)
const prev = computed(() => {
  const p = periodComparison.value.previous
  if (!p || p.income <= 0) return null
  return { label: p.label, rate: (p.savings / p.income) * 100 }
})
const diff = computed<number | null>(() => (rate.value !== null && prev.value ? rate.value - prev.value.rate : null))
</script>

<template>
  <section class="card">
    <h3 class="font-semibold text-slate-900 text-base">저축 비율</h3>

    <template v-if="rate !== null">
      <!-- 마우스를 올리거나 포커스하면 요약 팝오버 -->
      <div class="sr-wrap" tabindex="0">
        <div class="mt-2 flex items-baseline flex-wrap gap-x-3 gap-y-1">
          <span class="text-5xl font-black tracking-tight tabular-nums text-slate-900">{{ formatPercent(rate) }}</span>
          <span class="text-sm text-slate-500">
            수입 {{ formatKRW(incomeTotal) }} 중 {{ formatKRW(savingsTotal) }}
          </span>
        </div>

        <!-- 막대 + 25/50/75% 눈금 + 월 저축 목표 실선(위에 작은 금액) + 직전 기간 위치(아래) -->
        <div class="relative pt-5 mt-2">
          <div
            class="relative h-[22px] rounded-lg bg-slate-100 overflow-hidden"
            role="meter" aria-label="저축 비율" :aria-valuenow="meterPct" aria-valuemin="0" aria-valuemax="100"
          >
            <div class="absolute inset-y-0 left-0 rounded-lg bg-teal-700 min-w-[4px]" :style="{ width: meterPct + '%' }"></div>
            <span v-for="n in [25, 50, 75]" :key="n" class="absolute inset-y-0 w-0.5 bg-white/90" :style="{ left: n + '%' }" aria-hidden="true"></span>
          </div>
          <template v-if="goalLinePct !== null">
            <div class="absolute top-3.5 -bottom-1.5 w-0.5 bg-slate-900" :style="{ left: `calc(${goalLinePct}% - 1px)` }" aria-hidden="true"></div>
            <span
              class="absolute top-0 text-[11px] leading-none font-semibold text-slate-600 whitespace-nowrap tabular-nums"
              :style="goalLinePct > 70 ? { right: `calc(${100 - goalLinePct}% + 5px)` } : { left: `calc(${goalLinePct}% + 5px)` }"
            >목표 {{ formatKRW(goalTotal) }}</span>
          </template>
          <span
            v-if="prev"
            class="absolute text-[11px] text-slate-600 whitespace-nowrap tabular-nums"
            :style="{ top: 'calc(100% + 1px)', left: Math.min(100, Math.max(0, prev.rate)) + '%', transform: 'translateX(calc(-100% + 5px))' }"
          >{{ prevName }} {{ formatPercent(prev.rate) }} ▲</span>
        </div>
        <div class="mt-6 flex justify-between text-[11px] text-slate-500"><span>0%</span><span>50%</span><span>100%</span></div>

        <div class="sr-pop" role="tooltip">
          <b class="sr-title">{{ periodLabel }} 저축 요약</b>
          <span class="sr-row"><span>수입</span><span>{{ formatKRW(incomeTotal) }}</span></span>
          <span class="sr-row"><span>지출</span><span>{{ formatKRW(expenseTotal) }}</span></span>
          <span class="sr-row"><span>저축</span><span>{{ formatKRW(savingsTotal) }} ({{ formatPercent(rate) }})</span></span>
          <span class="sr-row"><span>남은 금액</span><span>{{ formatKRW(remaining) }}</span></span>
          <template v-if="savingsGroups.length > 0">
            <span class="sr-sec">저축 카테고리</span>
            <span v-for="g in savingsGroups.slice(0, 5)" :key="g.category" class="sr-row">
              <span>{{ g.category }}</span><span>{{ formatKRW(g.amount) }}</span>
            </span>
            <span v-if="savingsGroups.length > 5" class="sr-more">외 {{ savingsGroups.length - 5 }}개</span>
          </template>
          <template v-if="monthlyGoal > 0">
            <span class="sr-sec">월 저축 목표</span>
            <span class="sr-row"><span>월 {{ formatKRW(monthlyGoal) }} × {{ monthCount }}개월</span><span>{{ formatKRW(goalTotal) }}</span></span>
            <span class="sr-row">
              <span>{{ goalGap >= 0 ? '초과 달성' : '목표까지' }}</span>
              <span :class="goalGap >= 0 ? 'text-teal-300' : 'text-rose-300'">{{ formatKRW(Math.abs(goalGap)) }}</span>
            </span>
          </template>
        </div>
      </div>

      <div class="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
        <span><i class="inline-block w-2.5 h-2.5 rounded-[3px] bg-teal-700 mr-1.5"></i>저축 비율</span>
        <span v-if="goalLinePct !== null"><i class="inline-block w-0.5 h-3 bg-slate-900 mr-1.5 align-[-2px]"></i>월 저축 목표</span>
        <span v-if="prev && diff !== null">
          {{ prevName }}({{ prev.label }}) 대비
          <b :class="diff >= 0 ? 'text-teal-700' : 'text-rose-600'">{{ diff >= 0 ? '▲' : '▼' }} {{ formatPercent(Math.abs(diff)) }}p</b>
        </span>
      </div>
    </template>
    <div v-else class="mt-3 text-sm text-slate-400">
      이 기간에 수입 거래가 없어 저축 비율을 계산할 수 없습니다.
    </div>
  </section>
</template>

<style scoped>
.sr-wrap { position: relative; outline: none; }
.sr-pop {
  display: none; position: absolute; z-index: 40; left: 0; top: calc(100% + 4px); min-width: 260px; max-width: 340px;
  flex-direction: column; gap: 3px; padding: 10px 12px; border-radius: 12px;
  background: #0f172a; color: #e2e8f0; font-size: 12px; box-shadow: 0 8px 24px rgba(15, 23, 42, 0.28);
}
.sr-wrap:hover .sr-pop, .sr-wrap:focus .sr-pop, .sr-wrap:focus-within .sr-pop { display: flex; }
.sr-title { font-size: 12.5px; color: #fff; margin-bottom: 2px; }
.sr-sec { margin-top: 4px; color: #94a3b8; font-size: 11px; }
.sr-row { display: flex; justify-content: space-between; gap: 12px; font-variant-numeric: tabular-nums; }
.sr-more { color: #94a3b8; font-size: 11px; }
</style>
