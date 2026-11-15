<script setup lang="ts">
// 카드 소득공제 — 맞벌이 몰아주기 비교 (설계 §4-7). 남은 기간 공용 지출을 누구 카드로 쓸지 경우별로 계산해 숫자만 보여 준다.
import { computed, ref, watch } from 'vue'
import { useCardDeduction, type EarnerSummary } from '~/composables/useCardDeduction'
import { compareDual, type DualEarner, type DualKey, type DualScenario } from '~/utils/dualDeduction'
import { formatGrouped } from '~/utils/format'
import { useTableSort } from '~/composables/useTableSort'

const d = useCardDeduction()

const won = (n: number) => formatGrouped(Math.round(n), true)
const man = (n: number) => `${Math.round(n / 10000).toLocaleString()}만`

// 비교할 두 사람 — 근로자가 셋 이상이면 고른다
const aId = ref<string | null>(null)
const bId = ref<string | null>(null)
watch(() => d.earners.value.map((e) => e.memberId).join(','), () => {
  const ids = d.earners.value.map((e) => e.memberId)
  if (!aId.value || !ids.includes(aId.value)) aId.value = ids[0] ?? null
  if (!bId.value || !ids.includes(bId.value) || bId.value === aId.value) bId.value = ids.find((id) => id !== aId.value) ?? null
}, { immediate: true })
const A = computed<EarnerSummary | null>(() => d.earners.value.find((e) => e.memberId === aId.value) ?? null)
const B = computed<EarnerSummary | null>(() => d.earners.value.find((e) => e.memberId === bId.value) ?? null)
function pickA(id: string) {
  if (id === bId.value) bId.value = aId.value
  aId.value = id
}
function pickB(id: string) {
  if (id === aId.value) aId.value = bId.value
  bId.value = id
}

// 입력 — 비워 두면 기본값(연말 예상과 같은 최근 월평균 · 남은 개월)
const defaultMonthly = computed(() => Math.round(((A.value?.monthlyAvg ?? 0) + (B.value?.monthlyAvg ?? 0)) / 10000))
const defaultMonths = computed(() => {
  const m = Math.max(A.value?.projection?.remainingMonths ?? 0, B.value?.projection?.remainingMonths ?? 0)
  return Math.round(m * 10) / 10
})
const monthlyMan = ref<number | null>(null)
const months = ref<number | null>(null)
const bucket = ref<'credit' | 'debit'>('credit')
watch(() => d.year.value, () => { monthlyMan.value = null; months.value = null })

const monthlyUsed = computed(() => (monthlyMan.value ?? defaultMonthly.value))
const monthsUsed = computed(() => (months.value ?? defaultMonths.value))
const shared = computed(() => Math.max(0, monthlyUsed.value) * 10000 * Math.max(0, monthsUsed.value))

function readNum(ev: Event, max: number): number | null {
  const raw = (ev.target as HTMLInputElement).value.trim()
  if (raw === '') return null
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : null
}

const toInput = (e: EarnerSummary): DualEarner => ({
  usage: e.rawUsage,
  salary: e.profile.salary ?? 0,
  childCount: e.profile.childCount,
  marginalRatePct: e.profile.marginalRatePct,
  cultureFallback: e.cultureFallback,
  transitFallback: e.transitFallback
})

const missingSalary = computed(() => [A.value, B.value].filter((e): e is EarnerSummary => !!e && !e.profile.salary))

const scenarios = computed<DualScenario[]>(() => {
  if (!A.value || !B.value || missingSalary.value.length) return []
  return compareDual(toInput(A.value), toInput(B.value), shared.value, bucket.value, d.rules.value)
})
const byKey = computed(() => Object.fromEntries(scenarios.value.map((s) => [s.key, s])) as Partial<Record<DualKey, DualScenario>>)

