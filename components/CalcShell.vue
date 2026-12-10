<script setup lang="ts">
// 공개 계산기 페이지 공통 틀 — 제목·계산기·설명·자주 묻는 질문·관련 글·면책 문구.
// 빌드 때 HTML로 미리 그려지므로(nuxt.config.ts routeRules) 브라우저 저장소를 읽지 않는다.
// 페이지는 slot 세 개를 채운다: lead(한두 문단 소개), default(입력·결과), guide(계산 방법·해석 본문).
import { CALCULATORS, findCalculator } from '~/utils/calculators'
import { findArticle } from '~/utils/articles'
import { SITE_NAME, SITE_URL } from '~/utils/site'

export interface CalcFaq { q: string; a: string }

const props = defineProps<{ slug: string; faqs: CalcFaq[] }>()

const calc = findCalculator(props.slug)
if (!calc) throw createError({ statusCode: 404, statusMessage: '계산기를 찾을 수 없습니다', fatal: true })

const related = calc.relatedArticles.map(findArticle).filter((a): a is NonNullable<typeof a> => !!a)
const others = CALCULATORS.filter((c) => c.slug !== calc.slug)
const url = `${SITE_URL}/calculators/${calc.slug}/`

useHead({
  title: `${calc.name} · ${SITE_NAME}`,
  meta: [
    { name: 'description', content: calc.description },
    { property: 'og:title', content: calc.title },
    { property: 'og:description', content: calc.description }
  ],
  script: [
    {
      type: 'application/ld+json',
      innerHTML: JSON.stringify([
        {
          '@context': 'https://schema.org',
          '@type': 'WebApplication',
          name: calc.name,
          url,
          description: calc.description,
          applicationCategory: 'FinanceApplication',
          operatingSystem: 'Web',
          inLanguage: 'ko',
          dateModified: calc.reviewed,
          offers: { '@type': 'Offer', price: '0', priceCurrency: 'KRW' }
        },
        {
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          mainEntity: props.faqs.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } }))
        }
      ])
    }
  ]
})
</script>

<template>
  <article v-if="calc" class="w-full max-w-3xl mx-auto px-4 sm:px-6 py-10">
    <nav class="text-sm text-slate-500">
      <NuxtLink to="/calculators/" class="hover:text-slate-800">계산기</NuxtLink>
      <span class="mx-1.5">›</span>
      <span>{{ calc.name }}</span>
    </nav>
    <h1 class="mt-3 text-2xl sm:text-3xl font-extrabold text-slate-900 leading-snug">{{ calc.title }}</h1>
    <p class="mt-3 text-sm text-slate-500">
      게시 {{ calc.published }}<template v-if="calc.reviewed !== calc.published"> · 계산 기준 확인 {{ calc.reviewed }}</template>
      · 회원가입 없이 무료 · 입력값은 저장되지 않습니다
    </p>

    <div class="calc-prose mt-5"><slot name="lead" /></div>

    <section class="mt-6 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-sm" aria-label="계산기">
      <slot />
    </section>

    <div class="calc-prose mt-10"><slot name="guide" /></div>

    <section class="mt-12" aria-labelledby="faq-title">
      <h2 id="faq-title" class="text-xl font-bold text-slate-900">자주 묻는 질문</h2>
      <dl class="mt-4 divide-y divide-slate-200 border-y border-slate-200">
        <div v-for="f in faqs" :key="f.q" class="py-4">
          <dt class="font-semibold text-slate-900">{{ f.q }}</dt>
          <dd class="mt-1.5 text-[15px] text-slate-600 leading-relaxed">{{ f.a }}</dd>
        </div>
      </dl>
    </section>

    <div class="mt-10 rounded-xl border border-brand-200 bg-brand-50 p-5">
      <p class="text-sm text-slate-700">
        한 번 계산하고 끝내지 않고 실제 거래내역과 함께 관리하고 싶다면, 무료 가계부에서 이어서 할 수 있습니다.
        데이터는 내 브라우저에만 저장됩니다.
      </p>
      <a :href="calc.appLink.to" class="mt-3 x-btn-primary">{{ calc.appLink.label }} →</a>
    </div>

    <section v-if="related.length" class="mt-12 border-t border-slate-200 pt-8">
      <h2 class="text-lg font-bold text-slate-900">함께 읽으면 좋은 글</h2>
      <ul class="mt-4 space-y-3">
        <li v-for="a in related" :key="a.slug">
          <NuxtLink :to="`/articles/${a.slug}/`" class="text-brand-700 hover:underline">{{ a.title }}</NuxtLink>
        </li>
      </ul>
    </section>

    <section class="mt-10">
      <h2 class="text-lg font-bold text-slate-900">다른 계산기</h2>
      <ul class="mt-4 grid gap-3 sm:grid-cols-3">
        <li v-for="o in others" :key="o.slug">
          <NuxtLink :to="`/calculators/${o.slug}/`" class="block h-full rounded-xl border border-slate-200 bg-white p-4 hover:border-brand-300">
            <div class="font-bold text-slate-900">{{ o.name }}</div>
            <p class="mt-1 text-xs text-slate-500 leading-relaxed">{{ o.description }}</p>
          </NuxtLink>
        </li>
      </ul>
    </section>

    <p class="mt-10 text-xs text-slate-400 leading-relaxed">
      이 계산기는 일반적인 계산 방식으로 낸 추정치를 보여 주며, 개인의 상황에 맞는 세무·금융 자문이 아닙니다.
      실제 금융기관의 상환 조건이나 연말정산 결과와 다를 수 있으니 중요한 결정 전에는 해당 금융기관이나 국세청 홈택스에서 확인하세요.
    </p>
  </article>
