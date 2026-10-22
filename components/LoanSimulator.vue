<script setup lang="ts">
// 대출 상환 시뮬레이터 — 중도상환(목돈/매월 추가)·금리 변동이 총 이자와 만기를 얼마나 바꾸는지 계산한다.
import { computed, reactive, ref, watch } from 'vue'
import { Line } from 'vue-chartjs'
import '~/utils/chartSetup'
import { useLoans } from '~/composables/useLoans'
import { compare, formatMonths, simulate, type SimScenario } from '~/utils/loanSim'
import { formatGrouped } from '~/utils/format'

const { activeLoans, monthsUntilMaturity } = useLoans()
const fmt = (n: number) => formatGrouped(n, true)
const man = (n: number) => `${Math.round(n / 10000).toLocaleString('ko-KR')}만`

const METHODS = ['원리금균등', '원금균등', '만기일시상환']
const selectedId = ref<string>('')
const base = reactive({ balance: 100_000_000, rate: 4, method: '원리금균등', remainingMonths: 120, monthlyPayment: 0 })
const sc = reactive({ extraMonthly: 0, lumpSum: 0, lumpMonth: 1, rateDelta: 0, feePct: 1.2, after: 'shorten' as 'shorten' | 'reduce' })

function loadLoan(id: string) {
  const l = activeLoans.value.find((x) => x.id === id)
  if (!l) return
  base.balance = l.balance
  base.rate = l.rate
  base.method = METHODS.includes(String(l.repaymentMethod)) ? String(l.repaymentMethod) : '원리금균등'
  base.remainingMonths = Math.max(1, monthsUntilMaturity(l))
  base.monthlyPayment = l.monthlyPayment || 0
}
watch(selectedId, (id) => { if (id) loadLoan(id) })
watch(() => activeLoans.value.map((l) => l.id).join(','), () => {
  if (!selectedId.value && activeLoans.value.length) selectedId.value = activeLoans.value[0].id
  else if (selectedId.value && !activeLoans.value.some((l) => l.id === selectedId.value)) selectedId.value = activeLoans.value[0]?.id ?? ''
}, { immediate: true })

const loan = computed(() => ({ ...base }))
const scenario = computed<SimScenario>(() => ({ ...sc }))
const result = computed(() => compare(loan.value, scenario.value))
const hasScenario = computed(() => sc.extraMonthly > 0 || sc.lumpSum > 0 || sc.rateDelta !== 0)
const valid = computed(() => base.balance > 0 && base.remainingMonths > 0)

// 잔액 추이 차트
const chartData = computed(() => {
  const b = result.value.base.rows, s = result.value.scenario.rows
  const n = Math.max(b.length, s.length)
  const step = Math.max(1, Math.ceil(n / 60))
  const labels: string[] = [], d1: number[] = [], d2: number[] = []
  for (let i = 0; i <= n; i += step) {
    labels.push(i === 0 ? '현재' : `${i}개월`)
    d1.push(i === 0 ? base.balance : (b[i - 1]?.balance ?? 0))
    d2.push(i === 0 ? base.balance : (s[i - 1]?.balance ?? 0))
  }
  return {
    labels,
    datasets: [
      { label: '현재 조건', data: d1, borderColor: '#94a3b8', backgroundColor: '#94a3b8', pointRadius: 0, tension: 0.2, borderWidth: 2, borderDash: [5, 4] },
      { label: '시나리오', data: d2, borderColor: '#2f7bff', backgroundColor: '#2f7bff', pointRadius: 0, tension: 0.2, borderWidth: 2.5 }
    ]
  }
})
const chartOptions = {
  responsive: true, maintainAspectRatio: false, interaction: { mode: 'index' as const, intersect: false },
  plugins: { legend: { position: 'bottom' as const, labels: { usePointStyle: true, boxWidth: 12 } }, tooltip: { callbacks: { label: (c: any) => `${c.dataset.label}: ${Math.round(Number(c.parsed.y)).toLocaleString('ko-KR')}원` } } },
  scales: {
    y: { beginAtZero: true, border: { display: false }, grid: { color: '#e3e8f0', borderDash: [3, 4] }, ticks: { color: '#566074', callback: (v: any) => man(Number(v)) } },
    x: { border: { display: false }, grid: { display: false }, ticks: { color: '#566074', maxTicksLimit: 8 } }
  }
}

