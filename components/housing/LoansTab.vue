<script setup lang="ts">
// 대출 탭(?tab=loans) — 선택한 주택에 연결된 대출 현황 + 기존 대출 연결 + 새 대출 추가 (설계 §4-3, §4-4).
// 대출 본체는 useLoans(대출 메뉴)에 있고, 여기서는 Loan.houseId로 연결만 한다.
// 조건 변경 이력(금리 변경·중도상환 등)은 이후 단계에서 더한다.
import { computed, ref, watch } from 'vue'
import { formatEokMan, todayYmd } from '~/utils/format'
import { daysBetweenYmd } from '~/utils/amortization'
import { withBackupHint } from '~/utils/backupHint'
import { useHousing } from '~/composables/useHousing'
import { useLoans, type Loan } from '~/composables/useLoans'
import { draftToLoanPatch, linkCandidates, loanStatus, loanTotals, type HousingLoanDraft, type LoanStatusView } from '~/utils/housingLoan'

const emit = defineEmits<{ (e: 'notify', kind: 'ok' | 'err', text: string): void }>()
const housing = useHousing()
const loans = useLoans()
const today = todayYmd()

const route = useRoute()
const router = useRouter()
const houses = computed(() => housing.visibleHouses.value)
const selectedId = computed<string | null>(() => {
  const q = Array.isArray(route.query.house) ? route.query.house[0] : route.query.house
  if (q && houses.value.some((h) => h.id === q)) return q as string
  return houses.value[0]?.id ?? null
})
const house = computed(() => houses.value.find((h) => h.id === selectedId.value) ?? null)
function select(id: string) {
  if (id !== route.query.house) router.replace({ query: { ...route.query, house: id } })
}

const views = computed<LoanStatusView[]>(() => {
  const h = house.value
  if (!h) return []
  return loans.state.value.loans
    .filter((l) => l.houseId === h.id)
    .map((l) => loanStatus(l, housing.state.value, loans.state.value.baseDate, today, housing.state.value.assumptions))
    .sort((a, b) => Number(a.closed) - Number(b.closed) || b.balance - a.balance)
})
const totals = computed(() => loanTotals(views.value))
const candidates = computed(() => linkCandidates(loans.visibleLoans.value))

// ── 폼 ──
type Mode = 'none' | 'add' | 'edit' | 'link' | 'pick'
const mode = ref<Mode>('none')
const target = ref<Loan | null>(null)
const formKey = ref(0)
const top = ref<HTMLElement | null>(null)
function open(m: Mode, loan: Loan | null = null) {
  mode.value = m
  target.value = loan
  formKey.value++
  top.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}
watch(selectedId, () => { mode.value = 'none' })

function onSave(d: HousingLoanDraft) {
  const h = house.value
  if (!h) return
  const patch = { ...draftToLoanPatch(d), houseId: h.id }
  if (mode.value === 'add') {
    loans.addLoan({ type: '주택담보대출', limit: 0, status: '정상', note: '', ...patch } as Omit<Loan, 'id'>)
    emit('notify', 'ok', withBackupHint('대출을 추가했습니다 · 대출 메뉴에도 나타납니다'))
  } else if (target.value) {
    loans.updateLoan(target.value.id, patch)
    emit('notify', 'ok', withBackupHint(mode.value === 'link' ? `'${h.name}'에 대출을 연결했습니다` : '대출을 저장했습니다'))
  }
  mode.value = 'none'
}

function unlink(l: Loan) {
  if (!window.confirm(`'${l.product || l.institution}' 연결을 해제할까요?\n대출은 대출 메뉴에 그대로 남습니다.`)) return
  loans.updateLoan(l.id, { houseId: undefined })
  emit('notify', 'ok', withBackupHint('연결을 해제했습니다'))
}

// ── 표시 ──
const won = (n: number) => `${Math.round(n).toLocaleString('ko-KR')}원`
const BASIS_LABEL = { monthly: '월할 이자', daily365: '일할 이자(365일)', dailyActual: '일할 이자(윤년 366일)' } as const
function footer(v: LoanStatusView): string {
  if (!v.plan) return ''
  const l = v.plan.loan
  const parts = [BASIS_LABEL[l.interestBasis ?? 'monthly'], l.interestRound === 'round' ? '원 단위 반올림' : '이자 원 단위 절사', `매월 ${l.payDay}일 상환`]
  if (v.plan.mode === 'fromBalance') parts.push(`${l.startDate} 잔액부터`)
  return `예상치입니다 · 기준: ${parts.join(', ')}`
}
/** 실행일부터 계산한 잔액이 입력 잔액과 1% 또는 1만 원보다 크게 다를 때 */
function balanceGap(v: LoanStatusView): number | null {
  if (v.scheduleBalance === null) return null
  const gap = v.balance - v.scheduleBalance
  return Math.abs(gap) > Math.max(v.balance * 0.01, 10_000) ? gap : null
}
/** 잔액 기준일이 180일보다 오래됐으면 경과 개월 수 */
function staleMonths(v: LoanStatusView): number | null {
  const asOf = v.loan.balanceAsOf || loans.state.value.baseDate
  if (!asOf || v.plan?.mode === 'fromStart') return null
  const days = daysBetweenYmd(asOf, today)
  return days > 180 ? Math.floor(days / 30) : null
}
const monthsLabel = (n: number) => (n >= 12 ? `${Math.floor(n / 12)}년${n % 12 ? ` ${n % 12}개월` : ''}` : `${n}개월`)
</script>

