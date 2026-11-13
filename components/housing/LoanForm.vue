<script setup lang="ts">
// 주택 대출 등록·수정·연결 폼 (설계 §4-3).
//  add  : 새 대출 — 저장하면 대출 메뉴에도 나타난다(대출 본체는 useLoans 하나뿐).
//  link : 기존 대출 연결 — 대출 메뉴 값을 채운 채 열고, 부족한 항목만 더 받는다.
//  edit : 연결된 대출 수정
// 비운 선택 항목은 '미입력'으로 남긴다(0이나 추정값으로 채우지 않음).
import { computed, reactive, ref } from 'vue'
import { todayYmd } from '~/utils/format'
import type { Loan } from '~/composables/useLoans'
import type { House } from '~/utils/housingData'
import { HOUSING_LOAN_METHODS, RATE_TYPES, checkLoanDraft, cleanDraft, loanToDraft, type HousingLoanDraft } from '~/utils/housingLoan'

// baseDate: 대출 메뉴 기준일 — 기존 대출에 잔액 기준일이 없으면 이 날짜의 잔액으로 본다(오늘로 바꾸지 않음)
const props = defineProps<{ mode: 'add' | 'edit' | 'link'; loan?: Loan | null; house: House; baseDate: string }>()
const emit = defineEmits<{ (e: 'save', draft: HousingLoanDraft): void; (e: 'cancel'): void }>()

const today = todayYmd()
const draft = reactive<HousingLoanDraft>(loanToDraft(props.loan ?? {}, today, props.loan ? props.baseDate || today : today))
const tried = ref(false)
const check = computed(() => checkLoanDraft(cleanDraft(draft), today, props.house))
const err = (k: string) => (tried.value ? check.value.errors[k] : '')

const hasDetail = !!props.loan && !!(props.loan.rateType || props.loan.prepayFeePct || props.loan.interestBasis)
const detailOpen = ref(hasDetail)
const title = computed(() => (props.mode === 'add' ? '새 대출 추가' : props.mode === 'link' ? '기존 대출 연결' : '대출 수정'))
const methodChanged = computed(() => !!props.loan && props.loan.repaymentMethod !== draft.repaymentMethod)

function submit() {
  tried.value = true
  if (Object.keys(check.value.errors).length) return
  emit('save', cleanDraft(draft))
}
</script>

