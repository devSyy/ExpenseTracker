<script setup lang="ts">
// 주택 상세 (설계 §4-2) — 기본정보 / 취득원가 / 연결 대출 / 시세 이력(차트+표).
// 시세를 바꾸면 기존 행을 덮어쓰지 않고 새 행을 추가한다. 같은 날짜면 확인 후 교체. '매입' 행은 지울 수 없다.
import { computed, reactive, ref } from 'vue'
import { formatEokMan, todayYmd } from '~/utils/format'
import { withBackupHint } from '~/utils/backupHint'
import { PRICE_SOURCES, PRICE_STALE_DAYS, type HouseSummary, type PriceSource } from '~/utils/housingData'
import { useHousing } from '~/composables/useHousing'
import { useLoans } from '~/composables/useLoans'

const props = defineProps<{ summary: HouseSummary }>()
const emit = defineEmits<{ (e: 'edit'): void; (e: 'remove'): void; (e: 'notify', kind: 'ok' | 'err', text: string): void }>()

const housing = useHousing()
const { state: loanState } = useLoans()

const SOURCE_LABEL: Record<PriceSource, string> = { purchase: '매입', trade: '실거래', quote: '공시·시세', manual: '직접 추정' }
const SOURCE_OPTIONS = PRICE_SOURCES.filter((s) => s !== 'purchase')

const house = computed(() => props.summary.house)
const rows = computed(() => housing.historyOf(house.value.id))
const rowsDesc = computed(() => [...rows.value].reverse())
const linkedLoans = computed(() => loanState.value.loans.filter((l) => l.houseId === house.value.id))
const readOnly = computed(() => !!house.value.soldAt)
const loansTo = computed(() => ({ path: '/housing', query: { tab: 'loans', house: house.value.id } }))

const won = (n: number) => `${Math.round(n).toLocaleString('ko-KR')}원`
const signed = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(Math.round(n)).toLocaleString('ko-KR')
const pct = (n: number | null, d = 1) => (n === null ? '–' : `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(d)}%`)
const tone = (n: number | null) => (n === null || n === 0 ? '' : n > 0 ? 'pos' : 'neg')

// ── 시세 추가 ──
const today = todayYmd()
const adding = ref(false)
const draft = reactive({ date: today, price: null as number | null, source: 'quote' as PriceSource })
const priceErr = computed(() => {
  if (!(Number(draft.price) >= 0) || draft.price === null) return '시세를 입력해 주세요'
  if (!draft.date) return '기준일을 입력해 주세요'
  if (draft.date > today) return '기준일은 오늘 이후일 수 없어요'
  if (draft.date < house.value.purchaseDate) return '기준일이 매입일보다 앞서요'
  if (draft.date === house.value.purchaseDate) return '매입일 시세는 매입 가격이에요. 매입 가격은 주택 정보 수정에서 바꿔 주세요'
  return ''
})
const priceTried = ref(false)
function openAdd() {
  Object.assign(draft, { date: today, price: props.summary.current.price, source: 'quote' })
  priceTried.value = false
  adding.value = true
}
function savePrice() {
  priceTried.value = true
  if (priceErr.value) return
  const point = { date: draft.date, price: Number(draft.price), source: draft.source }
  let r = housing.addPrice(house.value.id, point)
  if (r === 'conflict') {
    if (!window.confirm(`${draft.date}에 이미 시세 기록이 있습니다. 바꿀까요?`)) return
    r = housing.addPrice(house.value.id, point, true)
  }
  adding.value = false
  emit('notify', 'ok', withBackupHint(r === 'replaced' ? '같은 날 시세를 바꿨습니다' : '시세를 기록했습니다'))
}
function removeRow(id: string, date: string) {
  if (!window.confirm(`${date} 시세 기록을 삭제할까요?`)) return
  if (housing.removePrice(id)) emit('notify', 'ok', withBackupHint('시세 기록을 삭제했습니다'))
}

// ── 시세 차트(SVG) — 실제 기록만. 예측은 시뮬레이션 탭에서 점선으로 따로 보여 준다 ──
const W = 640, H = 200, PAD = { l: 8, r: 8, t: 16, b: 24 }
const chart = computed(() => {
  const pts = rows.value
  if (pts.length < 2) return null
  const t = (d: string) => new Date(d + 'T00:00:00').getTime()
  const x0 = t(pts[0].date), x1 = t(pts[pts.length - 1].date)
  const vals = pts.map((p) => p.price)
  let lo = Math.min(...vals), hi = Math.max(...vals)
  if (hi === lo) { hi += hi * 0.05 || 1; lo -= lo * 0.05 || 1 }
  const span = hi - lo
  lo -= span * 0.1; hi += span * 0.1
  const X = (d: string) => PAD.l + ((t(d) - x0) / (x1 - x0 || 1)) * (W - PAD.l - PAD.r)
  const Y = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo)) * (H - PAD.t - PAD.b)
  const dots = pts.map((p) => ({ x: X(p.date), y: Y(p.price), p }))
  const purchaseY = Y(house.value.purchasePrice)
  return {
    line: dots.map((d, i) => `${i ? 'L' : 'M'}${d.x.toFixed(1)},${d.y.toFixed(1)}`).join(' '),
    dots,
    purchaseY,
    first: pts[0].date.slice(0, 7),
    last: pts[pts.length - 1].date.slice(0, 7)
  }
})
const hoverIdx = ref<number | null>(null)
</script>

