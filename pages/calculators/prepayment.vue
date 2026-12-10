<script setup lang="ts">
// 대출 중도상환 계산기 (공개 콘텐츠) — 계산은 앱 대출 메뉴와 같은 utils/loanSim.ts 의 compare() 를 쓴다.
// 빌드 때 기본값으로 계산한 결과까지 HTML로 그려진다. 입력값은 어디에도 저장하지 않는다.
import { computed, ref } from 'vue'
import { compare, formatMonths, type SimCompare } from '~/utils/loanSim'
import { formatEokMan, formatNumber } from '~/utils/format'

definePageMeta({ layout: 'content' })

type Method = '원리금균등' | '원금균등'
const METHODS: Method[] = ['원리금균등', '원금균등']

const balance = ref<number | null>(100_000_000)
const rate = ref<number | null>(4)
const years = ref<number | null>(20)
const method = ref<Method>('원리금균등')
const lump = ref<number | null>(20_000_000)
const lumpMonth = ref<number | null>(1)
const feeRate = ref<number | null>(0.6)
const elapsedYears = ref<number | null>(1)

/** 중도상환수수료 면제까지의 기간(년) — 대부분의 대출이 실행 후 3년 */
const FEE_YEARS = 3
/** 잔존기간 비례: 수수료율 × (3년 − 경과기간) ÷ 3년. 3년이 지나면 0 */
function effectiveFeePct(ratePct: number, elapsed: number): number {
  return Math.max(0, ratePct) * Math.max(0, FEE_YEARS - Math.max(0, elapsed)) / FEE_YEARS
}

const months = computed(() => Math.round((years.value ?? 0) * 12))
const valid = computed(() =>
  (balance.value ?? 0) > 0 && (rate.value ?? -1) >= 0 && (rate.value ?? 0) <= 30 &&
  months.value >= 1 && months.value <= 600 && (lump.value ?? 0) > 0 &&
  (lumpMonth.value ?? 0) >= 1 && (lumpMonth.value ?? 0) <= months.value && (feeRate.value ?? 0) >= 0
)
const feePct = computed(() => effectiveFeePct(feeRate.value ?? 0, elapsedYears.value ?? 0))
const lumpPaid = computed(() => Math.min(lump.value ?? 0, balance.value ?? 0))

function run(after: 'shorten' | 'reduce'): SimCompare {
  return compare(
    { balance: balance.value ?? 0, rate: rate.value ?? 0, method: method.value, remainingMonths: months.value },
    { lumpSum: lump.value ?? 0, lumpMonth: lumpMonth.value ?? 1, feePct: feePct.value, after }
  )
}
const shorten = computed(() => (valid.value ? run('shorten') : null))
const reduce = computed(() => (valid.value ? run('reduce') : null))
/** 상환 직후 달의 정기 상환액 — '월 상환액 줄이기'에서 얼마나 줄었는지 */
const payAfter = (c: SimCompare) => c.scenario.rows[(lumpMonth.value ?? 1)]?.payment ?? 0
const payBefore = (c: SimCompare) => c.base.rows[(lumpMonth.value ?? 1)]?.payment ?? 0
/** 아낀 이자를 중도상환액으로 나눈 값 — 1원을 미리 갚아 아낀 이자 */
const perWon = computed(() => (shorten.value && lumpPaid.value ? shorten.value.interestSaved / lumpPaid.value : 0))

const won = (n: number) => `${formatNumber(n)}원`

// 본문 예시 — 기본값과 같은 조건(1억·4%·20년·2천만 원)으로 미리 계산
const exLoan = { balance: 100_000_000, rate: 4, method: '원리금균등', remainingMonths: 240 }
const exShort = compare(exLoan, { lumpSum: 20_000_000, lumpMonth: 1, after: 'shorten' })
const exReduce = compare(exLoan, { lumpSum: 20_000_000, lumpMonth: 1, after: 'reduce' })
const exLate = compare(exLoan, { lumpSum: 20_000_000, lumpMonth: 121, after: 'shorten' })

