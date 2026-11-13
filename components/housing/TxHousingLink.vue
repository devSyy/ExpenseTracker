<script setup lang="ts">
// 거래 상세 서랍의 '주택' 칸 — 가계부 거래를 주택 메뉴와 잇는다(설계 §8).
//  · 대출 상환으로 나누기: 원리금 한 건을 원금(대출원금상환·이체)/이자(대출이자·지출)로 나누고 그 회차 실납부로 연결
//  · 보유비용으로 기록: 재산세·관리비·수선비 거래를 주택 보유비용으로 연결
// 거래 자체(금액·카테고리)는 바꾸지 않는다. 계산할 때만 나눠서 센다(useExpenses.calcTransactions).
import { computed, reactive, ref, watch } from 'vue'
import { todayYmd, formatDate } from '~/utils/format'
import { useExpenses } from '~/composables/useExpenses'
import { useHousing } from '~/composables/useHousing'
import { useLoans } from '~/composables/useLoans'
import { HOLDING_COST_KINDS, type HoldingCostKind } from '~/utils/housingData'
import { checkSplit, matchLoanTx, splitKey, suggestedSplit, type ScheduleRef } from '~/utils/housingLedger'
import { loanPath } from '~/utils/housingSim'

const props = defineProps<{ txId: string }>()
const emit = defineEmits<{ (e: 'message', kind: 'ok' | 'err', text: string): void }>()

const { transactions } = useExpenses()
const housing = useHousing()
const loans = useLoans()
const today = todayYmd()

const tx = computed(() => transactions.value.find((t) => t.id === props.txId) ?? transactions.value.find((t) => t.id === `ie::${props.txId}`) ?? null)
const txDate = computed(() => (tx.value ? formatDate(tx.value.date) : ''))
const amount = computed(() => Math.abs(Number(tx.value?.amount) || 0))
const key = computed(() => splitKey(props.txId))
const houses = computed(() => housing.visibleHouses.value.filter((h) => !h.soldAt))
const loanList = computed(() => loans.state.value.loans.filter((l) => l.houseId && houses.value.some((h) => h.id === l.houseId) && l.status !== '만기'))

const split = computed(() => housing.state.value.txSplits[key.value] ?? null)
const payment = computed(() => housing.state.value.payments.find((p) => p.txId === key.value) ?? null)
const cost = computed(() => housing.state.value.costs.find((c) => c.txId === key.value) ?? null)
const loanName = (id: string) => { const l = loans.state.value.loans.find((x) => x.id === id); return l ? (l.product || l.institution || '대출') : '대출' }
const houseName = (id: string) => housing.state.value.houses.find((h) => h.id === id)?.name ?? '주택'

// 상환 회차 찾기
const refs = computed<ScheduleRef[]>(() => loanList.value.map((l) => {
  const p = loanPath(l, housing.state.value, loans.state.value.baseDate, today, 0, housing.state.value.assumptions)
  return { loan: l, rows: p.error ? [] : p.result.rows }
}))
const match = computed(() => (tx.value && !split.value ? matchLoanTx({ date: txDate.value, amount: amount.value, description: tx.value.description }, refs.value) : null))

// ── 분할 폼 ──
const mode = ref<'none' | 'split' | 'cost'>('none')
const d = reactive({ loanId: '', seq: null as number | null, principal: null as number | null, interest: null as number | null, fee: null as number | null })
const err = ref('')
watch(() => props.txId, () => { mode.value = 'none'; err.value = '' })

