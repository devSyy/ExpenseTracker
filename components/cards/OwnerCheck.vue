<script setup lang="ts">
// 데이터 점검 — '카드 명의자 확인' (설계 docs/카드_가족구분_소득공제_기능설계.md §4-5·§9 E-08)
//  - 삭제된 구성원을 가리키는 카드 → 지금은 기준 멤버(가족 관리에서 지정)로 계산 중
//  - 명의자가 비어 있는 카드(구버전·자동생성) → 기준 멤버로 간주 중 (주 멤버 선택과 무관)
//  - 연결 결제수단 거래의 70% 이상을 다른 구성원이 올린 카드 → 명의자가 틀렸을 수 있음
// 판정은 utils/cardOwner.ts. 자동으로 바꾸지 않고, 사용자가 추천을 적용하거나 직접 고른다.
import { computed } from 'vue'
import { useCards } from '~/composables/useCards'
import type { OwnerIssue } from '~/utils/cardOwner'
import { useFamily } from '~/composables/useFamily'
import { useTableSort } from '~/composables/useTableSort'

const emit = defineEmits<{ (e: 'notify', kind: 'ok' | 'err', text: string): void }>()
const cards = useCards()
const fam = useFamily()

const rows = computed(() =>
  cards.ownerIssues.value
    .map((issue) => ({ issue, card: cards.state.value.cards.find((c) => c.id === issue.cardId)! }))
    .filter((r) => r.card)
)
type Row = (typeof rows.value)[number]
const KIND_ORDER: Record<OwnerIssue['kind'], number> = { orphan: 1, mismatch: 2, unset: 3 }
/** 명의자 확인 표 정렬 — 기본: 급한 상태(삭제된 구성원 → 거래와 다름 → 명의자 없음) 순 */
const sorter = useTableSort(
  () => rows.value,
  {
    card: (r: Row) => r.card.name,
    kind: (r: Row) => KIND_ORDER[r.issue.kind],
    current: (r: Row) => nameOf(r.issue.currentOwnerId),
    suggested: (r: Row) => (r.issue.suggestedOwnerId ? nameOf(r.issue.suggestedOwnerId) : null)
  },
  { key: 'kind', dir: 'asc' },
  (a, b) => a.card.name.localeCompare(b.card.name, 'ko')
)
const nameOf = (id: string | null) => fam.members.value.find((m) => m.id === id)?.name ?? '—'

const KIND_LABEL: Record<OwnerIssue['kind'], string> = {
  orphan: '삭제된 구성원',
  unset: '명의자 없음',
  mismatch: '거래와 다름'
}
const KIND_CLS: Record<OwnerIssue['kind'], string> = {
  orphan: 'bg-rose-100 text-rose-800',
  unset: 'bg-slate-100 text-slate-700',
  mismatch: 'bg-amber-100 text-amber-800'
}
function why(i: OwnerIssue): string {
  if (i.kind === 'orphan') return `명의자였던 구성원이 삭제되어 ${nameOf(i.currentOwnerId)} 카드로 보고 있어요.`
  if (i.kind === 'unset') return `명의자가 지정되지 않아 ${nameOf(i.currentOwnerId)} 카드로 보고 있어요.`
  return `명의자는 ${nameOf(i.currentOwnerId)}인데 거래의 ${Math.round((i.ratio ?? 0) * 100)}%를 ${nameOf(i.suggestedOwnerId)}이(가) 올렸어요.`
}

function setOwner(cardId: string, memberId: string) {
  const card = cards.state.value.cards.find((c) => c.id === cardId)
  const same = card?.memberId === memberId
  if (!cards.setCardOwner(cardId, memberId)) return
  emit('notify', 'ok', same
    ? `'${card?.name}' 명의자가 ${nameOf(memberId)}(으)로 맞다고 확인했습니다`
    : `'${card?.name}' 명의자를 ${nameOf(memberId)}(으)로 지정했습니다`)
}
/** 지금 계산에 쓰는 명의자가 맞음 — 명의자 없음/삭제 상태는 정리하고, 거래와 다름은 경고를 끈다 */
function confirmCurrent(i: OwnerIssue) {
  if (i.currentOwnerId) setOwner(i.cardId, i.currentOwnerId)
}
function confirmLabel(i: OwnerIssue): string {
  return i.kind === 'mismatch' ? `${nameOf(i.currentOwnerId)} 명의가 맞음` : `${nameOf(i.currentOwnerId)}(으)로 확정`
}
const recommendable = computed(() => rows.value.filter((r) => r.issue.suggestedOwnerId && r.issue.suggestedOwnerId !== r.card.memberId))

// 명의자가 비어 있지만 추천도 기준 멤버라 경고하지 않는 카드 — 접힌 안내로만 보여 준다
const primaryId = computed(() => fam.baseMemberId.value)
const quietUnset = computed(() =>
  cards.unsetOwnerCardIds.value
    .map((id) => cards.state.value.cards.find((c) => c.id === id))
    .filter((c): c is NonNullable<typeof c> => !!c)
)
/** 추천이 없는 '삭제된 구성원' 카드 + 조용한 '명의자 없음' 카드 — 지금 계산 중인 명의자(기준 멤버)로 한꺼번에 확정 */
const confirmable = computed(() => [
  ...rows.value
    .filter((r) => r.issue.kind === 'orphan' && !r.issue.suggestedOwnerId && r.issue.currentOwnerId)
    .map((r) => ({ id: r.card.id, ownerId: r.issue.currentOwnerId! })),
  ...(primaryId.value ? quietUnset.value.map((c) => ({ id: c.id, ownerId: primaryId.value! })) : [])
])
function confirmAll() {
  const list = confirmable.value
  if (!list.length || !window.confirm(`${list.length}개 카드의 명의자를 지금 보이는 대로(${nameOf(list[0]!.ownerId)}) 확정할까요?`)) return
  for (const r of list) cards.setCardOwner(r.id, r.ownerId)
  emit('notify', 'ok', `${list.length}개 카드의 명의자를 확정했습니다`)
}
function applyAll() {
  const list = recommendable.value
  if (!list.length || !window.confirm(`${list.length}개 카드의 명의자를 추천대로 바꿀까요? (거래를 가장 많이 올린 구성원)`)) return
  for (const r of list) cards.setCardOwner(r.card.id, r.issue.suggestedOwnerId!)
  emit('notify', 'ok', `${list.length}개 카드의 명의자를 바꿨습니다`)
}
</script>

