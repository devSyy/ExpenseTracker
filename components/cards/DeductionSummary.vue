<script setup lang="ts">
// 카드 소득공제 — 근로자별 요약 (설계 §4-4). 값은 useCardDeduction이 거래에서 계산한다. 입력은 가족 페이지의 총급여뿐.
import { computed, ref, watch } from 'vue'
import { useCardDeduction, type EarnerSummary } from '~/composables/useCardDeduction'
import { useFamily } from '~/composables/useFamily'
import { spendToFillBase, spendToFillExtra, type DeductionResult } from '~/utils/cardDeduction'
import { BUCKET_LABEL, RATED_BUCKETS, type RatedBucket } from '~/utils/deductionRules'
import type { ExplainInput } from '~/utils/deductionExplain'
import { adviceMessage, type ShiftAdvice } from '~/utils/deductionAdvice'
import { formatGrouped } from '~/utils/format'
import { useTableSort } from '~/composables/useTableSort'

const emit = defineEmits<{ (e: 'view', v: 'review' | 'rules' | 'dual'): void }>()
const d = useCardDeduction()
const fam = useFamily()

const won = (n: number) => formatGrouped(Math.round(n), true)
const man = (n: number) => {
  const v = Math.round(n / 10000)
  return `${v.toLocaleString()}만`
}
const nameOf = (id: string) => fam.members.value.find((m) => m.id === id)?.name ?? '(삭제된 구성원)'

const selectedId = ref<string | null>(null)
watch(() => d.earners.value.map((e) => e.memberId).join(','), () => {
  if (!d.earners.value.some((e) => e.memberId === selectedId.value)) selectedId.value = d.earners.value[0]?.memberId ?? null
}, { immediate: true })
const cur = computed<EarnerSummary | null>(() => d.earners.value.find((e) => e.memberId === selectedId.value) ?? null)

const mode = ref<'actual' | 'projected'>('actual')
const res = computed<DeductionResult | null>(() => {
  const c = cur.value
  if (!c) return null
  return mode.value === 'projected' && c.projected ? c.projected : c.actual
})

const BUCKET_COLOR: Record<RatedBucket, string> = {
  credit: '#3b82f6', debit: '#10b981', culture: '#a855f7', market: '#f59e0b', transit: '#06b6d4'
}
// 구분별 사용액 표 정렬 — 기본: 공제율 낮은 구분부터(공제 기준금액을 채우는 순서)
const bucketSorter = useTableSort(
  () => RATED_BUCKETS.map((b, i) => ({ b, i })),
  {
    bucket: (r: { b: RatedBucket; i: number }) => r.i,
    rate: (r: { b: RatedBucket; i: number }) => d.rules.value.rates[r.b],
    usage: (r: { b: RatedBucket; i: number }) => res.value?.usage[r.b] ?? 0,
    filled: (r: { b: RatedBucket; i: number }) => res.value?.filled[r.b] ?? 0
  },
  { key: 'bucket', dir: 'asc' }
)
// 합산된 사용액 표 정렬 — 기본: 금액 큰순
const contribSorter = useTableSort(
  () => cur.value?.contributors ?? [],
  {
    name: (c: { memberId: string; amount: number }) => nameOf(c.memberId),
    amount: (c: { memberId: string; amount: number }) => c.amount
  },
  { key: 'amount', dir: 'desc' }
)
const RATE_TEXT = computed(() => (b: RatedBucket) =>
  b === 'transit' && d.rules.value.transitFollowsPayment ? '결제수단 공제율' : `${Math.round(d.rules.value.rates[b] * 100)}%`)

const barMax = computed(() => {
  const r = res.value
  return r ? Math.max(r.totalUsage, r.threshold, 1) : 1
})

