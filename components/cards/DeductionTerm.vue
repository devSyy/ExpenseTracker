<script setup lang="ts">
// 소득공제 요약의 용어 라벨 — 누르면 그 항목의 설명·계산 과정을 팝업으로 보여 준다.
// 내용은 utils/deductionExplain.ts가 만든다(이미 계산된 결과만 읽음). 분석: docs/소득공제_용어설명팝업_분석_2026-11-15.md
//  - 클릭/탭으로 연다(호버 아님) · 한 번에 하나만 · 바깥 클릭·Esc로 닫고 버튼으로 포커스를 돌려준다
//  - body로 띄워(Teleport) 부모 overflow·그리드에 잘리지 않게. 640px 미만은 아래쪽 시트
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { explainDeduction, type ExplainInput, type ExplainLink, type TermKey } from '~/utils/deductionExplain'

const props = defineProps<{
  k: TermKey
  /** 설명에 쓸 값 — 없으면(근로자 없음 등) 버튼만 비활성 */
  input: ExplainInput | null
}>()
const emit = defineEmits<{ (e: 'view', v: 'review' | 'rules' | 'dual'): void }>()

// 한 번에 하나만 열리게 — 모든 인스턴스가 공유
const openKey = useState<string | null>('deduction-term-open', () => null)
const uid = `dt-${props.k}-${Math.random().toString(36).slice(2, 8)}`
const open = computed(() => openKey.value === uid)

const btn = ref<HTMLElement | null>(null)
const pop = ref<HTMLElement | null>(null)
const pos = ref<{ top: number; left: number; sheet: boolean; above: boolean }>({ top: 0, left: 0, sheet: false, above: false })
const WIDTH = 340

const ex = computed(() => (props.input ? explainDeduction(props.k, props.input) : null))

function place() {
  const b = btn.value?.getBoundingClientRect()
  if (!b) return
  const vw = window.innerWidth, vh = window.innerHeight
  if (vw < 640) { pos.value = { top: 0, left: 0, sheet: true, above: false }; return }
  const h = pop.value?.offsetHeight ?? 320
  const above = b.bottom + 8 + h > vh && b.top - 8 - h > 0
  const top = above ? b.top - 8 - h : b.bottom + 8
  const left = Math.min(Math.max(12, b.left), vw - WIDTH - 12)
  pos.value = { top, left, sheet: false, above }
}

async function toggle() {
  if (!ex.value) return
  if (open.value) { close(); return }
  openKey.value = uid
  await nextTick()
  place()
  await nextTick()
  place() // 높이가 정해진 뒤 위/아래 다시 판단
  pop.value?.focus()
}
function close(returnFocus = true) {
  if (openKey.value === uid) openKey.value = null
  if (returnFocus) btn.value?.focus()
}

function onDocPointer(e: PointerEvent) {
  const t = e.target as Node | null
  if (!t || pop.value?.contains(t) || btn.value?.contains(t)) return
  close(false)
}
function onKey(e: KeyboardEvent) { if (e.key === 'Escape') { e.preventDefault(); close() } }
function onViewport() { place() }

watch(open, (v) => {
  if (v) {
    document.addEventListener('pointerdown', onDocPointer, true)
    document.addEventListener('keydown', onKey)
    window.addEventListener('resize', onViewport)
    window.addEventListener('scroll', onViewport, true)
  } else {
    detach()
  }
})
function detach() {
  document.removeEventListener('pointerdown', onDocPointer, true)
  document.removeEventListener('keydown', onKey)
  window.removeEventListener('resize', onViewport)
  window.removeEventListener('scroll', onViewport, true)
}
onBeforeUnmount(() => { detach(); if (openKey.value === uid) openKey.value = null })

function onLink(l: ExplainLink) {
  close(false)
  if (l.view) emit('view', l.view)
  else if (l.to) navigateTo(l.to)
}
</script>

