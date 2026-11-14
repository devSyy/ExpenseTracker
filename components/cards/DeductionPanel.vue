<script setup lang="ts">
// 카드 페이지 '소득공제' 탭 — 요약 / 구분 점검 / 기준표 / 맞벌이 비교(근로자 2명 이상일 때). 하위 보기는 ?view= 로 링크 가능 (설계 §3).
import { computed } from 'vue'
import { useCardDeduction } from '~/composables/useCardDeduction'

const props = defineProps<{ view: 'summary' | 'review' | 'rules' | 'dual' }>()
const emit = defineEmits<{
  (e: 'update:view', v: 'summary' | 'review' | 'rules' | 'dual'): void
  (e: 'notify', kind: 'ok' | 'err', text: string): void
}>()
const d = useCardDeduction()

const VIEWS = computed(() => [
  { value: 'summary' as const, label: '요약' },
  { value: 'review' as const, label: `구분 점검${d.reviewRows.value.length ? ` (${d.reviewRows.value.length})` : ''}` },
  { value: 'rules' as const, label: '기준표' },
  ...(d.earners.value.length > 1 ? [{ value: 'dual' as const, label: '맞벌이 비교' }] : [])
])
</script>

<template>
  <section class="card">
    <div class="flex items-center justify-between flex-wrap gap-2 mb-3">
      <div class="x-seg" role="tablist" aria-label="소득공제 보기">
        <button
          v-for="v in VIEWS"
          :key="v.value"
          type="button"
          role="tab"
          :aria-selected="props.view === v.value"
          :class="{ on: props.view === v.value }"
          @click="emit('update:view', v.value)"
        >{{ v.label }}</button>
      </div>
      <label class="text-xs text-slate-500 flex items-center gap-1.5">
        연도
        <select v-model="d.year.value" class="rounded-md border-slate-300 text-xs py-1">
          <option v-for="y in d.availableYears.value" :key="y" :value="y">{{ y }}년</option>
        </select>
      </label>
    </div>
    <div v-if="d.rulesFallbackFrom.value && props.view !== 'rules'" class="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
      {{ d.year.value }}년 기준표가 없어 {{ d.rulesFallbackFrom.value }}년 값을 사용 중입니다. 세법 변경 여부를 확인해 주세요.
    </div>
    <CardsDeductionSummary v-if="props.view === 'summary'" @view="(v) => emit('update:view', v)" />
    <CardsDeductionReview v-else-if="props.view === 'review'" @notify="(k, t) => emit('notify', k, t)" />
    <CardsDeductionDual v-else-if="props.view === 'dual'" />
    <CardsDeductionRules v-else @notify="(k, t) => emit('notify', k, t)" />
  </section>
</template>
