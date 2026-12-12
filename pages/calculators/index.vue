<script setup lang="ts">
// 공개 계산기 목록 — 빌드 때 HTML로 미리 그려지는 공개 콘텐츠 (nuxt.config.ts routeRules).
// 계산기마다 '이럴 때 쓰세요'(대표 상황)를 붙여, 어떤 계산기를 열어야 할지 목록에서 바로 고를 수 있게 한다.
import { CALCULATORS } from '~/utils/calculators'
import { findArticle } from '~/utils/articles'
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

/** 계산기별 대표 상황 — 새 계산기를 추가하면 여기도 채운다 (비어 있으면 목록에 상황이 나오지 않을 뿐이다) */
const USE_CASES: Record<string, string[]> = {
  'loan-repayment': [
    '대출을 받기 전에 원리금균등·원금균등·만기일시 중 어느 방식이 총이자가 적은지 비교할 때',
    '금리가 0.5%p 오르내리면 월 상환액이 얼마나 달라지는지 미리 보고 싶을 때'
  ],
  prepayment: [
    '성과급이나 적금 만기로 목돈이 생겨 대출을 먼저 갚을지 고민될 때',
    '갚는다면 기간을 줄일지, 월 상환액을 줄일지 이자 차이를 보고 싶을 때',
    '중도상환수수료를 내고도 이득인지 확인할 때'
  ],
  'card-deduction': [
    '연말이 다가와 남은 기간에 신용카드와 체크카드 중 무엇을 써야 할지 정할 때',
    '총급여의 25% 문턱을 넘었는지, 공제 한도까지 얼마가 남았는지 알고 싶을 때'
  ],
  'savings-goal': [
    '전세 보증금·자동차·여행처럼 기한이 있는 목표에 매달 얼마를 모아야 하는지 정할 때',
    '지금 모으는 속도로는 목표에 언제 닿는지 확인할 때'
  ]
}

const items = CALCULATORS.map((c) => ({
  ...c,
  cases: USE_CASES[c.slug] ?? [],
  articles: c.relatedArticles.map(findArticle).filter((a): a is NonNullable<typeof a> => !!a)
}))
</script>

<template>
  <div class="w-full max-w-3xl mx-auto px-4 sm:px-6 py-12">
    <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900">생활 금융 계산기</h1>
    <p class="mt-3 text-slate-600 leading-relaxed">
      가계부를 쓰다 보면 자주 부딪히는 질문 — 이 대출 이자가 얼마인지, 목돈으로 대출을 먼저 갚을지, 카드 공제를 얼마나 받는지,
      목표까지 매달 얼마를 모아야 하는지 — 를 바로 계산해 볼 수 있습니다. 회원가입이 필요 없고, 입력한 숫자는 저장되지 않습니다.
      계산 방식과 결과 읽는 법을 각 계산기 아래에 함께 정리했습니다.
    </p>

    <ul class="mt-8 space-y-4">
      <li v-for="c in items" :key="c.slug" class="rounded-xl border border-slate-200 bg-white p-5">
        <h2 class="text-lg font-bold text-slate-900 leading-snug">
          <NuxtLink :to="`/calculators/${c.slug}/`" class="hover:text-brand-700">{{ c.name }}</NuxtLink>
        </h2>
        <p class="mt-2 text-sm text-slate-600 leading-relaxed">{{ c.description }}</p>
        <template v-if="c.cases.length">
          <div class="mt-3 text-xs font-semibold text-slate-500">이럴 때 쓰세요</div>
          <ul class="mt-1 list-disc pl-5 space-y-1 text-sm text-slate-600 leading-relaxed">
            <li v-for="(u, i) in c.cases" :key="i">{{ u }}</li>
          </ul>
        </template>
        <div class="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          <NuxtLink :to="`/calculators/${c.slug}/`" class="text-sm font-semibold text-brand-700">계산하기 →</NuxtLink>
          <NuxtLink v-for="a in c.articles" :key="a.slug" :to="`/articles/${a.slug}/`" class="text-sm text-slate-500 underline underline-offset-2 hover:text-slate-800">
            관련 글: {{ a.title.split(' — ')[0] }}
          </NuxtLink>
        </div>
      </li>
    </ul>

    <section class="mt-10 rounded-xl border border-slate-200 bg-white p-5">
      <h2 class="text-base font-bold text-slate-900">계산기를 만드는 원칙</h2>
      <ul class="mt-3 list-disc pl-5 space-y-1.5 text-sm text-slate-600 leading-relaxed">
        <li><b>계산 공식을 공개합니다.</b> 각 계산기 아래에 쓰인 공식과 예시 숫자를 적어, 결과를 손으로 다시 계산해 볼 수 있습니다.</li>
        <li><b>가계부 앱과 같은 계산 코드를 씁니다.</b> 대표 사례는 자동 테스트로 확인합니다.</li>
        <li><b>입력값은 서버로 보내지 않습니다.</b> 계산은 모두 브라우저 안에서 이루어집니다.</li>
        <li><b>세법 기준 연도를 밝힙니다.</b> 카드 소득공제처럼 해마다 바뀔 수 있는 규칙은 어느 해 기준인지 화면에 적어 둡니다.</li>
      </ul>
    </section>

    <p class="mt-10 text-sm text-slate-500 leading-relaxed">
      계산 결과는 입력한 값과 일반적인 계산 방식으로 낸 추정치입니다. 실제 대출 조건이나 연말정산 결과와 다를 수 있으니
      중요한 결정 전에는 해당 금융기관이나 국세청 홈택스에서 확인하세요. 실제 거래내역으로 같은 계산을 이어 하고 싶다면
      <NuxtLink to="/" class="text-brand-700 underline underline-offset-2">무료 가계부</NuxtLink>를 써 보세요.
    </p>
  </div>
</template>
