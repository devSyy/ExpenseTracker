<script setup lang="ts">
// 거래 행 옆에 붙는 작은 표시 — 일회성 표시, 태그 칩(최대 2개), 누르면 상세(태그·메모) 서랍을 연다.
import { computed } from 'vue'
import { useTxMeta } from '~/composables/useTxMeta'
import { useExpenses } from '~/composables/useExpenses'

const props = defineProps<{ id: string }>()
defineEmits<{ (e: 'open'): void }>()
const meta = useTxMeta()
const tags = computed(() => meta.tagsOf(props.id))
const { oneOffIds } = useExpenses()
const oneOff = computed(() => oneOffIds.value.has(props.id))
</script>

<template>
  <span class="inline-flex items-center gap-1 flex-none align-middle">
    <span v-if="oneOff" class="px-1.5 rounded bg-amber-50 text-amber-700 text-[10px] font-bold leading-4 whitespace-nowrap" title="일회성 지출 — 정상 기준선에서 빠집니다">일회성</span>
    <span v-for="t in tags.slice(0, 2)" :key="t" class="px-1.5 rounded bg-brand-50 text-brand-700 text-[10px] font-bold leading-4 whitespace-nowrap">#{{ t }}</span>
    <span v-if="tags.length > 2" class="text-[10px] text-slate-400">+{{ tags.length - 2 }}</span>
    <button type="button" class="inline-flex items-center gap-0.5 h-6 px-1 rounded text-slate-400 hover:text-brand-700 hover:bg-brand-50" title="거래 상세 — 태그·메모·일회성 (거래내역 표에서는 날짜·금액·내용도)" aria-label="태그 메모" @click.stop="$emit('open')">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>
    </button>
  </span>
</template>
