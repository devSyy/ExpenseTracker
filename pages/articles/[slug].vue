<script setup lang="ts">
// 가계부 정보 글 본문 — 빌드 때 HTML로 미리 그려지는 공개 콘텐츠 (nuxt.config.ts routeRules).
// 본문은 utils/articles.ts 의 운영자 작성 HTML이다.
import { findArticle, sortedArticles } from '~/utils/articles'
import { CALCULATORS } from '~/utils/calculators'
import { SITE_NAME, SITE_URL } from '~/utils/site'

definePageMeta({ layout: 'content' })

const route = useRoute()
const article = findArticle(String(route.params.slug))
if (!article) throw createError({ statusCode: 404, statusMessage: '글을 찾을 수 없습니다', fatal: true })

const others = sortedArticles().filter((a) => a.slug !== article.slug).slice(0, 3)
// 이 글을 관련 글로 단 계산기 (utils/calculators.ts relatedArticles 의 역방향)
const calcs = CALCULATORS.filter((c) => c.relatedArticles.includes(article.slug))

const title = `${article.title} · ${SITE_NAME}`
useHead({
  title,
  meta: [
    { name: 'description', content: article.description },
    { property: 'og:type', content: 'article' },
    { property: 'og:title', content: article.title },
    { property: 'og:description', content: article.description }
  ],
  script: [
    {
      type: 'application/ld+json',
      innerHTML: JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'Article',
        headline: article.title,
        description: article.description,
        datePublished: article.published,
        dateModified: article.reviewed,
        inLanguage: 'ko',
        mainEntityOfPage: `${SITE_URL}/articles/${article.slug}/`,
        author: { '@type': 'Organization', name: `${SITE_NAME} 운영자`, url: `${SITE_URL}/about/` },
        publisher: { '@type': 'Organization', name: SITE_NAME }
      })
    }
  ]
})
</script>

<template>
  <article v-if="article" class="w-full max-w-3xl mx-auto px-4 sm:px-6 py-10">
    <nav class="text-sm text-slate-500">
      <NuxtLink to="/articles/" class="hover:text-slate-800">가계부 팁</NuxtLink>
      <span class="mx-1.5">›</span>
      <span>{{ article.category }}</span>
    </nav>
    <h1 class="mt-3 text-2xl sm:text-3xl font-extrabold text-slate-900 leading-snug">{{ article.title }}</h1>
    <p class="mt-3 text-sm text-slate-500">
      글 <NuxtLink to="/about/" class="text-slate-700 underline underline-offset-2 hover:text-slate-900">{{ SITE_NAME }} 운영자</NuxtLink>
      · 게시 {{ article.published }}<template v-if="article.reviewed !== article.published"> · 내용 확인 {{ article.reviewed }}</template>
      · 약 {{ article.minutes }}분
    </p>

    <!-- 결론부터 보여 주는 요약 — 바쁜 독자와 검색 AI 요약(네이버 AI 브리핑 등)이 이 부분을 먼저 읽는다 -->
    <section class="mt-6 rounded-xl border border-slate-200 bg-white p-5" aria-labelledby="summary-title">
      <h2 id="summary-title" class="text-sm font-bold text-brand-700">핵심 요약</h2>
      <ul class="mt-2 list-disc pl-5 space-y-1.5 text-[15px] leading-relaxed text-slate-700">
        <li v-for="(s, i) in article.summary" :key="i">{{ s }}</li>
      </ul>
    </section>

    <!-- eslint-disable-next-line vue/no-v-html -- 운영자가 쓴 정적 본문(utils/articles.ts) -->
    <div class="article-body mt-8" v-html="article.body" />

    <section v-if="calcs.length" class="mt-10 rounded-xl border border-slate-200 bg-white p-5" aria-labelledby="calc-title">
      <h2 id="calc-title" class="text-sm font-bold text-slate-900">이 글과 함께 쓰는 계산기</h2>
      <p class="mt-1 text-sm text-slate-500">회원가입 없이 숫자만 넣어 바로 계산해 볼 수 있습니다.</p>
      <ul class="mt-3 space-y-2">
        <li v-for="c in calcs" :key="c.slug">
          <NuxtLink :to="`/calculators/${c.slug}/`" class="font-semibold text-brand-700 hover:underline">{{ c.name }} →</NuxtLink>
          <span class="block text-sm text-slate-600">{{ c.description }}</span>
        </li>
      </ul>
    </section>

    <div v-if="article.cta" class="mt-6 rounded-xl border border-brand-200 bg-brand-50 p-5">
      <p class="text-sm text-slate-700">이 글의 계산을 내 데이터로 해 보고 싶다면, 무료 가계부에서 바로 확인할 수 있습니다. 데이터는 내 브라우저에만 저장됩니다.</p>
      <NuxtLink :to="article.cta.to" class="mt-3 x-btn-primary">{{ article.cta.label }} →</NuxtLink>
    </div>

    <section v-if="article.sources?.length" class="mt-10" aria-labelledby="src-title">
      <h2 id="src-title" class="text-sm font-bold text-slate-900">참고 자료</h2>
      <ul class="mt-2 list-disc pl-5 space-y-1 text-sm text-slate-600">
        <li v-for="src in article.sources" :key="src.url">
          <a :href="src.url" target="_blank" rel="noopener" class="underline underline-offset-2 hover:text-slate-900">{{ src.label }}</a>
        </li>
      </ul>
    </section>

    <p class="mt-8 text-xs text-slate-400 leading-relaxed">
      이 글은 일반적인 정보 제공을 위한 것으로, 개인의 상황에 맞는 세무·금융 자문이 아닙니다. 세법과 금융 상품 조건은 바뀔 수 있으니
      중요한 결정 전에는 국세청 홈택스나 해당 금융기관에서 최신 내용을 확인하세요.
    </p>

    <section v-if="others.length" class="mt-12 border-t border-slate-200 pt-8">
      <h2 class="text-lg font-bold text-slate-900">다른 글</h2>
      <ul class="mt-4 space-y-3">
        <li v-for="o in others" :key="o.slug">
          <NuxtLink :to="`/articles/${o.slug}/`" class="text-brand-700 hover:underline">{{ o.title }}</NuxtLink>
        </li>
      </ul>
    </section>
  </article>
</template>

<style scoped>
.article-body { @apply text-[16px] leading-[1.85] text-slate-700; }
.article-body :deep(h2) { @apply mt-10 mb-3 text-xl font-bold text-slate-900; }
.article-body :deep(h3) { @apply mt-6 mb-2 text-base font-bold text-slate-900; }
.article-body :deep(p) { @apply mt-4; }
.article-body :deep(ul) { @apply mt-3 list-disc pl-5 space-y-1.5; }
.article-body :deep(ol) { @apply mt-3 list-decimal pl-5 space-y-1.5; }
.article-body :deep(li > ul) { @apply mt-1.5; }
.article-body :deep(b) { @apply text-slate-900; }
.article-body :deep(table) { @apply mt-4 w-full text-sm border-collapse block overflow-x-auto sm:table; }
.article-body :deep(th) { @apply bg-slate-100 text-left font-semibold text-slate-800 px-3 py-2 border border-slate-200 whitespace-nowrap; }
.article-body :deep(td) { @apply px-3 py-2 border border-slate-200 align-top; }
</style>
