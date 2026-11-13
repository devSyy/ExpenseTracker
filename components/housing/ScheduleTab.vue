<script setup lang="ts">
// 상환 스케줄 탭(?tab=schedule) — 회차별 일정 + 실납부 기록 (설계 §4-5).
// 실납부를 기록하면 그 회차는 기록 값으로, 이후 회차는 실제 잔액에서 다시 계산된다(엔진 buildSchedule).
// 지난 회차를 기록하지 않으면 '미기록'으로 두고 스케줄 값으로 추정 집계한다 — 대신 채워 넣지 않는다.
import { computed, reactive, ref, watch } from 'vue'
import { formatEokMan, todayYmd } from '~/utils/format'
import { withBackupHint } from '~/utils/backupHint'
import { downloadBytes } from '~/utils/download'
import { useHousing } from '~/composables/useHousing'
import { useLoans } from '~/composables/useLoans'
import { loanStatus } from '~/utils/housingLoan'
import {
  checkPayment, filterRows, rowStateLabel, scheduleCsv, scheduleView, yearlySummary,
  type RowState, type ScheduleFilter, type ScheduleRowView
} from '~/utils/housingSchedule'

const emit = defineEmits<{ (e: 'notify', kind: 'ok' | 'err', text: string): void }>()
const housing = useHousing()
const loans = useLoans()
const today = todayYmd()
const route = useRoute()
const router = useRouter()

const q = (k: string) => { const v = route.query[k]; return (Array.isArray(v) ? v[0] : v) ?? null }

// ── 주택 · 대출 선택 (?house=, ?loan=) ──
const houses = computed(() => housing.visibleHouses.value)
const houseId = computed(() => {
  const id = q('house')
  return id && houses.value.some((h) => h.id === id) ? id : houses.value[0]?.id ?? null
})
const house = computed(() => houses.value.find((h) => h.id === houseId.value) ?? null)
const houseLoans = computed(() => loans.state.value.loans.filter((l) => l.houseId && l.houseId === houseId.value && l.status !== '만기'))
const loanId = computed(() => {
  const id = q('loan')
  return id && houseLoans.value.some((l) => l.id === id) ? id : houseLoans.value[0]?.id ?? null
})
const loan = computed(() => houseLoans.value.find((l) => l.id === loanId.value) ?? null)
function pick(key: 'house' | 'loan', id: string) {
  const query = { ...route.query, [key]: id }
  if (key === 'house') delete query.loan
  router.replace({ query })
}

const opts = computed(() => housing.state.value.assumptions)
const view = computed(() => (loan.value ? scheduleView(loan.value, housing.state.value, loans.state.value.baseDate, today, opts.value) : null))
const status = computed(() => (loan.value ? loanStatus(loan.value, housing.state.value, loans.state.value.baseDate, today, opts.value) : null))

// ── 필터 ──
type Mode = ScheduleFilter | 'yearly'
const FILTERS: { key: Mode; label: string }[] = [
  { key: 'next12', label: '앞으로 12개월' },
  { key: 'past', label: '지난 회차' },
  { key: 'all', label: '전체' },
  { key: 'yearly', label: '연도별 합계' }
]
const mode = ref<Mode>('next12')
const rows = computed(() => (view.value && mode.value !== 'yearly' ? filterRows(view.value.rows, mode.value, today) : []))
const years = computed(() => (view.value ? yearlySummary(view.value.rows) : []))
const onlyUnrecorded = ref(false)
const shownRows = computed(() => (onlyUnrecorded.value ? rows.value.filter((r) => r.state === 'unrecorded') : rows.value))
watch(loanId, () => { editing.value = null; onlyUnrecorded.value = false })

// ── 납부 기록 ──
const editing = ref<number | null>(null)
const draft = reactive({ date: '', principal: 0 as number | null, interest: 0 as number | null, fee: null as number | null })
const draftErr = ref('')

function openEdit(r: ScheduleRowView) {
  editing.value = r.seq
  draftErr.value = ''
  const pay = r.paymentId ? housing.state.value.payments.find((p) => p.id === r.paymentId) : null
  Object.assign(draft, {
    date: pay?.date ?? (r.date <= today ? r.date : today),
    principal: r.principal,
    interest: r.interest,
    fee: pay?.fee ?? null
  })
}

