<script setup lang="ts">
// 신용카드 소득공제 계산기 (공개 콘텐츠) — 계산은 앱 카드 메뉴와 같은 utils/cardDeduction.ts · deductionRules.ts 를 쓴다.
// 빌드 때 기본값으로 계산한 결과까지 HTML로 그려진다. 입력값은 어디에도 저장하지 않는다.
// 기준 연도를 바꾸면 RULE_YEAR 와 utils/calculators.ts 의 제목·reviewed 를 함께 고친다.
import { computed, ref } from 'vue'
import {
  computeDeduction, taxSaving, spendToFillBase, spendToFillExtra, emptyAmounts,
  DEFAULT_MARGINAL_RATE_PCT, type BucketAmounts, type DeductionResult
} from '~/utils/cardDeduction'
import { rulesFor, baseLimitFor, extraLimitFor, RATED_BUCKETS, type RatedBucket } from '~/utils/deductionRules'
import { formatEokMan, formatNumber } from '~/utils/format'

definePageMeta({ layout: 'content' })

const RULE_YEAR = 2026
const rules = rulesFor(RULE_YEAR).rules

const LABEL: Record<RatedBucket, string> = {
  credit: '신용카드',
  debit: '체크카드·현금영수증',
  culture: '도서·공연·박물관 등 문화비',
  market: '전통시장',
  transit: '대중교통'
}
/** 지방소득세 포함 한계세율 — 과세표준 구간 */
const TAX_RATES = [
  { pct: 6.6, label: '6.6% (과세표준 1,400만 원 이하)' },
  { pct: 16.5, label: '16.5% (1,400만~5,000만 원)' },
  { pct: 26.4, label: '26.4% (5,000만~8,800만 원)' },
  { pct: 38.5, label: '38.5% (8,800만~1억 5,000만 원)' },
  { pct: 41.8, label: '41.8% (1억 5,000만~3억 원)' },
  { pct: 44, label: '44% (3억~5억 원)' },
  { pct: 46.2, label: '46.2% (5억~10억 원)' },
  { pct: 49.5, label: '49.5% (10억 원 초과)' }
]

const salary = ref<number | null>(50_000_000)
const usage = ref<Record<RatedBucket, number | null>>({ credit: 15_000_000, debit: 5_000_000, culture: 0, market: 500_000, transit: 600_000 })
const children = ref(0)
const taxRate = ref(DEFAULT_MARGINAL_RATE_PCT)

function calc(sal: number, u: Partial<Record<RatedBucket, number | null>>, kids: number): DeductionResult {
  const amounts: BucketAmounts = emptyAmounts()
  for (const b of RATED_BUCKETS) amounts[b] = Math.max(0, u[b] ?? 0)
  return computeDeduction(amounts, sal, rules, kids)
}

const valid = computed(() => (salary.value ?? 0) > 0)
const result = computed(() => (valid.value ? calc(salary.value!, usage.value, children.value) : null))
const saving = computed(() => (result.value ? taxSaving(result.value.deduction, taxRate.value) : 0))
const cultureOk = computed(() => rules.cultureMaxSalary === null || (salary.value ?? 0) <= rules.cultureMaxSalary)

/** 상태별 다음 한 걸음 */
const advice = computed(() => {
  const r = result.value
  if (!r) return ''
  switch (r.status) {
    case 'belowThreshold':
      return `아직 문턱(총급여의 25%, ${formatEokMan(r.threshold)})에 ${formatEokMan(r.remainingToThreshold)} 못 미쳐 공제가 없습니다. 문턱을 넘기 전까지는 공제율보다 할인·적립 혜택이 큰 신용카드를 쓰는 편이 낫습니다.`
    case 'baseRoom':
      return `기본한도 ${formatEokMan(r.baseLimit)}까지 공제가 ${formatEokMan(r.baseRoom)} 남았습니다. 체크카드·현금영수증으로 ${formatEokMan(spendToFillBase(r, rules, 'debit'))}을 더 쓰면 기본한도를 채웁니다(신용카드라면 ${formatEokMan(spendToFillBase(r, rules, 'credit'))}).`
    case 'extraRoom': {
      const m = spendToFillExtra(r, rules, 'market')
      return `기본한도는 다 찼습니다. 남은 공제는 전통시장·대중교통${r.extraBuckets.includes('culture') ? '·문화비' : ''} 추가한도(${formatEokMan(r.extraLimit)}, 남은 ${formatEokMan(r.extraLimit - r.extra)})뿐이며, 전통시장에서 ${formatEokMan(m)}을 더 쓰면 모두 채웁니다. 그 밖의 소비는 결제수단을 바꿔도 공제가 늘지 않으니 혜택이 좋은 카드를 쓰세요.`
    }
    case 'full':
      return '기본한도와 추가한도를 모두 채웠습니다. 이제부터는 어떤 결제수단을 써도 공제가 늘지 않으니 할인·적립 혜택이 가장 좋은 카드를 쓰면 됩니다.'
    default:
      return ''
  }
})