<template>
  <button
    ref="btn"
    type="button"
    class="dt-btn"
    :class="{ 'dt-on': open }"
    :aria-expanded="open"
    :aria-controls="open ? uid : undefined"
    :disabled="!ex"
    :title="ex ? `${ex.title} 설명 보기` : undefined"
    data-test="deduction-term"
    :data-term="k"
    @click="toggle"
  ><slot /><span class="dt-i" aria-hidden="true">ⓘ</span></button>

  <Teleport to="body">
    <div v-if="open && ex && pos.sheet" class="fixed inset-0 z-[60] bg-slate-900/30" aria-hidden="true"></div>
    <div
      v-if="open && ex"
      :id="uid"
      ref="pop"
      role="dialog"
      :aria-labelledby="`${uid}-t`"
      tabindex="-1"
      data-test="deduction-term-pop"
      :class="['dt-pop', pos.sheet ? 'dt-sheet' : '']"
      :style="pos.sheet ? undefined : { top: pos.top + 'px', left: pos.left + 'px', width: WIDTH + 'px' }"
    >
      <div class="flex items-start justify-between gap-2">
        <div>
          <h4 :id="`${uid}-t`" class="font-semibold text-slate-900 text-sm">{{ ex.title }}</h4>
          <p class="text-[10px] text-slate-400 mt-0.5">{{ ex.basis }}</p>
        </div>
        <button type="button" class="text-slate-400 hover:text-slate-700 text-lg leading-none px-1" aria-label="닫기" @click="close()">×</button>
      </div>
      <p class="mt-2 text-xs text-slate-700 leading-relaxed">{{ ex.summary }}</p>

      <dl v-if="ex.rows.length" class="mt-2.5 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs">
        <div
          v-for="(r, i) in ex.rows"
          :key="i"
          :class="['flex justify-between gap-3 py-0.5', r.strong ? 'font-semibold text-slate-900 border-t border-slate-200 mt-0.5 pt-1' : '', r.muted ? 'text-slate-400' : 'text-slate-600', r.active ? 'text-blue-700 font-semibold' : '']"
        >
          <!-- 값이 길면(한도 구간 설명) 라벨은 한 줄로 두고 값이 줄바꿈한다 -->
          <dt :class="r.value.length > 16 ? 'shrink-0 whitespace-nowrap' : 'min-w-0'">{{ r.active ? '▸ ' : '' }}{{ r.label }}</dt>
          <dd :class="['tabular-nums text-right', r.value.length > 16 ? 'min-w-0' : 'shrink-0']">{{ r.value }}</dd>
        </div>
      </dl>

      <p v-if="ex.formula" class="mt-2 text-[11px] text-slate-500 leading-relaxed"><span class="font-semibold text-slate-600">계산식</span> {{ ex.formula }}</p>

      <ul v-if="ex.notes.length" class="mt-2 space-y-1 text-[11px] text-slate-500 leading-relaxed list-disc pl-4">
        <li v-for="(n, i) in ex.notes" :key="i">{{ n }}</li>
      </ul>

      <div v-if="ex.links.length" class="mt-2.5 flex flex-wrap gap-1.5">
        <button v-for="l in ex.links" :key="l.label" type="button" class="text-[11px] text-blue-700 underline" @click="onLink(l)">{{ l.label }} →</button>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.dt-btn {
  display: inline-flex;
  align-items: baseline;
  gap: 0.15rem;
  font: inherit;
  color: inherit;
  text-align: left;
  cursor: help;
  text-decoration: underline dotted rgb(148 163 184);
  text-underline-offset: 3px;
  border-radius: 0.25rem;
}
.dt-btn:hover:not(:disabled), .dt-on { color: rgb(29 78 216); text-decoration-color: currentColor; }
.dt-btn:focus-visible { outline: 2px solid rgb(59 130 246); outline-offset: 2px; }
.dt-btn:disabled { cursor: default; text-decoration: none; }
.dt-i { font-size: 0.85em; color: rgb(148 163 184); }
.dt-pop {
  position: fixed;
  z-index: 61;
  max-height: min(70vh, 32rem);
  overflow-y: auto;
  background: white;
  border: 1px solid rgb(226 232 240);
  border-radius: 0.75rem;
  box-shadow: 0 10px 30px -8px rgb(15 23 42 / 0.25);
  padding: 0.75rem 0.85rem;
  outline: none;
}
.dt-sheet {
  left: 0;
  right: 0;
  bottom: 0;
  max-height: 75vh;
  border-radius: 1rem 1rem 0 0;
  padding: 1rem 1rem calc(1rem + env(safe-area-inset-bottom));
}
</style>