function save(r: ScheduleRowView, input: { date: string; principal: number; interest: number; fee?: number }) {
  const l = loan.value
  if (!l) return false
  const err = checkPayment({ seq: r.seq, ...input }, housing.state.value.payments, l.id, status.value?.original ?? null, today)
  if (err) { draftErr.value = err; emit('notify', 'err', err); return false }
  housing.recordPayment(l.id, { seq: r.seq, ...input })
  return true
}

/** 예정대로 납부 — 이 회차의 스케줄 값을 그대로 실납부로 기록한다(사용자가 누를 때만) */
function payAsScheduled(r: ScheduleRowView) {
  if (save(r, { date: r.date, principal: r.principal, interest: r.interest })) {
    emit('notify', 'ok', withBackupHint(`${r.seq}회차를 예정대로 납부로 기록했습니다`))
  }
}
function submitEdit(r: ScheduleRowView) {
  const input = {
    date: draft.date,
    principal: Number(draft.principal) || 0,
    interest: Number(draft.interest) || 0,
    ...(draft.fee ? { fee: Number(draft.fee) } : {})
  }
  if (save(r, input)) {
    editing.value = null
    emit('notify', 'ok', withBackupHint(`${r.seq}회차 납부를 기록했습니다 · 이후 일정을 다시 계산했습니다`))
  }
}
function removeRecord(r: ScheduleRowView) {
  if (!r.paymentId || !window.confirm(`${r.seq}회차 납부 기록을 지울까요?\n그 회차는 다시 예정 값으로 계산됩니다.`)) return
  if (housing.removePayment(r.paymentId)) emit('notify', 'ok', withBackupHint('납부 기록을 지웠습니다'))
}

// ── 내보내기 ──
function exportCsv() {
  if (!view.value || !loan.value) return
  const bytes = new TextEncoder().encode('﻿' + scheduleCsv(view.value.rows))
  const name = `상환스케줄_${(loan.value.product || '대출').replace(/[\\/:*?"<>|\s]+/g, '_')}_${today}.csv`
  downloadBytes(bytes, name, 'text/csv;charset=utf-8')
}

// ── 표시 ──
const won = (n: number) => Math.round(n).toLocaleString('ko-KR')
const STATE_CLASS: Record<RowState, string> = {
  paid: 'badge-ok', diff: 'badge-warn', unrecorded: 'badge-muted', scheduled: 'bg-white text-slate-500 ring-1 ring-slate-200'
}
/** E-18 상환일이 그 달에 없어 말일로 당긴 회차 */
const clamped = (r: ScheduleRowView) => {
  const pd = view.value?.plan?.loan.payDay
  return !!pd && !!r.date && +r.date.slice(8) < pd
}
const nextRow = computed(() => view.value?.rows.find((r) => r.date > today) ?? null)
</script>

