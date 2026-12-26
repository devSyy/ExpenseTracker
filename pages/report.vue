<script setup lang="ts">
// 월 마감 리포트 — 한 달의 수입·지출·저축 요약, 전월/전년 비교, 카테고리 증감, 지출 목표, 카드 소득공제 누계, 다음 달 전망, 마감 메모.
import { computed, ref, watch } from 'vue'
import { Bar } from 'vue-chartjs'
import '~/utils/chartSetup'
import { useMonthReport } from '~/composables/useMonthReport'
import { useCalendarSources } from '~/composables/useCalendarSources'
import { formatGrouped } from '~/utils/format'
import { reportToText } from '~/utils/monthReport'
import { onTxRow, TX_ROW_ATTRS } from '~/composables/useOpenTx'
import { EVENT_META } from '~/utils/calendarEvents'
import { useCardDeduction } from '~/composables/useCardDeduction'
import { useFamily } from '~/composables/useFamily'
import { memberRows } from '~/utils/memberSplit'

useHead({ title: '월 마감 리포트 · 가계부' })

const { months, reportFor, memos, saveMemo, reopen } = useMonthReport()
const { eventsOf } = useCalendarSources()

const sel = ref(months.value[0]?.key ?? '')
const idx = computed(() => months.value.findIndex((m) => m.key === sel.value))
const cur = computed(() => months.value[idx.value] ?? months.value[0])
// 일회성 지출을 뺀 '정상 기준선'으로 비교할지 — 합계는 그대로, 전월 비교·하루 평균만 바뀐다
const excludeOneOff = ref(false)
const report = computed(() => reportFor(cur.value.y, cur.value.m, excludeOneOff.value))
const hasOneOff = computed(() => report.value.current.oneOff > 0 || report.value.prev.oneOff > 0)
// 올린 사람별 지출 — 체크한 구성원이 2명 이상일 때만 (memberRows가 1명이면 빈 배열)
const { activeMembers } = useFamily()
const memberExpenses = computed(() =>
  memberRows(report.value.memberExpense.current, activeMembers.value).map((r) => {
    const prev = report.value.memberExpense.prev[r.id] ?? 0
    return { ...r, prev, diff: r.amount - prev, pct: rate(r.amount, prev) }
  })
)
/** 큰 지출 목록에 붙일 이름 — 구성원을 나눠 보일 때만 */
const uploaderName = (id?: string) => memberExpenses.value.find((m) => m.id === id)?.name
const COMPLETE_META = {
  ok: { label: '정상', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  partial: { label: '진행 중', cls: 'bg-slate-50 text-slate-600 border-slate-200' },
  empty: { label: '거래 없음', cls: 'bg-slate-50 text-slate-600 border-slate-200' },
  gap: { label: '공백 의심', cls: 'bg-amber-50 text-amber-800 border-amber-300' }
} as const
const ym = computed(() => cur.value.key)

const fmt = (n: number) => formatGrouped(n, true)
const won = (n: number) => `${fmt(n)}원`
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '-' : ''}${fmt(Math.abs(n))}원`
const pctText = (n: number | null) => (n === null ? '–' : `${n > 0 ? '+' : ''}${n.toFixed(1)}%`)
const rate = (a: number, b: number) => (b > 0 ? ((a - b) / b) * 100 : null)

function go(d: number) {
  const j = idx.value - d // 목록이 최신순이라 이전 달 = 인덱스 +1
  if (j >= 0 && j < months.value.length) sel.value = months.value[j].key
}

// KPI 카드
const kpis = computed(() => {
  const r = report.value
  const gap = r.completeness.status === 'gap'
  return [
    { label: '수입', value: r.current.income, base: r.prev.income, good: 'up' as const, tone: 'text-blue-700' },
    // 정상 기준선 모드면 지출 비교는 일회성을 뺀 값끼리 / 공백 의심 달의 감소는 '좋음' 색으로 칠하지 않는다
    {
      label: '지출', value: r.current.expense, base: r.prev.expense, good: 'down' as const, tone: 'text-rose-700',
      cmp: r.excludeOneOff ? { value: r.current.baseline, base: r.prev.baseline, note: '정상 기준선' } : null,
      neutralDown: gap
    },
    { label: '저축', value: r.current.savings, base: r.prev.savings, good: 'up' as const, tone: 'text-teal-700' },
    { label: '순수입 (수입−지출)', value: r.current.net, base: r.prev.net, good: 'up' as const, tone: r.current.net < 0 ? 'text-rose-700' : 'text-slate-900' }
  ].map((k: { label: string; value: number; base: number; good: 'up' | 'down'; tone: string; cmp?: { value: number; base: number; note: string } | null; neutralDown?: boolean }) => {
    const v = k.cmp?.value ?? k.value, b = k.cmp?.base ?? k.base
    return { ...k, diff: v - b, pct: rate(v, b), note: k.cmp?.note ?? '' }
  })
})
const deltaClass = (diff: number, good: 'up' | 'down', neutralDown = false) =>
  diff === 0 || (neutralDown && diff < 0) ? 'text-slate-400' : (diff > 0) === (good === 'up') ? 'text-emerald-600' : 'text-rose-600'

// 차트
const dailyData = computed(() => ({
  labels: report.value.daily.map((_, i) => `${i + 1}`),
  datasets: [{ label: '일별 지출', data: report.value.daily, backgroundColor: '#2f7bff', borderRadius: 3, maxBarThickness: 18 }]
}))
const WD = ['일', '월', '화', '수', '목', '금', '토']
const weekdayData = computed(() => ({
  labels: WD,
  datasets: [{ label: '요일별 지출', data: report.value.weekday, backgroundColor: WD.map((_, i) => (i === 0 || i === 6 ? '#f59e0b' : '#2f7bff')), borderRadius: 3, maxBarThickness: 28 }]
}))
const barOptions = {
  responsive: true, maintainAspectRatio: false,
  plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c: any) => won(Number(c.parsed.y)) } } },
  scales: {
    y: { beginAtZero: true, border: { display: false }, grid: { color: '#e3e8f0', borderDash: [3, 4] }, ticks: { color: '#566074', callback: (v: any) => `${Math.round(Number(v) / 10000).toLocaleString('ko-KR')}만` } },
    x: { border: { display: false }, grid: { display: false }, ticks: { color: '#566074', autoSkip: true, maxTicksLimit: 16 } }
  }
}

// 다음 달 전망 — 정해진 날짜에 나갈 돈(대출 상환·적금 납입·계약 결제·정기 지출)
const outlook = computed(() => {
  const nm = cur.value.m === 12 ? { y: cur.value.y + 1, m: 1 } : { y: cur.value.y, m: cur.value.m + 1 }
  const list = eventsOf(nm.y, nm.m).filter((e) => e.outflow && e.amount)
  const byType = new Map<string, number>()
  for (const e of list) byType.set(e.type, (byType.get(e.type) ?? 0) + (e.amount ?? 0))
  return {
    label: `${nm.y}년 ${nm.m}월`,
    total: list.reduce((s, e) => s + (e.amount ?? 0), 0),
    groups: [...byType.entries()].map(([type, amount]) => ({ type, amount, ...EVENT_META[type as keyof typeof EVENT_META] })).sort((a, b) => b.amount - a.amount),
    top: [...list].sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0)).slice(0, 5)
  }
})

// 카드 소득공제 — 그 달까지 누계와 연말 예상 (근로소득자가 있을 때만). 카드 › 소득공제와 같은 계산
const ded = useCardDeduction()
// 리포트에서 고른 달의 연도로 공제 연도를 맞춘다 (그 연도 거래가 있을 때)
watch(() => cur.value?.y, (y) => {
  if (y && ded.availableYears.value.includes(y) && ded.year.value !== y) ded.year.value = y
}, { immediate: true })
const man = (n: number) => `${Math.round(n / 10000).toLocaleString('ko-KR')}만원`
const DED_STATUS: Record<string, string> = {
  noSalary: '총급여 미입력', belowThreshold: '공제 기준금액 전', baseRoom: '기본한도 여유', extraRoom: '기본한도 도달', full: '한도 모두 도달'
}
const deduction = computed(() => {
  if (ded.year.value !== cur.value.y) return []
  return ded.earners.value.map((e) => {
    const r = ded.deductionThrough(e.memberId, cur.value.m)
    if (!r) return null
    const isThisYear = cur.value.y === new Date().getFullYear()
    return {
      id: e.memberId,
      name: e.name,
      r,
      status: DED_STATUS[r.status] ?? '',
      // 연말 예상은 올해만 — 지난 해는 이미 확정된 사용액
      projected: isThisYear && e.projected ? e.projected.deduction : null,
      saving: Math.round(r.deduction * e.profile.marginalRatePct / 100)
    }
  }).filter((x): x is NonNullable<typeof x> => x !== null)
})
function deductionText(): string {
  if (!deduction.value.length) return ''
  const lines = deduction.value.map((d) =>
    `${d.name}: 사용 ${man(d.r.totalUsage)} / 공제 기준금액 ${man(d.r.threshold)} · 공제 ${man(d.r.deduction)}${d.projected !== null ? ` (연말 예상 ${man(d.projected)})` : ''}`)
  return ['', '', `[카드 소득공제 · ${cur.value.m}월까지]`, ...lines].join('\n')
}

// 메모 · 마감
const memoText = ref('')
watch(ym, () => { memoText.value = memos.value[ym.value]?.memo ?? '' }, { immediate: true })
const closedAt = computed(() => memos.value[ym.value]?.closedAt ?? '')
const toast = ref<{ kind: 'ok' | 'err'; text: string } | null>(null)
let tt: ReturnType<typeof setTimeout> | undefined
function notify(kind: 'ok' | 'err', text: string) {
  toast.value = { kind, text }
  if (tt) clearTimeout(tt)
  tt = setTimeout(() => (toast.value = null), 2800)
}
function onSaveMemo(close: boolean) {
  saveMemo(ym.value, memoText.value.trim(), close)
  notify('ok', close ? `${cur.value.y}년 ${cur.value.m}월을 마감했습니다` : '메모를 저장했습니다')
}
async function copySummary() {
  try {
    await navigator.clipboard.writeText(reportToText(report.value) + deductionText() + (memoText.value.trim() ? `\n\n[메모]\n${memoText.value.trim()}` : ''))
    notify('ok', '요약을 복사했습니다')
  } catch { notify('err', '복사하지 못했습니다') }
}
function printPage() { window.print() }
const hasBudgets = computed(() => report.value.categories.some((c) => c.budget !== null))
const maxCat = computed(() => Math.max(1, ...report.value.categories.map((c) => c.amount)))
</script>

<template>
  <div class="page-shell section-gap">
    <transition name="toast-drop">
      <div v-if="toast" :class="['x-toast', toast.kind === 'ok' ? 'x-toast-ok' : 'x-toast-err']">{{ toast.text }}</div>
    </transition>

    <!-- 헤더 -->
    <div class="flex items-end justify-between flex-wrap gap-3">
      <div>
        <div class="text-xs text-slate-500">보고서 › 월 마감</div>
        <h1 class="text-2xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2 flex-wrap">
          {{ cur.y }}년 {{ cur.m }}월 마감 리포트
          <span v-if="closedAt" class="x-chip !bg-emerald-50 !text-emerald-700">마감 완료</span>
        </h1>
        <p class="text-sm text-slate-500 mt-0.5">지출 목표·제외 설정·가족 필터는 대시보드와 같은 기준으로 집계합니다.</p>
      </div>
      <div class="flex items-center gap-2 flex-wrap no-print">
        <button type="button" class="x-btn" :disabled="idx >= months.length - 1" aria-label="이전 달" @click="go(-1)">‹</button>
        <select v-model="sel" class="x-input !w-auto" aria-label="월 선택">
          <option v-for="m in months" :key="m.key" :value="m.key">{{ m.y }}년 {{ m.m }}월</option>
        </select>
        <button type="button" class="x-btn" :disabled="idx <= 0" aria-label="다음 달" @click="go(1)">›</button>
        <button type="button" class="x-btn" @click="copySummary">요약 복사</button>
        <button type="button" class="x-btn-primary" @click="printPage">인쇄 / PDF</button>
      </div>
    </div>

    <!-- KPI -->
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <div v-for="k in kpis" :key="k.label" class="x-kpi">
        <div class="x-kpi-label">{{ k.label }}</div>
        <div :class="['x-kpi-num', k.tone]">{{ fmt(k.value) }}<span class="text-xs font-bold ml-0.5">원</span></div>
        <div class="text-xs mt-1 tabular-nums" :class="deltaClass(k.diff, k.good, k.neutralDown)">
          {{ k.note ? `${k.note} ` : '' }}전월 대비 {{ signed(k.diff) }} <span v-if="k.pct !== null">({{ pctText(k.pct) }})</span>
        </div>
      </div>
    </div>

    <!-- 올린 사람별 지출 -->
    <section v-if="memberExpenses.length" class="card print-page" data-test="report-members">
      <h3 class="font-bold text-slate-900">올린 사람별 지출</h3>
      <p class="text-xs text-slate-500 mt-0.5 mb-3">거래를 올린 구성원 기준이라 실제로 쓴 사람과 다를 수 있습니다.</p>
      <ul class="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-3">
        <li v-for="m in memberExpenses" :key="m.id" class="text-sm">
          <div class="flex items-center justify-between gap-3">
            <span class="flex items-center gap-1.5 min-w-0 font-bold text-slate-800"><span class="h-2 w-2 flex-none rounded-full" :style="{ background: m.color }"></span><span class="truncate">{{ m.name }}</span></span>
            <span class="tabular-nums whitespace-nowrap font-bold">{{ won(m.amount) }} <span v-if="m.share !== null" class="text-xs font-normal text-slate-500">{{ (m.share * 100).toFixed(1) }}%</span></span>
          </div>
          <div class="h-1.5 rounded-full bg-slate-100 mt-1 overflow-hidden"><div class="h-full rounded-full" :style="{ width: (m.share ?? 0) * 100 + '%', background: m.color }"></div></div>
          <div class="text-xs mt-1 tabular-nums" :class="deltaClass(m.diff, 'down', report.completeness.status === 'gap')">전월 대비 {{ signed(m.diff) }} <span v-if="m.pct !== null">({{ pctText(m.pct) }})</span></div>
        </li>
      </ul>
    </section>

    <!-- 데이터 완결성 -->
    <div :class="['flex items-start gap-3 flex-wrap rounded-xl border px-4 py-3 text-sm', COMPLETE_META[report.completeness.status].cls]" role="status">
      <span class="font-bold whitespace-nowrap">데이터 완결성 · {{ COMPLETE_META[report.completeness.status].label }}</span>
      <span class="flex-1 min-w-[12rem]">{{ report.completeness.message }}</span>
      <NuxtLink v-if="report.completeness.status === 'gap'" to="/data-check" class="font-bold underline no-print whitespace-nowrap">데이터 점검</NuxtLink>
    </div>

    <!-- 일회성 기준선 -->
    <div v-if="hasOneOff || excludeOneOff" class="flex items-center gap-3 flex-wrap text-sm no-print">
      <label class="inline-flex items-center gap-2 font-bold text-slate-700">
        <input v-model="excludeOneOff" type="checkbox" />
        일회성 지출을 뺀 정상 기준선으로 비교
      </label>
      <span class="text-xs text-slate-500 tabular-nums">이번 달 일회성 {{ won(report.current.oneOff) }} · 전월 {{ won(report.prev.oneOff) }} — 합계에는 그대로 포함됩니다</span>
    </div>

    <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <!-- 한눈에 보기 -->
      <section class="card lg:col-span-2 print-page">
        <h3 class="font-bold text-slate-900 mb-3">이번 달 한눈에 보기</h3>
        <ul class="space-y-2 text-sm text-slate-700">
          <li v-for="(s, i) in report.insights" :key="i" class="flex gap-2"><span class="text-brand-600 mt-0.5">●</span><span>{{ s }}</span></li>
        </ul>
        <div v-if="report.current.savingsRate !== null" class="mt-4 pt-4 border-t border-slate-100 grid grid-cols-3 gap-3 text-center text-sm">
          <div><div class="x-kpi-label">저축률</div><div class="font-extrabold text-teal-700 tabular-nums">{{ (report.current.savingsRate * 100).toFixed(1) }}%</div></div>
          <div><div class="x-kpi-label">하루 평균 지출{{ report.excludeOneOff ? ' (기준선)' : '' }}</div><div class="font-extrabold tabular-nums">{{ won(report.avgPerDay) }}</div></div>
          <div><div class="x-kpi-label">전년 동월 지출</div><div class="font-extrabold tabular-nums">{{ report.lastYear.expense > 0 ? won(report.lastYear.expense) : '–' }}</div></div>
        </div>
      </section>

      <!-- 지출 목표 -->
      <section class="card print-page">
        <h3 class="font-bold text-slate-900 mb-3">월 지출 목표</h3>
        <template v-if="report.goal">
          <div class="flex items-end justify-between">
            <div class="text-2xl font-extrabold tabular-nums" :class="report.goal.status === 'over' ? 'text-rose-600' : report.goal.status === 'warn' ? 'text-amber-600' : 'text-emerald-600'">{{ report.goal.pct.toFixed(0) }}%</div>
            <div class="text-xs text-slate-500 tabular-nums">{{ won(report.goal.used) }} / {{ won(report.goal.target) }}</div>
          </div>
          <div class="h-2.5 rounded-full bg-slate-100 overflow-hidden mt-2">
            <div class="h-full rounded-full" :class="report.goal.status === 'over' ? 'bg-rose-500' : report.goal.status === 'warn' ? 'bg-amber-500' : 'bg-emerald-500'" :style="{ width: Math.min(100, report.goal.pct) + '%' }"></div>
          </div>
          <p class="text-sm mt-3" :class="report.goal.remaining < 0 ? 'text-rose-600' : 'text-slate-600'">
            {{ report.goal.remaining < 0 ? `${won(-report.goal.remaining)} 초과` : `${won(report.goal.remaining)} 남음` }}
          </p>
        </template>
        <div v-else class="text-sm text-slate-500">
          설정된 월 목표가 없습니다.
          <NuxtLink to="/spending-goals" class="text-brand-600 font-bold no-print">지출 목표 설정하기</NuxtLink>
        </div>
      </section>
    </div>

    <!-- 카테고리 -->
    <section class="card print-page">
      <h3 class="font-bold text-slate-900 mb-3">카테고리별 지출 <span class="text-xs font-medium text-slate-400">· 전월 대비 증감</span></h3>
      <div v-if="report.categories.length === 0" class="x-empty">이 달 지출이 없습니다.</div>
      <div v-else class="overflow-x-auto">
        <table class="w-full text-sm tabular-nums min-w-[34rem]">
          <thead><tr class="text-left">
            <th class="x-th">카테고리</th><th class="x-th w-[34%]">비중</th><th class="x-th text-right">금액</th><th v-if="hasBudgets" class="x-th text-right">예산</th><th class="x-th text-right">전월</th><th class="x-th text-right">증감</th>
          </tr></thead>
          <tbody>
            <tr v-for="c in report.categories" :key="c.name" class="border-t border-slate-100">
              <td class="x-td font-bold text-slate-800">{{ c.name }}</td>
              <td class="x-td">
                <div class="flex items-center gap-2">
                  <div class="h-2 rounded-full bg-slate-100 flex-1 overflow-hidden"><div class="h-full rounded-full bg-brand-500" :style="{ width: (c.amount / maxCat) * 100 + '%' }"></div></div>
                  <span class="text-xs text-slate-500 w-12 text-right">{{ (c.share * 100).toFixed(1) }}%</span>
                </div>
              </td>
              <td class="x-td text-right font-bold">{{ fmt(c.amount) }}</td>
              <td v-if="hasBudgets" class="x-td text-right">
                <template v-if="c.budget !== null && c.budgetPct !== null">
                  <span :class="c.budgetPct > 100 ? 'text-rose-600 font-bold' : c.budgetPct >= 80 ? 'text-amber-600 font-bold' : 'text-slate-600'">{{ c.budgetPct.toFixed(0) }}%</span>
                  <span class="text-xs text-slate-400"> / {{ fmt(c.budget) }}</span>
                </template>
                <span v-else class="text-slate-300">–</span>
              </td>
              <td class="x-td text-right text-slate-500">{{ c.prev > 0 ? fmt(c.prev) : '–' }}</td>
              <td class="x-td text-right" :class="c.diff > 0 ? 'text-rose-600' : c.diff < 0 ? 'text-blue-600' : 'text-slate-400'">
                {{ c.diff === 0 ? '–' : signed(c.diff) }}<span v-if="c.diffPct !== null" class="text-xs"> ({{ pctText(c.diffPct) }})</span><span v-else-if="c.prev === 0 && c.amount > 0" class="text-xs"> 신규</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <section class="card print-page">
        <h3 class="font-bold text-slate-900 mb-3">일별 지출</h3>
        <div class="h-52"><Bar :data="dailyData" :options="barOptions" /></div>
        <p v-if="report.peakDay" class="text-xs text-slate-500 mt-2">최대 지출일: {{ cur.m }}월 {{ report.peakDay.day }}일 · {{ won(report.peakDay.amount) }}</p>
      </section>
      <section class="card print-page">
        <h3 class="font-bold text-slate-900 mb-3">요일별 지출 <span class="text-xs font-medium text-slate-400">· 주말은 주황</span></h3>
        <div class="h-52"><Bar :data="weekdayData" :options="barOptions" /></div>
      </section>
    </div>

    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <section class="card print-page">
        <h3 class="font-bold text-slate-900 mb-3">결제수단별</h3>
        <div v-if="report.payments.length === 0" class="x-empty">데이터가 없습니다.</div>
        <ul v-else class="space-y-2.5">
          <li v-for="p in report.payments" :key="p.name" class="text-sm">
            <div class="flex justify-between"><span class="font-bold text-slate-800">{{ p.name }}</span><span class="tabular-nums">{{ won(p.amount) }} <span class="text-xs text-slate-400">{{ (p.share * 100).toFixed(1) }}%</span></span></div>
            <div class="h-1.5 rounded-full bg-slate-100 mt-1 overflow-hidden"><div class="h-full bg-teal-500 rounded-full" :style="{ width: p.share * 100 + '%' }"></div></div>
          </li>
        </ul>
      </section>
      <section class="card print-page">
        <h3 class="font-bold text-slate-900 mb-3">가장 큰 지출 5건</h3>
        <div v-if="report.topTx.length === 0" class="x-empty">데이터가 없습니다.</div>
        <ol v-else class="divide-y divide-slate-100">
          <li
            v-for="(t, i) in report.topTx" :key="i" v-bind="TX_ROW_ATTRS" class="x-tx-row py-2.5 flex items-center gap-3 text-sm"
            @click="onTxRow($event, t.id)" @keydown.enter.self="onTxRow($event, t.id)"
          >
            <span class="w-5 text-slate-400 font-bold">{{ i + 1 }}</span>
            <div class="flex-1 min-w-0"><div class="font-bold text-slate-800 truncate">{{ t.description }}</div><div class="text-xs text-slate-500">{{ t.date.getMonth() + 1 }}/{{ t.date.getDate() }} · {{ t.category }} · {{ t.paymentMethod }}<template v-if="uploaderName(t.memberId)"> · {{ uploaderName(t.memberId) }}</template></div></div>
            <span class="font-extrabold tabular-nums">{{ won(t.amount) }}</span>
          </li>
        </ol>
      </section>
    </div>

    <!-- 카드 소득공제 (근로소득자가 있을 때) -->
    <section v-if="deduction.length" class="card print-page">
      <div class="flex items-center justify-between flex-wrap gap-2 mb-3">
        <h3 class="font-bold text-slate-900">카드 소득공제 <span class="text-xs font-medium text-slate-400">· {{ cur.y }}년 {{ cur.m }}월까지 누계</span></h3>
        <NuxtLink to="/cards?tab=deduction" class="text-sm font-bold text-brand-600 no-print">소득공제 자세히</NuxtLink>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div v-for="d in deduction" :key="d.id" class="rounded-lg border border-slate-200 p-3">
          <div class="flex items-center justify-between gap-2">
            <span class="font-semibold text-slate-800">{{ d.name }}</span>
            <span class="x-chip">{{ d.status }}</span>
          </div>
          <template v-if="d.r.status !== 'noSalary'">
            <div class="mt-2 flex justify-between text-xs text-slate-500"><span>공제 대상 사용액</span><span class="tabular-nums">{{ man(d.r.totalUsage) }} / 공제 기준금액 {{ man(d.r.threshold) }}</span></div>
            <div class="mt-1 h-1.5 rounded-full bg-slate-100 overflow-hidden" role="img" :aria-label="`공제 기준금액 대비 ${Math.min(100, Math.round(d.r.totalUsage / Math.max(1, d.r.threshold) * 100))}%`">
              <div class="h-full rounded-full bg-slate-700" :style="{ width: Math.min(100, d.r.totalUsage / Math.max(1, d.r.threshold) * 100) + '%' }"></div>
            </div>
            <div class="mt-2 grid grid-cols-2 gap-2 text-center text-sm">
              <div><div class="x-kpi-label">지금까지 공제</div><div class="font-extrabold tabular-nums text-blue-700">{{ won(d.r.deduction) }}</div></div>
              <div><div class="x-kpi-label">{{ d.projected !== null ? '연말 예상 공제' : '예상 절세액' }}</div><div class="font-extrabold tabular-nums" :class="d.projected !== null ? 'text-blue-700' : 'text-emerald-700'">{{ won(d.projected ?? d.saving) }}</div></div>
            </div>
          </template>
          <p v-else class="mt-2 text-xs text-slate-500">가족 페이지에서 총급여를 입력하면 계산합니다. <NuxtLink to="/family#tax" class="text-brand-600 font-bold no-print">입력하기</NuxtLink></p>
        </div>
      </div>
      <p class="mt-2 text-[11px] text-slate-400">카드 명의자 기준으로 근로자에게 합산한 추정치입니다. 실제 공제는 국세청 간소화 자료와 다른 공제에 따라 달라집니다.</p>
    </section>

    <!-- 다음 달 전망 -->
    <section class="card print-page">
      <div class="flex items-center justify-between flex-wrap gap-2 mb-3">
        <h3 class="font-bold text-slate-900">{{ outlook.label }} 예정 지출 <span class="text-xs font-medium text-slate-400">· 대출 상환·적금 납입·계약 결제·정기 거래</span></h3>
        <NuxtLink to="/calendar" class="text-sm font-bold text-brand-600 no-print">캘린더에서 보기</NuxtLink>
      </div>
      <div v-if="outlook.total === 0" class="x-empty">예정된 고정 지출이 없습니다. (대출 상환일·적금·계약·정기 거래를 등록하면 여기에 모입니다)</div>
      <template v-else>
        <div class="text-2xl font-extrabold tabular-nums text-slate-900">{{ won(outlook.total) }}</div>
        <div class="flex flex-wrap gap-2 mt-3">
          <span v-for="g in outlook.groups" :key="g.type" class="x-chip" :style="{ color: g.color }">{{ g.label }} {{ won(g.amount) }}</span>
        </div>
        <ul class="mt-3 divide-y divide-slate-100 text-sm">
          <li v-for="(e, i) in outlook.top" :key="i" class="py-2 flex justify-between gap-3"><span class="text-slate-700 truncate">{{ e.date.slice(5).replace('-', '/') }} · {{ e.title }} <span class="text-xs text-slate-400">{{ e.sub }}</span></span><b class="tabular-nums">{{ won(e.amount ?? 0) }}</b></li>
        </ul>
      </template>
    </section>

    <!-- 메모 · 마감 -->
    <section class="card no-print">
      <h3 class="font-bold text-slate-900 mb-1">이달의 메모</h3>
      <p class="text-xs text-slate-500 mb-3">다음 달에 바꿀 점이나 특이사항을 적어 두세요. 마감하면 완료 표시가 붙습니다 (거래 수정은 마감 후에도 가능합니다).</p>
      <textarea v-model="memoText" rows="3" class="x-input" placeholder="예: 외식비를 줄이기 위해 주 2회 도시락, 연말 보너스는 비상금으로"></textarea>
      <div class="flex items-center gap-2 mt-3">
        <button type="button" class="x-btn" @click="onSaveMemo(false)">메모 저장</button>
        <button v-if="!closedAt" type="button" class="x-btn-primary" @click="onSaveMemo(true)">이 달 마감하기</button>
        <template v-else>
          <span class="text-sm text-emerald-700 font-bold">{{ closedAt.slice(0, 10) }} 마감</span>
          <button type="button" class="x-btn-sm" @click="reopen(ym)">마감 해제</button>
        </template>
      </div>
    </section>
    <section v-if="memoText.trim()" class="card hidden print:block"><h3 class="font-bold mb-1">메모</h3><p class="whitespace-pre-line text-sm">{{ memoText }}</p></section>
  </div>
</template>
