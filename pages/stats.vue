<script setup lang="ts">
// 통계 — 가맹점별·요일별 지출. 지출의 기준은 지출 목표/추이(useSpendingGoals.spendTxs)와 같다:
// 켜 둔 구성원, 숨기지 않은 카테고리, 지출 제외·환불을 뺀 금액. 집계는 utils/spendingStats.ts.
import { computed, ref, watch } from 'vue'
import { useExpenses } from '~/composables/useExpenses'
import { useSpendingGoals } from '~/composables/useSpendingGoals'
import { formatDate, formatKRW } from '~/utils/format'
import { SINGLE_SERIES, SINGLE_SERIES_TRACK } from '~/utils/chartTheme'
import { inRange, merchantStats, STAT_PERIODS, statRange, weekdayStats, type StatPeriod } from '~/utils/spendingStats'

useHead({ title: '통계 · 가계부' })

const { filters } = useExpenses()
const { spendTxs } = useSpendingGoals()

const period = ref<StatPeriod>('thisMonth')
const range = computed(() => statRange(period.value, new Date(), spendTxs.value))
const rows = computed(() => inRange(spendTxs.value, range.value))
const total = computed(() => rows.value.reduce((s, t) => s + t.amount, 0))
const days = computed(() => weekdays.value.reduce((s, w) => s + w.days, 0))

const sortBy = ref<'total' | 'count'>('total')
const showAll = ref(false)
watch(period, () => { showAll.value = false })
const merchants = computed(() => {
  const list = merchantStats(rows.value)
  return sortBy.value === 'total' ? list : [...list].sort((a, b) => b.count - a.count || b.total - a.total)
})
const shown = computed(() => merchants.value.slice(0, showAll.value ? 100 : 10))
const maxMerchant = computed(() => Math.max(0, ...merchants.value.map((m) => m[sortBy.value])))

const weekdays = computed(() => weekdayStats(rows.value, range.value))
const maxDay = computed(() => Math.max(0, ...weekdays.value.map((w) => w.perDay)))
const topDay = computed(() => (maxDay.value > 0 ? weekdays.value.find((w) => w.perDay === maxDay.value) : undefined))

const width = (v: number, max: number) => (max > 0 && v > 0 ? `${Math.max((v / max) * 100, 1.5)}%` : '0%')
const n = (v: number) => v.toLocaleString('ko-KR')

/** 가맹점을 누르면 거래내역에서 그 이름으로 찾는다. 거래내역의 기간은 연·월 단위라 '최근 3개월'은 전체 기간으로 연다 */
function openMerchant(key: string) {
  const now = new Date(), prev = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  const p = period.value
  Object.assign(filters, {
    year: p === 'thisMonth' || p === 'thisYear' ? now.getFullYear() : p === 'lastMonth' ? prev.getFullYear() : 'all',
    month: p === 'thisMonth' ? now.getMonth() + 1 : p === 'lastMonth' ? prev.getMonth() + 1 : 'all',
    category: 'all', payment: 'all', costType: 'all', search: key
  })
  navigateTo('/transactions')
}
</script>

