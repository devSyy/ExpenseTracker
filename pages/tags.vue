<script setup lang="ts">
// 태그 — 카테고리와 별개로 거래를 묶어 본다 (여행 총비용, 경조사, 이사 비용 …).
import { computed, ref } from 'vue'
import { useExpenses, flowKind, isExcluded } from '~/composables/useExpenses'
import { useFamily } from '~/composables/useFamily'
import { useTxMeta, metaKey } from '~/composables/useTxMeta'
import { formatGrouped, formatDate } from '~/utils/format'
import { withBackupHint } from '~/utils/backupHint'
import { onTxRow, TX_ROW_ATTRS } from '~/composables/useOpenTx'
import type { Transaction } from '~/utils/types'

useHead({ title: '태그 · 가계부' })

const { transactions, updateTransaction } = useExpenses()
const fam = useFamily()
const meta = useTxMeta()
const fmt = (n: number) => formatGrouped(n, true)

const toast = ref<{ kind: 'ok' | 'err'; text: string } | null>(null)
let tt: ReturnType<typeof setTimeout> | undefined
function notify(kind: 'ok' | 'err', text: string) {
  toast.value = { kind, text }
  if (tt) clearTimeout(tt)
  tt = setTimeout(() => (toast.value = null), 3200)
}

interface Row { tx: Transaction; key: string; kind: '수입' | '지출' | null; counted: boolean }
const rows = computed<Row[]>(() =>
  transactions.value
    .filter((t) => fam.isMemberActive(t.memberId))
    .map((t) => {
      const k = flowKind(t)
      const kind = k === '수입' ? '수입' : k === '지출' ? '지출' : null
      return { tx: t, key: metaKey(t.id), kind, counted: kind === '수입' || (kind === '지출' && !isExcluded(t)) }
    })
)
const keyed = computed(() => new Map(rows.value.map((r) => [r.key, r])))

const summary = computed(() => {
  const by = new Map<string, { name: string; count: number; expense: number; income: number; first: Date | null; last: Date | null }>()
  for (const [k, list] of Object.entries(meta.tags.value)) {
    const r = keyed.value.get(k)
    if (!r) continue
    for (const name of list) {
      const s = by.get(name) ?? { name, count: 0, expense: 0, income: 0, first: null, last: null }
      s.count++
      if (r.counted) { if (r.kind === '수입') s.income += r.tx.amount; else s.expense += r.tx.amount }
      if (!s.first || r.tx.date < s.first) s.first = r.tx.date
      if (!s.last || r.tx.date > s.last) s.last = r.tx.date
      by.set(name, s)
    }
  }
  return [...by.values()].sort((a, b) => b.expense - a.expense || b.count - a.count)
})

const active = ref<string>('')
const activeRows = computed(() => {
  if (!active.value) return []
  const out: Row[] = []
  for (const [k, list] of Object.entries(meta.tags.value)) {
    if (list.includes(active.value)) { const r = keyed.value.get(k); if (r) out.push(r) }
  }
  return out.sort((a, b) => b.tx.date.getTime() - a.tx.date.getTime())
})
const activeSummary = computed(() => summary.value.find((s) => s.name === active.value))
const catBreakdown = computed(() => {
  const m = new Map<string, number>()
  for (const r of activeRows.value) if (r.counted && r.kind === '지출') m.set(r.tx.category, (m.get(r.tx.category) ?? 0) + r.tx.amount)
  return [...m.entries()].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount)
})

// 상세 서랍
const drawerOpen = ref(false)
const target = ref<Transaction | null>(null)
function openDrawer(t: Transaction) { target.value = t; drawerOpen.value = true }
function saveNote(v: string) {
  if (target.value && updateTransaction(target.value.id, { note: v || undefined })) {
    target.value = { ...target.value, note: v || undefined }
    notify('ok', withBackupHint('메모를 저장했습니다 (거래내역의 저장 필요)'))
  }
}

