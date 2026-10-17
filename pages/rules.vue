<script setup lang="ts">
// 분류 규칙 — 가맹점/내용에 키워드가 들어 있으면 카테고리(와 결제수단·태그)를 자동으로 정한다.
// 업로드·수기 추가 때 자동으로 쓰이고, 이미 있는 거래에도 미리보기를 거쳐 일괄 적용할 수 있다.
import { computed, reactive, ref } from 'vue'
import { useAutoRules } from '~/composables/useAutoRules'
import { useExpenses } from '~/composables/useExpenses'
import { useTaxonomies } from '~/composables/useTaxonomies'
import { useTxMeta, normalizeTag } from '~/composables/useTxMeta'
import { MODE_LABEL, firstMatch, planChanges, type RuleMode, type AutoRule } from '~/utils/autoRules'
import { isDefaultRuleId } from '~/utils/defaultAutoRules'
import { REFUND_CATEGORY } from '~/utils/types'
import { withBackupHint } from '~/utils/backupHint'

useHead({ title: '분류 규칙 · 가계부' })

const { rules, addRule, updateRule, removeRule, move, addHits, missingDefaultCount, restoreDefaults } = useAutoRules()
const { transactions, updateTransaction } = useExpenses()
const tax = useTaxonomies()
const meta = useTxMeta()

const categoryOptions = computed(() => tax.categories.value.filter((c) => !c.hidden).map((c) => c.name))
const paymentOptions = computed(() => tax.visiblePaymentNames.value)

const toast = ref<{ kind: 'ok' | 'err'; text: string } | null>(null)
let tt: ReturnType<typeof setTimeout> | undefined
function notify(kind: 'ok' | 'err', text: string) {
  toast.value = { kind, text }
  if (tt) clearTimeout(tt)
  tt = setTimeout(() => (toast.value = null), 3600)
}

// ── 폼 ──
const blank = () => ({ keyword: '', mode: 'contains' as RuleMode, category: '', paymentMethod: '', tagText: '', enabled: true })
const draft = reactive(blank())
const editingId = ref<string | null>(null)
const tagsOf = (text: string) => [...new Set(text.split(/[,\s]+/).map(normalizeTag).filter(Boolean))]

function reset() { Object.assign(draft, blank()); draft.category = categoryOptions.value[0] ?? ''; editingId.value = null }
reset()
function startEdit(r: AutoRule) {
  editingId.value = r.id
  Object.assign(draft, { keyword: r.keyword, mode: r.mode, category: r.category, paymentMethod: r.paymentMethod, tagText: r.tags.join(' '), enabled: r.enabled })
}
function submit() {
  const body = { keyword: draft.keyword, mode: draft.mode, category: draft.category, paymentMethod: draft.paymentMethod, tags: tagsOf(draft.tagText), enabled: draft.enabled }
  const r = editingId.value ? updateRule(editingId.value, body) : addRule(body)
  if (!r.ok) { notify('err', r.error ?? '저장하지 못했습니다'); return }
  notify('ok', withBackupHint(editingId.value ? '규칙을 수정했습니다' : '규칙을 추가했습니다'))
  reset()
}
function onRemove(r: AutoRule) {
  if (!window.confirm(`'${r.keyword}' 규칙을 삭제할까요?\n이미 분류된 거래는 그대로 남습니다.`)) return
  removeRule(r.id)
  if (editingId.value === r.id) reset()
}

function onRestoreDefaults() {
  const n = restoreDefaults()
  notify('ok', withBackupHint(n > 0 ? `기본 규칙 ${n}개를 목록 맨 아래에 추가했습니다` : '이미 모든 기본 규칙이 들어 있습니다'))
}

// ── 시험 ──
const probe = ref('')
const probeHit = computed(() => (probe.value.trim() ? firstMatch(rules.value, probe.value) : null))

// ── 기존 거래에 적용 ──
const overwrite = ref(false)
const showAll = ref(false)
const targets = computed(() => transactions.value.map((t) => ({ id: t.id, description: t.description, category: t.category, paymentMethod: t.paymentMethod })))
const plan = computed(() => planChanges(rules.value, targets.value, { overwrite: overwrite.value, unclassified: ['기타'], protectedCategories: [REFUND_CATEGORY] }))
const shown = computed(() => (showAll.value ? plan.value : plan.value.slice(0, 12)))
const descOf = (id: string) => transactions.value.find((t) => t.id === id)?.description ?? ''