<template>
  <div class="page-shell section-gap">
    <div class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-xl font-extrabold text-slate-900">통계</h1>
        <p v-if="range" class="mt-0.5 text-xs text-slate-500 tabular-nums">{{ formatDate(range.from) }} ~ {{ formatDate(range.to) }} · 지출 제외와 환불은 뺀 금액</p>
      </div>
      <div class="x-seg flex-wrap" role="group" aria-label="기간">
        <button v-for="p in STAT_PERIODS" :key="p.value" type="button" :class="{ on: period === p.value }" :aria-pressed="period === p.value" @click="period = p.value">{{ p.label }}</button>
      </div>
    </div>

    <section v-if="rows.length === 0" class="card py-10 text-center text-sm text-slate-500">이 기간에 지출이 없습니다. 다른 기간을 골라 보세요.</section>
    <template v-else>
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div class="x-kpi"><div class="x-kpi-label">총 지출</div><div class="x-kpi-num">{{ formatKRW(total) }}</div></div>
        <div class="x-kpi"><div class="x-kpi-label">하루 평균</div><div class="x-kpi-num">{{ formatKRW(Math.round(total / Math.max(days, 1))) }}</div></div>
        <div class="x-kpi"><div class="x-kpi-label">가장 많이 쓰는 요일</div><div class="x-kpi-num">{{ topDay ? `${topDay.label}요일` : '-' }}</div></div>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        <section class="card" data-test="stats-merchants">
          <header class="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 class="font-semibold text-slate-900">가맹점별 지출</h2>
              <p class="mt-0.5 text-xs text-slate-500">가맹점을 누르면 거래내역에서 볼 수 있습니다</p>
            </div>
            <div class="x-seg" role="group" aria-label="정렬">
              <button type="button" :class="{ on: sortBy === 'total' }" @click="sortBy = 'total'">금액순</button>
              <button type="button" :class="{ on: sortBy === 'count' }" @click="sortBy = 'count'">횟수순</button>
            </div>
          </header>
          <ol class="mt-3 space-y-1">
            <li v-for="m in shown" :key="m.key">
              <button type="button" class="w-full rounded-lg px-1.5 py-1.5 text-left hover:bg-slate-50" @click="openMerchant(m.key === '(내용 없음)' ? '' : m.key)">
                <span class="flex justify-between gap-3 text-sm"><span class="truncate font-medium text-slate-800">{{ m.key }}</span><span class="shrink-0 font-semibold tabular-nums text-slate-900">{{ formatKRW(m.total) }}</span></span>
                <span class="mt-1 block h-2 rounded" :style="{ backgroundColor: SINGLE_SERIES_TRACK }"><span class="block h-2 rounded" :style="{ width: width(m[sortBy], maxMerchant), backgroundColor: SINGLE_SERIES }" /></span>
                <span class="mt-0.5 flex justify-between text-[11px] tabular-nums text-slate-500"><span>{{ n(m.count) }}건 · 한 번에 {{ formatKRW(m.average) }}</span><span>{{ total > 0 ? ((m.total / total) * 100).toFixed(1) : 0 }}%</span></span>
              </button>
            </li>
          </ol>
          <button v-if="merchants.length > 10" type="button" class="x-btn-sm mt-2" @click="showAll = !showAll">{{ showAll ? '10곳만 보기' : `더 보기 (전체 ${n(merchants.length)}곳)` }}</button>
          <p v-if="showAll && merchants.length > 100" class="mt-1 text-[11px] text-slate-500">상위 100곳까지 표시합니다.</p>
        </section>

        <section class="card" data-test="stats-weekdays">
          <h2 class="font-semibold text-slate-900">요일별 지출</h2>
          <p class="mt-0.5 text-xs text-slate-500">막대는 그 요일 하루에 쓰는 평균 금액입니다</p>
          <ul class="mt-3 space-y-2.5">
            <li v-for="w in weekdays" :key="w.label" class="grid grid-cols-[1.5rem_1fr] items-center gap-2">
              <span :class="['text-sm font-bold', w.weekend ? 'text-slate-900' : 'text-slate-500']">{{ w.label }}</span>
              <div>
                <div class="flex items-center gap-2">
                  <div class="h-3 flex-1 rounded" :style="{ backgroundColor: SINGLE_SERIES_TRACK }"><div class="h-3 rounded" :style="{ width: width(w.perDay, maxDay), backgroundColor: SINGLE_SERIES }" /></div>
                  <span class="w-24 shrink-0 text-right text-sm font-semibold tabular-nums text-slate-900">{{ formatKRW(w.perDay) }}</span>
                </div>
                <div class="text-[11px] tabular-nums text-slate-500">합계 {{ formatKRW(w.total) }} · {{ n(w.count) }}건 · {{ n(w.days) }}일</div>
              </div>
            </li>
          </ul>
        </section>
      </div>
    </template>
  </div>
</template>
