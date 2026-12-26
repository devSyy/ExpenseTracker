<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useExpenses } from '~/composables/useExpenses'
import { useFamily } from '~/composables/useFamily'
import { useTaxonomies } from '~/composables/useTaxonomies'
import { useCards } from '~/composables/useCards'
import { baseTxId } from '~/utils/txSplit'
import { inPeriod, inactiveUploads, periodToFilters } from '~/utils/cardLink'
import type TransactionsTable from '~/components/TransactionsTable.vue'

const { transactions, filteredAll, filters, warnings, reapplyDescriptionRules } = useExpenses()
const { hasActiveMember, activeMembers, isMemberActive, memberName, primaryMemberId } = useFamily()
const { categories } = useTaxonomies()
const isHiddenCategory = (name: string) => categories.value.some((c) => c.name === name && c.hidden)

// 구성 팝업의 상위 거래를 누르면 아래 거래내역 표에서 그 행으로 이동해 강조한다
const txTable = ref<InstanceType<typeof TransactionsTable> | null>(null)
function showTx(id: string) {
  const t = filteredAll.value.find((x) => x.id === baseTxId(id))
  if (t) txTable.value?.focusTx(t)
}

// 다른 화면(수입/지출의 카테고리 합산 등)에서 `/?tx=<거래 id>`로 넘어오면 거래내역 표에서 그 거래를 보여 준다.
// 기간·카테고리 등 전역 필터에 가려 있을 수 있으므로 그 거래의 연·월로 맞추고 나머지 필터는 푼다.
// 새로고침 직후엔 거래가 아직 로드되지 않았을 수 있어, 거래·표가 준비될 때까지 기다렸다가 한 번만 처리한다.
// Nuxt 기본 스크롤 동작은 다른 페이지에서 넘어오면 새 페이지 렌더가 끝난 뒤(page:finish) 창을 맨 위로 올려,
// 아래 focusTx가 시작한 행 스크롤을 덮어 버린다. `?tx=`로 들어올 때만 맨 위 이동을 끈다 (뒤로/앞으로 복원은 그대로).
definePageMeta({ scrollToTop: (to) => !to.query.tx && !to.query.card })
const route = useRoute()
const router = useRouter()
// 거래를 찾았지만 전역 필터로 풀 수 없는 이유(숨김 카테고리·체크 해제된 가족)로 보여 줄 수 없을 때의 안내
const txNotice = ref('')
watch(
  [() => route.query.tx, () => transactions.value.length, txTable],
  async ([q]) => {
    const id = Array.isArray(q) ? q[0] : q
    if (!id || !txTable.value) return
    const t = transactions.value.find((x) => x.id === id)
    if (!t) return
    const { tx: _, ...rest } = route.query
    router.replace({ query: rest })
    txNotice.value = ''
    // 기간·카테고리 필터와 달리 가족 선택·카테고리 숨김은 사용자 설정이라 여기서 바꾸지 않고 이유를 알린다
    if (!isMemberActive(t.memberId)) {
      const who = memberName(t.memberId ?? primaryMemberId.value) || '다른 가족'
      txNotice.value = `'${t.description}' 거래는 ${who}의 가계부에 있어 표시되지 않습니다. 왼쪽 사이드바에서 ${who}을(를) 체크하면 볼 수 있습니다.`
      return
    }
    if (isHiddenCategory(t.category)) {
      txNotice.value = `'${t.description}' 거래는 숨긴 카테고리 '${t.category}'에 속해 표시되지 않습니다. 설정 > 카테고리에서 숨김을 풀면 볼 수 있습니다.`
      return
    }
    filters.year = t.year
    filters.month = t.month
    filters.category = 'all'
    filters.payment = 'all'
    filters.costType = 'all'
    filters.search = ''
    await nextTick()
    txTable.value?.focusTx(t)
  },
  { immediate: true }
)

