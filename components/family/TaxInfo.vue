<script setup lang="ts">
// 가족 페이지 — 연말정산 정보 (카드 소득공제 계산용). 설계 docs/카드_가족구분_소득공제_기능설계.md §4-3·§11-1
// 입력 즉시 저장. 입력이 없으면 역할로 기본값(근로자: 본인·남편·아내 / 공제 받는 사람: 근로자가 1명이면 그 사람).
import { computed } from 'vue'
import { useFamily, type FamilyMember } from '~/composables/useFamily'
import { useExpenses, flowKind } from '~/composables/useExpenses'
import { resolveTaxProfiles, DEFAULT_MARGINAL_RATE_PCT, type MemberTax } from '~/utils/cardDeduction'

const emit = defineEmits<{ (e: 'notify', kind: 'ok' | 'err', text: string): void }>()
const fam = useFamily()
const { transactions } = useExpenses()
const thisYear = new Date().getFullYear()

const profiles = computed(() => resolveTaxProfiles(fam.members.value))
const earners = computed(() => fam.members.value.filter((m) => profiles.value.get(m.id)?.isEarner))
const RATE_OPTIONS = [6.6, 16.5, 26.4, 38.5, 41.8, 44, 49.5]

function patchTax(m: FamilyMember, patch: Partial<MemberTax>) {
  const next: MemberTax = { ...(m.tax ?? {}), ...patch }
  for (const k of Object.keys(next) as (keyof MemberTax)[]) if (next[k] === undefined) delete next[k]
  fam.updateMember(m.id, { tax: next })
}

function setEarner(m: FamilyMember, on: boolean) {
  patchTax(m, on ? { isEarner: true, dependentOf: undefined } : { isEarner: false })
}
/** 만 원 단위 입력 — 쉼표·공백만 지우고 소수점은 살린다 (예전엔 '6000.5'가 60005만 원이 됐다, E-4) */
function setSalaryMan(m: FamilyMember, el: HTMLInputElement) {
  const raw = el.value.replace(/[,\s]/g, '')
  if (raw === '') {
    patchTax(m, { annualSalary: undefined, salarySource: undefined, salaryYear: undefined })
    return
  }
  const man = Number(raw)
  if (!Number.isFinite(man) || man <= 0) {
    emit('notify', 'err', '총급여는 만 원 단위 숫자로 넣어 주세요 (예: 6000)')
    el.value = fmtMan(m.tax?.annualSalary)
    return
  }
  if (man > 100_000 && !window.confirm(`총급여 ${Math.round(man).toLocaleString()}만 원(약 ${Math.round(man / 10000)}억 원)이 맞나요?`)) {
    el.value = fmtMan(m.tax?.annualSalary)
    return
  }
  patchTax(m, { annualSalary: Math.round(man * 10000), salarySource: 'manual', salaryYear: thisYear })
}
function setDependentOf(m: FamilyMember, v: string) {
  patchTax(m, { dependentOf: v })
}
function setRate(m: FamilyMember, v: string) {
  patchTax(m, { marginalRatePct: Number(v) })
}
function setChildCount(m: FamilyMember, v: string) {
  patchTax(m, { limitChildCount: v === 'auto' ? undefined : Number(v) })
}

/** 올해 이 구성원의 급여·상여 입금 합 ÷ 경과 개월 × 12 — 세후 금액이라 실제 총급여보다 작다 */
const SALARY_RE = /급여|월급|상여|보너스|성과급/
function estimateSalary(m: FamilyMember): number {
  const now = new Date()
  const months = now.getMonth() + 1
  let sum = 0
  for (const t of transactions.value) {
    // 소속 없는 거래는 기준 멤버 — 주 멤버 선택에 따라 추정 급여가 바뀌지 않게 (useCardDeduction과 같은 규칙)
    if ((t.memberId || fam.baseMemberId.value) !== m.id) continue
    const d = t.date instanceof Date ? t.date : new Date(t.date as unknown as string)
    if (d.getFullYear() !== thisYear) continue
    if (flowKind(t) !== '수입' || !SALARY_RE.test(t.category)) continue
    sum += Math.abs(Number(t.amount) || 0)
  }
  return Math.round(sum / months * 12)
}
function onEstimate(m: FamilyMember) {
  const v = estimateSalary(m)
  if (v <= 0) { emit('notify', 'err', `올해 ${m.name}의 급여·상여 수입 거래가 없어요`); return }
  patchTax(m, { annualSalary: v, salarySource: 'estimated', salaryYear: thisYear })
  emit('notify', 'ok', `세후 입금 기준 약 ${Math.round(v / 10000).toLocaleString()}만 원을 넣었어요. 원천징수영수증의 총급여로 고쳐 주세요`)
}

const fmtMan = (n: number | null | undefined) => (n ? Math.round(n / 10000).toLocaleString() : '')
const nameOf = (id: string | null) => fam.members.value.find((m) => m.id === id)?.name ?? '없음'
</script>