const LABEL = computed<Record<DualKey, string>>(() => ({
  current: '지금처럼 나누기',
  allA: `${A.value?.name ?? 'A'}에게 몰기`,
  allB: `${B.value?.name ?? 'B'}에게 몰기`,
  best: '가장 유리하게 나누기'
}))
const ORDER: DualKey[] = ['current', 'allA', 'allB', 'best']

// 표 — '가장 유리하게'가 양 끝과 같으면 따로 보이지 않는다
const tableRows = computed(() => {
  const best = byKey.value.best
  const dupBest = best && (best.toA === byKey.value.allA?.toA || best.toA === byKey.value.allB?.toA || best.toA === byKey.value.current?.toA)
  return scenarios.value.filter((s) => !(s.key === 'best' && dupBest)).map((s) => ({ s, i: ORDER.indexOf(s.key) }))
})
type TRow = { s: DualScenario; i: number }
const sorter = useTableSort(
  () => tableRows.value,
  {
    case: (r: TRow) => r.i,
    toA: (r: TRow) => r.s.toA,
    dedA: (r: TRow) => r.s.results[0].deduction,
    dedB: (r: TRow) => r.s.results[1].deduction,
    total: (r: TRow) => r.s.total
  },
  { key: 'case', dir: 'asc' }
)
const maxTotal = computed(() => Math.max(0, ...scenarios.value.map((s) => s.total)))

/** 결론 한 줄 — 설계 §4-7 "이 가정에서는 ○○ 명의로 결제할 때 절세액 합이 약 ○만 원 많습니다" */
const verdict = computed<string>(() => {
  const k = byKey.value
  if (!k.current || !k.allA || !k.allB || !k.best || !A.value || !B.value) return ''
  if (shared.value <= 0) return '남은 공용 지출을 입력하면 경우별 절세액을 비교합니다.'
  const best = k.best
  const gain = best.total - k.current.total
  if (best.total === k.allA.total && best.total === k.allB.total && best.total === k.current.total) return '이 가정에서는 누구 카드로 결제해도 절세액 합이 같습니다.'
  if (gain < 10_000) return '이 가정에서는 지금처럼 나눠 써도 절세액 합 차이가 1만 원이 안 됩니다.'
  if (best.toA === shared.value) return `이 가정에서는 ${A.value.name} 명의로 결제할 때 절세액 합이 지금처럼 나눌 때보다 약 ${gainText(gain)} 많습니다.`
  if (best.toA === 0) return `이 가정에서는 ${B.value.name} 명의로 결제할 때 절세액 합이 지금처럼 나눌 때보다 약 ${gainText(gain)} 많습니다.`
  return `이 가정에서는 ${A.value.name} 약 ${man(best.toA)} 원 · ${B.value.name} 약 ${man(best.toB)} 원으로 나눠 결제할 때 절세액 합이 가장 크고, 지금처럼 나눌 때보다 약 ${gainText(gain)} 많습니다.`
})

/** 차이 금액 — 10만 원 미만은 원 단위까지 (만 원 반올림이면 2만·3만처럼 뭉개진다) */
const gainText = (n: number) => (n >= 100_000 ? `${man(n)} 원` : `${won(n)}원`)

const statusText = (s: DualScenario, i: 0 | 1) => {
  const r = s.results[i]
  if (r.status === 'belowThreshold') return `공제 기준금액까지 ${man(r.remainingToThreshold)}`
  if (r.status === 'baseRoom') return '기본한도 여유'
  if (r.status === 'extraRoom') return '기본한도 도달'
  if (r.status === 'full') return '한도 모두 도달'
  return ''
}
</script>