// 카드 관리의 '사용내역 확인'(`/?card=<카드 ID>&period=<카드 페이지 기간>`) — 그 카드 거래만 거래내역 표에 보여 준다.
// 기간은 카드 페이지와 맞추고 나머지 전역 필터는 푼다(`?tx=`와 같은 정책). 거르는 기준은 카드 관리와 같은
// cardIdOfTx(결제수단 이름 + 올린 사람 범위)라 이름이 같은 다른 구성원 거래는 섞이지 않는다 (TransactionsTable 카드 필터).
// 대시보드는 거래를 '올린 사람'이 사이드바에서 체크돼 있어야 보여 주므로(카드 페이지는 명의자 기준), 가려진 건수를 알린다.
// 가족 선택은 사용자 설정이라 여기서 바꾸지 않는다.
const cards = useCards()
watch(
  [() => route.query.card, () => transactions.value.length, txTable],
  async ([q]) => {
    const id = Array.isArray(q) ? q[0] : q
    if (!id || !txTable.value || route.query.tx) return
    // 새로고침 직후라 거래가 아직 비어 있으면 로드될 때까지 기다린다 (거래 수가 바뀌면 다시 불린다)
    if (transactions.value.length === 0) return
    const { card: _c, period: p, ...rest } = route.query
    const period = Array.isArray(p) ? p[0] : p
    router.replace({ query: rest })
    txNotice.value = ''
    const card = cards.state.value.cards.find((c) => c.id === id)
    if (!card) {
      txNotice.value = '카드를 찾을 수 없습니다 — 카드 관리에서 삭제되었을 수 있어요.'
      return
    }
    const f = periodToFilters(period ?? null, new Date())
    filters.year = f.year
    filters.month = f.month
    filters.category = 'all'
    filters.payment = 'all'
    filters.costType = 'all'
    filters.search = ''
    const mine = transactions.value.filter((t) =>
      inPeriod(t, f) && !isHiddenCategory(t.category) && cards.cardIdOfTx(t) === card.id
    )
    const hidden = inactiveUploads(mine, isMemberActive)
    if (hidden.length > 0) {
      const total = hidden.reduce((s, h) => s + h.count, 0)
      const who = hidden.map((h) => `${memberName(h.memberId ?? primaryMemberId.value) || '다른 가족'} ${h.count}건`).join(', ')
      txNotice.value = `'${card.name}' 거래 중 ${total}건(${who})은 사이드바에서 체크되지 않은 가족이 올린 거래라 표시되지 않습니다. 왼쪽 사이드바에서 해당 가족을 체크하면 함께 볼 수 있습니다.`
    }
    await nextTick()
    await txTable.value?.showCard({ id: card.id, name: card.name })
  },
  { immediate: true }
)

// 선택(체크)된 가족들의 거래 건수 — 필터와 무관하게 "합산 대상 데이터가 있는지"만 본다.
const activeCount = computed(
  () => transactions.value.filter((t) => isMemberActive(t.memberId)).length
)
const hasData = computed(() => hasActiveMember.value && activeCount.value > 0)
const hasStoredButHidden = computed(() => !hasActiveMember.value && transactions.value.length > 0)
const activeNames = computed(() => activeMembers.value.map((m) => m.name).join(' + '))

// 거래가 새로 로드될 때마다(파일 업로드/새로고침 후 localStorage 복원 등)
// 내용 기반 분류 룰을 자동 적용한다. 예: "출금 내역" / "입금 내역" → "입출금".
watch(
  () => transactions.value.length,
  (n, prev) => {
    if (n > 0 && n !== prev) reapplyDescriptionRules()
  },
  { immediate: true }
)
</script>

