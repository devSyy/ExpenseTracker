<script setup lang="ts">
// 누적 막대 그래프(SVG) — 연도별 원금/이자, 월별 현금흐름 등. 예상(projected) 막대는 빗금으로 구분한다.
// 화면 실제 폭으로 그려 휴대폰에서도 글자 크기가 유지된다.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

export interface BarStack { key: string; label: string; color: string; values: number[] }

const props = withDefaults(defineProps<{
  stacks: BarStack[]
  xLabels: string[]
  /** 막대별 예상 여부 — true면 반투명+빗금 */
  projected?: boolean[]
  format: (n: number) => string
  chartLabel: string
  height?: number
}>(), { height: 220, projected: () => [] })

const wrap = ref<HTMLElement | null>(null)
const width = ref(720)
let ro: ResizeObserver | null = null
onMounted(() => {
  if (!wrap.value || typeof ResizeObserver === 'undefined') return
  ro = new ResizeObserver(([e]) => { const w = Math.round(e.contentRect.width); if (w > 0) width.value = Math.max(280, w) })
  ro.observe(wrap.value)
})
onBeforeUnmount(() => ro?.disconnect())

const PAD = { l: 52, r: 8, t: 10, b: 26 }
const W = computed(() => width.value)
const H = computed(() => (width.value < 480 ? Math.round(props.height * 0.85) : props.height))
const n = computed(() => props.xLabels.length)
const totals = computed(() => props.xLabels.map((_, i) => props.stacks.reduce((s, st) => s + Math.max(0, st.values[i] ?? 0), 0)))
const max = computed(() => {
  const m = Math.max(1, ...totals.value)
  const p = Math.pow(10, Math.floor(Math.log10(m)))
  return Math.ceil(m / p) * p
})
const slot = computed(() => (W.value - PAD.l - PAD.r) / Math.max(1, n.value))
const barW = computed(() => Math.max(3, Math.min(36, slot.value * 0.68)))
const X = (i: number) => PAD.l + slot.value * i + (slot.value - barW.value) / 2
const Y = (v: number) => PAD.t + (1 - v / max.value) * (H.value - PAD.t - PAD.b)
const rects = computed(() => props.xLabels.map((_, i) => {
  let acc = 0
  return props.stacks.map((st) => {
    const v = Math.max(0, st.values[i] ?? 0)
    const r = { key: st.key, color: st.color, x: X(i), y: Y(acc + v), h: Y(acc) - Y(acc + v) }
    acc += v
    return r
  })
}))
const yTicks = computed(() => [0, 0.5, 1].map((f) => f * max.value))
const short = (v: number) => (v >= 1e8 ? `${(v / 1e8).toFixed(1).replace(/\.0$/, '')}억` : v >= 1e4 ? `${Math.round(v / 1e4).toLocaleString('ko-KR')}만` : String(Math.round(v)))
const labelEvery = computed(() => Math.max(1, Math.ceil(n.value / Math.max(2, Math.floor((W.value - PAD.l) / 48)))))
const hover = ref<number | null>(null)
const uid = `hatch-${Math.random().toString(36).slice(2, 8)}`
</script>

<template>
  <div>
    <div class="flex flex-wrap gap-x-4 gap-y-1 mb-2 text-xs text-slate-600">
      <span v-for="s in stacks" :key="s.key" class="inline-flex items-center gap-1.5">
        <span class="inline-block w-3 h-3 rounded-sm" :style="{ background: s.color }" />{{ s.label }}
      </span>
      <span v-if="projected.some(Boolean)" class="inline-flex items-center gap-1.5 text-slate-500">
        <span class="inline-block w-3 h-3 rounded-sm bg-slate-300 opacity-60" />예상
      </span>
    </div>
    <div ref="wrap" class="relative">
      <svg :viewBox="`0 0 ${W} ${H}`" class="w-full h-auto touch-pan-y select-none" role="img" :aria-label="chartLabel" @pointerleave="hover = null">
        <defs>
          <pattern :id="uid" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" stroke="white" stroke-width="2" stroke-opacity="0.7" />
          </pattern>
        </defs>
        <line v-for="t in yTicks" :key="t" :x1="PAD.l" :x2="W - PAD.r" :y1="Y(t)" :y2="Y(t)" :class="t === 0 ? 'stroke-slate-300' : 'stroke-slate-100'" />
        <text v-for="t in yTicks" :key="'l' + t" :x="PAD.l - 6" :y="Y(t) + 4" text-anchor="end" font-size="11" class="fill-slate-400">{{ short(t) }}</text>
        <g v-for="(bar, i) in rects" :key="i" @pointerenter="hover = i" @pointerdown="hover = i">
          <rect :x="PAD.l + slot * i" :y="PAD.t" :width="slot" :height="H - PAD.t - PAD.b" :class="hover === i ? 'fill-slate-100' : 'fill-transparent'" />
          <template v-for="r in bar" :key="r.key">
            <rect v-if="r.h > 0" :x="r.x" :y="r.y" :width="barW" :height="r.h" :fill="r.color" :fill-opacity="projected[i] ? 0.55 : 1" />
            <rect v-if="r.h > 0 && projected[i]" :x="r.x" :y="r.y" :width="barW" :height="r.h" :fill="`url(#${uid})`" />
          </template>
          <text v-if="i % labelEvery === 0" :x="X(i) + barW / 2" :y="H - 8" text-anchor="middle" font-size="11" class="fill-slate-400">{{ xLabels[i] }}</text>
        </g>
      </svg>
      <div
        v-if="hover !== null"
        :class="['absolute top-1 rounded-md bg-slate-900/90 text-white text-xs px-2.5 py-1.5 tabular-nums pointer-events-none space-y-0.5', hover > n / 2 ? 'left-14' : 'right-2']"
      >
        <div class="font-bold">{{ xLabels[hover] }}{{ projected[hover] ? ' (예상)' : '' }}</div>
        <div v-for="s in stacks" :key="s.key" class="flex items-center gap-1.5">
          <span class="inline-block w-2 h-2 rounded-full" :style="{ background: s.color }" />{{ s.label }} {{ format(s.values[hover] ?? 0) }}
        </div>
        <div class="border-t border-white/20 pt-0.5">합계 {{ format(totals[hover]) }}</div>
      </div>
    </div>
  </div>
</template>
