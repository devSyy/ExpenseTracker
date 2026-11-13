<script setup lang="ts">
// 시뮬레이션 탭(?tab=price) — ① 주택 가격 시뮬레이션(§4-6) ② 미래 자산 시뮬레이션(§4-7, 핵심).
// 값은 등록 데이터로 미리 채우고, 고친 값은 '원래 값으로'로 되돌릴 수 있다.
// 시나리오 상승률·구간·매도비용률은 저장(다음에도 같은 가정), 나머지 입력은 이 화면에서만 쓴다.
// 모든 결과는 예상치 — 결과 위에 가정 칩을 항상 보여 준다.
import { computed, reactive, ref, watch } from 'vue'
import { formatEokMan, todayYmd } from '~/utils/format'
import { useHousing } from '~/composables/useHousing'
import { useLoans } from '~/composables/useLoans'
import type { PriceSegment } from '~/utils/housingData'
import {
  MAX_SIM_YEARS, PRICE_PERIODS, SCENARIO_KEYS, SCENARIO_LABEL, isExtremeRate, houseLoanPaths, pastHoldingCost, priceAfterMonths,
  priceTable, recentHoldingCost, scenarioPath, segmentsError, simulateFuture, type ScenarioKey
} from '~/utils/housingSim'
import type { ChartSeries } from './SimLineChart.vue'

const housing = useHousing()
const loans = useLoans()
const today = todayYmd()
const route = useRoute()
const router = useRouter()

// ── 주택 선택: 시뮬레이션은 한 채씩(E-20). 매도 완료 주택은 제외 ──
const summaries = computed(() => housing.summaries.value.filter((s) => !s.house.soldAt))
const houseId = computed(() => {
  const v = route.query.house
  const id = Array.isArray(v) ? v[0] : v
  return id && summaries.value.some((s) => s.house.id === id) ? id : summaries.value[0]?.house.id ?? null
})
const summary = computed(() => summaries.value.find((s) => s.house.id === houseId.value) ?? null)
function pickHouse(id: string) { router.replace({ query: { ...route.query, house: id } }) }

const scenarios = computed(() => housing.state.value.scenarios)
const assumptions = computed(() => housing.state.value.assumptions)

// ── 입력(덮어쓰기 가능) ──
const over = reactive({
  price0: null as number | null,
  years: null as number | null,
  extraMonthly: null as number | null,
  extraLoanId: '' as string,
  tax: null as number | null,
  holdingYear: undefined as number | null | undefined,
  sellCostAmount: null as number | null
})
function resetInputs() {
  Object.assign(over, { price0: null, years: null, extraMonthly: null, extraLoanId: '', tax: null, holdingYear: undefined, sellCostAmount: null })
}
watch(houseId, resetInputs)
const scenario = ref<ScenarioKey>('neutral')

const defaults = computed(() => {
  const s = summary.value
  if (!s) return null
  return {
    price0: s.current.price,
    years: s.house.holdYears ?? 10,
    holdingYear: recentHoldingCost(housing.state.value, s.house.id, today)
  }
})
const price0 = computed(() => over.price0 ?? defaults.value?.price0 ?? 0)
const years = computed(() => over.years ?? defaults.value?.years ?? 10)
const holdingYear = computed(() => (over.holdingYear !== undefined ? over.holdingYear : defaults.value?.holdingYear ?? null))
const edited = computed(() => over.price0 !== null || over.years !== null || !!over.extraMonthly || over.tax !== null || over.holdingYear !== undefined || over.sellCostAmount !== null)

// ── 연결 대출 ──
const houseLoans = computed(() => loans.state.value.loans.filter((l) => l.houseId && l.houseId === houseId.value && l.status !== '만기' && l.balance > 0))
/** 추가 상환 대상: 지정이 없으면 금리가 가장 높은 대출 */
const extraTarget = computed(() => houseLoans.value.find((l) => l.id === over.extraLoanId) ?? [...houseLoans.value].sort((a, b) => b.rate - a.rate)[0] ?? null)
// 만기 처리된(대환 전) 대출도 넣는다 — 지난 이자가 실질 손익에 들어가야 한다
const paths = computed(() => houseId.value ? houseLoanPaths(loans.state.value.loans, houseId.value, housing.state.value, loans.state.value.baseDate, today, assumptions.value,
  extraTarget.value && over.extraMonthly ? { loanId: extraTarget.value.id, amount: over.extraMonthly } : null) : [])
