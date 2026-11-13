<script setup lang="ts">
// 대출 조건 변경 이력 (설계 §4-4) — 금리 변경·중도상환·추가 대출·만기 연장·상환 방식 변경·거치 종료·대환.
// 이력은 시간순으로 재생해 스케줄을 만든다 → 하나를 지우면 스케줄 전체가 다시 계산된다.
// 행마다 '이 변경이 없었다면'과 비교한 전/후 카드(월상환액·남은 이자·최종 상환일)를 보여 준다.
import { computed, reactive, ref } from 'vue'
import { formatEokMan, todayYmd } from '~/utils/format'
import { withBackupHint } from '~/utils/backupHint'
import type { Loan } from '~/composables/useLoans'
import { useLoans } from '~/composables/useLoans'
import { useHousing } from '~/composables/useHousing'
import {
  EVENT_KINDS, EVENT_LABEL, checkEvent, checkRefinance, describeEvent, eventImpact,
  type EventDraft, type RefinanceDraft
} from '~/utils/housingHistory'
import { HOUSING_LOAN_METHODS } from '~/utils/housingLoan'
import type { LoanEventKind } from '~/utils/housingData'

const props = defineProps<{ loan: Loan }>()
const emit = defineEmits<{ (e: 'notify', kind: 'ok' | 'err', text: string): void }>()

const housing = useHousing()
const loans = useLoans()
const today = todayYmd()

const events = computed(() => housing.state.value.loanEvents
  .filter((e) => e.loanId === props.loan.id)
  .sort((a, b) => b.date.localeCompare(a.date)))
const impacts = computed(() => new Map(events.value.map((e) => [e.id, eventImpact(props.loan, housing.state.value, e, loans.state.value.baseDate, housing.state.value.assumptions)])))
const closed = computed(() => props.loan.status === '만기')
const refinancedTo = (id: string) => loans.state.value.loans.find((l) => l.id === id)
const refinancedFrom = computed(() => props.loan.refinancedFrom ? loans.state.value.loans.find((l) => l.id === props.loan.refinancedFrom) : null)

// ── 기록 폼 ──
const ADDABLE = EVENT_KINDS.filter((k) => k !== 'refinance')
const mode = ref<'none' | 'event' | 'refinance'>('none')
const err = ref('')
const blank = (): EventDraft => ({ kind: 'rateChange', date: today, planned: false, note: '', rate: null, amount: null, mode: 'shorten', fee: null, maturity: '', method: '원금균등' })
const d = reactive<EventDraft>(blank())
const r = reactive<RefinanceDraft>({ date: today, institution: '', product: '', amount: null, rate: null, method: '원리금균등', maturity: '', firstPayDate: '', payDay: null })

function openEvent() { Object.assign(d, blank(), { rate: props.loan.rate }); err.value = ''; mode.value = 'event' }
function openRefinance() {
  Object.assign(r, { date: today, institution: '', product: '', amount: props.loan.balance || null, rate: null, method: '원리금균등', maturity: '', firstPayDate: '', payDay: props.loan.payDay ?? null })
  err.value = ''
  mode.value = 'refinance'
}
const num = (v: unknown) => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v))

