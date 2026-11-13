<script setup lang="ts">
// 매도 손익 · 손익분기(?tab=sell) — 설계 §4-11, §4-12, 그래프 6.
// ① 매도 후 확보 금액(통장에 남는 돈)과 ② 실질 손익(이 집으로 번 돈)을 나눠 보여 준다.
// 양도세는 계산하지 않는다 — 직접 넣은 추정치만 반영(고정 안내 문구).
import { computed, reactive, ref, watch } from 'vue'
import { formatEokMan, todayYmd } from '~/utils/format'
import { addMonthsClamped } from '~/utils/amortization'
import { useHousing } from '~/composables/useHousing'
import { useLoans } from '~/composables/useLoans'
import { SCENARIO_KEYS, SCENARIO_LABEL, houseLoanPaths, recentHoldingCost, scenarioPath, type ScenarioKey } from '~/utils/housingSim'
import { TAX_NOTICE, breakEven, holdingTable, sellAt, type SellContext } from '~/utils/housingSell'

const housing = useHousing()
const loans = useLoans()
const today = todayYmd()
const route = useRoute()
const router = useRouter()

const held = computed(() => housing.summaries.value.filter((s) => !s.house.soldAt))
const houseId = computed(() => {
  const v = route.query.house
  const id = Array.isArray(v) ? v[0] : v
  return id && held.value.some((s) => s.house.id === id) ? id : held.value[0]?.house.id ?? null
})
const summary = computed(() => held.value.find((s) => s.house.id === houseId.value) ?? null)
function pickHouse(id: string) { router.replace({ query: { ...route.query, house: id } }) }

const scenario = ref<ScenarioKey>('neutral')
const inp = reactive({
  date: '', price: null as number | null, sellCost: null as number | null, tax: null as number | null,
  other: null as number | null, balance: null as number | null, holding: undefined as number | null | undefined
})
function defaultDate() {
  const s = summary.value
  if (!s) return today
  const end = addMonthsClamped(s.house.purchaseDate, (s.house.holdYears ?? 10) * 12)
  return end > today ? end : addMonthsClamped(today, 12)
}
watch(houseId, () => { Object.assign(inp, { date: defaultDate(), price: null, sellCost: null, tax: null, other: null, balance: null, holding: undefined }) }, { immediate: true })

const opts = computed(() => housing.state.value.assumptions)
const recentHolding = computed(() => (summary.value ? recentHoldingCost(housing.state.value, summary.value.house.id, today) : null))
const holdingYear = computed(() => (inp.holding !== undefined ? inp.holding : recentHolding.value))
const ctx = computed<SellContext | null>(() => {
  const s = summary.value
  if (!s) return null
  return {
    summary: s,
    paths: houseLoanPaths(loans.state.value.loans, s.house.id, housing.state.value, loans.state.value.baseDate, today, opts.value),
    state: housing.state.value, today,
    path: scenarioPath(housing.state.value.scenarios, scenario.value),
    sellCostPct: opts.value.sellCostPct, sellCostAmount: inp.sellCost, tax: inp.tax, otherCost: Number(inp.other) || 0, holdingYear: holdingYear.value
  }
})
const point = computed(() => (ctx.value && inp.date ? sellAt(ctx.value, inp.date, inp.price, inp.balance) : null))
const be = computed(() => (ctx.value ? breakEven(ctx.value) : null))
const table = computed(() => (ctx.value ? holdingTable(ctx.value) : []))
const pathErrors = computed(() => ctx.value?.paths.filter((p) => p.error && p.loan.status !== '만기').map((p) => `${p.loan.product || p.loan.institution}: ${p.error}`) ?? [])
const missing = computed(() => {
  const m: string[] = []
  if (inp.tax === null) m.push('양도세 미반영')
  if (holdingYear.value === null) m.push('보유비용 미입력')
  if (summary.value?.acq.missing.length) m.push(`${summary.value.acq.missing.join('·')} 미입력`)
  if (ctx.value?.paths.some((p) => (!p.error && !p.fromStart) || (p.error && p.loan.status === '만기'))) m.push('지난 이자 일부 미포함')
  return m
})

