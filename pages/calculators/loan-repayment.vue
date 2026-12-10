<script setup lang="ts">
// 대출 이자 계산기 (공개 콘텐츠) — 계산은 앱 대출 메뉴와 같은 utils/loanSim.ts 를 쓴다.
// 빌드 때 기본값으로 계산한 결과까지 HTML로 그려진다. 입력값은 어디에도 저장하지 않는다.
import { computed, ref } from 'vue'
import { simulate, formatMonths, type SimResult } from '~/utils/loanSim'
import { formatEokMan, formatNumber } from '~/utils/format'

definePageMeta({ layout: 'content' })

type Method = '원리금균등' | '원금균등' | '만기일시상환'
const METHODS: Method[] = ['원리금균등', '원금균등', '만기일시상환']

const principal = ref<number | null>(300_000_000)
const rate = ref<number | null>(4)
const years = ref<number | null>(30)
const method = ref<Method>('원리금균등')

const valid = computed(() => (principal.value ?? 0) > 0 && (rate.value ?? -1) >= 0 && (rate.value ?? 0) <= 30 && (years.value ?? 0) >= 1 && (years.value ?? 0) <= 50)
const months = computed(() => Math.round((years.value ?? 0) * 12))

function run(m: Method, p = principal.value ?? 0, r = rate.value ?? 0, n = months.value): SimResult {
  return simulate({ balance: p, rate: r, method: m, remainingMonths: n })
}
const results = computed(() => (valid.value ? Object.fromEntries(METHODS.map((m) => [m, run(m)])) as Record<Method, SimResult> : null))
const cur = computed(() => results.value?.[method.value] ?? null)
const first = computed(() => cur.value?.rows[0] ?? null)
const last = computed(() => cur.value?.rows[cur.value.rows.length - 1] ?? null)

/** 연도별 요약 — 원금·이자·연말 잔액 */
const yearly = computed(() => {
  const r = cur.value
  if (!r) return []
  const out: { year: number; principal: number; interest: number; balance: number }[] = []
  for (const row of r.rows) {
    const y = Math.ceil(row.month / 12)
    let e = out[out.length - 1]
    if (!e || e.year !== y) { e = { year: y, principal: 0, interest: 0, balance: 0 }; out.push(e) }
    e.principal += row.principal
    e.interest += row.interest
    e.balance = row.balance
  }
  return out
})
const showAllYears = ref(false)
const yearlyShown = computed(() => (showAllYears.value || yearly.value.length <= 10 ? yearly.value : yearly.value.slice(0, 10)))

const won = (n: number) => `${formatNumber(n)}원`

// 본문 예시 — 기본값과 같은 조건으로 미리 계산해 숫자가 계산기와 어긋나지 않게 한다
const ex = Object.fromEntries(METHODS.map((m) => [m, run(m, 300_000_000, 4, 360)])) as Record<Method, SimResult>
const exRate5 = run('원리금균등', 300_000_000, 5, 360)
const ex20 = run('원리금균등', 300_000_000, 4, 240)