<template>
  <!--
    페이지 컨테이너:
    - 모바일/태블릿: 화면 폭 그대로(좌우 패딩만)
    - 노트북(1280+): 1360px
    - QHD(1792+): 1700px
    - 4K(2240+): 2000px / 울트라와이드(2880+): 2400px
    .page-shell 정의는 assets/css/tailwind.css 참고
   -->
  <div class="page-shell section-gap">
    <!-- 대시보드는 화면에 큰 제목이 없다 — 검색엔진·화면 낭독기용 페이지 제목만 숨겨서 둔다 -->
    <h1 class="sr-only">가계부 대시보드 — 엑셀 업로드로 지출 자동 분류·시각화</h1>
    <UploadCard />

    <div v-if="txNotice" class="card border-amber-200 bg-amber-50 ring-amber-200 flex items-start justify-between gap-3">
      <p class="text-sm text-amber-800">{{ txNotice }}</p>
      <button type="button" class="text-xs text-amber-700 underline whitespace-nowrap" @click="txNotice = ''">닫기</button>
    </div>

    <div v-if="warnings.length > 0" class="card border-amber-200 bg-amber-50 ring-amber-200">
      <h3 class="font-semibold text-amber-800">주의</h3>
      <ul class="mt-2 list-disc list-inside text-sm text-amber-800 space-y-1">
        <li v-for="w in warnings" :key="w">{{ w }}</li>
      </ul>
    </div>

    <template v-if="hasData">
      <div v-if="activeMembers.length > 1" class="px-1 text-xs text-slate-500">
        합산 표시 중: <b class="text-slate-700">{{ activeNames }}</b>
        · 총 {{ activeCount.toLocaleString('ko-KR') }}건
        <span class="text-slate-400">(가족별 데이터는 각각 독립 저장됩니다)</span>
      </div>

      <FiltersBar />
      <!-- 핵심 결과: 순수지 + 수입은 어디로 갔나 -->
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <NetBalanceHero />
        <IncomeAllocationCard />
      </div>

      <KPICards />

      <!-- 수입지출 Sankey 흐름 -->
      <ChartsIncomeExpenseFlow @pick-tx="showTx" />

      <!-- 저축 비율 (저축 ÷ 수입) -->
      <ChartsSavingsRateCard />

      <!--
        차트 그리드:
        - <md (모바일/좁은 태블릿): 1컬럼 세로 적층
        - md~lg (태블릿): 메인 차트만 가로 풀폭, 보조 차트는 아래
        - lg~3xl (일반 데스크톱): 메인 2/3 + 보조 1/3
        - 3xl+ (1792+ FHD/QHD): 메인 3/4 + 보조 1/4 — 보조가 너무 커지지 않도록 비율 조정
       -->
      <!-- <div class="grid grid-cols-1 lg:grid-cols-3 3xl:grid-cols-4 gap-4">
        <div class="lg:col-span-2 3xl:col-span-3">
          <ChartsPeriodTrendChart />
        </div>
        <ChartsFixedVariableDonut />
      </div> -->

      <!-- <div class="grid grid-cols-1 lg:grid-cols-3 3xl:grid-cols-4 gap-4">
        <div class="lg:col-span-2 3xl:col-span-3">
          <ChartsCategoryStack />
        </div>
        <ChartsCategoryDonut />
      </div> -->

      <!-- <div class="grid grid-cols-1 lg:grid-cols-3 3xl:grid-cols-4 gap-4">
        <div class="lg:col-span-2 3xl:col-span-3">
          <ChartsPaymentBar />
        </div>
        <CategoryLeaderboard />
      </div> -->
    </template>

    <section v-else class="card">
      <div class="py-10 text-center">
        <div class="text-4xl">{{ hasStoredButHidden ? '👥' : '📊' }}</div>
        <h3 class="mt-3 text-lg font-semibold text-slate-900">
          {{ hasStoredButHidden ? '표시할 가족이 선택되지 않았습니다' : '아직 불러온 가계부가 없습니다' }}
        </h3>
        <p class="mt-1 text-sm text-slate-500">
          <template v-if="hasStoredButHidden">
            왼쪽 사이드바에서 가족 구성원을 체크하면 해당 가족의 가계부가 합산되어 표시됩니다.
          </template>
          <template v-else>
            위에서 엑셀 파일을 업로드하거나 샘플 데이터를 불러와 대시보드를 둘러보세요.
            <br />엑셀 없이 시작하려면 아래 거래내역의 <b class="text-slate-700">+ 추가</b>로 직접 입력하면 됩니다.
          </template>
        </p>

        <div class="mt-8 text-left max-w-2xl mx-auto grid sm:grid-cols-2 gap-4">
          <div class="rounded-xl border border-slate-200 p-4">
            <div class="text-xs font-semibold text-slate-500 uppercase">자동 분류</div>
            <ul class="mt-2 text-sm text-slate-700 space-y-1">
              <li>· 기간: 주/월/분기/반기/연도</li>
              <li>· 구분: 고정비 / 변동비</li>
              <li>· 카테고리: 식비·마트·공과금·통신·대출이자 등</li>
              <li>· 결제수단: 롯데·삼성·지역화폐·신한체크·토스1/2</li>
            </ul>
          </div>
          <div class="rounded-xl border border-slate-200 p-4">
            <div class="text-xs font-semibold text-slate-500 uppercase">필요한 열</div>
            <ul class="mt-2 text-sm text-slate-700 space-y-1">
              <li>· <b>날짜</b> (필수) – 예: 2026-01-15</li>
              <li>· <b>금액</b> (필수) – 예: 15,900</li>
              <li>· 내용 · 카테고리 · 결제수단 · 구분</li>
              <li>· 헤더명은 한/영 모두 자동 인식</li>
            </ul>
            <div class="mt-3 rounded-lg bg-brand-50 border border-brand-200 px-3 py-2 text-sm text-brand-800 leading-relaxed">
              💡 <b class="font-semibold">뱅크샐러드</b> 입출금(가계부) 내역 엑셀은
              변환 없이 그대로 올리면 됩니다.
            </div>
          </div>
        </div>
      </div>
    </section>

    <!--
      거래내역은 데이터가 없어도 보여준다 — 엑셀 업로드 없이 '+ 추가'로 첫 거래를 입력할 수 있게.
      두 분기 밖에 두어야 첫 거래가 추가되며 대시보드로 바뀔 때 다시 마운트되지 않는다(추가 완료 메시지 유지).
      표시할 가족이 없으면 추가한 거래도 보이지 않으므로 숨긴다.
     -->
    <TransactionsTable v-if="hasActiveMember" ref="txTable" />
  </div>
</template>