function openSplit() {
  err.value = ''
  const m = match.value
  if (m) {
    const s = suggestedSplit(amount.value, m)
    Object.assign(d, { loanId: m.loanId, seq: m.seq, principal: s.principal, interest: s.interest, fee: s.fee || null })
  } else {
    Object.assign(d, { loanId: loanList.value[0]?.id ?? '', seq: null, principal: null, interest: null, fee: null })
  }
  mode.value = 'split'
}
/** 회차를 바꾸면 그 회차 예정 이자로 다시 채운다 */
function fillFromSeq() {
  const row = refs.value.find((r) => r.loan.id === d.loanId)?.rows.find((r) => r.seq === d.seq)
  if (!row) return
  const s = suggestedSplit(amount.value, { loanId: d.loanId, seq: row.seq, date: row.date, principal: row.principal, interest: row.interest, fee: row.fee, diff: 0 })
  Object.assign(d, { principal: s.principal, interest: s.interest, fee: s.fee || null })
}
function saveSplit() {
  const s = { principal: Number(d.principal) || 0, interest: Number(d.interest) || 0, fee: Number(d.fee) || 0 }
  if (!d.loanId) { err.value = '대출을 골라 주세요'; return }
  if (!d.seq || d.seq < 1) { err.value = '회차를 입력해 주세요'; return }
  const e = checkSplit(Number(tx.value?.amount) || 0, s)
  if (e) { err.value = e; return }
  housing.splitTx(props.txId, txDate.value, d.loanId, d.seq, s)
  mode.value = 'none'
  emit('message', 'ok', `원금 ${s.principal.toLocaleString('ko-KR')}원은 지출에서 빼고, 이자 ${(s.interest + s.fee).toLocaleString('ko-KR')}원만 '대출이자'로 셉니다 · ${d.seq}회차 납부로 기록했습니다`)
}
function removeSplit() {
  if (!window.confirm('나눈 것을 되돌릴까요? 이 거래로 기록한 회차 납부도 지워집니다.')) return
  housing.unsplitTx(props.txId)
  emit('message', 'ok', '분할을 해제했습니다')
}

// ── 보유비용 ──
const c = reactive({ houseId: '', kind: '관리비' as HoldingCostKind })
function openCost() {
  err.value = ''
  const desc = tx.value?.description ?? ''
  Object.assign(c, {
    houseId: houses.value[0]?.id ?? '',
    kind: /재산세|종부세|종합부동산/.test(desc) ? '재산세' : /수선|수리|보수/.test(desc) ? '수선비' : /관리비/.test(desc) ? '관리비' : '기타'
  })
  mode.value = 'cost'
}
function saveCost() {
  if (!c.houseId) { err.value = '주택을 골라 주세요'; return }
  if (!(amount.value > 0)) { err.value = '금액이 0인 거래예요'; return }
  housing.linkCost(props.txId, c.houseId, txDate.value, c.kind, amount.value)
  mode.value = 'none'
  emit('message', 'ok', `${houseName(c.houseId)} ${c.kind}로 기록했습니다 · 매도 손익·현금흐름에 반영됩니다`)
}
function removeCost() {
  housing.unlinkCost(props.txId)
  emit('message', 'ok', '보유비용 기록을 지웠습니다')
}
const won = (n: number) => `${Math.round(n).toLocaleString('ko-KR')}원`
</script>