const pathErrors = computed(() => paths.value.filter((p) => p.error && p.loan.status !== '만기').map((p) => `${p.loan.product || p.loan.institution}: ${p.error}`))
const pathNotes = computed(() => [...new Set(paths.value.flatMap((p) => p.notes))])

// ── 시세 시뮬레이션 ──
const table = computed(() => priceTable(price0.value, scenarios.value))
const SC_COLOR: Record<ScenarioKey, string> = { drop: '#e11d48', conservative: '#d97706', neutral: '#1a5eeb', optimistic: '#0f766e', custom: '#7c3aed' }
const scenarioChartYears = 20
const scenarioChart = computed(() => {
  const xs = Array.from({ length: scenarioChartYears + 1 }, (_, y) => y)
  return {
    labels: xs.map((y) => (y === 0 ? '오늘' : `${y}년`)),
    series: SCENARIO_KEYS.map<ChartSeries>((k) => ({
      key: k, label: SCENARIO_LABEL[k], color: SC_COLOR[k], dashed: true, width: k === scenario.value ? 3 : 1.5,
      values: xs.map((y) => priceAfterMonths(price0.value, y * 12, scenarioPath(scenarios.value, k)))
    }))
  }
})
const extremeKeys = computed(() => SCENARIO_KEYS.filter((k) => isExtremeRate(scenarios.value[k]) || (k === 'custom' && scenarios.value.segments.some((s) => isExtremeRate(s.rate)))))

function setRate(k: ScenarioKey, v: unknown) {
  const n = Number(v)
  if (v === '' || !Number.isFinite(n) || n < -50 || n > 50) return
  housing.setScenarios({ [k]: n })
}

// 구간별 상승률 (직접 입력 시나리오)
const segDraft = ref<PriceSegment[]>([])
watch(() => scenarios.value.segments, (s) => { segDraft.value = s.map((x) => ({ ...x })) }, { immediate: true })
const segErr = computed(() => segmentsError(segDraft.value))
const filled = computed(() => scenarioPath(scenarios.value, 'custom').filledYears(years.value))
function addSegment() {
  const last = segDraft.value[segDraft.value.length - 1]
  const from = last ? Math.min(40, last.to + 1) : 1
  segDraft.value = [...segDraft.value, { from, to: Math.min(40, from + 2), rate: scenarios.value.custom }]
}
function removeSegment(i: number) {
  segDraft.value = segDraft.value.filter((_, j) => j !== i)
  if (!segmentsError(segDraft.value)) housing.setScenarios({ segments: segDraft.value })
}
function commitSegments() {
  const clean = segDraft.value.map((s) => ({ from: Math.floor(Number(s.from)), to: Math.floor(Number(s.to)), rate: Number(s.rate) }))
  segDraft.value = clean
  if (!segmentsError(clean)) housing.setScenarios({ segments: clean })
}

// ── 미래 자산 시뮬레이션 ──
const simInput = (key: ScenarioKey) => ({
  price0: price0.value,
  path: scenarioPath(scenarios.value, key),
  years: years.value,
  sellCostPct: assumptions.value.sellCostPct,
  sellCostAmount: over.sellCostAmount,
  capitalGainsTax: over.tax,
  holdingCostYear: holdingYear.value,
  pastHoldingCost: summary.value ? pastHoldingCost(housing.state.value, summary.value.house.id, today) : 0,
  acqTotal: summary.value?.acq.total ?? 0
})
const result = computed(() => (summary.value ? simulateFuture(paths.value, simInput(scenario.value), today) : null))
const bandLow = computed(() => (summary.value ? simulateFuture(paths.value, simInput('drop'), today) : null))
const bandHigh = computed(() => (summary.value ? simulateFuture(paths.value, simInput('optimistic'), today) : null))