<template>
  <div>
    <p class="text-[11px] text-slate-500 mb-3 leading-relaxed">
      카드 소득공제 계산에 씁니다. 근로소득자는 총급여(세전)를 넣고, 소득이 없는 가족은 공제 받는 사람을 고르세요.
      배우자·자녀와 <b>생계를 같이 하는</b> 부모(배우자 부모 포함)가 쓴 카드는 공제 받는 근로자에게 합산돼요
      (연간 소득금액 100만 원 이하, 근로소득만이면 총급여 500만 원 이하). 형제자매와 <b>다른 사람이 기본공제 받은 가족</b>은 합산되지 않아요.
      요건은 앱이 판정하지 않습니다.
    </p>
    <div class="overflow-x-auto">
      <table class="w-full text-sm">
        <thead>
          <tr class="text-left text-xs text-slate-500 border-b border-slate-200">
            <th class="py-1.5 pr-3">구성원</th>
            <th class="py-1.5 pr-3">근로소득자</th>
            <th class="py-1.5 pr-3">연간 총급여(세전)</th>
            <th class="py-1.5 pr-3">공제 받는 사람 / 한도 가산 자녀·손자녀</th>
            <th class="py-1.5">세율(지방세 포함)</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="m in fam.members.value" :key="m.id" class="border-b border-slate-100 align-top">
            <td class="py-2 pr-3 whitespace-nowrap font-semibold text-slate-800">
              <span aria-hidden="true">{{ m.emoji }}</span> {{ m.name }}
              <span class="ml-1 text-[11px] font-normal text-slate-400">{{ m.role }}</span>
            </td>
            <td class="py-2 pr-3">
              <label class="inline-flex items-center gap-1.5 text-xs">
                <input type="checkbox" :checked="profiles.get(m.id)?.isEarner" @change="setEarner(m, ($event.target as HTMLInputElement).checked)" />
                {{ profiles.get(m.id)?.isEarner ? '예' : '아니오' }}
              </label>
            </td>
            <td class="py-2 pr-3">
              <template v-if="profiles.get(m.id)?.isEarner">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <input
                    type="text"
                    inputmode="numeric"
                    class="form-input-sm w-28 text-right tabular-nums"
                    :value="fmtMan(m.tax?.annualSalary)"
                    placeholder="예: 6,000"
                    :aria-label="`${m.name} 연간 총급여(만 원)`"
                    @change="setSalaryMan(m, $event.target as HTMLInputElement)"
                  />
                  <span class="text-xs text-slate-500">만 원</span>
                  <button type="button" class="btn-mini" @click="onEstimate(m)">추정</button>
                </div>
                <div class="mt-1 text-[11px] text-slate-400">
                  <template v-if="!m.tax?.annualSalary">비우면 공제액을 계산하지 않아요</template>
                  <template v-else-if="m.tax?.salarySource === 'estimated'"><span class="text-amber-600">세후 입금 기준 추정값 — 실제 총급여로 고쳐 주세요</span></template>
                  <template v-else-if="m.tax?.salaryYear && m.tax.salaryYear < thisYear"><span class="text-amber-600">{{ m.tax.salaryYear }}년 값이에요</span></template>
                </div>
              </template>
              <span v-else class="text-xs text-slate-300">—</span>
            </td>
            <td class="py-2 pr-3">
              <template v-if="profiles.get(m.id)?.isEarner">
                <select
                  class="form-input-sm"
                  :value="m.tax?.limitChildCount === undefined ? 'auto' : String(Math.min(2, m.tax.limitChildCount))"
                  :aria-label="`${m.name} 한도 가산 자녀·손자녀 수`"
                  @change="setChildCount(m, ($event.target as HTMLSelectElement).value)"
                >
                  <option value="auto">자동 ({{ profiles.get(m.id)?.childCount }}명)</option>
                  <option value="0">0명</option>
                  <option value="1">1명</option>
                  <option value="2">2명 이상</option>
                </select>
                <div class="mt-1 text-[11px] text-slate-400 max-w-[18rem]" title="조세특례제한법 시행령 제121조의2 제18항">
                  20세 이하(장애인은 나이 무관)·소득금액 100만 원 이하인 자녀·손자녀(입양·위탁 포함). 맞벌이면 기본공제 받는 쪽에만 넣으세요.
                </div>
              </template>
              <template v-else>
                <select
                  class="form-input-sm"
                  :value="profiles.get(m.id)?.dependentOf ?? ''"
                  :aria-label="`${m.name} 공제 받는 사람`"
                  @change="setDependentOf(m, ($event.target as HTMLSelectElement).value)"
                >
                  <option value="">없음 (합산 안 함)</option>
                  <option v-for="e in earners" :key="e.id" :value="e.id">{{ e.name }}</option>
                </select>
                <div v-if="m.role === '기타' && profiles.get(m.id)?.dependentOf" class="mt-1 text-[11px] text-amber-600">형제자매라면 합산되지 않아요</div>
                <div v-else-if="!profiles.get(m.id)?.dependentOf && earners.length > 1 && m.tax?.dependentOf === undefined" class="mt-1 text-[11px] text-slate-400">근로자가 여러 명이라 직접 골라 주세요</div>
              </template>
            </td>
            <td class="py-2">
              <select
                v-if="profiles.get(m.id)?.isEarner"
                class="form-input-sm"
                :value="String(m.tax?.marginalRatePct ?? DEFAULT_MARGINAL_RATE_PCT)"
                :aria-label="`${m.name} 세율`"
                @change="setRate(m, ($event.target as HTMLSelectElement).value)"
              >
                <option v-for="r in RATE_OPTIONS" :key="r" :value="String(r)">{{ r }}%</option>
              </select>
              <span v-else class="text-xs text-slate-300">—</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="!earners.length" class="mt-2 text-xs text-amber-700">근로소득자가 없어 카드 소득공제를 계산하지 않아요.</p>
  </div>
</template>

<style scoped>
.form-input-sm {
  @apply rounded-md border-slate-300 text-xs py-1.5 focus:border-brand-500 focus:ring-brand-500;
}
.btn-mini {
  @apply px-2 py-0.5 rounded border border-slate-300 bg-white text-slate-600 text-xs hover:bg-slate-50 whitespace-nowrap;
}
</style>