// 연도별 요약 (시나리오 기준)
const yearly = computed(() => {
  const rows = result.value.scenario.rows
  const out: { year: number; principal: number; interest: number; balance: number }[] = []
  for (const r of rows) {
    const y = Math.ceil(r.month / 12)
    let o = out.find((x) => x.year === y)
    if (!o) { o = { year: y, principal: 0, interest: 0, balance: 0 }; out.push(o) }
    o.principal += r.principal; o.interest += r.interest; o.balance = r.balance
  }
  return out
})

// 빠른 비교: 목돈 / 매월 추가 금액별 효과 (현재 수수료율·처리 방식 사용)
const quickLump = computed(() => {
  const unit = base.balance >= 200_000_000 ? 10_000_000 : base.balance >= 50_000_000 ? 5_000_000 : 1_000_000
  return [1, 2, 5, 10].map((k) => unit * k).filter((a) => a < base.balance).map((amount) => {
    const r = compare(loan.value, { lumpSum: amount, lumpMonth: 1, feePct: sc.feePct, after: sc.after })
    return { amount, ...r, months: r.monthsSaved }
  })
})
const quickExtra = computed(() => {
  const unit = base.balance >= 200_000_000 ? 500_000 : base.balance >= 50_000_000 ? 200_000 : 50_000
  return [1, 2, 4].map((k) => unit * k).map((amount) => {
    const r = compare(loan.value, { extraMonthly: amount, feePct: sc.feePct, after: sc.after })
    return { amount, ...r, months: r.monthsSaved }
  })
})
const amountText = (n: number) => `${fmt(n)}원`
const savedClass = (n: number) => (n > 0 ? 'text-emerald-700' : n < 0 ? 'text-rose-600' : 'text-slate-500')
const rateOnly = computed(() => simulate(loan.value, { rateDelta: sc.rateDelta }))
</script>