function saveEvent() {
  const draft: EventDraft = { ...d, rate: num(d.rate), amount: num(d.amount), fee: num(d.fee) }
  const e = checkEvent(draft, props.loan, today)
  if (e) { err.value = e; return }
  if (draft.kind === 'rateChange' && !draft.planned && draft.date > today) draft.planned = true // 미래 금리 변경은 예정으로
  const ev = housing.addLoanEvent(props.loan, draft)
  if (!ev) return
  mode.value = 'none'
  const touched = ev.kind === 'rateChange' && ev.prevRate !== undefined ? ' · 대출 메뉴 금리도 바꿨습니다'
    : ev.kind === 'methodChange' && ev.prevMethod ? ' · 대출 메뉴 상환 방식도 바꿨습니다'
    : ev.kind === 'extend' ? ' · 대출 메뉴 만기일도 바꿨습니다' : ''
  emit('notify', 'ok', withBackupHint(`${EVENT_LABEL[ev.kind]}을(를) 기록했습니다${touched}`))
}
function saveRefinance() {
  const draft: RefinanceDraft = { ...r, amount: num(r.amount), rate: num(r.rate), payDay: num(r.payDay) }
  const e = checkRefinance(draft, today)
  if (e) { err.value = e; return }
  if (!window.confirm(`새 대출을 만들고 '${props.loan.product || props.loan.institution}'은(는) 만기(잔액 0) 처리할까요?`)) return
  housing.refinance(props.loan, draft)
  mode.value = 'none'
  emit('notify', 'ok', withBackupHint('대환을 기록했습니다 · 새 대출이 대출 메뉴에도 추가됐습니다'))
}
function remove(id: string, kind: LoanEventKind) {
  const msg = kind === 'refinance'
    ? '대환 기록만 지워요. 새 대출과 기존 대출의 만기 처리는 대출 메뉴에서 직접 되돌려야 해요. 지울까요?'
    : `이 ${EVENT_LABEL[kind]} 기록을 지울까요? 스케줄이 다시 계산됩니다.`
  if (!window.confirm(msg)) return
  if (housing.removeLoanEvent(id)) emit('notify', 'ok', withBackupHint('기록을 지웠습니다'))
}