const futureChart = computed(() => {
  const r = result.value
  if (!r) return null
  // 연 단위로 줄여 그린다(40년 × 12개월 = 481점은 너무 촘촘)
  const step = r.series.length > 61 ? 12 : 1
  const pts = r.series.filter((_, i) => i % step === 0 || i === r.series.length - 1)
  const idx = pts.map((p) => p.month)
  const pick = (s: { equity: number }[] | undefined) => idx.map((m) => s?.[m]?.equity ?? 0)
  return {
    labels: pts.map((p) => (p.month === 0 ? '오늘' : p.date.slice(0, 7))),
    series: [
      { key: 'price', label: '예상 시세', color: '#1a5eeb', values: pts.map((p) => p.price), dashed: true },
      { key: 'balance', label: '예상 대출 잔액', color: '#e11d48', values: pts.map((p) => p.balance), dashed: true },
      { key: 'equity', label: `예상 순자산(${SCENARIO_LABEL[scenario.value]})`, color: '#0f766e', values: pts.map((p) => p.equity), width: 2.5 }
    ] as ChartSeries[],
    band: { lower: pick(bandLow.value?.series), upper: pick(bandHigh.value?.series), color: '#0f766e', label: '순자산 범위(하락~낙관)' }
  }
})

// ── 가정 칩 ──
const won = (n: number) => `${Math.round(n).toLocaleString('ko-KR')}원`
const rateText = (k: ScenarioKey) => (k === 'custom' && scenarios.value.segments.length ? '구간별 상승률' : `연 ${scenarios.value[k]}% 상승`)
const chips = computed(() => {
  const out: { text: string; warn?: boolean }[] = []
  out.push({ text: `${SCENARIO_LABEL[scenario.value]} · ${rateText(scenario.value)}`, warn: extremeKeys.value.includes(scenario.value) })
  out.push({ text: over.price0 !== null ? `기준 시세 ${formatEokMan(price0.value)}(직접 입력)` : summary.value?.current.fallback ? '기준 시세 = 매입가(시세 미입력)' : `기준 시세 ${summary.value?.current.date}`, warn: over.price0 === null && !!summary.value?.current.fallback })
  if (!houseLoans.value.length) out.push({ text: '연결 대출 없음', warn: true })
  for (const l of houseLoans.value) out.push({ text: `${l.product || l.institution} 연 ${l.rate}%${l.rateType ? ` ${l.rateType}` : ''}` })
  out.push({ text: over.extraMonthly ? `월 ${formatEokMan(over.extraMonthly)} 추가 상환(${extraTarget.value?.product || '대출'})` : '추가 상환 없음' })
  out.push({ text: over.sellCostAmount !== null ? `매도비용 ${formatEokMan(over.sellCostAmount)}` : `매도비용 ${assumptions.value.sellCostPct}%(예시 기본값)` })
  out.push(over.tax === null ? { text: '양도세 미반영', warn: true } : { text: `양도세 ${formatEokMan(over.tax)}` })
  out.push(holdingYear.value === null ? { text: '보유비용 미입력', warn: true } : { text: `보유비용 연 ${formatEokMan(holdingYear.value)}` })
  return out
})

const yearsLabel = (m: number) => (m === 0 ? '지금' : m < 12 ? `${m}개월 뒤` : `${Math.floor(m / 12)}년${m % 12 ? ` ${m % 12}개월` : ''} 뒤`)
const breakEvenText = computed(() => {
  const r = result.value
  if (!r) return ''
  if (r.breakEvenMonth === null) return '40년 안에 도달하지 않음'
  return r.breakEvenMonth === 0 ? '이미 넘었어요' : yearsLabel(r.breakEvenMonth)
})
</script>

