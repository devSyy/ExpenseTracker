<script setup lang="ts">
// 카드 소득공제 — 공제 구분 점검 (설계 §4-5). 자동 판정이 틀릴 수 있는 거래를 확인·수정한다.
// 수동 지정은 deduction:state:v1.overrides에 거래 id로 저장 — 거래 레코드는 바꾸지 않는다.
import { computed, ref } from 'vue'
import { useCardDeduction, type DedRow } from '~/composables/useCardDeduction'
import { useFamily } from '~/composables/useFamily'
import type { DeductionBucket } from '~/utils/deductionRules'
import { formatGrouped } from '~/utils/format'

const emit = defineEmits<{ (e: 'notify', kind: 'ok' | 'err', text: string): void }>()
const d = useCardDeduction()
const fam = useFamily()

type Filter = 'review' | 'excluded' | 'override' | 'skipped' | 'all'
const filter = ref<Filter>('review')
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'review', label: '확인 필요' },
  { value: 'excluded', label: '공제 제외' },
  { value: 'override', label: '직접 지정' },
  { value: 'skipped', label: '계산 대상 아님' },
  { value: 'all', label: '전체' }
]
// 'none' = 카드·현금영수증 결제가 아님(카드로 잘못 잡힌 계좌이체 등). '공제 제외'는 카드 결제지만 법상 제외되는 것
const CHOICES: DeductionBucket[] = ['credit', 'debit', 'culture', 'market', 'transit', 'excluded', 'none']
const CHOICE_TEXT: Record<DeductionBucket, string> = {
  credit: '신용카드 15%', debit: '체크·현금 30%', culture: '문화체육 30%', market: '전통시장 40%', transit: '대중교통 40%',
  excluded: '공제 제외', none: '카드 결제 아님'
}

const overrides = computed(() => d.state.value.overrides)
const list = computed<DedRow[]>(() => {
  const rows = d.rows.value
  switch (filter.value) {
    case 'review': return d.reviewRows.value
    case 'excluded': return rows.filter((r) => r.cls?.bucket === 'excluded')
    case 'override': return rows.filter((r) => r.tx.id in overrides.value)
    case 'skipped': return rows.filter((r) => r.skipped)
    default: return rows
  }
})
const count = (f: Filter) => {
  const rows = d.rows.value
  if (f === 'review') return d.reviewRows.value.length
  if (f === 'excluded') return rows.filter((r) => r.cls?.bucket === 'excluded').length
  if (f === 'override') return rows.filter((r) => r.tx.id in overrides.value).length
  if (f === 'skipped') return rows.filter((r) => r.skipped).length
  return rows.length
}

const PAGE = 100
const shown = ref(PAGE)
const visible = computed(() => list.value.slice().sort((a, b) => +new Date(b.tx.date) - +new Date(a.tx.date)).slice(0, shown.value))

const won = (n: number) => formatGrouped(Math.round(n), true)
const ymd = (x: Date | string) => {
  const dt = x instanceof Date ? x : new Date(x)
  return `${dt.getMonth() + 1}/${dt.getDate()}`
}
const nameOf = (id: string | null) => (id ? fam.members.value.find((m) => m.id === id)?.name ?? '—' : '—')

function onSet(r: DedRow, v: string) {
  if (v === 'auto') d.setOverride(r.tx.id, null)
  else d.setOverride(r.tx.id, v as DeductionBucket)
  emit('notify', 'ok', v === 'auto' ? '자동 판정으로 되돌렸어요' : `‘${r.tx.description}’을(를) ${CHOICE_TEXT[v as DeductionBucket]}(으)로 지정했어요`)
}
function onConfirm(r: DedRow) {
  d.dismissReview([r.tx.id])
}
function onConfirmAll() {
  const ids = list.value.map((r) => r.tx.id)
  if (!ids.length || !window.confirm(`확인 필요 ${ids.length}건을 지금 판정대로 확인할까요?`)) return
  d.dismissReview(ids)
  emit('notify', 'ok', `${ids.length}건을 확인했어요`)
}
</script>

