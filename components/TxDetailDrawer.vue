<script setup lang="ts">
// 거래 상세 서랍 — 태그, 메모를 한 곳에서 편집한다.
// 태그는 거래 id로 따로 저장되고(useTxMeta), 메모는 거래의 note 필드이므로 부모가 저장을 맡는다.
import { computed, ref, watch } from 'vue'
import { useTxMeta, normalizeTag } from '~/composables/useTxMeta'
import { useExpenses } from '~/composables/useExpenses'

const props = defineProps<{
  modelValue: boolean
  txId: string
  title: string
  subtitle?: string
  note?: string
  /** 메모를 이 서랍에서 편집할 수 있는지 */
  noteEditable?: boolean
  /**
   * 메모 저장 후 안내 문구. 메모를 어디에 쓰는지는 부모가 정하므로(대시보드 거래는 명시 저장, 수입/지출 항목은 즉시 저장)
   * 실제 동작에 맞는 문구를 부모가 넘긴다. 생략하면 즉시 저장으로 본다.
   */
  noteSavedMessage?: string
}>()
const emit = defineEmits<{ (e: 'update:modelValue', v: boolean): void; (e: 'save-note', v: string): void }>()

const meta = useTxMeta()
const tags = computed(() => (props.txId ? meta.tagsOf(props.txId) : []))
const input = ref('')
const noteText = ref('')
const message = ref<{ kind: 'ok' | 'err'; text: string } | null>(null)

watch(() => [props.modelValue, props.txId], () => { noteText.value = props.note ?? ''; input.value = ''; message.value = null }, { immediate: true })

const suggestions = computed(() => {
  const q = normalizeTag(input.value).toLowerCase()
  return meta.allTags.value.filter((t) => !tags.value.includes(t.name) && (!q || t.name.toLowerCase().includes(q))).slice(0, 8)
})

function addTag(raw: string) {
  const parts = raw.split(/[,\s]+/).map(normalizeTag).filter(Boolean)
  if (parts.length === 0) return
  meta.setTags(props.txId, [...tags.value, ...parts])
  input.value = ''
}
function removeTag(t: string) { meta.setTags(props.txId, tags.value.filter((x) => x !== t)) }
function onKey(e: KeyboardEvent) {
  if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag(input.value) }
  else if (e.key === 'Backspace' && !input.value && tags.value.length) removeTag(tags.value[tags.value.length - 1])
}

// 일회성 표시 — 대시보드 거래 id일 때만 (수입/지출 관리 항목 id면 찾지 못해 숨긴다; 미러 행은 거래내역에서 표시)
const { transactions, oneOffIds, setOneOff } = useExpenses()
const isDashboardTx = computed(() => !!props.txId && transactions.value.some((t) => t.id === props.txId))
const oneOff = computed(() => oneOffIds.value.has(props.txId))
function toggleOneOff(on: boolean) {
  if (setOneOff(props.txId, on)) message.value = { kind: 'ok', text: on ? '일회성 지출로 표시했습니다 (거래내역에서 저장 필요)' : '일회성 표시를 해제했습니다 (거래내역에서 저장 필요)' }
  else message.value = { kind: 'err', text: '거래를 찾지 못했습니다' }
}

const close = () => emit('update:modelValue', false)
function saveNote() { emit('save-note', noteText.value.trim()) ; message.value = { kind: 'ok', text: props.noteSavedMessage ?? '메모를 저장했습니다' } }
</script>

<template>
  <Teleport to="body">
    <transition name="fade">
      <div v-if="modelValue" class="fixed inset-0 z-[60] flex justify-end" role="dialog" aria-modal="true" :aria-label="title" @keydown.esc="close">
        <div class="absolute inset-0 bg-slate-900/40" @click="close"></div>
        <aside class="relative w-full max-w-md h-full bg-white shadow-2xl flex flex-col">
          <header class="px-5 py-4 border-b border-slate-200 flex items-start gap-3">
            <div class="flex-1 min-w-0">
              <div class="text-xs text-slate-500">거래 상세</div>
              <h3 class="font-extrabold text-slate-900 truncate">{{ title }}</h3>
              <p v-if="subtitle" class="text-xs text-slate-500 truncate">{{ subtitle }}</p>
            </div>
            <button type="button" class="w-9 h-9 grid place-items-center rounded-lg text-slate-400 hover:bg-slate-100" aria-label="닫기" @click="close">✕</button>
          </header>

          <div class="flex-1 overflow-y-auto px-5 py-4 space-y-6">
            <!-- 태그 -->
            <section>
              <div class="x-label mb-1.5">태그 <span class="font-medium text-slate-400">· 카테고리와 별개로 묶어 보기 (예: #여행 #경조사 #환불)</span></div>
              <div class="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-300 px-2 py-1.5 focus-within:ring-2 focus-within:ring-brand-500/30 focus-within:border-brand-500">
                <span v-for="t in tags" :key="t" class="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full bg-brand-50 text-brand-700 text-xs font-bold">#{{ t }}<button type="button" class="w-4 h-4 grid place-items-center rounded-full hover:bg-white" :aria-label="t + ' 삭제'" @click="removeTag(t)">✕</button></span>
                <input v-model="input" type="text" class="flex-1 min-w-[6rem] !border-0 !ring-0 !p-1 text-sm focus:outline-none" placeholder="태그 입력 후 Enter" @keydown="onKey" @blur="addTag(input)" />
              </div>
              <div v-if="suggestions.length" class="flex flex-wrap gap-1.5 mt-2">
                <button v-for="s in suggestions" :key="s.name" type="button" class="x-chip hover:bg-brand-50 hover:text-brand-700" @mousedown.prevent="addTag(s.name)">#{{ s.name }} <span class="text-slate-400 font-medium">{{ s.count }}</span></button>
              </div>
            </section>

            <!-- 일회성 -->
            <section v-if="isDashboardTx">
              <label class="flex items-start gap-2.5 rounded-lg border border-slate-200 px-3 py-2.5 cursor-pointer hover:bg-slate-50">
                <input type="checkbox" class="mt-0.5" :checked="oneOff" @change="toggleOneOff(($event.target as HTMLInputElement).checked)" />
                <span>
                  <span class="block text-sm font-bold text-slate-800">일회성 지출</span>
                  <span class="block text-xs text-slate-500">여행·가전처럼 매달 반복되지 않는 지출. 합계에는 그대로 남고, 월 리포트·지출 추이에서 '정상 기준선'을 볼 때만 뺍니다. (지출제외와 다릅니다)</span>
                </span>
              </label>
            </section>

            <!-- 주택: 대출 상환 분할 · 보유비용 연결 (주택이 등록돼 있을 때만) -->
            <HousingTxHousingLink v-if="txId" :tx-id="txId" @message="(k, t) => (message = { kind: k, text: t })" />

            <!-- 메모 -->
            <section>
              <div class="x-label mb-1.5">메모</div>
              <template v-if="noteEditable">
                <textarea v-model="noteText" rows="3" class="x-input" placeholder="거래에 대한 메모"></textarea>
                <div class="flex justify-end mt-2"><button type="button" class="x-btn-sm" :disabled="noteText.trim() === (note ?? '').trim()" @click="saveNote">메모 저장</button></div>
              </template>
              <p v-else class="text-sm text-slate-600 whitespace-pre-line rounded-lg bg-slate-50 px-3 py-2">{{ note || '메모 없음' }}</p>
            </section>

            <p v-if="message" class="text-sm rounded-lg px-3 py-2" :class="message.kind === 'ok' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'">{{ message.text }}</p>
          </div>
        </aside>
      </div>
    </transition>
  </Teleport>
</template>
