<script setup lang="ts">
// 목표 저축 플래너 — "언제까지 얼마"를 정하면 필요한 월 저축액과 지금 계획의 도달 시점을 계산한다.
import { computed, reactive, ref } from 'vue'
import { Line } from 'vue-chartjs'
import '~/utils/chartSetup'
import { useSavingsGoals, useMonthlySavingsGoal, emptyGoal, type GoalInput } from '~/composables/useSavingsGoals'
import { formatGrouped } from '~/utils/format'
import { formatMonths } from '~/utils/loanSim'
import { withBackupHint } from '~/utils/backupHint'
import type { GoalStatus } from '~/utils/goalPlan'

useHead({ title: '저축 목표 · 가계부' })

const { goals, plans, productSummaries, addGoal, updateGoal, removeGoal } = useSavingsGoals()
const { monthlyGoal, setMonthlyGoal, addMonthlyGoal } = useMonthlySavingsGoal()
/** 금액 증액 버튼 단위 (10만 / 50만 / 100만원) */
const STEPS = [100_000, 500_000, 1_000_000] as const
const stepLabel = (n: number) => `+${n / 10_000}만`
const fmt = (n: number) => formatGrouped(n, true)
const man = (n: number) => `${Math.round(n / 10000).toLocaleString('ko-KR')}만`

const toast = ref<{ kind: 'ok' | 'err'; text: string } | null>(null)
let tt: ReturnType<typeof setTimeout> | undefined
function notify(kind: 'ok' | 'err', text: string) {
  toast.value = { kind, text }
  if (tt) clearTimeout(tt)
  tt = setTimeout(() => (toast.value = null), 3400)
}

const isOpen = ref(false)
const editingId = ref<string | null>(null)
const draft = reactive<GoalInput>(emptyGoal())
function openAdd() { editingId.value = null; Object.assign(draft, emptyGoal(), { linkedProductIds: [] }); isOpen.value = true }
function startEdit(id: string) {
  const g = goals.value.find((x) => x.id === id)
  if (!g) return
  editingId.value = id
  Object.assign(draft, { name: g.name, targetAmount: g.targetAmount, targetDate: g.targetDate, startAmount: g.startAmount, monthlyContribution: g.monthlyContribution, annualRate: g.annualRate, linkedProductIds: [...g.linkedProductIds], note: g.note })
  isOpen.value = true
}
function submit() {
  const input: GoalInput = { ...draft, linkedProductIds: [...draft.linkedProductIds] }
  const r = editingId.value ? updateGoal(editingId.value, input) : addGoal(input)
  if (!r.ok) { notify('err', r.error ?? '저장하지 못했습니다'); return }
  isOpen.value = false
  notify('ok', withBackupHint(editingId.value ? '목표를 수정했습니다' : '목표를 추가했습니다'))
}
function onRemove(id: string, name: string) {
  if (!window.confirm(`'${name}' 목표를 삭제할까요?`)) return
  removeGoal(id)
}
function toggleProduct(id: string) {
  const i = draft.linkedProductIds.indexOf(id)
  if (i >= 0) draft.linkedProductIds.splice(i, 1); else draft.linkedProductIds.push(id)
}

const STATUS: Record<GoalStatus, { label: string; cls: string }> = {
  done: { label: '달성', cls: 'bg-emerald-50 text-emerald-700' },
  ahead: { label: '여유 있음', cls: 'bg-emerald-50 text-emerald-700' },
  'on-track': { label: '순항', cls: 'bg-blue-50 text-blue-700' },
  behind: { label: '부족', cls: 'bg-rose-50 text-rose-700' },
  'no-plan': { label: '계획 없음', cls: 'bg-slate-100 text-slate-500' }
}

const totals = computed(() => ({
  target: plans.value.reduce((s, p) => s + p.goal.targetAmount, 0),
  current: plans.value.reduce((s, p) => s + p.plan.current, 0),
  required: plans.value.filter((p) => p.plan.status !== 'done').reduce((s, p) => s + p.plan.requiredMonthly, 0),
  planned: plans.value.filter((p) => p.plan.status !== 'done').reduce((s, p) => s + p.goal.monthlyContribution, 0)
}))