<template>
  <div class="section-gap">
    <section v-if="!summary" class="card text-center py-10">
      <p class="text-slate-800 font-bold">보유 중인 주택을 먼저 등록해 주세요.</p>
      <NuxtLink :to="{ query: { tab: 'homes' } }" class="btn-primary mt-5">주택 등록하러 가기</NuxtLink>
    </section>

    <template v-else>
      <div v-if="summaries.length > 1" class="space-y-1.5">
        <div class="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="주택 선택">
          <button
            v-for="s in summaries" :key="s.house.id" type="button" role="tab" :aria-selected="s.house.id === houseId"
            :class="['chip', s.house.id === houseId && 'chip-on']" @click="pickHouse(s.house.id)"
          >{{ s.house.name }}</button>
        </div>
        <p class="hint">시뮬레이션은 주택을 하나씩 계산해요.</p>
      </div>

      <!-- ① 주택 가격 시뮬레이션 -->
      <section class="card space-y-4">
        <div class="flex items-start justify-between flex-wrap gap-2">
          <div>
            <h3 class="text-lg font-extrabold text-slate-900">주택 가격 시뮬레이션</h3>
            <p class="hint mt-0.5">{{ summary.house.name }} · 매년 같은 비율로 오르거나 내린다고 가정한 복리 계산이에요.</p>
          </div>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div class="fld">
            <span>기준 시세</span>
            <div class="relative">
              <CommaInput :model-value="price0" class="form-input-md num tabular-nums" aria-label="기준 시세" @update:model-value="(v) => (over.price0 = v)" />
              <i class="sfx">원</i>
            </div>
            <div class="flex items-center justify-between text-[11px] mt-1">
              <span v-if="over.price0 !== null" class="text-brand-700 font-bold">✎ 직접 입력</span>
              <span v-else-if="summary.current.fallback" class="badge badge-warn">시세 미입력 — 매입가 사용</span>
              <span v-else class="text-slate-500">{{ summary.current.date }} 시세</span>
              <button v-if="over.price0 !== null" type="button" class="text-slate-500 hover:underline" @click="over.price0 = null">원래 값으로</button>
            </div>
          </div>
          <div class="lg:col-span-2">
            <div class="text-xs font-bold text-slate-500 mb-1">시나리오별 연 상승률 <span class="font-medium text-slate-400">(바꾸면 저장돼요)</span></div>
            <div class="grid grid-cols-5 gap-2">
              <label v-for="k in SCENARIO_KEYS" :key="k" class="fld">
                <span class="flex items-center gap-1"><i class="inline-block w-2 h-2 rounded-full" :style="{ background: SC_COLOR[k] }" />{{ SCENARIO_LABEL[k] }}</span>
                <div class="relative">
                  <input
                    type="number" step="0.1" min="-50" max="50" :value="scenarios[k]" :disabled="k === 'custom' && scenarios.segments.length > 0"
                    class="form-input-md num tabular-nums !pl-2 !pr-7" :aria-label="`${SCENARIO_LABEL[k]} 상승률`" @change="(e) => setRate(k, (e.target as HTMLInputElement).value)"
                  />
                  <i class="sfx !right-2">%</i>
                </div>
              </label>
            </div>
            <p v-if="extremeKeys.length" class="text-xs text-amber-800 mt-1.5">극단적인 가정입니다({{ extremeKeys.map((k) => SCENARIO_LABEL[k]).join('·') }}: 연 ±30% 밖). 계산은 그대로 해요.</p>
          </div>
        </div>

        <!-- 구간별 상승률 -->
        <details class="rounded-lg border border-slate-200 p-3" :open="scenarios.segments.length > 0">
          <summary class="text-sm font-bold text-slate-700 cursor-pointer">구간별 상승률 <span class="font-medium text-slate-400">(선택 · '직접 입력' 시나리오에 적용)</span></summary>
          <div class="mt-3 space-y-2">
            <div v-for="(s, i) in segDraft" :key="i" class="flex items-center gap-2 text-sm flex-wrap">
              <input v-model.number="s.from" type="number" min="1" max="40" class="form-input-md !w-16 !h-9 text-right" aria-label="시작 연차" @change="commitSegments" />
              <span>~</span>
              <input v-model.number="s.to" type="number" min="1" max="40" class="form-input-md !w-16 !h-9 text-right" aria-label="끝 연차" @change="commitSegments" />
              <span>년차</span>
              <input v-model.number="s.rate" type="number" step="0.1" class="form-input-md !w-20 !h-9 text-right" aria-label="구간 상승률" @change="commitSegments" />
              <span>%</span>
              <button type="button" class="text-xs text-slate-400 hover:text-rose-600" @click="removeSegment(i)">삭제</button>
            </div>
            <p v-if="segErr" class="err">{{ segErr }} — 고칠 때까지 저장하지 않아요</p>
            <p v-else-if="segDraft.length && filled.length" class="hint">{{ filled.length > 6 ? `${filled[0]}년차 등 ${filled.length}개 해` : filled.map((y) => `${y}년차`).join(', ') }}는 구간이 없어 직전 구간 상승률(첫 구간 전은 직접 입력 값)을 이어 썼어요.</p>
            <button type="button" class="btn-mini" @click="addSegment">+ 구간 추가</button>
          </div>
        </details>

        <!-- 표 -->
        <div class="overflow-x-auto -mx-1">
          <table class="w-full text-sm min-w-[640px]">
            <thead>
              <tr>
                <th class="th text-left">시나리오</th>
                <th v-for="y in PRICE_PERIODS" :key="y" class="th text-right">{{ y }}년 뒤</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in table" :key="row.key" :class="row.key === scenario && 'bg-brand-50/40'">
                <td class="td">
                  <button type="button" class="font-bold text-left hover:underline" :aria-pressed="row.key === scenario" @click="scenario = row.key">
                    <i class="inline-block w-2 h-2 rounded-full mr-1" :style="{ background: SC_COLOR[row.key] }" />{{ row.label }}
                    <span class="font-medium text-slate-500">{{ row.rate === null ? '(구간별)' : `${row.rate}%` }}</span>
                  </button>
                </td>
                <td v-for="v in row.values" :key="v.years" class="td text-right tabular-nums">
                  {{ formatEokMan(v.price) }}
                  <div :class="['text-[11px]', v.change >= 0 ? 'pos' : 'neg']">{{ v.change >= 0 ? '+' : '' }}{{ formatEokMan(v.change) }}</div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <HousingSimLineChart
          :series="scenarioChart.series" :x-labels="scenarioChart.labels" :format="formatEokMan" :height="220"
          chart-label="시나리오별 예상 시세" :tick-every="5"
        />
        <p class="text-[11px] text-slate-400">예측은 점선이에요. 증감은 기준 시세({{ formatEokMan(price0) }}) 대비입니다.</p>
      </section>

      <!-- ② 미래 자산 시뮬레이션 -->
      <section v-if="result" class="card space-y-4">
        <div class="flex items-start justify-between flex-wrap gap-2">
          <div>
            <h3 class="text-lg font-extrabold text-slate-900">{{ years }}년 뒤 나의 자산</h3>
            <p class="hint mt-0.5">{{ result.horizon }} 기준 예상 · 기간을 움직이면 모든 숫자가 함께 바뀌어요.</p>
          </div>
          <button v-if="edited" type="button" class="btn-mini" @click="resetInputs">모두 원래 값으로</button>
        </div>

        <!-- 기간 슬라이더 -->
        <div>
          <div class="flex items-center gap-3">
            <input
              type="range" min="1" :max="MAX_SIM_YEARS" step="1" :value="years" class="flex-1 accent-brand-600" aria-label="예측 기간(년)"
              @input="(e) => (over.years = Number((e.target as HTMLInputElement).value))"
            />
            <div class="relative w-24">
              <input type="number" min="1" :max="MAX_SIM_YEARS" :value="years" class="form-input-md num tabular-nums !h-9" aria-label="예측 기간 직접 입력" @change="(e) => { const n = Math.round(Number((e.target as HTMLInputElement).value)); if (n >= 1 && n <= MAX_SIM_YEARS) over.years = n }" />
              <i class="sfx !h-9">년</i>
            </div>
          </div>
          <div class="flex gap-1.5 mt-2 flex-wrap">
            <button v-for="y in PRICE_PERIODS" :key="y" type="button" :class="['chip !py-1 !text-xs', years === y && 'chip-on']" @click="over.years = y">{{ y }}년</button>
            <span v-if="summary.house.holdYears && over.years !== null" class="text-[11px] text-slate-500 self-center ml-1">예상 보유 기간 {{ summary.house.holdYears }}년 <button type="button" class="underline" @click="over.years = null">으로</button></span>
          </div>
        </div>

        <div class="flex gap-1.5 flex-wrap" role="tablist" aria-label="시나리오">
          <button
            v-for="k in SCENARIO_KEYS" :key="k" type="button" role="tab" :aria-selected="k === scenario"
            :class="['chip !py-1 !text-xs', k === scenario && 'chip-on']" @click="scenario = k"
          >{{ SCENARIO_LABEL[k] }} {{ k === 'custom' && scenarios.segments.length ? '(구간)' : scenarios[k] + '%' }}</button>
        </div>

        <!-- 추가 입력 -->
        <details class="rounded-lg border border-slate-200 p-3">
          <summary class="text-sm font-bold text-slate-700 cursor-pointer">추가 상환 · 매도 비용 · 세금 · 보유비용</summary>
          <div class="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-3">
            <div class="fld">
              <span>월 추가 상환</span>
              <div class="relative">
                <CommaInput v-model="over.extraMonthly" nullable placeholder="없음" class="form-input-md num tabular-nums" aria-label="월 추가 상환" />
                <i class="sfx">원</i>
              </div>
              <select v-if="houseLoans.length > 1" v-model="over.extraLoanId" class="form-input-md mt-1 !h-9" aria-label="추가 상환할 대출">
                <option value="">금리 가장 높은 대출</option>
                <option v-for="l in houseLoans" :key="l.id" :value="l.id">{{ l.product || l.institution }} ({{ l.rate }}%)</option>
              </select>
              <em class="hint not-italic">매 회차 뒤 갚고 기간을 줄여요</em>
            </div>
            <div class="fld">
              <span title="실제 중개보수 상한은 거래가 구간마다 달라요. 직접 입력을 권장해요">매도 비용 ⓘ</span>
              <div class="flex gap-2">
                <div class="relative w-24 shrink-0">
                  <input
                    type="number" step="0.1" min="0" max="20" :value="assumptions.sellCostPct" class="form-input-md num tabular-nums !pr-6" aria-label="매도 비용률"
                    :disabled="over.sellCostAmount !== null"
                    @change="(e) => { const n = Number((e.target as HTMLInputElement).value); if (n >= 0 && n <= 20) housing.setAssumptions({ sellCostPct: n }) }"
                  />
                  <i class="sfx !right-2">%</i>
                </div>
                <div class="relative flex-1">
                  <CommaInput v-model="over.sellCostAmount" nullable placeholder="금액 직접" class="form-input-md num tabular-nums" aria-label="매도 비용 금액" />
                  <i class="sfx">원</i>
                </div>
              </div>
              <em class="hint not-italic">0.5%는 예시 기본값이에요</em>
            </div>
            <div class="fld">
              <span>예상 양도세</span>
              <div class="relative">
                <CommaInput v-model="over.tax" nullable placeholder="미입력" class="form-input-md num tabular-nums" aria-label="예상 양도세" />
                <i class="sfx">원</i>
              </div>
              <em class="hint not-italic">세금은 자동 계산하지 않아요</em>
            </div>
            <div class="fld">
              <span>보유비용 (연)</span>
              <div class="relative">
                <CommaInput :model-value="holdingYear" nullable placeholder="미입력" class="form-input-md num tabular-nums" aria-label="연 보유비용" @update:model-value="(v) => (over.holdingYear = v)" />
                <i class="sfx">원</i>
              </div>
              <em class="hint not-italic">
                <template v-if="over.holdingYear !== undefined">✎ 직접 입력 · <button type="button" class="underline" @click="over.holdingYear = undefined">원래 값으로</button></template>
                <template v-else-if="defaults?.holdingYear !== null">최근 12개월 기록 합</template>
                <template v-else>재산세·관리비 등. 기록이 없어요</template>
              </em>
            </div>
          </div>
        </details>

        <!-- 가정 칩 -->
        <div class="flex flex-wrap gap-1.5" aria-label="계산 가정">
          <span v-for="c in chips" :key="c.text" :class="['badge', c.warn ? 'badge-warn' : 'badge-muted']">{{ c.text }}</span>
        </div>

        <ul v-if="pathErrors.length || pathNotes.length" class="space-y-1 text-xs">
          <li v-for="e in pathErrors" :key="e" class="rounded-md bg-rose-50 text-rose-800 px-3 py-2">{{ e }} — 이 대출은 계산에서 빠졌어요.</li>
          <li v-for="n in pathNotes" :key="n" class="rounded-md bg-slate-50 text-slate-600 px-3 py-2">{{ n }}</li>
        </ul>

        <!-- 결과 카드 -->
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div class="rounded-lg bg-slate-50 p-3">
            <div class="text-xs font-bold text-slate-500">예상 시세</div>
            <b class="block tabular-nums text-lg">{{ formatEokMan(result.price) }}</b>
            <div class="text-[11px] text-slate-500">지금 {{ formatEokMan(price0) }}</div>
          </div>
          <div class="rounded-lg bg-slate-50 p-3">
            <div class="text-xs font-bold text-slate-500">예상 대출 잔액</div>
            <b class="block tabular-nums text-lg">{{ formatEokMan(result.balance) }}</b>
            <div class="text-[11px] text-slate-500">지금 {{ formatEokMan(result.balanceToday) }}</div>
          </div>
          <div class="rounded-lg bg-teal-50 p-3">
            <div class="text-xs font-bold text-teal-800" title="집값에서 갚아야 할 대출을 뺀, 진짜 내 몫">예상 순자산 ⓘ</div>
            <b :class="['block tabular-nums text-lg', result.equity < 0 ? 'neg' : 'text-teal-900']">{{ formatEokMan(result.equity) }}</b>
            <div class="text-[11px] text-teal-800">지금 {{ formatEokMan(price0 - result.balanceToday) }}</div>
          </div>
          <div class="rounded-lg bg-slate-50 p-3">
            <div class="text-xs font-bold text-slate-500" title="팔고 대출·비용·세금을 다 정리한 뒤 통장에 남는 돈">매도 후 확보 금액 ⓘ</div>
            <b :class="['block tabular-nums text-lg', result.netCash < 0 && 'neg']">{{ formatEokMan(result.netCash) }}</b>
            <div class="text-[11px] text-slate-500">매도비용 {{ formatEokMan(result.sellCost) }}<template v-if="result.tax"> · 양도세 {{ formatEokMan(result.tax) }}</template></div>
          </div>
          <div class="rounded-lg bg-slate-50 p-3">
            <div class="text-xs font-bold text-slate-500">갚을 원금 (지금~)</div>
            <b class="block tabular-nums">{{ formatEokMan(result.principalRepaid) }}</b>
            <div v-if="result.extraRepaid" class="text-[11px] text-slate-500">추가 상환 {{ formatEokMan(result.extraRepaid) }} 포함</div>
          </div>
          <div class="rounded-lg bg-slate-50 p-3">
            <div class="text-xs font-bold text-slate-500">낼 이자 (지금~)</div>
            <b class="block tabular-nums">{{ formatEokMan(result.interestPaid) }}</b>
            <div v-if="result.feesPaid" class="text-[11px] text-slate-500">중도상환수수료 {{ formatEokMan(result.feesPaid) }}</div>
          </div>
          <div class="rounded-lg bg-slate-50 p-3">
            <div class="text-xs font-bold text-slate-500" title="이 집에 지금까지 쓴 모든 돈(이자·비용 포함)을 빼고 남는 이익">실질 손익 (매입~) ⓘ</div>
            <b :class="['block tabular-nums', result.realPL >= 0 ? 'pos' : 'neg']">{{ result.realPL >= 0 ? '+' : '' }}{{ formatEokMan(result.realPL) }}</b>
            <div class="text-[11px] text-slate-500">매도 순수령 − 취득원가 − 이자 − 보유비 − 수수료</div>
          </div>
          <div class="rounded-lg bg-slate-50 p-3">
            <div class="text-xs font-bold text-slate-500" title="팔았을 때 본전이 되는 시점">손익분기점 ⓘ</div>
            <b class="block">{{ breakEvenText }}</b>
            <div v-if="result.relapse" class="text-[11px] text-amber-800">이후 다시 손실로 돌아가는 구간이 있어요</div>
            <div v-else-if="result.breakEvenMonth === null" class="text-[11px] text-slate-500">상승률을 바꿔 보세요</div>
          </div>
        </div>

        <details class="text-xs text-slate-600">
          <summary class="cursor-pointer font-bold">실질 손익 계산 내역</summary>
          <table class="mt-2 w-full max-w-md tabular-nums">
            <tbody>
              <tr><td class="py-1">매도 순수령 (시세 − 매도비용 − 양도세)</td><td class="py-1 text-right">{{ won(result.realPLParts.netSale) }}</td></tr>
              <tr><td class="py-1">− 실제 취득원가<span v-if="summary.acq.missing.length" class="text-amber-700"> ({{ summary.acq.missing.join('·') }} 미입력)</span></td><td class="py-1 text-right">{{ won(result.realPLParts.acq) }}</td></tr>
              <tr><td class="py-1">− 이자 (매입~{{ result.horizon }})</td><td class="py-1 text-right">{{ won(result.realPLParts.interest) }}</td></tr>
              <tr><td class="py-1">− 보유비용</td><td class="py-1 text-right">{{ won(result.realPLParts.holding) }}</td></tr>
              <tr><td class="py-1">− 중도상환수수료</td><td class="py-1 text-right">{{ won(result.realPLParts.fees) }}</td></tr>
              <tr class="border-t border-slate-200 font-bold"><td class="py-1">= 실질 손익</td><td class="py-1 text-right">{{ won(result.realPL) }}</td></tr>
            </tbody>
          </table>
          <p class="mt-1">대출 원금 상환은 내 돈이 집으로 옮겨간 것이라 손익에 따로 빼지 않아요(매도 때 대출을 갚으면 상쇄).</p>
        </details>

        <p v-if="result.missing.length" class="text-xs rounded-md bg-amber-50 text-amber-900 px-3 py-2">
          {{ result.missing.join(' · ') }} — 실제보다 이익이 크게 보일 수 있어요.
        </p>

        <HousingSimLineChart
          v-if="futureChart" :series="futureChart.series" :x-labels="futureChart.labels" :band="futureChart.band"
          :format="formatEokMan" chart-label="미래 시세·대출 잔액·순자산"
        />

        <p class="text-[11px] text-slate-400">
          예상치입니다 · 시세는 연 복리, 대출은 상환 스케줄(실납부·조건 변경 기록 반영) 기준
          <template v-if="summary.house.residence !== '임대'"> · 거주하며 아낀 월세(주거 편익)는 손익에 넣지 않았습니다</template>
        </p>
      </section>
    </template>
  </div>
</template>

<style scoped src="./housing.css"></style>
<style scoped>
.chip { @apply whitespace-nowrap px-3 py-1.5 rounded-full text-sm font-bold border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 transition-colors; }
.chip-on { @apply bg-brand-600 border-brand-600 text-white hover:bg-brand-600; }
</style>
