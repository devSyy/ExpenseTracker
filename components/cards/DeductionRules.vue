<script setup lang="ts">
// 카드 소득공제 — 기준표 + 결제수단·가맹점·카테고리 매핑 (설계 §4-6, §10 5·10단계).
// 앱에 내장한 연도 값을 기본으로 보여 주고, 사용자가 고친 칸만 저장한다.
import { computed, ref } from 'vue'
import { useTableSort } from '~/composables/useTableSort'
import { sortRows } from '~/utils/tableSort'
import { useCardDeduction } from '~/composables/useCardDeduction'
import { useTaxonomies } from '~/composables/useTaxonomies'
import { DEFAULT_CATEGORY_MAP, CULTURE_CATEGORY } from '~/utils/cardDeduction'
import { BUCKET_LABEL, RATED_BUCKETS, bucketRateLabel, type DeductionBucket, type RatedBucket } from '~/utils/deductionRules'

const emit = defineEmits<{ (e: 'notify', kind: 'ok' | 'err', text: string): void }>()
const d = useCardDeduction()
const tax = useTaxonomies()

const r = computed(() => d.rules.value)
const hasOverride = computed(() => !!d.state.value.rulesOverride[String(d.year.value)])
const man = (n: number | null) => (n === null ? '상한 없음' : `${Math.round(n / 10000).toLocaleString()}만`)

/**
 * 숫자 칸 읽기 — 비었거나 범위 밖이면 저장하지 않고 원래 값으로 되돌린 뒤 알린다.
 * (예전엔 한도 칸을 비우면 Number('') = 0이 그대로 저장돼 공제액이 0이 됐다, E-5)
 */
function readNum(el: HTMLInputElement, current: number, min: number, max: number, hint: string): number | null {
  const raw = el.value.trim()
  const v = Number(raw)
  if (raw === '' || !Number.isFinite(v) || v < min || v > max) {
    emit('notify', 'err', hint)
    el.value = String(current)
    return null
  }
  return v
}
function setRate(b: RatedBucket, el: HTMLInputElement) {
  const pct = readNum(el, Math.round(r.value.rates[b] * 100), 0, 100, '공제율은 0~100 사이 숫자로 넣어 주세요')
  if (pct === null) return
  d.setRulesOverride(d.year.value, { rates: { ...r.value.rates, [b]: pct / 100 } })
}
function setThreshold(el: HTMLInputElement) {
  const pct = readNum(el, Math.round(r.value.thresholdPct * 100), 1, 100, '공제 기준금액 비율(총급여 대비 %)은 1~100 사이 숫자로 넣어 주세요')
  if (pct === null) return
  d.setRulesOverride(d.year.value, { thresholdPct: pct / 100 })
}
function setBaseLimit(i: number, field: 'limit' | 'perChild' | 'maxChildBonus', el: HTMLInputElement) {
  const tier = r.value.baseLimit[i]!
  const man = readNum(el, (tier[field] ?? 0) / 10000, 0, 100_000, '한도는 만 원 단위 숫자로 넣어 주세요')
  if (man === null) return
  const next = r.value.baseLimit.map((t, j) => (j === i ? { ...t, [field]: Math.round(man * 10000) } : { ...t }))
  d.setRulesOverride(d.year.value, { baseLimit: next })
}
function setExtraLimit(i: number, el: HTMLInputElement) {
  const man = readNum(el, r.value.extraLimit[i]!.limit / 10000, 0, 100_000, '한도는 만 원 단위 숫자로 넣어 주세요')
  if (man === null) return
  const next = r.value.extraLimit.map((t, j) => (j === i ? { ...t, limit: Math.round(man * 10000) } : { ...t, buckets: [...t.buckets] }))
  d.setRulesOverride(d.year.value, { extraLimit: next })
}
function resetRules() {
  if (!window.confirm(`${d.year.value}년 기준표를 앱 기본값으로 되돌릴까요?`)) return
  d.setRulesOverride(d.year.value, null)
  emit('notify', 'ok', '기준표를 기본값으로 되돌렸어요')
}

