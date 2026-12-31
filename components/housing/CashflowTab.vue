<script setup lang="ts">
// 월별 현금흐름 · 지표(?tab=cashflow) — 설계 §4-13, §6-9, 그래프 7.
// 지난 달은 실납부 기록(없으면 스케줄 추정) + 기록한 보유비용, 이후는 예상. DSR은 참고 지표.
import { computed, ref } from 'vue'
import { formatEokMan, todayYmd } from '~/utils/format'
import { addMonthsClamped } from '~/utils/amortization'
import { withBackupHint } from '~/utils/backupHint'
import { useHousing } from '~/composables/useHousing'
import { useLoans } from '~/composables/useLoans'
import { useIncomeExpense } from '~/composables/useIncomeExpense'
import { houseLoanPaths, recentHoldingCost } from '~/utils/housingSim'
import { buildOverview } from '~/utils/housingOverview'
import { annualDebtService, dsr, monthlyCashflow, salaryLast12 } from '~/utils/housingCashflow'
import type { BarStack } from './SimBarChart.vue'

const emit = defineEmits<{ (e: 'notify', kind: 'ok' | 'err', text: string): void }>()
const housing = useHousing()
const loans = useLoans()
const ie = useIncomeExpense()
const today = todayYmd()
const route = useRoute()
const router = useRouter()

const held = computed(() => housing.summaries.value.filter((s) => !s.house.soldAt))
const houseId = computed(() => {
  const v = route.query.house
  const id = Array.isArray(v) ? v[0] : v
  return id && held.value.some((s) => s.house.id === id) ? id : null
})
const scope = computed(() => (houseId.value ? held.value.filter((s) => s.house.id === houseId.value) : held.value))
function pick(id: string | null) {
  const query = { ...route.query }
  if (id) query.house = id
  else delete query.house
  router.replace({ query })
}
const opts = computed(() => housing.state.value.assumptions)

// ── 월별 현금흐름 ──
const RANGES = [
  { key: 'around', label: '지난 12개월 + 앞으로 12개월', from: -12, to: 12 },
  { key: 'past', label: '지난 24개월', from: -24, to: 0 },
  { key: 'future', label: '앞으로 24개월', from: 0, to: 24 }
] as const
const range = ref<(typeof RANGES)[number]['key']>('around')
const paths = computed(() => scope.value.flatMap((s) => houseLoanPaths(loans.state.value.loans, s.house.id, housing.state.value, loans.state.value.baseDate, today, opts.value)))
const holdingYear = computed(() => scope.value.reduce((s, x) => s + (recentHoldingCost(housing.state.value, x.house.id, today) ?? 0), 0))
const months = computed(() => {
  const r = RANGES.find((x) => x.key === range.value)!
  const thisYm = today.slice(0, 7)
  const from = addMonthsClamped(`${thisYm}-01`, r.from).slice(0, 7)
  const to = addMonthsClamped(`${thisYm}-01`, r.to).slice(0, 7)
  return monthlyCashflow(paths.value, housing.state.value, scope.value.map((s) => s.house.id), from, to, today, holdingYear.value)
})
const chart = computed(() => {
  const ms = months.value
  return {
    stacks: [
      { key: 'p', label: '원금(부채 감소)', color: '#16a34a', values: ms.map((m) => m.principal) },
      { key: 'x', label: '추가상환', color: '#166534', values: ms.map((m) => m.extra) },
      { key: 'i', label: '이자', color: '#f59e0b', values: ms.map((m) => m.interest + m.fee) },
      { key: 'h', label: '보유비용', color: '#94a3b8', values: ms.map((m) => m.holding) }
    ] as BarStack[],
    labels: ms.map((m) => `${m.ym.slice(2, 4)}.${m.ym.slice(5)}`),
    projected: ms.map((m) => m.projected)
  }
})