const won = (n: number) => `${Math.round(n).toLocaleString('ko-KR')}원`
const signedEok = (n: number) => `${n > 0 ? '+' : ''}${formatEokMan(n)}`
const heldLabel = (m: number) => `${Math.floor(m / 12)}년${m % 12 ? ` ${m % 12}개월` : ''}`
const pct = (n: number | null) => (n === null ? '–' : `${n.toFixed(1)}%`)
const beIndex = computed(() => {
  if (!be.value?.date) return null
  const i = table.value.findIndex((r) => r.date >= be.value!.date!)
  return i >= 0 ? i : null
})
</script>

<template>
  <div class="section-gap">
    <section v-if="!summary" class="card text-center py-10">
      <p class="text-slate-800 font-bold">보유 중인 주택을 먼저 등록해 주세요.</p>
      <NuxtLink :to="{ query: { tab: 'homes' } }" class="btn-primary mt-5">주택 등록하러 가기</NuxtLink>
    </section>

    <template v-else-if="ctx && point">
      <div v-if="held.length > 1" class="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="주택 선택">
        <button
          v-for="s in held" :key="s.house.id" type="button" role="tab" :aria-selected="s.house.id === houseId"
          :class="['chip', s.house.id === houseId && 'chip-on']" @click="pickHouse(s.house.id)"
        >{{ s.house.name }}</button>
      </div>

      <section class="card space-y-4">
        <div>
          <h3 class="text-lg font-extrabold text-slate-900">팔면 얼마가 남을까?</h3>
          <p class="hint mt-0.5">{{ summary.house.name }} · 매입 {{ summary.house.purchaseDate }} · 실제 취득원가 {{ formatEokMan(summary.acq.total) }}</p>
        </div>

        <div class="grid grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-3 items-start">
          <label class="fld">
            <span>매도 시점</span>
            <input v-model="inp.date" type="date" :min="summary.house.purchaseDate" class="form-input-md" />
            <em class="hint not-italic">보유 {{ heldLabel(point.heldMonths) }}</em>
          </label>
          <div class="fld">
            <span>예상 매도가</span>
            <div class="relative"><CommaInput v-model="inp.price" nullable :placeholder="formatEokMan(point.price)" class="form-input-md num tabular-nums" aria-label="예상 매도가" /><i class="sfx">원</i></div>
            <em class="hint not-italic">
              <template v-if="inp.price !== null">✎ 직접 입력 · <button type="button" class="underline" @click="inp.price = null">예측가로</button></template>
              <template v-else-if="point.projectedPrice">{{ SCENARIO_LABEL[scenario] }} 시나리오 예측가</template>
              <template v-else>그 날의 시세 기록</template>
            </em>
          </div>
          <div class="fld">
            <span>매도 시점 대출 잔액</span>
            <div class="relative"><CommaInput v-model="inp.balance" nullable :placeholder="formatEokMan(sellAt(ctx, inp.date).balance)" class="form-input-md num tabular-nums" aria-label="매도 시점 대출 잔액" /><i class="sfx">원</i></div>
            <em class="hint not-italic"><template v-if="inp.balance !== null"><button type="button" class="underline" @click="inp.balance = null">스케줄 잔액으로</button></template><template v-else>상환 스케줄 기준</template></em>
          </div>
          <div class="fld">
            <span title="실제 중개보수 상한은 거래가 구간마다 달라요">매도 비용 ⓘ</span>
            <div class="relative"><CommaInput v-model="inp.sellCost" nullable :placeholder="`${opts.sellCostPct}% (예시)`" class="form-input-md num tabular-nums" aria-label="매도 비용" /><i class="sfx">원</i></div>
          </div>
          <div class="fld">
            <span>예상 양도세</span>
            <div class="relative"><CommaInput v-model="inp.tax" nullable placeholder="미입력" class="form-input-md num tabular-nums" aria-label="예상 양도세" /><i class="sfx">원</i></div>
          </div>
          <div class="fld">
            <span>기타 비용</span>
            <div class="relative"><CommaInput v-model="inp.other" nullable placeholder="0" class="form-input-md num tabular-nums" aria-label="기타 비용" /><i class="sfx">원</i></div>
            <em class="hint not-italic">이사·청소·수리 등</em>
          </div>
          <div class="fld">
            <span>앞으로 보유비용 (연)</span>
            <div class="relative"><CommaInput :model-value="holdingYear" nullable placeholder="미입력" class="form-input-md num tabular-nums" aria-label="연 보유비용" @update:model-value="(v) => (inp.holding = v)" /><i class="sfx">원</i></div>
            <em class="hint not-italic"><template v-if="inp.holding !== undefined"><button type="button" class="underline" @click="inp.holding = undefined">원래 값으로</button></template><template v-else-if="recentHolding !== null">최근 12개월 기록 합</template><template v-else>재산세·관리비 등</template></em>
          </div>
          <div class="fld">
            <span>시세 시나리오</span>
            <select v-model="scenario" class="form-input-md">
              <option v-for="k in SCENARIO_KEYS" :key="k" :value="k">{{ SCENARIO_LABEL[k] }} ({{ k === 'custom' && housing.state.value.scenarios.segments.length ? '구간' : housing.state.value.scenarios[k] + '%' }})</option>
            </select>
          </div>
        </div>

        <ul v-if="pathErrors.length" class="text-xs space-y-1">
          <li v-for="e in pathErrors" :key="e" class="rounded-md bg-rose-50 text-rose-800 px-3 py-2">{{ e }} — 계산에서 빠졌어요.</li>
        </ul>

        <div class="grid lg:grid-cols-2 gap-4">
          <div class="rounded-xl bg-slate-50 p-4">
            <div class="text-xs font-bold text-slate-500">① 매도 후 확보 금액</div>
            <p class="text-[11px] text-slate-500">은행에 대출 갚고 통장에 남는 돈</p>
            <b :class="['block mt-1 text-2xl font-extrabold tabular-nums', point.netCash < 0 ? 'neg' : 'text-slate-900']">{{ formatEokMan(point.netCash) }}</b>
            <table class="mt-2 w-full text-xs tabular-nums">
              <tbody>
                <tr><td class="py-0.5 text-slate-500">매도가</td><td class="text-right">{{ won(point.price) }}</td></tr>
                <tr><td class="py-0.5 text-slate-500">− 대출 잔액</td><td class="text-right">{{ won(point.balance) }}</td></tr>
                <tr><td class="py-0.5 text-slate-500">− 매도 비용</td><td class="text-right">{{ won(point.sellCost) }}</td></tr>
                <tr><td class="py-0.5 text-slate-500">− 양도세</td><td class="text-right">{{ inp.tax === null ? '미반영' : won(point.tax) }}</td></tr>
                <tr v-if="point.otherCost"><td class="py-0.5 text-slate-500">− 기타 비용</td><td class="text-right">{{ won(point.otherCost) }}</td></tr>
              </tbody>
            </table>
          </div>
          <div class="rounded-xl bg-teal-50 p-4">
            <div class="text-xs font-bold text-teal-800">② 실질 손익</div>
            <p class="text-[11px] text-teal-800">처음부터 이 집에 쓴 돈을 다 빼고 남는 이익</p>
            <b :class="['block mt-1 text-2xl font-extrabold tabular-nums', point.realPL < 0 ? 'neg' : 'text-teal-900']">{{ signedEok(point.realPL) }}</b>
            <table class="mt-2 w-full text-xs tabular-nums">
              <tbody>
                <tr><td class="py-0.5 text-teal-800">① 확보 금액</td><td class="text-right">{{ won(point.netCash) }}</td></tr>
                <tr><td class="py-0.5 text-teal-800">− 내가 넣은 돈</td><td class="text-right">{{ won(point.invested) }}</td></tr>
                <tr><td class="py-0.5 pl-3 text-slate-500">취득원가</td><td class="text-right text-slate-600">{{ won(summary.acq.total) }}</td></tr>
                <tr><td class="py-0.5 pl-3 text-slate-500">이자 (기록 {{ formatEokMan(point.interestActual) }} · 추정 {{ formatEokMan(point.interestEstimated) }} · 예상 {{ formatEokMan(point.interestProjected) }})</td><td class="text-right text-slate-600">{{ won(point.interest) }}</td></tr>
                <tr><td class="py-0.5 pl-3 text-slate-500">보유비용</td><td class="text-right text-slate-600">{{ won(point.holding) }}</td></tr>
                <tr v-if="point.fees"><td class="py-0.5 pl-3 text-slate-500">중도상환수수료</td><td class="text-right text-slate-600">{{ won(point.fees) }}</td></tr>
                <tr><td class="py-0.5 pl-3 text-slate-500">(대출 원금 상환은 내 몫으로 옮겨간 돈 — 매도 때 잔액이 줄어 상쇄)</td><td /></tr>
              </tbody>
            </table>
            <div class="mt-2 text-xs text-teal-900">단순 수익률 {{ pct(point.simpleReturn) }} <span class="text-teal-700">(기간 미고려)</span></div>
          </div>
        </div>

        <p v-if="missing.length" class="text-xs rounded-md bg-amber-50 text-amber-900 px-3 py-2">{{ missing.join(' · ') }} — 실제보다 이익이 크게 보일 수 있어요.</p>
        <p class="text-[11px] rounded-md bg-slate-50 text-slate-600 px-3 py-2">{{ TAX_NOTICE }}</p>
        <p v-if="summary.house.residence !== '임대'" class="text-[11px] text-slate-400">거주하며 아낀 월세(주거 편익)는 손익에 넣지 않았습니다.</p>
      </section>

      <!-- 손익분기 -->
      <section class="card space-y-3">
        <div>
          <h3 class="text-lg font-extrabold text-slate-900">언제 팔면 본전일까?</h3>
          <p class="hint mt-0.5">{{ SCENARIO_LABEL[scenario] }} 시나리오 · 매도비용·보유비용·이자를 모두 뺀 실질 손익 기준</p>
        </div>
        <div class="rounded-lg bg-slate-50 p-3 text-sm">
          <template v-if="be?.date">
            손익분기 <b>{{ be.date.slice(0, 7) }}</b> (보유 {{ heldLabel(be.heldMonths!) }}){{ be.date <= today ? ' — 이미 넘었어요' : '' }}
            <div v-if="be.relapse" class="text-xs text-amber-800 mt-0.5">이후 다시 손실로 돌아가는 구간이 있어요(시세 하락 가정).</div>
          </template>
          <template v-else>이 가정으로는 40년 안에 본전이 되지 않아요. 상승률을 바꿔 보세요.</template>
        </div>
        <HousingPLBarChart
          :values="table.map((r) => r.realPL)" :x-labels="table.map((r) => `${r.years}년`)" :projected="table.map((r) => r.date > today)"
          :highlight="beIndex" :format="(n: number) => signedEok(n)" chart-label="보유 기간별 예상 실질 손익"
        />
        <div class="overflow-x-auto -mx-1">
          <table class="w-full text-sm min-w-[640px]">
            <thead>
              <tr>
                <th class="th text-left">보유</th>
                <th class="th text-left">매도일</th>
                <th class="th text-right">예상 매도가</th>
                <th class="th text-right">실질 손익</th>
                <th class="th text-right">손익분기 필요 매도가</th>
                <th class="th text-right" title="오늘 시세에서 매년 이만큼 올라야 본전">필요 상승률(오늘~) ⓘ</th>
                <th class="th text-right" title="매입가에서 매년 이만큼 올라야 본전">필요 상승률(매입~) ⓘ</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(r, i) in table" :key="r.years" :class="[i === beIndex && 'bg-teal-50/60', r.date <= today && 'text-slate-400']">
                <td class="td">{{ r.years }}년</td>
                <td class="td tabular-nums">{{ r.date }}</td>
                <td class="td text-right tabular-nums">{{ formatEokMan(r.price) }}</td>
                <td :class="['td text-right tabular-nums font-bold', r.realPL < 0 ? 'neg' : 'pos']">{{ signedEok(r.realPL) }}</td>
                <td class="td text-right tabular-nums">{{ formatEokMan(r.requiredPrice) }}</td>
                <td class="td text-right tabular-nums">{{ r.needFromNow !== null && r.requiredPrice <= summary.current.price ? '이미 넘음' : pct(r.needFromNow) }}</td>
                <td class="td text-right tabular-nums">{{ pct(r.needFromPurchase) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="text-[11px] text-slate-400">예상치입니다 · 지난 시점은 시세 기록, 이후는 오늘 시세에서 연 복리 · 이자는 상환 스케줄(기록된 이력·계획 반영)</p>
      </section>
    </template>
  </div>
</template>

<style scoped src="./housing.css"></style>
<style scoped>
.chip { @apply whitespace-nowrap px-3 py-1.5 rounded-full text-sm font-bold border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 transition-colors; }
.chip-on { @apply bg-brand-600 border-brand-600 text-white hover:bg-brand-600; }
</style>
