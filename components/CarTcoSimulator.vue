<script setup lang="ts">
// TCO 시뮬레이터 탭 — 후보 차량 2~4대를 직접 입력해 총 소유비용(TCO)과 월 부담을 비교하고,
// 구매 후 월 지출이 지출 목표를 넘는지·구매 현금을 모으는 데 몇 달 걸리는지 본다.
// 가격 조회는 하지 않는다(정적 배포 + 공개 API 없음). 값은 전부 사용자가 입력한다.
import { computed } from 'vue'
import { Bar } from 'vue-chartjs'
import '~/utils/chartSetup'
import CommaInput from '~/components/CommaInput.vue'
import { useCarPlan } from '~/composables/useCarPlan'
import { CATEGORICAL } from '~/utils/chartTheme'
import { formatGrouped } from '~/utils/format'
import {
  FUEL_DEFAULTS, FUEL_TYPES, MAX_CANDIDATES, TAX_PRESETS, monthlyAfterPurchase, monthsToSave,
  type CarCandidate, type CarEval, type FuelType
} from '~/utils/carPlan'

const { state, selectedId, selected, evals, baseline, monthlyGoal, addCandidate, duplicateCandidate, removeCandidate, reset } = useCarPlan()

const won = (n: number) => `${formatGrouped(n, true)}원`
const man = (n: number) => `${Math.round(n / 10000).toLocaleString('ko-KR')}만`
const cur = computed(() => selected.value as CarCandidate)
const fuelMeta = computed(() => FUEL_DEFAULTS[cur.value.fuel])
const financed = computed(() => cur.value.payMethod === '할부')

function onFuelChange(f: FuelType) {
  // 연료를 바꾸면 연비·단가를 해당 연료의 참고값으로 다시 채운다 (이미 입력했다면 덮어쓰는 것이므로 안내 문구를 둔다)
  cur.value.fuel = f
  cur.value.efficiency = FUEL_DEFAULTS[f].efficiency
  cur.value.fuelPrice = FUEL_DEFAULTS[f].fuelPrice
}
function applyTax(key: string) {
  const p = TAX_PRESETS.find((x) => x.key === key)
  if (!p) return
  cur.value.taxRate = p.rate
  cur.value.taxReduction = p.reduction
}
function onReset() {
  if (window.confirm('입력한 후보와 공통 조건을 모두 초기화할까요?')) reset()
}
function onRemove(id: string, name: string) {
  if (state.value.candidates.length <= 1) return
  if (window.confirm(`"${name}" 후보를 삭제할까요?`)) removeCandidate(id)
}

// ── 비교 ──
const ready = computed(() => state.value.candidates.filter((c) => !evals.value[c.id].empty))
const bestId = computed(() => {
  if (ready.value.length < 2) return ''
  return ready.value.reduce((b, c) => (evals.value[c.id].tco < evals.value[b.id].tco ? c : b)).id
})

interface Row { label: string; get: (e: CarEval) => string; strong?: boolean; hint?: string }
const ROWS: Row[] = [
  { label: '차량가 (할인 반영)', get: (e) => won(e.vehicleCost) },
  { label: '취득세', get: (e) => won(e.acquisitionTax) },
  { label: '구매 시점 현금', get: (e) => won(e.upfront), hint: '할부 원금 제외. 세금·부대비용 포함' },
  { label: '월 할부금', get: (e) => (e.monthlyLoan > 0 ? won(e.monthlyLoan) : '-') },
  { label: '월 운행비', get: (e) => won(e.monthlyRunning), hint: '연료+보험+자동차세+정비 ÷ 12' },
  { label: '월 현금 부담 (할부 중)', get: (e) => won(e.monthlyDuringLoan), strong: true },
  { label: '보유 중 할부이자', get: (e) => won(e.interestInHold) },
  { label: '예상 잔존가치', get: (e) => won(e.residual) },
  { label: `총 소유비용 (TCO)`, get: (e) => won(e.tco), strong: true, hint: '감가+세금+부대+이자+운행비' },
  { label: 'TCO 월 환산', get: (e) => won(e.tcoPerMonth) },
  { label: 'km당 비용', get: (e) => (e.tcoPerKm > 0 ? `${formatGrouped(e.tcoPerKm, true)}원` : '-') }
]

