<script setup lang="ts">
// 조기상환 분석(?tab=prepay) — 설계 §4-9, 그래프 8.
// A 기간 단축 / B 월상환액 감소를 '상환 안 함'과 비교한다. 수수료는 대출 정보로 자동 계산(직접 수정 가능).
// '계획 저장'하면 대출 이력에 예정 중도상환으로 남고, 실행 후 이력에서 '실제로 함'으로 바꾼다.
import { computed, reactive, ref, watch } from 'vue'
import { formatEokMan, todayYmd } from '~/utils/format'
import { withBackupHint } from '~/utils/backupHint'
import { useHousing } from '~/composables/useHousing'
import { useLoans } from '~/composables/useLoans'
import { analyzePrepay } from '~/utils/housingPrepay'
import { defaultApplyDate } from '~/utils/housingRate'
import type { ChartSeries } from './SimLineChart.vue'
import type { BarStack } from './SimBarChart.vue'

const emit = defineEmits<{ (e: 'notify', kind: 'ok' | 'err', text: string): void }>()
const housing = useHousing()
const loans = useLoans()
const today = todayYmd()
const route = useRoute()
const router = useRouter()

const held = computed(() => housing.summaries.value.filter((s) => !s.house.soldAt))
const heldIds = computed(() => new Set(held.value.map((s) => s.house.id)))
const candidates = computed(() => loans.state.value.loans.filter((l) => l.houseId && heldIds.value.has(l.houseId) && l.status !== '만기' && l.balance > 0))
const loanId = computed(() => {
  const v = route.query.loan
  const id = Array.isArray(v) ? v[0] : v
  return id && candidates.value.some((l) => l.id === id) ? id : candidates.value[0]?.id ?? null
})
const loan = computed(() => candidates.value.find((l) => l.id === loanId.value) ?? null)
function pick(id: string) { router.replace({ query: { ...route.query, loan: id } }) }
const opts = computed(() => housing.state.value.assumptions)

const input = reactive({ amount: 10_000_000 as number | null, date: '', fee: null as number | null, extra: null as number | null, years: null as number | null })
function resetDate() {
  input.date = loan.value ? defaultApplyDate(loan.value, housing.state.value, loans.state.value.baseDate, today, opts.value) : today
}
watch(loanId, () => { resetDate(); input.fee = null }, { immediate: true })
const holdYears = computed(() => held.value.find((s) => s.house.id === loan.value?.houseId)?.house.holdYears ?? 10)
const years = computed(() => input.years ?? holdYears.value)

const r = computed(() => loan.value ? analyzePrepay(loan.value, housing.state.value, loans.state.value.baseDate, today, {
  amount: Number(input.amount) || 0, date: input.date, feeOverride: input.fee, monthlyExtra: Number(input.extra) || 0, years: years.value
}, opts.value) : null)