// ── 카테고리 매핑 ──
const MAP_CHOICES: (DeductionBucket | 'default')[] = ['default', 'none', 'culture', 'market', 'transit', 'excluded']
const MAP_TEXT = (c: DeductionBucket | 'default', category: string) => {
  if (c !== 'default') return c === 'none' ? '결제수단대로' : BUCKET_LABEL[c]
  const builtin = DEFAULT_CATEGORY_MAP[category]
  if (builtin) return `기본: ${BUCKET_LABEL[builtin]}`
  if (category === CULTURE_CATEGORY) return '기본: 키워드 맞으면 문화체육'
  return '기본: 결제수단대로'
}
// 지출 계산 제외 카테고리(입출금·카드대금·환불 등)는 공제 계산에도 안 들어가므로 뺀다
const expenseCategoryList = computed(() => tax.categories.value.filter((c) => tax.categoryType(c.name) === '지출' && !c.hidden && !tax.isExcludedCategory(c.name)).map((c) => c.name))
/** 카테고리 매핑 정렬 — 설정 순서 / 이름순 / 직접 바꾼 것 먼저 */
const categorySort = ref<'setting' | 'name' | 'changed'>('setting')
const expenseCategories = computed(() => {
  const list = expenseCategoryList.value
  if (categorySort.value === 'name') return sortRows(list, (c) => c, 'asc')
  if (categorySort.value === 'changed') return sortRows(list, (c) => (d.state.value.categoryMap[c] ? 0 : 1), 'asc')
  return list
})

// 결제수단 매핑 표 정렬 — 기본: 사용액 큰순
type PayRow = (typeof d.paymentUsage.value)[number]
const BUCKET_ORDER: Record<string, number> = { credit: 1, debit: 2, culture: 3, market: 4, transit: 5, excluded: 6, none: 7 }
const paySorter = useTableSort(
  () => d.paymentUsage.value,
  {
    pm: (p: PayRow) => p.pm,
    kind: (p: PayRow) => (p.hybrid ? `${p.kind} 하이브리드` : p.kind),
    amount: (p: PayRow) => p.amount,
    // 정해야 하는데 안 정한 것(미정)이 먼저 오도록
    bucket: (p: PayRow) => (p.mapped ? BUCKET_ORDER[p.mapped] ?? 9 : (p.kind === '기타' || p.hybrid) ? 0 : 8)
  },
  { key: 'amount', dir: 'desc' }
)
// ── 가맹점 규칙 (구분 점검에서 ‘같은 가맹점에 계속 적용’으로 만든 것) ──
type MerchantRow = (typeof d.merchantRules.value)[number]
const merchantText = (b: DeductionBucket) =>
  b === 'credit' || b === 'debit' ? '일반 결제 (결제수단대로)' : bucketRateLabel(b, r.value)
const merchantSorter = useTableSort(
  () => d.merchantRules.value,
  {
    name: (m: MerchantRow) => m.label,
    bucket: (m: MerchantRow) => BUCKET_ORDER[m.bucket] ?? 9,
    count: (m: MerchantRow) => m.count,
    amount: (m: MerchantRow) => m.amount
  },
  { key: 'name', dir: 'asc' }
)
function setMerchant(m: MerchantRow, v: string) {
  d.setMerchantRules([m.label], v as DeductionBucket)
}
function removeMerchant(m: MerchantRow) {
  d.setMerchantRules([m.label], null)
  emit('notify', 'ok', `‘${m.label}’ 가맹점 규칙을 지웠어요 — 자동 판정으로 돌아가요`)
}

/** 'none' = 내장 매핑을 끄고 결제수단 구분대로 (예: 통신비를 공제 대상으로) */
function setMap(category: string, v: string) {
  d.setCategoryMap(category, v as DeductionBucket | 'default')
}
</script>