const faqs = [
  { q: '"기간 줄이기"와 "월 상환액 줄이기" 중 무엇을 골라야 하나요?', a: '총이자를 가장 많이 아끼는 쪽은 기간 줄이기입니다. 원금이 빨리 줄어 이자가 붙는 기간 자체가 짧아지기 때문입니다. 반대로 월 상환액 줄이기는 매달 현금 여유가 생겨 생활비나 다른 저축에 돌릴 수 있습니다. 은행에 따라 한 방식만 지원하는 상품도 있으니 상환 전에 확인하세요.' },
  { q: '중도상환수수료는 어떻게 계산되나요?', a: '대부분의 대출은 실행 후 3년 안에 미리 갚을 때 "중도상환 금액 × 수수료율 × 남은 기간 ÷ 3년"으로 수수료를 받습니다. 3년이 지나면 면제되는 경우가 많습니다. 2025년부터는 실제 비용만 수수료에 반영하도록 제도가 바뀌어 예전보다 낮아졌지만, 상품마다 다르므로 약정서의 수수료율을 넣어 계산하세요.' },
  { q: '중도상환과 예금·투자 중 어느 쪽이 나은가요?', a: '대출 금리는 세금도 위험도 없는 확정 수익률과 같습니다. 예금 이자에는 15.4% 이자소득세가 붙으므로, 대출 금리가 세후 예금 금리보다 높다면 단순 수익률로는 중도상환이 유리합니다. 다만 갚은 돈은 다시 꺼내 쓰기 어려우니 생활비 3~6개월 치 비상금은 먼저 남겨 두세요.' },
  { q: '같은 돈이면 언제 갚는 게 좋은가요?', a: '빨리 갚을수록 아끼는 이자가 큽니다. 남은 기간이 길수록 그 원금에 붙었을 이자가 많기 때문입니다. 단, 대출 실행 후 3년이 거의 다 되었다면 수수료가 면제되는 시점까지 몇 달 기다리는 편이 나을 수 있습니다. 상환 시점을 바꿔 가며 계산해 보세요.' },
  { q: '입력한 대출 정보가 저장되나요?', a: '아니요. 계산은 지금 보고 있는 브라우저 안에서만 이루어지고, 입력값은 저장하지도 서버로 보내지도 않습니다.' }
]
</script>