<template>
  <div>
    <div class="flex items-center gap-1.5 flex-wrap mb-3" role="tablist" aria-label="거래 필터">
      <button
        v-for="f in FILTERS"
        :key="f.value"
        type="button"
        role="tab"
        :aria-selected="filter === f.value"
        :class="['px-2.5 py-1 rounded-full border text-xs', filter === f.value ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200']"
        @click="filter = f.value; shown = PAGE"
      >{{ f.label }} <span class="opacity-70">{{ count(f.value) }}</span></button>
      <div class="flex-1"></div>
      <button v-if="filter === 'review' && list.length > 1" type="button" class="px-2 py-1 rounded border border-slate-300 bg-white text-xs" @click="onConfirmAll">지금 판정대로 모두 확인</button>
    </div>

    <div v-if="!list.length" class="text-sm text-slate-500 bg-slate-50 rounded-lg px-3 py-4 text-center">
      {{ filter === 'review' ? '확인할 거래가 없어요.' : '해당하는 거래가 없어요.' }}
    </div>
    <div v-else class="overflow-x-auto">
      <table class="w-full text-xs">
        <thead>
          <tr class="text-left text-slate-500 border-b border-slate-200">
            <th class="py-1.5 pr-2">날짜</th>
            <th class="py-1.5 pr-2">내용</th>
            <th class="py-1.5 pr-2 text-right">금액</th>
            <th class="py-1.5 pr-2">사용자</th>
            <th class="py-1.5 pr-2">판정 근거</th>
            <th class="py-1.5">구분</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in visible" :key="r.tx.id" class="border-b border-slate-100 align-top">
            <td class="py-1.5 pr-2 whitespace-nowrap text-slate-500">{{ ymd(r.tx.date) }}</td>
            <td class="py-1.5 pr-2 min-w-[9rem]">
              <div class="text-slate-800">{{ r.tx.description }}</div>
              <div class="text-[11px] text-slate-400">{{ r.tx.category }} · {{ r.tx.paymentMethod }}</div>
            </td>
            <td class="py-1.5 pr-2 text-right tabular-nums">{{ won(Math.abs(Number(r.tx.amount) || 0)) }}</td>
            <td class="py-1.5 pr-2 whitespace-nowrap">{{ nameOf(r.ownerId) }}</td>
            <td class="py-1.5 pr-2 text-slate-600 min-w-[9rem]">{{ r.skipped ?? r.cls?.reason }}</td>
            <td class="py-1.5">
              <div v-if="!r.skipped && r.cls" class="flex items-center gap-1 flex-wrap">
                <select
                  class="rounded-md border-slate-300 text-xs py-1"
                  :value="r.tx.id in overrides ? overrides[r.tx.id] : 'auto'"
                  :aria-label="`${r.tx.description} 공제 구분`"
                  @change="onSet(r, ($event.target as HTMLSelectElement).value)"
                >
                  <option value="auto">{{ r.tx.id in overrides ? '자동 판정으로' : `자동: ${CHOICE_TEXT[r.cls.bucket]}` }}</option>
                  <option v-for="c in CHOICES" :key="c" :value="c">{{ CHOICE_TEXT[c] }}</option>
                </select>
                <button v-if="filter === 'review'" type="button" class="px-2 py-1 rounded border border-slate-300 bg-white text-xs" @click="onConfirm(r)">확인</button>
              </div>
              <span v-else class="text-slate-400">—</span>
            </td>
          </tr>
        </tbody>
      </table>
      <div v-if="list.length > shown" class="mt-2 text-center">
        <button type="button" class="px-3 py-1 rounded border border-slate-300 bg-white text-xs" @click="shown += PAGE">더 보기 ({{ list.length - shown }}건 남음)</button>
      </div>
    </div>
    <p class="mt-3 text-[11px] text-slate-400">
      계좌이체·현금으로 내고 현금영수증을 받은 거래는 ‘전체’에서 찾아 체크·현금 30%로 지정하세요. 중고차는 구입액의 10%만 공제되니 공제 제외로 두고 따로 계산하세요.
    </p>
  </div>
</template>
