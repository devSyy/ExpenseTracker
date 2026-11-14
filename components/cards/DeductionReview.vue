<script setup lang="ts">
// 카드 소득공제 — 공제 구분 점검 (설계 §4-5). 자동 판정이 틀릴 수 있는 거래를 확인·수정한다.
// 수동 지정은 deduction:state:v1.overrides에 거래 id로 저장 — 거래 레코드는 바꾸지 않는다.
//
// '확인 필요'·'공제 제외'는 기본으로 **판정 사유별 묶음**으로 보여 준다. 같은 사유(예: 키워드 ‘보험’)의 거래는
// 대부분 같은 결론이라 묶음 단위로 확인·지정하고, 예외만 펼쳐서 한 건씩 고친다.
import { computed, ref } from 'vue'
import { useCardDeduction, type DedRow } from '~/composables/useCardDeduction'
import { useFamily } from '~/composables/useFamily'
import type { DeductionBucket } from '~/utils/deductionRules'
import { formatGrouped } from '~/utils/format'
import { useTableSort } from '~/composables/useTableSort'
import { sortRows } from '~/utils/tableSort'

const emit = defineEmits<{ (e: 'notify', kind: 'ok' | 'err', text: string): void }>()
const d = useCardDeduction()
const fam = useFamily()

type Filter = 'review' | 'excluded' | 'override' | 'skipped' | 'all'
const filter = ref<Filter>('review')
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'review', label: '확인 필요' },
  { value: 'excluded', label: '공제 제외' },
  { value: 'override', label: '직접 지정' },
  { value: 'skipped', label: '계산 대상 아님' },
  { value: 'all', label: '전체' }
]
// 'none' = 카드·현금영수증 결제가 아님(카드로 잘못 잡힌 계좌이체 등). '공제 제외'는 카드 결제지만 법상 제외되는 것
const CHOICES: DeductionBucket[] = ['credit', 'debit', 'culture', 'market', 'transit', 'excluded', 'none']
const CHOICE_TEXT: Record<DeductionBucket, string> = {
  credit: '신용카드 15%', debit: '체크·현금 30%', culture: '문화체육 30%', market: '전통시장 40%', transit: '대중교통 40%',
  excluded: '공제 제외', none: '카드 결제 아님'
}

const overrides = computed(() => d.state.value.overrides)
const list = computed<DedRow[]>(() => {
  const rows = d.rows.value
  switch (filter.value) {
    case 'review': return d.reviewRows.value
    case 'excluded': return rows.filter((r) => r.cls?.bucket === 'excluded')
    case 'override': return rows.filter((r) => r.tx.id in overrides.value)
    case 'skipped': return rows.filter((r) => r.skipped)
    default: return rows
  }
})
const count = (f: Filter) => {
  const rows = d.rows.value
  if (f === 'review') return d.reviewRows.value.length
  if (f === 'excluded') return rows.filter((r) => r.cls?.bucket === 'excluded').length
  if (f === 'override') return rows.filter((r) => r.tx.id in overrides.value).length
  if (f === 'skipped') return rows.filter((r) => r.skipped).length
  return rows.length
}

const byDateDesc = (a: DedRow, b: DedRow) => +new Date(b.tx.date) - +new Date(a.tx.date)

// ── 묶음 보기 ──
const groupable = computed(() => filter.value === 'review' || filter.value === 'excluded' || filter.value === 'skipped')
const grouped = ref(true)
/** 묶음 정렬 — 건수 많은순(기본) / 금액 큰순 / 사유 가나다순 */
const groupSort = ref<'count' | 'amount' | 'reason'>('count')
interface Group { key: string; reason: string; bucket: DeductionBucket | null; rows: DedRow[]; total: number }
const groups = computed<Group[]>(() => {
  const map = new Map<string, Group>()
  for (const r of list.value) {
    const reason = r.skipped ?? r.cls?.reason ?? ''
    const key = `${r.cls?.bucket ?? 'skip'}|${reason}`
    if (!map.has(key)) map.set(key, { key, reason, bucket: r.cls?.bucket ?? null, rows: [], total: 0 })
    const g = map.get(key)!
    g.rows.push(r)
    g.total += Math.abs(Number(r.tx.amount) || 0)
  }
  for (const g of map.values()) g.rows.sort(byDateDesc)
  const arr = [...map.values()]
  switch (groupSort.value) {
    case 'amount': return sortRows(arr, (g) => g.total, 'desc', (a, b) => b.rows.length - a.rows.length)
    case 'reason': return sortRows(arr, (g) => g.reason, 'asc')
    default: return sortRows(arr, (g) => g.rows.length, 'desc', (a, b) => b.total - a.total)
  }
})
const open = ref<Set<string>>(new Set())
function toggle(key: string) {
  const next = new Set(open.value)
  if (next.has(key)) next.delete(key); else next.add(key)
  open.value = next
}
/** 묶음 안 거래 이름 미리보기 — 서로 다른 내용 3개까지 */
function preview(g: Group): string {
  const names = [...new Set(g.rows.map((r) => r.tx.description))]
  return names.slice(0, 3).join(', ') + (names.length > 3 ? ` 외 ${names.length - 3}곳` : '')
}