</template>

<style>
/* slot 본문(페이지 쪽에서 쓴 h2·p·표)에도 적용되도록 scoped 를 쓰지 않는다 — 클래스 이름으로 범위를 좁힌다 */
.calc-prose { @apply text-[16px] leading-[1.85] text-slate-700; }
.calc-prose h2 { @apply mt-10 mb-3 text-xl font-bold text-slate-900; }
.calc-prose h3 { @apply mt-6 mb-2 text-base font-bold text-slate-900; }
.calc-prose p { @apply mt-4; }
.calc-prose > p:first-child { @apply mt-0; }
.calc-prose ul { @apply mt-3 list-disc pl-5 space-y-1.5; }
.calc-prose ol { @apply mt-3 list-decimal pl-5 space-y-1.5; }
.calc-prose b { @apply text-slate-900; }
.calc-prose a { @apply text-brand-700 underline underline-offset-2; }
.calc-prose table { @apply mt-4 w-full text-sm border-collapse block overflow-x-auto sm:table; }
.calc-prose th { @apply bg-slate-100 text-left font-semibold text-slate-800 px-3 py-2 border border-slate-200 whitespace-nowrap; }
.calc-prose td { @apply px-3 py-2 border border-slate-200 align-top; }
.calc-prose .formula { @apply mt-3 rounded-lg bg-slate-100 px-4 py-3 font-mono text-sm text-slate-800 overflow-x-auto whitespace-pre; }

/* 계산기 입력·결과 공통 */
.calc-grid { @apply grid gap-4 sm:grid-cols-2; }
.calc-unit { @apply relative; }
.calc-unit > input { @apply pr-12 text-right tabular-nums; }
.calc-unit > span { @apply absolute right-3 top-1/2 -translate-y-1/2 text-sm text-slate-400 pointer-events-none; }
.calc-hint { @apply text-xs text-slate-400; }
.calc-results { @apply mt-6 grid gap-3 grid-cols-2 sm:grid-cols-3; }
.calc-say { @apply mt-5 rounded-xl bg-brand-50 border border-brand-100 px-4 py-3 text-[15px] leading-relaxed text-slate-700; }
.calc-table { @apply mt-5 w-full text-sm tabular-nums; }
.calc-table th { @apply py-2 px-2 text-xs font-bold text-slate-500 text-right border-b border-slate-200 whitespace-nowrap; }
.calc-table th:first-child, .calc-table td:first-child { @apply text-left; }
.calc-table td { @apply py-2 px-2 text-right border-b border-slate-100 whitespace-nowrap; }
</style>