const faqs = [
  { q: '원리금균등과 원금균등 중 어느 쪽이 유리한가요?', a: '같은 금리·기간이라면 총이자는 원금균등이 항상 적습니다. 원금을 빨리 갚아 이자가 붙는 잔액이 빨리 줄기 때문입니다. 다만 초기 월 상환액이 원리금균등보다 커서, 소득 대비 첫해 부담을 감당할 수 있는지가 먼저입니다. 매달 같은 금액으로 예산을 짜기 쉬운 쪽은 원리금균등입니다.' },
  { q: '계산 결과가 은행 상환 스케줄과 조금 다릅니다.', a: '이 계산기는 월 이자를 "잔액 × 연이율 ÷ 12"로 계산합니다. 은행은 실제 일수(30일·31일)로 이자를 일할 계산하고 원 단위를 절사하는 경우가 많아, 회차마다 몇 백 원에서 몇 천 원 정도 차이가 날 수 있습니다. 총이자 규모와 방식 간 비교를 보는 용도로는 충분히 정확합니다.' },
  { q: '변동금리 대출은 어떻게 계산하나요?', a: '현재 금리를 넣어 계산한 뒤, 금리를 1%p 올리거나 내려 다시 계산해 보세요. 두 결과의 차이가 금리 변동 위험의 크기입니다. 실제 변동금리 대출은 보통 6개월 또는 12개월마다 금리가 바뀌고, 그때 남은 기간 기준으로 상환액이 다시 계산됩니다.' },
  { q: '거치 기간이 있는 대출은요?', a: '거치 기간에는 이자만 내고, 거치가 끝난 뒤 남은 기간에 원금을 나눠 갚습니다. 거치 기간이 길수록 원금이 줄지 않은 채 이자를 내는 기간이 길어져 총이자가 늘어납니다. 거치 기간이 있는 대출은 가계부 앱의 주택 메뉴에서 회차별로 계산할 수 있습니다.' },
  { q: '입력한 대출 정보가 저장되거나 전송되나요?', a: '아니요. 계산은 지금 보고 있는 브라우저 안에서만 이루어지고, 입력값은 저장하지도 서버로 보내지도 않습니다. 페이지를 새로 고치면 기본값으로 돌아갑니다.' }
]
</script>