<template>
  <CalcShell slug="prepayment" :faqs="faqs">
    <template #lead>
      <p>
        성과급이나 적금 만기로 목돈이 생기면 "대출을 먼저 갚을까?"를 고민하게 됩니다. 남은 대출 조건과 갚을 금액을 넣으면
        <b>기간을 줄이는 경우</b>와 <b>월 상환액을 줄이는 경우</b> 각각 이자를 얼마나 아끼는지, 중도상환수수료를 빼고 실제로 남는 이득이 얼마인지 계산합니다.
      </p>
    </template>

    <h2 class="text-sm font-bold text-slate-900">지금 남은 대출</h2>
    <div class="calc-grid mt-3">
      <label class="x-field">
        <span class="x-label">남은 대출 잔액</span>
        <span class="calc-unit"><CommaInput v-model="balance" nullable class="x-input" aria-label="남은 대출 잔액(원)" /><span>원</span></span>
        <KoAmount :value="balance" compact />
      </label>
      <label class="x-field">
        <span class="x-label">연 금리</span>
        <span class="calc-unit"><input v-model.number="rate" type="number" inputmode="decimal" step="0.05" min="0" max="30" class="x-input" /><span>%</span></span>
      </label>
      <label class="x-field">
        <span class="x-label">남은 기간</span>
        <span class="calc-unit"><input v-model.number="years" type="number" inputmode="decimal" step="0.5" min="0.5" max="50" class="x-input" /><span>년</span></span>
      </label>
      <div class="x-field">
        <span class="x-label">상환 방식</span>
        <div class="x-seg w-full" role="group" aria-label="상환 방식">
          <button v-for="m in METHODS" :key="m" type="button" class="flex-1" :class="{ on: method === m }" :aria-pressed="method === m" @click="method = m">{{ m }}</button>
        </div>
      </div>
    </div>

    <h2 class="mt-6 text-sm font-bold text-slate-900">미리 갚을 금액</h2>
    <div class="calc-grid mt-3">
      <label class="x-field">
        <span class="x-label">중도상환 금액</span>
        <span class="calc-unit"><CommaInput v-model="lump" nullable class="x-input" aria-label="중도상환 금액(원)" /><span>원</span></span>
        <KoAmount :value="lump" compact />
      </label>
      <label class="x-field">
        <span class="x-label">상환 시점</span>
        <span class="calc-unit"><input v-model.number="lumpMonth" type="number" inputmode="numeric" step="1" min="1" class="x-input" /><span>개월</span></span>
        <span class="calc-hint">몇 개월 뒤에 갚을지. 1 = 다음 달 상환일에 함께 갚음</span>
      </label>
      <label class="x-field">
        <span class="x-label">중도상환수수료율</span>
        <span class="calc-unit"><input v-model.number="feeRate" type="number" inputmode="decimal" step="0.1" min="0" max="5" class="x-input" /><span>%</span></span>
        <span class="calc-hint">약정서에 적힌 비율. 없으면 0</span>
      </label>
      <label class="x-field">
        <span class="x-label">대출 받은 지</span>
        <span class="calc-unit"><input v-model.number="elapsedYears" type="number" inputmode="decimal" step="0.5" min="0" class="x-input" /><span>년</span></span>
        <span class="calc-hint">3년이 지나면 수수료 면제로 계산</span>
      </label>
    </div>

    <template v-if="shorten && reduce">
      <div class="calc-results">
        <div class="x-kpi">
          <div class="x-kpi-label">아끼는 이자 (기간 단축)</div>
          <div class="x-kpi-num text-emerald-700">{{ formatEokMan(shorten.interestSaved) }}</div>
        </div>
        <div class="x-kpi">
          <div class="x-kpi-label">중도상환수수료</div>
          <div class="x-kpi-num">{{ won(shorten.scenario.fee) }}</div>
        </div>
        <div class="x-kpi col-span-2 sm:col-span-1">
          <div class="x-kpi-label">수수료 뺀 순이득</div>
          <div class="x-kpi-num" :class="shorten.netSaved >= 0 ? 'text-emerald-700' : 'text-rose-600'">{{ formatEokMan(shorten.netSaved) }}</div>
        </div>
      </div>

      <p class="calc-say" aria-live="polite">
        {{ formatEokMan(lumpPaid) }}을 {{ lumpMonth }}개월 뒤에 미리 갚고 <b>기간을 줄이면</b> 상환이
        <b>{{ formatMonths(shorten.monthsSaved) }}</b> 빨리 끝나고 이자를 <b>{{ formatEokMan(shorten.interestSaved) }}</b> 아낍니다.
        <b>월 상환액을 줄이면</b> 다음 달부터 매달 {{ won(payBefore(reduce) - payAfter(reduce)) }}씩 덜 내고, 이자는 {{ formatEokMan(reduce.interestSaved) }} 아낍니다.
        <template v-if="shorten.scenario.fee > 0">수수료 {{ won(shorten.scenario.fee) }}(적용 수수료율 {{ feePct.toFixed(2) }}%)을 빼도 {{ shorten.netSaved >= 0 ? '이득입니다' : '손해입니다' }}.</template>
        <template v-else>수수료는 없는 것으로 계산했습니다.</template>
        미리 갚은 1만 원당 이자 약 {{ formatNumber(perWon * 10000) }}원을 아끼는 셈입니다.
      </p>

      <div class="overflow-x-auto">
        <table class="calc-table">
          <thead><tr><th>구분</th><th>상환 후 월 상환액</th><th>남은 기간</th><th>앞으로 낼 이자</th><th>아끼는 이자</th></tr></thead>
          <tbody>
            <tr>
              <td>미리 갚지 않음</td>
              <td>{{ won(payBefore(shorten)) }}</td>
              <td>{{ formatMonths(shorten.base.months) }}</td>
              <td>{{ formatEokMan(shorten.base.totalInterest) }}</td>
              <td>—</td>
            </tr>
            <tr class="bg-emerald-50/60">
              <td>기간 줄이기</td>
              <td>{{ won(payAfter(shorten)) }}</td>
              <td>{{ formatMonths(shorten.scenario.months) }}</td>
              <td>{{ formatEokMan(shorten.scenario.totalInterest) }}</td>
              <td class="font-semibold">{{ formatEokMan(shorten.interestSaved) }}</td>
            </tr>
            <tr>
              <td>월 상환액 줄이기</td>
              <td>{{ won(payAfter(reduce)) }}</td>
              <td>{{ formatMonths(reduce.scenario.months) }}</td>
              <td>{{ formatEokMan(reduce.scenario.totalInterest) }}</td>
              <td class="font-semibold">{{ formatEokMan(reduce.interestSaved) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="mt-2 calc-hint">원금균등은 상환 후 첫 달 금액입니다. 매달 조금씩 줄어듭니다.</p>
    </template>
    <p v-else class="mt-6 text-sm text-rose-600">잔액·금리(0~30%)·남은 기간·중도상환 금액을 확인하고, 상환 시점은 남은 기간 안으로 넣어 주세요.</p>

    <template #guide>
      <h2>중도상환으로 아끼는 이자는 어떻게 생기나</h2>
      <p>
        대출 이자는 매달 "남은 원금 × 월 이율"로 붙습니다. 원금을 미리 갚으면 그 금액에 앞으로 붙었을 이자가 사라집니다.
        그래서 중도상환은 <b>대출 금리만큼의 확정 수익</b>과 같습니다. 금리 4% 대출을 갚는 것은 세금도 원금 손실도 없는 연 4% 상품에 넣는 것과 비슷합니다.
        예금 이자에는 이자소득세 15.4%가 붙으므로, 연 3% 예금의 세후 수익률은 약 2.54%입니다.
      </p>

      <h2>예시: 1억 원, 연 4%, 남은 기간 20년에서 2,000만 원을 갚으면</h2>
      <p>계산기 기본값과 같은 조건(원리금균등, 수수료 제외)입니다.</p>
      <table>
        <thead><tr><th>구분</th><th>상환 후 월 상환액</th><th>남은 기간</th><th>아끼는 이자</th></tr></thead>
        <tbody>
          <tr><td>미리 갚지 않음</td><td>{{ won(exShort.base.rows[1]!.payment) }}</td><td>{{ formatMonths(exShort.base.months) }}</td><td>—</td></tr>
          <tr><td>기간 줄이기</td><td>{{ won(exShort.scenario.rows[1]!.payment) }}</td><td>{{ formatMonths(exShort.scenario.months) }}</td><td>{{ formatEokMan(exShort.interestSaved) }}</td></tr>
          <tr><td>월 상환액 줄이기</td><td>{{ won(exReduce.scenario.rows[1]!.payment) }}</td><td>{{ formatMonths(exReduce.scenario.months) }}</td><td>{{ formatEokMan(exReduce.interestSaved) }}</td></tr>
        </tbody>
      </table>
      <p>
        같은 2,000만 원을 갚아도 기간을 줄이는 쪽이 이자를 <b>{{ formatEokMan(exShort.interestSaved - exReduce.interestSaved) }}</b> 더 아낍니다.
        월 상환액을 줄이는 쪽은 매달 낼 돈이 줄어 현금 여유가 생기는 대신, 줄어든 원금에도 20년 동안 이자가 계속 붙습니다.
      </p>
      <p>
        시점도 중요합니다. 같은 2,000만 원을 10년이 지난 뒤(121개월째)에 갚으면 기간을 줄여도 아끼는 이자는
        {{ formatEokMan(exLate.interestSaved) }}으로, 지금 갚을 때의 {{ Math.round((exLate.interestSaved / exShort.interestSaved) * 100) }}% 수준입니다.
        남은 기간이 짧을수록 그 원금에 붙었을 이자도 적기 때문입니다.
      </p>

      <h2>중도상환수수료 계산</h2>
      <p>대부분의 대출은 실행 후 3년 안에 미리 갚으면 남은 기간에 비례해 수수료를 받습니다.</p>
      <div class="formula">수수료 = 중도상환 금액 × 수수료율 × (3년 − 대출 후 경과 기간) ÷ 3년</div>
      <p>
        예를 들어 수수료율 0.6%인 대출을 받은 지 1년 만에 2,000만 원을 갚으면 2,000만 원 × 0.6% × 2/3 = 8만 원입니다.
        2025년부터 금융회사가 실제로 드는 비용만 수수료에 반영하도록 제도가 바뀌어 예전보다 낮아졌지만, 상품마다 수수료율과 면제 기간이 다르니 약정서나 은행 앱에서 확인하세요.
        아낄 이자보다 수수료가 크거나, 면제 시점이 몇 달 남지 않았다면 기다렸다 갚는 편이 나을 수 있습니다.
      </p>

      <h2>갚기 전에 확인할 것</h2>
      <ol>
        <li><b>비상금</b> — 생활비 3~6개월 치는 바로 꺼낼 수 있게 남겨 둡니다. 갚은 돈은 다시 빌리기 어렵습니다.</li>
        <li><b>더 비싼 빚</b> — 신용대출·카드론처럼 금리가 높은 빚이 있다면 그쪽부터 갚습니다.</li>
        <li><b>세제 혜택</b> — 장기주택저당차입금 이자상환액 소득공제를 받고 있다면 이자가 줄어든 만큼 공제도 줄어듭니다. 실질 금리를 조금 낮게 보고 비교하세요.</li>
        <li><b>변동금리</b> — 앞으로 금리가 오를수록 중도상환의 가치가 커지고, 내리면 작아집니다.</li>
      </ol>
      <p>
        더 자세한 판단 기준은 <NuxtLink to="/articles/mortgage-prepayment/">주택담보대출 중도상환, 할까 말까</NuxtLink>에 정리해 두었습니다.
        대출 전체의 상환 일정은 <NuxtLink to="/calculators/loan-repayment/">대출 이자 계산기</NuxtLink>에서 볼 수 있습니다.
      </p>
    </template>
  </CalcShell>
</template>
