<script setup lang="ts">
// 지출 목표 · 추이 — 월 목표 하나로 분기·반기·연 목표를 만들고, 목표 대비 진행과 기간별 추이를 본다.
// 지출 합계는 대시보드 KPI와 같은 규칙으로 집계한다 (지출제외·환불 상계·이체·저축 제외).
import { computed, reactive, ref } from 'vue'
import { useSpendingGoals } from '~/composables/useSpendingGoals'
import { useTaxonomies } from '~/composables/useTaxonomies'
import { formatKRW, formatKoreanAmount } from '~/utils/format'
import {
  GOAL_MONTHS,
  categoryBudgetRows,
  currentPeriod,
  normalizeCategoryBudgets,
  periodStatus,
  recentCategoryAverages,
  startOfDay,
  targetFor,
  type GoalUnit,
  type SpendingGoals
} from '~/utils/spendingGoals'

useHead({ title: '지출 목표/추이 · 가계부' })

const { spendTxs, dayMap, baselineDayMap, hasOneOff, firstYear, hasData, savedGoals, saveGoals } = useSpendingGoals()
const tax = useTaxonomies()
const today = startOfDay(new Date())
// 추이 차트를 일회성 지출을 뺀 '정상 기준선'으로 볼지 (목표 진행 카드는 항상 실제 지출)
const trendBaseline = ref(false)

type OvUnit = 'quarter' | 'half' | 'year'
const OV_ROWS: { unit: OvUnit; name: string }[] = [
  { unit: 'quarter', name: '분기 (월 × 3)' },
  { unit: 'half', name: '반기 (월 × 6)' },
  { unit: 'year', name: '연 (월 × 12)' }
]

// ── 설정 초안 (저장 전까지는 화면 미리보기에만 쓰인다) ──
const draft = reactive({
  monthly: '' as number | '',
  manual: { quarter: false, half: false, year: false } as Record<OvUnit, boolean>,
  value: { quarter: '', half: '', year: '' } as Record<OvUnit, number | ''>,
  categories: {} as Record<string, number | ''>
})

function loadDraft(g: SpendingGoals) {
  draft.monthly = g.monthly > 0 ? g.monthly : ''
  draft.categories = { ...(g.categories ?? {}) }
  for (const { unit } of OV_ROWS) {
    const v = g.overrides[unit]
    draft.manual[unit] = v != null && v > 0
    draft.value[unit] = v != null && v > 0 ? v : ''
  }
}
loadDraft(savedGoals())

const effective = computed<SpendingGoals>(() => {
  const m = Number(draft.monthly) || 0
  const ov = (u: OvUnit) => (draft.manual[u] && Number(draft.value[u]) > 0 ? Number(draft.value[u]) : null)
  return {
    monthly: m > 0 ? m : 0,
    overrides: { quarter: ov('quarter'), half: ov('half'), year: ov('year') },
    categories: normalizeCategoryBudgets(draft.categories)
  }
})

const dirty = computed(() => JSON.stringify(effective.value) !== JSON.stringify(savedGoals()))
const monthlyKorean = computed(() => (Number(draft.monthly) > 0 ? formatKoreanAmount(Number(draft.monthly)) : ''))
const MONTHLY_CHIPS = [1500000, 2000000, 2500000, 3000000]

function toggleManual(u: OvUnit) {
  // 체크하는 순간 현재 자동값을 입력칸에 채워 두면 "조금만 고치기"가 쉽다
  if (draft.manual[u] && draft.value[u] === '') draft.value[u] = Math.round((Number(draft.monthly) || 0) * GOAL_MONTHS[u]) || ''
}
function resetOverrides() {
  for (const { unit } of OV_ROWS) { draft.manual[unit] = false; draft.value[unit] = '' }
  flash('ok', '분기·반기·연 목표를 자동값으로 되돌렸습니다 (저장 전)')
}

