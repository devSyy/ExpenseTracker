<script setup lang="ts">
// 만기·납부 캘린더 — 대출 상환·만기, 예금/적금 납입·만기, 계약 결제·종료·통보 기한, 기념일, 정기 거래를 한 달력에 모아 본다.
import { computed, ref } from 'vue'
import { useCalendarSources } from '~/composables/useCalendarSources'
import { EVENT_META, type EventType, type CalendarEvent } from '~/utils/calendarEvents'
import { todayYmd } from '~/utils/recurring'
import { formatGrouped } from '~/utils/format'

useHead({ title: '만기·납부 캘린더 · 가계부' })

const { eventsOf } = useCalendarSources()
const fmt = (n: number) => formatGrouped(n, true)

const now = new Date()
const year = ref(now.getFullYear())
const month = ref(now.getMonth() + 1)
const today = todayYmd()
const selected = ref<string>(today)

function shift(d: number) {
  const t = year.value * 12 + (month.value - 1) + d
  year.value = Math.floor(t / 12); month.value = (t % 12) + 1
  selected.value = ''
}
function goToday() { year.value = now.getFullYear(); month.value = now.getMonth() + 1; selected.value = today }

// 유형 필터 (그룹 단위)
const groups = [...new Set(Object.values(EVENT_META).map((m) => m.group))]
const groupColor = (g: string) => Object.values(EVENT_META).find((m) => m.group === g)!.color
const hiddenGroups = ref<Set<string>>(new Set())
function toggleGroup(g: string) {
  const s = new Set(hiddenGroups.value)
  s.has(g) ? s.delete(g) : s.add(g)
  hiddenGroups.value = s
}

const events = computed<CalendarEvent[]>(() => eventsOf(year.value, month.value).filter((e) => !hiddenGroups.value.has(EVENT_META[e.type].group)))
const byDate = computed(() => {
  const m = new Map<string, CalendarEvent[]>()
  for (const e of events.value) (m.get(e.date) ?? m.set(e.date, []).get(e.date)!).push(e)
  return m
})

// 달력 칸 (일요일 시작)
const cells = computed(() => {
  const first = new Date(year.value, month.value - 1, 1)
  const lead = first.getDay()
  const days = new Date(year.value, month.value, 0).getDate()
  const out: ({ date: string; day: number } | null)[] = []
  for (let i = 0; i < lead; i++) out.push(null)
  for (let d = 1; d <= days; d++) out.push({ date: `${year.value}-${String(month.value).padStart(2, '0')}-${String(d).padStart(2, '0')}`, day: d })
  while (out.length % 7 !== 0) out.push(null)
  return out
})

const outflowTotal = computed(() => events.value.filter((e) => e.outflow).reduce((s, e) => s + (e.amount ?? 0), 0))
const dayOutflow = (date: string) => (byDate.value.get(date) ?? []).filter((e) => e.outflow).reduce((s, e) => s + (e.amount ?? 0), 0)
const maxDayOut = computed(() => Math.max(1, ...cells.value.map((c) => (c ? dayOutflow(c.date) : 0))))
const selectedEvents = computed(() => (selected.value ? byDate.value.get(selected.value) ?? [] : []))
const critical = computed(() => events.value.filter((e) => ['loan-maturity', 'savings-maturity', 'contract-end', 'contract-notice'].includes(e.type)))

// 다가오는 30일 (월 이동과 무관)
const upcoming = computed(() => {
  const out: CalendarEvent[] = []
  const t = new Date()
  for (let i = 0; i < 2; i++) {
    const d = new Date(t.getFullYear(), t.getMonth() + i, 1)
    out.push(...eventsOf(d.getFullYear(), d.getMonth() + 1))
  }
  const end = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 30)
  const endYmd = `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, '0')}-${String(end.getDate()).padStart(2, '0')}`
  return out.filter((e) => e.date >= today && e.date <= endYmd && !hiddenGroups.value.has(EVENT_META[e.type].group))
})
function dday(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  const [ty, tm, td] = today.split('-').map(Number)
  const diff = Math.round((new Date(y, m - 1, d).getTime() - new Date(ty, tm - 1, td).getTime()) / 86_400_000)
  return diff === 0 ? 'D-DAY' : diff > 0 ? `D-${diff}` : `D+${-diff}`
}
function jumpTo(date: string) {
  const [y, m] = date.split('-').map(Number)
  year.value = y; month.value = m; selected.value = date
}
const WD = ['일', '월', '화', '수', '목', '금', '토']
</script>

