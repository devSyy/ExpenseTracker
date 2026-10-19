<script setup lang="ts">
// 구매 비용 비교 — 현금 / 카드 일시불 / 카드 할부 / 오토금융(캐피탈) 4가지 결제 방식의 최종 총비용을 나란히 비교한다.
// 계산은 전부 utils/carPurchase.ts(순수 함수)가 한다. 이 컴포넌트는 입력과 표시만 맡는다.
import { computed, ref, watch } from 'vue'
import CommaInput from '~/components/CommaInput.vue'
import { carPurchaseRepo, normalizeInput } from '~/repositories/carPurchaseRepository'
import {
  METHOD_LABEL, PAY_METHODS, MAX_TERM_MONTHS, MAX_QUOTES, breakEvenRate, calculateAll, cloneInput, compareQuotes, comparePromo,
  defaultPurchaseInput, lowestCostMethod, makeQuote,
  type FinancedMethod, type MethodResult, type PayMethod, type Quote
} from '~/utils/carPurchase'
import { formatGrouped } from '~/utils/format'
import { createId } from '~/utils/id'

const state = carPurchaseRepo.state

const won = (n: number) => `${formatGrouped(n, true)}원`
const signed = (n: number) => (Math.round(n) === 0 ? '0원' : `${n > 0 ? '+' : '−'}${formatGrouped(Math.abs(n), true)}원`)

// 같은 입력을 "미확정 혜택 포함(추정)"과 "확정 혜택만"으로 각각 계산 — 어느 쪽을 메인으로 볼지만 토글한다
const est = computed(() => calculateAll(state.value.input, { includeUnconfirmed: true }))
const con = computed(() => calculateAll(state.value.input, { includeUnconfirmed: false }))
const main = computed(() => (state.value.confirmedOnly ? con.value : est.value))
const other = computed(() => (state.value.confirmedOnly ? est.value : con.value))
const otherLabel = computed(() => (state.value.confirmedOnly ? '미확정 혜택 포함 시' : '확정 혜택만 반영 시'))
const best = computed(() => lowestCostMethod(main.value))
const dependsOnUnconfirmed = (m: PayMethod) => Math.round(est.value[m].finalTotal) !== Math.round(con.value[m].finalTotal)

// ── 입력 행 정의: 어떤 방식에 어떤 입력이 의미 있는지 ──
type Kind = 'money' | 'moneyNull' | 'num' | 'bool'
interface InRow { key: string; label: string; kind: Kind; unit?: string; methods: PayMethod[]; hint?: string }
const INSTALL: PayMethod[] = ['cardInstallment', 'autoFinance']
const CARD: PayMethod[] = ['cardLump', 'cardInstallment']
const INPUT_ROWS: InRow[] = [
  { key: 'downPayment', label: '선수금', kind: 'money', unit: '원', methods: INSTALL, hint: '금융 원금 = 구매 가능 금액 − 선수금' },
  { key: 'termMonths', label: '할부 개월', kind: 'num', unit: '개월', methods: INSTALL },
  { key: 'annualRate', label: '연 금리', kind: 'num', unit: '%', methods: INSTALL, hint: '무이자는 0' },
  { key: 'cashbackRate', label: '카드 캐시백 요율', kind: 'num', unit: '%', methods: CARD, hint: '카드로 결제하는 금액(일시불=전액, 할부=금융 원금) 기준' },
  { key: 'cashbackCap', label: '캐시백 한도', kind: 'money', unit: '원', methods: CARD, hint: '0 = 한도 없음' },
  { key: 'cashbackConfirmed', label: '캐시백 확정 여부', kind: 'bool', methods: CARD },
  { key: 'financingFeeAmount', label: '금융·취급 수수료 (정액)', kind: 'money', unit: '원', methods: INSTALL },
  { key: 'financingFeeRate', label: '금융·취급 수수료율', kind: 'num', unit: '%', methods: INSTALL, hint: '금융 원금 대비' },
  { key: 'cardFee', label: '카드 수수료·연회비', kind: 'money', unit: '원', methods: CARD },
  { key: 'overrideMonthly', label: '견적 확정 월 납입액', kind: 'moneyNull', unit: '원', methods: INSTALL, hint: '금융사 견적서 값. 입력하면 추정 계산을 대체' },
  { key: 'overrideInterest', label: '견적 확정 총 이자', kind: 'moneyNull', unit: '원', methods: INSTALL, hint: '금융사 견적서 값. 입력하면 추정 계산을 대체' }
]