<template>
  <form class="form-panel" novalidate @submit.prevent="submit">
    <div class="flex items-center justify-between mb-3">
      <b class="text-sm text-slate-900">{{ title }} <span class="font-medium text-slate-500">· {{ house.name }}</span></b>
      <button type="button" class="text-xs text-slate-500 hover:text-slate-800" @click="emit('cancel')">닫기 ✕</button>
    </div>
    <p v-if="mode === 'add'" class="hint mb-3">저장하면 대출 메뉴에도 같은 대출이 나타나요.</p>
    <p v-else-if="mode === 'link'" class="hint mb-3">대출 메뉴의 값을 불러왔어요. 비어 있는 항목을 채우면 상환 일정을 더 정확히 계산해요.</p>
    <p v-if="methodChanged" class="text-xs rounded-md bg-amber-50 text-amber-900 px-3 py-2 mb-3">
      대출 메뉴의 상환 방식 '{{ loan?.repaymentMethod }}'은(는) 일정 계산에 쓸 수 없어 '{{ draft.repaymentMethod }}'으로 바꿔 저장해요. 맞는지 확인해 주세요.
    </p>

    <!-- 기본(필수) -->
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-3">
      <label class="fld">
        <span>대출명 *</span>
        <input v-model="draft.product" type="text" class="form-input-md" placeholder="주택담보대출" />
        <em v-if="err('product')" class="err not-italic">{{ err('product') }}</em>
      </label>
      <label class="fld">
        <span>금융기관</span>
        <input v-model="draft.institution" type="text" class="form-input-md" placeholder="A은행" />
      </label>
      <div class="fld">
        <span>현재 잔액 *</span>
        <div class="relative">
          <CommaInput v-model="draft.balance" nullable placeholder="0" class="form-input-md num tabular-nums" aria-label="현재 잔액" />
          <i class="sfx">원</i>
        </div>
        <KoAmount :value="draft.balance" />
        <em v-if="err('balance')" class="err not-italic">{{ err('balance') }}</em>
      </div>
      <label class="fld">
        <span>잔액 기준일</span>
        <input v-model="draft.balanceAsOf" type="date" :max="today" class="form-input-md" />
        <em v-if="err('balanceAsOf')" class="err not-italic">{{ err('balanceAsOf') }}</em>
      </label>
      <label class="fld">
        <span>연 금리 *</span>
        <div class="relative">
          <input v-model.number="draft.rate" type="number" step="0.01" min="0" class="form-input-md num tabular-nums" placeholder="0" />
          <i class="sfx">%</i>
        </div>
        <em v-if="err('rate')" class="err not-italic">{{ err('rate') }}</em>
      </label>
      <label class="fld">
        <span>상환 방식 *</span>
        <select v-model="draft.repaymentMethod" class="form-input-md">
          <option v-for="m in HOUSING_LOAN_METHODS" :key="m" :value="m">{{ m }}</option>
        </select>
      </label>
      <label class="fld">
        <span>만기일 *</span>
        <input v-model="draft.maturityDate" type="date" class="form-input-md" />
        <em v-if="err('maturityDate')" class="err not-italic">{{ err('maturityDate') }}</em>
      </label>
      <div class="fld">
        <span>월 상환액 (은행 고지)</span>
        <div class="relative">
          <CommaInput v-model="draft.monthlyPayment" nullable placeholder="미입력" class="form-input-md num tabular-nums" aria-label="은행 고지 월 상환액" />
          <i class="sfx">원</i>
        </div>
        <KoAmount :value="draft.monthlyPayment" />
      </div>
    </div>

    <!-- 권장 -->
    <div class="mt-4 rounded-lg border border-slate-200 bg-white p-3">
      <div class="text-xs font-bold text-slate-700 mb-2">정확한 일정 계산 <span class="font-medium text-slate-400">(권장 · 비우면 현재 잔액부터 계산)</span></div>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-3">
        <div class="fld">
          <span>최초 대출 금액</span>
          <div class="relative">
            <CommaInput v-model="draft.originalAmount" nullable placeholder="미입력" class="form-input-md num tabular-nums" aria-label="최초 대출 금액" />
            <i class="sfx">원</i>
          </div>
          <KoAmount :value="draft.originalAmount" />
          <em v-if="err('originalAmount')" class="err not-italic">{{ err('originalAmount') }}</em>
        </div>
        <label class="fld">
          <span>대출 실행일</span>
          <input v-model="draft.startDate" type="date" :max="today" class="form-input-md" />
          <em v-if="err('startDate')" class="err not-italic">{{ err('startDate') }}</em>
        </label>
        <label class="fld">
          <span>첫 상환일</span>
          <input v-model="draft.firstPayDate" type="date" class="form-input-md" />
          <em v-if="err('firstPayDate')" class="err not-italic">{{ err('firstPayDate') }}</em>
          <em v-else class="hint not-italic">비우면 실행일 다음 상환일</em>
        </label>
        <label class="fld">
          <span>매월 상환일</span>
          <div class="relative">
            <input v-model.number="draft.payDay" type="number" min="1" max="31" class="form-input-md num tabular-nums" placeholder="미입력" />
            <i class="sfx">일</i>
          </div>
          <em v-if="err('payDay')" class="err not-italic">{{ err('payDay') }}</em>
        </label>
        <label class="fld">
          <span title="원금은 안 갚고 이자만 내는 기간">거치 기간 ⓘ</span>
          <div class="relative">
            <input v-model.number="draft.graceMonths" type="number" min="0" max="120" class="form-input-md num tabular-nums" placeholder="없음" />
            <i class="sfx">개월</i>
          </div>
          <em v-if="err('graceMonths')" class="err not-italic">{{ err('graceMonths') }}</em>
        </label>
      </div>
    </div>

    <!-- 상세(선택) -->
    <div class="mt-4">
      <button type="button" class="text-sm font-bold text-brand-700 hover:underline" :aria-expanded="detailOpen" @click="detailOpen = !detailOpen">
        {{ detailOpen ? '▾' : '▸' }} 금리 유형 · 중도상환수수료 · 이자 계산 <span class="font-medium text-slate-400">(선택)</span>
      </button>
      <div v-if="detailOpen" class="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-3">
        <label class="fld">
          <span>금리 유형</span>
          <select v-model="draft.rateType" class="form-input-md">
            <option value="">미입력</option>
            <option v-for="t in RATE_TYPES" :key="t" :value="t">{{ t }}</option>
          </select>
        </label>
        <label v-if="draft.rateType === '혼합'" class="fld">
          <span>고정금리 종료일</span>
          <input v-model="draft.fixedUntil" type="date" class="form-input-md" />
          <em v-if="err('fixedUntil')" class="err not-italic">{{ err('fixedUntil') }}</em>
        </label>
        <label class="fld">
          <span title="약속보다 일찍 갚을 때 은행이 받는 수수료. 보통 3년 지나면 없음">중도상환수수료율 ⓘ</span>
          <div class="relative">
            <input v-model.number="draft.prepayFeePct" type="number" step="0.01" min="0" max="10" class="form-input-md num tabular-nums" placeholder="미입력" />
            <i class="sfx">%</i>
          </div>
          <em v-if="err('prepayFeePct')" class="err not-italic">{{ err('prepayFeePct') }}</em>
        </label>
        <label class="fld">
          <span>수수료 면제일</span>
          <input v-model="draft.prepayFeeUntil" type="date" class="form-input-md" />
        </label>
        <label class="flex items-center gap-2 text-sm text-slate-700 sm:pt-6">
          <input v-model="draft.prepayFeeSliding" type="checkbox" class="rounded border-slate-300" />
          남은 기간에 비례해 수수료가 줄어듦
        </label>
        <label class="fld">
          <span>이자 계산 방식</span>
          <select v-model="draft.interestBasis" class="form-input-md">
            <option value="monthly">월할 (잔액 × 연이율 ÷ 12)</option>
            <option value="daily365">일할 (실제 일수 ÷ 365)</option>
            <option value="dailyActual">일할 (윤년은 ÷ 366)</option>
          </select>
        </label>
      </div>
    </div>

    <ul v-if="check.warnings.length" class="mt-4 space-y-1">
      <li v-for="w in check.warnings" :key="w" class="text-xs rounded-md bg-amber-50 text-amber-900 px-3 py-2">{{ w }}</li>
    </ul>

    <div class="mt-4 flex justify-end gap-2">
      <button type="button" class="btn-outline" @click="emit('cancel')">취소</button>
      <button type="submit" class="btn-primary">{{ mode === 'add' ? '추가' : mode === 'link' ? '연결' : '저장' }}</button>
    </div>
  </form>
</template>

<style scoped src="./housing.css"></style>
