<script setup lang="ts">
// 정기 거래 — 월세·구독료·통신비·대출 상환처럼 반복되는 수입/지출을 규칙으로 등록하면
// 앱을 열 때 날짜가 된 건을 수입/지출 관리에 자동으로 입력한다.
import { computed, reactive, ref } from 'vue'
import { useRecurring } from '~/composables/useRecurring'
import { useIncomeExpense } from '~/composables/useIncomeExpense'
import { useTaxonomies } from '~/composables/useTaxonomies'
import { useContracts } from '~/composables/useContracts'
import { useLoans } from '~/composables/useLoans'
import { formatGrouped } from '~/utils/format'
import { CYCLE_LABEL, WEEKDAY_LABEL, describeRule, nextOccurrence, parse, type RecurringCycle, type RecurringRule } from '~/utils/recurring'
import { todayYmd } from '~/utils/format'
import { withBackupHint } from '~/utils/backupHint'

useHead({ title: '정기 거래 · 가계부' })

const { rules, addRule, updateRule, removeRule, runDue, pendingCount, monthlyOut, monthlyIn } = useRecurring()
const { incomeCategoryOptions, expenseCategoryOptions, PAYMENT_METHODS } = useIncomeExpense()
const tax = useTaxonomies()
const { contracts } = useContracts()
const { realLoans } = useLoans()

const fmt = (n: number) => formatGrouped(n, true)
const paymentOptions = computed(() => {
  const names = tax.visiblePaymentNames.value
  return names.length > 0 ? names : PAYMENT_METHODS
})

const toast = ref<{ kind: 'ok' | 'err'; text: string } | null>(null)
let tt: ReturnType<typeof setTimeout> | undefined
function notify(kind: 'ok' | 'err', text: string) {
  toast.value = { kind, text }
  if (tt) clearTimeout(tt)
  tt = setTimeout(() => (toast.value = null), 3600)
}

// ── 폼 ──
interface Draft {
  title: string; kind: '수입' | '지출'; category: string; amount: number | null; paymentMethod: string
  cycle: RecurringCycle; day: number; startDate: string; endDate: string
  enabled: boolean; auto: boolean; note: string; backfill: boolean; origin?: string
}
const blank = (): Draft => ({
  title: '', kind: '지출', category: '', amount: null, paymentMethod: '계좌이체',
  cycle: 'month', day: new Date().getDate(), startDate: todayYmd(), endDate: '',
  enabled: true, auto: true, note: '', backfill: false
})
const draft = reactive<Draft>(blank())
const editingId = ref<string | null>(null)
const isOpen = ref(false)
const categoryOptions = computed(() => (draft.kind === '수입' ? incomeCategoryOptions.value : expenseCategoryOptions.value))

function openAdd(prefill?: Partial<Draft>) {
  editingId.value = null
  Object.assign(draft, blank(), prefill)
  if (!draft.category) draft.category = categoryOptions.value[0] ?? ''
  isOpen.value = true
}
function startEdit(r: RecurringRule) {
  editingId.value = r.id
  Object.assign(draft, {
    title: r.title, kind: r.kind, category: r.category, amount: r.amount, paymentMethod: r.paymentMethod,
    cycle: r.cycle, day: r.day, startDate: r.startDate, endDate: r.endDate, enabled: r.enabled, auto: r.auto, note: r.note, backfill: false, origin: r.origin
  })
  isOpen.value = true
}
function onKind() { if (!categoryOptions.value.includes(draft.category)) draft.category = categoryOptions.value[0] ?? '' }
function onStart() {
  // 시작일을 고르면 일(day)을 그 날짜에 맞춰 준다 (월·분기·연 주기)
  const p = parse(draft.startDate)
  if (!p) return
  if (draft.cycle === 'week') draft.day = new Date(p.y, p.m - 1, p.d).getDay()
  else draft.day = p.d
}
function onCycle() {
  if (draft.cycle === 'week') draft.day = draft.day > 6 ? new Date().getDay() : draft.day
  else if (draft.day < 1) draft.day = 1
}
function submit() {
  const base = {
    title: draft.title, kind: draft.kind, category: draft.category, amount: Number(draft.amount) || 0, paymentMethod: draft.paymentMethod,
    cycle: draft.cycle, day: draft.cycle === 'week' ? Math.min(6, Math.max(0, draft.day)) : Math.min(31, Math.max(1, draft.day)),
    startDate: draft.startDate, endDate: draft.endDate, enabled: draft.enabled, auto: draft.auto, note: draft.note, origin: draft.origin
  }
  const r = editingId.value ? updateRule(editingId.value, base) : addRule({ ...base, backfill: draft.backfill })
  if (!r.ok) { notify('err', r.error ?? '저장하지 못했습니다'); return }
  isOpen.value = false
  notify('ok', withBackupHint(editingId.value ? '정기 거래를 수정했습니다' : '정기 거래를 추가했습니다'))
  // 과거분 포함으로 만들었다면 바로 입력해 준다
  if (!editingId.value && draft.backfill) onRunAll()
}
function onRemove(r: RecurringRule) {
  if (!window.confirm(`'${r.title}' 규칙을 삭제할까요?\n이미 입력된 거래는 그대로 남습니다.`)) return
  removeRule(r.id)
  notify('ok', withBackupHint('규칙을 삭제했습니다'))
}
function onRunAll() {
  const r = runDue()
  notify(r.created > 0 ? 'ok' : 'err', r.created > 0 ? withBackupHint(`${r.created}건을 수입/지출에 입력했습니다`) : '지금 입력할 거래가 없습니다')
}
function onRunOne(r: RecurringRule) {
  const res = runDue({ ruleId: r.id })
  notify(res.created > 0 ? 'ok' : 'err', res.created > 0 ? withBackupHint(`${r.title}: ${res.created}건 입력했습니다`) : '지금 입력할 거래가 없습니다')
}