function chartOf(p: (typeof plans.value)[number]) {
  const labels = p.plan.series.map((s) => (s.month === 0 ? '지금' : `${s.month}개월`))
  return {
    labels,
    datasets: [
      { label: '현재 계획', data: p.plan.series.map((s) => s.plan), borderColor: '#2f7bff', backgroundColor: '#2f7bff', pointRadius: 0, tension: 0.25, borderWidth: 2.5 },
      { label: '목표 달성 필요 경로', data: p.plan.series.map((s) => s.required), borderColor: '#94a3b8', borderDash: [5, 4], pointRadius: 0, tension: 0.25, borderWidth: 2 },
      { label: '목표 금액', data: p.plan.series.map(() => p.goal.targetAmount), borderColor: '#f59e0b', pointRadius: 0, borderWidth: 1.5 }
    ]
  }
}
const chartOptions = {
  responsive: true, maintainAspectRatio: false,
  interaction: { mode: 'index' as const, intersect: false },
  plugins: { legend: { position: 'bottom' as const, labels: { boxWidth: 14, usePointStyle: true } }, tooltip: { callbacks: { label: (c: any) => `${c.dataset.label}: ${Math.round(Number(c.parsed.y)).toLocaleString('ko-KR')}원` } } },
  scales: {
    y: { beginAtZero: true, border: { display: false }, grid: { color: '#e3e8f0', borderDash: [3, 4] }, ticks: { color: '#566074', callback: (v: any) => `${Math.round(Number(v) / 10000).toLocaleString('ko-KR')}만` } },
    x: { border: { display: false }, grid: { display: false }, ticks: { color: '#566074', maxTicksLimit: 8 } }
  }
}
const expanded = ref<Set<string>>(new Set())
const toggleChart = (id: string) => { const s = new Set(expanded.value); s.has(id) ? s.delete(id) : s.add(id); expanded.value = s }
</script>

