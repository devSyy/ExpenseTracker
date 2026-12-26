<script setup lang="ts">
// 환불 입력 — 거래 상세 서랍 안의 한 칸. 이 결제에 대한 환불(전액·일부)을 새 거래로 추가하고 연결한다 (규칙은 utils/manualRefund.ts).
import { computed, ref, watch } from 'vue'
import { useExpenses } from '~/composables/useExpenses'
import { formatDate, formatKRW, parseInputDate } from '~/utils/format'

const props = defineProps<{ txId: string }>()
const emit = defineEmits<{ (e: 'message', kind: 'ok' | 'err', text: string): void }>()

const { transactions, addRefund, refundBlockReason, refundedOf } = useExpenses()
const tx = computed(() => transactions.value.find((t) => t.id === props.txId))
const origin = computed(() => (tx.value?.refundOf ? transactions.value.find((t) => t.id === tx.value!.refundOf) : undefined))
const linked = computed(() => transactions.value.filter((t) => t.refundOf === props.txId && t.category === '환불'))
const left = computed(() => (tx.value ? Math.max(0, tx.value.amount - refundedOf(props.txId)) : 0))
const canAdd = computed(() => !!tx.value && !refundBlockReason(tx.value))

const open = ref(false)
const date = ref('')
const amount = ref<number | null>(null)
watch(() => props.txId, () => { open.value = false })
function start() {
  date.value = formatDate(new Date())
  amount.value = left.value
  open.value = true
}
function apply() {
  const d = parseInputDate(date.value)
  if (!d) { emit('message', 'err', '환불 날짜가 올바르지 않습니다'); return }
  const r = addRefund(props.txId, { date: d, amount: Number(amount.value) || 0 })
  if (r.ok) open.value = false
  emit('message', r.ok ? 'ok' : 'err', r.ok ? '환불을 추가했습니다 (거래내역에서 저장 필요)' : r.reason ?? '환불을 추가하지 못했습니다')
}
</script>

<template>
  <section v-if="canAdd || linked.length > 0 || origin" data-test="refund-editor">
    <div class="x-label mb-1.5">환불 <span class="font-medium text-slate-400">· 돌려받은 금액만큼 지출에서 뺍니다</span></div>
    <p v-if="origin" class="rounded-lg bg-violet-50 px-3 py-2 text-sm text-violet-900">
      원래 결제: {{ formatDate(origin.date) }} · {{ origin.description }} · {{ formatKRW(origin.amount) }}
    </p>
    <ul v-if="linked.length > 0" class="rounded-lg bg-slate-50 px-3 py-2 text-sm space-y-0.5">
      <li v-for="r in linked" :key="r.id" class="flex justify-between"><span>{{ formatDate(r.date) }} 환불</span><b class="tabular-nums">−{{ formatKRW(r.amount) }}</b></li>
      <li class="flex justify-between border-t border-slate-200 pt-1 mt-1"><span>지출로 남는 금액</span><b class="tabular-nums">{{ formatKRW(left) }}</b></li>
    </ul>
    <template v-if="canAdd && left > 0">
      <button v-if="!open" type="button" class="x-btn-sm mt-2" data-test="refund-start" @click="start">+ 환불 입력</button>
      <div v-else class="mt-2 grid grid-cols-2 gap-2">
        <input v-model="date" type="date" class="x-input" aria-label="환불 날짜" />
        <CommaInput v-model="amount" class="x-input text-right tabular-nums" placeholder="환불 금액" aria-label="환불 금액" />
        <p class="col-span-2 text-xs text-slate-500">최대 {{ formatKRW(left) }}. 환불은 '환불' 거래로 추가되고, 그 거래를 지우면 원래대로 돌아갑니다.</p>
        <div class="col-span-2 flex justify-end gap-1.5">
          <button type="button" class="x-btn-sm" @click="open = false">취소</button>
          <button type="button" class="x-btn-sm" data-test="refund-apply" @click="apply">환불 추가</button>
        </div>
      </div>
    </template>
  </section>
</template>