// ── 차트: 후보별 TCO 구성 ──
const chartData = computed(() => {
  const Y = state.value.holdYears
  const list = ready.value
  const part = (fn: (c: CarCandidate, e: CarEval) => number) => list.map((c) => Math.round(fn(c, evals.value[c.id])))
  const sets = [
    { label: '감가', data: part((_, e) => e.depreciation) },
    { label: '취득세·부대', data: part((c, e) => e.acquisitionTax + Math.max(0, c.fees)) },
    { label: '할부이자', data: part((_, e) => e.interestInHold) },
    { label: '연료', data: part((_, e) => e.fuelYear * Y) },
    { label: '보험', data: part((c) => Math.max(0, c.insurance) * Y) },
    { label: '자동차세', data: part((c) => Math.max(0, c.annualTax) * Y) },
    { label: '정비', data: part((c) => Math.max(0, c.maintenance) * Y) }
  ]
  return {
    labels: list.map((c) => c.name || '이름 없음'),
    datasets: sets.map((s, i) => ({ ...s, backgroundColor: CATEGORICAL[i], borderRadius: 0, borderSkipped: false as const, maxBarThickness: 64 }))
  }
})
const chartOptions = {
  responsive: true, maintainAspectRatio: false,
  interaction: { mode: 'index' as const, intersect: false },
  plugins: {
    legend: { position: 'bottom' as const, labels: { usePointStyle: true, boxWidth: 10 } },
    tooltip: { callbacks: { label: (c: any) => `${c.dataset.label}: ${Math.round(Number(c.parsed.y)).toLocaleString('ko-KR')}원` } }
  },
  scales: {
    x: { stacked: true, border: { display: false }, grid: { display: false } },
    y: { stacked: true, beginAtZero: true, border: { display: false }, grid: { color: '#f1f5f9' }, ticks: { callback: (v: any) => man(Number(v)) } }
  }
}

// ── 지출 목표 / 구매 현금 ──
const budgetRows = computed(() => ready.value.map((c) => {
  const e = evals.value[c.id]
  const after = monthlyAfterPurchase(baseline.value.avg, state.value.currentCarMonthly, e.monthlyDuringLoan)
  const gap = monthlyGoal.value > 0 ? after - monthlyGoal.value : null
  const months = monthsToSave(e.upfront, state.value.readyFunds, state.value.monthlySave)
  return { c, e, after, gap, months }
}))
</script>