<template>
  <div class="page-shell section-gap">
    <transition name="toast-drop"><div v-if="toast" :class="['x-toast', toast.kind === 'ok' ? 'x-toast-ok' : 'x-toast-err']">{{ toast.text }}</div></transition>

    <div class="flex items-end justify-between flex-wrap gap-3">
      <div>
        <div class="text-xs text-slate-500">자산 › 저축 목표</div>
        <h2 class="text-2xl font-extrabold text-slate-900 tracking-tight">저축 목표 플래너</h2>
        <p class="text-sm text-slate-500 mt-0.5">목표 금액과 날짜를 정하면 매달 얼마를 모아야 하는지, 지금 계획으로 언제 도달하는지 계산합니다.</p>
      </div>
      <button v-if="!isOpen" type="button" class="x-btn-primary" @click="openAdd">+ 목표 추가</button>
    </div>

    <!-- 월 저축 목표 — 대시보드 '저축 비율' 그래프에 기준선으로 표시된다 -->
    <section class="x-panel">
      <div class="flex items-center justify-between flex-wrap gap-2 mb-2">
        <b class="text-sm text-slate-900">월 저축 목표</b>
        <span class="text-[11px] text-slate-400">대시보드 저축 비율 그래프에 실선으로 표시됩니다</span>
      </div>
      <div class="flex items-start gap-3 flex-wrap">
        <div class="x-field w-full sm:w-64">
          <div class="relative"><CommaInput :model-value="monthlyGoal" placeholder="0" class="x-input text-right tabular-nums !pr-9" @update:model-value="(v) => setMonthlyGoal(Number(v) || 0)" /><i class="absolute right-3 top-0 h-10 flex items-center text-xs not-italic text-slate-400 pointer-events-none">원</i></div>
          <KoAmount :value="monthlyGoal" />
        </div>
        <div class="flex gap-1.5 flex-wrap items-center min-h-[40px]">
          <button v-for="s in STEPS" :key="s" type="button" class="x-btn-sm" @click="addMonthlyGoal(s)">{{ stepLabel(s) }}</button>
          <button type="button" class="x-btn-sm" :disabled="monthlyGoal === 0" @click="setMonthlyGoal(0)">초기화</button>
        </div>
      </div>
    </section>

    <div v-if="goals.length > 0" class="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <div class="x-kpi"><div class="x-kpi-label">목표 합계</div><div class="x-kpi-num">{{ fmt(totals.target) }}<span class="text-xs font-bold ml-0.5">원</span></div></div>
      <div class="x-kpi"><div class="x-kpi-label">현재 모은 금액</div><div class="x-kpi-num text-teal-700">{{ fmt(totals.current) }}<span class="text-xs font-bold ml-0.5">원</span></div></div>
      <div class="x-kpi"><div class="x-kpi-label">필요한 월 저축 (합)</div><div class="x-kpi-num text-amber-700">{{ fmt(totals.required) }}<span class="text-xs font-bold ml-0.5">원</span></div></div>
      <div class="x-kpi"><div class="x-kpi-label">계획한 월 저축 (합)</div><div class="x-kpi-num" :class="totals.planned < totals.required ? 'text-rose-700' : 'text-emerald-700'">{{ fmt(totals.planned) }}<span class="text-xs font-bold ml-0.5">원</span></div></div>
    </div>

    <form v-if="isOpen" class="x-panel" @submit.prevent="submit">
      <div class="flex items-center justify-between mb-3"><b class="text-sm text-slate-900">{{ editingId ? '목표 수정' : '새 목표' }}</b><button type="button" class="text-xs text-slate-500 hover:text-slate-800" @click="isOpen = false">닫기 ✕</button></div>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-3">
        <label class="x-field lg:col-span-2"><span class="x-label">목표 이름</span><input v-model="draft.name" type="text" class="x-input" placeholder="예: 전세 보증금, 비상금, 유럽 여행" /></label>
        <div class="x-field"><span class="x-label">목표 금액</span>
          <div class="relative"><CommaInput v-model="draft.targetAmount" placeholder="0" class="x-input text-right tabular-nums !pr-9" /><i class="absolute right-3 top-0 h-10 flex items-center text-xs not-italic text-slate-400 pointer-events-none">원</i></div>
          <div class="flex gap-1.5 mt-1.5 flex-wrap">
            <button v-for="s in STEPS" :key="s" type="button" class="x-btn-sm" @click="draft.targetAmount = (Number(draft.targetAmount) || 0) + s">{{ stepLabel(s) }}</button>
          </div>
          <KoAmount :value="draft.targetAmount" />
        </div>
        <label class="x-field"><span class="x-label">목표일</span><input v-model="draft.targetDate" type="date" class="x-input" /></label>
        <div class="x-field"><span class="x-label">이미 모은 금액 (직접 입력)</span>
          <div class="relative"><CommaInput v-model="draft.startAmount" placeholder="0" class="x-input text-right tabular-nums !pr-9" /><i class="absolute right-3 top-0 h-10 flex items-center text-xs not-italic text-slate-400 pointer-events-none">원</i></div>
          <KoAmount :value="draft.startAmount" />
        </div>
        <div class="x-field"><span class="x-label">계획한 월 저축액</span>
          <div class="relative"><CommaInput v-model="draft.monthlyContribution" placeholder="0" class="x-input text-right tabular-nums !pr-9" /><i class="absolute right-3 top-0 h-10 flex items-center text-xs not-italic text-slate-400 pointer-events-none">원</i></div>
          <KoAmount :value="draft.monthlyContribution" />
        </div>
        <label class="x-field"><span class="x-label">예상 연 수익률 (%)</span><input v-model.number="draft.annualRate" type="number" step="0.1" min="0" max="100" class="x-input text-right tabular-nums" /></label>
        <label class="x-field"><span class="x-label">메모</span><input v-model="draft.note" type="text" class="x-input" /></label>
      </div>
      <div v-if="productSummaries.length > 0" class="mt-4">
        <span class="x-label">진행률에 합산할 예금/적금 <span class="font-medium text-slate-400">(납입 누계가 '모은 금액'에 더해집니다)</span></span>
        <div class="flex flex-wrap gap-2 mt-1.5">
          <label v-for="p in productSummaries" :key="p.id" class="inline-flex items-center gap-2 px-3 min-h-[34px] rounded-full border text-sm cursor-pointer"
            :class="draft.linkedProductIds.includes(p.id) ? 'bg-brand-50 border-brand-300 text-brand-800 font-bold' : 'bg-white border-slate-300 text-slate-600'">
            <input type="checkbox" class="sr-only" :checked="draft.linkedProductIds.includes(p.id)" @change="toggleProduct(p.id)" />{{ p.label }}<span class="text-xs text-slate-400 tabular-nums">{{ fmt(p.paid) }}원</span>
          </label>
        </div>
      </div>
      <p class="text-[11px] text-slate-400 mt-3">월복리(연 수익률÷12)·월말 납입 기준의 세전 단순 추정입니다. 실제 상품의 이자 계산과 다를 수 있습니다.</p>
      <div class="flex justify-end gap-2 mt-3"><button type="button" class="x-btn" @click="isOpen = false">취소</button><button type="submit" class="x-btn-primary">{{ editingId ? '저장' : '추가' }}</button></div>
    </form>

    <div v-if="goals.length === 0 && !isOpen" class="card x-empty">등록된 저축 목표가 없습니다.<br /><button type="button" class="x-btn-primary mt-3" @click="openAdd">+ 첫 목표 만들기</button></div>

    <section v-for="p in plans" :key="p.goal.id" class="card">
      <div class="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h3 class="text-lg font-extrabold text-slate-900 flex items-center gap-2 flex-wrap">{{ p.goal.name }}<span class="px-2.5 py-0.5 rounded-full text-xs font-bold" :class="STATUS[p.plan.status].cls">{{ STATUS[p.plan.status].label }}</span></h3>
          <p class="text-sm text-slate-500">{{ p.goal.targetDate }}까지 {{ fmt(p.goal.targetAmount) }}원 <span v-if="p.plan.monthsLeft > 0">· {{ formatMonths(p.plan.monthsLeft) }} 남음</span><span v-else-if="p.plan.status !== 'done'" class="text-rose-600">· 목표일 도래/경과</span></p>
        </div>
        <div class="flex gap-1.5"><button type="button" class="x-btn-sm" @click="startEdit(p.goal.id)">수정</button><button type="button" class="x-btn-sm x-btn-danger" @click="onRemove(p.goal.id, p.goal.name)">삭제</button></div>
      </div>

      <div class="mt-4">
        <div class="flex justify-between text-sm"><span class="font-extrabold tabular-nums">{{ (p.plan.progress * 100).toFixed(1) }}%</span><span class="text-slate-500 tabular-nums">{{ fmt(p.plan.current) }}원 / {{ fmt(p.goal.targetAmount) }}원</span></div>
        <div class="h-3 rounded-full bg-slate-100 overflow-hidden mt-1.5"><div class="h-full rounded-full transition-all" :class="p.plan.status === 'behind' ? 'bg-amber-500' : 'bg-teal-500'" :style="{ width: p.plan.progress * 100 + '%' }"></div></div>
        <p v-if="p.linkedPaid > 0" class="text-[11px] text-slate-400 mt-1">직접 입력 {{ fmt(p.goal.startAmount) }}원 + 연결된 예금/적금 {{ fmt(p.linkedPaid) }}원</p>
      </div>

      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-4">
        <div class="x-kpi !bg-slate-50"><div class="x-kpi-label">목표일까지 필요한 월 저축</div><div class="font-extrabold text-lg tabular-nums mt-0.5">{{ p.plan.status === 'done' ? '달성' : fmt(p.plan.requiredMonthly) + '원' }}</div></div>
        <div class="x-kpi !bg-slate-50"><div class="x-kpi-label">계획한 월 저축</div><div class="font-extrabold text-lg tabular-nums mt-0.5">{{ fmt(p.goal.monthlyContribution) }}원</div>
          <div v-if="p.plan.status !== 'done' && p.goal.monthlyContribution < p.plan.requiredMonthly" class="text-[11px] text-rose-600">월 {{ fmt(p.plan.requiredMonthly - p.goal.monthlyContribution) }}원 부족</div></div>
        <div class="x-kpi !bg-slate-50"><div class="x-kpi-label">현재 계획 도달 예상</div><div class="font-extrabold text-lg tabular-nums mt-0.5">{{ p.plan.reachDate ?? '도달 어려움' }}</div>
          <div v-if="p.plan.monthsToReach" class="text-[11px] text-slate-500">{{ formatMonths(p.plan.monthsToReach) }} 후</div></div>
        <div class="x-kpi !bg-slate-50"><div class="x-kpi-label">목표일 예상 금액</div><div class="font-extrabold text-lg tabular-nums mt-0.5">{{ man(p.plan.projectedAtTarget) }}원</div>
          <div class="text-[11px]" :class="p.plan.gap >= 0 ? 'text-emerald-600' : 'text-rose-600'">{{ p.plan.gap >= 0 ? '+' : '-' }}{{ man(Math.abs(p.plan.gap)) }}원 {{ p.plan.gap >= 0 ? '초과' : '부족' }}</div></div>
      </div>

      <button type="button" class="x-btn-sm mt-4" @click="toggleChart(p.goal.id)">{{ expanded.has(p.goal.id) ? '그래프 접기' : '예상 경로 그래프' }}</button>
      <div v-if="expanded.has(p.goal.id)" class="h-60 mt-3"><Line :data="chartOf(p)" :options="chartOptions" /></div>
      <p v-if="p.goal.note" class="text-xs text-slate-500 mt-3">{{ p.goal.note }}</p>
    </section>
  </div>
</template>
