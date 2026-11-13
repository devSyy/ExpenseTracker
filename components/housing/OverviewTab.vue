<script setup lang="ts">
// 주택 자산 대시보드(?tab=overview) — 요약 카드 8개 + 그래프 1·2·4·7 (설계 §4-14, §7).
// '전체'는 보유 중인 주택 합산, 칩으로 한 채만 볼 수 있다(?house=).
// 오늘까지는 실선(실제), 이후는 점선(예상). 미래 값은 중립 시나리오 + 가정 칩.
import { computed, ref } from 'vue'
import { formatEokMan, todayYmd } from '~/utils/format'
import { useHousing } from '~/composables/useHousing'
import { useLoans } from '~/composables/useLoans'
import { buildOverview } from '~/utils/housingOverview'
import { rateRiskPlusOne } from '~/utils/housingRate'
import type { ChartSeries } from './SimLineChart.vue'
import type { BarStack } from './SimBarChart.vue'

const housing = useHousing()
const loans = useLoans()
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

const years = computed(() => Math.max(1, ...scope.value.map((s) => s.house.holdYears ?? 10)))
const ov = computed(() => scope.value.length
  ? buildOverview({ summaries: scope.value, state: housing.state.value, loans: loans.state.value.loans, baseDate: loans.state.value.baseDate, today, years: years.value })
  : null)

/** 변동금리 위험: 금리 +1%p면 월 상환액이 얼마나 느나 */
const risk = computed(() => {
  const ids = new Set(scope.value.map((s) => s.house.id))
  const ls = loans.state.value.loans.filter((l) => l.houseId && ids.has(l.houseId))
  return rateRiskPlusOne(ls, housing.state.value, loans.state.value.baseDate, today, housing.state.value.assumptions)
})

const sellView = ref<'today' | 'future'>('today')
const won = (n: number) => `${Math.round(n).toLocaleString('ko-KR')}원`
const signedEok = (n: number) => `${n > 0 ? '+' : ''}${formatEokMan(n)}`
const tabTo = (tab: string) => ({ query: { ...route.query, tab } })

const chips = computed(() => {
  const o = ov.value
  if (!o) return []
  const sc = housing.state.value.scenarios
  return [
    `중립 연 ${sc.neutral}% 상승`,
    `${years.value}년 뒤`,
    o.loanCount ? `대출 ${o.loanCount}건 스케줄 기준` : '대출 없음',
    `매도비용 ${housing.state.value.assumptions.sellCostPct}%(예시)`,
    ...o.future.missing
  ]
})

// 그래프 1: 시세 vs 대출 잔액
const g1 = computed<ChartSeries[]>(() => {
  const t = ov.value!.timeline
  return [
    { key: 'pa', label: '시세(실제)', color: '#1a5eeb', values: t.priceActual },
    { key: 'pp', label: '시세(예상)', color: '#1a5eeb', values: t.priceProjected, dashed: true },
    { key: 'ba', label: '대출 잔액', color: '#e11d48', values: t.balanceActual },
    { key: 'bp', label: '대출 잔액(예상)', color: '#e11d48', values: t.balanceProjected, dashed: true }
  ]
})
// 그래프 4: 순자산 + 하락~낙관 범위
const g4 = computed(() => {
  const t = ov.value!.timeline
  const past = t.equity.map((v, i) => (i <= t.todayIndex ? v : NaN))
  const fut = t.equity.map((v, i) => (i >= t.todayIndex ? v : NaN))
  return {
    series: [
      { key: 'ea', label: '순자산', color: '#0f766e', values: past, width: 2.5 },
      { key: 'ep', label: '순자산(중립 예상)', color: '#0f766e', values: fut, dashed: true, width: 2.5 }
    ] as ChartSeries[],
    band: { lower: t.equityLow, upper: t.equityHigh, color: '#0f766e', label: '하락~낙관 범위' }
  }
})
// 그래프 2: 연도별 원금·이자
const g2 = computed(() => {
  const ys = ov.value!.years
  const stacks: BarStack[] = [
    { key: 'p', label: '원금', color: '#1a5eeb', values: ys.map((y) => y.principal) },
    { key: 'i', label: '이자', color: '#f59e0b', values: ys.map((y) => y.interest) }
  ]
  const totalI = ys.reduce((s, y) => s + y.interest, 0), totalP = ys.reduce((s, y) => s + y.principal, 0)
  return { stacks, labels: ys.map((y) => `'${String(y.year).slice(2)}`), projected: ys.map((y) => y.projected), interestShare: totalI + totalP > 0 ? (totalI / (totalI + totalP)) * 100 : 0 }
})
// 그래프 7: 앞으로 12개월
const g7 = computed(() => {
  const ms = ov.value!.next12
  const stacks: BarStack[] = [
    { key: 'p', label: '원금', color: '#1a5eeb', values: ms.map((m) => m.principal) },
    { key: 'i', label: '이자', color: '#f59e0b', values: ms.map((m) => m.interest) },
    { key: 'h', label: '보유비용', color: '#94a3b8', values: ms.map((m) => m.holding) }
  ]
  return { stacks, labels: ms.map((m) => `${+m.ym.slice(5)}월`), projected: ms.map(() => true), hasHolding: ms.some((m) => m.holding > 0) }
})
</script>