<template>
  <div class="space-y-3">
    <div v-if="d.earners.value.length < 2" class="rounded-lg bg-slate-50 px-4 py-6 text-center text-sm text-slate-600">
      근로소득자가 두 명 이상일 때 비교할 수 있어요. 지금은 {{ d.earners.value.length }}명입니다.
      <div class="mt-2"><NuxtLink to="/family#tax" class="text-blue-600 hover:underline text-xs">가족 페이지에서 지정하기 →</NuxtLink></div>
    </div>

    <template v-else>
      <p class="text-xs text-slate-500">
        지금까지 사용액은 그대로 두고, 앞으로 남은 기간에 둘이 함께 쓸 지출을 누구 카드로 결제할지에 따라 공제액과 절세액이 어떻게 달라지는지 계산합니다.
      </p>

      <!-- 비교 대상 (근로자 셋 이상) -->
      <div v-if="d.earners.value.length > 2" class="flex flex-wrap gap-3 text-xs">
        <label class="flex items-center gap-1.5">A
          <select :value="aId" class="rounded-md border-slate-300 text-xs py-1" @change="pickA(($event.target as HTMLSelectElement).value)">
            <option v-for="e in d.earners.value" :key="e.memberId" :value="e.memberId">{{ e.name }}</option>
          </select>
        </label>
        <label class="flex items-center gap-1.5">B
          <select :value="bId" class="rounded-md border-slate-300 text-xs py-1" @change="pickB(($event.target as HTMLSelectElement).value)">
            <option v-for="e in d.earners.value" :key="e.memberId" :value="e.memberId">{{ e.name }}</option>
          </select>
        </label>
      </div>

      <!-- 입력 -->
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
        <label class="rounded-lg border border-slate-200 p-3 block">
          <span class="text-slate-500">공용 지출 (월)</span>
          <span class="mt-1 flex items-center gap-1">
            <input
              type="number" min="0" step="10" inputmode="numeric"
              class="w-full rounded-md border-slate-300 text-sm py-1 tabular-nums"
              :value="monthlyMan ?? ''" :placeholder="String(defaultMonthly)"
              aria-label="월 공용 지출(만 원)"
              @input="monthlyMan = readNum($event, 100000)"
            >
            <span class="shrink-0 text-slate-600">만 원</span>
          </span>
          <span class="mt-1 block text-[11px] text-slate-400">비우면 두 사람 최근 월평균 합 {{ defaultMonthly.toLocaleString() }}만 원</span>
        </label>
        <label class="rounded-lg border border-slate-200 p-3 block">
          <span class="text-slate-500">남은 기간</span>
          <span class="mt-1 flex items-center gap-1">
            <input
              type="number" min="0" max="12" step="0.5" inputmode="decimal"
              class="w-full rounded-md border-slate-300 text-sm py-1 tabular-nums"
              :value="months ?? ''" :placeholder="String(defaultMonths)"
              aria-label="남은 기간(개월)"
              @input="months = readNum($event, 12)"
            >
            <span class="shrink-0 text-slate-600">개월</span>
          </span>
          <span class="mt-1 block text-[11px] text-slate-400">비우면 연말까지 {{ defaultMonths }}개월</span>
        </label>
        <div class="rounded-lg border border-slate-200 p-3">
          <span class="text-slate-500">결제수단</span>
          <div class="mt-1 x-seg" role="radiogroup" aria-label="공용 지출 결제수단">
            <button type="button" role="radio" :aria-checked="bucket === 'credit'" :class="{ on: bucket === 'credit' }" @click="bucket = 'credit'">신용카드 {{ Math.round(d.rules.value.rates.credit * 100) }}%</button>
            <button type="button" role="radio" :aria-checked="bucket === 'debit'" :class="{ on: bucket === 'debit' }" @click="bucket = 'debit'">체크카드 {{ Math.round(d.rules.value.rates.debit * 100) }}%</button>
          </div>
          <span class="mt-1 block text-[11px] text-slate-400">합계 {{ man(shared) }} 원</span>
        </div>
      </div>

      <div v-if="missingSalary.length" class="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
        {{ missingSalary.map((e) => e.name).join(', ') }}의 총급여가 없어 비교할 수 없어요.
        <NuxtLink to="/family#tax" class="ml-1 underline">가족 페이지에서 입력</NuxtLink>
      </div>

      <template v-else-if="scenarios.length && A && B">
        <div class="rounded-lg border border-blue-100 bg-blue-50 px-3 py-2.5 text-sm text-blue-900">{{ verdict }}</div>

        <div class="overflow-x-auto">
          <table class="w-full text-xs min-w-[560px]">
            <thead>
              <tr class="text-slate-500 border-b border-slate-200">
                <SortTh :sorter="sorter" k="case" label="경우" class="py-1.5" />
                <SortTh :sorter="sorter" k="toA" :label="`${A.name} 몫`" align="right" class="py-1.5" />
                <SortTh :sorter="sorter" k="dedA" :label="`${A.name} 공제`" align="right" class="py-1.5" />
                <SortTh :sorter="sorter" k="dedB" :label="`${B.name} 공제`" align="right" class="py-1.5" />
                <SortTh :sorter="sorter" k="total" label="절세액 합" align="right" class="py-1.5" />
              </tr>
            </thead>
            <tbody>
              <tr v-for="{ s } in sorter.sorted.value" :key="s.key" class="border-b border-slate-100 align-top" :class="s.total === maxTotal && shared > 0 ? 'bg-emerald-50/60' : ''">
                <td class="py-1.5 pr-2">
                  <div class="font-medium text-slate-800">{{ LABEL[s.key] }}</div>
                  <div v-if="s.key === 'current'" class="text-[11px] text-slate-400">지금까지 사용액 비율대로</div>
                </td>
                <td class="py-1.5 text-right tabular-nums">
                  <div>{{ man(s.toA) }}</div>
                  <div class="text-[11px] text-slate-400">{{ B.name }} {{ man(s.toB) }}</div>
                </td>
                <td class="py-1.5 text-right tabular-nums">
                  <div>{{ won(s.results[0].deduction) }}</div>
                  <div class="text-[11px] text-slate-400">{{ statusText(s, 0) }} · 절세 {{ won(s.savings[0]) }}</div>
                </td>
                <td class="py-1.5 text-right tabular-nums">
                  <div>{{ won(s.results[1].deduction) }}</div>
                  <div class="text-[11px] text-slate-400">{{ statusText(s, 1) }} · 절세 {{ won(s.savings[1]) }}</div>
                </td>
                <td class="py-1.5 text-right tabular-nums font-semibold" :class="s.total === maxTotal && shared > 0 ? 'text-emerald-700' : 'text-slate-800'">
                  {{ won(s.total) }}
                  <div v-if="byKey.current && s.key !== 'current'" class="text-[11px] font-normal" :class="s.total - byKey.current.total > 0 ? 'text-emerald-600' : s.total - byKey.current.total < 0 ? 'text-rose-500' : 'text-slate-400'">
                    지금 대비 {{ s.total - byKey.current.total > 0 ? '+' : '' }}{{ won(s.total - byKey.current.total) }}
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <ul class="text-[11px] text-slate-500 space-y-0.5 list-disc pl-4">
          <li>
            지금까지 사용액: {{ A.name }} {{ man(A.actual.totalUsage) }} 원(공제 기준금액 {{ man(A.actual.threshold) }}, 세율 {{ A.profile.marginalRatePct }}%) ·
            {{ B.name }} {{ man(B.actual.totalUsage) }} 원(공제 기준금액 {{ man(B.actual.threshold) }}, 세율 {{ B.profile.marginalRatePct }}%)
          </li>
          <li>각자 따로 쓰는 지출이 더 있다면 그만큼 공제 기준금액·한도가 먼저 차므로 결과가 달라질 수 있어요. 공용 지출 칸에는 둘 중 누구 카드로든 쓸 수 있는 지출만 넣어 주세요.</li>
          <li>절세액은 공제액 × 세율(가족 페이지에서 입력, 지방세 포함)로 낸 대략적인 값이에요. 결정세액이 적으면 실제 절세액은 더 작아요.</li>
          <li>배우자 카드로 쓴 금액은 맞벌이면 그 배우자 본인 공제로만 들어가요(조특법 시행령 제121조의2 제3항).</li>
        </ul>
      </template>
    </template>
  </div>
</template>
