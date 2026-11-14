<script setup lang="ts">
// 데이터 점검 — '카드 공제 구분' (설계 §4-5 데이터 점검 연동).
// 공제 구분을 정해야 하는 결제수단(간편결제·하이브리드 카드)과 자동 판정이 애매한 거래를 모아 보여 준다. 수정 화면은 카드 > 소득공제의 구분 점검과 같다.
import { useCardDeduction } from '~/composables/useCardDeduction'
import { formatGrouped } from '~/utils/format'

const emit = defineEmits<{ (e: 'notify', kind: 'ok' | 'err', text: string): void }>()
const d = useCardDeduction()
const won = (n: number) => formatGrouped(Math.round(n), true)
</script>

<template>
  <div class="space-y-3">
    <div class="flex items-center justify-between flex-wrap gap-2">
      <p class="text-[11px] text-slate-500 flex-1 min-w-[14rem]">
        {{ d.year.value }}년 카드 소득공제 계산에서 사람이 확인해야 할 것들이에요. 공제액은
        <NuxtLink to="/cards?tab=deduction" class="text-blue-600 hover:underline">카드 &gt; 소득공제</NuxtLink>에서 볼 수 있어요.
      </p>
      <label class="text-xs text-slate-500 flex items-center gap-1.5">
        연도
        <select v-model="d.year.value" class="rounded-md border-slate-300 text-xs py-1">
          <option v-for="y in d.availableYears.value" :key="y" :value="y">{{ y }}년</option>
        </select>
      </label>
    </div>

    <div v-if="d.unmappedPayments.value.length" class="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex items-center gap-2 flex-wrap">
      <span class="flex-1 min-w-[14rem]">
        공제 구분을 정해야 하는 결제수단 <b>{{ d.unmappedPayments.value.length }}개</b>
        ({{ won(d.unmappedPayments.value.reduce((n, p) => n + p.amount, 0)) }}원) — 간편결제는 계산에서 빠져 있고, 하이브리드 카드는 잠정 계산 중이에요.
      </span>
      <NuxtLink to="/cards?tab=deduction&view=rules" class="px-2 py-1 rounded border border-amber-300 bg-white text-xs">구분 정하기</NuxtLink>
    </div>

    <CardsDeductionReview @notify="(k, t) => emit('notify', k, t)" />
  </div>
</template>
