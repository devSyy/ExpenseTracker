<script setup lang="ts">
// 손익 막대 그래프(SVG) — 양수 초록 / 음수 빨강 + 0선, 강조 막대(손익분기 등). 그래프 6.
// 화면 실제 폭으로 그려 휴대폰에서도 글자 크기가 유지된다.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

const props = withDefaults(defineProps<{
  values: number[]
  xLabels: string[]
  /** 예상 구간(빗금) */
  projected?: boolean[]
  /** 테두리로 강조할 막대 */
  highlight?: number | null
  format: (n: number) => string
  chartLabel: string
  height?: number
}>(), { height: 220, projected: () => [], highlight: null })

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
const n = computed(() => props.values.length)
const lo = computed(() => Math.min(0, ...props.values))
const hi = computed(() => Math.max(0, ...props.values, 1))
const Y = (v: number) => PAD.t + (1 - (v - lo.value) / (hi.value - lo.value || 1)) * (H.value - PAD.t - PAD.b)
const slot = computed(() => (W.value - PAD.l - PAD.r) / Math.max(1, n.value))
const barW = computed(() => Math.max(3, Math.min(30, slot.value * 0.66)))
const X = (i: number) => PAD.l + slot.value * i + (slot.value - barW.value) / 2
const short = (v: number) => {
  const a = Math.abs(v)
  const s = a >= 1e8 ? `${(a / 1e8).toFixed(1).replace(/\.0$/, '')}억` : a >= 1e4 ? `${Math.round(a / 1e4).toLocaleString('ko-KR')}만` : String(Math.round(a))
  return (v < 0 ? '−' : '') + s
}
const labelEvery = computed(() => Math.max(1, Math.ceil(n.value / Math.max(2, Math.floor((W.value - PAD.l) / 40)))))
const hover = ref<number | null>(null)
const uid = `plh-${Math.random().toString(36).slice(2, 8)}`
</script>

<template>
  <div ref="wrap" class="relative">
    <svg :viewBox="`0 0 ${W} ${H}`" class="w-full h-auto touch-pan-y select-none" role="img" :aria-label="chartLabel" @pointerleave="hover = null">
      <defs>
        <pattern :id="uid" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="6" stroke="white" stroke-width="2" stroke-opacity="0.7" />
        </pattern>
      </defs>
      <line :x1="PAD.l" :x2="W - PAD.r" :y1="Y(hi)" :y2="Y(hi)" class="stroke-slate-100" />
      <line :x1="PAD.l" :x2="W - PAD.r" :y1="Y(lo)" :y2="Y(lo)" class="stroke-slate-100" />
      <text :x="PAD.l - 6" :y="Y(hi) + 4" text-anchor="end" font-size="11" class="fill-slate-400">{{ short(hi) }}</text>
      <text v-if="lo < 0" :x="PAD.l - 6" :y="Y(lo) + 4" text-anchor="end" font-size="11" class="fill-slate-400">{{ short(lo) }}</text>
      <text :x="PAD.l - 6" :y="Y(0) + 4" text-anchor="end" font-size="11" class="fill-slate-500">0</text>
      <g v-for="(v, i) in values" :key="i" @pointerenter="hover = i" @pointerdown="hover = i">
        <rect :x="PAD.l + slot * i" :y="PAD.t" :width="slot" :height="H - PAD.t - PAD.b" :class="hover === i ? 'fill-slate-100' : 'fill-transparent'" />
        <rect :x="X(i)" :y="Math.min(Y(v), Y(0))" :width="barW" :height="Math.abs(Y(v) - Y(0))" :fill="v >= 0 ? '#0f766e' : '#e11d48'" :fill-opacity="projected[i] ? 0.6 : 1"
          :stroke="highlight === i ? '#0f172a' : 'none'" stroke-width="2" />
        <rect v-if="projected[i]" :x="X(i)" :y="Math.min(Y(v), Y(0))" :width="barW" :height="Math.abs(Y(v) - Y(0))" :fill="`url(#${uid})`" />
        <text v-if="i % labelEvery === 0" :x="X(i) + barW / 2" :y="H - 8" text-anchor="middle" font-size="11" class="fill-slate-400">{{ xLabels[i] }}</text>
      </g>
      <line :x1="PAD.l" :x2="W - PAD.r" :y1="Y(0)" :y2="Y(0)" class="stroke-slate-500" />
    </svg>
    <div
      v-if="hover !== null"
      :class="['absolute top-1 rounded-md bg-slate-900/90 text-white text-xs px-2.5 py-1.5 tabular-nums pointer-events-none', hover > n / 2 ? 'left-14' : 'right-2']"
    >
      <div class="font-bold">{{ xLabels[hover] }}{{ projected[hover] ? ' (예상)' : '' }}</div>
      <div>{{ format(values[hover]) }}</div>
    </div>
  </div>
</template>