// ── 지표 ──
const ov = computed(() => (scope.value.length ? buildOverview({
  summaries: scope.value, state: housing.state.value, loans: loans.state.value.loans, baseDate: loans.state.value.baseDate, today,
  years: Math.max(1, ...scope.value.map((s) => s.house.holdYears ?? 10))
}) : null))
const ltvNow = computed(() => (ov.value && ov.value.price > 0 ? (ov.value.balance / ov.value.price) * 100 : null))
const ltvFuture = computed(() => {
  const t = ov.value?.timeline
  if (!t) return null
  const i = t.labels.length - 1
  return t.priceProjected[i] > 0 ? (t.balanceProjected[i] / t.priceProjected[i]) * 100 : null
})
const next12 = computed(() => {
  const end = addMonthsClamped(today, 12)
  let interest = 0
  for (const p of paths.value) if (!p.error) for (const r of p.result.rows) if (r.date > today && r.date <= end) interest += r.interest
  return interest
})
// DSR은 대출 메뉴의 모든 대출(활성 멤버, 예시 제외) 기준
const debt = computed(() => annualDebtService(loans.realLoans.value, housing.state.value, loans.state.value.baseDate, today, opts.value))
const income = computed(() => opts.value.annualIncome)
const suggested = computed(() => salaryLast12(ie.transactions.value, today))
const dsrValue = computed(() => dsr(debt.value.total, income.value))
const housingShare = computed(() => (income.value ? ((next12.value + holdingYear.value) / income.value) * 100 : null))
const incomeDraft = ref<number | null>(null)
function saveIncome(v: number | null) {
  housing.setAssumptions({ annualIncome: v && v > 0 ? v : null })
  incomeDraft.value = null
  emit('notify', 'ok', withBackupHint(v ? '연 소득을 저장했습니다' : '연 소득을 지웠습니다'))
}
const BASIS = { schedule: '상환 스케줄', monthlyPayment: '대출 메뉴 월 상환액 × 12', interestOnly: '이자만(원금 정보 없음)' } as const
const won = (n: number) => `${Math.round(n).toLocaleString('ko-KR')}원`
const pct = (n: number | null) => (n === null ? '–' : `${n.toFixed(1)}%`)
</script>