function onGroupConfirm(g: Group) {
  d.dismissReview(g.rows.map((r) => r.tx.id))
  emit('notify', 'ok', `${g.rows.length}건을 지금 판정(${g.bucket ? CHOICE_TEXT[g.bucket] : '—'})대로 확인했어요`)
}
// 가맹점 규칙으로 저장 — 켜 두면 고른 구분을 같은 거래 내용(가맹점)의 앞으로 올 거래에도 적용한다 (설계 §4-5, P2)
const MERCHANT_PREF = 'cards:deduction:merchantRule'
const asRule = ref<boolean>((() => { try { return localStorage.getItem(MERCHANT_PREF) === '1' } catch { return false } })())
function setAsRule(v: boolean) {
  asRule.value = v
  try { localStorage.setItem(MERCHANT_PREF, v ? '1' : '0') } catch { /* 저장 못 해도 동작 */ }
}
const distinctDescs = (rows: readonly DedRow[]) => [...new Set(rows.map((r) => r.tx.description).filter(Boolean))]

function onGroupSet(g: Group, v: string) {
  if (!v) return
  const ids = g.rows.map((r) => r.tx.id)
  if (asRule.value) {
    const descs = distinctDescs(g.rows)
    d.setMerchantRules(descs, v as DeductionBucket, ids)
    emit('notify', 'ok', `가맹점 ${descs.length}곳(${g.rows.length}건)을 ${CHOICE_TEXT[v as DeductionBucket]}(으)로 정했어요 — 앞으로 올 거래에도 적용돼요`)
    return
  }
  d.setOverrides(ids, v as DeductionBucket)
  emit('notify', 'ok', `${g.rows.length}건을 ${CHOICE_TEXT[v as DeductionBucket]}(으)로 지정했어요`)
}

// ── 한 건씩 보기 ──
const PAGE = 100
const shown = ref(PAGE)
const BUCKET_ORDER: Record<string, number> = { credit: 1, debit: 2, culture: 3, market: 4, transit: 5, excluded: 6, none: 7 }
const rowSorter = useTableSort(
  () => list.value,
  {
    date: (r: DedRow) => +new Date(r.tx.date),
    desc: (r: DedRow) => r.tx.description,
    amount: (r: DedRow) => Math.abs(Number(r.tx.amount) || 0),
    owner: (r: DedRow) => nameOf(r.ownerId),
    reason: (r: DedRow) => r.skipped ?? r.cls?.reason ?? '',
    bucket: (r: DedRow) => (r.cls ? BUCKET_ORDER[r.cls.bucket] ?? 9 : null)
  },
  { key: 'date', dir: 'desc' },
  byDateDesc
)
const visible = computed(() => rowSorter.sorted.value.slice(0, shown.value))

const won = (n: number) => formatGrouped(Math.round(n), true)
const ymd = (x: Date | string) => {
  const dt = x instanceof Date ? x : new Date(x)
  return `${dt.getMonth() + 1}/${dt.getDate()}`
}
const nameOf = (id: string | null) => (id ? fam.members.value.find((m) => m.id === id)?.name ?? '—' : '—')

function onSet(r: DedRow, v: string) {
  if (asRule.value && r.tx.description) {
    if (v === 'auto') {
      d.setMerchantRules([r.tx.description], null)
      d.setOverride(r.tx.id, null)
      emit('notify', 'ok', `‘${r.tx.description}’ 가맹점 규칙을 지우고 자동 판정으로 되돌렸어요`)
    } else {
      d.setMerchantRules([r.tx.description], v as DeductionBucket, [r.tx.id])
      emit('notify', 'ok', `‘${r.tx.description}’을(를) 가맹점 규칙으로 ${CHOICE_TEXT[v as DeductionBucket]}(으)로 정했어요`)
    }
    return
  }
  if (v === 'auto') d.setOverride(r.tx.id, null)
  else d.setOverride(r.tx.id, v as DeductionBucket)
  emit('notify', 'ok', v === 'auto' ? '자동 판정으로 되돌렸어요' : `‘${r.tx.description}’을(를) ${CHOICE_TEXT[v as DeductionBucket]}(으)로 지정했어요`)
}
function onConfirm(r: DedRow) {
  d.dismissReview([r.tx.id])
}
function onConfirmAll() {
  const ids = list.value.map((r) => r.tx.id)
  if (!ids.length || !window.confirm(`확인 필요 ${ids.length}건을 지금 판정대로 확인할까요?`)) return
  d.dismissReview(ids)
  emit('notify', 'ok', `${ids.length}건을 확인했어요`)
}
</script>