const won = (n: number) => `${formatNumber(n)}원`

// 본문 예시 — 기본값과 같은 조건으로 미리 계산
const exA = calc(50_000_000, { credit: 15_000_000, debit: 5_000_000 }, 0)
const exB = calc(50_000_000, { credit: 5_000_000, debit: 15_000_000 }, 0)
const lim = (sal: number, kids: number) => formatEokMan(baseLimitFor(rules, sal, kids))
const extraLim = (sal: number) => formatEokMan(extraLimitFor(rules, sal)?.limit ?? 0)

const faqs = [
  { q: '카드를 많이 썼는데 공제가 0원으로 나옵니다.', a: '신용카드 등 소득공제는 1년 사용액 중 총급여의 25%를 넘는 부분에만 붙습니다. 총급여 5,000만 원이라면 1,250만 원까지는 아무리 써도 공제가 없습니다. 맞벌이라면 소득이 적은 사람의 카드로 몰아 쓰면 문턱을 더 빨리 넘을 수 있습니다.' },
  { q: '공제액만큼 세금을 돌려받나요?', a: '아니요. 소득공제는 세금을 매기는 기준 금액(과세표준)을 줄여 주는 것이라, 실제로 줄어드는 세금은 "공제액 × 내 한계세율"입니다. 과세표준이 1,400만~5,000만 원 구간이면 지방소득세를 포함해 16.5%를 곱합니다. 이 계산기의 예상 절세액이 그 값입니다.' },
  { q: '어떤 지출이 공제 대상에서 빠지나요?', a: '세금·공과금(전기·수도·가스 요금 등), 아파트 관리비, 상품권 구입, 자동차 구입(중고차는 구입액의 10%만 인정), 보험료, 대학 등록금 같은 교육비 납부액, 해외 사용분 등은 신용카드 등 사용액에서 빠집니다. 공제 대상만 골라 넣어야 결과가 정확합니다.' },
  { q: '부양가족이 쓴 카드도 합칠 수 있나요?', a: '연간 소득금액 100만 원 이하(근로소득만 있으면 총급여 500만 원 이하)인 배우자·직계존비속이 쓴 금액은 합칠 수 있습니다. 나이 요건은 없습니다. 다만 형제자매 사용분은 합칠 수 없고, 맞벌이 배우자의 사용분도 각자 따로 공제받습니다.' },
  { q: '입력한 금액이 저장되나요?', a: '아니요. 계산은 지금 보고 있는 브라우저 안에서만 이루어지고, 입력값은 저장하지도 서버로 보내지도 않습니다. 카드 내역을 올려 결제수단별 사용액을 자동으로 모으고 싶다면 가계부 앱의 카드 메뉴를 쓰면 됩니다.' }
]
</script>

