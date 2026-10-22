<script setup lang="ts">
// 순자산 추이 — 자산 현황(총자산) − 대출(총 잔액)을 월별로 기록해 선으로 보여 준다.
import { computed, onMounted } from 'vue'
import { Line } from 'vue-chartjs'
import '~/utils/chartSetup'
import { useNetWorth } from '~/composables/useNetWorth'
import { netOf } from '~/utils/netWorth'
import { formatGrouped } from '~/utils/format'

const { rows, live, includeSavings, setIncludeSavings, captureNow, ensureThisMonth, hasThisMonth, remove } = useNetWorth()
const fmt = (n: number) => formatGrouped(n, true)
const man = (n: number) => `${Math.round(n / 10000).toLocaleString('ko-KR')}만`
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '-' : ''}${fmt(Math.abs(n))}원`

onMounted(() => ensureThisMonth())

const liveNet = computed(() => netOf(live.value))
const last = computed(() => rows.value.filter((r) => r.ym !== live.value.ym).slice(-1)[0] ?? null)
const delta = computed(() => (last.value ? liveNet.value - last.value.net : null))
const deltaPct = computed(() => (last.value && last.value.net !== 0 && delta.value !== null ? (delta.value / Math.abs(last.value.net)) * 100 : null))
const stale = computed(() => {
  const r = rows.value.find((x) => x.ym === live.value.ym)
  return !!r && (r.assets !== live.value.assets || r.loans !== live.value.loans || r.savings !== live.value.savings)
})

const chart = computed(() => ({
  labels: rows.value.map((r) => r.ym),
  datasets: [
    { label: '순자산', data: rows.value.map((r) => r.net), borderColor: '#2f7bff', backgroundColor: '#2f7bff', borderWidth: 3, pointRadius: 3, tension: 0.25 },
    { label: '총자산', data: rows.value.map((r) => r.assets + r.savings), borderColor: '#10b981', backgroundColor: '#10b981', borderWidth: 1.5, pointRadius: 0, tension: 0.25 },
    { label: '대출', data: rows.value.map((r) => r.loans), borderColor: '#ea580c', backgroundColor: '#ea580c', borderWidth: 1.5, pointRadius: 0, tension: 0.25, borderDash: [5, 4] }
  ]
}))
const options = {
  responsive: true, maintainAspectRatio: false, interaction: { mode: 'index' as const, intersect: false },
  plugins: { legend: { position: 'bottom' as const, labels: { usePointStyle: true, boxWidth: 12 } }, tooltip: { callbacks: { label: (c: any) => `${c.dataset.label}: ${Math.round(Number(c.parsed.y)).toLocaleString('ko-KR')}원` } } },
  scales: {
    y: { border: { display: false }, grid: { color: '#e3e8f0', borderDash: [3, 4] }, ticks: { color: '#566074', callback: (v: any) => man(Number(v)) } },
    x: { border: { display: false }, grid: { display: false }, ticks: { color: '#566074' } }
  }
}
</script>

<template>
  <section class="card">
    <div class="flex items-start justify-between gap-3 flex-wrap mb-4">
      <div>
        <h3 class="text-[17px] font-bold text-slate-900">순자산 추이</h3>
        <p class="text-[13.5px] text-slate-500">총자산에서 대출 잔액을 뺀 값을 월별로 기록합니다. 이번 달 값은 이 화면을 열 때 자동으로 기록됩니다.</p>
      </div>
      <button type="button" class="x-btn" @click="captureNow">{{ hasThisMonth ? (stale ? '이번 달 기록 갱신' : '이번 달 다시 기록') : '이번 달 기록' }}</button>
    </div>

    <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <div class="x-kpi"><div class="x-kpi-label">현재 순자산</div><div class="x-kpi-num" :class="liveNet < 0 ? 'text-rose-700' : 'text-brand-700'">{{ liveNet < 0 ? '-' : '' }}{{ fmt(Math.abs(liveNet)) }}<span class="text-xs font-bold ml-0.5">원</span></div></div>
      <div class="x-kpi"><div class="x-kpi-label">총자산</div><div class="x-kpi-num text-emerald-700">{{ fmt(live.assets + live.savings) }}<span class="text-xs font-bold ml-0.5">원</span></div></div>
      <div class="x-kpi"><div class="x-kpi-label">대출 잔액</div><div class="x-kpi-num text-orange-700">{{ fmt(live.loans) }}<span class="text-xs font-bold ml-0.5">원</span></div></div>
      <div class="x-kpi"><div class="x-kpi-label">직전 기록 대비</div>
        <div class="x-kpi-num" :class="delta === null ? 'text-slate-400' : delta >= 0 ? 'text-rose-600' : 'text-blue-600'">{{ delta === null ? '–' : signed(delta) }}</div>
        <div v-if="deltaPct !== null" class="text-xs text-slate-500">{{ deltaPct > 0 ? '+' : '' }}{{ deltaPct.toFixed(1) }}% · {{ last?.ym }} 대비</div></div>
    </div>

    <label class="inline-flex items-start gap-2 text-sm text-slate-700 mt-4">
      <input type="checkbox" class="mt-0.5 rounded border-slate-300 text-brand-600" :checked="includeSavings" @change="setIncludeSavings(($event.target as HTMLInputElement).checked)" />
      <span>예금/적금 납입 누계를 순자산에 더하기 <span class="text-xs text-slate-400">— 자산 현황의 '현금 및 예금'에 이미 포함했다면 켜지 마세요 (이중 계산)</span></span>
    </label>

    <div class="h-64 mt-4">
      <Line v-if="rows.length > 1" :data="chart" :options="options" />
      <div v-else class="h-full grid place-items-center text-center text-sm text-slate-500">기록이 2개월 이상 쌓이면 추이 그래프가 나타납니다.<br />매달 한 번 이 화면을 열면 자동으로 쌓입니다.</div>
    </div>

    <div v-if="rows.length > 0" class="overflow-x-auto mt-4 rounded-xl border border-slate-200">
      <table class="w-full text-sm tabular-nums min-w-[34rem]">
        <thead class="bg-slate-50"><tr class="text-left"><th class="x-th">월</th><th class="x-th text-right">총자산</th><th class="x-th text-right">대출</th><th class="x-th text-right">순자산</th><th class="x-th text-right">증감</th><th class="x-th w-10"></th></tr></thead>
        <tbody>
          <tr v-for="r in [...rows].reverse()" :key="r.ym" class="border-t border-slate-100">
            <td class="x-td font-bold">{{ r.ym }}<span v-if="r.ym === live.ym" class="x-chip ml-1.5">이번 달</span></td>
            <td class="x-td text-right">{{ fmt(r.assets + r.savings) }}</td>
            <td class="x-td text-right text-orange-700">{{ fmt(r.loans) }}</td>
            <td class="x-td text-right font-extrabold" :class="r.net < 0 ? 'text-rose-700' : ''">{{ r.net < 0 ? '-' : '' }}{{ fmt(Math.abs(r.net)) }}</td>
            <td class="x-td text-right" :class="r.delta === null ? 'text-slate-300' : r.delta >= 0 ? 'text-rose-600' : 'text-blue-600'">{{ r.delta === null ? '–' : signed(r.delta) }}</td>
            <td class="x-td"><button type="button" class="w-7 h-7 grid place-items-center rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50" :aria-label="r.ym + ' 기록 삭제'" @click="remove(r.ym)">✕</button></td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>