/** 기본한도 여유일 때 체크카드보다 공제율이 높은 특별 구분 — 전통시장, (2026년까지) 대중교통 */
const specialBuckets = computed<RatedBucket[]>(() => {
  const rules = d.rules.value
  const list: RatedBucket[] = ['market', 'transit']
  return list.filter((b) => !(b === 'transit' && rules.transitFollowsPayment) && rules.rates[b] > rules.rates.debit)
})

const strategy = computed<string>(() => {
  const r = res.value
  if (!r || !cur.value) return ''
  const rules = d.rules.value
  switch (r.status) {
    case 'noSalary':
      return '총급여를 입력하면 공제 기준금액과 공제액을 계산합니다.'
    case 'belowThreshold':
      return `공제 기준금액까지 ${man(r.remainingToThreshold)} 원 남았어요. 공제 기준금액 전까지는 신용카드·체크카드 공제 차이가 없으니 혜택 좋은 카드를 쓰셔도 됩니다.`
    case 'baseRoom': {
      // 같은 금액이면 공제율이 높은 구분일수록 공제가 크다 — 전통시장·대중교통(40%) > 체크(30%) > 신용(15%) (분석 리포트 A-2)
      const special = specialBuckets.value
      const specialText = special.length
        ? `${special.map((b) => BUCKET_LABEL[b]).join('·')}(${Math.round(rules.rates[special[0]!] * 100)}%)으로 ${man(spendToFillBase(r, rules, special[0]!))} 원, `
        : ''
      return `기본한도까지 ${man(r.baseRoom)} 원 남았어요. ${specialText}체크카드(${Math.round(rules.rates.debit * 100)}%)로 ${man(spendToFillBase(r, rules, 'debit'))} 원, 신용카드(${Math.round(rules.rates.credit * 100)}%)로 ${man(spendToFillBase(r, rules, 'credit'))} 원 더 쓰면 차요. 같은 금액이면 공제율 높은 쪽이 유리합니다.`
    }
    case 'extraRoom': {
      const labels = r.extraBuckets.map((b) => BUCKET_LABEL[b]).join('·')
      // 추가 대상 중 공제율이 가장 높은 구분 기준으로 '얼마 더 쓰면 추가한도가 차는지' (분석 리포트 A-1)
      const best = [...r.extraBuckets].sort((a, b) => rules.rates[b] - rules.rates[a])[0]
      const need = best ? spendToFillExtra(r, rules, best) : 0
      const top = best ? r.extraBuckets.filter((b) => rules.rates[b] === rules.rates[best]).map((b) => BUCKET_LABEL[b]).join('·') : ''
      return `기본한도가 찼습니다. 이제는 ${labels} 사용분만 추가로 공제돼요(${man(r.extraLimit - r.extra)} 원 여유)` +
        (need > 0 ? ` — ${top}으로 약 ${man(need)} 원 더 쓰면 추가한도가 찹니다.` : '.')
    }
    case 'full':
      return '올해 카드 소득공제 한도를 모두 채웠습니다. 남은 기간은 공제와 관계없이 카드 혜택 기준으로 고르셔도 됩니다.'
  }
  return ''
})

const coverage = computed(() => {
  const ms = cur.value?.monthsWithData ?? []
  if (!ms.length) return ''
  const isRange = ms.length === ms[ms.length - 1]! - ms[0]! + 1
  return isRange ? `${ms[0]}~${ms[ms.length - 1]}월 거래` : `${ms.join('·')}월 거래`
})

// 용어 설명 팝업(DeductionTerm)에 넘길 값 — 지금 보이는 모드(현재까지/연말 예상)의 결과 그대로
const explainInput = computed<ExplainInput | null>(() => {
  const c = cur.value
  const r = res.value
  if (!c || !r) return null
  const projected = mode.value === 'projected' && !!c.projected
  return {
    res: r,
    rules: d.rules.value,
    name: c.name,
    salary: c.profile.salary,
    childCount: c.profile.childCount,
    childCountIsDefault: c.profile.childCountIsDefault,
    marginalRatePct: c.profile.marginalRatePct,
    saving: projected && c.projectedSaving !== null ? c.projectedSaving : c.saving,
    mode: projected ? 'projected' : 'actual',
    remainingMonths: projected ? c.projection?.remainingMonths ?? null : null,
    coverage: coverage.value,
    fallbackFrom: d.rulesFallbackFrom.value,
    headroom: headroom.value,
    hasOtherEarner: d.earners.value.length > 1
  }
})
const onTermView = (v: 'review' | 'rules' | 'dual') => emit('view', v)

