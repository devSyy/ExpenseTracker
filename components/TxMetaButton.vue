<script setup lang="ts">
// 거래 행 옆에 붙는 작은 표시 — 태그 칩(최대 2개)과 영수증 수, 누르면 상세(태그·메모·영수증) 서랍을 연다.
import { computed } from 'vue'
import { useTxMeta } from '~/composables/useTxMeta'

const props = defineProps<{ id: string }>()
defineEmits<{ (e: 'open'): void }>()
const meta = useTxMeta()
const tags = computed(() => meta.tagsOf(props.id))
const receipts = computed(() => meta.receiptsOf(props.id).length)
</script>

<template>
  <span class="inline-flex items-center gap-1 flex-none align-middle">
    <span v-for="t in tags.slice(0, 2)" :key="t" class="px-1.5 rounded bg-brand-50 text-brand-700 text-[10px] font-bold leading-4 whitespace-nowrap">#{{ t }}</span>
    <span v-if="tags.length > 2" class="text-[10px] text-slate-400">+{{ tags.length - 2 }}</span>
    <button type="button" class="inline-flex items-center gap-0.5 h-6 px-1 rounded text-slate-400 hover:text-brand-700 hover:bg-brand-50" title="태그 · 메모 · 영수증" aria-label="태그 메모 영수증" @click.stop="$emit('open')">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>
      <span v-if="receipts" class="text-[10px] font-bold text-slate-500">📎{{ receipts }}</span>
    </button>
  </span>
</template>