<template>
  <div class="space-y-5">
    <section>
      <div class="flex items-center justify-between flex-wrap gap-2 mb-2">
        <h4 class="text-sm font-semibold text-slate-800">{{ d.year.value }}년 기준표 <span v-if="hasOverride" class="text-xs font-normal text-amber-700">직접 고친 값 적용 중</span></h4>
        <button v-if="hasOverride" type="button" class="px-2 py-1 rounded border border-slate-300 bg-white text-xs" @click="resetRules">기본값으로</button>
      </div>
      <div v-if="d.rulesFallbackFrom.value" class="mb-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
        {{ d.year.value }}년 기준표가 앱에 없어 {{ d.rulesFallbackFrom.value }}년 값을 쓰고 있어요. 세법 변경 여부를 확인해 주세요.
      </div>
      <div v-if="r.changes?.length && !d.rulesFallbackFrom.value" class="mb-2 rounded-lg border border-blue-100 bg-blue-50 px-3 py-2 text-xs text-blue-900" data-test="deduction-changes">
        <div class="font-semibold">{{ d.year.value }}년 사용분부터 바뀐 점</div>
        <ul class="mt-1 list-disc pl-4 space-y-0.5">
          <li v-for="c in r.changes" :key="c">{{ c }}</li>
        </ul>
      </div>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <div class="rounded-lg border border-slate-200 p-3 space-y-1.5">
          <div class="font-semibold text-slate-700">공제율</div>
          <label class="flex items-center justify-between gap-2">
            <span>공제 기준금액 (총급여 대비)</span>
            <span><input type="number" step="1" min="1" max="100" class="w-16 rounded-md border-slate-300 text-xs py-1 text-right" :value="Math.round(r.thresholdPct * 100)" @change="setThreshold($event.target as HTMLInputElement)" /> %</span>
          </label>
          <label v-for="b in RATED_BUCKETS" :key="b" class="flex items-center justify-between gap-2">
            <span>{{ BUCKET_LABEL[b] }}</span>
            <span v-if="b === 'transit' && r.transitFollowsPayment" class="py-1 text-slate-500">결제수단 공제율</span>
            <span v-else><input type="number" step="1" min="0" max="100" class="w-16 rounded-md border-slate-300 text-xs py-1 text-right" :value="Math.round(r.rates[b] * 100)" @change="setRate(b, $event.target as HTMLInputElement)" /> %</span>
          </label>
          <div class="text-slate-400">{{ r.cultureMaxSalary === null ? '문화체육은 총급여와 관계없이 적용' : `문화체육은 총급여 ${man(r.cultureMaxSalary)} 원 이하만` }}</div>
          <label class="flex items-start gap-1.5 pt-1 text-slate-600">
            <input
              type="checkbox"
              class="mt-0.5"
              :checked="!!r.transitFollowsPayment"
              @change="d.setRulesOverride(d.year.value, { transitFollowsPayment: ($event.target as HTMLInputElement).checked })"
            />
            <span>대중교통을 결제수단 공제율(신용 15%·체크 30%)로 계산하고 추가한도 대상에서 빼기
              <span class="block text-slate-400">2027년 사용분부터 적용되는 방식이에요. 2026년까지는 꺼 두세요.</span></span>
          </label>
        </div>
        <div class="rounded-lg border border-slate-200 p-3 space-y-2">
          <div class="font-semibold text-slate-700">기본한도</div>
          <div v-for="(t, i) in r.baseLimit" :key="i" class="space-y-1">
            <div class="text-slate-500">총급여 {{ t.maxSalary === null ? '그 외' : man(t.maxSalary) + ' 원 이하' }}</div>
            <div class="flex items-center gap-1 flex-wrap">
              <input type="number" class="w-20 rounded-md border-slate-300 text-xs py-1 text-right" :value="t.limit / 10000" @change="setBaseLimit(i, 'limit', $event.target as HTMLInputElement)" /> 만 원
              <span class="text-slate-400 ml-1">+ 자녀등 1명당</span>
              <input type="number" class="w-16 rounded-md border-slate-300 text-xs py-1 text-right" :value="(t.perChild ?? 0) / 10000" @change="setBaseLimit(i, 'perChild', $event.target as HTMLInputElement)" /> 만
              <span class="text-slate-400">(최대</span>
              <input type="number" class="w-16 rounded-md border-slate-300 text-xs py-1 text-right" :value="(t.maxChildBonus ?? 0) / 10000" @change="setBaseLimit(i, 'maxChildBonus', $event.target as HTMLInputElement)" /><span class="text-slate-400">만)</span>
            </div>
          </div>
          <div class="font-semibold text-slate-700 pt-1">추가한도</div>
          <div v-for="(t, i) in r.extraLimit" :key="'x' + i" class="flex items-center gap-1 flex-wrap">
            <span class="text-slate-500 w-28">{{ t.maxSalary === null ? '그 외' : man(t.maxSalary) + ' 원 이하' }}</span>
            <input type="number" class="w-20 rounded-md border-slate-300 text-xs py-1 text-right" :value="t.limit / 10000" @change="setExtraLimit(i, $event.target as HTMLInputElement)" /> 만 원
            <span class="text-slate-400">({{ t.buckets.map((b) => BUCKET_LABEL[b]).join('·') }})</span>
          </div>
        </div>
      </div>
      <p class="mt-2 text-[11px] text-slate-400">
        근거: {{ r.source ?? '조세특례제한법 제126조의2 · 시행령 제121조의2' }}. 이후 세법이 바뀌면 이 표를 고치거나 앱 업데이트를 기다려 주세요.
      </p>
      <p v-if="d.year.value >= 2027" class="mt-1 text-[11px] text-slate-400">
        기본공제 소득요건은 2027년부터 소득금액 300만 원(근로소득만이면 총급여 750만 원) 이하로 올랐지만, 가족 카드 사용액 합산과 자녀 한도 가산은 2027년 1월 2일 기준 시행령상 아직 100만 원(총급여 500만 원) 이하예요.
      </p>
    </section>

    <section id="payment-map">
      <h4 class="text-sm font-semibold text-slate-800 mb-1">결제수단 매핑</h4>
      <p class="text-[11px] text-slate-500 mb-2">
        간편결제·페이는 연결한 카드나 충전 머니에 따라 공제율이 달라요. 신용카드로 결제되면 신용카드 15%, 체크카드·충전 머니(선불)면 체크·선불 30%로 지정하세요.
        카드 사용내역도 함께 올렸다면 같은 결제가 두 번 잡히지 않게 ‘공제 제외’로 두세요. 포인트 결제는 보통 공제 대상이 아니에요.
      </p>
      <div class="overflow-x-auto">
        <table class="w-full text-xs">
          <thead>
            <tr class="text-left text-slate-500 border-b border-slate-200">
              <SortTh :sorter="paySorter" k="pm" label="결제수단" class="py-1.5 pr-2" />
              <SortTh :sorter="paySorter" k="kind" label="설정 구분" class="py-1.5 pr-2" />
              <SortTh :sorter="paySorter" k="amount" :label="`${d.year.value}년 사용액`" align="right" class="py-1.5 pr-2" />
              <SortTh :sorter="paySorter" k="bucket" label="공제 구분" class="py-1.5" />
            </tr>
          </thead>
          <tbody>
            <tr v-for="p in paySorter.sorted.value" :key="p.pm" class="border-b border-slate-100" :class="(p.kind === '기타' || p.hybrid) && !p.mapped ? 'bg-amber-50/60' : ''">
              <td class="py-1 pr-2">{{ p.pm }}</td>
              <td class="py-1 pr-2 text-slate-500">{{ p.kind }}<span v-if="p.hybrid" class="ml-1 text-amber-700">· 하이브리드 카드</span></td>
              <td class="py-1 pr-2 text-right tabular-nums">{{ Math.round(p.amount).toLocaleString() }}원 <span class="text-slate-400">({{ p.count }}건)</span></td>
              <td class="py-1">
                <select
                  class="rounded-md border-slate-300 text-xs py-1"
                  :value="d.state.value.paymentMap[p.pm] ?? 'default'"
                  :aria-label="`${p.pm} 공제 구분`"
                  @change="d.setPaymentMap(p.pm, ($event.target as HTMLSelectElement).value as DeductionBucket | 'default')"
                >
                  <option value="default">{{ p.hybrid ? '미정 (잠정: ' + (p.kind === '체크카드' ? '체크 30%' : '신용 15%') + ')' : p.kind === '신용카드' ? '기본: 신용카드 15%' : p.kind === '체크카드' ? '기본: 체크·현금 30%' : p.kind === '계좌' ? '기본: 카드 결제 아님' : '미정 (계산에서 빠짐)' }}</option>
                  <option value="credit">신용카드 15%</option>
                  <option value="debit">체크·현금·선불 30%</option>
                  <option value="excluded">공제 제외</option>
                  <option value="none">카드 결제 아님</option>
                </select>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section id="merchant-rules">
      <h4 class="text-sm font-semibold text-slate-800 mb-1">가맹점 규칙 <span class="text-xs font-normal text-slate-400">{{ d.merchantRules.value.length }}개</span></h4>
      <p class="text-[11px] text-slate-500 mb-2">
        구분 점검에서 ‘같은 가맹점에 계속 적용’을 켜고 구분을 바꾸면 여기에 쌓여요. 거래 내용이 같은(띄어쓰기·영문 대소문자 차이만 무시) 카드 결제에 카테고리·키워드보다 먼저 적용되고, 거래 하나를 직접 지정한 것보다는 뒤예요.
      </p>
      <div v-if="!d.merchantRules.value.length" class="text-xs text-slate-500 bg-slate-50 rounded-lg px-3 py-3 text-center">아직 가맹점 규칙이 없어요.</div>
      <div v-else class="overflow-x-auto">
        <table class="w-full text-xs">
          <thead>
            <tr class="text-left text-slate-500 border-b border-slate-200">
              <SortTh :sorter="merchantSorter" k="name" label="가맹점(거래 내용)" class="py-1.5 pr-2" />
              <SortTh :sorter="merchantSorter" k="count" :label="`${d.year.value}년 거래`" align="right" class="py-1.5 pr-2" />
              <SortTh :sorter="merchantSorter" k="amount" label="금액" align="right" class="py-1.5 pr-2" />
              <SortTh :sorter="merchantSorter" k="bucket" label="구분" class="py-1.5 pr-2" />
              <th class="py-1.5"><span class="sr-only">지우기</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="m in merchantSorter.sorted.value" :key="m.key" class="border-b border-slate-100">
              <td class="py-1 pr-2">{{ m.label }}</td>
              <td class="py-1 pr-2 text-right tabular-nums">{{ m.count }}건</td>
              <td class="py-1 pr-2 text-right tabular-nums">{{ Math.round(m.amount).toLocaleString() }}원</td>
              <td class="py-1 pr-2">
                <select
                  class="rounded-md border-slate-300 text-xs py-1"
                  :value="m.bucket === 'debit' ? 'credit' : m.bucket"
                  :aria-label="`${m.label} 가맹점 규칙 구분`"
                  @change="setMerchant(m, ($event.target as HTMLSelectElement).value)"
                >
                  <option v-for="c in (['credit', 'culture', 'market', 'transit', 'excluded', 'none'] as DeductionBucket[])" :key="c" :value="c">{{ merchantText(c) }}</option>
                </select>
              </td>
              <td class="py-1 text-right">
                <button type="button" class="px-2 py-1 rounded border border-slate-300 bg-white text-xs" :aria-label="`${m.label} 가맹점 규칙 지우기`" @click="removeMerchant(m)">지우기</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section>
      <div class="flex items-center justify-between gap-2 flex-wrap mb-1">
        <h4 class="text-sm font-semibold text-slate-800">카테고리 매핑</h4>
        <select v-model="categorySort" class="rounded-md border-slate-300 text-xs py-1" aria-label="카테고리 매핑 정렬">
          <option value="setting">설정 순서</option>
          <option value="name">이름순</option>
          <option value="changed">바꾼 것 먼저</option>
        </select>
      </div>
      <p class="text-[11px] text-slate-500 mb-2">카드로 결제한 거래의 카테고리별 기본 구분이에요. 거래 하나만 다르면 ‘구분 점검’에서 고치세요.</p>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-1.5 text-xs">
        <label v-for="c in expenseCategories" :key="c" class="flex items-center justify-between gap-2 border-b border-slate-100 py-1">
          <span class="truncate">{{ c }}</span>
          <select
            class="rounded-md border-slate-300 text-xs py-1"
            :value="d.state.value.categoryMap[c] ?? 'default'"
            :aria-label="`${c} 공제 구분`"
            @change="setMap(c, ($event.target as HTMLSelectElement).value)"
          >
            <option v-for="o in MAP_CHOICES" :key="o" :value="o">{{ MAP_TEXT(o, c) }}</option>
          </select>
        </label>
      </div>
    </section>
  </div>
</template>