// 최대 공제액·한도 도달 사용액·초과분 — 지금 보이는 모드의 값
const headroom = computed(() => {
  const l = cur.value ? d.limits.value.get(cur.value.memberId) : undefined
  if (!l) return null
  return mode.value === 'projected' && l.projected ? l.projected : l.actual
})
// 이 근로자가 보내는 쪽인 추천
const myAdvice = computed(() => d.advice.value.find((a) => a.fromId === cur.value?.memberId) ?? null)
const adviceText = (a: ShiftAdvice) => adviceMessage(a, nameOf)


// 월별 누적 그래프 (SVG)
const W = 320, H = 120, PAD = 6
const chart = computed(() => {
  const c = cur.value
  const r = res.value
  if (!c || !r) return null
  const max = Math.max(...c.monthlyCumulative, r.threshold, c.projected?.totalUsage ?? 0, 1)
  const x = (i: number) => PAD + (i / 11) * (W - PAD * 2)
  const y = (v: number) => H - PAD - (v / max) * (H - PAD * 2)
  const lastMonth = c.monthsWithData.length ? c.monthsWithData[c.monthsWithData.length - 1]! : 0
  const actualPts = c.monthlyCumulative.slice(0, lastMonth).map((v, i) => `${x(i)},${y(v)}`).join(' ')
  let projPts = ''
  if (c.projected && lastMonth > 0 && lastMonth < 12) {
    projPts = `${x(lastMonth - 1)},${y(c.monthlyCumulative[lastMonth - 1]!)} ${x(11)},${y(c.projected.totalUsage)}`
  }
  return { actualPts, projPts, thresholdY: y(r.threshold), max }
})
</script>

