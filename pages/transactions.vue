<script setup lang="ts">
// 거래내역 전용 화면 — 대시보드 맨 아래에 있는 표와 같은 컴포넌트·같은 데이터·같은 필터를 쓴다.
// 대시보드의 표는 그대로 둔다 (구성 팝업·카드 관리에서 그 표의 행으로 이동하는 기능이 있다).
import { computed, watch } from 'vue'
import { useExpenses } from '~/composables/useExpenses'
import { useFamily } from '~/composables/useFamily'

useHead({ title: '거래내역 · 가계부' })

const { transactions, reapplyDescriptionRules } = useExpenses()
const { hasActiveMember } = useFamily()
const isEmpty = computed(() => transactions.value.length === 0)

// 대시보드를 거치지 않고 바로 열어도 같은 분류가 보이도록 내용 기반 분류를 똑같이 적용한다
watch(
  () => transactions.value.length,
  (n, prev) => { if (n > 0 && n !== prev) reapplyDescriptionRules() },
  { immediate: true }
)
</script>

<template>
  <div class="page-shell section-gap">
    <h1 class="text-xl font-extrabold text-slate-900">거래내역</h1>
    <section v-if="!hasActiveMember" class="card py-10 text-center text-sm text-slate-500">
      왼쪽 사이드바에서 가족 구성원을 체크하면 거래가 표시됩니다.
    </section>
    <template v-else>
      <p v-if="isEmpty" class="card text-sm text-slate-600">
        아직 거래가 없습니다. 아래 <b>+ 추가</b>로 직접 입력하거나
        <NuxtLink to="/dashboard" class="text-brand-700 font-semibold underline">대시보드에서 엑셀을 올려</NuxtLink> 시작하세요.
      </p>
      <FiltersBar v-else />
      <TransactionsTable />
    </template>
  </div>
</template>