const BENEFITS = [
  { key: 'manufacturerDiscount', label: '제조사 할인', hint: '계약 차량가에서 차감 (금융 원금·캐시백 기준도 낮아짐)' },
  { key: 'inventoryDiscount', label: '재고·전시차 할인', hint: '계약 차량가에서 차감' },
  { key: 'salesIncentive', label: '영업사원 현금 인센티브', hint: '나중에 돌려받는 현금 — 최종 비용에서만 차감' }
] as const

// ── 결과 행 ──
interface OutRow { label: string; get: (r: MethodResult) => string; sub?: (r: MethodResult) => string; strong?: boolean; hint?: string }
const OUT_ROWS: OutRow[] = [
  { label: '할인 적용 차량가', get: (r) => won(r.discountedPrice), hint: '차량가 − 제조사 할인 − 재고·전시차 할인' },
  { label: '금융 원금', get: (r) => (r.financed > 0 ? won(r.financed) : '-') },
  { label: '월 납입액', get: (r) => (r.monthlyPayment > 0 ? won(r.monthlyPayment) : '-'), strong: true, sub: (r) => (r.termMonths > 0 && r.financed > 0 ? `${r.termMonths}개월${r.usedOverride ? ' · 견적 확정값 반영' : ''}` : '') },
  { label: '할부 납입 총액', get: (r) => (r.totalInstallments > 0 ? won(r.totalInstallments) : '-') },
  { label: '총 이자', get: (r) => (r.financed > 0 ? won(r.totalInterest) : '-'), strong: true },
  { label: '총 수수료', get: (r) => won(r.totalFees), sub: (r) => (r.totalFees > 0 ? `금융 ${formatGrouped(r.financingFee, true)} + 카드 ${formatGrouped(r.cardFee, true)}` : '') },
  { label: '캐시백·인센티브 합계', get: (r) => won(r.cashback + r.incentives), strong: true, sub: (r) => (r.cashback + r.incentives > 0 ? `인센티브 ${formatGrouped(r.incentives, true)} + 캐시백 ${formatGrouped(r.cashback, true)}` : '') },
  { label: '현금 대비 차이', get: (r) => (r.method === 'cash' ? '기준' : signed(r.diffVsCash)), hint: '양수 = 현금보다 비쌈' }
]

// ── 경고: 공통 이슈는 한 번만, 방식별 이슈는 방식 이름을 붙여 ──
const issues = computed(() => {
  const out: { level: 'error' | 'warn'; text: string }[] = []
  const seen = new Set<string>()
  const common = main.value.cash.issues
  for (const i of common) { seen.add(i.message); out.push({ level: i.level, text: i.message }) }
  for (const m of PAY_METHODS) {
    if (m === 'cash') continue
    for (const i of main.value[m].issues) {
      if (seen.has(i.message)) continue
      out.push({ level: i.level, text: `[${METHOD_LABEL[m]}] ${i.message}` })
    }
  }
  return out
})
const errCount = computed(() => issues.value.filter((i) => i.level === 'error').length)

function onReset() {
  if (window.confirm('비용 비교 입력값을 모두 초기화할까요? (체크리스트는 그대로 둡니다)')) state.value.input = defaultPurchaseInput()
}