<template>
  <section v-if="tx && houses.length">
    <div class="x-label mb-1.5">주택 <span class="font-medium text-slate-400">· 대출 상환·보유비용 연결</span></div>

    <!-- 이미 연결됨 -->
    <div v-if="split" class="rounded-lg border border-teal-200 bg-teal-50/60 px-3 py-2.5 text-sm">
      <div class="font-bold text-teal-900">대출 상환으로 나눔 · {{ loanName(split.loanId) }}{{ payment ? ` ${payment.seq}회차` : '' }}</div>
      <div class="text-xs text-teal-800 mt-0.5 tabular-nums">원금 {{ won(split.principal) }}(지출 아님) · 이자 {{ won(split.interest) }}<template v-if="split.fee"> · 수수료 {{ won(split.fee) }}</template></div>
      <button type="button" class="mt-1.5 text-xs text-slate-500 underline" @click="removeSplit">나누기 해제</button>
    </div>
    <div v-if="cost" class="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm mt-2">
      <div class="font-bold text-slate-800">{{ houseName(cost.houseId) }} 보유비용 · {{ cost.kind }} {{ won(cost.amount) }}</div>
      <button type="button" class="mt-1 text-xs text-slate-500 underline" @click="removeCost">연결 해제</button>
    </div>

    <!-- 연결 버튼 -->
    <div v-if="mode === 'none' && !split && !cost" class="space-y-2">
      <div v-if="match" class="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
        {{ loanName(match.loanId) }} {{ match.seq }}회차({{ match.date }}) 상환으로 보여요. 그대로 두면 원금까지 지출로 잡혀요.
      </div>
      <div class="flex flex-wrap gap-2">
        <button v-if="loanList.length" type="button" class="x-btn-sm" @click="openSplit">대출 상환으로 나누기</button>
        <button type="button" class="x-btn-sm" @click="openCost">주택 보유비용으로 기록</button>
      </div>
    </div>

    <!-- 분할 폼 -->
    <div v-if="mode === 'split'" class="rounded-lg border border-slate-200 p-3 space-y-2 text-sm">
      <div class="text-xs text-slate-600">거래 금액 <b class="tabular-nums">{{ won(amount) }}</b>을 원금·이자로 나눠요. 은행 문자·명세서 금액을 넣으면 가장 정확해요.</div>
      <div class="grid grid-cols-2 gap-2">
        <label class="block col-span-2">
          <span class="text-xs font-bold text-slate-500">대출</span>
          <select v-model="d.loanId" class="x-input" @change="fillFromSeq">
            <option v-for="l in loanList" :key="l.id" :value="l.id">{{ l.product || l.institution }} · {{ houseName(l.houseId!) }}</option>
          </select>
        </label>
        <label class="block">
          <span class="text-xs font-bold text-slate-500">회차</span>
          <input v-model.number="d.seq" type="number" min="1" class="x-input" @change="fillFromSeq" />
        </label>
        <label class="block">
          <span class="text-xs font-bold text-slate-500">수수료</span>
          <CommaInput v-model="d.fee" nullable placeholder="없음" class="x-input text-right" aria-label="수수료" />
        </label>
        <label class="block">
          <span class="text-xs font-bold text-slate-500">원금</span>
          <CommaInput v-model="d.principal" nullable class="x-input text-right" aria-label="원금" />
        </label>
        <label class="block">
          <span class="text-xs font-bold text-slate-500">이자</span>
          <CommaInput v-model="d.interest" nullable class="x-input text-right" aria-label="이자" />
        </label>
      </div>
      <p v-if="tx.excluded" class="text-xs text-amber-800">이 거래는 지출 제외로 표시돼 있어 이자도 지출에서 빠져요.</p>
      <p v-if="err" class="text-xs text-rose-600">{{ err }}</p>
      <div class="flex justify-end gap-2">
        <button type="button" class="x-btn-sm" @click="mode = 'none'">취소</button>
        <button type="button" class="x-btn-sm !bg-brand-600 !text-white" @click="saveSplit">나누기</button>
      </div>
    </div>

    <!-- 보유비용 폼 -->
    <div v-if="mode === 'cost'" class="rounded-lg border border-slate-200 p-3 space-y-2 text-sm">
      <div class="grid grid-cols-2 gap-2">
        <label class="block">
          <span class="text-xs font-bold text-slate-500">주택</span>
          <select v-model="c.houseId" class="x-input"><option v-for="h in houses" :key="h.id" :value="h.id">{{ h.name }}</option></select>
        </label>
        <label class="block">
          <span class="text-xs font-bold text-slate-500">종류</span>
          <select v-model="c.kind" class="x-input"><option v-for="k in HOLDING_COST_KINDS" :key="k" :value="k">{{ k }}</option></select>
        </label>
      </div>
      <p class="text-xs text-slate-500">{{ txDate }} · {{ won(amount) }} — 지출 집계는 그대로이고, 주택 매도 손익·현금흐름의 보유비용에 들어가요.</p>
      <p v-if="err" class="text-xs text-rose-600">{{ err }}</p>
      <div class="flex justify-end gap-2">
        <button type="button" class="x-btn-sm" @click="mode = 'none'">취소</button>
        <button type="button" class="x-btn-sm !bg-brand-600 !text-white" @click="saveCost">기록</button>
      </div>
    </div>
  </section>
</template>