<template>
  <CalcShell slug="card-deduction" :faqs="faqs">
    <template #lead>
      <p>
        연말정산에서 신용카드 등 소득공제는 <b>총급여의 25%를 넘게 쓴 금액</b>에만 붙고, 결제수단마다 공제율과 한도가 다릅니다.
        총급여와 1년 동안 쓴 금액을 결제수단별로 넣으면 {{ RULE_YEAR }}년 사용분 기준으로 소득공제액과 실제로 줄어드는 세금을 계산하고,
        공제를 더 받으려면 무엇을 얼마나 더 써야 하는지 알려 줍니다.
      </p>
    </template>

    <div class="calc-grid">
      <label class="x-field">
        <span class="x-label">총급여 (연봉에서 비과세 소득을 뺀 금액)</span>
        <span class="calc-unit"><CommaInput v-model="salary" nullable class="x-input" aria-label="총급여(원)" /><span>원</span></span>
        <KoAmount :value="salary" compact />
      </label>
      <label class="x-field">
        <span class="x-label">한계세율 (지방소득세 포함)</span>
        <select v-model.number="taxRate" class="x-input px-3">
          <option v-for="t in TAX_RATES" :key="t.pct" :value="t.pct">{{ t.label }}</option>
        </select>
        <span class="calc-hint">모르면 총급여 약 8,000만 원 이하는 16.5%가 많습니다</span>
      </label>
    </div>

    <h2 class="mt-6 text-sm font-bold text-slate-900">1년 사용액 (1월~12월, 공제 대상만)</h2>
    <div class="calc-grid mt-3">
      <label v-for="b in RATED_BUCKETS" :key="b" class="x-field">
        <span class="x-label">{{ LABEL[b] }} · 공제율 {{ Math.round(rules.rates[b] * 100) }}%</span>
        <span class="calc-unit"><CommaInput v-model="usage[b]" nullable class="x-input" :aria-label="`${LABEL[b]} 사용액(원)`" /><span>원</span></span>
        <span v-if="b === 'culture' && !cultureOk" class="calc-hint !text-amber-600">총급여 7,000만 원 초과 — 신용카드 공제율(15%)로 계산합니다</span>
        <KoAmount v-else :value="usage[b]" compact />
      </label>
      <div class="x-field">
        <span class="x-label">기본공제 대상 자녀 등</span>
        <div class="x-seg w-full" role="group" aria-label="자녀 수">
          <button v-for="n in [0, 1, 2]" :key="n" type="button" class="flex-1" :class="{ on: children === n }" :aria-pressed="children === n" @click="children = n">
            {{ n === 0 ? '없음' : n === 1 ? '1명' : '2명 이상' }}
          </button>
        </div>
        <span class="calc-hint">{{ RULE_YEAR }}년 사용분부터 자녀 수에 따라 기본한도가 늘어납니다</span>
      </div>
    </div>

    <template v-if="result">
      <div class="calc-results">
        <div class="x-kpi">
          <div class="x-kpi-label">소득공제액</div>
          <div class="x-kpi-num">{{ won(result.deduction) }}</div>
        </div>
        <div class="x-kpi">
          <div class="x-kpi-label">예상 절세액</div>
          <div class="x-kpi-num text-emerald-700">{{ won(saving) }}</div>
        </div>
        <div class="x-kpi col-span-2 sm:col-span-1">
          <div class="x-kpi-label">공제 문턱 (총급여 25%)</div>
          <div class="x-kpi-num">{{ formatEokMan(result.threshold) }}</div>
        </div>
      </div>

      <p class="calc-say" aria-live="polite">
        1년 동안 공제 대상으로 <b>{{ formatEokMan(result.totalUsage) }}</b>을 써서
        <template v-if="result.deduction > 0">
          소득공제 <b>{{ won(result.deduction) }}</b>(기본 {{ won(result.base) }}<template v-if="result.extra > 0"> + 추가 {{ won(result.extra) }}</template>)을 받고,
          세금이 약 <b>{{ won(saving) }}</b> 줄어듭니다.
        </template>
        <template v-else>공제를 받지 못합니다.</template>
        {{ advice }}
      </p>

      <div class="overflow-x-auto">
        <table class="calc-table">
          <thead><tr><th>구분</th><th>사용액</th><th>문턱 차감</th><th>공제율</th><th>공제 계산액</th></tr></thead>
          <tbody>
            <tr v-for="b in RATED_BUCKETS" :key="b">
              <td>{{ LABEL[b] }}</td>
              <td>{{ formatNumber(result.usage[b]) }}</td>
              <td>{{ result.filled[b] ? '−' + formatNumber(result.filled[b]) : '0' }}</td>
              <td>{{ Math.round(rules.rates[b] * 100) }}%</td>
              <td>{{ formatNumber((result.usage[b] - result.filled[b]) * rules.rates[b]) }}</td>
            </tr>
            <tr class="font-semibold">
              <td>합계</td>
              <td>{{ formatNumber(result.totalUsage) }}</td>
              <td>−{{ formatNumber(Math.min(result.threshold, result.totalUsage)) }}</td>
              <td></td>
              <td>{{ formatNumber(result.eligible) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="mt-2 calc-hint">
        공제 계산액 {{ formatNumber(result.eligible) }}원 중 기본한도({{ formatEokMan(result.baseLimit) }})까지 기본공제,
        넘는 부분은 전통시장·대중교통{{ result.extraBuckets.includes('culture') ? '·문화비' : '' }} 몫만 추가한도({{ formatEokMan(result.extraLimit) }})까지 더 공제합니다.
      </p>
    </template>
    <p v-else class="mt-6 text-sm text-rose-600">총급여를 입력해 주세요.</p>

    <template #guide>
      <h2>계산 순서: 문턱 → 공제율 → 한도</h2>
      <ol>
        <li><b>문턱 빼기</b> — 1년 사용액 합계에서 총급여의 25%를 뺍니다. 이때 공제율이 낮은 신용카드 사용분부터 빼고, 모자라면 체크카드·현금영수증과 문화비, 그다음 전통시장·대중교통 순서로 뺍니다. 근로자에게 가장 유리한 순서입니다.</li>
        <li><b>공제율 곱하기</b> — 문턱을 넘은 금액에 결제수단별 공제율을 곱해 더합니다.</li>
        <li><b>한도 적용</b> — 기본한도까지 공제하고, 남는 금액 중 전통시장·대중교통(총급여 7,000만 원 이하는 문화비 포함) 몫은 추가한도까지 더 공제합니다.</li>
      </ol>

      <h2>{{ RULE_YEAR }}년 사용분 공제율과 한도</h2>
      <table>
        <thead><tr><th>구분</th><th>총급여 7,000만 원 이하</th><th>7,000만 원 초과</th></tr></thead>
        <tbody>
          <tr><td>신용카드</td><td colspan="2">15%</td></tr>
          <tr><td>체크카드·현금영수증</td><td colspan="2">30%</td></tr>
          <tr><td>문화비(도서·공연·박물관·미술관 등)</td><td>30%</td><td>신용카드 등과 같게 계산</td></tr>
          <tr><td>전통시장·대중교통</td><td colspan="2">40%</td></tr>
          <tr><td>기본한도 (자녀 없음 / 1명 / 2명 이상)</td><td>{{ lim(50_000_000, 0) }} / {{ lim(50_000_000, 1) }} / {{ lim(50_000_000, 2) }}</td><td>{{ lim(90_000_000, 0) }} / {{ lim(90_000_000, 1) }} / {{ lim(90_000_000, 2) }}</td></tr>
          <tr><td>추가한도</td><td>{{ extraLim(50_000_000) }} (전통시장·대중교통·문화비)</td><td>{{ extraLim(90_000_000) }} (전통시장·대중교통)</td></tr>
        </tbody>
      </table>
      <p>
        근거는 조세특례제한법 제126조의2이며, 자녀 수에 따른 기본한도 가산은 {{ RULE_YEAR }}년 사용분부터 적용됩니다.
        세법은 해마다 바뀔 수 있으니 실제 신고 전에는 국세청 홈택스의 연말정산 미리보기로 확인하세요.
      </p>

      <h2>같은 2,000만 원, 결제수단만 바꾸면</h2>
      <p>총급여 5,000만 원(문턱 1,250만 원)인 직장인이 1년에 2,000만 원을 쓴 경우입니다.</p>
      <table>
        <thead><tr><th>사용 방법</th><th>소득공제액</th><th>절세액(16.5%)</th></tr></thead>
        <tbody>
          <tr><td>신용카드 1,500만 + 체크카드 500만</td><td>{{ won(exA.deduction) }}</td><td>{{ won(taxSaving(exA.deduction, 16.5)) }}</td></tr>
          <tr><td>신용카드 500만 + 체크카드 1,500만</td><td>{{ won(exB.deduction) }}</td><td>{{ won(taxSaving(exB.deduction, 16.5)) }}</td></tr>
        </tbody>
      </table>
      <p>
        쓴 돈은 같아도 체크카드 비중이 큰 쪽의 공제가 <b>{{ won(exB.deduction - exA.deduction) }}</b> 많습니다.
        문턱은 신용카드부터 채우므로, 문턱을 넘은 뒤의 사용분이 체크카드일수록 30% 공제율을 받는 금액이 커지기 때문입니다.
        다만 세금 차이는 {{ won(taxSaving(exB.deduction, 16.5) - taxSaving(exA.deduction, 16.5)) }} 정도라, 신용카드의 할인·적립 혜택이 이보다 크다면 신용카드가 나을 수도 있습니다.
      </p>

      <h2>공제를 늘리는 실전 순서</h2>
      <ul>
        <li><b>문턱 전</b>: 어차피 공제가 없는 구간이니 혜택 좋은 신용카드를 씁니다.</li>
        <li><b>문턱을 넘은 뒤</b>: 체크카드·현금영수증으로 바꾸면 같은 금액에 공제율이 두 배입니다.</li>
        <li><b>기본한도를 채운 뒤</b>: 전통시장·대중교통 사용분만 추가로 공제되고, 나머지는 다시 혜택 좋은 카드로 돌아갑니다.</li>
        <li><b>맞벌이</b>: 누구 명의로 쓰느냐에 따라 결과가 크게 달라집니다. <NuxtLink to="/articles/dual-income-card-deduction/">맞벌이 부부 카드 소득공제</NuxtLink>에서 자세히 다룹니다.</li>
      </ul>
      <p>
        중간 점검은 9~10월이 좋습니다. 1월부터의 사용액을 넣어 보고, 남은 몇 달 동안의 결제수단을 정하면 연말에 바꿀 수 없는 결과를 미리 손볼 수 있습니다.
        문턱과 공제 순서는 <NuxtLink to="/articles/card-deduction-basics/">신용카드 소득공제, 25% 문턱부터 이해하기</NuxtLink>에 예시와 함께 정리해 두었습니다.
      </p>
    </template>
  </CalcShell>
</template>
