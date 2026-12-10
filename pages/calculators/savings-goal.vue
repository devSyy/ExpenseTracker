<script setup lang="ts">
// 목표 저축 계산기 (공개 콘텐츠) — 계산은 앱 저축 목표 메뉴와 같은 utils/goalPlan.ts 를 쓴다.
// 빌드 때 기본값으로 계산한 결과까지 HTML로 그려진다. 입력값은 어디에도 저장하지 않는다.
// 이자는 월복리·세전으로 계산한다(본문에 그대로 안내).
import { computed, ref } from 'vue'
import { futureValue, requiredMonthly } from '~/utils/goalPlan'
import { formatMonths } from '~/utils/loanSim'
import { formatEokMan, formatNumber } from '~/utils/format'

definePageMeta({ layout: 'content' })

const MAX_MONTHS = 600

const target = ref<number | null>(50_000_000)
const current = ref<number | null>(5_000_000)
const years = ref<number | null>(3)
const rate = ref<number | null>(3)
const monthly = ref<number | null>(1_000_000)

const n = computed(() => Math.round((years.value ?? 0) * 12))
const valid = computed(() => (target.value ?? 0) > 0 && n.value >= 1 && n.value <= MAX_MONTHS && (rate.value ?? -1) >= 0 && (rate.value ?? 0) <= 30)

/** 지금 저축 속도(monthly)로 목표에 닿는 개월 수. 600개월 안에 못 닿으면 null */
function monthsToReach(cur: number, mon: number, r: number, goal: number): number | null {
  if (cur >= goal) return 0
  for (let m = 1; m <= MAX_MONTHS; m++) if (futureValue(cur, mon, r, m) >= goal) return m
  return null
}

const need = computed(() => (valid.value ? requiredMonthly(current.value ?? 0, target.value!, rate.value ?? 0, n.value) : 0))
const needNoInterest = computed(() => (valid.value ? requiredMonthly(current.value ?? 0, target.value!, 0, n.value) : 0))
const atDeadline = computed(() => (valid.value ? futureValue(current.value ?? 0, monthly.value ?? 0, rate.value ?? 0, n.value) : 0))
const reach = computed(() => (valid.value ? monthsToReach(current.value ?? 0, monthly.value ?? 0, rate.value ?? 0, target.value!) : null))
const interestPart = computed(() => Math.max(0, (target.value ?? 0) - (current.value ?? 0) - need.value * n.value))

/** 해마다 쌓이는 금액 — 필요한 월 저축액을 넣었을 때 */
const yearly = computed(() => {
  if (!valid.value) return []
  const rows: { year: number; paid: number; balance: number }[] = []
  const total = Math.ceil(n.value / 12)
  for (let y = 1; y <= total; y++) {
    const m = Math.min(y * 12, n.value)
    rows.push({ year: y, paid: (current.value ?? 0) + need.value * m, balance: futureValue(current.value ?? 0, need.value, rate.value ?? 0, m) })
  }
  return rows
})

const won = (v: number) => `${formatNumber(v)}원`

// 본문 예시
const ex3 = requiredMonthly(0, 50_000_000, 3, 36)
const ex0 = requiredMonthly(0, 50_000_000, 0, 36)
const ex5y = requiredMonthly(0, 50_000_000, 3, 60)
const exFv10 = futureValue(0, 500_000, 4, 120)

const faqs = [
  { q: '이자는 세금을 뺀 금액인가요?', a: '아니요. 이 계산기는 세전 금리로 월복리 계산합니다. 일반 예금·적금 이자에는 이자소득세 15.4%가 붙으므로 실제로 받는 이자는 계산 결과보다 15% 정도 적습니다. 비과세 계좌가 아니라면 금리를 15% 낮춰 넣어 보세요(예: 3% → 2.54%).' },
  { q: '적금 금리 3%면 이 계산기에 3%를 넣으면 되나요?', a: '적금 광고의 금리는 "매달 넣은 돈이 각각 남은 기간만큼만" 이자를 받는 단리 기준이라, 1년 적금 3%의 실제 이자는 원금 합계의 약 1.6% 수준입니다. 이 계산기는 쌓인 돈 전체에 매달 이자가 붙는 방식이므로 예금·파킹통장처럼 이자가 계속 붙는 상품에 가깝습니다. 적금이라면 금리를 절반쯤으로 넣으면 비슷합니다.' },
  { q: '목표 기간이 너무 길면 물가는요?', a: '10년 뒤 5,000만 원은 지금의 5,000만 원보다 가치가 낮습니다. 물가상승률이 연 2%라면 10년 뒤 같은 물건을 사는 데 약 22% 더 필요합니다. 긴 목표라면 목표 금액을 물가만큼 올려 잡거나, 금리에서 물가상승률을 빼고 계산해 보세요.' },
  { q: '매달 같은 금액을 못 넣으면요?', a: '월 저축액은 평균으로 보면 됩니다. 보너스가 있는 달에 더 넣고 지출이 많은 달에 덜 넣어도, 1년 합계가 월 저축액 × 12에 가까우면 결과도 비슷합니다. 다만 일찍 넣을수록 이자가 붙는 기간이 길어 조금 더 유리합니다.' },
  { q: '입력한 금액이 저장되나요?', a: '아니요. 계산은 지금 보고 있는 브라우저 안에서만 이루어지고, 입력값은 저장하지도 서버로 보내지도 않습니다. 목표를 저장해 두고 매달 진행률을 보고 싶다면 가계부 앱의 저축 목표 메뉴를 쓰면 됩니다.' }
]
</script>

