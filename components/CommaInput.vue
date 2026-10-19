<script setup lang="ts">
import { ref, watch, nextTick } from 'vue'

// 금액 입력: 숫자만 받고 3자리마다 콤마를 찍어 보여준다. v-model은 콤마 없는 number.
// nullable=true면 빈 값을 null로, 아니면 0으로 내보낸다. signed=true면 앞의 '-'로 음수도 받는다.
// class·placeholder·keydown 등은 <input>으로 그대로 전달된다.
const props = defineProps<{ modelValue: number | string | null | undefined; nullable?: boolean; signed?: boolean }>()
const emit = defineEmits<{ (e: 'update:modelValue', v: number | null): void }>()

const el = ref<HTMLInputElement | null>(null)
const fmt = (v: unknown): string => {
  const n = Number(v)
  return Number.isFinite(n) && n !== 0 ? Math.trunc(n).toLocaleString('ko-KR') : ''
}
const text = ref(fmt(props.modelValue))
// '-'만 입력된 상태는 0으로 본다 (외부 값과 같으면 입력 중인 글자를 덮어쓰지 않도록)
const textNum = () => Number(text.value.replace(/,/g, '').replace(/^-$/, '')) || 0
watch(() => props.modelValue, (v) => { if ((Number(v) || 0) !== textNum()) text.value = fmt(v) })

function onInput(e: Event) {
  const input = e.target as HTMLInputElement
  const caret = input.selectionStart ?? input.value.length
  const neg = !!props.signed && input.value.trimStart().startsWith('-')
  const digitsBeforeCaret = input.value.slice(0, caret).replace(/\D/g, '').length
  const digits = input.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 15)
  const n = digits ? Number(digits) * (neg ? -1 : 1) : 0
  text.value = (neg ? '-' : '') + (digits ? Number(digits).toLocaleString('ko-KR') : '')
  input.value = text.value
  // 콤마가 끼어들어도 커서가 같은 숫자 뒤에 머물게 복원
  let pos = neg ? 1 : 0, seen = 0
  while (pos < text.value.length && seen < digitsBeforeCaret) { if (/\d/.test(text.value[pos])) seen++; pos++ }
  nextTick(() => input.setSelectionRange(pos, pos))
  emit('update:modelValue', digits ? n : props.nullable ? null : 0)
}
</script>

<template>
  <input ref="el" type="text" inputmode="numeric" autocomplete="off" :value="text" @input="onInput" />
</template>
