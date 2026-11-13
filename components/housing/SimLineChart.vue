<script setup lang="ts">
// 시뮬레이션용 SVG 선 그래프 — 실제는 실선, 예측은 점선(dashed). 밴드(최저~최고 범위)와 영역 채우기 지원.
// 마우스를 올리면 그 지점의 값을 모두 보여 준다. 범례는 항상 화면에 보인다.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

export interface ChartSeries {
  key: string
  label: string
  color: string
  values: number[]
  dashed?: boolean
  /** 0선까지 반투명 영역 */
  area?: boolean
  width?: number
}

const props = withDefaults(defineProps<{
  series: ChartSeries[]
  xLabels: string[]
  band?: { lower: number[]; upper: number[]; color: string; label: string } | null
  format: (n: number) => string
  height?: number
  chartLabel: string
  /** 아래 축에 보일 눈금 간격(인덱스 단위). 기본: 대략 6개 */
  tickEvery?: number
  /** 세로 기준선(예: 오늘) */
  markerIndex?: number | null
  markerLabel?: string
}>(), { height: 240, band: null, tickEvery: 0, markerIndex: null, markerLabel: '' })

// 그리는 폭 = 실제 화면 폭(글자가 휴대폰에서 작아지지 않게). 처음엔 720으로 그린 뒤 측정해 바꾼다
const wrap = ref<HTMLElement | null>(null)
const width = ref(720)
let ro: ResizeObserver | null = null
onMounted(() => {
  if (!wrap.value || typeof ResizeObserver === 'undefined') return
  ro = new ResizeObserver(([e]) => { const w = Math.round(e.contentRect.width); if (w > 0) width.value = Math.max(280, w) })
  ro.observe(wrap.value)
})
onBeforeUnmount(() => ro?.disconnect())
const W = computed(() => width.value)
const PAD = { l: 52, r: 10, t: 12, b: 26 }
const H = computed(() => (width.value < 480 ? Math.round(props.height * 0.85) : props.height))
const n = computed(() => props.xLabels.length)

const range = computed(() => {
  const all = [...props.series.flatMap((s) => s.values), ...(props.band ? [...props.band.lower, ...props.band.upper] : [])].filter(Number.isFinite)
  let lo = Math.min(0, ...all), hi = Math.max(0, ...all)
  if (hi === lo) hi = lo + 1
  const pad = (hi - lo) * 0.06
  return { lo: lo < 0 ? lo - pad : lo, hi: hi + pad }
})
const X = (i: number) => PAD.l + (n.value > 1 ? (i / (n.value - 1)) : 0) * (W.value - PAD.l - PAD.r)
const Y = (v: number) => PAD.t + (1 - (v - range.value.lo) / (range.value.hi - range.value.lo)) * (H.value - PAD.t - PAD.b)
// 값이 NaN인 칸은 비워 두고 다음 값에서 선을 새로 시작한다(실제/예상 구간 나누기)
const line = (vals: number[]) => {
  let out = '', pen = false
  vals.forEach((v, i) => {
    if (!Number.isFinite(v)) { pen = false; return }
    out += `${pen ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)} `
    pen = true
  })
  return out.trim()
}
const finiteIdx = (vals: number[]) => vals.map((v, i) => (Number.isFinite(v) ? i : -1)).filter((i) => i >= 0)
const areaPath = (vals: number[]) => {
  const idx = finiteIdx(vals)
  if (!idx.length) return ''
  return `${line(vals)} L${X(idx[idx.length - 1]).toFixed(1)},${Y(0).toFixed(1)} L${X(idx[0]).toFixed(1)},${Y(0).toFixed(1)} Z`
}
const bandPath = computed(() => {
  const b = props.band
  if (!b) return ''
  const idx = b.upper.map((_, i) => i).filter((i) => Number.isFinite(b.upper[i]) && Number.isFinite(b.lower[i]))
  if (idx.length < 2) return ''
  const up = idx.map((i, k) => `${k ? 'L' : 'M'}${X(i).toFixed(1)},${Y(b.upper[i]).toFixed(1)}`).join(' ')
  const down = [...idx].reverse().map((i) => `L${X(i).toFixed(1)},${Y(b.lower[i]).toFixed(1)}`).join(' ')
  return `${up} ${down} Z`
})

const yTicks = computed(() => {
  const { lo, hi } = range.value
  const step = niceStep((hi - lo) / 4)
  const out: number[] = []
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(v)
  return out
})
function niceStep(raw: number) {
  const p = Math.pow(10, Math.floor(Math.log10(raw || 1)))
  const f = raw / p
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p
}
const xTicks = computed(() => {
  // 글자(약 56px)가 겹치지 않을 만큼만 눈금을 둔다
  const maxTicks = Math.max(2, Math.floor((W.value - PAD.l - PAD.r) / 64))
  let every = Math.max(props.tickEvery || 1, Math.ceil((n.value - 1) / (maxTicks - 1)))
  if (props.tickEvery) every = Math.ceil(every / props.tickEvery) * props.tickEvery
  const out: number[] = []
  for (let i = 0; i < n.value; i += every) out.push(i)
  // 마지막 눈금이 직전 눈금과 너무 가까우면 직전 것을 뺀다
  if (out[out.length - 1] !== n.value - 1) {
    if (n.value - 1 - out[out.length - 1] < every * 0.8 && out.length > 1) out.pop()
    out.push(n.value - 1)
  }
  return out
})
/** 축 숫자: 억/만 단위로 짧게 */
const short = (v: number) => {
  const a = Math.abs(v)
  if (a >= 1e8) return `${(v / 1e8).toFixed(a >= 1e9 ? 0 : 1).replace(/\.0$/, '')}억`
  if (a >= 1e4) return `${Math.round(v / 1e4).toLocaleString('ko-KR')}만`
  return String(Math.round(v))
}

