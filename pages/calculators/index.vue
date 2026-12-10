<script setup lang="ts">
// 공개 계산기 목록 — 빌드 때 HTML로 미리 그려지는 공개 콘텐츠 (nuxt.config.ts routeRules).
import { CALCULATORS } from '~/utils/calculators'
import { SITE_NAME } from '~/utils/site'

definePageMeta({ layout: 'content' })

const TITLE = `생활 금융 계산기 · ${SITE_NAME}`
const DESC = '대출 이자, 중도상환, 카드 소득공제, 목표 저축을 회원가입 없이 바로 계산하는 무료 계산기입니다.'
useHead({
  title: TITLE,
  meta: [
    { name: 'description', content: DESC },
    { property: 'og:title', content: TITLE },
    { property: 'og:description', content: DESC }
  ]
})
</script>

<template>
  <div class="w-full max-w-3xl mx-auto px-4 sm:px-6 py-12">
    <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900">생활 금융 계산기</h1>
    <p class="mt-3 text-slate-600 leading-relaxed">
      가계부를 쓰다 보면 자주 부딪히는 질문 — 이 대출 이자가 얼마인지, 목돈으로 대출을 먼저 갚을지, 카드 공제를 얼마나 받는지,
      목표까지 매달 얼마를 모아야 하는지 — 를 바로 계산해 볼 수 있습니다. 회원가입이 필요 없고, 입력한 숫자는 저장되지 않습니다.
      계산 방식과 결과 읽는 법을 각 계산기 아래에 함께 정리했습니다.
    </p>

    <ul class="mt-8 grid gap-4 sm:grid-cols-2">
      <li v-for="c in CALCULATORS" :key="c.slug">
        <NuxtLink :to="`/calculators/${c.slug}/`" class="block h-full rounded-xl border border-slate-200 bg-white p-5 hover:border-brand-300 hover:shadow-sm transition">
          <h2 class="text-lg font-bold text-slate-900 leading-snug">{{ c.name }}</h2>
          <p class="mt-2 text-sm text-slate-600 leading-relaxed">{{ c.description }}</p>
          <div class="mt-3 text-sm font-semibold text-brand-700">계산하기 →</div>
        </NuxtLink>
      </li>
    </ul>

    <p class="mt-10 text-sm text-slate-500 leading-relaxed">
      계산 결과는 입력한 값과 일반적인 계산 방식으로 낸 추정치입니다. 실제 대출 조건이나 연말정산 결과와 다를 수 있으니
      중요한 결정 전에는 해당 금융기관이나 국세청 홈택스에서 확인하세요. 실제 거래내역으로 같은 계산을 이어 하고 싶다면
      <NuxtLink to="/" class="text-brand-700 underline underline-offset-2">무료 가계부</NuxtLink>를 써 보세요.
    </p>
  </div>
</template>
