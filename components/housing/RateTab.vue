<script setup lang="ts">
// 금리 변동 시뮬레이션(?tab=rate) — 설계 §4-8, 그래프 5.
// 적용 시점의 잔액·남은 회차로 다시 계산하고, 이미 낸 이자는 빼고 '남은 기간'만 비교한다.
import { computed, reactive, ref, watch } from 'vue'
import { formatEokMan, todayYmd } from '~/utils/format'
import { useHousing } from '~/composables/useHousing'
import { useLoans } from '~/composables/useLoans'
import { defaultApplyDate, simulateRates } from '~/utils/housingRate'
import type { BarStack } from './SimBarChart.vue'

const housing = useHousing()
const loans = useLoans()
const today = todayYmd()
const route = useRoute()
const router = useRouter()

const heldIds = computed(() => new Set(housing.summaries.value.filter((s) => !s.house.soldAt).map((s) => s.house.id)))
const houseName = (id?: string) => housing.summaries.value.find((s) => s.house.id === id)?.house.name ?? ''
const candidates = computed(() => loans.state.value.loans.filter((l) => l.houseId && heldIds.value.has(l.houseId) && l.status !== '만기' && l.balance > 0))
const loanId = computed(() => {
  const v = route.query.loan
  const id = Array.isArray(v) ? v[0] : v
  return id && candidates.value.some((l) => l.id === id) ? id : candidates.value[0]?.id ?? null
})
const loan = computed(() => candidates.value.find((l) => l.id === loanId.value) ?? null)
function pick(id: string) { router.replace({ query: { ...route.query, loan: id } }) }

const opts = computed(() => housing.state.value.assumptions)
const defaultDate = computed(() => (loan.value ? defaultApplyDate(loan.value, housing.state.value, loans.state.value.baseDate, today, opts.value) : today))
const applyOver = ref<string | null>(null)
watch(loanId, () => { applyOver.value = null })
const applyDate = computed(() => applyOver.value || defaultDate.value)

const DELTAS = [-1, 1, 2]
const on = reactive<Record<number, boolean>>({ [-1]: true, 1: true, 2: true })
const customs = reactive<{ v: number | null }[]>([{ v: null }, { v: null }])
const sim = computed(() => {
  if (!loan.value) return null
  return simulateRates(
    loan.value, housing.state.value, loans.state.value.baseDate, applyDate.value,
    DELTAS.filter((d) => on[d]),
    customs.map((c) => c.v).filter((v): v is number => typeof v === 'number' && Number.isFinite(v)),
    opts.value
  )
})

