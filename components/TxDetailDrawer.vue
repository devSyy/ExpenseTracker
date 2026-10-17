<script setup lang="ts">
// 거래 상세 서랍 — 태그, 메모, 영수증 사진을 한 곳에서 편집한다.
// 태그·영수증은 거래 id로 따로 저장되고(useTxMeta), 메모는 거래의 note 필드이므로 부모가 저장을 맡는다.
import { computed, ref, watch } from 'vue'
import { useTxMeta, compressImage, normalizeTag, MAX_RECEIPTS_PER_TX } from '~/composables/useTxMeta'

const props = defineProps<{
  modelValue: boolean
  txId: string
  title: string
  subtitle?: string
  note?: string
  /** 메모를 이 서랍에서 편집할 수 있는지 */
  noteEditable?: boolean
}>()
const emit = defineEmits<{ (e: 'update:modelValue', v: boolean): void; (e: 'save-note', v: string): void }>()

const meta = useTxMeta()
const tags = computed(() => (props.txId ? meta.tagsOf(props.txId) : []))
const receipts = computed(() => (props.txId ? meta.receiptsOf(props.txId) : []))
const input = ref('')
const noteText = ref('')
const busy = ref(false)
const message = ref<{ kind: 'ok' | 'err'; text: string } | null>(null)
const zoom = ref<string | null>(null)

watch(() => [props.modelValue, props.txId], () => { noteText.value = props.note ?? ''; input.value = ''; message.value = null; zoom.value = null }, { immediate: true })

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

async function onFiles(e: Event) {
  const el = e.target as HTMLInputElement
  const files = Array.from(el.files ?? [])
  el.value = ''
  if (files.length === 0) return
  busy.value = true; message.value = null
  let added = 0
  for (const f of files) {
    if (receipts.value.length >= MAX_RECEIPTS_PER_TX) { message.value = { kind: 'err', text: `거래 하나에 영수증은 ${MAX_RECEIPTS_PER_TX}장까지 붙일 수 있습니다` }; break }
    try {
      const url = await compressImage(f)
      if (!url) { message.value = { kind: 'err', text: '이미지를 줄여도 용량이 커서 첨부하지 못했습니다 (이미지 파일만 가능)' }; continue }
      if (meta.addReceipt(props.txId, url)) added++
    } catch { message.value = { kind: 'err', text: '이미지를 읽지 못했습니다' } }
  }
  busy.value = false
  if (added > 0) message.value = { kind: 'ok', text: `${added}장 첨부했습니다 · 저장소 사용량 약 ${meta.receiptKB.value.toLocaleString('ko-KR')}KB` }
}
const close = () => emit('update:modelValue', false)
function saveNote() { emit('save-note', noteText.value.trim()) ; message.value = { kind: 'ok', text: '메모를 저장했습니다' } }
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
              <div class="x-label mb-1.5">태그 <span class="font-medium text-slate-400">· 카테고리와 별개로 묶어 보기 (예: #여행 #경조사)</span></div>
              <div class="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-300 px-2 py-1.5 focus-within:ring-2 focus-within:ring-brand-500/30 focus-within:border-brand-500">
                <span v-for="t in tags" :key="t" class="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full bg-brand-50 text-brand-700 text-xs font-bold">#{{ t }}<button type="button" class="w-4 h-4 grid place-items-center rounded-full hover:bg-white" :aria-label="t + ' 삭제'" @click="removeTag(t)">✕</button></span>
                <input v-model="input" type="text" class="flex-1 min-w-[6rem] !border-0 !ring-0 !p-1 text-sm focus:outline-none" placeholder="태그 입력 후 Enter" @keydown="onKey" @blur="addTag(input)" />
              </div>
              <div v-if="suggestions.length" class="flex flex-wrap gap-1.5 mt-2">
                <button v-for="s in suggestions" :key="s.name" type="button" class="x-chip hover:bg-brand-50 hover:text-brand-700" @mousedown.prevent="addTag(s.name)">#{{ s.name }} <span class="text-slate-400 font-medium">{{ s.count }}</span></button>
              </div>
            </section>

            <!-- 메모 -->
            <section>
              <div class="x-label mb-1.5">메모</div>
              <template v-if="noteEditable">
                <textarea v-model="noteText" rows="3" class="x-input" placeholder="거래에 대한 메모"></textarea>
                <div class="flex justify-end mt-2"><button type="button" class="x-btn-sm" :disabled="noteText.trim() === (note ?? '').trim()" @click="saveNote">메모 저장</button></div>
              </template>
              <p v-else class="text-sm text-slate-600 whitespace-pre-line rounded-lg bg-slate-50 px-3 py-2">{{ note || '메모 없음' }}</p>
            </section>

            <!-- 영수증 -->
            <section>
              <div class="flex items-center justify-between mb-1.5">
                <div class="x-label">영수증 <span class="font-medium text-slate-400">· 최대 {{ MAX_RECEIPTS_PER_TX }}장</span></div>
                <label class="x-btn-sm cursor-pointer" :class="busy || receipts.length >= MAX_RECEIPTS_PER_TX ? 'opacity-40 pointer-events-none' : ''">
                  {{ busy ? '처리 중…' : '+ 사진 추가' }}
                  <input type="file" accept="image/*" multiple class="sr-only" :disabled="busy" @change="onFiles" />
                </label>
              </div>
              <div v-if="receipts.length === 0" class="text-sm text-slate-400 rounded-lg border border-dashed border-slate-300 px-3 py-6 text-center">첨부된 영수증이 없습니다</div>
              <div v-else class="grid grid-cols-3 gap-2">
                <div v-for="(r, i) in receipts" :key="i" class="relative group aspect-[3/4] rounded-lg overflow-hidden border border-slate-200 bg-slate-50">
                  <img :src="r" alt="영수증" class="w-full h-full object-cover cursor-zoom-in" @click="zoom = r" />
                  <button type="button" class="absolute top-1 right-1 w-6 h-6 rounded-full bg-white/90 text-slate-600 text-xs shadow hover:text-rose-600" aria-label="영수증 삭제" @click="meta.removeReceipt(txId, i)">✕</button>
                </div>
              </div>
              <p class="text-[11px] text-slate-400 mt-2 leading-relaxed">사진은 긴 변 1000px로 줄여 이 브라우저에 저장되고 백업 파일에 함께 들어갑니다. 브라우저 저장 용량(보통 5MB)을 쓰므로 많이 붙이면 백업 파일도 커집니다.</p>
            </section>

            <p v-if="message" class="text-sm rounded-lg px-3 py-2" :class="message.kind === 'ok' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'">{{ message.text }}</p>
          </div>
        </aside>
        <div v-if="zoom" class="absolute inset-0 z-10 bg-black/80 grid place-items-center p-4" @click="zoom = null"><img :src="zoom" alt="영수증 확대" class="max-h-full max-w-full rounded-lg" /></div>
      </div>
    </transition>
  </Teleport>
</template>
