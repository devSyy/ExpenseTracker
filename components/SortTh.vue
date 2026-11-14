<script setup lang="ts">
// 정렬 가능한 표 머리글 — <SortTh :sorter="s" k="amount" label="금액" align="right" />
// 누르면 그 열로 정렬, 다시 누르면 방향 반대. 화면 낭독기에는 aria-sort로 알린다.
import type { TableSorter } from '~/composables/useTableSort'

const props = defineProps<{
  sorter: TableSorter<any>
  k: string
  label: string
  align?: 'left' | 'right' | 'center'
}>()
</script>

<template>
  <th :aria-sort="props.sorter.aria(props.k)" :class="props.align === 'right' ? 'text-right' : props.align === 'center' ? 'text-center' : 'text-left'">
    <button
      type="button"
      class="inline-flex items-center gap-0.5 font-medium hover:text-slate-900 select-none"
      :class="props.align === 'right' ? 'flex-row-reverse' : ''"
      :title="`${props.label}(으)로 정렬`"
      @click="props.sorter.toggle(props.k)"
    >
      <span>{{ props.label }}</span>
      <span aria-hidden="true" :class="props.sorter.active(props.k) ? 'text-brand-600' : 'text-slate-300'">{{ props.sorter.mark(props.k) }}</span>
    </button>
  </th>
</template>