<template>
  <div class="space-y-3">
    <div v-if="!d.earners.value.length" class="rounded-lg bg-slate-50 px-4 py-6 text-center text-sm text-slate-600">
      근로소득자를 지정해 주세요. 공제는 근로소득자별로 계산합니다.
      <div class="mt-2"><NuxtLink to="/family#tax" class="text-blue-600 hover:underline text-xs">가족 페이지에서 지정하기 →</NuxtLink></div>
    </div>

    <template v-else>
      <!-- 근로자 선택 · 실제/예상 -->
      <div class="flex items-center gap-2 flex-wrap">
        <div v-if="d.earners.value.length > 1" class="flex gap-1.5 flex-wrap" role="radiogroup" aria-label="근로자">
          <button
            v-for="e in d.earners.value"
            :key="e.memberId"
            type="button"
            role="radio"
            :aria-checked="selectedId === e.memberId"
            :class="['px-3 py-1 rounded-full border text-xs font-semibold', selectedId === e.memberId ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200']"
            @click="selectedId = e.memberId"
          >{{ e.name }}</button>
        </div>
        <div class="flex-1"></div>
        <div v-if="cur?.projected" class="x-seg" role="tablist" aria-label="기준">
          <button type="button" role="tab" :aria-selected="mode === 'actual'" :class="{ on: mode === 'actual' }" @click="mode = 'actual'">현재까지</button>
          <button type="button" role="tab" :aria-selected="mode === 'projected'" :class="{ on: mode === 'projected' }" @click="mode = 'projected'">연말 예상</button>
        </div>
      </div>

      <div v-if="cur && res" class="space-y-3">
        <!-- 요약 카드 -->
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-2">
          <div class="rounded-lg border border-slate-200 p-3">
            <div class="text-[11px] text-slate-500">총급여</div>
            <div class="text-lg font-bold tabular-nums text-slate-900">{{ cur.profile.salary ? man(cur.profile.salary) + ' 원' : '—' }}</div>
            <NuxtLink v-if="!cur.profile.salary" to="/family#tax" class="text-[11px] text-blue-600 hover:underline">입력하기</NuxtLink>
            <div v-else-if="cur.profile.salaryYear && cur.profile.salaryYear < d.year.value" class="text-[11px] text-amber-600">{{ cur.profile.salaryYear }}년 총급여예요</div>
          </div>
          <div class="rounded-lg border border-slate-200 p-3">
            <div class="text-[11px] text-slate-500"><CardsDeductionTerm k="usage" :input="explainInput" @view="onTermView">공제 대상 사용액</CardsDeductionTerm></div>
            <div class="text-lg font-bold tabular-nums text-slate-900">{{ won(res.totalUsage) }}원</div>
            <div class="text-[11px] text-slate-400">{{ coverage }}</div>
          </div>
          <div class="rounded-lg border border-slate-200 p-3">
            <div class="text-[11px] text-slate-500"><CardsDeductionTerm k="deduction" :input="explainInput" @view="onTermView">{{ mode === 'projected' ? '연말 예상 공제액' : '예상 공제액' }}</CardsDeductionTerm></div>
            <div class="text-lg font-bold tabular-nums text-blue-700">{{ res.status === 'noSalary' ? '—' : won(res.deduction) + '원' }}</div>
            <div class="text-[11px] text-slate-400">기본 {{ won(res.base) }} + 추가 {{ won(res.extra) }}</div>
          </div>
          <div class="rounded-lg border border-slate-200 p-3">
            <div class="text-[11px] text-slate-500"><CardsDeductionTerm k="saving" :input="explainInput" @view="onTermView">예상 절세액</CardsDeductionTerm> <span class="text-slate-400">({{ cur.profile.marginalRatePct }}%)</span></div>
            <div class="text-lg font-bold tabular-nums text-emerald-700">{{ res.status === 'noSalary' ? '—' : won(mode === 'projected' && cur.projectedSaving !== null ? cur.projectedSaving : cur.saving) + '원' }}</div>
            <div class="text-[11px] text-slate-400">대략적인 값 — 다른 공제에 따라 달라져요</div>
          </div>
        </div>

        <!-- 공제 기준금액·한도 진행 -->
        <div v-if="res.status !== 'noSalary'" class="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs">
          <div class="rounded-lg bg-slate-50 p-3">
            <div class="flex justify-between"><span class="text-slate-600"><CardsDeductionTerm k="threshold" :input="explainInput" @view="onTermView">공제 기준금액 (총급여 {{ Math.round(d.rules.value.thresholdPct * 100) }}%)</CardsDeductionTerm></span><span class="tabular-nums">{{ man(res.threshold) }}</span></div>
            <div class="mt-1.5 h-1.5 rounded-full bg-slate-200 overflow-hidden"><div class="h-full bg-slate-700" :style="{ width: Math.min(100, res.totalUsage / Math.max(1, res.threshold) * 100) + '%' }"></div></div>
            <div class="mt-1 text-slate-500">{{ res.remainingToThreshold > 0 ? `공제 기준금액까지 ${man(res.remainingToThreshold)} 원 남음` : '공제 기준금액 넘음' }}</div>
          </div>
          <div class="rounded-lg bg-slate-50 p-3">
            <div class="flex justify-between"><span class="text-slate-600"><CardsDeductionTerm k="baseLimit" :input="explainInput" @view="onTermView">기본한도</CardsDeductionTerm></span><span class="tabular-nums">{{ man(res.base) }} / {{ man(res.baseLimit) }}</span></div>
            <div class="mt-1.5 h-1.5 rounded-full bg-slate-200 overflow-hidden"><div class="h-full bg-blue-600" :style="{ width: Math.min(100, res.base / Math.max(1, res.baseLimit) * 100) + '%' }"></div></div>
            <div class="mt-1 text-slate-500">
              {{ res.base >= res.baseLimit ? '기본한도 도달' : `${man(res.baseLimit - res.base)} 원 여유` }}
              <span v-if="cur.profile.childCount > 0" class="text-slate-400"> · 자녀등 {{ cur.profile.childCount }}명 가산</span>
            </div>
          </div>
          <div class="rounded-lg bg-slate-50 p-3">
            <div class="flex justify-between"><span class="text-slate-600"><CardsDeductionTerm k="extraLimit" :input="explainInput" @view="onTermView">추가한도 ({{ res.extraBuckets.map((b) => BUCKET_LABEL[b]).join('·') }})</CardsDeductionTerm></span><span class="tabular-nums">{{ man(res.extra) }} / {{ man(res.extraLimit) }}</span></div>
            <div class="mt-1.5 h-1.5 rounded-full bg-slate-200 overflow-hidden"><div class="h-full bg-amber-500" :style="{ width: Math.min(100, res.extra / Math.max(1, res.extraLimit) * 100) + '%' }"></div></div>
            <div class="mt-1 text-slate-500">기본한도를 넘은 공제액 중 이 구분 사용분만</div>
          </div>
        </div>

        <!-- 최대 공제액 · 한도 도달 사용액 · 초과분 (utils/deductionHeadroom.ts) -->
        <div v-if="res.status !== 'noSalary' && headroom" class="grid grid-cols-3 gap-2 text-xs" data-test="deduction-headroom">
          <div class="rounded-lg border border-slate-200 px-3 py-2">
            <div class="text-slate-500"><CardsDeductionTerm k="maxDeduction" :input="explainInput" @view="onTermView">최대 공제액</CardsDeductionTerm></div>
            <div class="font-semibold tabular-nums text-slate-900">{{ man(headroom.maxDeduction) }} 원</div>
          </div>
          <div class="rounded-lg border border-slate-200 px-3 py-2">
            <div class="text-slate-500"><CardsDeductionTerm k="reachUsage" :input="explainInput" @view="onTermView">한도 도달 사용액</CardsDeductionTerm></div>
            <div class="font-semibold tabular-nums text-slate-900">{{ man(headroom.reachUsage) }} 원</div>
          </div>
          <div :class="['rounded-lg border px-3 py-2', headroom.excess > 0 ? 'border-rose-200 bg-rose-50' : 'border-slate-200']">
            <div class="text-slate-500"><CardsDeductionTerm k="excess" :input="explainInput" @view="onTermView">초과분</CardsDeductionTerm></div>
            <div :class="['font-semibold tabular-nums', headroom.excess > 0 ? 'text-rose-700' : 'text-slate-900']">{{ headroom.excess > 0 ? `${man(headroom.excess)} 원` : '없음' }}</div>
          </div>
        </div>

        <!-- 다른 근로자 카드 추천 (연말 예상 기준, utils/deductionAdvice.ts) -->
        <div v-if="myAdvice" class="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900" data-test="deduction-advice">
          💡 {{ adviceText(myAdvice) }}
          <button type="button" class="ml-1 text-xs text-emerald-800 underline" @click="emit('view', 'dual')">맞벌이 비교에서 자세히 →</button>
        </div>

        <p v-if="mode === 'projected' && cur.projection?.filledMonths.length" class="text-[11px] text-amber-700">
          {{ cur.projection.filledMonths.length > 1 ? `${cur.projection.filledMonths[0]}~${cur.projection.filledMonths[cur.projection.filledMonths.length - 1]}` : cur.projection.filledMonths[0] }}월 거래가 아직 없어 최근 월평균으로 채웠어요. 내역을 올리면 정확해져요.
        </p>

        <!-- 전략 -->
        <div class="rounded-lg border border-blue-100 bg-blue-50 px-3 py-2.5 text-sm text-blue-900">
          {{ strategy }}
          <NuxtLink v-if="res.status === 'noSalary'" to="/family#tax" class="ml-1 text-blue-700 underline text-xs">가족 페이지</NuxtLink>
        </div>

        <!-- 구분별 사용액 막대 -->
        <div>
          <div class="flex items-center justify-between text-xs text-slate-600 mb-1">
            <span>구분별 사용액</span>
            <span class="text-slate-400">공제 기준금액은 공제율이 낮은 신용카드 사용분부터 채운 것으로 계산</span>
          </div>
          <div class="relative h-6 rounded bg-slate-100 overflow-hidden flex" role="img" :aria-label="`구분별 사용액, 공제 기준금액 ${man(res.threshold)} 원`">
            <div
              v-for="b in RATED_BUCKETS"
              :key="b"
              :style="{ width: (res.usage[b] / barMax * 100) + '%', background: BUCKET_COLOR[b] }"
              :title="`${BUCKET_LABEL[b]} ${won(res.usage[b])}원`"
            ></div>
            <div v-if="res.threshold > 0" class="absolute top-0 bottom-0 w-0.5 bg-slate-900" :style="{ left: (res.threshold / barMax * 100) + '%' }" title="공제 기준금액"></div>
          </div>
          <table class="mt-2 w-full text-xs">
            <thead>
              <tr class="text-slate-500 border-b border-slate-200">
                <SortTh :sorter="bucketSorter" k="bucket" label="구분" class="py-1" />
                <SortTh :sorter="bucketSorter" k="usage" label="사용액" align="right" class="py-1" />
                <SortTh :sorter="bucketSorter" k="filled" label="공제 기준금액에 쓰인 금액" align="right" class="py-1 w-28" />
              </tr>
            </thead>
            <tbody>
              <tr v-for="{ b } in bucketSorter.sorted.value" :key="b" class="border-b border-slate-100">
                <td class="py-1"><span class="inline-block w-2 h-2 rounded-sm mr-1.5" :style="{ background: BUCKET_COLOR[b] }"></span>{{ BUCKET_LABEL[b] }} <span class="text-slate-400">{{ RATE_TEXT(b) }}</span></td>
                <td class="py-1 text-right tabular-nums">{{ won(res.usage[b]) }}원</td>
                <td class="py-1 text-right tabular-nums text-slate-400 w-28">{{ won(res.filled[b]) }}</td>
              </tr>
            </tbody>
          </table>
          <p v-if="cur.profile.salary && d.rules.value.cultureMaxSalary !== null && cur.profile.salary > d.rules.value.cultureMaxSalary" class="mt-1 text-[11px] text-slate-400">
            총급여가 {{ man(d.rules.value.cultureMaxSalary) }} 원을 넘어 문화체육 사용분은 원래 결제수단 공제율로 계산했어요.
          </p>
          <p v-if="d.rules.value.transitFollowsPayment" class="mt-1 text-[11px] text-slate-400" data-test="deduction-transit-note">
            대중교통 사용분은 결제수단 공제율로 계산해서 신용카드·체크·현금 사용액에 넣었어요.
          </p>
        </div>

        <!-- 월별 누적 -->
        <div v-if="chart">
          <div class="text-xs text-slate-600 mb-1">월별 누적 사용액 <span class="text-slate-400">— 실선 실제 · 점선 연말 예상 · 가로선 공제 기준금액</span></div>
          <svg :viewBox="`0 0 ${W} ${H}`" class="w-full max-w-xl h-32" role="img" aria-label="월별 누적 공제 대상 사용액">
            <line :x1="PAD" :x2="W - PAD" :y1="chart.thresholdY" :y2="chart.thresholdY" stroke="#94a3b8" stroke-dasharray="2 3" stroke-width="1" />
            <polyline v-if="chart.actualPts" :points="chart.actualPts" fill="none" stroke="#2563eb" stroke-width="2" />
            <polyline v-if="chart.projPts" :points="chart.projPts" fill="none" stroke="#2563eb" stroke-width="1.5" stroke-dasharray="4 3" />
          </svg>
          <div class="flex justify-between text-[10px] text-slate-400 max-w-xl px-1"><span>1월</span><span>6월</span><span>12월</span></div>
        </div>

        <!-- 구성원별 기여 -->
        <div v-if="cur.contributors.length">
          <div class="text-xs text-slate-600 mb-1">{{ cur.name }}에게 합산된 사용액</div>
          <table class="w-full text-xs">
            <thead>
              <tr class="text-slate-500 border-b border-slate-200">
                <SortTh :sorter="contribSorter" k="name" label="구성원" class="py-1" />
                <SortTh :sorter="contribSorter" k="amount" label="사용액" align="right" class="py-1" />
                <th class="py-1 w-16 text-right font-medium">비중</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="c in contribSorter.sorted.value" :key="c.memberId" class="border-b border-slate-100">
                <td class="py-1">{{ nameOf(c.memberId) }}</td>
                <td class="py-1 text-right tabular-nums">{{ won(c.amount) }}원</td>
                <td class="py-1 text-right tabular-nums text-slate-400 w-16">{{ res.totalUsage > 0 && mode === 'actual' ? Math.round(c.amount / cur.actual.totalUsage * 100) + '%' : '' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- 귀속 없음 · 확인 필요 -->
      <div v-if="d.unattributed.value.amount > 0" class="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
        귀속되지 않은 사용액 <b>{{ won(d.unattributed.value.amount) }}원</b> —
        {{ d.unattributed.value.memberIds.map(nameOf).join(', ') }}의 공제 받는 사람이 정해지지 않았어요.
        <NuxtLink to="/family#tax" class="underline ml-1">가족 페이지에서 지정</NuxtLink>
      </div>
      <div v-if="d.unmappedPayments.value.length" class="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex items-center gap-2 flex-wrap">
        <span class="flex-1 min-w-[14rem]">
          공제 구분을 정해야 하는 결제수단 <b>{{ d.unmappedPayments.value.length }}개</b>
          ({{ won(d.unmappedPayments.value.reduce((n, p) => n + p.amount, 0)) }}원) — 간편결제는 계산에서 빠져 있고, 하이브리드 카드는 결제수단 구분대로 잠정 계산 중이에요.
          <span class="text-amber-700">{{ d.unmappedPayments.value.slice(0, 3).map((p) => p.pm).join(', ') }}{{ d.unmappedPayments.value.length > 3 ? ' 외' : '' }}</span>
        </span>
        <button type="button" class="px-2 py-1 rounded border border-amber-300 bg-white text-xs" @click="emit('view', 'rules')">구분 정하기</button>
      </div>
      <div v-if="d.reviewRows.value.length" class="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 flex items-center gap-2 flex-wrap">
        <span class="flex-1">자동 판정이 애매한 거래 <b>{{ d.reviewRows.value.length }}건</b> — 보험·충전·상품권 결제 등 상호만으로 판단하기 어려운 것</span>
        <button type="button" class="px-2 py-1 rounded border border-slate-300 bg-white text-xs" @click="emit('view', 'review')">확인하기</button>
      </div>
      <p class="text-[11px] text-slate-400 leading-relaxed">
        거래 데이터로 계산한 추정치입니다. 현금영수증·해외 사용·카드사 자료와 차이가 있을 수 있고, 환불로 짝지어진 결제는 결제·환불 모두 뺐어요(짝이 해를 넘겨도 결제한 해에서 빠짐).
        카드 실적 합계와는 지역화폐·공과금 등 때문에 다를 수 있습니다.
      </p>
    </template>
  </div>
</template>