const won = (n: number) => `${Math.round(n).toLocaleString('ko-KR')}원`
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(Math.round(n)).toLocaleString('ko-KR')}`
const tone = (n: number | null, goodWhenNegative = true) => (!n ? 'text-slate-500' : (n < 0) === goodWhenNegative ? 'text-teal-700' : 'text-rose-700')
</script>

<template>
  <div class="mt-3 rounded-lg border border-slate-200 p-3">
    <div class="flex items-center justify-between gap-2 flex-wrap">
      <b class="text-sm text-slate-800">조건 변경 이력 <span class="count-pill">{{ events.length }}</span></b>
      <div v-if="mode === 'none' && !closed" class="flex gap-1.5">
        <button type="button" class="btn-mini" @click="openEvent">+ 기록</button>
        <button type="button" class="btn-mini" @click="openRefinance">대환</button>
      </div>
    </div>
    <p v-if="refinancedFrom" class="hint mt-1">'{{ refinancedFrom.product || refinancedFrom.institution }}'을(를) 대환한 대출이에요.</p>

    <!-- 이력 기록 -->
    <form v-if="mode === 'event'" class="form-panel mt-3" novalidate @submit.prevent="saveEvent">
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-x-3 gap-y-2.5 items-start">
        <label class="fld">
          <span>종류</span>
          <select v-model="d.kind" class="form-input-md" @change="err = ''">
            <option v-for="k in ADDABLE" :key="k" :value="k">{{ EVENT_LABEL[k] }}</option>
          </select>
        </label>
        <label class="fld">
          <span>{{ d.kind === 'rateChange' ? '적용일' : d.kind === 'extend' ? '연장 처리일' : '날짜' }}</span>
          <input v-model="d.date" type="date" class="form-input-md" />
        </label>
        <label v-if="d.kind === 'rateChange'" class="fld">
          <span>새 금리 (연)</span>
          <div class="relative"><input v-model.number="d.rate" type="number" step="0.01" min="0" class="form-input-md num tabular-nums" /><i class="sfx">%</i></div>
        </label>
        <template v-if="d.kind === 'prepay' || d.kind === 'additional'">
          <div class="fld">
            <span>{{ d.kind === 'prepay' ? '상환 금액' : '추가 대출 금액' }}</span>
            <div class="relative"><CommaInput v-model="d.amount" nullable class="form-input-md num tabular-nums" aria-label="금액" /><i class="sfx">원</i></div>
          </div>
        </template>
        <template v-if="d.kind === 'prepay'">
          <label class="fld">
            <span>방식</span>
            <select v-model="d.mode" class="form-input-md">
              <option value="shorten">기간 단축 (월상환액 유지)</option>
              <option value="reduce">월상환액 감소 (만기 유지)</option>
            </select>
          </label>
          <div class="fld">
            <span>중도상환수수료</span>
            <div class="relative"><CommaInput v-model="d.fee" nullable placeholder="없음" class="form-input-md num tabular-nums" aria-label="수수료" /><i class="sfx">원</i></div>
          </div>
        </template>
        <label v-if="d.kind === 'extend'" class="fld">
          <span>새 만기일 <span class="font-medium text-slate-400">(지금 {{ loan.maturityDate }})</span></span>
          <input v-model="d.maturity" type="date" :min="loan.maturityDate" class="form-input-md" />
        </label>
        <label v-if="d.kind === 'methodChange'" class="fld">
          <span>새 상환 방식 <span class="font-medium text-slate-400">(지금 {{ loan.repaymentMethod }})</span></span>
          <select v-model="d.method" class="form-input-md">
            <option v-for="m in HOUSING_LOAN_METHODS" :key="m" :value="m">{{ m }}</option>
          </select>
        </label>
        <label class="fld lg:col-span-2">
          <span>메모</span>
          <input v-model="d.note" type="text" maxlength="60" class="form-input-md" placeholder="예: 변동금리 6개월 조정" />
        </label>
        <label v-if="d.kind !== 'extend'" class="flex items-center gap-2 text-sm text-slate-700 lg:pt-6">
          <input v-model="d.planned" type="checkbox" class="rounded border-slate-300" /> 계획(아직 안 함)
        </label>
      </div>
      <p class="hint mt-2">
        <template v-if="d.kind === 'rateChange'">적용일 이후 첫 상환 회차부터 새 금리로 계산해요. 이미 적용된 변경이면 대출 메뉴 금리도 새 값으로 바뀌어요.</template>
        <template v-else-if="d.kind === 'prepay'">그 날짜 이전 마지막 정기 상환 직후에 갚은 것으로 계산해요.</template>
        <template v-else-if="d.kind === 'extend'">대출 메뉴 만기일이 새 날짜로 바뀌고, 남은 기간으로 다시 계산해요.</template>
        <template v-else-if="d.kind === 'graceEnd'">다음 회차부터 원금 상환을 시작해요(만기까지 남은 기간으로 계산).</template>
        <template v-else-if="d.kind === 'methodChange'">적용일 이후 회차부터 새 방식으로 계산해요.</template>
        <template v-else>잔액이 늘고 남은 기간으로 상환액을 다시 계산해요. 대출 메뉴 잔액은 직접 고쳐 주세요.</template>
      </p>
      <p v-if="err" class="err mt-1">{{ err }}</p>
      <div class="mt-3 flex justify-end gap-2">
        <button type="button" class="btn-outline" @click="mode = 'none'">취소</button>
        <button type="submit" class="btn-primary">기록</button>
      </div>
    </form>

    <!-- 대환 -->
    <form v-if="mode === 'refinance'" class="form-panel mt-3" novalidate @submit.prevent="saveRefinance">
      <p class="text-xs text-slate-600 mb-2">새 대출로 갈아타면 새 대출을 만들고, 지금 대출은 만기(잔액 0) 처리해요. 두 대출은 서로 연결돼요.</p>
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-x-3 gap-y-2.5">
        <label class="fld"><span>대환일</span><input v-model="r.date" type="date" :max="today" class="form-input-md" /></label>
        <label class="fld"><span>새 금융기관</span><input v-model="r.institution" type="text" class="form-input-md" placeholder="B은행" /></label>
        <label class="fld"><span>새 대출명</span><input v-model="r.product" type="text" class="form-input-md" :placeholder="`${loan.product || loan.type} 대환`" /></label>
        <div class="fld">
          <span>새 대출 금액</span>
          <div class="relative"><CommaInput v-model="r.amount" nullable class="form-input-md num tabular-nums" aria-label="새 대출 금액" /><i class="sfx">원</i></div>
        </div>
        <label class="fld"><span>새 금리 (연)</span><div class="relative"><input v-model.number="r.rate" type="number" step="0.01" min="0" class="form-input-md num tabular-nums" /><i class="sfx">%</i></div></label>
        <label class="fld">
          <span>상환 방식</span>
          <select v-model="r.method" class="form-input-md"><option v-for="m in HOUSING_LOAN_METHODS" :key="m" :value="m">{{ m }}</option></select>
        </label>
        <label class="fld"><span>새 만기일</span><input v-model="r.maturity" type="date" class="form-input-md" /></label>
        <label class="fld"><span>매월 상환일</span><div class="relative"><input v-model.number="r.payDay" type="number" min="1" max="31" class="form-input-md num tabular-nums" placeholder="미입력" /><i class="sfx">일</i></div></label>
      </div>
      <p v-if="err" class="err mt-2">{{ err }}</p>
      <div class="mt-3 flex justify-end gap-2">
        <button type="button" class="btn-outline" @click="mode = 'none'">취소</button>
        <button type="submit" class="btn-primary">대환 기록</button>
      </div>
    </form>

    <!-- 목록 -->
    <ul v-if="events.length" class="mt-3 space-y-2">
      <li v-for="e in events" :key="e.id" class="rounded-md bg-slate-50 px-3 py-2">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0 text-sm">
            <span class="tabular-nums text-slate-500 mr-1.5">{{ e.date }}</span>
            <b class="text-slate-800">{{ EVENT_LABEL[e.kind] }}</b>
            <span v-if="e.planned" class="badge badge-warn ml-1">계획</span>
            <span class="text-slate-600 ml-1.5">{{ describeEvent(e) }}</span>
            <template v-if="e.kind === 'refinance' && refinancedTo(e.newLoanId)"> → {{ refinancedTo(e.newLoanId)!.institution || refinancedTo(e.newLoanId)!.product }}</template>
            <div v-if="e.note" class="text-[11px] text-slate-500">{{ e.note }}</div>
          </div>
          <div class="flex gap-2 shrink-0">
            <button
              v-if="e.planned && e.date <= today && (e.kind === 'prepay' || e.kind === 'additional' || e.kind === 'graceEnd')"
              type="button" class="text-xs font-bold text-brand-700 hover:underline"
              @click="housing.markEventDone(e.id) && emit('notify', 'ok', withBackupHint('실제로 한 것으로 바꿨습니다'))"
            >실제로 함</button>
            <button type="button" class="text-xs text-slate-400 hover:text-rose-600" @click="remove(e.id, e.kind)">삭제</button>
          </div>
        </div>
        <div v-if="impacts.get(e.id)" class="mt-1.5 grid grid-cols-3 gap-2 text-[11px] tabular-nums">
          <div>
            <div class="text-slate-500">월상환액</div>
            <template v-if="impacts.get(e.id)!.paymentDiff !== null">
              {{ won(impacts.get(e.id)!.before.payment!) }} → <b>{{ won(impacts.get(e.id)!.after.payment!) }}</b>
              <span :class="tone(impacts.get(e.id)!.paymentDiff)"> ({{ signed(impacts.get(e.id)!.paymentDiff!) }})</span>
            </template>
            <template v-else>–</template>
          </div>
          <div>
            <div class="text-slate-500">이후 이자 합</div>
            {{ formatEokMan(impacts.get(e.id)!.before.remainingInterest) }} → <b>{{ formatEokMan(impacts.get(e.id)!.after.remainingInterest) }}</b>
            <span :class="tone(impacts.get(e.id)!.interestDiff)"> ({{ signed(impacts.get(e.id)!.interestDiff) }})</span>
            <div v-if="impacts.get(e.id)!.fee" class="text-slate-500">수수료 {{ won(impacts.get(e.id)!.fee) }}</div>
          </div>
          <div>
            <div class="text-slate-500">최종 상환일</div>
            {{ impacts.get(e.id)!.before.lastDate.slice(0, 7) }} → <b>{{ impacts.get(e.id)!.after.lastDate.slice(0, 7) }}</b>
            <span v-if="impacts.get(e.id)!.monthsDiff" :class="tone(impacts.get(e.id)!.monthsDiff)"> ({{ impacts.get(e.id)!.monthsDiff > 0 ? '+' : '' }}{{ impacts.get(e.id)!.monthsDiff }}개월)</span>
          </div>
        </div>
      </li>
    </ul>
    <p v-else-if="mode === 'none'" class="hint mt-2">금리 변경·중도상환·만기 연장 등을 기록하면 스케줄에 반영하고, 변경 전/후를 비교해 보여 드려요.</p>
  </div>
</template>

<style scoped src="./housing.css"></style>
