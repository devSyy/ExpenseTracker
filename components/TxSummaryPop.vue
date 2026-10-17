<script setup lang="ts">
// 거래 요약 호버 팝오버 — 환불 알약 / 제외 타일 / 환불 상계분 타일 공용.
// 부모가 넘긴 거래 목록만 요약한다(집계 기준은 부모가 정한다). 마우스 올림·키보드 포커스 모두 열린다.
import type { Transaction } from '~/utils/types'
import { formatKRW, formatDate } from '~/utils/format'

const props = withDefaults(defineProps<{
  items: Transaction[]
  title: string
  /** 팝오버 위치: 아래(상단 알약) / 위(하단 푸터 타일) */
  placement?: 'bottom' | 'top'
  topN?: number
  /** 그리드 아이템처럼 부모 폭을 꽉 채울 때 */
  block?: boolean
}>(), { placement: 'bottom', topN: 5, block: false })

const summary = computed(() => {
  const byCat = new Map<string, { count: number; amount: number }>()
  let amount = 0
  for (const t of props.items) {
    const a = Number(t.amount) || 0
    amount += a
    const c = byCat.get(t.category) ?? { count: 0, amount: 0 }
    c.count++; c.amount += a
    byCat.set(t.category, c)
  }
  const cats = [...byCat.entries()]
    .map(([name, v]) => ({ name, ...v }))
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
  const biggest = [...props.items]
    .sort((a, b) => Math.abs(Number(b.amount) || 0) - Math.abs(Number(a.amount) || 0))
    .slice(0, props.topN)
  return { count: props.items.length, amount, cats: cats.slice(0, props.topN), moreCats: Math.max(0, cats.length - props.topN), biggest }
})
</script>

<template>
  <span class="tsp" :class="{ 'tsp-block': block }" tabindex="0">
    <slot />
    <span v-if="summary.count > 0" class="tsp-pop" :class="placement === 'top' ? 'tsp-top' : 'tsp-bottom'" role="tooltip">
      <b class="tsp-title">{{ title }} · {{ summary.count.toLocaleString('ko-KR') }}건 · {{ formatKRW(summary.amount) }}</b>
      <span class="tsp-sec">카테고리별</span>
      <span v-for="c in summary.cats" :key="c.name" class="tsp-row">
        <span>{{ c.name }} ({{ c.count.toLocaleString('ko-KR') }}건)</span><span>{{ formatKRW(c.amount) }}</span>
      </span>
      <span v-if="summary.moreCats > 0" class="tsp-more">외 {{ summary.moreCats }}개 카테고리</span>
      <span class="tsp-sec">금액 큰 순</span>
      <span v-for="t in summary.biggest" :key="t.id" class="tsp-row">
        <span class="tsp-desc">{{ formatDate(t.date) }} {{ t.description }}</span><span>{{ formatKRW(t.amount) }}</span>
      </span>
    </span>
  </span>
</template>

<style scoped>
.tsp { position: relative; display: inline-block; outline: none; }
.tsp-block { display: block; }
.tsp-block > :first-child { height: 100%; }
.tsp-pop {
  display: none; position: absolute; z-index: 40; left: 0; min-width: 260px; max-width: 340px;
  flex-direction: column; gap: 3px; padding: 10px 12px; border-radius: 12px;
  background: #0f172a; color: #e2e8f0; font-size: 12px; font-weight: 400; white-space: normal;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.28); text-align: left;
}
.tsp-bottom { top: calc(100% + 6px); }
.tsp-top { bottom: calc(100% + 6px); }
.tsp:hover .tsp-pop, .tsp:focus .tsp-pop, .tsp:focus-within .tsp-pop { display: flex; }
.tsp-title { font-size: 12.5px; color: #fff; margin-bottom: 2px; }
.tsp-sec { margin-top: 4px; color: #94a3b8; font-size: 11px; }
.tsp-row { display: flex; justify-content: space-between; gap: 12px; font-variant-numeric: tabular-nums; }
.tsp-desc { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tsp-more { color: #94a3b8; font-size: 11px; }
</style>