<template>
  <CalcShell slug="loan-repayment" :faqs="faqs">
    <template #lead>
      <p>
        대출을 받기 전에 가장 먼저 확인할 숫자는 <b>매달 얼마를 내야 하는지</b>와 <b>만기까지 이자를 모두 얼마 내는지</b>입니다.
        대출금과 금리, 기간을 넣으면 세 가지 상환 방식(원리금균등·원금균등·만기일시상환)의 월 상환액과 총이자를 한 번에 비교하고,
        고른 방식의 연도별 원금·이자·잔액 표를 보여 줍니다.
      </p>
    </template>

    <div class="calc-grid">
      <label class="x-field">
        <span class="x-label">대출금</span>
        <span class="calc-unit"><CommaInput v-model="principal" nullable class="x-input" aria-label="대출금(원)" /><span>원</span></span>
        <KoAmount :value="principal" compact />
      </label>
      <label class="x-field">
        <span class="x-label">연 금리</span>
        <span class="calc-unit"><input v-model.number="rate" type="number" inputmode="decimal" step="0.05" min="0" max="30" class="x-input" /><span>%</span></span>
        <span class="calc-hint">0~30% 사이</span>
      </label>
      <label class="x-field">
        <span class="x-label">대출 기간</span>
        <span class="calc-unit"><input v-model.number="years" type="number" inputmode="numeric" step="1" min="1" max="50" class="x-input" /><span>년</span></span>
        <span class="calc-hint">1~50년</span>
      </label>
      <div class="x-field">
        <span class="x-label">상환 방식</span>
        <div class="x-seg w-full flex-wrap" role="group" aria-label="상환 방식">
          <button v-for="m in METHODS" :key="m" type="button" class="flex-1" :class="{ on: method === m }" :aria-pressed="method === m" @click="method = m">
            {{ m === '만기일시상환' ? '만기일시' : m }}
          </button>
        </div>
      </div>
    </div>

    <template v-if="cur && first && last">
      <div class="calc-results">
        <div class="x-kpi">
          <div class="x-kpi-label">{{ method === '원리금균등' ? '월 상환액' : '첫 달 상환액' }}</div>
          <div class="x-kpi-num">{{ won(first.payment) }}</div>
        </div>
        <div class="x-kpi">
          <div class="x-kpi-label">총이자</div>
          <div class="x-kpi-num">{{ formatEokMan(cur.totalInterest) }}</div>
        </div>
        <div class="x-kpi col-span-2 sm:col-span-1">
          <div class="x-kpi-label">총 상환액</div>
          <div class="x-kpi-num">{{ formatEokMan(cur.totalPaid) }}</div>
        </div>
      </div>

      <p class="calc-say" aria-live="polite">
        {{ formatEokMan(principal ?? 0) }}을 연 {{ rate }}%로 {{ formatMonths(months) }} 동안 <b>{{ method }}</b> 방식으로 갚으면
        <template v-if="method === '원리금균등'">매달 <b>{{ won(first.payment) }}</b>씩 내고,</template>
        <template v-else-if="method === '원금균등'">첫 달 <b>{{ won(first.payment) }}</b>에서 시작해 마지막 달 {{ won(last.payment) }}까지 줄어들고,</template>
        <template v-else>매달 이자 <b>{{ won(first.payment) }}</b>을 내다가 만기에 원금 {{ formatEokMan(principal ?? 0) }}을 한꺼번에 갚고,</template>
        만기까지 이자로 <b>{{ formatEokMan(cur.totalInterest) }}</b>을 냅니다.
        빌린 돈의 {{ Math.round((cur.totalInterest / (principal || 1)) * 100) }}%에 해당합니다.
      </p>

      <h2 class="mt-8 text-base font-bold text-slate-900">상환 방식 비교</h2>
      <div class="overflow-x-auto">
        <table class="calc-table">
          <thead><tr><th>방식</th><th>첫 달 상환액</th><th>마지막 달</th><th>총이자</th></tr></thead>
          <tbody>
            <tr v-for="m in METHODS" :key="m" :class="{ 'bg-brand-50/60 font-semibold': m === method }">
              <td>{{ m }}</td>
              <td>{{ won(results![m].rows[0]?.payment ?? 0) }}</td>
              <td>{{ won(results![m].rows[results![m].rows.length - 1]?.payment ?? 0) }}</td>
              <td>{{ formatEokMan(results![m].totalInterest) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <h2 class="mt-8 text-base font-bold text-slate-900">연도별 상환 ({{ method }})</h2>
      <div class="overflow-x-auto">
        <table class="calc-table">
          <thead><tr><th>연차</th><th>갚은 원금</th><th>낸 이자</th><th>연말 잔액</th></tr></thead>
          <tbody>
            <tr v-for="y in yearlyShown" :key="y.year">
              <td>{{ y.year }}년차</td>
              <td>{{ formatNumber(y.principal) }}</td>
              <td>{{ formatNumber(y.interest) }}</td>
              <td>{{ formatNumber(y.balance) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <button v-if="yearly.length > 10" type="button" class="mt-3 x-btn-sm" @click="showAllYears = !showAllYears">
        {{ showAllYears ? '10년차까지만 보기' : `${yearly.length}년차까지 모두 보기` }}
      </button>
    </template>
    <p v-else class="mt-6 text-sm text-rose-600">대출금, 금리(0~30%), 기간(1~50년)을 확인해 주세요.</p>

    <template #guide>
      <h2>상환 방식 세 가지, 무엇이 다른가</h2>
      <p>
        세 방식은 <b>원금을 언제 갚느냐</b>만 다릅니다. 이자는 어느 방식이든 "그 달 남은 원금 × 월 이율"로 붙기 때문에,
        원금을 일찍 갚을수록 이자가 붙는 잔액이 빨리 줄어 총이자가 적어집니다.
      </p>
      <ul>
        <li><b>원리금균등</b> — 원금과 이자를 합친 금액이 매달 같습니다. 초반에는 이자 비중이 크고 원금은 조금씩 줄다가, 뒤로 갈수록 원금 비중이 커집니다. 주택담보대출에서 가장 흔한 방식입니다.</li>
        <li><b>원금균등</b> — 원금을 매달 같은 금액으로 나눠 갚고, 이자는 남은 잔액에 붙습니다. 첫 달 부담이 가장 크고 매달 조금씩 줄어듭니다.</li>
        <li><b>만기일시상환</b> — 기간 내내 이자만 내고 원금은 만기에 한꺼번에 갚습니다. 월 부담은 가장 작지만 잔액이 줄지 않아 총이자가 가장 많습니다. 신용대출·전세자금대출에서 주로 씁니다.</li>
      </ul>

      <h2>3억 원, 연 4%, 30년으로 비교해 보면</h2>
      <p>계산기 기본값과 같은 조건입니다. 같은 돈을 같은 금리로 빌려도 갚는 방식에 따라 이자가 크게 달라집니다.</p>
      <table>
        <thead><tr><th>방식</th><th>첫 달 상환액</th><th>총이자</th></tr></thead>
        <tbody>
          <tr v-for="m in METHODS" :key="m">
            <td>{{ m }}</td>
            <td>{{ won(ex[m].rows[0]!.payment) }}</td>
            <td>{{ formatEokMan(ex[m].totalInterest) }}</td>
          </tr>
        </tbody>
      </table>
      <p>
        원금균등은 원리금균등보다 총이자가 <b>{{ formatEokMan(ex['원리금균등'].totalInterest - ex['원금균등'].totalInterest) }}</b> 적지만,
        첫 달에 <b>{{ won(ex['원금균등'].rows[0]!.payment - ex['원리금균등'].rows[0]!.payment) }}</b>을 더 내야 합니다.
        만기일시상환은 월 부담이 {{ won(ex['만기일시상환'].rows[0]!.payment) }}으로 가장 작지만, 30년 동안 원금이 한 푼도 줄지 않아 이자가 원금보다 많습니다.
      </p>

      <h2>금리 1%p와 기간 10년이 만드는 차이</h2>
      <p>
        같은 3억 원 원리금균등 대출에서 금리가 4%에서 5%로 1%p만 올라도 월 상환액은
        {{ won(ex['원리금균등'].rows[0]!.payment) }}에서 {{ won(exRate5.rows[0]!.payment) }}으로 늘고,
        총이자는 <b>{{ formatEokMan(exRate5.totalInterest - ex['원리금균등'].totalInterest) }}</b> 늘어납니다.
        반대로 기간을 30년에서 20년으로 줄이면 월 상환액은 {{ won(ex20.rows[0]!.payment) }}으로 커지지만 총이자는
        <b>{{ formatEokMan(ex['원리금균등'].totalInterest - ex20.totalInterest) }}</b> 줄어듭니다.
        월 상환액을 감당할 수 있는 범위에서 기간을 짧게 잡을수록 이자 부담이 빠르게 줄어듭니다.
      </p>

      <h2>계산 방법</h2>
      <p>원리금균등 월 상환액은 아래 공식으로 구합니다. r은 월 이율(연 금리 ÷ 12), n은 전체 개월 수입니다.</p>
      <div class="formula">월 상환액 = 대출금 × r × (1+r)^n ÷ ((1+r)^n − 1)</div>
      <p>
        원금균등은 매달 갚는 원금이 "대출금 ÷ n"으로 같고, 그 달 이자는 "남은 잔액 × r"입니다. 만기일시상환은 매달 "대출금 × r"을 내고 마지막 달에 원금을 함께 갚습니다.
        이 계산기는 매달 말 한 번 상환한다고 보고 월 단위로 이자를 계산합니다. 실제 대출은 상환일 사이 실제 일수로 이자를 계산하므로 회차별 금액이 조금 다를 수 있습니다.
      </p>

      <h2>결과를 볼 때 확인할 것</h2>
      <ul>
        <li><b>월 상환액이 소득의 몇 %인지</b> — 매달 갚는 원리금이 세후 월 소득의 30~40%를 넘으면 금리가 오르거나 소득이 줄 때 버티기 어렵습니다.</li>
        <li><b>연도별 잔액</b> — 원리금균등은 초반 몇 년 동안 잔액이 생각보다 천천히 줄어듭니다. 몇 년 뒤 집을 팔거나 갈아탈 계획이라면 그 시점 잔액을 확인해 두세요.</li>
        <li><b>중도상환 계획</b> — 목돈이 생길 때 일부를 미리 갚을 생각이라면 <NuxtLink to="/calculators/prepayment/">중도상환 계산기</NuxtLink>로 수수료를 빼고도 이득인지 확인할 수 있습니다.</li>
      </ul>
    </template>
  </CalcShell>
</template>