<template>
  <section class="card space-y-5">
    <!-- 머리 -->
    <div class="flex items-start justify-between gap-3 flex-wrap">
      <div>
        <div class="flex items-center gap-2 flex-wrap">
          <h3 class="text-lg font-extrabold text-slate-900">{{ house.name }}</h3>
          <span class="badge badge-muted">{{ house.kind }}</span>
          <span v-if="house.residence" class="badge badge-muted">{{ house.residence }}</span>
          <span v-if="readOnly" class="badge badge-ok">매도 완료</span>
        </div>
        <p v-if="house.address" class="hint mt-1">{{ house.address }}</p>
      </div>
      <div v-if="!readOnly" class="flex gap-2">
        <button type="button" class="btn-outline" @click="emit('edit')">정보 수정</button>
        <button type="button" class="btn-outline text-rose-700" @click="emit('remove')">삭제</button>
      </div>
    </div>

    <!-- 요약 -->
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <div class="rounded-lg bg-slate-50 p-3">
        <div class="text-xs font-bold text-slate-500">현재 시세</div>
        <div class="mt-1 font-extrabold text-slate-900 tabular-nums">{{ formatEokMan(summary.current.price) }}</div>
        <div class="text-[11px] text-slate-500 mt-0.5">
          <template v-if="summary.current.fallback">매입가 대체</template>
          <template v-else>{{ summary.current.date }} · {{ SOURCE_LABEL[summary.current.source] }}</template>
        </div>
      </div>
      <div class="rounded-lg bg-slate-50 p-3">
        <div class="text-xs font-bold text-slate-500">대출 잔액</div>
        <div class="mt-1 font-extrabold text-slate-900 tabular-nums">{{ formatEokMan(summary.loanBalance) }}</div>
        <div class="text-[11px] text-slate-500 mt-0.5">연결 {{ summary.loanCount }}건</div>
      </div>
      <div class="rounded-lg bg-slate-50 p-3">
        <div class="text-xs font-bold text-slate-500" title="집값에서 갚아야 할 대출을 뺀, 진짜 내 몫">순자산 ⓘ</div>
        <div :class="['mt-1 font-extrabold tabular-nums', summary.equity < 0 ? 'neg' : 'text-slate-900']">{{ formatEokMan(summary.equity) }}</div>
        <div class="text-[11px] text-slate-500 mt-0.5">시세 − 대출 잔액</div>
      </div>
      <div class="rounded-lg bg-slate-50 p-3">
        <div class="text-xs font-bold text-slate-500" title="집값 중 대출이 차지하는 비율. 60%면 집값 10억 중 6억이 빚">LTV ⓘ</div>
        <div class="mt-1 font-extrabold text-slate-900 tabular-nums">{{ summary.ltv === null ? '–' : summary.ltv.toFixed(1) + '%' }}</div>
        <div class="text-[11px] text-slate-500 mt-0.5">대출 잔액 ÷ 시세</div>
      </div>
    </div>

    <!-- 안내 -->
    <div class="space-y-1.5">
      <p v-if="summary.current.fallback" class="text-xs rounded-md bg-amber-50 text-amber-900 px-3 py-2">현재 시세가 없어 매입가로 계산했어요. 시세를 입력해 주세요.</p>
      <p v-else-if="summary.staleDays !== null && summary.staleDays > PRICE_STALE_DAYS" class="text-xs rounded-md bg-amber-50 text-amber-900 px-3 py-2">시세가 {{ Math.floor(summary.staleDays / 30) }}개월 전 값이에요. 시세를 갱신해 주세요.</p>
      <p v-if="summary.loanCount === 0 && !readOnly" class="text-xs rounded-md bg-slate-50 text-slate-600 px-3 py-2">대출이 없나요? 대출이 있다면 연결해야 정확한 순자산이 나와요. <NuxtLink :to="loansTo" class="font-bold text-brand-700 hover:underline">대출 연결하기 ›</NuxtLink></p>
      <p v-if="summary.equity < 0" class="text-xs rounded-md bg-rose-50 text-rose-800 px-3 py-2">현재 시세가 대출 잔액보다 낮아요({{ formatEokMan(summary.equity) }}).</p>
    </div>

    <div class="grid lg:grid-cols-2 gap-5">
      <!-- 취득원가 -->
      <div>
        <h4 class="text-sm font-extrabold text-slate-800 mb-2">취득원가</h4>
        <table class="w-full text-sm">
          <tbody>
            <tr><td class="py-1.5 text-slate-500">매입 가격 <span class="text-[11px]">({{ house.purchaseDate }})</span></td><td class="py-1.5 text-right tabular-nums">{{ won(house.purchasePrice) }}</td></tr>
            <tr><td class="py-1.5 text-slate-500">취득세</td><td class="py-1.5 text-right tabular-nums"><span v-if="house.acqTax === null" class="badge badge-warn">미입력</span><template v-else>{{ won(house.acqTax) }}</template></td></tr>
            <tr><td class="py-1.5 text-slate-500">중개수수료</td><td class="py-1.5 text-right tabular-nums"><span v-if="house.brokerFee === null" class="badge badge-warn">미입력</span><template v-else>{{ won(house.brokerFee) }}</template></td></tr>
            <tr><td class="py-1.5 text-slate-500">기타 취득 비용</td><td class="py-1.5 text-right tabular-nums">{{ won(house.otherAcqCost ?? 0) }}</td></tr>
            <tr class="border-t border-slate-200"><td class="pt-2 font-bold text-slate-800">실제 취득원가</td><td class="pt-2 text-right font-extrabold tabular-nums">{{ won(summary.acq.total) }}</td></tr>
          </tbody>
        </table>
        <p v-if="summary.acq.missing.length" class="hint mt-2">{{ summary.acq.missing.join('·') }} 미입력 — 실제 원가보다 낮게 계산됐어요. 이익이 실제보다 크게 보일 수 있어요.</p>
        <div class="mt-3 text-sm flex flex-wrap gap-x-4 gap-y-1">
          <span class="text-slate-500">매입가 대비 평가 손익</span>
          <b :class="['tabular-nums', tone(summary.gain)]">{{ signed(summary.gain) }}원 ({{ pct(summary.gainPct) }})</b>
          <span class="text-slate-500" title="보유 1년 미만은 짧은 기간 왜곡을 피하려고 표시하지 않아요">연환산 {{ pct(summary.annualPct) }}</span>
        </div>
      </div>

      <!-- 연결 대출 -->
      <div>
        <h4 class="text-sm font-extrabold text-slate-800 mb-2">연결 대출</h4>
        <ul v-if="linkedLoans.length" class="divide-y divide-slate-100 text-sm">
          <li v-for="l in linkedLoans" :key="l.id" class="py-2 flex items-center justify-between gap-3">
            <div class="min-w-0">
              <div class="font-bold text-slate-800 truncate">{{ l.institution || '금융기관 미지정' }} <span class="font-medium text-slate-500">{{ l.product }}</span></div>
              <div class="text-[11px] text-slate-500">{{ l.repaymentMethod }} · 연 {{ l.rate }}% · 만기 {{ l.maturityDate || '–' }}<template v-if="l.status === '만기'"> · 만기 처리됨</template></div>
            </div>
            <b class="tabular-nums whitespace-nowrap">{{ formatEokMan(l.balance) }}</b>
          </li>
        </ul>
        <p v-else class="hint">연결된 대출이 없어요.</p>
        <NuxtLink v-if="!readOnly" :to="loansTo" class="inline-block mt-2 text-xs font-bold text-brand-700 hover:underline">{{ linkedLoans.length ? '대출 현황·연결 관리 ›' : '대출 연결하기 ›' }}</NuxtLink>
      </div>
    </div>

    <!-- 시세 이력 -->
    <div>
      <div class="flex items-center justify-between gap-2 mb-2">
        <h4 class="text-sm font-extrabold text-slate-800 flex items-center gap-2">시세 이력 <span class="count-pill">{{ rows.length }}건</span></h4>
        <button v-if="!readOnly && !adding" type="button" class="btn-mini" @click="openAdd">+ 시세 기록</button>
      </div>

      <form v-if="adding" class="form-panel mb-3" novalidate @submit.prevent="savePrice">
        <div class="grid grid-cols-1 sm:grid-cols-4 gap-x-4 gap-y-3 items-start">
          <label class="fld">
            <span>기준일</span>
            <input v-model="draft.date" type="date" :min="house.purchaseDate" :max="today" class="form-input-md" />
          </label>
          <div class="fld">
            <span>시세</span>
            <div class="relative">
              <CommaInput v-model="draft.price" nullable placeholder="0" class="form-input-md num tabular-nums" aria-label="시세" />
              <i class="sfx">원</i>
            </div>
            <KoAmount :value="draft.price" />
          </div>
          <label class="fld">
            <span>출처</span>
            <select v-model="draft.source" class="form-input-md">
              <option v-for="s in SOURCE_OPTIONS" :key="s" :value="s">{{ SOURCE_LABEL[s] }}</option>
            </select>
          </label>
          <div class="flex gap-2 sm:pt-5">
            <button type="submit" class="btn-primary flex-1">기록</button>
            <button type="button" class="btn-outline" @click="adding = false">취소</button>
          </div>
        </div>
        <p v-if="priceTried && priceErr" class="err mt-2">{{ priceErr }}</p>
        <p class="hint mt-2">기존 기록은 그대로 두고 새 기록을 추가해요. 현재 시세는 기준일이 가장 늦은 기록이에요.</p>
      </form>

      <div v-if="chart" class="relative mb-3">
        <svg :viewBox="`0 0 ${W} ${H}`" class="w-full h-auto" role="img" :aria-label="`${house.name} 시세 추이`" @mouseleave="hoverIdx = null">
          <line :x1="PAD.l" :x2="W - PAD.r" :y1="chart.purchaseY" :y2="chart.purchaseY" class="stroke-slate-300" stroke-dasharray="4 4" />
          <text :x="W - PAD.r" :y="chart.purchaseY - 4" text-anchor="end" class="fill-slate-400" font-size="11">매입가</text>
          <path :d="chart.line" fill="none" class="stroke-brand-600" stroke-width="2" />
          <g v-for="(d, i) in chart.dots" :key="d.p.id">
            <circle :cx="d.x" :cy="d.y" :r="hoverIdx === i ? 5 : 3.5" class="fill-white stroke-brand-600" stroke-width="2" />
            <rect :x="d.x - 12" :y="0" width="24" :height="H" fill="transparent" @mouseenter="hoverIdx = i" @focus="hoverIdx = i" />
          </g>
          <text :x="PAD.l" :y="H - 6" class="fill-slate-400" font-size="11">{{ chart.first }}</text>
          <text :x="W - PAD.r" :y="H - 6" text-anchor="end" class="fill-slate-400" font-size="11">{{ chart.last }}</text>
        </svg>
        <div v-if="hoverIdx !== null" class="absolute top-0 left-1/2 -translate-x-1/2 rounded-md bg-slate-900 text-white text-xs px-2.5 py-1.5 tabular-nums pointer-events-none">
          {{ chart.dots[hoverIdx].p.date }} · {{ formatEokMan(chart.dots[hoverIdx].p.price) }} · {{ SOURCE_LABEL[chart.dots[hoverIdx].p.source] }}
        </div>
      </div>

      <div class="overflow-x-auto -mx-1">
        <table class="w-full text-sm min-w-[560px]">
          <thead>
            <tr class="text-left">
              <th class="th">기준일</th>
              <th class="th text-right">시세</th>
              <th class="th">출처</th>
              <th class="th text-right">직전 대비</th>
              <th class="th text-right">매입가 대비</th>
              <th class="th text-right" title="(시세 ÷ 매입가)^(1/보유연수) − 1. 보유 1년 미만은 –">연환산 ⓘ</th>
              <th class="th" />
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in rowsDesc" :key="r.id">
              <td class="td tabular-nums">{{ r.date }}</td>
              <td class="td text-right tabular-nums font-bold">{{ won(r.price) }}</td>
              <td class="td"><span :class="['badge', r.source === 'purchase' ? 'badge-ok' : 'badge-muted']">{{ SOURCE_LABEL[r.source] }}</span></td>
              <td :class="['td text-right tabular-nums', tone(r.delta)]">
                <template v-if="r.delta === null">–</template>
                <template v-else>{{ signed(r.delta) }} <span class="text-[11px]">({{ pct(r.deltaPct) }})</span></template>
              </td>
              <td :class="['td text-right tabular-nums', tone(r.fromPurchase)]">
                <template v-if="r.source === 'purchase'">–</template>
                <template v-else>{{ signed(r.fromPurchase) }} <span class="text-[11px]">({{ pct(r.fromPurchasePct) }})</span></template>
              </td>
              <td class="td text-right tabular-nums">{{ pct(r.annualPct, 2) }}</td>
              <td class="td text-right">
                <button v-if="r.source !== 'purchase' && !readOnly" type="button" class="text-xs text-slate-400 hover:text-rose-600" :aria-label="`${r.date} 시세 삭제`" @click="removeRow(r.id, r.date)">삭제</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="rows.length < 2" class="hint mt-2">시세를 기록하면 매입가부터의 변화를 그래프로 보여 드려요.</p>
    </div>

    <p v-if="house.memo" class="hint whitespace-pre-line border-t border-slate-100 pt-3">{{ house.memo }}</p>
  </section>
</template>

<style scoped src="./housing.css"></style>