<template>
  <div class="section-gap">
    <p class="text-sm text-slate-500">
      후보 차량의 가격·금융·운행비를 직접 입력해 보유 기간 총 소유비용(TCO)과 월 부담을 비교합니다. 가격은 조회하지 않고 입력값으로만 계산하는
      <b>추정치</b>이며, 취득세율·감면·연비·단가 기본값은 참고용이라 실제 견적과 최신 법령으로 확인해야 합니다.
      이 화면의 값은 거래 집계(KPI·지출 추이)에 들어가지 않고, 설정 &gt; 백업에는 포함됩니다.
    </p>

    <!-- ① 공통 조건 -->
    <section class="card" aria-labelledby="cp-common">
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <h3 id="cp-common" class="font-semibold text-slate-900">공통 조건</h3>
        <button type="button" class="x-btn-sm x-btn-danger" @click="onReset">전체 초기화</button>
      </div>
      <div class="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <label class="block">
          <span class="text-xs font-semibold text-slate-600">보유 기간</span>
          <div class="mt-1 flex items-center rounded-lg border border-slate-200 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100">
            <input v-model.number="state.holdYears" type="number" min="1" max="20" step="1" class="min-w-0 flex-1 bg-transparent text-right tabular-nums outline-none" />
            <span class="pr-3 text-sm text-slate-500">년</span>
          </div>
        </label>
        <label class="block">
          <span class="text-xs font-semibold text-slate-600">연 주행거리</span>
          <div class="mt-1 flex items-center rounded-lg border border-slate-200 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100">
            <CommaInput v-model="state.annualKm" class="min-w-0 flex-1 bg-transparent text-right tabular-nums outline-none" placeholder="0" />
            <span class="pr-3 text-sm text-slate-500">km</span>
          </div>
        </label>
        <label class="block">
          <span class="text-xs font-semibold text-slate-600">기존 차량 월 비용 <span class="font-normal text-slate-400">(처분 시 사라짐)</span></span>
          <div class="mt-1 flex items-center rounded-lg border border-slate-200 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100">
            <CommaInput v-model="state.currentCarMonthly" class="min-w-0 flex-1 bg-transparent text-right tabular-nums outline-none" placeholder="0" />
            <span class="pr-3 text-sm text-slate-500">원</span>
          </div>
        </label>
        <label class="block">
          <span class="text-xs font-semibold text-slate-600">모아 둔 구매 자금</span>
          <div class="mt-1 flex items-center rounded-lg border border-slate-200 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100">
            <CommaInput v-model="state.readyFunds" class="min-w-0 flex-1 bg-transparent text-right tabular-nums outline-none" placeholder="0" />
            <span class="pr-3 text-sm text-slate-500">원</span>
          </div>
        </label>
        <label class="block">
          <span class="text-xs font-semibold text-slate-600">월 저축 가능액</span>
          <div class="mt-1 flex items-center rounded-lg border border-slate-200 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100">
            <CommaInput v-model="state.monthlySave" class="min-w-0 flex-1 bg-transparent text-right tabular-nums outline-none" placeholder="0" />
            <span class="pr-3 text-sm text-slate-500">원</span>
          </div>
        </label>
      </div>
    </section>

    <!-- ② 후보 입력 -->
    <section class="card" aria-labelledby="cp-cand">
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <h3 id="cp-cand" class="font-semibold text-slate-900">후보 차량 <span class="text-xs font-normal text-slate-400">({{ state.candidates.length }}/{{ MAX_CANDIDATES }})</span></h3>
        <div class="flex gap-2 flex-wrap">
          <button type="button" class="x-btn-sm" :disabled="state.candidates.length >= MAX_CANDIDATES" @click="addCandidate('가솔린')">+ 내연기관</button>
          <button type="button" class="x-btn-sm" :disabled="state.candidates.length >= MAX_CANDIDATES" @click="addCandidate('전기')">+ 전기차</button>
          <button type="button" class="x-btn-sm" :disabled="state.candidates.length >= MAX_CANDIDATES" @click="duplicateCandidate(cur.id)">현재 후보 복제</button>
        </div>
      </div>

      <div class="mt-3 flex gap-1.5 flex-wrap" role="tablist">
        <button
          v-for="c in state.candidates" :key="c.id" type="button" role="tab" :aria-selected="c.id === selectedId"
          :class="['rounded-full border px-3.5 py-1.5 text-sm font-semibold transition-colors',
            c.id === selectedId ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-slate-200 text-slate-600 hover:border-brand-500']"
          @click="selectedId = c.id"
        >{{ c.name || '이름 없음' }}</button>
      </div>

      <div v-if="cur" class="mt-4 grid gap-6 lg:grid-cols-3">
        <!-- 기본 · 가격 -->
        <div class="space-y-3">
          <h4 class="text-sm font-bold text-slate-800">차량 · 가격</h4>
          <label class="block">
            <span class="text-xs font-semibold text-slate-600">이름</span>
            <input v-model="cur.name" type="text" maxlength="30" class="mt-1 w-full rounded-lg border border-slate-200 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" placeholder="예: 쏘렌토 HEV" />
          </label>
          <label class="block">
            <span class="text-xs font-semibold text-slate-600">연료</span>
            <select :value="cur.fuel" class="mt-1 w-full rounded-lg border border-slate-200 bg-white outline-none focus:border-brand-500" @change="onFuelChange(($event.target as HTMLSelectElement).value as FuelType)">
              <option v-for="f in FUEL_TYPES" :key="f" :value="f">{{ f }}</option>
            </select>
          </label>
          <label class="block">
            <span class="text-xs font-semibold text-slate-600">차량가 (옵션 포함)</span>
            <div class="mt-1 flex items-center rounded-lg border border-slate-200 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100">
              <CommaInput v-model="cur.price" class="min-w-0 flex-1 bg-transparent text-right tabular-nums outline-none" placeholder="0" />
              <span class="pr-3 text-sm text-slate-500">원</span>
            </div>
          </label>
          <label class="block">
            <span class="text-xs font-semibold text-slate-600">할인 · 프로모션</span>
            <div class="mt-1 flex items-center rounded-lg border border-slate-200 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100">
              <CommaInput v-model="cur.discount" class="min-w-0 flex-1 bg-transparent text-right tabular-nums outline-none" placeholder="0" />
              <span class="pr-3 text-sm text-slate-500">원</span>
            </div>
          </label>
          <div>
            <span class="text-xs font-semibold text-slate-600">취득세</span>
            <div class="mt-1 flex gap-1.5 flex-wrap">
              <button v-for="p in TAX_PRESETS" :key="p.key" type="button" class="rounded-full border border-slate-200 px-2.5 py-0.5 text-xs text-slate-600 hover:border-brand-500 hover:text-brand-700" @click="applyTax(p.key)">{{ p.label }}</button>
            </div>
            <div class="mt-1.5 grid grid-cols-2 gap-2">
              <div class="flex items-center rounded-lg border border-slate-200 focus-within:border-brand-500">
                <input v-model.number="cur.taxRate" type="number" min="0" step="0.1" class="min-w-0 flex-1 bg-transparent text-right tabular-nums outline-none" />
                <span class="pr-2 text-sm text-slate-500">%</span>
              </div>
              <div class="flex items-center rounded-lg border border-slate-200 focus-within:border-brand-500" title="감면액">
                <CommaInput v-model="cur.taxReduction" class="min-w-0 flex-1 bg-transparent text-right tabular-nums outline-none" placeholder="감면액" />
                <span class="pr-2 text-sm text-slate-500">원</span>
              </div>
            </div>
            <p class="mt-1 text-[11px] text-slate-400">프리셋은 참고값입니다. 연도·차종별 최신 기준을 확인하세요.</p>
          </div>
          <label class="block">
            <span class="text-xs font-semibold text-slate-600">부대비용 <span class="font-normal text-slate-400">(공채·증지·탁송 등)</span></span>
            <div class="mt-1 flex items-center rounded-lg border border-slate-200 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100">
              <CommaInput v-model="cur.fees" class="min-w-0 flex-1 bg-transparent text-right tabular-nums outline-none" placeholder="0" />
              <span class="pr-3 text-sm text-slate-500">원</span>
            </div>
          </label>
        </div>

        <!-- 결제 -->
        <div class="space-y-3">
          <h4 class="text-sm font-bold text-slate-800">결제 방식</h4>
          <div class="inline-flex rounded-lg border border-slate-200 p-0.5">
            <button v-for="m in (['현금', '할부'] as const)" :key="m" type="button"
              :class="['px-4 py-1.5 rounded-md text-sm font-semibold', cur.payMethod === m ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-50']"
              @click="cur.payMethod = m">{{ m }}</button>
          </div>
          <template v-if="financed">
            <label class="block">
              <span class="text-xs font-semibold text-slate-600">선수금</span>
              <div class="mt-1 flex items-center rounded-lg border border-slate-200 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100">
                <CommaInput v-model="cur.downPayment" class="min-w-0 flex-1 bg-transparent text-right tabular-nums outline-none" placeholder="0" />
                <span class="pr-3 text-sm text-slate-500">원</span>
              </div>
            </label>
            <div class="grid grid-cols-2 gap-2">
              <label class="block">
                <span class="text-xs font-semibold text-slate-600">연 금리</span>
                <div class="mt-1 flex items-center rounded-lg border border-slate-200 focus-within:border-brand-500">
                  <input v-model.number="cur.loanRate" type="number" min="0" step="0.1" class="min-w-0 flex-1 bg-transparent text-right tabular-nums outline-none" />
                  <span class="pr-2 text-sm text-slate-500">%</span>
                </div>
              </label>
              <label class="block">
                <span class="text-xs font-semibold text-slate-600">기간</span>
                <div class="mt-1 flex items-center rounded-lg border border-slate-200 focus-within:border-brand-500">
                  <input v-model.number="cur.loanMonths" type="number" min="1" max="120" step="1" class="min-w-0 flex-1 bg-transparent text-right tabular-nums outline-none" />
                  <span class="pr-2 text-sm text-slate-500">개월</span>
                </div>
              </label>
            </div>
            <p class="text-[11px] text-slate-400">원리금균등 기준. 할부 기간이 보유 기간보다 길면 남은 원금은 매각대금으로 정산한다고 봅니다.</p>
          </template>
          <p v-else class="text-sm text-slate-500">현금 구매 — 차량가 + 세금 + 부대비용을 구매 시점에 모두 냅니다.</p>

          <label class="block">
            <span class="text-xs font-semibold text-slate-600">보유 종료 시 잔존가치</span>
            <div class="mt-1 flex items-center rounded-lg border border-slate-200 focus-within:border-brand-500">
              <input v-model.number="cur.residualPct" type="number" min="0" max="100" step="1" class="min-w-0 flex-1 bg-transparent text-right tabular-nums outline-none" />
              <span class="pr-2 text-sm text-slate-500">% (차량가 대비)</span>
            </div>
          </label>
        </div>

        <!-- 운행비 -->
        <div class="space-y-3">
          <h4 class="text-sm font-bold text-slate-800">운행비</h4>
          <div class="grid grid-cols-2 gap-2">
            <label class="block">
              <span class="text-xs font-semibold text-slate-600">연비</span>
              <div class="mt-1 flex items-center rounded-lg border border-slate-200 focus-within:border-brand-500">
                <input v-model.number="cur.efficiency" type="number" min="0" step="0.1" class="min-w-0 flex-1 bg-transparent text-right tabular-nums outline-none" />
                <span class="pr-2 text-xs text-slate-500">{{ fuelMeta.effUnit }}</span>
              </div>
            </label>
            <label class="block">
              <span class="text-xs font-semibold text-slate-600">연료 단가</span>
              <div class="mt-1 flex items-center rounded-lg border border-slate-200 focus-within:border-brand-500">
                <CommaInput v-model="cur.fuelPrice" class="min-w-0 flex-1 bg-transparent text-right tabular-nums outline-none" placeholder="0" />
                <span class="pr-2 text-xs text-slate-500">{{ fuelMeta.unit }}</span>
              </div>
            </label>
          </div>
          <p class="text-[11px] text-slate-400">연료를 바꾸면 연비·단가가 참고값으로 다시 채워집니다. 실제 값으로 고쳐 쓰세요.</p>
          <label class="block">
            <span class="text-xs font-semibold text-slate-600">보험료 (연)</span>
            <div class="mt-1 flex items-center rounded-lg border border-slate-200 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100">
              <CommaInput v-model="cur.insurance" class="min-w-0 flex-1 bg-transparent text-right tabular-nums outline-none" placeholder="0" />
              <span class="pr-3 text-sm text-slate-500">원</span>
            </div>
          </label>
          <label class="block">
            <span class="text-xs font-semibold text-slate-600">자동차세 (연)</span>
            <div class="mt-1 flex items-center rounded-lg border border-slate-200 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100">
              <CommaInput v-model="cur.annualTax" class="min-w-0 flex-1 bg-transparent text-right tabular-nums outline-none" placeholder="0" />
              <span class="pr-3 text-sm text-slate-500">원</span>
            </div>
          </label>
          <label class="block">
            <span class="text-xs font-semibold text-slate-600">정비 · 소모품 (연)</span>
            <div class="mt-1 flex items-center rounded-lg border border-slate-200 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100">
              <CommaInput v-model="cur.maintenance" class="min-w-0 flex-1 bg-transparent text-right tabular-nums outline-none" placeholder="0" />
              <span class="pr-3 text-sm text-slate-500">원</span>
            </div>
          </label>
        </div>
      </div>

      <div v-if="cur" class="mt-4 flex items-center justify-between gap-2 flex-wrap border-t border-slate-100 pt-3">
        <input v-model="cur.note" type="text" maxlength="100" class="min-w-0 flex-1 rounded-lg border border-slate-200 text-sm outline-none focus:border-brand-500" placeholder="메모 (견적 번호, 딜러, 옵션 등)" />
        <button type="button" class="x-btn-sm x-btn-danger" :disabled="state.candidates.length <= 1" @click="onRemove(cur.id, cur.name)">이 후보 삭제</button>
      </div>
    </section>

    <!-- ③ 비교 결과 -->
    <section class="card" aria-labelledby="cp-result">
      <h3 id="cp-result" class="font-semibold text-slate-900">비교 결과 <span class="text-xs font-normal text-slate-400">· {{ state.holdYears }}년 보유 · 연 {{ formatGrouped(state.annualKm) }}km</span></h3>

      <p v-if="!ready.length" class="mt-3 text-sm text-slate-500">후보의 차량가를 입력하면 결과가 나타납니다.</p>
      <template v-else>
        <div class="mt-3 overflow-x-auto">
          <table class="w-full text-sm min-w-[32rem]">
            <thead>
              <tr class="border-b border-slate-200 text-left text-xs text-slate-500">
                <th class="py-2 pr-3 font-medium">항목</th>
                <th v-for="c in ready" :key="c.id" class="py-2 px-3 text-right font-semibold text-slate-800">
                  {{ c.name || '이름 없음' }}
                  <span v-if="c.id === bestId" class="chip bg-emerald-50 text-emerald-700 ml-1">최저 TCO</span>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in ROWS" :key="r.label" :class="['border-b border-slate-100', r.strong ? 'bg-slate-50/60' : '']">
                <td class="py-2 pr-3 text-slate-600" :title="r.hint">{{ r.label }}</td>
                <td v-for="c in ready" :key="c.id" :class="['py-2 px-3 text-right tabular-nums', r.strong ? 'font-bold text-slate-900' : 'text-slate-700']">{{ r.get(evals[c.id]) }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="ready.length > 1" class="mt-2 text-xs text-slate-500">
          최저 대비 TCO 차이:
          <span v-for="(c, i) in ready" :key="c.id" class="tabular-nums">
            {{ i ? ' · ' : '' }}{{ c.name || '이름 없음' }} +{{ won(evals[c.id].tco - evals[bestId].tco) }}
          </span>
        </div>

        <div class="chart-frame mt-5 h-72"><Bar :data="chartData" :options="chartOptions" /></div>
        <p class="mt-1 text-[11px] text-slate-400">TCO 구성(보유 기간 합계). 감가 = 차량가 − 잔존가치.</p>
      </template>
    </section>

    <!-- ④ 지출 목표 · 구매 현금 -->
    <section v-if="ready.length" class="card" aria-labelledby="cp-budget">
      <h3 id="cp-budget" class="font-semibold text-slate-900">내 가계에 미치는 영향</h3>
      <p class="mt-1 text-xs text-slate-500">
        기준선: 최근 {{ baseline.months || 0 }}개월 평균 월 지출
        <b class="tabular-nums">{{ baseline.months ? won(baseline.avg) : '데이터 없음' }}</b>
        (이번 달 제외, KPI와 같은 지출 규칙) ·
        월 목표 <b class="tabular-nums">{{ monthlyGoal > 0 ? won(monthlyGoal) : '미설정' }}</b>
        <template v-if="!monthlyGoal"> — <NuxtLink to="/spending-goals" class="text-brand-700 underline">지출 목표</NuxtLink>에서 설정하면 초과 여부를 보여줍니다.</template>
      </p>
      <p v-if="state.currentCarMonthly > 0" class="mt-1 text-xs text-slate-500">기존 차량 월 비용 {{ won(state.currentCarMonthly) }}은 기준선에서 뺍니다. 이미 지출에 포함돼 있지 않다면 0으로 두세요.</p>

      <div class="mt-3 overflow-x-auto">
        <table class="w-full text-sm min-w-[36rem]">
          <thead>
            <tr class="border-b border-slate-200 text-left text-xs text-slate-500">
              <th class="py-2 pr-3 font-medium">후보</th>
              <th class="py-2 px-3 text-right font-medium">월 현금 부담</th>
              <th class="py-2 px-3 text-right font-medium">구매 후 월 지출</th>
              <th class="py-2 px-3 text-right font-medium">월 목표 대비</th>
              <th class="py-2 px-3 text-right font-medium">구매 시점 현금</th>
              <th class="py-2 pl-3 text-right font-medium">모으는 기간</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="b in budgetRows" :key="b.c.id" class="border-b border-slate-100">
              <td class="py-2 pr-3 font-semibold text-slate-800">{{ b.c.name || '이름 없음' }}</td>
              <td class="py-2 px-3 text-right tabular-nums">{{ won(b.e.monthlyDuringLoan) }}</td>
              <td class="py-2 px-3 text-right tabular-nums">{{ baseline.months ? won(b.after) : '-' }}</td>
              <td class="py-2 px-3 text-right tabular-nums">
                <span v-if="b.gap === null || !baseline.months" class="text-slate-400">-</span>
                <span v-else :class="['chip', b.gap > 0 ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700']">
                  {{ b.gap > 0 ? '초과 +' : '여유 ' }}{{ won(Math.abs(b.gap)) }}
                </span>
              </td>
              <td class="py-2 px-3 text-right tabular-nums">{{ won(b.e.upfront) }}</td>
              <td class="py-2 pl-3 text-right tabular-nums">
                <template v-if="b.months === 0">준비 완료</template>
                <template v-else-if="b.months === null"><span class="text-slate-400">월 저축 가능액 입력</span></template>
                <template v-else>{{ b.months }}개월</template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="mt-2 text-[11px] text-slate-400">월 현금 부담은 할부 기간 중 기준(할부금 + 운행비). 할부가 끝나면 운행비만 남습니다.</p>
    </section>
  </div>
</template>
