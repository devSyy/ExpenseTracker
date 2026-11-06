<script setup lang="ts">
// 분류 규칙 입력 폼 — 새 규칙(목록 위)과 규칙 수정(그 규칙 행 바로 아래)에서 같이 쓴다.
// draft는 페이지가 가진 reactive 객체이고 폼은 그 필드를 직접 고친다.
import { MODE_LABEL, type RuleImpact, type RuleMode, type RulePosition } from '~/utils/autoRules'

export interface RuleDraft {
  keyword: string
  mode: RuleMode
  category: string
  paymentMethod: string
  tagText: string
  enabled: boolean
  position: RulePosition
}

defineProps<{
  draft: RuleDraft
  editing: boolean
  categoryGroups: { type: string; names: string[] }[]
  /** 지금 값이 선택지에 없을 때(숨김·삭제된 카테고리) 보여 줄 라벨. 선택지에 있으면 null */
  extraCategoryLabel: string | null
  paymentOptions: string[]
  impact: RuleImpact | null
}>()
const emit = defineEmits<{ submit: []; cancel: [] }>()
</script>

<template>
  <form class="x-panel" data-test="rule-form" @submit.prevent="emit('submit')" @keydown.esc="emit('cancel')">
    <div class="flex items-center justify-between mb-3">
      <b class="text-sm text-slate-900">{{ editing ? '규칙 수정' : '새 규칙' }}</b>
      <button type="button" class="text-xs text-slate-500 hover:text-slate-800" @click="emit('cancel')">{{ editing ? '수정 취소' : '닫기' }} ✕</button>
    </div>
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-3">
      <label class="x-field lg:col-span-2"><span class="x-label">키워드 (쉼표로 여러 개)</span><input v-model="draft.keyword" type="text" class="x-input" placeholder="예: GS25, CU, 세븐일레븐" data-test="rule-keyword" /></label>
      <label class="x-field"><span class="x-label">일치 방식</span>
        <select v-model="draft.mode" class="x-input"><option v-for="(l, k) in MODE_LABEL" :key="k" :value="k">{{ l }}</option></select>
      </label>
      <label class="x-field"><span class="x-label">카테고리</span>
        <select v-model="draft.category" class="x-input">
          <!-- 숨겼거나 삭제된 카테고리를 쓰는 규칙을 수정할 때도 현재 값이 비어 보이지 않게 -->
          <option v-if="extraCategoryLabel" :value="draft.category">{{ extraCategoryLabel }}</option>
          <optgroup v-for="g in categoryGroups" :key="g.type" :label="g.type"><option v-for="c in g.names" :key="c" :value="c">{{ c }}</option></optgroup>
        </select>
      </label>
      <label class="x-field"><span class="x-label">결제수단 (선택)</span>
        <select v-model="draft.paymentMethod" class="x-input"><option value="">변경 안 함</option><option v-for="p in paymentOptions" :key="p" :value="p">{{ p }}</option></select>
      </label>
      <label class="x-field lg:col-span-2"><span class="x-label">태그 (선택, 공백/쉼표로 구분)</span><input v-model="draft.tagText" type="text" class="x-input" placeholder="예: 편의점 생활비" /></label>
      <div class="flex items-end gap-4 flex-wrap">
        <label v-if="!editing" class="x-field"><span class="x-label">추가 위치</span>
          <select v-model="draft.position" class="x-input" data-test="rule-position"><option value="top">맨 위 (가장 먼저 적용)</option><option value="bottom">맨 아래 (가장 나중)</option></select>
        </label>
        <label class="inline-flex items-center gap-2 text-sm text-slate-700 h-10"><input v-model="draft.enabled" type="checkbox" class="rounded border-slate-300 text-brand-600" /> 사용</label>
      </div>
    </div>
    <p class="text-[11px] text-slate-400 mt-2">포함·시작·일치는 공백과 대소문자를 무시하고 비교합니다. '정규식'은 고급 사용자용이며 대소문자만 무시합니다 (예: <code>^스타벅스|이디야</code>, 공백은 <code>\s?</code>).</p>
    <div v-if="impact" class="mt-3 rounded-lg border bg-white px-3 py-2.5 text-sm text-slate-700" :class="impact.shadowed.length ? 'border-amber-300' : 'border-slate-200'" data-test="impact">
      <div class="x-label mb-1.5">저장 전 미리보기</div>
      <template v-if="impact.matched === 0"><span class="text-slate-500">현재 거래 중 이 키워드에 맞는 거래가 없습니다.</span></template>
      <template v-else>
        <div class="flex flex-wrap gap-x-5 gap-y-1">
          <span>맞는 거래 <b class="tabular-nums">{{ impact.matched }}</b>건</span>
          <span>이 규칙이 적용 <b class="tabular-nums">{{ impact.wins }}</b>건</span>
          <span>카테고리가 바뀜 <b class="tabular-nums text-brand-700">{{ impact.changes }}</b>건</span>
        </div>
        <div v-for="x in impact.shadowed.slice(0, 3)" :key="x.rule.id" class="mt-1.5 text-xs rounded-md bg-amber-50 text-amber-800 px-2 py-1">⚠ {{ x.count }}건은 위쪽 규칙 '{{ x.rule.keyword }}' → {{ x.rule.category }} 에 먼저 잡혀 적용되지 않습니다<template v-if="!editing && draft.position === 'bottom'"> — 추가 위치를 '맨 위'로 바꾸면 이 규칙이 먼저 적용됩니다</template></div>
        <ul v-if="impact.samples.length" class="mt-2 text-xs text-slate-500 space-y-0.5">
          <li v-for="(x, i) in impact.samples" :key="i" class="flex items-center gap-2"><span class="truncate flex-1">{{ x.description }}</span><span class="x-chip line-through opacity-60">{{ x.from }}</span><span class="text-slate-400">→</span><span class="x-chip !bg-brand-50 !text-brand-700">{{ x.to }}</span></li>
        </ul>
      </template>
    </div>
    <div class="flex justify-end gap-2 mt-3"><button type="button" class="x-btn" @click="emit('cancel')">취소</button><button type="submit" class="x-btn-primary" data-test="rule-submit">{{ editing ? '저장' : '규칙 추가' }}</button></div>
  </form>
</template>