const hover = ref<number | null>(null)
const svgEl = ref<SVGSVGElement | null>(null)
function onMove(e: PointerEvent) {
  const el = svgEl.value
  if (!el || n.value < 2) return
  const rect = el.getBoundingClientRect()
  const x = ((e.clientX - rect.left) / rect.width) * W.value
  const i = Math.round(((x - PAD.l) / (W.value - PAD.l - PAD.r)) * (n.value - 1))
  hover.value = Math.max(0, Math.min(n.value - 1, i))
}
</script>

<template>
  <div>
    <div class="flex flex-wrap gap-x-4 gap-y-1 mb-2 text-xs text-slate-600">
      <span v-for="s in series" :key="s.key" class="inline-flex items-center gap-1.5">
        <svg width="18" height="8" aria-hidden="true"><line x1="0" y1="4" x2="18" y2="4" :stroke="s.color" stroke-width="2.5" :stroke-dasharray="s.dashed ? '4 3' : undefined" /></svg>
        {{ s.label }}
      </span>
      <span v-if="band" class="inline-flex items-center gap-1.5">
        <span class="inline-block w-4 h-2.5 rounded-sm" :style="{ background: band.color, opacity: 0.25 }" />{{ band.label }}
      </span>
    </div>
    <div ref="wrap" class="relative">
      <svg
        ref="svgEl" :viewBox="`0 0 ${W} ${H}`" class="w-full h-auto touch-pan-y select-none" role="img" :aria-label="chartLabel"
        @pointermove="onMove" @pointerdown="onMove" @pointerleave="hover = null"
      >
        <g>
          <line v-for="t in yTicks" :key="t" :x1="PAD.l" :x2="W - PAD.r" :y1="Y(t)" :y2="Y(t)" :class="t === 0 ? 'stroke-slate-400' : 'stroke-slate-100'" />
          <text v-for="t in yTicks" :key="'l' + t" :x="PAD.l - 6" :y="Y(t) + 4" text-anchor="end" font-size="11" class="fill-slate-400">{{ short(t) }}</text>
        </g>
        <path v-if="band" :d="bandPath" :fill="band.color" fill-opacity="0.18" stroke="none" />
        <template v-for="s in series" :key="s.key">
          <path v-if="s.area" :d="areaPath(s.values)" :fill="s.color" fill-opacity="0.12" stroke="none" />
          <path :d="line(s.values)" fill="none" :stroke="s.color" :stroke-width="s.width ?? 2" :stroke-dasharray="s.dashed ? '6 4' : undefined" stroke-linejoin="round" />
        </template>
        <g v-if="markerIndex !== null && markerIndex >= 0 && markerIndex < n">
          <line :x1="X(markerIndex)" :x2="X(markerIndex)" :y1="PAD.t" :y2="H - PAD.b" class="stroke-slate-500" stroke-width="1" />
          <text :x="X(markerIndex) + 4" :y="PAD.t + 10" font-size="11" class="fill-slate-600" font-weight="700">{{ markerLabel }}</text>
        </g>
        <text v-for="i in xTicks" :key="'x' + i" :x="X(i)" :y="H - 6" :text-anchor="i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'" font-size="11" class="fill-slate-400">{{ xLabels[i] }}</text>
        <g v-if="hover !== null">
          <line :x1="X(hover)" :x2="X(hover)" :y1="PAD.t" :y2="H - PAD.b" class="stroke-slate-400" stroke-dasharray="2 3" />
          <template v-for="s in series" :key="'d' + s.key">
            <circle v-if="Number.isFinite(s.values[hover])" :cx="X(hover)" :cy="Y(s.values[hover])" r="4" fill="white" :stroke="s.color" stroke-width="2" />
          </template>
        </g>
      </svg>
      <div
        v-if="hover !== null"
        :class="['absolute top-1 rounded-md bg-slate-900/90 text-white text-xs px-2.5 py-1.5 tabular-nums pointer-events-none space-y-0.5', X(hover) > W / 2 ? 'left-16' : 'right-2']"
      >
        <div class="font-bold">{{ xLabels[hover] }}</div>
        <div v-for="s in series.filter((x) => Number.isFinite(x.values[hover!]))" :key="'t' + s.key" class="flex items-center gap-1.5">
          <span class="inline-block w-2 h-2 rounded-full" :style="{ background: s.color }" />{{ s.label }} {{ format(s.values[hover]) }}
        </div>
        <div v-if="band && Number.isFinite(band.lower[hover])" class="text-slate-300">{{ band.label }} {{ format(band.lower[hover]) }} ~ {{ format(band.upper[hover]) }}</div>
      </div>
    </div>
  </div>
</template>