// ── 가져오기 제안: 계약·대출에서 ──
const CYCLE_OF: Record<string, RecurringCycle | undefined> = { '월': 'month', '분기': 'quarter', '연': 'year' }
const taken = computed(() => new Set(rules.value.map((r) => r.origin).filter(Boolean)))
const suggestions = computed(() => {
  const out: { key: string; label: string; sub: string; prefill: Partial<Draft> }[] = []
  for (const c of contracts.value) {
    const cycle = CYCLE_OF[c.cycle]
    if (c.terminated || !cycle || !c.amount || c.amount <= 0 || taken.value.has(`contract:${c.id}`)) continue
    if (c.endDate && c.endDate < todayYmd() && !c.autoRenew) continue
    const p = parse(c.startDate)
    out.push({
      key: `contract:${c.id}`, label: c.title, sub: `계약 · ${c.cycle} ${fmt(c.amount)}원`,
      prefill: { title: c.title, amount: c.amount, cycle, day: p?.d ?? 1, startDate: c.startDate || todayYmd(), endDate: c.autoRenew ? '' : c.endDate, origin: `contract:${c.id}`, note: c.counterparty }
    })
  }
  for (const l of realLoans.value) {
    if (l.status === '만기' || !(l.monthlyPayment > 0) || taken.value.has(`loan:${l.id}`)) continue
    const day = (l as { payDay?: number | null }).payDay || parse(l.maturityDate)?.d || 1
    out.push({
      key: `loan:${l.id}`, label: `${l.institution} ${l.product}`.trim(), sub: `대출 · 월 ${fmt(l.monthlyPayment)}원`,
      prefill: { title: `${l.institution} ${l.product} 상환`.trim(), amount: l.monthlyPayment, cycle: 'month', day, endDate: l.maturityDate, origin: `loan:${l.id}`, category: expenseCategoryOptions.value.find((c) => /이자|대출/.test(c)) ?? undefined }
    })
  }
  return out
})
const dayHint = computed(() => (draft.cycle === 'week' ? '' : draft.day >= 29 ? '짧은 달은 말일로 당겨서 입력됩니다' : ''))
</script>

