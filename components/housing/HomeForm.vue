<script setup lang="ts">
// 주택 등록·수정 폼 (설계 §4-1).
// ① 기본(필수 3개: 주택명·매입 가격·매입일) — 이것만으로 저장된다.
// ② 분석 정확도 높이기(선택) — 비워 두면 '미입력'(null)으로 저장하고, 0으로 확정하지 않는다.
// 새 주택이면 '현재 시세'를 함께 받아 시세 이력의 첫 기록으로 남긴다. 수정 때는 시세를 상세 화면의 시세 이력에서 바꾼다.
import { computed, reactive, ref } from 'vue'
import { todayYmd } from '~/utils/format'
import { HOUSE_KINDS, PRICE_SOURCES, acquisitionCost, type House, type PriceSource } from '~/utils/housingData'
import type { HouseInput } from '~/composables/useHousing'

const props = defineProps<{ house?: House | null }>()
const emit = defineEmits<{
  (e: 'save', input: HouseInput, initialPrice: { price: number; date: string; source: PriceSource } | null): void
  (e: 'cancel'): void
}>()

const SOURCE_LABEL: Record<PriceSource, string> = { purchase: '매입', trade: '실거래', quote: '공시·시세 사이트', manual: '직접 추정' }
const SOURCE_OPTIONS = PRICE_SOURCES.filter((s) => s !== 'purchase')

const editing = computed(() => !!props.house)
const today = todayYmd()

const h = props.house
const draft = reactive({
  name: h?.name ?? '우리집',
  kind: h?.kind ?? '아파트',
  address: h?.address ?? '',
  purchasePrice: h?.purchasePrice ?? null as number | null,
  purchaseDate: h?.purchaseDate ?? '',
  acqTax: h?.acqTax ?? null as number | null,
  brokerFee: h?.brokerFee ?? null as number | null,
  otherAcqCost: h?.otherAcqCost ?? null as number | null,
  holdYears: h?.holdYears ?? null as number | null,
  residence: h?.residence ?? null as House['residence'],
  homeCount: h?.homeCount ?? null as number | null,
  memo: h?.memo ?? '',
  // 새 주택일 때만
  price: null as number | null,
  priceDate: today,
  priceSource: 'quote' as PriceSource
})

// 선택 항목이 하나라도 채워져 있으면 처음부터 펼친다
const moreOpen = ref(!!h && [h.acqTax, h.brokerFee, h.otherAcqCost, h.holdYears, h.residence, h.homeCount].some((v) => v !== null) || !!h?.address || !!h?.memo)
const tried = ref(false)

const errors = computed(() => {
  const e: Record<string, string> = {}
  const name = draft.name.trim()
  if (!name) e.name = '주택명을 입력해 주세요'
  else if (name.length > 30) e.name = '주택명은 30자까지 쓸 수 있어요'
  if (!(Number(draft.purchasePrice) > 0)) e.purchasePrice = '매입 가격을 입력해 주세요'
  if (!draft.purchaseDate) e.purchaseDate = '매입일을 입력해 주세요'
  else if (draft.purchaseDate > today) e.purchaseDate = '매입일은 오늘 이후일 수 없어요'
  if (!editing.value && draft.price !== null) {
    if (!draft.priceDate) e.priceDate = '시세 기준일을 입력해 주세요'
    else if (draft.priceDate > today) e.priceDate = '시세 기준일은 오늘 이후일 수 없어요'
    else if (draft.purchaseDate && draft.priceDate < draft.purchaseDate) e.priceDate = '시세 기준일이 매입일보다 앞서요'
  }
  if (draft.holdYears !== null && (draft.holdYears < 1 || draft.holdYears > 40)) e.holdYears = '1~40년 사이로 입력해 주세요'
  if (draft.memo.length > 500) e.memo = '메모는 500자까지 쓸 수 있어요'
  return e
})
const valid = computed(() => Object.keys(errors.value).length === 0)

/** 입력 중 미리보기 — 실제 취득원가 */
const acqPreview = computed(() => {
  const price = Number(draft.purchasePrice) || 0
  if (price <= 0) return null
  const r = acquisitionCost({
    id: '', name: '', kind: '아파트', purchasePrice: price, purchaseDate: today,
    acqTax: draft.acqTax, brokerFee: draft.brokerFee, otherAcqCost: draft.otherAcqCost,
    holdYears: null, residence: null, homeCount: null
  })
  return { ...r, extraPct: ((r.total - price) / price) * 100 }
})