const won = (n: number) => `${Math.round(n).toLocaleString('ko-KR')}원`
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(Math.round(n)).toLocaleString('ko-KR')}원`
const tone = (n: number | null) => (!n ? 'text-slate-500' : n > 0 ? 'text-rose-700' : 'text-teal-700')
const chart = computed(() => {
  const cs = sim.value?.cases ?? []
  return {
    stacks: [{ key: 'pay', label: '변경 후 월상환액', color: '#1a5eeb', values: cs.map((c) => c.payment ?? 0) }] as BarStack[],
    labels: cs.map((c) => c.label),
    interest: [{ key: 'int', label: '남은 총이자', color: '#f59e0b', values: cs.map((c) => c.remainingInterest) }] as BarStack[]
  }
})
</script>

<template>
  <div class="section-gap">
    <section v-if="!candidates.length" class="card text-center py-10">
      <p class="text-slate-800 font-bold">주택에 연결된 대출이 없어요.</p>
      <NuxtLink :to="{ query: { tab: 'loans' } }" class="btn-primary mt-5">대출 연결하러 가기</NuxtLink>
    </section>

    <template v-else-if="loan && sim">
      <div v-if="candidates.length > 1" class="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="대출 선택">
        <button
          v-for="l in candidates" :key="l.id" type="button" role="tab" :aria-selected="l.id === loanId"
          :class="['chip', l.id === loanId && 'chip-on']" @click="pick(l.id)"
        >{{ l.product || l.institution }}<span class="font-medium opacity-70"> · {{ houseName(l.houseId) }}</span></button>
      </div>

      <section class="card space-y-4">
        <div>
          <h3 class="text-lg font-extrabold text-slate-900">금리가 바뀌면?</h3>
          <p class="hint mt-0.5">
            {{ loan.product || loan.type }} · {{ loan.repaymentMethod }} · 지금 연 {{ loan.rate }}%<template v-if="loan.rateType"> {{ loan.rateType }}</template>
            <template v-if="loan.rateType === '혼합' && loan.fixedUntil"> ({{ loan.fixedUntil }}까지 고정)</template>
          </p>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
          <label class="fld">
            <span>변경 적용 시점</span>
            <input :value="applyDate" type="date" :min="today" :max="loan.maturityDate" class="form-input-md" @change="(e) => (applyOver = (e.target as HTMLInputElement).value || null)" />
            <em class="hint not-italic">
              <template v-if="applyOver">✎ 직접 입력 · <button type="button" class="underline" @click="applyOver = null">기본값으로</button></template>
              <template v-else-if="loan.rateType === '혼합' && loan.fixedUntil && loan.fixedUntil > today">고정금리 종료일</template>
              <template v-else>다음 상환 회차</template>
              — 그 날 이후 첫 회차부터 새 금리
            </em>
          </label>
          <div class="lg:col-span-2">
            <div class="text-xs font-bold text-slate-500 mb-1">비교 조건 <span class="font-medium text-slate-400">(적용 시점 금리 연 {{ sim.currentRate }}% 기준)</span></div>
            <div class="flex flex-wrap items-center gap-2">
              <button
                v-for="dd in DELTAS" :key="dd" type="button" :aria-pressed="on[dd]"
                :class="['chip !py-1 !text-xs', on[dd] && 'chip-on']" @click="on[dd] = !on[dd]"
              >{{ dd > 0 ? '+' : '' }}{{ dd }}%p</button>
              <div v-for="(c, i) in customs" :key="i" class="relative w-28">
                <input v-model.number="c.v" type="number" step="0.01" min="0" class="form-input-md num tabular-nums !h-8 !pr-7" :aria-label="`직접 입력 금리 ${i + 1}`" placeholder="직접" />
                <i class="sfx !h-8">%</i>
              </div>
            </div>
          </div>
        </div>

        <p v-if="sim.error" class="text-sm rounded-md bg-rose-50 text-rose-800 px-3 py-2">{{ sim.error }}</p>
        <template v-else>
          <div class="overflow-x-auto -mx-1">
            <table class="w-full text-sm min-w-[560px]">
              <caption class="text-left text-xs text-slate-500 pb-2">{{ sim.applyDate }} 이후 남은 기간 기준 (이미 낸 이자는 비교에서 뺐어요)</caption>
              <thead>
                <tr>
                  <th class="th text-left">조건</th>
                  <th v-for="c in sim.cases" :key="c.key" :class="['th text-right', c.key === 'current' && 'bg-slate-50']">{{ c.label }}</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td class="td text-slate-500">적용 금리</td>
                  <td v-for="c in sim.cases" :key="c.key" :class="['td text-right tabular-nums', c.key === 'current' && 'bg-slate-50']">
                    연 {{ c.rate }}%<span v-if="c.floored" class="text-amber-700" title="금리는 0% 아래로 내려가지 않게 했어요"> ⓘ</span>
                  </td>
                </tr>
                <tr>
                  <td class="td text-slate-500">변경 후 월상환액</td>
                  <td v-for="c in sim.cases" :key="c.key" :class="['td text-right tabular-nums font-bold', c.key === 'current' && 'bg-slate-50']">
                    {{ c.payment === null ? '–' : won(c.payment) }}
                    <div v-if="c.key !== 'current' && c.paymentDiff !== null" :class="['text-[11px] font-medium', tone(c.paymentDiff)]">{{ signed(c.paymentDiff) }}</div>
                  </td>
                </tr>
                <tr>
                  <td class="td text-slate-500">남은 총이자</td>
                  <td v-for="c in sim.cases" :key="c.key" :class="['td text-right tabular-nums', c.key === 'current' && 'bg-slate-50']">{{ formatEokMan(c.remainingInterest) }}</td>
                </tr>
                <tr>
                  <td class="td text-slate-500">남은 총상환액</td>
                  <td v-for="c in sim.cases" :key="c.key" :class="['td text-right tabular-nums', c.key === 'current' && 'bg-slate-50']">{{ formatEokMan(c.remainingTotal) }}</td>
                </tr>
                <tr>
                  <td class="td text-slate-500">최종 상환일</td>
                  <td v-for="c in sim.cases" :key="c.key" :class="['td text-right tabular-nums', c.key === 'current' && 'bg-slate-50']">{{ c.lastDate }}</td>
                </tr>
                <tr>
                  <td class="td text-slate-500">현재 대비 추가 부담</td>
                  <td v-for="c in sim.cases" :key="c.key" :class="['td text-right tabular-nums font-bold', c.key === 'current' ? 'bg-slate-50 text-slate-400' : tone(c.interestDiff)]">
                    {{ c.key === 'current' ? '–' : signed(c.interestDiff) }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div class="grid lg:grid-cols-2 gap-4">
            <HousingSimBarChart :stacks="chart.stacks" :x-labels="chart.labels" :format="won" chart-label="조건별 변경 후 월상환액" :height="200" />
            <HousingSimBarChart :stacks="chart.interest" :x-labels="chart.labels" :format="won" chart-label="조건별 남은 총이자" :height="200" />
          </div>
          <p class="text-[11px] text-slate-400">
            예상치입니다 · 원리금균등은 적용 시점 잔액·남은 회차로 월상환액을 다시 계산, 원금균등은 원금 고정·이자만 변경, 만기일시상환은 이자만 변경
            · 기록된 조건 변경 이력·계획은 그대로 반영
          </p>
        </template>
      </section>
    </template>
  </div>
</template>

<style scoped src="./housing.css"></style>
<style scoped>
.chip { @apply whitespace-nowrap px-3 py-1.5 rounded-full text-sm font-bold border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 transition-colors; }
.chip-on { @apply bg-brand-600 border-brand-600 text-white hover:bg-brand-600; }
</style>