const toast = ref<{ kind: 'ok' | 'err'; text: string } | null>(null)
let toastTimer: number | undefined
function flash(kind: 'ok' | 'err', text: string) {
  toast.value = { kind, text }
  if (toastTimer) window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => (toast.value = null), 3000) as unknown as number
}
function onSave() {
  if (saveGoals(effective.value)) flash('ok', '지출 목표를 저장했습니다')
  else flash('err', '저장에 실패했습니다 (브라우저 저장 공간을 확인하세요)')
}

// ── 진행 카드 ──
const CARD_DEFS: { unit: GoalUnit; name: string }[] = [
  { unit: 'month', name: '이번 달' },
  { unit: 'quarter', name: '이번 분기' },
  { unit: 'half', name: '이번 반기' },
  { unit: 'year', name: '올해' }
]
const won = (n: number) => formatKRW(Math.round(n))
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${formatKRW(Math.abs(Math.round(n)))}`

const cards = computed(() =>
  CARD_DEFS.map(({ unit, name }) => {
    const p = currentPeriod(unit, dayMap.value, today)
    const target = targetFor(effective.value, unit)
    const st = periodStatus(p, target)
    const pct = target ? p.total / target : 0
    const left = p.days - p.elapsed
    const remain = target - p.total
    const perDay = Math.max(0, remain) / Math.max(1, left)
    let msg = ''
    if (target) {
      if (st === 'over') msg = `▲ 목표 초과 ${signed(p.total - target)}`
      else if (st === 'warn') msg = `▲ 페이스 초과 ${signed(p.total - target * p.ratio)} · 남은 ${left}일, 하루 ${won(perDay)} 이하`
      else msg = `✓ 페이스 여유 ${won(target * p.ratio - p.total)} · 남은 ${left}일, 하루 ${won(perDay)} 사용 가능`
    }
    return { unit, name, p, target, st, pct, msg, pace: target * p.ratio }
  })
)
// ── 카테고리별 월 예산 ──
const avgByCat = computed(() => recentCategoryAverages(spendTxs.value, today))
const budgetProgress = computed(() => {
  const rows = categoryBudgetRows(spendTxs.value, effective.value.categories ?? {}, today.getFullYear(), today.getMonth() + 1, today)
  return new Map(rows.map((r) => [r.category, r]))
})
const showAllCats = ref(false)
/** 편집 목록 — 예산이 있거나 최근 3개월에 쓴 카테고리 (전체 보기면 지출 카테고리 전부). 평균이 큰 순 */
const catRows = computed(() => {
  const budgets = effective.value.categories ?? {}
  const names = new Set<string>(tax.visibleExpenseCategoryNames.value)
  for (const k of Object.keys(budgets)) names.add(k) // 숨겼거나 지운 카테고리에 남은 예산도 보이게
  return [...names]
    .map((name) => ({ name, avg: avgByCat.value.get(name) ?? 0, budget: budgets[name] ?? 0, prog: budgetProgress.value.get(name) ?? null }))
    .filter((r) => showAllCats.value || r.budget > 0 || r.avg > 0)
    .sort((a, b) => (b.budget > 0 ? 1 : 0) - (a.budget > 0 ? 1 : 0) || b.avg - a.avg || a.name.localeCompare(b.name))
})
const budgetSum = computed(() => Object.values(effective.value.categories ?? {}).reduce((s, v) => s + v, 0))
function fillFromAverage(name: string) {
  const a = avgByCat.value.get(name) ?? 0
  if (a > 0) draft.categories[name] = Math.ceil(a / 10000) * 10000
}
function clearBudget(name: string) { draft.categories[name] = '' }

const stClass = { over: 'text-rose-700', warn: 'text-amber-700', prog: 'text-emerald-700', ok: 'text-emerald-700', none: 'text-slate-400' } as const
const barClass = { over: 'bg-rose-600', warn: 'bg-amber-400', prog: 'bg-brand-600', ok: 'bg-brand-600', none: 'bg-brand-600' } as const
</script>

<template>
  <div class="page-shell section-gap">
    <div class="flex items-center justify-between flex-wrap gap-3">
      <h2 class="text-2xl font-bold text-slate-900">지출 목표/추이</h2>
      <nav class="text-xs text-slate-400 flex items-center gap-1.5">
        <NuxtLink to="/" class="hover:text-slate-700">홈</NuxtLink>
        <span>›</span>
        <span class="text-slate-700 font-medium">지출 목표/추이</span>
      </nav>
    </div>

    <transition name="toast-drop">
      <div
        v-if="toast"
        :class="[
          'fixed top-6 inset-x-0 mx-auto w-fit text-center z-50 px-4 py-2 rounded-lg shadow text-sm whitespace-pre-line max-w-sm leading-relaxed',
          toast.kind === 'ok' ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
        ]"
        role="status"
      >{{ toast.text }}</div>
    </transition>

    <p class="text-sm text-slate-500">
      전체 지출 합계 기준입니다. 지출제외 카테고리·환불 상계·이체·저축은 대시보드 KPI와 같은 규칙으로 이미 빠집니다.
      가족 멤버 선택과 숨김 카테고리는 따르지만, 대시보드의 기간·카테고리·결제수단 필터는 적용되지 않습니다.
    </p>

    <!-- ① 목표 설정 -->
    <section class="card" aria-labelledby="goal-set">
      <div class="flex items-start justify-between flex-wrap gap-2">
        <div>
          <h3 id="goal-set" class="font-semibold text-slate-900">지출 목표 설정</h3>
          <p class="text-xs text-slate-500 mt-0.5">월 목표만 입력하면 분기·반기·연 목표는 자동 계산됩니다. 필요한 기간만 직접 덮어쓸 수 있습니다.</p>
        </div>
        <span v-if="dirty" class="text-xs font-semibold text-amber-700 bg-amber-50 rounded-full px-2.5 py-1">저장되지 않은 변경</span>
      </div>

      <div class="mt-4 grid gap-6 md:grid-cols-2">
        <div>
          <label for="goal-monthly" class="block text-sm font-semibold text-slate-700">월 목표 지출</label>
          <div class="mt-1.5 flex items-center rounded-lg border border-slate-200 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100">
            <input
              id="goal-monthly"
              v-model.number="draft.monthly"
              type="number" min="0" step="10000" inputmode="numeric"
              class="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-right text-lg font-bold tabular-nums outline-none"
              placeholder="0"
            />
            <span class="pr-3 text-slate-500">원</span>
          </div>
          <p class="mt-1 min-h-[1.25rem] text-right text-xs text-slate-500" aria-live="polite">{{ monthlyKorean }}</p>
          <div class="mt-2 flex flex-wrap gap-1.5">
            <button
              v-for="v in MONTHLY_CHIPS"
              :key="v"
              type="button"
              class="rounded-full border border-slate-200 px-3 py-1 text-xs text-slate-600 hover:border-brand-500 hover:text-brand-700"
              @click="draft.monthly = v"
            >{{ v / 10000 }}만원</button>
          </div>
          <p class="mt-3 text-xs text-slate-400">비우거나 0이면 목표 미설정 — 카드와 차트에서 목표 표시가 사라집니다.</p>
        </div>

        <div>
          <table class="w-full text-sm tabular-nums">
            <thead>
              <tr class="text-xs text-slate-500">
                <th class="py-2 text-left font-semibold">기간</th>
                <th class="py-2 text-right font-semibold">목표</th>
                <th class="py-2 text-right font-semibold">직접 입력</th>
              </tr>
            </thead>
            <tbody>
              <tr class="border-t border-slate-100">
                <td class="py-2">월</td>
                <td class="py-2 text-right">{{ effective.monthly ? won(effective.monthly) : '–' }}</td>
                <td class="py-2 text-right text-slate-400">기준값</td>
              </tr>
              <tr v-for="r in OV_ROWS" :key="r.unit" class="border-t border-slate-100">
                <td class="py-2">{{ r.name }}</td>
                <td class="py-2 text-right">{{ targetFor(effective, r.unit) ? won(targetFor(effective, r.unit)) : '–' }}</td>
                <td class="py-2 text-right whitespace-nowrap">
                  <input
                    v-model="draft.manual[r.unit]"
                    type="checkbox"
                    :aria-label="`${r.name} 직접 입력`"
                    @change="toggleManual(r.unit)"
                  />
                  <input
                    v-model.number="draft.value[r.unit]"
                    type="number" min="0" step="100000"
                    :disabled="!draft.manual[r.unit]"
                    :aria-label="`${r.name} 목표 금액`"
                    class="ml-1.5 w-28 rounded-md border border-slate-200 px-2 py-1 text-right disabled:bg-slate-100 disabled:text-slate-400"
                  />
                </td>
              </tr>
            </tbody>
          </table>
          <div class="mt-3 flex justify-end gap-2">
            <button type="button" class="btn-secondary" @click="resetOverrides">자동값으로 되돌리기</button>
            <button type="button" class="btn-primary" :disabled="!dirty" @click="onSave">저장</button>
          </div>
        </div>
      </div>
    </section>

    <!-- ② 목표 대비 지출 -->
    <section class="card" aria-labelledby="goal-prog">
      <h3 id="goal-prog" class="font-semibold text-slate-900">목표 대비 지출</h3>
      <p class="text-xs text-slate-500 mt-0.5">검은 눈금은 오늘 기준 <b>페이스</b>(경과 기간 비율만큼 쓴 금액)입니다. 눈금보다 오른쪽이면 앞서 쓰고 있다는 뜻입니다.</p>
      <div class="mt-4 grid gap-3 grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
        <div v-for="c in cards" :key="c.unit" class="rounded-xl border border-slate-200 p-4">
          <div class="flex justify-between text-xs font-bold text-slate-600">
            <span>{{ c.name }}</span>
            <span>{{ c.target ? Math.round(c.pct * 100) + '%' : '' }}</span>
          </div>
          <div class="mt-1 text-xl font-extrabold tabular-nums text-slate-900">{{ won(c.p.total) }}</div>
          <div class="text-xs text-slate-500 tabular-nums">{{ c.target ? `목표 ${won(c.target)}` : '목표 미설정' }}</div>
          <template v-if="c.target">
            <div class="relative mt-3 mb-1.5 h-2.5 rounded-full bg-slate-100">
              <div :class="['absolute inset-y-0 left-0 rounded-full', barClass[c.st]]" :style="{ width: Math.min(100, c.pct * 100) + '%' }" />
              <div
                class="absolute -top-1 -bottom-1 w-0.5 rounded bg-slate-900"
                :style="{ left: `calc(${c.p.ratio * 100}% - 1px)` }"
                :title="`페이스 ${won(c.pace)}`"
              />
            </div>
            <div class="flex justify-between text-[11px] text-slate-400 tabular-nums">
              <span>경과 {{ c.p.elapsed }}/{{ c.p.days }}일</span>
              <span>페이스 {{ won(c.pace) }}</span>
            </div>
            <p :class="['mt-2 text-xs font-semibold', stClass[c.st]]">{{ c.msg }}</p>
          </template>
          <p v-else class="mt-3 text-xs text-slate-400">위에서 월 목표를 입력하세요</p>
        </div>
      </div>
    </section>

    <!-- ③ 카테고리별 월 예산 -->
    <section class="card" aria-labelledby="cat-budget">
      <div class="flex items-start justify-between flex-wrap gap-2">
        <div>
          <h3 id="cat-budget" class="font-semibold text-slate-900">카테고리별 월 예산 <span class="text-xs font-medium text-slate-400">· {{ today.getMonth() + 1 }}월 진행</span></h3>
          <p class="text-xs text-slate-500 mt-0.5">전체 월 목표와 별개로 카테고리마다 한도를 정합니다. 평균은 최근 3개월(이번 달 제외), 일회성 지출을 뺀 값입니다.</p>
        </div>
        <div class="flex items-center gap-3 text-xs">
          <span v-if="budgetSum" class="text-slate-500 tabular-nums">예산 합계 {{ won(budgetSum) }}<template v-if="effective.monthly"> · 월 목표의 {{ Math.round((budgetSum / effective.monthly) * 100) }}%</template></span>
          <label class="inline-flex items-center gap-1.5 text-slate-600"><input v-model="showAllCats" type="checkbox" /> 모든 지출 카테고리</label>
        </div>
      </div>
      <div v-if="catRows.length === 0" class="mt-4 text-sm text-slate-400">최근 3개월 지출이 있는 카테고리가 없습니다. '모든 지출 카테고리'를 켜면 직접 정할 수 있습니다.</div>
      <div v-else class="mt-3 overflow-x-auto">
        <table class="w-full text-sm tabular-nums min-w-[36rem]">
          <thead>
            <tr class="text-xs text-slate-500">
              <th class="py-2 text-left font-semibold">카테고리</th>
              <th class="py-2 text-right font-semibold">3개월 평균</th>
              <th class="py-2 text-right font-semibold">월 예산</th>
              <th class="py-2 pl-4 text-left font-semibold w-[40%]">이번 달</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in catRows" :key="r.name" class="border-t border-slate-100">
              <td class="py-2 font-semibold text-slate-800">{{ r.name }}</td>
              <td class="py-2 text-right text-slate-500">
                <button v-if="r.avg > 0" type="button" class="hover:text-brand-700 hover:underline" :title="`평균값으로 예산 채우기`" @click="fillFromAverage(r.name)">{{ won(r.avg) }}</button>
                <span v-else>–</span>
              </td>
              <td class="py-2 text-right whitespace-nowrap">
                <input
                  v-model.number="draft.categories[r.name]"
                  type="number" min="0" step="10000" inputmode="numeric"
                  :aria-label="`${r.name} 월 예산`"
                  class="w-28 rounded-md border border-slate-200 px-2 py-1 text-right"
                  placeholder="미설정"
                />
                <button v-if="r.budget" type="button" class="ml-1 text-slate-300 hover:text-rose-600" :aria-label="`${r.name} 예산 지우기`" @click="clearBudget(r.name)">✕</button>
              </td>
              <td class="py-2 pl-4">
                <template v-if="r.prog">
                  <div class="relative h-2 rounded-full bg-slate-100">
                    <div :class="['absolute inset-y-0 left-0 rounded-full', barClass[r.prog.status]]" :style="{ width: Math.min(100, r.prog.pct * 100) + '%' }" />
                    <div class="absolute -top-1 -bottom-1 w-0.5 rounded bg-slate-900" :style="{ left: `calc(${(r.prog.pace / r.prog.target) * 100}% - 1px)` }" :title="`페이스 ${won(r.prog.pace)}`" />
                  </div>
                  <div class="mt-1 flex justify-between text-[11px]">
                    <span :class="['font-semibold', stClass[r.prog.status]]">{{ Math.round(r.prog.pct * 100) }}% · {{ won(r.prog.used) }}</span>
                    <span :class="r.prog.remaining < 0 ? 'text-rose-600 font-semibold' : 'text-slate-400'">{{ r.prog.remaining < 0 ? `${won(-r.prog.remaining)} 초과` : `${won(r.prog.remaining)} 남음` }}</span>
                  </div>
                </template>
                <span v-else class="text-xs text-slate-300">예산을 입력하면 진행률이 보입니다</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="mt-3 flex justify-end">
        <button type="button" class="btn-primary" :disabled="!dirty" @click="onSave">저장</button>
      </div>
    </section>

    <!-- ④ 지출 추이 -->
    <label v-if="hasOneOff" class="inline-flex items-center gap-2 text-sm font-semibold text-slate-700 -mb-2">
      <input v-model="trendBaseline" type="checkbox" />
      추이를 일회성 지출을 뺀 정상 기준선으로 보기
      <span class="text-xs font-normal text-slate-400">목표 진행 카드는 항상 실제 지출 기준입니다</span>
    </label>
    <ChartsSpendingTrendChart :goals="effective" :day-map="trendBaseline ? baselineDayMap : dayMap" :first-year="firstYear" :today="today" />

    <p v-if="!hasData" class="text-xs text-slate-400">대시보드에서 엑셀을 업로드하면 실제 지출이 카드와 차트에 반영됩니다.</p>
  </div>
</template>
