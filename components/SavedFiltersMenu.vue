<script setup lang="ts">
// 저장한 필터 메뉴 — 지금 걸린 조건을 이름 붙여 저장하고 다시 불러온다. 값의 읽기·적용은 부모(TransactionsTable)가 한다.
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { savedFiltersRepo } from '~/repositories/savedFiltersRepository'
import { describeFilter, MAX_FILTER_NAME, MAX_SAVED_FILTERS, upsertFilter, type FilterValues, type SavedFilter } from '~/utils/savedFilters'

const props = defineProps<{ current: () => FilterValues; memberName: (id: string) => string }>()
const emit = defineEmits<{ (e: 'apply', f: SavedFilter): void; (e: 'message', text: string, undo?: () => void): void }>()

const list = savedFiltersRepo.state
const open = ref(false)
const name = ref('')
const root = ref<HTMLElement | null>(null)

function save() {
  const n = name.value.trim()
  if (!n) return
  const exists = list.value.some((f) => f.name === n)
  if (!exists && list.value.length >= MAX_SAVED_FILTERS) { emit('message', `필터는 ${MAX_SAVED_FILTERS}개까지 저장할 수 있습니다`); return }
  const before = list.value
  list.value = upsertFilter(before, n, props.current(), `f-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`)
  name.value = ''
  emit('message', exists ? `'${n}' 필터를 지금 조건으로 바꿨습니다` : `'${n}' 필터를 저장했습니다`, exists ? () => { list.value = before } : undefined)
}
function onEnter(e: KeyboardEvent) {
  if (!e.isComposing && e.keyCode !== 229) save()
}
function remove(f: SavedFilter) {
  const before = list.value
  list.value = before.filter((x) => x.id !== f.id)
  emit('message', `'${f.name}' 필터를 지웠습니다`, () => { list.value = before })
}
function apply(f: SavedFilter) {
  emit('apply', f)
  open.value = false
}
const onOutside = (e: MouseEvent) => { if (open.value && !root.value?.contains(e.target as Node)) open.value = false }
onMounted(() => document.addEventListener('mousedown', onOutside))
onBeforeUnmount(() => document.removeEventListener('mousedown', onOutside))
</script>

<template>
  <div ref="root" class="relative" @keydown.esc="open = false">
    <button
      type="button" data-test="saved-filters" :aria-expanded="open" title="자주 쓰는 조건을 저장하고 불러옵니다"
      :class="['inline-flex items-center gap-1 rounded-lg border px-2.5 py-[5px] text-xs font-semibold', open ? 'border-blue-600 bg-blue-50 text-blue-600' : 'border-slate-300 bg-white text-slate-600 hover:border-slate-400']"
      @click="open = !open"
    >저장한 필터<span v-if="list.length" class="tabular-nums">{{ list.length }}</span> {{ open ? '▴' : '▾' }}</button>
    <div v-if="open" class="saved-pop" data-test="saved-filters-menu">
      <ul v-if="list.length" class="max-h-64 overflow-y-auto">
        <li v-for="f in list" :key="f.id" class="flex items-center gap-1 rounded-lg hover:bg-slate-50">
          <button type="button" class="min-w-0 flex-1 px-2 py-1.5 text-left" @click="apply(f)">
            <span class="block truncate text-sm font-semibold text-slate-800">{{ f.name }}</span>
            <span class="block truncate text-[11px] text-slate-500">{{ describeFilter(f.values, memberName) }}</span>
          </button>
          <button type="button" class="h-8 w-8 shrink-0 text-slate-400 hover:text-rose-600" :aria-label="`${f.name} 필터 삭제`" @click="remove(f)">✕</button>
        </li>
      </ul>
      <p v-else class="px-2 py-1.5 text-xs text-slate-500">저장한 필터가 없습니다.</p>
      <div class="mt-1.5 border-t border-slate-100 pt-2">
        <p class="px-1 text-[11px] text-slate-500">지금 조건: {{ describeFilter(current(), memberName) }}</p>
        <div class="mt-1 flex gap-1.5">
          <input v-model="name" type="text" :maxlength="MAX_FILTER_NAME" placeholder="필터 이름" aria-label="필터 이름" class="min-w-0 flex-1 rounded-md border-slate-300 py-1 text-sm" @keydown.enter.prevent="onEnter" />
          <button type="button" class="x-btn-sm" :disabled="!name.trim()" @click="save">저장</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.saved-pop { position: absolute; right: 0; top: calc(100% + 6px); z-index: 30; width: min(19rem, 82vw); padding: 8px; border-radius: 12px; border: 1px solid rgb(226 232 240); background: #fff; box-shadow: 0 10px 28px rgb(15 23 42 / 0.14); }
/* 휴대폰: 버튼 위치와 상관없이 화면 폭에 맞춘다 (top:auto = 버튼 바로 아래) */
@media (max-width: 640px) { .saved-pop { position: fixed; left: 16px; right: 16px; top: auto; width: auto; margin-top: 6px; } }
</style>