<template>
  <div class="section-gap">
    <section v-if="!house" class="card text-center py-10">
      <p class="text-slate-800 font-bold">먼저 주택을 등록하고 대출을 연결해 주세요.</p>
      <NuxtLink :to="{ query: { tab: 'homes' } }" class="btn-primary mt-5">주택 등록하러 가기</NuxtLink>
    </section>

    <template v-else>
      <div v-if="houses.length > 1" class="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="주택 선택">
        <button
          v-for="h in houses" :key="h.id" type="button" role="tab" :aria-selected="h.id === houseId"
          :class="['chip', h.id === houseId && 'chip-on']" @click="pick('house', h.id)"
        >{{ h.name }}</button>
      </div>

      <section v-if="!loan" class="card text-center py-10">
        <p class="text-slate-800 font-bold">{{ house.name }}에 연결된 대출이 없어요.</p>
        <p class="mt-1 text-sm text-slate-500">대출을 연결하면 회차별 상환 일정을 보여 드려요.</p>
        <NuxtLink :to="{ query: { tab: 'loans', house: house.id } }" class="btn-primary mt-5">대출 연결하러 가기</NuxtLink>
      </section>

      <template v-else-if="view">
        <div v-if="houseLoans.length > 1" class="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="대출 선택">
          <button
            v-for="l in houseLoans" :key="l.id" type="button" role="tab" :aria-selected="l.id === loanId"
            :class="['chip', l.id === loanId && 'chip-on']" @click="pick('loan', l.id)"
          >{{ l.product || l.institution }}</button>
        </div>

        <p class="text-xs rounded-md bg-slate-100 text-slate-600 px-3 py-2">
          은행 실제 일정과 몇 원~수천 원 차이가 날 수 있는 예상치입니다. 정확한 금액은 은행 상환 예정표를 확인하세요.
        </p>

        <section class="card">
          <div class="flex items-start justify-between flex-wrap gap-2 mb-4">
            <div>
              <h3 class="text-lg font-extrabold text-slate-900">{{ loan.product || loan.type }} 상환 스케줄</h3>
              <p class="hint mt-0.5">{{ loan.institution || '금융기관 미지정' }} · {{ loan.repaymentMethod }} · 연 {{ loan.rate }}%<template v-if="view.plan"> · 매월 {{ view.plan.loan.payDay }}일</template></p>
            </div>
            <button v-if="view.rows.length" type="button" class="btn-outline" @click="exportCsv">CSV 내려받기</button>
          </div>

          <p v-if="view.error" class="text-sm rounded-md bg-rose-50 text-rose-800 px-3 py-2">
            {{ view.error }} <NuxtLink :to="{ query: { tab: 'loans', house: house.id } }" class="font-bold underline">대출 정보 고치기</NuxtLink>
          </p>

          <template v-else>
            <!-- 요약 -->
            <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
              <div class="rounded-lg bg-slate-50 p-3">
                <div class="text-xs font-bold text-slate-500">다음 상환 (예상)</div>
                <b class="tabular-nums">{{ nextRow ? won(nextRow.payment) + '원' : '–' }}</b>
                <div class="text-[11px] text-slate-500">{{ nextRow?.date ?? '' }}</div>
              </div>
              <div class="rounded-lg bg-slate-50 p-3">
                <div class="text-xs font-bold text-slate-500">전체 회차</div>
                <b class="tabular-nums">{{ view.rows.length }}회</b>
                <div class="text-[11px] text-slate-500">최종 {{ view.rows[view.rows.length - 1]?.date }}</div>
              </div>
              <div class="rounded-lg bg-slate-50 p-3">
                <div class="text-xs font-bold text-slate-500">{{ view.plan?.mode === 'fromStart' ? '예상 총이자' : '남은 예상 이자' }}</div>
                <b class="tabular-nums">{{ formatEokMan(view.totals.interest) }}</b>
                <div v-if="view.totals.fee" class="text-[11px] text-slate-500">수수료 {{ won(view.totals.fee) }}원</div>
              </div>
              <div class="rounded-lg bg-slate-50 p-3">
                <div class="text-xs font-bold text-slate-500">납부 기록</div>
                <b class="tabular-nums">{{ view.counts.paid + view.counts.diff }}건</b>
                <div class="text-[11px] text-slate-500">
                  미기록 {{ view.counts.unrecorded }}<template v-if="view.counts.diff"> · 차이 {{ view.counts.diff }}</template>
                </div>
              </div>
            </div>

            <ul class="space-y-1.5 mb-4 text-xs">
              <li v-if="view.recordBlockedReason" class="rounded-md bg-amber-50 text-amber-900 px-3 py-2">
                {{ view.recordBlockedReason }} <NuxtLink :to="{ query: { tab: 'loans', house: house.id } }" class="font-bold underline">입력하러 가기</NuxtLink>
              </li>
              <li v-if="view.counts.unrecorded && view.canRecord" class="rounded-md bg-slate-50 text-slate-600 px-3 py-2">
                지난 회차 중 {{ view.counts.unrecorded }}회차는 기록이 없어 스케줄 값으로 추정해 합산했어요. 실제로 낸 금액이 다르면 기록해 주세요.
              </li>
              <li v-for="w in [...view.notes, ...view.warnings]" :key="w" class="rounded-md bg-slate-50 text-slate-600 px-3 py-2">{{ w }}</li>
            </ul>

            <!-- 필터 -->
            <div class="flex items-center justify-between flex-wrap gap-2 mb-3">
              <div class="flex gap-1 overflow-x-auto" role="tablist" aria-label="보기">
                <button
                  v-for="f in FILTERS" :key="f.key" type="button" role="tab" :aria-selected="mode === f.key"
                  :class="['chip', mode === f.key && 'chip-on']" @click="mode = f.key"
                >{{ f.label }}</button>
              </div>
              <label v-if="mode !== 'yearly' && mode !== 'next12' && view.counts.unrecorded" class="flex items-center gap-1.5 text-xs text-slate-600">
                <input v-model="onlyUnrecorded" type="checkbox" class="rounded border-slate-300" /> 미기록만
              </label>
            </div>

            <!-- 연도별 합계 -->
            <div v-if="mode === 'yearly'" class="overflow-x-auto -mx-1">
              <table class="w-full text-sm min-w-[560px]">
                <thead>
                  <tr>
                    <th class="th text-left">연도</th>
                    <th class="th text-right">회차</th>
                    <th class="th text-right">원금</th>
                    <th class="th text-right" title="연말정산 주택담보대출 이자 상환액 공제 확인용 — 실제 공제액은 금융기관 증명서 기준">이자 ⓘ</th>
                    <th class="th text-right">└ 실납부 기록</th>
                    <th class="th text-right">└ 추정</th>
                    <th class="th text-right">중도상환·수수료</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="y in years" :key="y.year" :class="String(y.year) === today.slice(0, 4) && 'bg-brand-50/40'">
                    <td class="td font-bold">{{ y.year }}</td>
                    <td class="td text-right tabular-nums">{{ y.count }}</td>
                    <td class="td text-right tabular-nums">{{ won(y.principal) }}</td>
                    <td class="td text-right tabular-nums font-bold">{{ won(y.interest) }}</td>
                    <td class="td text-right tabular-nums text-teal-700">{{ y.interestActual ? won(y.interestActual) : '–' }}</td>
                    <td class="td text-right tabular-nums text-slate-500">{{ y.interestEstimated ? won(y.interestEstimated) : '–' }}</td>
                    <td class="td text-right tabular-nums">{{ y.extra + y.fee ? won(y.extra + y.fee) : '–' }}</td>
                  </tr>
                </tbody>
              </table>
              <p class="hint mt-2">연말정산 이자 공제는 금융기관이 발급하는 상환 증명서 금액이 기준이에요. 여기 금액은 확인용 예상치입니다.</p>
            </div>

            <!-- 회차 표 -->
            <div v-else class="overflow-x-auto -mx-1">
              <table class="w-full text-sm min-w-[900px]">
                <thead>
                  <tr>
                    <th class="th text-right">회차</th>
                    <th class="th text-left">상환 예정일</th>
                    <th class="th text-right">상환 전 잔액</th>
                    <th class="th text-right">원금</th>
                    <th class="th text-right">이자</th>
                    <th class="th text-right">합계</th>
                    <th class="th text-right">상환 후 잔액</th>
                    <th class="th text-right">금리</th>
                    <th class="th text-left">상태</th>
                    <th class="th" />
                  </tr>
                </thead>
                <tbody>
                  <template v-for="r in shownRows" :key="r.seq">
                    <tr :class="[r.state === 'unrecorded' && 'text-slate-400', (r.state === 'paid' || r.state === 'diff') && 'font-semibold', r === nextRow && 'bg-brand-50/40']">
                      <td class="td text-right tabular-nums">{{ r.seq }}</td>
                      <td class="td tabular-nums">
                        {{ r.date }}
                        <span v-if="clamped(r)" class="text-slate-400" :title="`이 달에는 ${view.plan?.loan.payDay}일이 없어 말일로 계산했어요`">ⓘ</span>
                      </td>
                      <td class="td text-right tabular-nums">{{ won(r.opening) }}</td>
                      <td class="td text-right tabular-nums">{{ won(r.principal) }}</td>
                      <td class="td text-right tabular-nums">{{ won(r.interest) }}</td>
                      <td class="td text-right tabular-nums">
                        {{ won(r.payment) }}
                        <div v-if="r.extra || r.fee" class="text-[11px] text-slate-500">+ 중도상환 {{ won(r.extra) }}<template v-if="r.fee"> · 수수료 {{ won(r.fee) }}</template></div>
                      </td>
                      <td class="td text-right tabular-nums">{{ won(r.closing) }}</td>
                      <td class="td text-right tabular-nums">{{ r.rate }}%</td>
                      <td class="td">
                        <span :class="['badge', STATE_CLASS[r.state]]">{{ r.state === 'paid' ? '✓ ' : '' }}{{ rowStateLabel(r.state) }}</span>
                        <span v-if="r.grace" class="badge badge-muted ml-1">거치</span>
                        <div v-if="r.state === 'diff' && r.diff !== null" class="text-[11px] text-amber-800 mt-0.5">예정보다 {{ r.diff > 0 ? '+' : '−' }}{{ won(Math.abs(r.diff)) }}</div>
                      </td>
                      <td class="td text-right">
                        <template v-if="view.canRecord && r.date <= today">
                          <div v-if="r.state === 'unrecorded'" class="flex justify-end gap-1">
                            <button type="button" class="btn-mini" title="스케줄 금액 그대로 냈다고 기록" @click="payAsScheduled(r)">예정대로 납부</button>
                            <button type="button" class="btn-mini" @click="openEdit(r)">직접 입력</button>
                          </div>
                          <div v-else class="flex justify-end gap-1">
                            <button type="button" class="btn-mini" @click="openEdit(r)">수정</button>
                            <button type="button" class="btn-mini" @click="removeRecord(r)">삭제</button>
                          </div>
                        </template>
                      </td>
                    </tr>
                    <tr v-if="editing === r.seq">
                      <td colspan="10" class="p-0">
                        <form class="form-panel m-2" novalidate @submit.prevent="submitEdit(r)">
                          <div class="text-xs font-bold text-slate-700 mb-2">{{ r.seq }}회차 실제 납부 — 은행 문자·명세서의 금액을 그대로 넣어 주세요</div>
                          <div class="grid grid-cols-2 lg:grid-cols-5 gap-x-3 gap-y-2 items-start">
                            <label class="fld">
                              <span>납부일</span>
                              <input v-model="draft.date" type="date" :max="today" class="form-input-md" />
                            </label>
                            <div class="fld">
                              <span>원금</span>
                              <div class="relative"><CommaInput v-model="draft.principal" nullable class="form-input-md num tabular-nums" aria-label="원금" /><i class="sfx">원</i></div>
                            </div>
                            <div class="fld">
                              <span>이자</span>
                              <div class="relative"><CommaInput v-model="draft.interest" nullable class="form-input-md num tabular-nums" aria-label="이자" /><i class="sfx">원</i></div>
                            </div>
                            <div class="fld">
                              <span>수수료 (선택)</span>
                              <div class="relative"><CommaInput v-model="draft.fee" nullable placeholder="없음" class="form-input-md num tabular-nums" aria-label="수수료" /><i class="sfx">원</i></div>
                            </div>
                            <div class="flex gap-2 col-span-2 lg:col-span-1 lg:pt-5">
                              <button type="submit" class="btn-primary flex-1">기록</button>
                              <button type="button" class="btn-outline" @click="editing = null">취소</button>
                            </div>
                          </div>
                          <p class="hint mt-2">
                            예정: 원금 {{ won(r.planned?.principal ?? r.principal) }}원 · 이자 {{ won(r.planned?.interest ?? r.interest) }}원.
                            원금이 예정과 다르면 다음 회차부터 실제 잔액으로 다시 계산해요.
                          </p>
                          <p v-if="draftErr" class="err mt-1">{{ draftErr }}</p>
                        </form>
                      </td>
                    </tr>
                  </template>
                  <tr v-if="!shownRows.length"><td colspan="10" class="td text-center text-slate-400 py-6">표시할 회차가 없어요.</td></tr>
                </tbody>
              </table>
            </div>
          </template>
        </section>
      </template>
    </template>
  </div>
</template>

<style scoped src="./housing.css"></style>
<style scoped>
.chip { @apply whitespace-nowrap px-3 py-1.5 rounded-full text-sm font-bold border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 transition-colors; }
.chip-on { @apply bg-brand-600 border-brand-600 text-white hover:bg-brand-600; }
</style>