// 태그 관리
const renameFrom = ref('')
const renameTo = ref('')
function startRename(name: string) { renameFrom.value = name; renameTo.value = name }
function doRename() {
  const n = meta.renameTag(renameFrom.value, renameTo.value)
  if (active.value === renameFrom.value) active.value = renameTo.value.replace(/^#+/, '').trim()
  renameFrom.value = ''
  notify(n > 0 ? 'ok' : 'err', n > 0 ? `${n}건의 태그 이름을 바꿨습니다` : '바꿀 내용이 없습니다')
}
function doDelete(name: string) {
  if (!window.confirm(`'#${name}' 태그를 모든 거래에서 제거할까요?\n거래 자체는 그대로 남습니다.`)) return
  const n = meta.deleteTag(name)
  if (active.value === name) active.value = ''
  notify('ok', `${n}건에서 태그를 제거했습니다`)
}
const orphanCount = computed(() => {
  const valid = keyed.value
  return Object.keys(meta.tags.value).filter((k) => !valid.has(k)).length
})
function doPrune() {
  const n = meta.pruneOrphans(new Set(keyed.value.keys()))
  notify('ok', `${n}건의 연결 끊긴 태그를 정리했습니다`)
}
</script>

<template>
  <div class="page-shell section-gap">
    <transition name="toast-drop"><div v-if="toast" :class="['x-toast', toast.kind === 'ok' ? 'x-toast-ok' : 'x-toast-err']">{{ toast.text }}</div></transition>

    <div class="flex items-end justify-between flex-wrap gap-3">
      <div>
        <div class="text-xs text-slate-500">수입/지출 › 태그</div>
        <h1 class="text-2xl font-extrabold text-slate-900 tracking-tight">태그</h1>
        <p class="text-sm text-slate-500 mt-0.5">거래내역과 수입/지출의 <b>🏷 버튼</b>으로 태그를 붙이면 여기서 태그별 합계를 봅니다. 분류 규칙에 태그를 넣으면 자동으로 붙습니다.</p>
      </div>
      <div class="flex items-center gap-3 text-sm text-slate-500">
        <button v-if="orphanCount > 0" type="button" class="x-btn-sm" @click="doPrune">연결 끊긴 {{ orphanCount }}건 정리</button>
      </div>
    </div>

    <div v-if="summary.length === 0" class="card x-empty">아직 태그가 붙은 거래가 없습니다.<br />거래내역 표의 거래 옆 🏷 버튼을 눌러 태그를 붙여 보세요.</div>

    <div v-else class="grid grid-cols-1 lg:grid-cols-[22rem_1fr] gap-4">
      <section class="card !p-3">
        <ul class="divide-y divide-slate-100">
          <li v-for="s in summary" :key="s.name">
            <button type="button" class="w-full text-left px-2 py-2.5 rounded-lg hover:bg-slate-50 flex items-center gap-2" :class="active === s.name ? '!bg-brand-50' : ''" @click="active = s.name">
              <span class="font-bold text-brand-700">#{{ s.name }}</span>
              <span class="text-xs text-slate-400">{{ s.count }}건</span>
              <span class="ml-auto text-sm font-extrabold tabular-nums text-slate-900">{{ fmt(s.expense) }}원</span>
            </button>
          </li>
        </ul>
      </section>

      <section class="card">
        <div v-if="!active || !activeSummary" class="x-empty">왼쪽에서 태그를 선택하세요.</div>
        <template v-else>
          <div class="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <h3 class="text-lg font-extrabold text-brand-700">#{{ active }}</h3>
              <p class="text-xs text-slate-500">{{ activeSummary.first ? formatDate(activeSummary.first) : '' }} ~ {{ activeSummary.last ? formatDate(activeSummary.last) : '' }} · {{ activeSummary.count }}건</p>
            </div>
            <div v-if="renameFrom === active" class="flex gap-1.5"><input v-model="renameTo" type="text" class="x-input !w-40 !h-9" @keydown.enter="doRename" /><button type="button" class="x-btn-sm" @click="doRename">변경</button><button type="button" class="x-btn-sm" @click="renameFrom = ''">취소</button></div>
            <div v-else class="flex gap-1.5"><button type="button" class="x-btn-sm" @click="startRename(active)">이름 변경</button><button type="button" class="x-btn-sm x-btn-danger" @click="doDelete(active)">태그 삭제</button></div>
          </div>
          <div class="grid grid-cols-2 gap-3 mt-3">
            <div class="x-kpi !bg-slate-50"><div class="x-kpi-label">총 지출</div><div class="x-kpi-num text-rose-700">{{ fmt(activeSummary.expense) }}<span class="text-xs font-bold ml-0.5">원</span></div></div>
            <div class="x-kpi !bg-slate-50"><div class="x-kpi-label">총 수입</div><div class="x-kpi-num text-blue-700">{{ fmt(activeSummary.income) }}<span class="text-xs font-bold ml-0.5">원</span></div></div>
          </div>
          <div v-if="catBreakdown.length" class="flex flex-wrap gap-1.5 mt-3"><span v-for="c in catBreakdown" :key="c.name" class="x-chip">{{ c.name }} {{ fmt(c.amount) }}원</span></div>

          <div class="overflow-x-auto mt-4 rounded-xl border border-slate-200">
            <table class="w-full text-sm tabular-nums min-w-[34rem]">
              <thead class="bg-slate-50"><tr class="text-left"><th class="x-th">날짜</th><th class="x-th">내용</th><th class="x-th">카테고리</th><th class="x-th text-right">금액</th><th class="x-th w-12"></th></tr></thead>
              <tbody>
                <tr
                  v-for="r in activeRows" :key="r.tx.id" v-bind="TX_ROW_ATTRS" class="x-tx-row border-t border-slate-100" :class="r.counted ? '' : 'opacity-50'"
                  @click="onTxRow($event, r.tx.id)" @keydown.enter.self="onTxRow($event, r.tx.id)"
                >
                  <td class="x-td whitespace-nowrap text-slate-600">{{ formatDate(r.tx.date) }}</td>
                  <td class="x-td font-medium text-slate-800">{{ r.tx.description }}<span v-if="!r.counted" class="x-chip ml-1.5">제외</span></td>
                  <td class="x-td"><span class="x-chip">{{ r.tx.category }}</span></td>
                  <td class="x-td text-right font-bold" :class="r.kind === '수입' ? 'text-blue-700' : ''">{{ r.kind === '수입' ? '+' : '' }}{{ fmt(r.tx.amount) }}원</td>
                  <td class="x-td text-center"><TxMetaButton :id="r.tx.id" @open="openDrawer(r.tx)" /></td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
      </section>
    </div>

    <TxDetailDrawer v-if="target" v-model="drawerOpen" :tx-id="target.id" :title="target.description" :subtitle="`${formatDate(target.date)} · ${target.category} · ${fmt(target.amount)}원`" :note="target.note" note-editable note-saved-message="메모를 반영했습니다 (거래내역에서 저장 필요)" @save-note="saveNote" />
  </div>
</template>