// ── 프로모션 손익분기: 저금리 연계 금융(할인 없음) vs 현금 할인 + 다른 방식 ──
const calcOpts = computed(() => ({ includeUnconfirmed: !state.value.confirmedOnly }))
const PROMO_CHOICES: FinancedMethod[] = ['cardInstallment', 'autoFinance']
const promo = computed(() => state.value.promo)
const altChoices = computed(() => PAY_METHODS.filter((m) => m !== promo.value.promo))
watch(() => state.value.promo.promo, (p) => {
  // 프로모션과 대안이 같은 방식이면 비교가 성립하지 않는다 → 대안을 자동 교체
  if (state.value.promo.alt === p) state.value.promo.alt = p === 'cardInstallment' ? 'cash' : 'cardInstallment'
})
const promoCmp = computed(() => comparePromo(state.value.input, promo.value.promo, promo.value.alt, promo.value.offeredDiscount, calcOpts.value))
const rateBE = computed(() => breakEvenRate(state.value.input, promo.value.promo, promo.value.alt, promo.value.offeredDiscount, calcOpts.value))
const pct2 = (n: number) => `${(Math.round(n * 100) / 100).toFixed(2)}%`
const verdict = computed(() => {
  const c = promoCmp.value
  if (!c) return null
  const a = METHOD_LABEL[c.alt], p = METHOD_LABEL[c.promo]
  if (c.winner === 'alt') return { cls: 'bg-sky-50 text-sky-900 ring-sky-300', text: `${a} + 할인 ${won(c.offeredDiscount)} 쪽이 ${won(c.margin)} 유리합니다.` }
  if (c.winner === 'promo') return { cls: 'bg-emerald-50 text-emerald-900 ring-emerald-300', text: `프로모션 ${p} 쪽이 ${won(-c.margin)} 유리합니다.` }
  return { cls: 'bg-slate-50 text-slate-800 ring-slate-300', text: '두 선택의 총비용이 같습니다.' }
})
const rateText = computed(() => {
  const b = rateBE.value
  switch (b.status) {
    case 'ok': return `${METHOD_LABEL[b.promo]} 금리가 연 ${pct2(b.rate as number)} 이하여야 프로모션이 유리합니다. 현재 ${pct2(b.currentRate)} → ${b.promoWinsAtCurrent ? '프로모션 유리' : '대안 유리'}.`
    case 'promoNeverWins': return '금리가 0%여도 대안이 더 쌉니다(수수료·캐시백 차이). 프로모션 금리 협상으로는 뒤집을 수 없습니다.'
    case 'promoAlwaysWins': return '금리가 100%여도 프로모션이 더 쌉니다(캐시백 등). 금리는 승패에 영향이 없습니다.'
    case 'overridden': return '이 방식에 견적 확정값(월 납입액·총 이자)이 입력돼 있어 금리 손익분기는 계산하지 않습니다.'
    default: return '금융 원금이 없거나 입력 확인이 필요해 금리 손익분기를 계산할 수 없습니다.'
  }
})

// ── 견적 스냅샷 ──
const quoteName = ref('')
const hasPrice = computed(() => Number(state.value.input.common.price) > 0)
const quoteCmp = computed(() => compareQuotes(state.value.quotes, calcOpts.value))
const overallBest = computed(() => quoteCmp.value.overallBest)
function saveQuote() {
  if (!hasPrice.value || state.value.quotes.length >= MAX_QUOTES) return
  state.value.quotes.push(makeQuote(createId('q-'), quoteName.value, state.value.input))
  quoteName.value = ''
}
function loadQuote(q: Quote) {
  if (window.confirm(`"${q.name}" 견적을 불러올까요? 현재 입력은 덮어써집니다. (저장하지 않은 입력은 사라져요)`)) {
    state.value.input = cloneInput(normalizeInput(q.input))
  }
}
function removeQuote(q: Quote) {
  if (window.confirm(`"${q.name}" 견적을 삭제할까요?`)) {
    const i = state.value.quotes.findIndex((x) => x.id === q.id)
    if (i >= 0) state.value.quotes.splice(i, 1)
  }
}
const fmtDate = (iso: string) => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '-'
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
const deltaText = (d: number | null) => (d == null ? '-' : Math.round(d) === 0 ? '변동 없음' : `${d > 0 ? '▲ +' : '▼ −'}${formatGrouped(Math.abs(d), true)}원`)
const deltaCls = (d: number | null) => (d == null || Math.round(d) === 0 ? 'text-slate-400' : d > 0 ? 'text-rose-600' : 'text-emerald-700')

const inputCls = 'min-w-0 flex-1 bg-transparent text-right tabular-nums outline-none text-brand-800 font-medium'
const boxCls = 'flex items-center rounded-lg border border-brand-200 bg-brand-50/40 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100'
</script>