<template>
  <div class="section-gap">
    <section v-if="!held.length" class="card text-center py-10">
      <p class="text-slate-800 font-bold">보유 중인 주택을 먼저 등록해 주세요.</p>
      <NuxtLink :to="{ query: { tab: 'homes' } }" class="btn-primary mt-5">주택 등록하러 가기</NuxtLink>
    </section>

    <template v-else>
      <div v-if="held.length > 1" class="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="주택 선택">
        <button type="button" role="tab" :aria-selected="!houseId" :class="['chip', !houseId && 'chip-on']" @click="pick(null)">전체</button>
        <button
          v-for="s in held" :key="s.house.id" type="button" role="tab" :aria-selected="s.house.id === houseId"
          :class="['chip', s.house.id === houseId && 'chip-on']" @click="pick(s.house.id)"
        >{{ s.house.name }}</button>
      </div>

      <!-- 지표 -->
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div class="kpi">
          <div class="kpi-t" title="집값 중 대출이 차지하는 비율. 은행 심사 LTV는 KB시세·방공제 등을 써서 다를 수 있어요">LTV ⓘ</div>
          <b class="kpi-v">{{ pct(ltvNow) }}</b>
          <div class="kpi-s">{{ ov?.timeline.labels.at(-1) }} 예상 {{ pct(ltvFuture) }} (중립)</div>
        </div>
        <div class="kpi">
          <div class="kpi-t">앞으로 12개월 이자</div>
          <b class="kpi-v">{{ formatEokMan(next12) }}</b>
          <div class="kpi-s">월평균 {{ formatEokMan(next12 / 12) }}</div>
        </div>
        <div class="kpi">
          <div class="kpi-t" title="1년 소득 중 모든 대출 원금+이자를 갚는 데 드는 비율">DSR ⓘ</div>
          <b :class="['kpi-v', dsrValue !== null && dsrValue > 40 && 'neg']">{{ pct(dsrValue) }}</b>
          <div class="kpi-s">{{ income ? `연 원리금 ${formatEokMan(debt.total)} ÷ 소득 ${formatEokMan(income)}` : '연 소득을 입력하면 계산해요' }}</div>
        </div>
        <div class="kpi">
          <div class="kpi-t">주거비 비중</div>
          <b class="kpi-v">{{ pct(housingShare) }}</b>
          <div class="kpi-s">(이자 + 보유비용) ÷ 소득</div>
        </div>
      </div>

      <section class="card space-y-3">
        <div class="flex items-center justify-between flex-wrap gap-2">
          <h3 class="text-sm font-extrabold text-slate-800">연 소득 (DSR·주거비 비중 계산용)</h3>
          <span v-if="income" class="text-sm tabular-nums font-bold">{{ won(income) }}</span>
        </div>
        <div class="flex flex-wrap items-end gap-2">
          <div class="relative w-56">
            <CommaInput v-model="incomeDraft" nullable :placeholder="income ? '바꿀 금액' : '세전 연 소득'" class="form-input-md num tabular-nums" aria-label="연 소득" />
            <i class="sfx">원</i>
          </div>
          <button type="button" class="btn-outline" :disabled="!incomeDraft" @click="saveIncome(incomeDraft)">저장</button>
          <button v-if="suggested && suggested !== income" type="button" class="btn-outline" @click="saveIncome(suggested)">
            최근 12개월 급여 {{ formatEokMan(suggested) }} 쓰기
          </button>
          <button v-if="income" type="button" class="text-xs text-slate-500 underline self-center" @click="saveIncome(null)">지우기</button>
        </div>
        <p class="hint">
          <template v-if="suggested">수입/지출 관리의 '급여' 기록을 찾았어요. 맞는지 확인한 뒤 눌러 주세요(자동으로 넣지 않아요).</template>
          <template v-else>수입/지출 관리에 '급여' 기록이 없어요. 직접 입력해 주세요.</template>
        </p>
        <details class="text-xs text-slate-600">
          <summary class="cursor-pointer font-bold">DSR에 넣은 대출 {{ debt.items.length }}건 (대출 메뉴 전체)</summary>
          <ul class="mt-2 divide-y divide-slate-100">
            <li v-for="it in debt.items" :key="it.loan.id" class="py-1.5 flex justify-between gap-3">
              <span class="min-w-0 truncate">{{ it.loan.product || it.loan.type }} <span class="text-slate-400">· {{ BASIS[it.basis] }}</span><span v-if="it.includesMaturity" class="text-amber-700"> · 만기 상환액 포함</span><span v-if="it.pastMaturity" class="text-amber-700"> · 만기 지남</span></span>
              <b class="tabular-nums whitespace-nowrap">{{ won(it.amount) }}</b>
            </li>
          </ul>
        </details>
        <p class="text-[11px] text-slate-400">참고 지표이며 금융기관의 실제 DSR 산정(스트레스 금리·만기 환산 등)과 다릅니다.</p>
      </section>

      <!-- 월별 현금흐름 -->
      <section class="card space-y-3">
        <div class="flex items-center justify-between flex-wrap gap-2">
          <h3 class="text-sm font-extrabold text-slate-800">월별 주거 현금흐름</h3>
          <select v-model="range" class="form-input-md !h-9 !w-auto" aria-label="기간">
            <option v-for="r in RANGES" :key="r.key" :value="r.key">{{ r.label }}</option>
          </select>
        </div>
        <HousingSimBarChart :stacks="chart.stacks" :x-labels="chart.labels" :projected="chart.projected" :format="won" chart-label="월별 주거 현금흐름" />
        <div class="overflow-x-auto -mx-1">
          <table class="w-full text-sm min-w-[620px]">
            <thead>
              <tr>
                <th class="th text-left">월</th>
                <th class="th text-right">원금</th>
                <th class="th text-right">추가상환</th>
                <th class="th text-right">이자·수수료</th>
                <th class="th text-right">보유비용</th>
                <th class="th text-right">합계</th>
                <th class="th text-left">근거</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="m in months" :key="m.ym" :class="m.ym === today.slice(0, 7) && 'bg-brand-50/40'">
                <td class="td tabular-nums">{{ m.ym }}</td>
                <td class="td text-right tabular-nums">{{ won(m.principal) }}</td>
                <td class="td text-right tabular-nums">{{ m.extra ? won(m.extra) : '–' }}</td>
                <td class="td text-right tabular-nums">{{ won(m.interest + m.fee) }}</td>
                <td class="td text-right tabular-nums">{{ m.holding ? won(m.holding) : '–' }}</td>
                <td class="td text-right tabular-nums font-bold">{{ won(m.principal + m.extra + m.interest + m.fee + m.holding) }}</td>
                <td class="td text-xs">
                  <span v-if="m.projected" class="badge badge-muted">예상</span>
                  <template v-else>
                    <span v-if="m.recorded" class="badge badge-ok">기록 {{ m.recorded }}</span>
                    <span v-if="m.estimated" class="badge badge-warn ml-1">추정 {{ m.estimated }}</span>
                  </template>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="hint">원금 상환은 지출이 아니라 내 몫(순자산)으로 옮겨가는 돈이에요. 보유비용은 지난 달은 기록한 금액, 앞으로는 최근 12개월 기록의 월평균이에요.</p>
      </section>
    </template>
  </div>
</template>

<style scoped src="./housing.css"></style>
<style scoped>
.chip { @apply whitespace-nowrap px-3 py-1.5 rounded-full text-sm font-bold border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 transition-colors; }
.chip-on { @apply bg-brand-600 border-brand-600 text-white hover:bg-brand-600; }
.kpi { @apply rounded-xl bg-white border border-slate-200 p-3 min-w-0; }
.kpi-t { @apply text-xs font-bold text-slate-500; }
.kpi-v { @apply block mt-1 text-lg font-extrabold tabular-nums text-slate-900 truncate; }
.kpi-s { @apply text-[11px] text-slate-500 mt-0.5; }
</style>