<template>
  <div ref="top" class="section-gap scroll-mt-4">
    <!-- 주택 없음 -->
    <section v-if="!house" class="card text-center py-10">
      <p class="text-slate-800 font-bold">먼저 주택을 등록해 주세요.</p>
      <p class="mt-1 text-sm text-slate-500">대출은 주택에 연결해서 관리해요.</p>
      <NuxtLink :to="{ query: { ...route.query, tab: 'homes' } }" class="btn-primary mt-5">주택 등록하러 가기</NuxtLink>
    </section>

    <template v-else>
      <!-- 주택 선택 칩 -->
      <div v-if="houses.length > 1" class="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="주택 선택">
        <button
          v-for="h in houses" :key="h.id" type="button" role="tab" :aria-selected="h.id === selectedId"
          :class="['whitespace-nowrap px-3 py-1.5 rounded-full text-sm font-bold border transition-colors',
            h.id === selectedId ? 'bg-brand-600 border-brand-600 text-white' : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50']"
          @click="select(h.id)"
        >{{ h.name }}</button>
      </div>

      <HousingLoanForm
        v-if="mode === 'add' || mode === 'edit' || mode === 'link'"
        :key="formKey" :mode="mode" :loan="target" :house="house" :base-date="loans.state.value.baseDate"
        @save="onSave" @cancel="mode = 'none'"
      />

      <!-- 기존 대출 고르기 -->
      <section v-if="mode === 'pick'" class="form-panel">
        <div class="flex items-center justify-between mb-3">
          <b class="text-sm text-slate-900">기존 대출 연결 <span class="font-medium text-slate-500">· {{ house.name }}</span></b>
          <button type="button" class="text-xs text-slate-500 hover:text-slate-800" @click="mode = 'none'">닫기 ✕</button>
        </div>
        <ul v-if="candidates.length" class="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          <li v-for="c in candidates" :key="c.loan.id" class="flex items-center justify-between gap-3 px-3 py-2.5">
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <b class="text-sm text-slate-800 truncate">{{ c.loan.product || c.loan.type }}</b>
                <span v-if="c.suggested" class="badge badge-ok">추천</span>
                <span v-else class="badge badge-muted">{{ c.loan.type }}</span>
              </div>
              <div class="text-[11px] text-slate-500">{{ c.loan.institution || '금융기관 미지정' }} · {{ c.loan.repaymentMethod }} · 연 {{ c.loan.rate }}% · 만기 {{ c.loan.maturityDate || '–' }}</div>
            </div>
            <div class="flex items-center gap-3">
              <b class="text-sm tabular-nums whitespace-nowrap">{{ formatEokMan(c.loan.balance) }}</b>
              <button type="button" class="btn-mini" @click="open('link', c.loan)">선택</button>
            </div>
          </li>
        </ul>
        <p v-else class="hint">연결할 수 있는 대출이 없어요. 대출 메뉴의 대출이 모두 다른 주택에 연결됐거나 만기 처리됐어요.</p>
      </section>

      <section class="card">
        <div class="flex items-center justify-between flex-wrap gap-2 mb-4">
          <h3 class="text-lg font-extrabold text-slate-900 flex items-center gap-2">
            {{ house.name }} 대출 <span class="count-pill">{{ views.length }}건</span>
          </h3>
          <div v-if="mode === 'none'" class="flex gap-2">
            <button type="button" class="btn-outline" @click="open('pick')">
              기존 대출 연결<span v-if="candidates.some((c) => c.suggested)" class="ml-1 inline-block w-2 h-2 rounded-full bg-brand-500" aria-label="추천 대출 있음" />
            </button>
            <button type="button" class="btn-primary" @click="open('add')">+ 새 대출</button>
          </div>
        </div>

        <!-- 합계 -->
        <div v-if="views.length" class="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
          <div class="rounded-lg bg-slate-50 p-3"><div class="text-xs font-bold text-slate-500">총 잔액</div><b class="tabular-nums">{{ formatEokMan(totals.balance) }}</b></div>
          <div class="rounded-lg bg-slate-50 p-3"><div class="text-xs font-bold text-slate-500">다음 상환액 합계</div><b class="tabular-nums">{{ won(totals.nextPayment) }}</b></div>
          <div class="rounded-lg bg-slate-50 p-3"><div class="text-xs font-bold text-slate-500" title="잔액이 큰 대출의 금리에 더 큰 비중을 둔 평균">가중평균 금리 ⓘ</div><b class="tabular-nums">{{ totals.weightedRate === null ? '–' : totals.weightedRate.toFixed(2) + '%' }}</b></div>
          <div class="rounded-lg bg-slate-50 p-3"><div class="text-xs font-bold text-slate-500">남은 예상 이자</div><b class="tabular-nums">{{ formatEokMan(totals.remainingInterest) }}</b></div>
        </div>

        <p v-if="!views.length" class="text-sm rounded-md bg-slate-50 text-slate-600 px-3 py-3">
          대출이 없나요? 대출이 있다면 연결해야 정확한 순자산이 나와요.
          <template v-if="candidates.some((c) => c.suggested)"><br />대출 메뉴에 연결되지 않은 주택담보대출이 있어요. <button type="button" class="font-bold text-brand-700 hover:underline" @click="open('pick')">연결하기 ›</button></template>
        </p>

        <!-- 대출 카드 -->
        <div class="space-y-4">
          <article v-for="v in views" :key="v.loan.id" :class="['rounded-xl border p-4', v.closed ? 'border-slate-200 bg-slate-50/60' : 'border-slate-200']">
            <div class="flex items-start justify-between gap-3 flex-wrap">
              <div class="min-w-0">
                <div class="flex items-center gap-2 flex-wrap">
                  <b class="text-slate-900">{{ v.loan.product || v.loan.type }}</b>
                  <span class="badge badge-muted">{{ v.loan.repaymentMethod }}</span>
                  <span class="badge badge-muted">연 {{ v.loan.rate }}%</span>
                  <span v-if="v.loan.rateType" class="badge badge-muted">{{ v.loan.rateType }}<template v-if="v.loan.rateType === '혼합' && v.loan.fixedUntil"> · {{ v.loan.fixedUntil }}까지 고정</template></span>
                  <span v-if="v.closed" class="badge badge-ok">상환 완료</span>
                </div>
                <div class="text-[11px] text-slate-500 mt-0.5">{{ v.loan.institution || '금융기관 미지정' }}<template v-if="v.loan.startDate"> · 실행 {{ v.loan.startDate }}</template> · 만기 {{ v.loan.maturityDate || '–' }}</div>
              </div>
              <div v-if="mode === 'none'" class="flex gap-1.5">
                <NuxtLink v-if="!v.closed" :to="{ query: { tab: 'schedule', house: house.id, loan: v.loan.id } }" class="btn-mini">스케줄</NuxtLink>
                <button type="button" class="btn-mini" @click="open('edit', v.loan)">수정</button>
                <button type="button" class="btn-mini" @click="unlink(v.loan)">연결 해제</button>
              </div>
            </div>

            <template v-if="!v.closed">
              <dl class="mt-3 grid grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
                <div>
                  <dt class="text-xs font-bold text-slate-500">현재 잔액</dt>
                  <dd class="font-extrabold tabular-nums">{{ formatEokMan(v.balance) }}</dd>
                  <dd class="text-[11px] text-slate-500">{{ v.balanceAsOf }} 기준 · 입력값</dd>
                </div>
                <div>
                  <dt class="text-xs font-bold text-slate-500">다음 상환 <span class="font-medium">(예상)</span></dt>
                  <template v-if="v.next">
                    <dd class="font-extrabold tabular-nums">{{ won(v.next.payment) }}</dd>
                    <dd class="text-[11px] text-slate-500 tabular-nums">{{ v.next.date }} · 원금 {{ won(v.next.principal) }} · 이자 {{ won(v.next.interest) }}</dd>
                  </template>
                  <dd v-else class="text-slate-400">–</dd>
                </div>
                <div>
                  <dt class="text-xs font-bold text-slate-500">남은 기간 <span class="font-medium">(예상)</span></dt>
                  <dd class="font-extrabold tabular-nums">{{ v.plan ? monthsLabel(v.remainingMonths) : '–' }}</dd>
                  <dd class="text-[11px] text-slate-500">{{ v.lastDate ? `최종 상환 ${v.lastDate}` : '' }}</dd>
                </div>
                <div>
                  <dt class="text-xs font-bold text-slate-500">남은 예상 이자</dt>
                  <dd class="font-extrabold tabular-nums">{{ v.plan ? formatEokMan(v.remainingInterest) : '–' }}</dd>
                  <dd v-if="v.totalInterest !== null" class="text-[11px] text-slate-500">예상 총이자 {{ formatEokMan(v.totalInterest) }}</dd>
                </div>
              </dl>

              <!-- 진행률 -->
              <div class="mt-3">
                <template v-if="v.progressPct !== null">
                  <div class="flex justify-between text-xs text-slate-500">
                    <span>상환 진행률 · 누적 원금 {{ formatEokMan(v.repaid ?? 0) }} / {{ formatEokMan(v.original ?? 0) }} <span class="text-slate-400">({{ v.balanceAsOf }} 잔액 기준)</span></span>
                    <b class="tabular-nums text-slate-700">{{ v.progressPct.toFixed(1) }}%</b>
                  </div>
                  <div class="mt-1 h-2 rounded-full bg-slate-100 overflow-hidden"><div class="h-full rounded-full bg-brand-500" :style="{ width: v.progressPct + '%' }" /></div>
                  <p v-if="v.pastInterestEstimated !== null" class="hint mt-1.5">
                    지금까지 낸 이자
                    <template v-if="v.pastInterestActual">실제 기록 {{ won(v.pastInterestActual) }} + </template>
                    추정 {{ won(v.pastInterestEstimated) }}
                  </p>
                </template>
                <p v-else class="hint">최초 대출 금액·실행일을 입력하면 상환 진행률과 지금까지 낸 이자를 보여 드려요.</p>
              </div>

              <!-- 안내 -->
              <ul class="mt-3 space-y-1.5 text-xs">
                <li v-if="v.error" class="rounded-md bg-rose-50 text-rose-800 px-3 py-2">{{ v.error }}</li>
                <li v-if="staleMonths(v)" class="rounded-md bg-amber-50 text-amber-900 px-3 py-2">잔액이 {{ staleMonths(v) }}개월 전 값이에요. 지금 잔액으로 고치거나, 최초 대출 금액·실행일을 입력하면 실행일부터 정확히 계산해요.</li>
                <li v-if="v.overdueMaturity" class="rounded-md bg-amber-50 text-amber-900 px-3 py-2">만기가 지났는데 잔액이 남아 있어요. 연장했다면 만기일을 새 날짜로 바꿔 주세요.</li>
                <li v-if="v.mismatch && v.quoted !== null && v.computedPayment !== null" class="rounded-md bg-amber-50 text-amber-900 px-3 py-2">
                  은행 고지액 {{ won(v.quoted) }}과 계산값 {{ won(v.computedPayment) }}이 {{ won(Math.abs(v.quoted - v.computedPayment)) }} 차이 나요 — 실행일·거치 기간·금리를 확인해 주세요.
                  <template v-if="v.plan?.mode === 'fromBalance'">지금은 은행 고지액으로 일정을 계산했어요.</template>
                </li>
                <li v-if="v.balloon" class="rounded-md bg-rose-50 text-rose-800 px-3 py-2">
                  지금 상환액대로라면 만기({{ v.balloon.date }})에 {{ won(v.balloon.amount) }}을 한꺼번에 갚아야 해요. 은행 고지액·만기일이 맞는지 확인해 주세요.
                </li>
                <li v-if="balanceGap(v) !== null" class="rounded-md bg-amber-50 text-amber-900 px-3 py-2">
                  {{ v.balanceAsOf }} 기준으로 입력한 잔액이 실행일부터 계산한 잔액({{ won(v.scheduleBalance ?? 0) }})과 {{ won(Math.abs(balanceGap(v) ?? 0)) }} 달라요. 추가 상환·금리 변경이 있었다면 다음 단계의 조건 변경 이력에 기록해 주세요. 앞으로의 일정은 계산 잔액 기준이에요.
                </li>
                <li v-for="n in [...v.notes, ...v.warnings]" :key="n" class="rounded-md bg-slate-50 text-slate-600 px-3 py-2">{{ n }}</li>
              </ul>
              <p v-if="v.plan" class="text-[11px] text-slate-400 mt-2">{{ footer(v) }}</p>
            </template>
            <p v-else class="hint mt-2">만기 처리되었거나 잔액이 0인 대출이에요. 순자산 계산에서 빠집니다.</p>
            <HousingLoanHistory v-if="mode === 'none'" :loan="v.loan" @notify="(k, t) => emit('notify', k, t)" />
          </article>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped src="./housing.css"></style>