<template>
  <div class="page-shell section-gap">
    <transition name="toast-drop">
      <div v-if="toast" :class="['x-toast', toast.kind === 'ok' ? 'x-toast-ok' : 'x-toast-err']">{{ toast.text }}</div>
    </transition>

    <div class="flex items-end justify-between flex-wrap gap-3">
      <div>
        <div class="text-xs text-slate-500">수입/지출 › 정기 거래</div>
        <h1 class="text-2xl font-extrabold text-slate-900 tracking-tight">정기 거래</h1>
        <p class="text-sm text-slate-500 mt-0.5">반복되는 거래를 규칙으로 등록하면 날짜가 될 때 수입/지출 관리에 자동으로 입력됩니다.</p>
      </div>
      <div class="flex items-center gap-2">
        <button type="button" class="x-btn" :disabled="pendingCount === 0" @click="onRunAll">지금 생성 ({{ pendingCount }}건)</button>
        <button type="button" class="x-btn-primary" @click="openAdd()">+ 규칙 추가</button>
      </div>
    </div>

    <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <div class="x-kpi"><div class="x-kpi-label">등록된 규칙</div><div class="x-kpi-num">{{ rules.length }}<span class="text-xs font-bold ml-0.5">개</span></div></div>
      <div class="x-kpi"><div class="x-kpi-label">월 환산 정기 지출</div><div class="x-kpi-num text-rose-700">{{ fmt(monthlyOut) }}<span class="text-xs font-bold ml-0.5">원</span></div></div>
      <div class="x-kpi"><div class="x-kpi-label">월 환산 정기 수입</div><div class="x-kpi-num text-blue-700">{{ fmt(monthlyIn) }}<span class="text-xs font-bold ml-0.5">원</span></div></div>
      <div class="x-kpi"><div class="x-kpi-label">입력 대기</div><div class="x-kpi-num" :class="pendingCount ? 'text-amber-600' : ''">{{ pendingCount }}<span class="text-xs font-bold ml-0.5">건</span></div></div>
    </div>

    <!-- 폼 -->
    <form v-if="isOpen" class="x-panel" @submit.prevent="submit">
      <div class="flex items-center justify-between mb-3">
        <b class="text-sm text-slate-900">{{ editingId ? '정기 거래 수정' : '새 정기 거래' }}</b>
        <button type="button" class="text-xs text-slate-500 hover:text-slate-800" @click="isOpen = false">닫기 ✕</button>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-3">
        <label class="x-field lg:col-span-2"><span class="x-label">이름</span><input v-model="draft.title" type="text" class="x-input" placeholder="예: 월세, 넷플릭스, 통신비" /></label>
        <div class="x-field">
          <span class="x-label">구분</span>
          <div class="x-seg self-start">
            <button type="button" :class="{ on: draft.kind === '지출' }" @click="draft.kind = '지출'; onKind()">지출</button>
            <button type="button" :class="{ on: draft.kind === '수입' }" @click="draft.kind = '수입'; onKind()">수입</button>
          </div>
        </div>
        <label class="x-field"><span class="x-label">카테고리</span>
          <select v-model="draft.category" class="x-input"><option v-for="c in categoryOptions" :key="c" :value="c">{{ c }}</option></select>
        </label>
        <div class="x-field">
          <span class="x-label">금액</span>
          <div class="relative"><CommaInput v-model="draft.amount" nullable placeholder="0" class="x-input text-right tabular-nums !pr-9" /><i class="absolute right-3 top-0 h-10 flex items-center text-xs not-italic text-slate-400 pointer-events-none">원</i></div>
          <KoAmount :value="draft.amount" />
        </div>
        <label class="x-field"><span class="x-label">결제수단</span>
          <select v-model="draft.paymentMethod" class="x-input"><option v-for="p in paymentOptions" :key="p" :value="p">{{ p }}</option></select>
        </label>
        <label class="x-field"><span class="x-label">반복 주기</span>
          <select v-model="draft.cycle" class="x-input" @change="onCycle"><option v-for="(l, k) in CYCLE_LABEL" :key="k" :value="k">{{ l }}</option></select>
        </label>
        <label class="x-field"><span class="x-label">{{ draft.cycle === 'week' ? '요일' : '일' }}</span>
          <select v-if="draft.cycle === 'week'" v-model.number="draft.day" class="x-input"><option v-for="(w, i) in WEEKDAY_LABEL" :key="i" :value="i">{{ w }}요일</option></select>
          <input v-else v-model.number="draft.day" type="number" min="1" max="31" class="x-input text-right tabular-nums" />
          <span v-if="dayHint" class="text-[11px] text-slate-400">{{ dayHint }}</span>
        </label>
        <label class="x-field"><span class="x-label">시작일</span><input v-model="draft.startDate" type="date" class="x-input" @change="onStart" /></label>
        <label class="x-field"><span class="x-label">종료일 (선택)</span><input v-model="draft.endDate" type="date" class="x-input" /></label>
        <label class="x-field lg:col-span-2"><span class="x-label">메모 (선택)</span><input v-model="draft.note" type="text" class="x-input" /></label>
      </div>
      <div class="flex flex-wrap items-center gap-x-6 gap-y-2 mt-4 text-sm text-slate-700">
        <label class="inline-flex items-center gap-2"><input v-model="draft.enabled" type="checkbox" class="rounded border-slate-300 text-brand-600" /> 사용</label>
        <label class="inline-flex items-center gap-2"><input v-model="draft.auto" type="checkbox" class="rounded border-slate-300 text-brand-600" /> 앱을 열 때 자동 입력</label>
        <label v-if="!editingId" class="inline-flex items-center gap-2" title="시작일이 과거일 때 지금까지 도래한 날짜(최근 36건까지)도 한꺼번에 입력합니다"><input v-model="draft.backfill" type="checkbox" class="rounded border-slate-300 text-brand-600" /> 시작일부터 지금까지 지난 분도 입력</label>
      </div>
      <div class="flex justify-end gap-2 mt-4">
        <button type="button" class="x-btn" @click="isOpen = false">취소</button>
        <button type="submit" class="x-btn-primary">{{ editingId ? '저장' : '추가' }}</button>
      </div>
    </form>

    <!-- 제안 -->
    <section v-if="suggestions.length > 0" class="card">
      <h3 class="font-bold text-slate-900">등록되어 있는 계약·대출에서 가져오기</h3>
      <p class="text-xs text-slate-500 mt-0.5 mb-3">클릭하면 금액·주기가 채워진 폼이 열립니다. 카테고리와 결제수단만 확인하세요.</p>
      <div class="flex flex-wrap gap-2">
        <button v-for="s in suggestions" :key="s.key" type="button" class="x-btn-sm !min-h-[38px] !px-3" @click="openAdd(s.prefill)">
          <span class="font-bold text-slate-800">{{ s.label }}</span><span class="ml-2 text-slate-400 font-medium">{{ s.sub }}</span>
        </button>
      </div>
    </section>

    <!-- 규칙 목록 -->
    <section class="card">
      <h3 class="font-bold text-slate-900 mb-3">규칙 목록</h3>
      <div v-if="rules.length === 0" class="x-empty">등록된 정기 거래가 없습니다.<br /><button type="button" class="x-btn-primary mt-3" @click="openAdd()">+ 규칙 추가</button></div>
      <div v-else class="overflow-x-auto rounded-xl border border-slate-200">
        <table class="w-full text-sm tabular-nums min-w-[52rem]">
          <thead class="bg-slate-50"><tr class="text-left">
            <th class="x-th">이름</th><th class="x-th">주기</th><th class="x-th text-right">금액</th><th class="x-th">카테고리 · 결제수단</th><th class="x-th">다음 입력일</th><th class="x-th text-center">상태</th><th class="x-th w-44"></th>
          </tr></thead>
          <tbody>
            <tr v-for="r in rules" :key="r.id" class="border-t border-slate-100" :class="r.enabled ? '' : 'opacity-50'">
              <td class="x-td"><div class="font-bold text-slate-900">{{ r.title }}</div><div v-if="r.note" class="text-xs text-slate-500">{{ r.note }}</div></td>
              <td class="x-td whitespace-nowrap">{{ describeRule(r) }}<div v-if="r.endDate" class="text-[11px] text-slate-400">~ {{ r.endDate }}</div></td>
              <td class="x-td text-right font-extrabold" :class="r.kind === '수입' ? 'text-blue-700' : 'text-slate-900'">{{ r.kind === '수입' ? '+' : '-' }}{{ fmt(r.amount) }}원</td>
              <td class="x-td"><span class="x-chip">{{ r.category }}</span><span class="text-xs text-slate-500 ml-1.5">{{ r.paymentMethod }}</span></td>
              <td class="x-td whitespace-nowrap">{{ nextOccurrence(r) ?? '–' }}</td>
              <td class="x-td text-center">
                <label class="inline-flex items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" :checked="r.enabled" class="rounded border-slate-300 text-brand-600" @change="updateRule(r.id, { enabled: ($event.target as HTMLInputElement).checked })" />사용</label>
                <div class="text-[11px] mt-0.5" :class="r.auto ? 'text-emerald-600' : 'text-slate-400'">{{ r.auto ? '자동 입력' : '수동' }}</div>
              </td>
              <td class="x-td text-right whitespace-nowrap">
                <button type="button" class="x-btn-sm" title="도래한 날짜를 지금 입력" @click="onRunOne(r)">생성</button>
                <button type="button" class="x-btn-sm ml-1" @click="startEdit(r)">수정</button>
                <button type="button" class="x-btn-sm x-btn-danger ml-1" @click="onRemove(r)">삭제</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="text-xs text-slate-500 mt-3 leading-relaxed">
        입력된 거래는 수입/지출 관리에 일반 거래처럼 들어가고 대시보드로 미러링됩니다. 같은 날짜가 두 번 입력되지 않으며, 입력된 거래를 지워도 다시 만들어지지 않습니다.
        월 29~31일 규칙은 짧은 달에 말일로 입력됩니다.
      </p>
    </section>
  </div>
</template>