function onApply() {
  if (plan.value.length === 0) return
  if (!window.confirm(`${plan.value.length}건의 카테고리를 변경할까요?\n거래내역의 '저장'을 눌러야 영구 저장됩니다.`)) return
  const hits = new Map<string, number>()
  let n = 0
  for (const c of plan.value) {
    const patch: { category?: string; paymentMethod?: string; costType?: '고정비' | '변동비' } = {}
    if (c.to !== c.from) { patch.category = c.to; patch.costType = tax.isFixedCategory(c.to) ? '고정비' : '변동비' }
    if (c.paymentMethod) patch.paymentMethod = c.paymentMethod
    if (updateTransaction(c.id, patch)) {
      n++
      hits.set(c.rule.id, (hits.get(c.rule.id) ?? 0) + 1)
      if (c.rule.tags.length) meta.setTags(c.id, [...meta.tagsOf(c.id), ...c.rule.tags])
    }
  }
  addHits(hits)
  notify('ok', withBackupHint(`${n}건에 규칙을 적용했습니다`))
}
</script>

<template>
  <div class="page-shell section-gap">
    <transition name="toast-drop">
      <div v-if="toast" :class="['x-toast', toast.kind === 'ok' ? 'x-toast-ok' : 'x-toast-err']">{{ toast.text }}</div>
    </transition>

    <div>
      <div class="text-xs text-slate-500">수입/지출 › 분류 규칙</div>
      <h2 class="text-2xl font-extrabold text-slate-900 tracking-tight">분류 규칙</h2>
      <p class="text-sm text-slate-500 mt-0.5">가맹점·내용에 키워드가 있으면 카테고리를 자동으로 정합니다. 목록 위쪽 규칙이 먼저 적용됩니다.</p>
    </div>

    <!-- 규칙 폼 -->
    <form class="x-panel" @submit.prevent="submit">
      <div class="flex items-center justify-between mb-3">
        <b class="text-sm text-slate-900">{{ editingId ? '규칙 수정' : '새 규칙' }}</b>
        <button v-if="editingId" type="button" class="text-xs text-slate-500 hover:text-slate-800" @click="reset">수정 취소 ✕</button>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-3">
        <label class="x-field lg:col-span-2"><span class="x-label">키워드 (쉼표로 여러 개)</span><input v-model="draft.keyword" type="text" class="x-input" placeholder="예: GS25, CU, 세븐일레븐" /></label>
        <label class="x-field"><span class="x-label">일치 방식</span>
          <select v-model="draft.mode" class="x-input"><option v-for="(l, k) in MODE_LABEL" :key="k" :value="k">{{ l }}</option></select>
        </label>
        <label class="x-field"><span class="x-label">카테고리</span>
          <select v-model="draft.category" class="x-input"><option v-for="c in categoryOptions" :key="c" :value="c">{{ c }}</option></select>
        </label>
        <label class="x-field"><span class="x-label">결제수단 (선택)</span>
          <select v-model="draft.paymentMethod" class="x-input"><option value="">변경 안 함</option><option v-for="p in paymentOptions" :key="p" :value="p">{{ p }}</option></select>
        </label>
        <label class="x-field lg:col-span-2"><span class="x-label">태그 (선택, 공백/쉼표로 구분)</span><input v-model="draft.tagText" type="text" class="x-input" placeholder="예: 편의점 생활비" /></label>
        <label class="inline-flex items-center gap-2 text-sm text-slate-700 self-end h-10"><input v-model="draft.enabled" type="checkbox" class="rounded border-slate-300 text-brand-600" /> 사용</label>
      </div>
      <p class="text-[11px] text-slate-400 mt-2">공백과 대소문자는 무시하고 비교합니다. '정규식'은 고급 사용자용입니다 (예: <code>^스타벅스|이디야</code>).</p>
      <div class="flex justify-end mt-3"><button type="submit" class="x-btn-primary">{{ editingId ? '저장' : '규칙 추가' }}</button></div>
    </form>

    <!-- 목록 -->
    <section class="card">
      <div class="flex items-center justify-between flex-wrap gap-3 mb-3">
        <h3 class="font-bold text-slate-900">규칙 목록 <span class="x-chip ml-1">{{ rules.length }}개</span></h3>
        <button v-if="missingDefaultCount > 0" type="button" class="x-btn-sm" title="내 소비 패턴과 일반 가맹점 키워드로 만든 기본 규칙 — 목록 맨 아래(가장 낮은 우선순위)에 추가됩니다" @click="onRestoreDefaults">기본 규칙 {{ missingDefaultCount }}개 추가</button>
        <label class="flex items-center gap-2 text-sm"><span class="x-label">분류 시험</span><input v-model="probe" type="text" class="x-input !w-60" placeholder="가맹점명을 입력해 보세요" /></label>
      </div>
      <div v-if="probe.trim()" class="mb-3 text-sm rounded-lg px-3 py-2" :class="probeHit ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-50 text-slate-500'">
        <template v-if="probeHit">'{{ probe }}' → <b>{{ probeHit.category }}</b> <span class="text-xs">(규칙: {{ probeHit.keyword }})</span></template>
        <template v-else>맞는 규칙이 없습니다.</template>
      </div>
      <div v-if="rules.length === 0" class="x-empty">등록된 규칙이 없습니다. 위에서 첫 규칙을 만들어 보세요.</div>
      <div v-else class="overflow-x-auto rounded-xl border border-slate-200">
        <table class="w-full text-sm min-w-[46rem]">
          <thead class="bg-slate-50"><tr class="text-left">
            <th class="x-th w-16">순서</th><th class="x-th">키워드</th><th class="x-th">방식</th><th class="x-th">→ 카테고리</th><th class="x-th">결제수단 · 태그</th><th class="x-th text-right">적용</th><th class="x-th text-center">사용</th><th class="x-th w-28"></th>
          </tr></thead>
          <tbody>
            <tr v-for="(r, i) in rules" :key="r.id" class="border-t border-slate-100" :class="[r.enabled ? '' : 'opacity-50', editingId === r.id ? 'bg-amber-50/60' : '']">
              <td class="x-td"><button type="button" class="x-btn-sm !px-1.5" :disabled="i === 0" aria-label="위로" @click="move(r.id, -1)">↑</button><button type="button" class="x-btn-sm !px-1.5 ml-0.5" :disabled="i === rules.length - 1" aria-label="아래로" @click="move(r.id, 1)">↓</button></td>
              <td class="x-td font-bold text-slate-800 break-all">{{ r.keyword }}<span v-if="isDefaultRuleId(r.id)" class="x-chip ml-1.5 align-middle">기본</span></td>
              <td class="x-td"><span class="x-chip">{{ MODE_LABEL[r.mode] }}</span></td>
              <td class="x-td"><span class="font-bold text-brand-700">{{ r.category }}</span></td>
              <td class="x-td text-xs text-slate-500"><span v-if="r.paymentMethod">{{ r.paymentMethod }}</span><span v-for="t in r.tags" :key="t" class="x-chip ml-1">#{{ t }}</span><span v-if="!r.paymentMethod && r.tags.length === 0">–</span></td>
              <td class="x-td text-right tabular-nums text-slate-500">{{ r.hits.toLocaleString('ko-KR') }}회</td>
              <td class="x-td text-center"><input type="checkbox" :checked="r.enabled" class="rounded border-slate-300 text-brand-600" @change="updateRule(r.id, { enabled: ($event.target as HTMLInputElement).checked })" /></td>
              <td class="x-td text-right whitespace-nowrap"><button type="button" class="x-btn-sm" @click="startEdit(r)">수정</button><button type="button" class="x-btn-sm x-btn-danger ml-1" @click="onRemove(r)">삭제</button></td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- 기존 거래에 적용 -->
    <section class="card">
      <div class="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h3 class="font-bold text-slate-900">이미 있는 거래에 적용</h3>
          <p class="text-xs text-slate-500 mt-0.5">기본은 카테고리가 '기타'(미분류)인 거래만 바꿉니다. 직접 고른 카테고리나 환불 거래는 건드리지 않습니다.</p>
        </div>
        <button type="button" class="x-btn-primary" :disabled="plan.length === 0" @click="onApply">{{ plan.length }}건 적용</button>
      </div>
      <label class="inline-flex items-center gap-2 text-sm text-slate-700 mt-3"><input v-model="overwrite" type="checkbox" class="rounded border-slate-300 text-brand-600" /> 이미 분류된 거래도 규칙대로 덮어쓰기 <span class="text-xs text-amber-600">(환불 제외)</span></label>
      <div v-if="plan.length === 0" class="x-empty !py-6">{{ rules.length === 0 ? '규칙을 먼저 등록하세요.' : '적용할 거래가 없습니다.' }}</div>
      <template v-else>
        <ul class="mt-3 divide-y divide-slate-100 text-sm">
          <li v-for="c in shown" :key="c.id" class="py-2 flex items-center gap-3">
            <span class="flex-1 min-w-0 truncate text-slate-700">{{ descOf(c.id) }}</span>
            <span class="x-chip line-through opacity-60">{{ c.from }}</span><span class="text-slate-400">→</span><span class="x-chip !bg-brand-50 !text-brand-700">{{ c.to }}</span>
          </li>
        </ul>
        <button v-if="plan.length > 12" type="button" class="x-btn-sm mt-2" @click="showAll = !showAll">{{ showAll ? '접기' : `${plan.length - 12}건 더 보기` }}</button>
      </template>
    </section>
  </div>
</template>