<template>
  <div class="page-shell section-gap">
    <div class="flex items-end justify-between flex-wrap gap-3">
      <div>
        <div class="text-xs text-slate-500">일정 › 만기·납부 캘린더</div>
        <h1 class="text-2xl font-extrabold text-slate-900 tracking-tight">{{ year }}년 {{ month }}월</h1>
        <p class="text-sm text-slate-500 mt-0.5">이달 나갈 돈 <b class="text-slate-800 tabular-nums">{{ fmt(outflowTotal) }}원</b> · 만기/통보 일정 <b class="text-slate-800">{{ critical.length }}건</b></p>
      </div>
      <div class="flex items-center gap-2">
        <button type="button" class="x-btn" aria-label="이전 달" @click="shift(-1)">‹</button>
        <button type="button" class="x-btn" @click="goToday">오늘</button>
        <button type="button" class="x-btn" aria-label="다음 달" @click="shift(1)">›</button>
      </div>
    </div>

    <!-- 유형 필터 -->
    <div class="flex flex-wrap gap-2">
      <button v-for="g in groups" :key="g" type="button"
        class="inline-flex items-center gap-1.5 px-3 min-h-[32px] rounded-full border text-xs font-bold transition-colors"
        :class="hiddenGroups.has(g) ? 'bg-white text-slate-400 border-slate-200' : 'bg-white text-slate-700 border-slate-300'"
        :aria-pressed="!hiddenGroups.has(g)" @click="toggleGroup(g)">
        <span class="w-2.5 h-2.5 rounded-full" :style="{ background: hiddenGroups.has(g) ? '#cbd5e1' : groupColor(g) }"></span>{{ g }}
      </button>
    </div>

    <div class="grid grid-cols-1 xl:grid-cols-[1fr_22rem] gap-4">
      <!-- 달력 -->
      <section class="card !p-2 sm:!p-4">
        <div class="grid grid-cols-7 text-center text-xs font-bold pb-2">
          <div v-for="(w, i) in WD" :key="w" :class="i === 0 ? 'text-rose-500' : i === 6 ? 'text-blue-500' : 'text-slate-500'">{{ w }}</div>
        </div>
        <div class="grid grid-cols-7 gap-px bg-slate-200 rounded-lg overflow-hidden border border-slate-200">
          <template v-for="(c, i) in cells" :key="i">
            <div v-if="!c" class="bg-slate-50 min-h-[4.5rem] sm:min-h-[6rem]"></div>
            <button v-else type="button"
              class="bg-white min-h-[4.5rem] sm:min-h-[6rem] p-1 sm:p-1.5 text-left align-top flex flex-col gap-0.5 transition-colors hover:bg-brand-50/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 relative"
              :class="selected === c.date ? '!bg-brand-50 ring-2 ring-inset ring-brand-500' : ''"
              @click="selected = c.date">
              <span class="text-xs font-bold tabular-nums inline-flex items-center justify-center w-6 h-6 rounded-full"
                :class="c.date === today ? 'bg-brand-600 text-white' : (i % 7 === 0 ? 'text-rose-500' : i % 7 === 6 ? 'text-blue-500' : 'text-slate-700')">{{ c.day }}</span>
              <span v-for="e in (byDate.get(c.date) ?? []).slice(0, 3)" :key="e.type + e.title" class="hidden sm:block truncate text-[11px] leading-4 rounded px-1 font-medium"
                :style="{ background: EVENT_META[e.type].color + '1a', color: EVENT_META[e.type].color }">{{ e.title }}</span>
              <span v-if="(byDate.get(c.date) ?? []).length > 3" class="hidden sm:block text-[10px] text-slate-400 px-1">+{{ (byDate.get(c.date) ?? []).length - 3 }}건</span>
              <!-- 모바일: 점 -->
              <span class="sm:hidden flex flex-wrap gap-0.5 mt-auto">
                <i v-for="e in (byDate.get(c.date) ?? []).slice(0, 4)" :key="e.type + e.title" class="w-1.5 h-1.5 rounded-full" :style="{ background: EVENT_META[e.type].color }"></i>
              </span>
              <span v-if="dayOutflow(c.date) > 0" class="absolute left-0 right-0 bottom-0 h-1" :style="{ background: '#ea580c', opacity: 0.25 + 0.75 * (dayOutflow(c.date) / maxDayOut) }" :title="fmt(dayOutflow(c.date)) + '원 지출 예정'"></span>
            </button>
          </template>
        </div>
        <p class="text-[11px] text-slate-400 mt-2">칸 아래 주황 막대는 그날 나갈 돈의 상대적 크기입니다.</p>
      </section>

      <!-- 사이드: 선택한 날 + 다가오는 일정 -->
      <div class="space-y-4">
        <section class="card">
          <h3 class="font-bold text-slate-900 mb-2">{{ selected ? selected.slice(5).replace('-', '월 ') + '일' : '날짜를 선택하세요' }}
            <span v-if="selected" class="text-xs font-medium text-slate-400 ml-1">{{ dday(selected) }}</span></h3>
          <div v-if="selected && selectedEvents.length === 0" class="text-sm text-slate-500 py-3">일정이 없습니다.</div>
          <ul class="divide-y divide-slate-100">
            <li v-for="e in selectedEvents" :key="e.type + e.title" class="py-2.5 flex items-start gap-2.5">
              <span class="mt-1.5 w-2.5 h-2.5 rounded-full flex-none" :style="{ background: EVENT_META[e.type].color }"></span>
              <div class="flex-1 min-w-0">
                <div class="text-sm font-bold text-slate-900 truncate">{{ e.title }}</div>
                <div class="text-xs text-slate-500">{{ EVENT_META[e.type].label }}<template v-if="e.sub"> · {{ e.sub }}</template></div>
              </div>
              <b v-if="e.amount" class="text-sm tabular-nums" :class="e.type === 'recurring-in' ? 'text-blue-700' : 'text-slate-900'">{{ fmt(e.amount) }}원</b>
            </li>
          </ul>
        </section>

        <section class="card">
          <h3 class="font-bold text-slate-900 mb-2">앞으로 30일</h3>
          <div v-if="upcoming.length === 0" class="text-sm text-slate-500 py-3">예정된 일정이 없습니다.</div>
          <ul class="divide-y divide-slate-100 max-h-[28rem] overflow-y-auto">
            <li v-for="e in upcoming" :key="e.date + e.type + e.title" class="py-2 flex items-center gap-2.5 cursor-pointer" @click="jumpTo(e.date)">
              <span class="text-[11px] font-extrabold w-12 flex-none tabular-nums" :class="dday(e.date) === 'D-DAY' ? 'text-rose-600' : 'text-slate-500'">{{ dday(e.date) }}</span>
              <span class="w-2 h-2 rounded-full flex-none" :style="{ background: EVENT_META[e.type].color }"></span>
              <span class="flex-1 min-w-0 text-sm truncate"><span class="font-bold text-slate-800">{{ e.title }}</span> <span class="text-xs text-slate-400">{{ EVENT_META[e.type].label }}</span></span>
              <span v-if="e.amount" class="text-xs tabular-nums text-slate-600">{{ fmt(e.amount) }}원</span>
            </li>
          </ul>
        </section>
      </div>
    </div>

    <p class="text-xs text-slate-500 leading-relaxed">
      대출 상환일은 대출 내역의 '상환일'(없으면 만기일의 일자)을, 적금 납입일은 예금/적금의 납입일을 따릅니다. 계약 통보 기한은 종료일에서 통보 일수를 뺀 날입니다.
    </p>
  </div>
</template>
