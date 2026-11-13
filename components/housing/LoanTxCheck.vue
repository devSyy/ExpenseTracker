<script setup lang="ts">
// 데이터 점검 — '분할 안 된 대출 상환' (설계 §8-3).
// 주택에 연결된 대출의 회차와 금액(±1%)·날짜(±10일)가 맞고 설명에 금융기관명/'대출'이 있는데
// 아직 원금/이자로 나누지 않은 출금. 그대로 두면 원금까지 지출로 잡힌다.
import { computed } from 'vue'
import { formatDate, formatKRW, todayYmd } from '~/utils/format'
import { useExpenses } from '~/composables/useExpenses'
import { useHousing } from '~/composables/useHousing'
import { useLoans } from '~/composables/useLoans'
import { findUnsplitLoanTxs, suggestedSplit, type ScheduleRef, type UnsplitCandidate } from '~/utils/housingLedger'
import { loanPath } from '~/utils/housingSim'
import { onTxRow, TX_ROW_ATTRS } from '~/composables/useOpenTx'

const emit = defineEmits<{ (e: 'notify', kind: 'ok' | 'err', text: string): void }>()
const { transactions } = useExpenses()
const housing = useHousing()
const loans = useLoans()
const today = todayYmd()

const houseIds = computed(() => new Set(housing.visibleHouses.value.map((h) => h.id)))
const loanList = computed(() => loans.state.value.loans.filter((l) => l.houseId && houseIds.value.has(l.houseId)))
const refs = computed<ScheduleRef[]>(() => loanList.value.map((l) => {
  const p = loanPath(l, housing.state.value, loans.state.value.baseDate, today, 0, housing.state.value.assumptions)
  return { loan: l, rows: p.error ? [] : p.result.rows.filter((r) => r.date <= today) }
}))
const linkedSeqs = computed(() => new Set(housing.state.value.payments.filter((p) => p.txId).map((p) => `${p.loanId}#${p.seq}`)))
const candidates = computed<UnsplitCandidate[]>(() => {
  if (!refs.value.length) return []
  // 대시보드 원본 거래만(수입/지출 관리 미러는 같은 분할을 공유하므로 중복 표시 안 함)
  const txs = transactions.value.filter((t) => !t.ieSourceId).map((t) => ({ id: t.id, date: formatDate(t.date), description: t.description, amount: Number(t.amount) || 0 }))
  return findUnsplitLoanTxs(txs, refs.value, housing.state.value.txSplits, linkedSeqs.value)
})
const loanName = (id: string) => { const l = loans.state.value.loans.find((x) => x.id === id); return l ? (l.product || l.institution || '대출') : '대출' }

function apply(c: UnsplitCandidate) {
  const s = suggestedSplit(c.amount, c.match)
  housing.splitTx(c.id, c.date, c.match.loanId, c.match.seq, s)
  emit('notify', 'ok', `${c.date} 거래를 나눴습니다 · 원금 ${formatKRW(s.principal)}은 지출에서 빠집니다`)
}
function applyAll() {
  const list = [...candidates.value]
  if (!list.length || !window.confirm(`${list.length}건을 예정 원금·이자대로 나눌까요? 금액이 예정과 다른 거래는 이자는 그대로 두고 차이를 원금으로 봅니다.`)) return
  for (const c of list) housing.splitTx(c.id, c.date, c.match.loanId, c.match.seq, suggestedSplit(c.amount, c.match))
  emit('notify', 'ok', `${list.length}건을 나눴습니다`)
}
</script>

<template>
  <div>
    <div v-if="!loanList.length" class="text-sm text-slate-500 bg-slate-50 rounded-lg px-3 py-2">
      주택 메뉴에 연결된 대출이 없어요. <NuxtLink to="/housing?tab=loans" class="font-bold text-brand-700 underline">대출 연결하기</NuxtLink>
    </div>
    <template v-else>
      <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
        <p class="text-[11px] text-slate-500 flex-1 min-w-[14rem]">
          대출 회차와 금액(±1%)·날짜(±10일)가 맞고 설명에 금융기관명이나 '대출'이 있는 출금이에요. 나누면 원금은 '대출원금상환'(이체)으로 빠지고 이자만 '대출이자'로 셉니다. 거래 자체는 바뀌지 않아요.
        </p>
        <button v-if="candidates.length > 1" type="button" class="x-btn-primary !py-1.5 text-xs" @click="applyAll">모두 나누기 ({{ candidates.length }}건)</button>
      </div>
      <div v-if="!candidates.length" class="text-sm text-emerald-700 bg-emerald-50 rounded-lg px-3 py-2">나눌 대출 상환 거래가 없어요.</div>
      <ul v-else class="divide-y divide-slate-100 rounded-xl border border-slate-200">
        <li v-for="c in candidates" :key="c.id" class="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 hover:bg-slate-50 cursor-pointer"
          v-bind="TX_ROW_ATTRS" @click="onTxRow($event, c.id)" @keydown.enter.self="onTxRow($event, c.id)">
          <div class="min-w-0">
            <div class="text-sm"><span class="tabular-nums text-slate-500 mr-1.5">{{ c.date }}</span><b class="text-slate-800">{{ c.description }}</b></div>
            <div class="text-[11px] text-slate-500 tabular-nums">
              {{ loanName(c.match.loanId) }} {{ c.match.seq }}회차({{ c.match.date }}) · 원금 {{ formatKRW(suggestedSplit(c.amount, c.match).principal) }} · 이자 {{ formatKRW(suggestedSplit(c.amount, c.match).interest) }}
              <span v-if="c.match.diff" class="text-amber-700"> · 예정과 {{ formatKRW(c.match.diff) }} 차이</span>
            </div>
          </div>
          <div class="flex items-center gap-2">
            <b class="text-sm tabular-nums">{{ formatKRW(c.amount) }}</b>
            <button type="button" class="x-btn-sm" @click="apply(c)">나누기</button>
          </div>
        </li>
      </ul>
    </template>
  </div>
</template>
