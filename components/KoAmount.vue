<script setup lang="ts">
import { computed } from 'vue'
import { formatKoreanAmount } from '~/utils/format'

// 금액 입력 칸 아래에 한글 금액("일백이십오만 원")을 보여준다. 0·빈 값이면 아무것도 표시하지 않는다.
const props = defineProps<{ value: number | string | null | undefined; compact?: boolean }>()
const text = computed(() => (Number(props.value) ? formatKoreanAmount(props.value) : ''))
</script>

<template>
  <p
    :class="['text-right text-slate-500 break-keep', compact ? 'mt-0.5 min-h-[0.875rem] text-[10px] leading-[0.875rem]' : 'mt-1 min-h-[1.25rem] text-xs']"
    aria-live="polite"
  >{{ text }}</p>
</template>