<template>
  <div class="section-gap">
    <!-- E-01 주택 없음 -->
    <section v-if="!held.length" class="card text-center py-12">
      <div class="mx-auto w-12 h-12 rounded-full bg-brand-50 text-brand-700 grid place-items-center" aria-hidden="true">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9.5L12 3l9 6.5V21H3z" /><path d="M9 21V12h6v9" /></svg>
      </div>
      <p class="mt-4 text-slate-800 font-bold">집을 등록하면 지금 순자산과 10년 뒤 모습을 보여 드려요.</p>
      <p class="mt-1 text-sm text-slate-500">매입가·매입일만 있으면 시작할 수 있어요.</p>
      <NuxtLink :to="tabTo('homes')" class="btn-primary mt-5">+ 주택 등록</NuxtLink>
    </section>

    <template v-else-if="ov">
      <div v-if="held.length > 1" class="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="주택 선택">
        <button type="button" role="tab" :aria-selected="!houseId" :class="['chip', !houseId && 'chip-on']" @click="pick(null)">전체</button>
        <button
          v-for="s in held" :key="s.house.id" type="button" role="tab" :aria-selected="s.house.id === houseId"
          :class="['chip', s.house.id === houseId && 'chip-on']" @click="pick(s.house.id)"
        >{{ s.house.name }}</button>
      </div>

      <!-- 안내 E-02·E-03·E-04 -->
      <ul class="space-y-1.5 text-xs">
        <li v-if="ov.fallbackCount" class="rounded-md bg-amber-50 text-amber-900 px-3 py-2">
          현재 시세가 없어 매입가로 계산했어요{{ held.length > 1 ? `(${ov.fallbackCount}채)` : '' }}. <NuxtLink :to="tabTo('homes')" class="font-bold underline">시세 입력하기</NuxtLink>
        </li>
        <li v-if="ov.staleCount" class="rounded-md bg-amber-50 text-amber-900 px-3 py-2">6개월 넘게 갱신하지 않은 시세가 있어요. <NuxtLink :to="tabTo('homes')" class="font-bold underline">시세 갱신하기</NuxtLink></li>
        <li v-if="!ov.loanCount" class="rounded-md bg-slate-100 text-slate-700 px-3 py-2">대출이 없나요? 대출이 있다면 연결해야 정확한 순자산이 나와요. <NuxtLink :to="tabTo('loans')" class="font-bold underline">대출 연결하기</NuxtLink></li>
        <li v-if="risk.count && risk.monthlyIncrease > 0" class="rounded-md bg-amber-50 text-amber-900 px-3 py-2">
          변동금리 대출{{ risk.count > 1 ? ` ${risk.count}건` : '' }}: 금리가 1%p 오르면 월 상환액이 약 {{ formatEokMan(risk.monthlyIncrease) }} 늘어요. <NuxtLink :to="tabTo('rate')" class="font-bold underline">금리 변동 보기</NuxtLink>
        </li>
        <li v-for="e in ov.loanErrors" :key="e" class="rounded-md bg-rose-50 text-rose-800 px-3 py-2">{{ e }} — 그래프·예상에서 빠졌어요.</li>
      </ul>

      <!-- 카드 8개 -->
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div class="kpi">
          <div class="kpi-t">현재 시세</div>
          <b class="kpi-v">{{ formatEokMan(ov.price) }}</b>
          <div class="kpi-s">
            <template v-if="ov.fallbackCount === ov.houseCount">매입가 대체</template>
            <template v-else>{{ ov.oldestPriceDate }}{{ ov.houseCount > 1 ? ' 이후' : '' }} 시세</template>
          </div>
        </div>
        <div class="kpi">
          <div class="kpi-t">매입 가격</div>
          <b class="kpi-v">{{ formatEokMan(ov.purchase) }}</b>
          <div class="kpi-s">실제 취득원가 {{ formatEokMan(ov.acqTotal) }}<span v-if="ov.acqMissing" class="text-amber-700"> · 일부 미입력</span></div>
        </div>
        <div class="kpi">
          <div class="kpi-t">대출 잔액</div>
          <b class="kpi-v">{{ formatEokMan(ov.balance) }}</b>
          <div class="kpi-s">{{ ov.weightedRate === null ? '연결 대출 없음' : `가중평균 연 ${ov.weightedRate.toFixed(2)}%` }}</div>
        </div>
        <div class="kpi bg-teal-50">
          <div class="kpi-t !text-teal-800" title="집값에서 갚아야 할 대출을 뺀, 진짜 내 몫">현재 순자산 ⓘ</div>
          <b :class="['kpi-v', ov.equity < 0 ? 'neg' : 'text-teal-900']">{{ formatEokMan(ov.equity) }}</b>
          <div class="kpi-s !text-teal-800">
            시세 상승 {{ signedEok(ov.priceGain) }}<template v-if="ov.principalRepaid !== null && ov.loanCount"> · 갚은 원금 {{ formatEokMan(ov.principalRepaid) }}</template>
          </div>
        </div>
        <div class="kpi">
          <div class="kpi-t">이번 달 대출 상환</div>
          <b class="kpi-v">{{ ov.thisMonth.count ? won(ov.thisMonth.total) : '–' }}</b>
          <div class="kpi-s">{{ ov.thisMonth.count ? `원금 ${formatEokMan(ov.thisMonth.principal)} · 이자 ${formatEokMan(ov.thisMonth.interest)}` : '이번 달 회차 없음' }}</div>
        </div>
        <div class="kpi">
          <div class="kpi-t">지금까지 낸 이자</div>
          <b class="kpi-v">{{ ov.loanCount ? formatEokMan(ov.interestPaid.actual + ov.interestPaid.estimated) : '–' }}</b>
          <div class="kpi-s">
            <template v-if="ov.interestPaid.actual">기록 {{ formatEokMan(ov.interestPaid.actual) }} + </template>추정 {{ formatEokMan(ov.interestPaid.estimated) }}
            <span v-if="ov.interestPaid.partial" class="text-amber-700"> · 일부 대출 제외</span>
          </div>
        </div>
        <div class="kpi">
          <div class="kpi-t">{{ years }}년 뒤 예상 순자산</div>
          <b :class="['kpi-v', ov.future.equity < 0 && 'neg']">{{ formatEokMan(ov.future.equity) }}</b>
          <div class="kpi-s">중립 시나리오 · {{ ov.future.horizon.slice(0, 7) }}</div>
        </div>
        <div class="kpi">
          <div class="kpi-t flex items-center justify-between gap-1">
            <span title="팔고 대출·비용·세금을 다 정리한 뒤 통장에 남는 돈">매도 후 확보 금액 ⓘ</span>
            <span class="inline-flex rounded-md border border-slate-300 overflow-hidden text-[10px]" role="group" aria-label="시점">
              <button type="button" :class="['px-1.5 py-0.5', sellView === 'today' ? 'bg-slate-700 text-white' : 'bg-white']" @click="sellView = 'today'">오늘</button>
              <button type="button" :class="['px-1.5 py-0.5', sellView === 'future' ? 'bg-slate-700 text-white' : 'bg-white']" @click="sellView = 'future'">{{ years }}년 뒤</button>
            </span>
          </div>
          <b :class="['kpi-v', (sellView === 'today' ? ov.cashIfSoldToday : ov.future.netCash) < 0 && 'neg']">{{ formatEokMan(sellView === 'today' ? ov.cashIfSoldToday : ov.future.netCash) }}</b>
          <div class="kpi-s">매도비용 반영 · 양도세 미반영</div>
        </div>
      </div>

      <div class="flex flex-wrap gap-1.5" aria-label="계산 가정">
        <span v-for="c in chips" :key="c" :class="['badge', /미반영|미입력|미포함/.test(c) ? 'badge-warn' : 'badge-muted']">{{ c }}</span>
        <NuxtLink :to="tabTo('price')" class="text-xs font-bold text-brand-700 hover:underline self-center ml-1">가정 바꿔 보기 ›</NuxtLink>
      </div>

      <div class="grid xl:grid-cols-2 gap-4">
        <section class="card">
          <h3 class="text-sm font-extrabold text-slate-800 mb-1">주택 가격 vs 대출 잔액</h3>
          <p class="hint mb-3">두 선 사이가 내 몫(순자산)이에요. 오늘 뒤는 예상(점선).</p>
          <HousingSimLineChart :series="g1" :x-labels="ov.timeline.labels" :format="formatEokMan" :marker-index="ov.timeline.todayIndex" marker-label="오늘" chart-label="주택 가격과 대출 잔액 추이" />
          <p v-if="ov.loanCount && ov.timeline.balanceActual.some((v, i) => i <= ov!.timeline.todayIndex && Number.isNaN(v))" class="hint mt-2">최초 대출 금액·실행일이 없는 대출은 잔액 기준일 전 구간을 그리지 않았어요.</p>
        </section>
        <section class="card">
          <h3 class="text-sm font-extrabold text-slate-800 mb-1">순자산 추이</h3>
          <p class="hint mb-3">띠는 하락~낙관 시나리오 범위예요.</p>
          <HousingSimLineChart :series="g4.series" :band="g4.band" :x-labels="ov.timeline.labels" :format="formatEokMan" :marker-index="ov.timeline.todayIndex" marker-label="오늘" chart-label="순자산 추이와 시나리오 범위" />
        </section>
        <section v-if="ov.years.length" class="card">
          <h3 class="text-sm font-extrabold text-slate-800 mb-1">연도별 원금 vs 이자</h3>
          <p class="hint mb-3">전체 상환액 중 이자 비중 {{ g2.interestShare.toFixed(1) }}% · 처음엔 이자 비중이 크고 갈수록 원금 비중이 커져요.</p>
          <HousingSimBarChart :stacks="g2.stacks" :x-labels="g2.labels" :projected="g2.projected" :format="won" chart-label="연도별 원금과 이자" />
        </section>
        <section v-if="ov.loanCount" class="card">
          <h3 class="text-sm font-extrabold text-slate-800 mb-1">앞으로 12개월 주거 현금흐름 (예상)</h3>
          <p class="hint mb-3">
            대출 원금·이자<template v-if="g7.hasHolding"> + 보유비용(최근 12개월 기록의 월평균)</template>. 원금은 지출이 아니라 내 몫으로 옮겨가는 돈이에요.
          </p>
          <HousingSimBarChart :stacks="g7.stacks" :x-labels="g7.labels" :projected="g7.projected" :format="won" chart-label="앞으로 12개월 월별 현금흐름" />
        </section>
      </div>

      <p class="text-[11px] text-slate-400">예상치입니다 · 시세는 연 복리, 대출은 상환 스케줄 기준 · 현재 잔액·순자산은 대출 메뉴에 입력한 잔액 기준</p>
    </template>
  </div>
</template>

<style scoped src="./housing.css"></style>
<style scoped>
.chip { @apply whitespace-nowrap px-3 py-1.5 rounded-full text-sm font-bold border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 transition-colors; }
.chip-on { @apply bg-brand-600 border-brand-600 text-white hover:bg-brand-600; }
.kpi { @apply rounded-xl bg-slate-50 p-3 min-w-0; }
.kpi-t { @apply text-xs font-bold text-slate-500; }
.kpi-v { @apply block mt-1 text-lg font-extrabold tabular-nums text-slate-900 truncate; }
.kpi-s { @apply text-[11px] text-slate-500 mt-0.5; }
</style>
