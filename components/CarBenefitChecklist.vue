<script setup lang="ts">
// 혜택 체크리스트 — 제조사·영업사원·카드·금융·자격 기반 혜택과 기타 구매 비용을 항목별로 확인하고 진행 상태를 추적한다.
// 30대라서 자동으로 받는 혜택은 없다고 가정한다: 모든 항목은 '미확인'에서 시작하고, 확정되기 전 금액은 '예상'으로만 집계한다.
import { computed, reactive, ref } from 'vue'
import CommaInput from '~/components/CommaInput.vue'
import { carPurchaseRepo } from '~/repositories/carPurchaseRepository'
import {
  BENEFIT_CATEGORIES, STATUSES, defaultChecklist, filterItems, isOverdue, safeUrl, summarizeChecklist, validateItem,
  type CategoryKey, type ChecklistItem, type ItemStatus
} from '~/utils/carBenefits'
import { formatGrouped, todayYmd } from '~/utils/format'
import { createId } from '~/utils/id'

const state = carPurchaseRepo.state
const items = computed(() => state.value.checklist)

const filter = reactive<{ category: CategoryKey | 'all'; status: ItemStatus | 'all' }>({ category: 'all', status: 'all' })
const today = todayYmd()

const summary = computed(() => summarizeChecklist(items.value))
const filtered = computed(() => filterItems(items.value, filter))
const progressPct = computed(() => (summary.value.applicable ? Math.round((summary.value.completed / summary.value.applicable) * 100) : 0))
const filtering = computed(() => filter.category !== 'all' || filter.status !== 'all')

const groups = computed(() =>
  BENEFIT_CATEGORIES
    .map((c) => ({ meta: c, list: filtered.value.filter((it) => it.category === c.key) }))
    .filter((g) => g.list.length || !filtering.value)
)

const won = (n: number) => `${formatGrouped(n, true)}원`

const STATUS_CLS: Record<ItemStatus, string> = {
  notChecked: 'border-slate-300 bg-white text-slate-600',
  inProgress: 'border-amber-300 bg-amber-50 text-amber-800',
  applied: 'border-sky-300 bg-sky-50 text-sky-800',
  confirmed: 'border-emerald-400 bg-emerald-50 text-emerald-800',
  na: 'border-slate-200 bg-slate-100 text-slate-400'
}

const issuesOf = (it: ChecklistItem) => validateItem(it)
const hasIssue = (it: ChecklistItem, f: 'amount' | 'url' | 'deadline') => issuesOf(it).some((i) => i.field === f)

function addCustom(category: CategoryKey) {
  items.value.push({ id: createId('c-'), category, title: '새 항목', status: 'notChecked', amount: 0, source: '', deadline: '', note: '', url: '', custom: true })
}
function removeItem(id: string) {
  const i = items.value.findIndex((x) => x.id === id)
  if (i >= 0 && items.value[i].custom) items.value.splice(i, 1)
}
const openCount = ref(0)
function resetAll() {
  if (window.confirm('체크리스트를 처음 상태로 되돌릴까요? 입력한 상태·금액·메모가 모두 지워집니다.')) {
    state.value.checklist = defaultChecklist()
    openCount.value++
  }
}

const fieldCls = 'w-full min-w-0 rounded-lg border bg-white text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100'
</script>