<template>
  <div class="section-gap">
    <p class="text-sm text-slate-500">
      현금 · 카드 일시불 · 카드 할부 · 오토금융(캐피탈) 네 가지 결제 방식의 <b>최종 총비용</b>을 비교합니다.
      <span class="inline-flex items-center gap-1 align-middle"><span class="inline-block h-3 w-5 rounded border border-brand-200 bg-brand-50"></span> 파란 테두리 = 직접 입력한 값</span>,
      <span class="inline-flex items-center gap-1 align-middle"><span class="inline-block h-3 w-5 rounded bg-slate-100"></span> 회색 = 자동 계산값</span>입니다.
      금융사 견적이 나오면 "견적 확정" 칸에 넣어 추정값을 대체하세요.
    </p>

    <!-- 공통 입력 -->
    <section class="card" aria-labelledby="cc-common">
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <h3 id="cc-common" class="font-semibold text-slate-900">차량 · 공통 조건</h3>
        <div class="flex items-center gap-3 flex-wrap">
          <label class="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
            <input v-model="state.confirmedOnly" type="checkbox" class="h-4 w-4 rounded border-slate-300 text-brand-600" />
            확정된 혜택만으로 비교
          </label>
          <button type="button" class="x-btn-sm x-btn-danger" @click="onReset">입력 초기화</button>
        </div>
      </div>

      <div class="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <label class="block">
          <span class="text-xs font-semibold text-slate-600">차량가 (옵션 포함)</span>
          <div :class="['mt-1', boxCls]">
            <CommaInput v-model="state.input.common.price" :class="inputCls" placeholder="0" />
            <span class="pr-3 text-sm text-slate-500">원</span>
          </div>
        </label>

        <div v-for="b in BENEFITS" :key="b.key" class="block">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-semibold text-slate-600" :title="b.hint">{{ b.label }}</span>
            <label class="inline-flex items-center gap-1 text-[11px] text-slate-500 cursor-pointer">
              <input v-model="state.input.common[b.key].confirmed" type="checkbox" class="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600" />
              확정
            </label>
          </div>
          <div :class="['mt-1', boxCls, state.input.common[b.key].confirmed ? '' : 'border-dashed']">
            <CommaInput v-model="state.input.common[b.key].amount" :class="inputCls" placeholder="0" />
            <span class="pr-3 text-sm text-slate-500">원</span>
          </div>
          <p class="mt-0.5 text-[11px] text-slate-400">{{ state.input.common[b.key].confirmed ? '확정 혜택' : '미확정 · 점선 = 보장되지 않은 금액' }}</p>
        </div>

        <div class="block">
          <span class="text-xs font-semibold text-slate-600">공통 추가비용 <span class="font-normal text-slate-400">(등록·탁송 등)</span></span>
          <div :class="['mt-1', boxCls]">
            <CommaInput v-model="state.input.common.additionalCosts" :class="inputCls" placeholder="0" />
            <span class="pr-3 text-sm text-slate-500">원</span>
          </div>
          <label class="mt-1.5 inline-flex items-center gap-2 text-xs text-slate-500 cursor-pointer">
            <input v-model="state.input.common.financeAdditionalCosts" type="checkbox" class="h-3.5 w-3.5 rounded border-slate-300 text-brand-600" />
            추가비용도 할부·금융 대상에 포함
          </label>
        </div>
      </div>
      <p class="mt-3 text-[11px] text-slate-400">
        할인은 계약 차량가를 낮추고, 영업사원 인센티브는 돌려받는 현금이라 최종 비용에서만 뺍니다. 같은 혜택은 한 항목에만 입력하세요(이중 반영 방지).
        혜택 체크리스트의 금액은 여기에 자동 반영되지 않습니다.
      </p>
    </section>

    <!-- 경고 -->
    <section v-if="issues.length" class="card border-0" :class="errCount ? 'ring-rose-200 bg-rose-50/50' : 'ring-amber-200 bg-amber-50/50'" role="alert" aria-live="polite">
      <ul class="space-y-1 text-sm">
        <li v-for="(i, idx) in issues" :key="idx" :class="i.level === 'error' ? 'text-rose-700' : 'text-amber-800'">
          <b>{{ i.level === 'error' ? '오류' : '확인' }}</b> · {{ i.text }}
        </li>
      </ul>
      <p v-if="errCount" class="mt-2 text-xs text-rose-700">오류가 있는 결제 방식은 최저 비용 비교에서 제외됩니다.</p>
    </section>

    <!-- 4열 비교 표 -->
    <section class="card" aria-labelledby="cc-table">
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <h3 id="cc-table" class="font-semibold text-slate-900">결제 방식 비교</h3>
        <span class="chip" :class="state.confirmedOnly ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'">
          {{ state.confirmedOnly ? '확정 혜택만 반영' : '미확정 혜택 포함 (추정)' }}
        </span>
      </div>

      <div class="mt-3 overflow-x-auto">
        <table class="w-full min-w-[44rem] text-sm border-separate border-spacing-0">
          <thead>
            <tr>
              <th class="sticky left-0 z-10 bg-white py-2 pr-3 text-left text-xs font-medium text-slate-500 w-44 min-w-[11rem]">항목</th>
              <th v-for="m in PAY_METHODS" :key="m" class="py-2 px-2 text-center align-bottom">
                <div class="font-semibold text-slate-900">{{ METHOD_LABEL[m] }}</div>
                <div class="mt-1 h-5">
                  <span v-if="best === m" class="chip bg-emerald-600 text-white">최저 비용</span>
                  <span v-else-if="!main[m].ready" class="chip bg-amber-50 text-amber-800">입력 확인</span>
                </div>
              </th>
            </tr>
          </thead>
          <tbody>
            <!-- 입력 -->
            <tr><td colspan="5" class="pt-3 pb-1 text-xs font-bold text-brand-700">입력 (직접 입력한 값)</td></tr>
            <tr v-for="row in INPUT_ROWS" :key="row.key">
              <th class="sticky left-0 z-10 bg-white py-1.5 pr-3 text-left text-xs font-medium text-slate-600" :title="row.hint">{{ row.label }}</th>
              <td v-for="m in PAY_METHODS" :key="m" class="py-1.5 px-2">
                <template v-if="row.methods.includes(m)">
                  <div v-if="row.kind === 'money' || row.kind === 'moneyNull'" :class="boxCls">
                    <CommaInput v-model="(state.input.methods as Record<PayMethod, any>)[m][row.key]" :nullable="row.kind === 'moneyNull'" :class="inputCls" :placeholder="row.kind === 'moneyNull' ? '추정 사용' : '0'" />
                    <span class="pr-2 text-xs text-slate-400">{{ row.unit }}</span>
                  </div>
                  <div v-else-if="row.kind === 'num'" :class="boxCls">
                    <input v-model.number="(state.input.methods as Record<PayMethod, any>)[m][row.key]" type="number" min="0" :max="row.key === 'termMonths' ? MAX_TERM_MONTHS : 100" :step="row.key === 'termMonths' ? 1 : 0.1" :class="inputCls" />
                    <span class="pr-2 text-xs text-slate-400">{{ row.unit }}</span>
                  </div>
                  <label v-else class="flex items-center justify-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                    <input v-model="(state.input.methods as Record<PayMethod, any>)[m][row.key]" type="checkbox" class="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600" /> 확정
                  </label>
                </template>
                <div v-else class="text-center text-slate-300">-</div>
              </td>
            </tr>

            <!-- 결과 -->
            <tr><td colspan="5" class="pt-5 pb-1 text-xs font-bold text-slate-600">결과 (자동 계산)</td></tr>
            <tr v-for="row in OUT_ROWS" :key="row.label">
              <th class="sticky left-0 z-10 bg-white py-1.5 pr-3 text-left text-xs font-medium text-slate-600" :title="row.hint">{{ row.label }}</th>
              <td v-for="m in PAY_METHODS" :key="m" class="py-1 px-2">
                <div class="rounded-lg bg-slate-100 px-3 py-1.5 text-right tabular-nums" :class="row.strong ? 'font-bold text-slate-900' : 'text-slate-700'">
                  {{ row.get(main[m]) }}
                  <div v-if="row.sub && row.sub(main[m])" class="text-[10px] font-normal text-slate-500">{{ row.sub(main[m]) }}</div>
                </div>
              </td>
            </tr>
            <tr>
              <th class="sticky left-0 z-10 bg-white py-2 pr-3 text-left text-sm font-bold text-slate-900">최종 총비용</th>
              <td v-for="m in PAY_METHODS" :key="m" class="py-2 px-2">
                <div
                  :class="['rounded-lg px-3 py-2 text-right tabular-nums font-bold text-base',
                    best === m ? 'bg-emerald-50 text-emerald-800 ring-2 ring-emerald-500' : 'bg-slate-100 text-slate-900',
                    main[m].ready ? '' : 'opacity-60']"
                >
                  {{ won(main[m].finalTotal) }}
                  <div v-if="dependsOnUnconfirmed(m)" class="text-[10px] font-normal" :class="state.confirmedOnly ? 'text-emerald-700' : 'text-amber-700'">
                    {{ otherLabel }} {{ won(other[m].finalTotal) }}
                  </div>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <p class="mt-3 text-[11px] text-slate-400">
        최종 총비용 = 차량가 − 할인 − 영업사원 인센티브 + 추가비용 + 총 이자 + 금융·카드 수수료 − 캐시백.
        미확정 혜택에 기댄 방식은 아래에 반대 기준의 금액을 함께 보여줍니다. 최저 비용 표시는 오류가 없는 방식끼리만 비교합니다.
      </p>
    </section>
    <!-- 프로모션 손익분기 -->
    <section class="card" aria-labelledby="cc-promo">
      <h3 id="cc-promo" class="font-semibold text-slate-900">프로모션 손익분기 <span class="text-xs font-normal text-slate-400">저금리 금융 vs 현금 할인</span></h3>
      <p class="mt-1 text-xs text-slate-500">
        "연계 금융을 쓰면 저금리, 안 쓰면 현금 할인"처럼 둘 중 하나만 주는 조건을 판단합니다.
        <b>프로모션 방식</b>은 위 표의 입력 그대로(공통 할인 포함) 계산하고, <b>대안 방식</b>은 거기에 아래 추가 할인을 얹어 계산합니다.
        프로모션을 고르면 포기하는 할인은 위 공통 할인에 넣지 말고 여기에만 입력하세요.
      </p>

      <div class="mt-3 grid gap-3 sm:grid-cols-3">
        <label class="block">
          <span class="text-xs font-semibold text-slate-600">프로모션 금융 (입력 그대로)</span>
          <select v-model="state.promo.promo" class="mt-1 block w-full rounded-lg border border-brand-200 bg-white text-sm outline-none focus:border-brand-500">
            <option v-for="m in PROMO_CHOICES" :key="m" :value="m">{{ METHOD_LABEL[m] }}</option>
          </select>
        </label>
        <label class="block">
          <span class="text-xs font-semibold text-slate-600">대안 방식 (할인 받고 결제)</span>
          <select v-model="state.promo.alt" class="mt-1 block w-full rounded-lg border border-brand-200 bg-white text-sm outline-none focus:border-brand-500">
            <option v-for="m in altChoices" :key="m" :value="m">{{ METHOD_LABEL[m] }}</option>
          </select>
        </label>
        <label class="block">
          <span class="text-xs font-semibold text-slate-600">대안 선택 시 추가 할인</span>
          <div :class="['mt-1', boxCls]">
            <CommaInput v-model="state.promo.offeredDiscount" :class="inputCls" placeholder="0" />
            <span class="pr-3 text-sm text-slate-500">원</span>
          </div>
        </label>
      </div>

      <p v-if="!promoCmp" class="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
        차량가를 입력하고 두 방식의 입력 오류를 해결하면 결과가 나타납니다.
      </p>
      <template v-else>
        <div v-if="verdict" :class="['mt-3 rounded-xl px-4 py-3 text-sm font-bold ring-1', verdict.cls]" role="status">{{ verdict.text }}</div>

        <div class="mt-3 grid gap-3 sm:grid-cols-2">
          <div class="rounded-lg bg-slate-100 px-3 py-2">
            <div class="text-xs text-slate-500">프로모션 · {{ METHOD_LABEL[promoCmp.promo] }}</div>
            <div class="text-lg font-bold tabular-nums">{{ won(promoCmp.promoFinal) }}</div>
          </div>
          <div class="rounded-lg bg-slate-100 px-3 py-2">
            <div class="text-xs text-slate-500">대안 · {{ METHOD_LABEL[promoCmp.alt] }} (할인 {{ won(promoCmp.offeredDiscount) }} 반영)</div>
            <div class="text-lg font-bold tabular-nums">{{ won(promoCmp.altFinal) }}</div>
            <div class="text-[11px] text-slate-500">할인 없을 때 {{ won(promoCmp.altFinalNoDiscount) }}</div>
          </div>
        </div>

        <ul class="mt-3 space-y-1.5 text-sm text-slate-700">
          <li>
            <b>필요 할인액</b> ·
            <template v-if="promoCmp.altWinsWithoutDiscount">할인 없이도 대안이 프로모션보다 쌉니다. 프로모션이 비용 우위를 주지 못합니다.</template>
            <template v-else-if="promoCmp.requiredDiscount == null">차량가 전액을 할인해도 프로모션을 이길 수 없습니다.</template>
            <template v-else>
              대안이 프로모션과 같아지려면 최소 <b class="tabular-nums">{{ won(promoCmp.requiredDiscount) }}</b>
              <span v-if="promoCmp.requiredPct != null">(차량가의 {{ pct2(promoCmp.requiredPct) }})</span> 할인이 필요합니다.
              <span v-if="promoCmp.alt !== 'cash'" class="text-xs text-slate-500">대안이 금융이면 할인이 금융 원금도 줄여서 단순 비용 차이보다 작게 나옵니다.</span>
            </template>
          </li>
          <li><b>금리 손익분기</b> · {{ rateText }}</li>
        </ul>
      </template>
    </section>

    <!-- 견적 스냅샷 -->
    <section class="card" aria-labelledby="cc-quotes">
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <h3 id="cc-quotes" class="font-semibold text-slate-900">견적 저장 · 비교 <span class="text-xs font-normal text-slate-400">({{ state.quotes.length }}/{{ MAX_QUOTES }})</span></h3>
        <form class="flex items-center gap-2" @submit.prevent="saveQuote">
          <input v-model="quoteName" type="text" maxlength="30" placeholder="예: A딜러 10/17" aria-label="견적 이름" class="w-44 rounded-lg border border-brand-200 text-sm outline-none focus:border-brand-500" />
          <button type="submit" class="x-btn-primary" :disabled="!hasPrice || state.quotes.length >= MAX_QUOTES">현재 견적 저장</button>
        </form>
      </div>
      <p class="mt-1 text-[11px] text-slate-400">입력값만 저장하고 결과는 항상 지금 기준(확정 혜택 토글 포함)으로 다시 계산합니다. 불러오기는 현재 입력을 덮어씁니다.</p>

      <p v-if="!state.quotes.length" class="mt-3 text-sm text-slate-500">저장한 견적이 없습니다. 딜러별·방문별로 저장해 두면 가격 변화를 나란히 볼 수 있어요.</p>
      <div v-else class="mt-3 overflow-x-auto">
        <table class="w-full min-w-[46rem] text-sm">
          <thead>
            <tr class="border-b border-slate-200 text-xs text-slate-500">
              <th class="py-2 pr-3 text-left font-medium">견적</th>
              <th v-for="m in PAY_METHODS" :key="m" class="py-2 px-2 text-right font-medium">{{ METHOD_LABEL[m] }}</th>
              <th class="py-2 px-2 text-right font-medium">직전 견적 대비</th>
              <th class="py-2 pl-2"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in quoteCmp.rows" :key="r.quote.id" class="border-b border-slate-100 align-top">
              <td class="py-2 pr-3">
                <input v-model="r.quote.name" type="text" maxlength="30" aria-label="견적 이름" class="w-full min-w-[8rem] rounded border border-transparent px-1 py-0.5 font-semibold text-slate-900 hover:border-slate-200 focus:border-brand-500 outline-none" />
                <div class="px-1 text-[11px] text-slate-400">{{ fmtDate(r.quote.savedAt) }}</div>
                <span v-if="overallBest && overallBest.quoteId === r.quote.id" class="chip bg-emerald-600 text-white ml-1">전체 최저</span>
              </td>
              <td v-for="m in PAY_METHODS" :key="m" class="py-2 px-2 text-right tabular-nums">
                <span v-if="!r.results[m].ready" class="text-slate-300" title="입력 확인 필요">-</span>
                <span v-else :class="[r.best === m ? 'font-bold text-slate-900' : 'text-slate-600', overallBest && overallBest.quoteId === r.quote.id && overallBest.method === m ? 'rounded bg-emerald-50 px-1 ring-1 ring-emerald-400' : '']">
                  {{ won(r.results[m].finalTotal) }}
                </span>
              </td>
              <td class="py-2 px-2 text-right tabular-nums" :class="deltaCls(r.deltaVsPrev)">{{ deltaText(r.deltaVsPrev) }}</td>
              <td class="py-2 pl-2 text-right whitespace-nowrap">
                <button type="button" class="x-btn-sm" @click="loadQuote(r.quote)">불러오기</button>
                <button type="button" class="x-btn-sm x-btn-danger ml-1" @click="removeQuote(r.quote)">삭제</button>
              </td>
            </tr>
          </tbody>
        </table>
        <p class="mt-2 text-[11px] text-slate-400">굵은 글씨 = 그 견적 안의 최저 방식. 직전 견적 대비는 저장 시각이 바로 앞선 견적의 최저 총비용과 비교한 변화입니다(오류로 비교 불가한 견적은 건너뜁니다).</p>
      </div>
    </section>
  </div>
</template>