<template>
  <div>
    <div v-if="fam.members.value.length <= 1" class="text-sm text-slate-500 bg-slate-50 rounded-lg px-3 py-2">
      가족 구성원이 한 명이라 확인할 명의자가 없어요.
    </div>
    <template v-else>
      <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
        <p class="text-[11px] text-slate-500 flex-1 min-w-[14rem]">
          카드마다 누구 명의인지 확인해요. 명의자는 구성원별 카드 보기와 카드 소득공제 계산의 기준이 됩니다. 명의자가 비어 있으면 가족 관리의 기준 멤버 카드로 계산해요.
          추천은 그 카드 결제수단의 거래를 가장 많이 올린 구성원이에요 — 공유 카드처럼 올린 사람과 명의자가 다를 수 있으니 확인 후 적용하세요.
        </p>
        <div class="flex gap-1.5 flex-wrap">
          <button v-if="confirmable.length > 0" type="button" class="btn-mini" @click="confirmAll">지금 명의자로 모두 확정 ({{ confirmable.length }}개)</button>
          <button v-if="recommendable.length > 1" type="button" class="x-btn-primary !py-1.5 text-xs" @click="applyAll">추천대로 모두 ({{ recommendable.length }}개)</button>
        </div>
      </div>
      <div v-if="!rows.length" class="text-sm text-emerald-700 bg-emerald-50 rounded-lg px-3 py-2">명의자를 확인할 카드가 없어요.</div>
      <div v-else class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead>
            <tr class="text-left text-xs text-slate-500 border-b border-slate-200">
              <SortTh :sorter="sorter" k="card" label="카드" class="py-1.5 pr-3" />
              <SortTh :sorter="sorter" k="kind" label="상태" class="py-1.5 pr-3" />
              <SortTh :sorter="sorter" k="current" label="지금 명의자 · 내용" class="py-1.5 pr-3" />
              <SortTh :sorter="sorter" k="suggested" label="명의자 지정(추천)" align="right" class="py-1.5" />
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in sorter.sorted.value" :key="r.card.id" class="border-b border-slate-100 align-top">
              <td class="py-2 pr-3">
                <div class="font-semibold text-slate-800">{{ r.card.name }}</div>
                <div class="text-[11px] text-slate-400">{{ (r.card.linkedPaymentMethods ?? []).join(', ') || '결제수단 미연결' }}</div>
              </td>
              <td class="py-2 pr-3"><span :class="['text-[11px] font-semibold px-1.5 py-0.5 rounded-full whitespace-nowrap', KIND_CLS[r.issue.kind]]">{{ KIND_LABEL[r.issue.kind] }}</span></td>
              <td class="py-2 pr-3 text-xs text-slate-600 min-w-[12rem]">{{ why(r.issue) }}</td>
              <td class="py-2 text-right">
                <div class="flex flex-wrap justify-end gap-1">
                  <button
                    v-if="r.issue.suggestedOwnerId && r.issue.suggestedOwnerId !== r.card.memberId"
                    type="button"
                    class="x-btn-primary !py-1 !px-2 text-xs"
                    @click="setOwner(r.card.id, r.issue.suggestedOwnerId)"
                  >추천: {{ nameOf(r.issue.suggestedOwnerId) }}</button>
                  <button
                    v-if="r.issue.currentOwnerId && r.issue.currentOwnerId !== r.issue.suggestedOwnerId"
                    type="button"
                    class="btn-mini"
                    @click="confirmCurrent(r.issue)"
                  >{{ confirmLabel(r.issue) }}</button>
                  <select
                    class="form-input-sm !py-1 text-xs"
                    :value="''"
                    aria-label="다른 구성원으로 지정"
                    @change="(e) => { const v = (e.target as HTMLSelectElement).value; if (v) setOwner(r.card.id, v) }"
                  >
                    <option value="">직접 선택…</option>
                    <option v-for="m in fam.members.value" :key="m.id" :value="m.id">{{ m.emoji }} {{ m.name }}</option>
                  </select>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <details v-if="quietUnset.length" class="mt-2 text-xs text-slate-600 bg-slate-50 rounded-lg px-3 py-2">
        <summary class="cursor-pointer select-none">
          명의자 미지정 {{ quietUnset.length }}장 — {{ nameOf(primaryId) }} 카드로 계산 중 (거래로 봐도 다른 구성원을 가리키지 않아 확인할 필요는 없어요)
        </summary>
        <div class="mt-1.5 text-slate-500">{{ quietUnset.map((c) => c.name).join(', ') }}</div>
      </details>
    </template>
  </div>
</template>

<style scoped>
/* 페이지(cards.vue)의 scoped 스타일은 이 컴포넌트에 닿지 않아 따로 둔다 */
.form-input-sm {
  @apply rounded-md border-slate-300 text-xs py-1.5 focus:border-brand-500 focus:ring-brand-500;
}
.btn-mini {
  @apply px-2 py-0.5 rounded border border-slate-300 bg-white text-slate-600 text-xs hover:bg-slate-50 whitespace-nowrap;
}
</style>