<template>
  <CalcShell slug="savings-goal" :faqs="faqs">
    <template #lead>
      <p>
        "3년 뒤 5,000만 원"처럼 목표가 정해지면 남은 질문은 하나입니다. <b>매달 얼마씩 모아야 하는가.</b>
        목표 금액과 기간, 지금 모아 둔 돈, 예상 금리를 넣으면 필요한 월 저축액을 계산하고, 지금 저축하는 속도로는 언제 목표에 닿는지도 함께 보여 줍니다.
      </p>
    </template>

    <div class="calc-grid">
      <label class="x-field">
        <span class="x-label">목표 금액</span>
        <span class="calc-unit"><CommaInput v-model="target" nullable class="x-input" aria-label="목표 금액(원)" /><span>원</span></span>
        <KoAmount :value="target" compact />
      </label>
      <label class="x-field">
        <span class="x-label">지금 모아 둔 돈</span>
        <span class="calc-unit"><CommaInput v-model="current" nullable class="x-input" aria-label="지금 모아 둔 돈(원)" /><span>원</span></span>
        <KoAmount :value="current" compact />
      </label>
      <label class="x-field">
        <span class="x-label">목표 기간</span>
        <span class="calc-unit"><input v-model.number="years" type="number" inputmode="decimal" step="0.5" min="0.5" max="50" class="x-input" /><span>년</span></span>
      </label>
      <label class="x-field">
        <span class="x-label">연 금리 (세전, 월복리)</span>
        <span class="calc-unit"><input v-model.number="rate" type="number" inputmode="decimal" step="0.1" min="0" max="30" class="x-input" /><span>%</span></span>
      </label>
      <label class="x-field sm:col-span-2">
        <span class="x-label">지금 매달 저축하는 금액 (선택)</span>
        <span class="calc-unit"><CommaInput v-model="monthly" nullable class="x-input" aria-label="지금 매달 저축하는 금액(원)" /><span>원</span></span>
        <span class="calc-hint">넣으면 이 속도로 목표에 언제 닿는지 계산합니다</span>
      </label>
    </div>

    <template v-if="valid">
      <div class="calc-results">
        <div class="x-kpi">
          <div class="x-kpi-label">필요한 월 저축액</div>
          <div class="x-kpi-num">{{ won(Math.ceil(need)) }}</div>
        </div>
        <div class="x-kpi">
          <div class="x-kpi-label">이자로 채워지는 몫</div>
          <div class="x-kpi-num text-emerald-700">{{ formatEokMan(interestPart) }}</div>
        </div>
        <div class="x-kpi col-span-2 sm:col-span-1">
          <div class="x-kpi-label">지금 속도로 도달</div>
          <div class="x-kpi-num">{{ reach === null ? '50년 넘게' : reach === 0 ? '이미 달성' : formatMonths(reach) }}</div>
        </div>
      </div>

      <p class="calc-say" aria-live="polite">
        <template v-if="need <= 0">지금 모아 둔 돈에 이자만 붙어도 {{ formatMonths(n) }} 뒤 목표에 닿습니다.</template>
        <template v-else>
          {{ formatMonths(n) }} 뒤 <b>{{ formatEokMan(target ?? 0) }}</b>을 모으려면 매달 <b>{{ won(Math.ceil(need)) }}</b>씩 저축해야 합니다.
          이자가 없다면 {{ won(Math.ceil(needNoInterest)) }}이 필요하니, 금리 {{ rate }}% 덕분에 매달 {{ won(Math.max(0, Math.ceil(needNoInterest) - Math.ceil(need))) }}씩 덜 넣어도 됩니다.
        </template>
        <template v-if="(monthly ?? 0) > 0">
          지금처럼 매달 {{ won(monthly ?? 0) }}씩 모으면 기한에 {{ formatEokMan(atDeadline) }}이 쌓여
          <template v-if="atDeadline >= (target ?? 0)">목표를 넘깁니다.</template>
          <template v-else>목표보다 {{ formatEokMan((target ?? 0) - atDeadline) }} 모자라고, {{ reach === null ? '50년 안에는 목표에 닿지 못합니다' : `${formatMonths(reach)} 뒤에 목표에 닿습니다` }}.</template>
        </template>
      </p>

      <div class="overflow-x-auto">
        <table class="calc-table">
          <thead><tr><th>연차</th><th>넣은 돈 누계</th><th>쌓인 금액 (세전)</th><th>이자 누계</th></tr></thead>
          <tbody>
            <tr v-for="y in yearly" :key="y.year">
              <td>{{ y.year }}년차</td>
              <td>{{ formatNumber(y.paid) }}</td>
              <td>{{ formatNumber(y.balance) }}</td>
              <td>{{ formatNumber(y.balance - y.paid) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="mt-2 calc-hint">필요한 월 저축액을 매달 넣었을 때의 표입니다.</p>
    </template>
    <p v-else class="mt-6 text-sm text-rose-600">목표 금액, 기간(최대 50년), 금리(0~30%)를 확인해 주세요.</p>

    <template #guide>
      <h2>계산 방법</h2>
      <p>매달 같은 금액을 넣고, 쌓인 돈 전체에 매달 이자가 붙는다고(월복리) 보고 계산합니다. r은 월 이율(연 금리 ÷ 12), n은 개월 수입니다.</p>
      <div class="formula">n개월 뒤 금액 = 지금 모은 돈 × (1+r)^n + 월 저축액 × ((1+r)^n − 1) ÷ r</div>
      <p>필요한 월 저축액은 이 식을 거꾸로 풀어 구합니다. 금리가 0이면 "(목표 − 지금 모은 돈) ÷ 개월 수"와 같습니다.</p>

      <h2>예시: 3년 동안 5,000만 원 모으기</h2>
      <table>
        <thead><tr><th>조건</th><th>필요한 월 저축액</th></tr></thead>
        <tbody>
          <tr><td>3년, 금리 0%</td><td>{{ won(Math.ceil(ex0)) }}</td></tr>
          <tr><td>3년, 금리 3%</td><td>{{ won(Math.ceil(ex3)) }}</td></tr>
          <tr><td>5년, 금리 3%</td><td>{{ won(Math.ceil(ex5y)) }}</td></tr>
        </tbody>
      </table>
      <p>
        3년짜리 목표에서는 금리 3%가 월 저축액을 {{ won(Math.ceil(ex0) - Math.ceil(ex3)) }} 정도 줄여 줄 뿐입니다.
        짧은 목표에서 가장 큰 변수는 금리가 아니라 <b>저축액과 기간</b>입니다. 같은 3% 금리에서 기간을 5년으로 늘리면 월 저축액이 {{ won(Math.ceil(ex5y)) }}으로 크게 줄어듭니다.
      </p>
      <p>
        반대로 기간이 길어지면 이자의 몫이 커집니다. 매달 50만 원씩 연 4%로 10년을 모으면 넣은 돈은 6,000만 원이지만 쌓인 금액은 약
        {{ formatEokMan(exFv10) }}으로, {{ formatEokMan(exFv10 - 60_000_000) }}이 이자입니다(세전). 오래 걸리는 목표일수록 일찍 시작하는 것이 유리한 이유입니다.
      </p>

      <h2>현실적인 목표를 세우는 법</h2>
      <ol>
        <li><b>저축 가능액부터 확인</b> — 최근 3개월 평균 수입에서 고정비와 평균 변동비를 빼면 매달 무리 없이 모을 수 있는 금액이 나옵니다. 필요한 월 저축액이 이보다 크면 기간을 늘리거나 목표를 나누세요.</li>
        <li><b>자동이체로 먼저 떼기</b> — 월급날 바로 저축 계좌로 옮기면 "남으면 저축"보다 훨씬 꾸준해집니다.</li>
        <li><b>비상금은 따로</b> — 생활비 3~6개월 치 비상금을 먼저 만들어 두어야 목표 저축을 중간에 깨지 않습니다.</li>
        <li><b>세후로 다시 보기</b> — 일반 예금·적금 이자에는 15.4%가 과세됩니다. ISA·청년 우대 상품처럼 비과세·분리과세 혜택이 있는 계좌를 쓰면 같은 금리에서 더 많이 남습니다.</li>
      </ol>
      <p>
        매달 얼마를 저축할 수 있는지 모르겠다면 지출을 고정비와 변동비로 나눠 보는 것부터 시작해 보세요.
        <NuxtLink to="/articles/fixed-vs-variable-costs/">고정비와 변동비, 어디서부터 줄여야 효과가 클까</NuxtLink>에서 방법을 정리해 두었습니다.
      </p>
    </template>
  </CalcShell>
</template>
