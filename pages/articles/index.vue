<script setup lang="ts">
// 가계부 정보 글 목록 — 빌드 때 HTML로 미리 그려지는 공개 콘텐츠 (nuxt.config.ts routeRules).
// 주제(category)별로 묶어 보여 주고, 주제마다 어떤 글을 모았는지 한 문단으로 설명한다.
import { sortedArticles, type Article } from '~/utils/articles'
import { CALCULATORS } from '~/utils/calculators'

definePageMeta({ layout: 'content' })

const TITLE = '가계부 팁 · 가계부'
const DESC = '연말정산 카드 소득공제, 맞벌이 공제 전략, 고정비 줄이기, 대출 중도상환 등 생활 속 돈 관리 팁을 모았습니다.'
useHead({
  title: TITLE,
  meta: [
    { name: 'description', content: DESC },
    { property: 'og:title', content: TITLE },
    { property: 'og:description', content: DESC }
  ]
})

const CATEGORY_INTRO: Record<Article['category'], string> = {
  '연말정산': '신용카드·체크카드 소득공제가 어떤 순서로 계산되는지, 맞벌이 부부와 부양가족의 카드 사용액은 누구 공제로 모으는 게 나은지를 계산 예시로 설명합니다. 공제율과 한도는 글마다 기준 연도를 밝혀 두었습니다.',
  '가계부 쓰는 법': '가계부를 오래 쓰는 사람들은 매일 적기보다 정해진 때에 몰아서 정리합니다. 고정비와 변동비를 나누는 기준, 한 달에 한 번 10분이면 끝나는 마감 순서처럼 꾸준히 쓰는 방법을 다룹니다.',
  '대출·자산': '목돈이 생겼을 때 대출을 먼저 갚을지, 갚는다면 기간을 줄일지 월 상환액을 줄일지처럼 숫자로 따져 볼 수 있는 결정을 다룹니다. 계산 공식과 함께 실제 숫자 예시를 실었습니다.'
}
const ORDER: Article['category'][] = ['연말정산', '대출·자산', '가계부 쓰는 법']

const all = sortedArticles()
const groups = ORDER
  .map((cat) => ({ cat, intro: CATEGORY_INTRO[cat], items: all.filter((a) => a.category === cat) }))
  .filter((g) => g.items.length)
</script>

<template>
  <div class="w-full max-w-3xl mx-auto px-4 sm:px-6 py-12">
    <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900">가계부 팁</h1>
    <p class="mt-3 text-slate-600 leading-relaxed">
      가계부를 쓰다 보면 숫자는 모이는데 "그래서 무엇을 바꿔야 하지?"에서 막히곤 합니다. 이곳에는 연말정산 카드 공제, 대출 상환,
      고정비 관리처럼 가계에서 자주 마주치는 결정을 계산 예시와 함께 정리한 글을 모았습니다. 모든 글은 결론을 맨 위 '핵심 요약'에 먼저
      적고, 그 결론이 나온 계산 과정을 본문에서 차례로 보여 줍니다.
    </p>

    <section v-for="g in groups" :key="g.cat" class="mt-10">
      <h2 class="text-xl font-bold text-slate-900">{{ g.cat }} <span class="text-sm font-normal text-slate-400">{{ g.items.length }}편</span></h2>
      <p class="mt-2 text-[15px] text-slate-600 leading-relaxed">{{ g.intro }}</p>
      <ul class="mt-4 space-y-4">
        <li v-for="a in g.items" :key="a.slug">
          <NuxtLink :to="`/articles/${a.slug}/`" class="block rounded-xl border border-slate-200 bg-white p-5 hover:border-brand-300 hover:shadow-sm transition">
            <h3 class="text-lg font-bold text-slate-900 leading-snug">{{ a.title }}</h3>
            <p class="mt-2 text-sm text-slate-600 leading-relaxed">{{ a.description }}</p>
            <div class="mt-3 text-xs text-slate-400">{{ a.published }} · 약 {{ a.minutes }}분</div>
          </NuxtLink>
        </li>
      </ul>
    </section>

    <section class="mt-12 rounded-xl border border-slate-200 bg-white p-5">
      <h2 class="text-base font-bold text-slate-900">글을 이렇게 씁니다</h2>
      <ul class="mt-3 list-disc pl-5 space-y-1.5 text-sm text-slate-600 leading-relaxed">
        <li>세법·금융 제도를 다룬 글에는 근거가 되는 법령과 공식 자료를 '참고 자료'로 달아 둡니다.</li>
        <li>공제율·한도처럼 해마다 바뀔 수 있는 숫자는 기준 연도를 밝히고, 다시 확인하면 '내용 확인' 날짜를 고칩니다.</li>
        <li>특정 카드·대출 상품을 추천하거나 제휴 링크를 넣지 않습니다.</li>
      </ul>
      <p class="mt-3 text-sm text-slate-600">
        글쓴이와 운영 원칙은 <NuxtLink to="/about/" class="text-brand-700 underline underline-offset-2">운영자 소개</NuxtLink>에,
        틀린 내용 제보는 <NuxtLink to="/contact/" class="text-brand-700 underline underline-offset-2">문의</NuxtLink>에서 받습니다.
      </p>
    </section>

    <section class="mt-8">
      <h2 class="text-base font-bold text-slate-900">숫자를 직접 넣어 보고 싶다면</h2>
      <p class="mt-2 text-sm text-slate-600 leading-relaxed">글에 나온 계산은 회원가입 없이 쓰는 계산기로 내 숫자에 맞춰 바로 해 볼 수 있습니다.</p>
      <ul class="mt-3 flex flex-wrap gap-2">
        <li v-for="c in CALCULATORS" :key="c.slug">
          <NuxtLink :to="`/calculators/${c.slug}/`" class="inline-block rounded-full border border-slate-200 bg-white px-3 py-1.5 text-sm text-brand-700 hover:border-brand-300">{{ c.name }}</NuxtLink>
        </li>
      </ul>
    </section>
  </div>
</template>
