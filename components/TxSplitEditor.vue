<script setup lang="ts">
// 거래 나누기 — 거래 상세 서랍 안의 한 칸. 결제 한 건을 여러 지출 카테고리로 나눠 센다 (규칙은 utils/txSplit.ts).
import { computed, ref, watch } from 'vue'
import { useExpenses } from '~/composables/useExpenses'
import { useTaxonomies } from '~/composables/useTaxonomies'
import { formatKRW } from '~/utils/format'
import { MAX_PARTS, partsError, validParts } from '~/utils/txSplit'

const props = defineProps<{ txId: string }>()
const emit = defineEmits<{ (e: 'message', kind: 'ok' | 'err', text: string): void }>()

const { transactions, setSplits, splitBlockReason } = useExpenses()
const { visibleExpenseCategoryNames } = useTaxonomies()

const tx = computed(() => transactions.value.find((t) => t.id === props.txId))
const saved = computed(() => (tx.value ? validParts(tx.value) : null))
const blocked = computed(() => (tx.value ? splitBlockReason(tx.value) : null))
const parts = ref<{ category: string; amount: number | null }[] | null>(null)
watch(() => props.txId, () => { parts.value = null })

const options = computed(() => [...new Set([...visibleExpenseCategoryNames.value, ...(parts.value ?? []).map((p) => p.category).filter(Boolean)])].filter((c) => c !== '환불'))
const clean = computed(() => (parts.value ?? []).map((p) => ({ category: p.category, amount: Number(p.amount) || 0 })))
const error = computed(() => (tx.value && parts.value ? partsError(tx.value.amount, clean.value) : null))

function start() {
  const t = tx.value
  if (!t) return
  parts.value = saved.value ? saved.value.map((p) => ({ ...p })) : [{ category: t.category, amount: t.amount }, { category: '', amount: null }]
}
/** 마지막 칸에 남은 금액을 채운다 */
function fillRest(i: number) {
  const t = tx.value, list = parts.value
  if (!t || !list) return
  const others = list.reduce((s, p, k) => s + (k === i ? 0 : Number(p.amount) || 0), 0)
  if (t.amount - others > 0) list[i]!.amount = t.amount - others
}
function apply() {
  const r = setSplits(props.txId, clean.value)
  if (r.ok) parts.value = null
  emit('message', r.ok ? 'ok' : 'err', r.ok ? '거래를 나눴습니다 (거래내역에서 저장 필요)' : r.reason ?? '나누지 못했습니다')
}
function clear() {
  const r = setSplits(props.txId, null)
  parts.value = null
  emit('message', r.ok ? 'ok' : 'err', r.ok ? '나누기를 풀었습니다 (거래내역에서 저장 필요)' : r.reason ?? '풀지 못했습니다')
}
</script>

<template>
  <section v-if="tx && (!blocked || saved)" data-test="split-editor">
    <div class="x-label mb-1.5">나누기 <span class="font-medium text-slate-400">· 한 번에 결제한 금액을 여러 카테고리로 나눠 셉니다</span></div>
    <template v-if="!parts">
      <ul v-if="saved" class="rounded-lg bg-slate-50 px-3 py-2 text-sm space-y-0.5">
        <li v-for="p in saved" :key="p.category" class="flex justify-between"><span>{{ p.category }}</span><b class="tabular-nums">{{ formatKRW(p.amount) }}</b></li>
      </ul>
      <div class="flex gap-1.5 mt-2">
        <button type="button" class="x-btn-sm" data-test="split-start" @click="start">{{ saved ? '나눈 금액 고치기' : '카테고리로 나누기' }}</button>
        <button v-if="saved" type="button" class="x-btn-sm" data-test="split-clear" @click="clear">나누기 풀기</button>
      </div>
    </template>
    <template v-else>
      <div v-for="(p, i) in parts" :key="i" class="flex items-center gap-1.5 mb-1.5">
        <select v-model="p.category" class="x-input flex-1 min-w-0" :aria-label="`${i + 1}번째 카테고리`">
          <option value="" disabled>카테고리 선택</option>
          <option v-for="c in options" :key="c" :value="c">{{ c }}</option>
        </select>
        <CommaInput v-model="p.amount" class="x-input !w-28 text-right tabular-nums" placeholder="금액" :aria-label="`${i + 1}번째 금액`" />
        <button type="button" class="x-btn-sm" title="남은 금액을 이 칸에 채웁니다" @click="fillRest(i)">나머지</button>
        <button type="button" class="w-6 text-slate-400 disabled:opacity-30" :disabled="parts.length <= 2" :aria-label="`${i + 1}번째 칸 삭제`" @click="parts.splice(i, 1)">✕</button>
      </div>
      <p class="text-xs" :class="error ? 'text-amber-700' : 'text-emerald-700'">{{ error ?? `합계 ${formatKRW(tx.amount)} — 거래 금액과 같습니다` }}</p>
      <div class="flex justify-end gap-1.5 mt-2">
        <button type="button" class="x-btn-sm mr-auto" :disabled="parts.length >= MAX_PARTS" @click="parts.push({ category: '', amount: null })">+ 칸 추가</button>
        <button type="button" class="x-btn-sm" @click="parts = null">취소</button>
        <button type="button" class="x-btn-sm" :disabled="!!error" data-test="split-apply" @click="apply">나누기 적용</button>
      </div>
    </template>
  </section>
</template>