<template>
  <section class="card">
    <div class="flex items-start justify-between flex-wrap gap-2 mb-4">
      <div>
        <h3 class="text-lg font-extrabold text-slate-900">상환 시뮬레이터</h3>
        <p class="text-sm text-slate-500">중도상환이나 금리 변동이 총 이자와 만기를 얼마나 바꾸는지 미리 계산해 봅니다. (저장되지 않는 계산용 화면입니다)</p>
      </div>
    </div>

    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <!-- 현재 조건 -->
      <div class="rounded-xl border border-slate-200 p-4">
        <div class="flex items-center justify-between mb-3">
          <b class="text-sm text-slate-900">① 현재 조건</b>
          <select v-model="selectedId" class="x-input !w-auto !h-9 text-xs" aria-label="대출 선택">
            <option value="">직접 입력</option>
            <option v-for="l in activeLoans" :key="l.id" :value="l.id">{{ l.institution }} {{ l.product }}</option>
          </select>
        </div>
        <div class="grid grid-cols-2 gap-x-3 gap-y-3">
          <div class="x-field col-span-2"><span class="x-label">대출 잔액</span>
            <div class="relative"><CommaInput v-model="base.balance" placeholder="0" class="x-input text-right tabular-nums !pr-9" /><i class="absolute right-3 top-0 h-10 flex items-center text-xs not-italic text-slate-400 pointer-events-none">원</i></div>
            <KoAmount :value="base.balance" />
          </div>
          <label class="x-field"><span class="x-label">연 금리 (%)</span><input v-model.number="base.rate" type="number" step="0.01" min="0" class="x-input text-right tabular-nums" /></label>
          <label class="x-field"><span class="x-label">남은 기간 (개월)</span><input v-model.number="base.remainingMonths" type="number" min="1" max="600" class="x-input text-right tabular-nums" /></label>
          <label class="x-field"><span class="x-label">상환방식</span><select v-model="base.method" class="x-input"><option v-for="m in METHODS" :key="m" :value="m">{{ m }}</option></select></label>
          <div class="x-field"><span class="x-label">월 상환액 (원리금균등)</span>
            <div class="relative"><CommaInput v-model="base.monthlyPayment" placeholder="자동 계산" class="x-input text-right tabular-nums !pr-9" /><i class="absolute right-3 top-0 h-10 flex items-center text-xs not-italic text-slate-400 pointer-events-none">원</i></div>
          </div>
        </div>
        <p class="text-[11px] text-slate-400 mt-2">월 상환액을 비우면 잔액·금리·기간으로 계산합니다. 원금균등·만기일시상환은 월 상환액을 쓰지 않습니다.</p>
      </div>

      <!-- 시나리오 -->
      <div class="rounded-xl border border-brand-200 bg-brand-50/40 p-4">
        <b class="text-sm text-slate-900">② 시나리오</b>
        <div class="grid grid-cols-2 gap-x-3 gap-y-3 mt-3">
          <div class="x-field"><span class="x-label">매월 추가 납입</span>
            <div class="relative"><CommaInput v-model="sc.extraMonthly" placeholder="0" class="x-input text-right tabular-nums !pr-9" /><i class="absolute right-3 top-0 h-10 flex items-center text-xs not-italic text-slate-400 pointer-events-none">원</i></div>
            <KoAmount :value="sc.extraMonthly" />
          </div>
          <div class="x-field"><span class="x-label">목돈 상환</span>
            <div class="relative"><CommaInput v-model="sc.lumpSum" placeholder="0" class="x-input text-right tabular-nums !pr-9" /><i class="absolute right-3 top-0 h-10 flex items-center text-xs not-italic text-slate-400 pointer-events-none">원</i></div>
            <KoAmount :value="sc.lumpSum" />
          </div>
          <label class="x-field"><span class="x-label">목돈 상환 시점 (몇 개월 뒤)</span><input v-model.number="sc.lumpMonth" type="number" min="1" :max="base.remainingMonths" class="x-input text-right tabular-nums" /></label>
          <label class="x-field"><span class="x-label">중도상환수수료율 (%)</span><input v-model.number="sc.feePct" type="number" step="0.1" min="0" class="x-input text-right tabular-nums" /></label>
          <div class="x-field col-span-2">
            <span class="x-label">금리 변동: <b class="text-slate-800 tabular-nums">{{ sc.rateDelta > 0 ? '+' : '' }}{{ sc.rateDelta.toFixed(2) }}%p</b> → 연 {{ Math.max(0, base.rate + sc.rateDelta).toFixed(2) }}%</span>
            <input v-model.number="sc.rateDelta" type="range" min="-3" max="3" step="0.25" class="w-full accent-brand-600" aria-label="금리 변동" />
          </div>
          <div class="x-field col-span-2"><span class="x-label">조기 상환 후</span>
            <div class="x-seg self-start"><button type="button" :class="{ on: sc.after === 'shorten' }" @click="sc.after = 'shorten'">기간 단축 (상환액 유지)</button><button type="button" :class="{ on: sc.after === 'reduce' }" @click="sc.after = 'reduce'">상환액 감소 (기간 유지)</button></div>
          </div>
        </div>
      </div>
    </div>

    <div v-if="!valid" class="x-empty">잔액과 남은 기간을 입력하세요.</div>
    <template v-else>
      <!-- 결과 -->
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-4">
        <div class="x-kpi"><div class="x-kpi-label">현재 조건 총 이자</div><div class="x-kpi-num">{{ fmt(result.base.totalInterest) }}<span class="text-xs font-bold ml-0.5">원</span></div><div class="text-xs text-slate-500">{{ formatMonths(result.base.months) }} 상환</div></div>
        <div class="x-kpi"><div class="x-kpi-label">시나리오 총 이자</div><div class="x-kpi-num text-brand-700">{{ fmt(result.scenario.totalInterest) }}<span class="text-xs font-bold ml-0.5">원</span></div><div class="text-xs text-slate-500">{{ formatMonths(result.scenario.months) }} 상환</div></div>
        <div class="x-kpi"><div class="x-kpi-label">이자 절감 {{ result.interestSaved < 0 ? '(증가)' : '' }}</div><div class="x-kpi-num" :class="savedClass(result.interestSaved)">{{ result.interestSaved < 0 ? '-' : '' }}{{ fmt(Math.abs(result.interestSaved)) }}<span class="text-xs font-bold ml-0.5">원</span></div><div class="text-xs text-slate-500">기간 {{ result.monthsSaved > 0 ? `${formatMonths(result.monthsSaved)} 단축` : result.monthsSaved < 0 ? `${formatMonths(-result.monthsSaved)} 연장` : '변화 없음' }}</div></div>
        <div class="x-kpi"><div class="x-kpi-label">수수료 반영 순절감</div><div class="x-kpi-num" :class="savedClass(result.netSaved)">{{ result.netSaved < 0 ? '-' : '' }}{{ fmt(Math.abs(result.netSaved)) }}<span class="text-xs font-bold ml-0.5">원</span></div><div class="text-xs text-slate-500">수수료 {{ fmt(result.scenario.fee) }}원</div></div>
      </div>
      <p v-if="!hasScenario" class="text-sm text-slate-500 mt-3">② 시나리오에 추가 납입·목돈 상환·금리 변동을 입력하면 비교 결과가 나옵니다.</p>
      <p v-if="sc.rateDelta !== 0" class="text-sm text-slate-600 mt-3">금리만 {{ sc.rateDelta > 0 ? '+' : '' }}{{ sc.rateDelta }}%p 바뀌면 총 이자는 {{ fmt(Math.abs(rateOnly.totalInterest - result.base.totalInterest)) }}원 {{ rateOnly.totalInterest >= result.base.totalInterest ? '늘어' : '줄어' }}납니다 (월 상환액 재계산 기준).</p>
      <p v-if="result.scenario.warning || result.base.warning" class="text-sm text-amber-700 mt-2">⚠ {{ result.scenario.warning || result.base.warning }}</p>

      <div class="h-60 mt-4"><Line :data="chartData" :options="chartOptions" /></div>

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-5">
        <!-- 빠른 비교 -->
        <div>
          <b class="text-sm text-slate-900">목돈을 갚는다면 <span class="text-xs font-medium text-slate-400">(첫 달 말, 수수료율 {{ sc.feePct }}%)</span></b>
          <div class="overflow-x-auto mt-2 rounded-xl border border-slate-200">
            <table class="w-full text-sm tabular-nums"><thead class="bg-slate-50"><tr class="text-left"><th class="x-th">금액</th><th class="x-th text-right">이자 절감</th><th class="x-th text-right">순절감</th><th class="x-th text-right">단축</th></tr></thead>
              <tbody><tr v-for="q in quickLump" :key="q.amount" class="border-t border-slate-100"><td class="x-td font-bold">{{ man(q.amount) }}원</td><td class="x-td text-right" :class="savedClass(q.interestSaved)">{{ amountText(q.interestSaved) }}</td><td class="x-td text-right font-bold" :class="savedClass(q.netSaved)">{{ amountText(q.netSaved) }}</td><td class="x-td text-right text-slate-500">{{ q.months > 0 ? formatMonths(q.months) : '–' }}</td></tr>
              <tr v-if="quickLump.length === 0"><td colspan="4" class="x-td text-center text-slate-400">잔액이 작아 비교할 금액이 없습니다</td></tr></tbody></table>
          </div>
        </div>
        <div>
          <b class="text-sm text-slate-900">매월 더 갚는다면</b>
          <div class="overflow-x-auto mt-2 rounded-xl border border-slate-200">
            <table class="w-full text-sm tabular-nums"><thead class="bg-slate-50"><tr class="text-left"><th class="x-th">추가 납입</th><th class="x-th text-right">이자 절감</th><th class="x-th text-right">순절감</th><th class="x-th text-right">단축</th></tr></thead>
              <tbody><tr v-for="q in quickExtra" :key="q.amount" class="border-t border-slate-100"><td class="x-td font-bold">월 {{ man(q.amount) }}원</td><td class="x-td text-right" :class="savedClass(q.interestSaved)">{{ amountText(q.interestSaved) }}</td><td class="x-td text-right font-bold" :class="savedClass(q.netSaved)">{{ amountText(q.netSaved) }}</td><td class="x-td text-right text-slate-500">{{ q.months > 0 ? formatMonths(q.months) : '–' }}</td></tr></tbody></table>
          </div>
        </div>
      </div>

      <details class="mt-5">
        <summary class="cursor-pointer text-sm font-bold text-slate-700">연도별 상환 내역 (시나리오 기준)</summary>
        <div class="overflow-x-auto mt-2 rounded-xl border border-slate-200">
          <table class="w-full text-sm tabular-nums min-w-[28rem]"><thead class="bg-slate-50"><tr class="text-left"><th class="x-th">연차</th><th class="x-th text-right">상환 원금</th><th class="x-th text-right">이자</th><th class="x-th text-right">연말 잔액</th></tr></thead>
            <tbody><tr v-for="y in yearly" :key="y.year" class="border-t border-slate-100"><td class="x-td">{{ y.year }}년차</td><td class="x-td text-right">{{ fmt(y.principal) }}</td><td class="x-td text-right text-rose-600">{{ fmt(y.interest) }}</td><td class="x-td text-right font-bold">{{ fmt(y.balance) }}</td></tr></tbody></table>
        </div>
      </details>

      <p class="text-[11px] text-slate-400 mt-4 leading-relaxed">
        월 이자 = 잔액 × 연이율 ÷ 12, 상환은 매월 말 1회로 가정한 단순 계산입니다. 실제 대출은 일할 계산·휴일 이연·금리 재산정 주기·수수료 면제 기간에 따라 달라지므로 약정서의 조건으로 확인하세요.
        중도상환수수료 = (목돈 + 추가 납입 원금) × 수수료율로 계산했고, 대부분 상품이 3년 안 상환에만 부과합니다.
      </p>
    </template>
  </section>
</template>