<template>
  <div class="section-gap">
    <p class="text-sm text-slate-500">
      혜택은 대상 조건을 직접 확인한 뒤에만 '확정'으로 바꾸세요. <b>30대라고 해서 자동으로 해당되는 혜택은 없습니다</b> — 연령·생애 첫 차·다자녀·친환경차 요건은 프로모션과 연도마다 다릅니다.
      확정 전 금액은 '예상'으로만 합산하며, 여기 금액은 <NuxtLink to="/car-plan?tab=compare" class="text-brand-700 underline">구매 비용 비교</NuxtLink>에 자동 반영되지 않습니다(이중 반영 방지).
    </p>

    <!-- 요약 -->
    <section class="grid gap-3 grid-cols-2 lg:grid-cols-4" aria-label="체크리스트 요약">
      <div class="card">
        <div class="kpi-label">전체 항목</div>
        <div class="kpi-value mt-1">{{ summary.total }}<span class="text-sm font-normal text-slate-400"> 개</span></div>
        <div class="mt-1 text-[11px] text-slate-500">해당 없음 제외 {{ summary.applicable }}개</div>
      </div>
      <div class="card">
        <div class="kpi-label">완료 · 확정</div>
        <div class="kpi-value mt-1">{{ summary.completed }}<span class="text-sm font-normal text-slate-400"> / {{ summary.applicable }}</span></div>
        <div class="mt-1 h-1.5 rounded-full bg-slate-100 overflow-hidden"><div class="h-full bg-emerald-500 transition-all" :style="{ width: progressPct + '%' }"></div></div>
        <div class="mt-1 text-[11px] text-slate-500">신청/적용 + 확정 · 확정 {{ summary.confirmed }}개</div>
      </div>
      <div class="card">
        <div class="kpi-label">예상 혜택 합계</div>
        <div class="kpi-value mt-1">{{ won(summary.totalBenefit) }}</div>
        <div class="mt-1 text-[11px] text-slate-500">
          <span class="text-emerald-700 font-semibold">확정 {{ won(summary.confirmedBenefit) }}</span> · <span class="text-amber-700">예상 {{ won(summary.estimatedBenefit) }}</span>
        </div>
      </div>
      <div class="card">
        <div class="kpi-label">남은 미확인</div>
        <div class="kpi-value mt-1" :class="summary.remainingUnchecked ? 'text-amber-700' : 'text-emerald-700'">{{ summary.remainingUnchecked }}<span class="text-sm font-normal text-slate-400"> 개</span></div>
        <div class="mt-1 text-[11px] text-slate-500">기타 구매 비용(예상) {{ won(summary.otherCosts) }} · 혜택 합계 제외</div>
      </div>
    </section>

    <!-- 필터 -->
    <section class="card">
      <div class="flex flex-wrap items-end gap-3">
        <label class="block">
          <span class="text-xs font-semibold text-slate-600">카테고리</span>
          <select v-model="filter.category" class="mt-1 block rounded-lg border border-slate-200 bg-white text-sm outline-none focus:border-brand-500">
            <option value="all">전체</option>
            <option v-for="c in BENEFIT_CATEGORIES" :key="c.key" :value="c.key">{{ c.label }}</option>
          </select>
        </label>
        <label class="block">
          <span class="text-xs font-semibold text-slate-600">상태</span>
          <select v-model="filter.status" class="mt-1 block rounded-lg border border-slate-200 bg-white text-sm outline-none focus:border-brand-500">
            <option value="all">전체</option>
            <option v-for="s in STATUSES" :key="s.key" :value="s.key">{{ s.label }}</option>
          </select>
        </label>
        <button v-if="filtering" type="button" class="x-btn-sm" @click="filter.category = 'all'; filter.status = 'all'">필터 해제</button>
        <span class="text-xs text-slate-500">{{ filtered.length }} / {{ items.length }}개 표시</span>
        <button type="button" class="x-btn-sm x-btn-danger ml-auto" @click="resetAll">체크리스트 초기화</button>
      </div>
    </section>

    <p v-if="!filtered.length" class="card text-sm text-slate-500">조건에 맞는 항목이 없습니다.</p>

    <!-- 카테고리별 목록 -->
    <section v-for="g in groups" :key="g.meta.key + openCount" class="card" :aria-labelledby="'cl-' + g.meta.key">
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <h3 :id="'cl-' + g.meta.key" class="font-semibold text-slate-900">
          {{ g.meta.label }}
          <span class="text-xs font-normal text-slate-400">{{ g.list.length }}개</span>
          <span v-if="!g.meta.isBenefit" class="chip bg-slate-100 text-slate-600 ml-1">비용 · 혜택 합계 제외</span>
        </h3>
        <button type="button" class="x-btn-sm" @click="addCustom(g.meta.key)">+ 항목 추가</button>
      </div>

      <ul class="mt-3 space-y-3">
        <li v-for="it in g.list" :key="it.id" class="rounded-xl border border-slate-200 p-3" :class="it.status === 'na' ? 'opacity-60' : ''">
          <div class="flex items-start justify-between gap-2 flex-wrap">
            <div class="min-w-0 flex-1">
              <input v-if="it.custom" v-model="it.title" type="text" maxlength="60" class="w-full rounded-lg border border-slate-200 font-semibold text-slate-900 outline-none focus:border-brand-500" aria-label="항목 이름" />
              <div v-else class="font-semibold text-slate-900">{{ it.title }}</div>
              <div class="mt-0.5 flex gap-1.5 flex-wrap">
                <span v-if="isOverdue(it, today)" class="chip bg-rose-50 text-rose-700">마감 지남</span>
                <span v-if="it.status === 'confirmed'" class="chip bg-emerald-50 text-emerald-700">확정 금액</span>
                <span v-else-if="it.amount > 0 && it.status !== 'na' && g.meta.isBenefit" class="chip bg-amber-50 text-amber-800">예상 금액 · 보장 아님</span>
              </div>
            </div>
            <select v-model="it.status" :class="['rounded-lg border text-sm font-semibold outline-none', STATUS_CLS[it.status]]" aria-label="상태">
              <option v-for="s in STATUSES" :key="s.key" :value="s.key">{{ s.label }}</option>
            </select>
          </div>

          <div class="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <label class="block">
              <span class="text-[11px] text-slate-500">{{ g.meta.amountLabel }}</span>
              <div class="flex items-center rounded-lg border bg-white focus-within:border-brand-500" :class="hasIssue(it, 'amount') ? 'border-rose-400' : 'border-brand-200'">
                <CommaInput v-model="it.amount" class="min-w-0 flex-1 bg-transparent text-right tabular-nums outline-none" placeholder="0" />
                <span class="pr-2 text-xs text-slate-400">원</span>
              </div>
            </label>
            <label class="block">
              <span class="text-[11px] text-slate-500">확인 출처</span>
              <input v-model="it.source" type="text" maxlength="80" :class="[fieldCls, 'border-brand-200']" placeholder="예: 딜러 상담, 카드사 고객센터" />
            </label>
            <label class="block">
              <span class="text-[11px] text-slate-500">신청 마감일</span>
              <input v-model="it.deadline" type="date" :class="[fieldCls, hasIssue(it, 'deadline') ? 'border-rose-400' : 'border-brand-200']" />
            </label>
            <label class="block">
              <span class="text-[11px] text-slate-500">공식 페이지 링크 (선택)</span>
              <input v-model="it.url" type="url" inputmode="url" maxlength="300" :class="[fieldCls, hasIssue(it, 'url') ? 'border-rose-400' : 'border-brand-200']" placeholder="https://" />
            </label>
          </div>

          <label class="mt-2 block">
            <span class="text-[11px] text-slate-500">메모</span>
            <textarea v-model="it.note" rows="2" maxlength="300" :class="[fieldCls, 'border-brand-200']"></textarea>
          </label>

          <ul v-if="issuesOf(it).length" class="mt-1 space-y-0.5 text-xs text-rose-700">
            <li v-for="(iss, idx) in issuesOf(it)" :key="idx">{{ iss.message }}</li>
          </ul>

          <div class="mt-2 flex items-center justify-between gap-2 flex-wrap text-xs">
            <a v-if="safeUrl(it.url)" :href="safeUrl(it.url)" target="_blank" rel="noopener noreferrer" class="text-brand-700 underline">공식 페이지 열기 ↗</a>
            <span v-else></span>
            <button v-if="it.custom" type="button" class="x-btn-sm x-btn-danger" @click="removeItem(it.id)">항목 삭제</button>
          </div>
        </li>
      </ul>
    </section>
  </div>
</template>