<template>
  <div>
    <div class="flex items-center gap-1.5 flex-wrap mb-3" role="tablist" aria-label="거래 필터">
      <button
        v-for="f in FILTERS"
        :key="f.value"
        type="button"
        role="tab"
        :aria-selected="filter === f.value"
        :class="['px-2.5 py-1 rounded-full border text-xs', filter === f.value ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200']"
        @click="filter = f.value; shown = PAGE"
      >{{ f.label }} <span class="opacity-70">{{ count(f.value) }}</span></button>
      <div class="flex-1"></div>
      <label class="inline-flex items-center gap-1 text-xs text-slate-600" title="구분을 바꿀 때 같은 거래 내용(가맹점)의 다른 거래와 앞으로 올 거래에도 적용합니다. 규칙은 기준표 › 가맹점 규칙에서 지울 수 있어요.">
        <input :checked="asRule" type="checkbox" @change="setAsRule(($event.target as HTMLInputElement).checked)" /> 같은 가맹점에 계속 적용
      </label>
      <label v-if="groupable && list.length" class="inline-flex items-center gap-1 text-xs text-slate-600">
        <input v-model="grouped" type="checkbox" /> 사유별로 묶기
      </label>
      <select v-if="groupable && grouped && list.length" v-model="groupSort" class="rounded-md border-slate-300 text-xs py-1" aria-label="묶음 정렬">
        <option value="count">건수 많은순</option>
        <option value="amount">금액 큰순</option>
        <option value="reason">사유 가나다순</option>
      </select>
      <button v-if="filter === 'review' && list.length > 1" type="button" class="px-2 py-1 rounded border border-slate-300 bg-white text-xs" @click="onConfirmAll">지금 판정대로 모두 확인</button>
    </div>

    <p v-if="filter === 'review' && list.length" class="mb-2 text-[11px] text-slate-500">
      상호만으로 판단하기 어려운 거래만 모았어요. 묶음마다 맞으면 ‘확인’, 다르면 구분을 골라 한 번에 바꾸고, 예외만 펼쳐서 고치세요.
    </p>

    <div v-if="!list.length" class="text-sm text-slate-500 bg-slate-50 rounded-lg px-3 py-4 text-center">
      {{ filter === 'review' ? '확인할 거래가 없어요.' : '해당하는 거래가 없어요.' }}
    </div>

    <!-- 묶음 보기 -->
    <div v-else-if="groupable && grouped" class="space-y-1.5">
      <div v-for="g in groups" :key="g.key" class="rounded-lg border border-slate-200">
        <div class="flex items-center gap-2 flex-wrap px-3 py-2">
          <button type="button" class="flex-1 min-w-[12rem] text-left" :aria-expanded="open.has(g.key)" @click="toggle(g.key)">
            <div class="text-xs font-semibold text-slate-800">
              <span class="inline-block w-3 text-slate-400">{{ open.has(g.key) ? '▾' : '▸' }}</span>
              {{ g.reason }}
            </div>
            <div class="text-[11px] text-slate-500 ml-3">
              {{ g.rows.length }}건 · {{ won(g.total) }}원 · {{ preview(g) }}
            </div>
          </button>
          <div v-if="g.bucket" class="flex items-center gap-1 flex-wrap">
            <span class="text-[11px] text-slate-500">지금: <b>{{ CHOICE_TEXT[g.bucket] }}</b></span>
            <button v-if="filter === 'review'" type="button" class="px-2 py-1 rounded border border-slate-300 bg-white text-xs" @click="onGroupConfirm(g)">맞음 · 확인</button>
            <select
              class="rounded-md border-slate-300 text-xs py-1"
              value=""
              :aria-label="`${g.reason} 묶음 ${g.rows.length}건 구분 바꾸기`"
              @change="onGroupSet(g, ($event.target as HTMLSelectElement).value); ($event.target as HTMLSelectElement).value = ''"
            >
              <option value="">모두 바꾸기…</option>
              <option v-for="c in CHOICES" :key="c" :value="c" :disabled="c === g.bucket">{{ CHOICE_TEXT[c] }}</option>
            </select>
          </div>
        </div>
        <table v-if="open.has(g.key)" class="w-full text-xs border-t border-slate-100">
          <tbody>
            <tr v-for="r in g.rows" :key="r.tx.id" class="border-b border-slate-50 align-top">
              <td class="py-1 pl-6 pr-2 whitespace-nowrap text-slate-500">{{ ymd(r.tx.date) }}</td>
              <td class="py-1 pr-2 min-w-[9rem]">
                <div class="text-slate-800">{{ r.tx.description }}</div>
                <div class="text-[11px] text-slate-400">{{ r.tx.category }} · {{ r.tx.paymentMethod }} · {{ nameOf(r.ownerId) }}</div>
              </td>
              <td class="py-1 pr-2 text-right tabular-nums">{{ won(Math.abs(Number(r.tx.amount) || 0)) }}</td>
              <td class="py-1 pr-2">
                <select
                  v-if="!r.skipped && r.cls"
                  class="rounded-md border-slate-300 text-xs py-1"
                  :value="r.tx.id in overrides ? overrides[r.tx.id] : 'auto'"
                  :aria-label="`${r.tx.description} 공제 구분`"
                  @change="onSet(r, ($event.target as HTMLSelectElement).value)"
                >
                  <option value="auto">{{ r.tx.id in overrides ? '자동 판정으로' : `자동: ${CHOICE_TEXT[r.cls.bucket]}` }}</option>
                  <option v-for="c in CHOICES" :key="c" :value="c">{{ CHOICE_TEXT[c] }}</option>
                </select>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- 한 건씩 보기 -->
    <div v-else class="overflow-x-auto">
      <table class="w-full text-xs">
        <thead>
          <tr class="text-left text-slate-500 border-b border-slate-200">
            <SortTh :sorter="rowSorter" k="date" label="날짜" class="py-1.5 pr-2" />
            <SortTh :sorter="rowSorter" k="desc" label="내용" class="py-1.5 pr-2" />
            <SortTh :sorter="rowSorter" k="amount" label="금액" align="right" class="py-1.5 pr-2" />
            <SortTh :sorter="rowSorter" k="owner" label="사용자" class="py-1.5 pr-2" />
            <SortTh :sorter="rowSorter" k="reason" label="판정 근거" class="py-1.5 pr-2" />
            <SortTh :sorter="rowSorter" k="bucket" label="구분" class="py-1.5" />
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in visible" :key="r.tx.id" class="border-b border-slate-100 align-top">
            <td class="py-1.5 pr-2 whitespace-nowrap text-slate-500">{{ ymd(r.tx.date) }}</td>
            <td class="py-1.5 pr-2 min-w-[9rem]">
              <div class="text-slate-800">{{ r.tx.description }}</div>
              <div class="text-[11px] text-slate-400">{{ r.tx.category }} · {{ r.tx.paymentMethod }}</div>
            </td>
            <td class="py-1.5 pr-2 text-right tabular-nums">{{ won(Math.abs(Number(r.tx.amount) || 0)) }}</td>
            <td class="py-1.5 pr-2 whitespace-nowrap">{{ nameOf(r.ownerId) }}</td>
            <td class="py-1.5 pr-2 text-slate-600 min-w-[9rem]">{{ r.skipped ?? r.cls?.reason }}</td>
            <td class="py-1.5">
              <div v-if="!r.skipped && r.cls" class="flex items-center gap-1 flex-wrap">
                <select
                  class="rounded-md border-slate-300 text-xs py-1"
                  :value="r.tx.id in overrides ? overrides[r.tx.id] : 'auto'"
                  :aria-label="`${r.tx.description} 공제 구분`"
                  @change="onSet(r, ($event.target as HTMLSelectElement).value)"
                >
                  <option value="auto">{{ r.tx.id in overrides ? '자동 판정으로' : `자동: ${CHOICE_TEXT[r.cls.bucket]}` }}</option>
                  <option v-for="c in CHOICES" :key="c" :value="c">{{ CHOICE_TEXT[c] }}</option>
                </select>
                <button v-if="filter === 'review'" type="button" class="px-2 py-1 rounded border border-slate-300 bg-white text-xs" @click="onConfirm(r)">확인</button>
              </div>
              <span v-else class="text-slate-400">—</span>
            </td>
          </tr>
        </tbody>
      </table>
      <div v-if="list.length > shown" class="mt-2 text-center">
        <button type="button" class="px-3 py-1 rounded border border-slate-300 bg-white text-xs" @click="shown += PAGE">더 보기 ({{ list.length - shown }}건 남음)</button>
      </div>
    </div>
    <p class="mt-3 text-[11px] text-slate-400">
      키워드로 분명한 거래(영화관·서점 상호, 해외 결제, 택시·항공, 철도·지하철)는 자동으로 정하고 ‘전체’에만 보여요. 틀렸으면 거기서 고치세요.
      계좌이체·현금으로 내고 현금영수증을 받은 거래는 ‘전체’에서 체크·현금 30%로, 중고차는 구입액의 10%만 공제되니 공제 제외로 두고 따로 계산하세요.
    </p>
  </div>
</template>