const won = (n: number) => `${Math.round(n).toLocaleString('ko-KR')}원`
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(Math.round(n)).toLocaleString('ko-KR')}원`
const variants = computed(() => (r.value?.base ? [r.value.base, r.value.A!, r.value.B!] : []))

// 그래프 8: 잔액 선 3개(연 단위) + 상환일 이후 총이자 막대
const COLORS = { base: '#94a3b8', A: '#1a5eeb', B: '#0f766e' } as const
const chart = computed(() => {
  const vs = variants.value
  if (!vs.length) return null
  const start = input.date.slice(0, 4)
  const end = vs[0].lastDate.slice(0, 4)
  const years: string[] = []
  for (let y = +start; y <= +end; y++) years.push(String(y))
  const balOn = (rows: { date: string; closing: number }[], startBal: number, y: string) => {
    let b = startBal
    for (const row of rows) { if (row.date > `${y}-12-31`) break; b = row.closing }
    return b
  }
  const startBal = vs[0].result.rows[0]?.opening ?? 0
  return {
    labels: years,
    series: vs.map<ChartSeries>((v) => ({ key: v.key, label: v.label, color: COLORS[v.key], values: years.map((y) => balOn(v.result.rows, startBal, y)), dashed: true, width: v.key === 'base' ? 1.5 : 2.5 })),
    bars: [{ key: 'i', label: `${input.date} 이후 이자`, color: '#f59e0b', values: vs.map((v) => v.interest) }] as BarStack[],
    barLabels: vs.map((v) => v.label)
  }
})

function savePlan(mode: 'shorten' | 'reduce') {
  const l = loan.value
  const res = r.value
  if (!l || !res || res.error) return
  housing.addLoanEvent(l, {
    kind: 'prepay', date: input.date, planned: true, note: mode === 'shorten' ? '조기상환 분석 A안' : '조기상환 분석 B안',
    rate: null, amount: Number(input.amount), mode, fee: res.fee || null, maturity: '', method: ''
  })
  emit('notify', 'ok', withBackupHint(`${mode === 'shorten' ? 'A 기간 단축' : 'B 월상환액 감소'} 계획을 대출 이력에 저장했습니다`))
}
const saved = computed(() => housing.state.value.loanEvents.filter((e) => e.loanId === loanId.value && e.kind === 'prepay' && e.planned))
</script>

<template>
  <div class="section-gap">
    <section v-if="!candidates.length" class="card text-center py-10">
      <p class="text-slate-800 font-bold">주택에 연결된 대출이 없어요.</p>
      <NuxtLink :to="{ query: { tab: 'loans' } }" class="btn-primary mt-5">대출 연결하러 가기</NuxtLink>
    </section>

    <template v-else-if="loan && r">
      <div v-if="candidates.length > 1" class="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="대출 선택">
        <button
          v-for="l in candidates" :key="l.id" type="button" role="tab" :aria-selected="l.id === loanId"
          :class="['chip', l.id === loanId && 'chip-on']" @click="pick(l.id)"
        >{{ l.product || l.institution }}</button>
      </div>

      <section class="card space-y-4">
        <div>
          <h3 class="text-lg font-extrabold text-slate-900">목돈으로 미리 갚으면?</h3>
          <p class="hint mt-0.5">{{ loan.product || loan.type }} · 연 {{ loan.rate }}% · {{ loan.repaymentMethod }}</p>
        </div>

        <div class="grid grid-cols-2 lg:grid-cols-5 gap-x-4 gap-y-3 items-start">
          <div class="fld">
            <span>추가 상환 금액</span>
            <div class="relative"><CommaInput v-model="input.amount" nullable class="form-input-md num tabular-nums" aria-label="추가 상환 금액" /><i class="sfx">원</i></div>
            <KoAmount :value="input.amount" compact />
          </div>
          <label class="fld">
            <span>상환 예정일</span>
            <input v-model="input.date" type="date" class="form-input-md" />
            <em class="hint not-italic">그 날 이전 마지막 정기 상환 직후</em>
          </label>
          <div class="fld">
            <span>중도상환수수료</span>
            <div class="relative"><CommaInput v-model="input.fee" nullable :placeholder="`자동 ${won(r.fee)}`" class="form-input-md num tabular-nums" aria-label="중도상환수수료" /><i class="sfx">원</i></div>
            <em class="hint not-italic">
              <template v-if="input.fee !== null">✎ 직접 입력 · <button type="button" class="underline" @click="input.fee = null">자동으로</button></template>
              <template v-else>{{ r.feeNote }}</template>
            </em>
          </div>
          <div class="fld">
            <span>월 정기 추가상환 (선택)</span>
            <div class="relative"><CommaInput v-model="input.extra" nullable placeholder="없음" class="form-input-md num tabular-nums" aria-label="월 정기 추가상환" /><i class="sfx">원</i></div>
          </div>
          <label class="fld">
            <span>비교 시점</span>
            <div class="relative">
              <input :value="years" type="number" min="1" max="40" class="form-input-md num tabular-nums" @change="(e) => { const n = Math.round(Number((e.target as HTMLInputElement).value)); input.years = n >= 1 && n <= 40 ? n : null }" />
              <i class="sfx">년 뒤</i>
            </div>
          </label>
        </div>

        <p v-if="r.error" class="text-sm rounded-md bg-rose-50 text-rose-800 px-3 py-2">{{ r.error }}</p>
        <template v-else-if="r.base">
          <ul class="space-y-1.5 text-xs">
            <li v-if="r.fullRepay" class="rounded-md bg-teal-50 text-teal-900 px-3 py-2">
              이 금액이면 전액 상환돼요(그 시점 잔액 {{ won(r.balanceAtDate) }}).<template v-if="(input.amount ?? 0) > r.balanceAtDate"> 남는 {{ won((input.amount ?? 0) - r.balanceAtDate) }}은 반영하지 않았어요.</template>
            </li>
            <li v-if="r.A!.netSaved < 0" class="rounded-md bg-rose-50 text-rose-800 px-3 py-2">
              지금은 수수료가 이자 절감보다 커요.
              <template v-if="r.waiverHint"> 수수료 면제일({{ r.waiverHint.date }}) 이후 갚으면 약 {{ won(r.waiverHint.better) }} 유리해요.</template>
            </li>
          </ul>

          <div class="overflow-x-auto -mx-1">
            <table class="w-full text-sm min-w-[560px]">
              <thead>
                <tr>
                  <th class="th text-left" />
                  <th v-for="v in variants" :key="v.key" class="th text-right">
                    <span class="inline-flex items-center gap-1"><i class="inline-block w-2 h-2 rounded-full" :style="{ background: COLORS[v.key] }" />{{ v.label }}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td class="td text-slate-500">상환일 이후 총이자</td>
                  <td v-for="v in variants" :key="v.key" class="td text-right tabular-nums">{{ formatEokMan(v.interest) }}</td>
                </tr>
                <tr>
                  <td class="td text-slate-500">이자 절감액</td>
                  <td v-for="v in variants" :key="v.key" class="td text-right tabular-nums">{{ v.key === 'base' ? '–' : won(v.interestSaved) }}</td>
                </tr>
                <tr>
                  <td class="td text-slate-500">중도상환수수료</td>
                  <td v-for="v in variants" :key="v.key" class="td text-right tabular-nums">{{ v.key === 'base' ? '–' : won(v.fee) }}</td>
                </tr>
                <tr class="font-bold">
                  <td class="td">순절감액</td>
                  <td v-for="v in variants" :key="v.key" :class="['td text-right tabular-nums', v.key !== 'base' && (v.netSaved < 0 ? 'neg' : 'pos')]">{{ v.key === 'base' ? '–' : signed(v.netSaved) }}</td>
                </tr>
                <tr>
                  <td class="td text-slate-500">상환 완료일</td>
                  <td v-for="v in variants" :key="v.key" class="td text-right tabular-nums">{{ v.lastDate }}</td>
                </tr>
                <tr>
                  <td class="td text-slate-500">상환 뒤 월상환액</td>
                  <td v-for="v in variants" :key="v.key" class="td text-right tabular-nums">{{ v.payment === null ? '완납' : won(v.payment) }}</td>
                </tr>
                <tr>
                  <td class="td text-slate-500">월 현금흐름 개선</td>
                  <td v-for="v in variants" :key="v.key" class="td text-right tabular-nums">{{ v.key === 'base' || v.monthlyRelief === null ? '–' : signed(v.monthlyRelief) }}</td>
                </tr>
                <tr>
                  <td class="td text-slate-500">{{ years }}년 뒤 대출 잔액</td>
                  <td v-for="v in variants" :key="v.key" class="td text-right tabular-nums">{{ formatEokMan(v.balanceAtHorizon) }}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <button type="button" class="btn-outline" @click="savePlan('shorten')">A안으로 계획 저장</button>
            <button type="button" class="btn-outline" @click="savePlan('reduce')">B안으로 계획 저장</button>
            <span class="hint">대출 이력에 '계획'으로 남고, 실제로 갚은 뒤 '실제로 함'으로 바꿔요.<template v-if="input.extra"> 월 정기 추가상환은 저장되지 않아요.</template></span>
          </div>
          <p v-if="saved.length" class="hint">저장된 계획: {{ saved.map((e) => `${e.date} ${e.kind === 'prepay' ? formatEokMan(e.amount) : ''}`).join(', ') }} — 계획은 시뮬레이션·스케줄의 '전' 기준에도 반영돼요.</p>

          <div v-if="chart" class="grid lg:grid-cols-3 gap-4">
            <div class="lg:col-span-2">
              <div class="text-sm font-extrabold text-slate-800 mb-2">대출 잔액 비교</div>
              <HousingSimLineChart :series="chart.series" :x-labels="chart.labels" :format="formatEokMan" chart-label="상환 방식별 대출 잔액" :height="220" />
            </div>
            <div>
              <div class="text-sm font-extrabold text-slate-800 mb-2">총이자 비교</div>
              <HousingSimBarChart :stacks="chart.bars" :x-labels="chart.barLabels" :format="won" chart-label="상환 방식별 상환일 이후 총이자" :height="220" />
            </div>
          </div>
          <p class="text-[11px] text-slate-400">예상치입니다 · 상환일 이전 마지막 정기 상환 직후 원금에서 차감 · A는 월상환액 유지(마지막 회차 보정), B는 다음 회차부터 남은 기간으로 재계산 · 기록된 이력·계획 반영</p>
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