const numOrNull = (v: unknown): number | null => {
  if (v === '' || v === null || v === undefined) return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function submit() {
  tried.value = true
  if (!valid.value) return
  const input: HouseInput = {
    name: draft.name.trim(),
    kind: draft.kind,
    address: draft.address.trim() || undefined,
    purchasePrice: Number(draft.purchasePrice),
    purchaseDate: draft.purchaseDate,
    acqTax: draft.acqTax,
    brokerFee: draft.brokerFee,
    otherAcqCost: draft.otherAcqCost,
    holdYears: numOrNull(draft.holdYears),
    residence: draft.residence,
    homeCount: numOrNull(draft.homeCount),
    memo: draft.memo.trim() || undefined,
    memberId: h?.memberId,
    soldAt: h?.soldAt ?? null
  }
  const initial = !editing.value && draft.price !== null
    ? { price: draft.price, date: draft.priceDate, source: draft.priceSource }
    : null
  emit('save', input, initial)
}

const fmt = (n: number) => Math.round(n).toLocaleString('ko-KR')
</script>

<template>
  <form class="form-panel" novalidate @submit.prevent="submit">
    <div class="flex items-center justify-between mb-3">
      <b class="text-sm text-slate-900">{{ editing ? '주택 정보 수정' : '주택 등록' }}</b>
      <button type="button" class="text-xs text-slate-500 hover:text-slate-800" @click="emit('cancel')">닫기 ✕</button>
    </div>

    <p v-if="!editing" class="hint mb-3">주택명·매입 가격·매입일만 있으면 시작할 수 있어요. 나머지는 나중에 채워도 됩니다.</p>

    <div class="grid grid-cols-1 sm:grid-cols-3 gap-x-4 gap-y-3">
      <label class="fld">
        <span>주택명 *</span>
        <input v-model="draft.name" type="text" maxlength="30" class="form-input-md" placeholder="우리집" />
        <em v-if="tried && errors.name" class="err not-italic">{{ errors.name }}</em>
      </label>
      <div class="fld">
        <span>매입 가격 *</span>
        <div class="relative">
          <CommaInput v-model="draft.purchasePrice" nullable placeholder="0" class="form-input-md num tabular-nums" aria-label="매입 가격" />
          <i class="sfx">원</i>
        </div>
        <KoAmount :value="draft.purchasePrice" />
        <em v-if="tried && errors.purchasePrice" class="err not-italic">{{ errors.purchasePrice }}</em>
      </div>
      <label class="fld">
        <span>매입일 *</span>
        <input v-model="draft.purchaseDate" type="date" :max="today" class="form-input-md" />
        <em v-if="tried && errors.purchaseDate" class="err not-italic">{{ errors.purchaseDate }}</em>
      </label>
    </div>

    <!-- 새 주택: 현재 시세(권장) -->
    <div v-if="!editing" class="mt-4 rounded-lg border border-slate-200 bg-white p-3">
      <div class="text-xs font-bold text-slate-700 mb-2">현재 시세 <span class="font-medium text-slate-400">(권장 · 비우면 매입가로 계산)</span></div>
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-x-4 gap-y-3">
        <div class="fld">
          <span>시세</span>
          <div class="relative">
            <CommaInput v-model="draft.price" nullable placeholder="매입가와 같음" class="form-input-md num tabular-nums" aria-label="현재 시세" />
            <i class="sfx">원</i>
          </div>
          <KoAmount :value="draft.price" />
        </div>
        <label class="fld">
          <span>시세 기준일</span>
          <input v-model="draft.priceDate" type="date" :max="today" class="form-input-md" :disabled="draft.price === null" />
          <em v-if="tried && errors.priceDate" class="err not-italic">{{ errors.priceDate }}</em>
        </label>
        <label class="fld">
          <span>출처</span>
          <select v-model="draft.priceSource" class="form-input-md" :disabled="draft.price === null">
            <option v-for="s in SOURCE_OPTIONS" :key="s" :value="s">{{ SOURCE_LABEL[s] }}</option>
          </select>
        </label>
      </div>
    </div>

    <!-- ② 분석 정확도 높이기 -->
    <div class="mt-4">
      <button type="button" class="text-sm font-bold text-brand-700 hover:underline" :aria-expanded="moreOpen" @click="moreOpen = !moreOpen">
        {{ moreOpen ? '▾' : '▸' }} 분석 정확도 높이기 <span class="font-medium text-slate-400">(선택)</span>
      </button>
      <div v-if="moreOpen" class="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-3">
        <label class="fld">
          <span>주택 유형</span>
          <select v-model="draft.kind" class="form-input-md">
            <option v-for="k in HOUSE_KINDS" :key="k" :value="k">{{ k }}</option>
          </select>
        </label>
        <label class="fld lg:col-span-2">
          <span>주소</span>
          <input v-model="draft.address" type="text" class="form-input-md" placeholder="외부 조회 없이 메모용으로만 저장돼요" />
        </label>
        <div class="fld">
          <span>취득세 <span class="font-medium text-slate-400" title="취득세는 집값·주택 수·면적에 따라 보통 집값의 1~3%대예요(다주택·조정지역은 더 높을 수 있음). 영수증 금액을 넣는 게 가장 정확해요.">ⓘ</span></span>
          <div class="relative">
            <CommaInput v-model="draft.acqTax" nullable placeholder="미입력" class="form-input-md num tabular-nums" aria-label="취득세" />
            <i class="sfx">원</i>
          </div>
          <KoAmount :value="draft.acqTax" />
        </div>
        <div class="fld">
          <span>중개수수료</span>
          <div class="relative">
            <CommaInput v-model="draft.brokerFee" nullable placeholder="미입력" class="form-input-md num tabular-nums" aria-label="중개수수료" />
            <i class="sfx">원</i>
          </div>
          <KoAmount :value="draft.brokerFee" />
        </div>
        <div class="fld">
          <span>기타 취득 비용 <span class="font-medium text-slate-400" title="법무사·등기·채권 할인·이사 비용 등">ⓘ</span></span>
          <div class="relative">
            <CommaInput v-model="draft.otherAcqCost" nullable placeholder="0" class="form-input-md num tabular-nums" aria-label="기타 취득 비용" />
            <i class="sfx">원</i>
          </div>
          <KoAmount :value="draft.otherAcqCost" />
        </div>
        <label class="fld">
          <span>예상 보유 기간</span>
          <div class="relative">
            <input v-model.number="draft.holdYears" type="number" min="1" max="40" class="form-input-md num tabular-nums" placeholder="미입력" />
            <i class="sfx">년</i>
          </div>
          <em v-if="tried && errors.holdYears" class="err not-italic">{{ errors.holdYears }}</em>
        </label>
        <label class="fld">
          <span>거주 여부</span>
          <select v-model="draft.residence" class="form-input-md">
            <option :value="null">미입력</option>
            <option value="실거주">실거주</option>
            <option value="임대">임대</option>
          </select>
        </label>
        <label class="fld">
          <span>보유 주택 수</span>
          <select v-model="draft.homeCount" class="form-input-md">
            <option :value="null">미입력</option>
            <option :value="1">1주택</option>
            <option :value="2">2주택</option>
            <option :value="3">3주택 이상</option>
          </select>
        </label>
        <label class="fld sm:col-span-2 lg:col-span-3">
          <span>메모</span>
          <textarea v-model="draft.memo" rows="2" maxlength="500" class="form-input-md" />
          <em v-if="tried && errors.memo" class="err not-italic">{{ errors.memo }}</em>
        </label>
      </div>
    </div>

    <div v-if="acqPreview" class="mt-4 rounded-lg bg-white border border-slate-200 p-3 text-sm flex flex-wrap items-center gap-x-4 gap-y-1">
      <span class="text-slate-500">실제 취득원가</span>
      <b class="tabular-nums text-slate-900">{{ fmt(acqPreview.total) }}원</b>
      <span class="text-xs text-slate-500 tabular-nums">매입가 대비 부대비용 {{ acqPreview.extraPct.toFixed(1) }}%</span>
      <span v-if="acqPreview.missing.length" class="badge badge-warn">{{ acqPreview.missing.join('·') }} 미입력 — 실제 원가보다 낮게 계산됨</span>
    </div>

    <div class="mt-4 flex justify-end gap-2">
      <button type="button" class="btn-outline" @click="emit('cancel')">취소</button>
      <button type="submit" class="btn-primary">{{ editing ? '저장' : '등록' }}</button>
    </div>
  </form>
</template>

<style scoped src="./housing.css"></style>
