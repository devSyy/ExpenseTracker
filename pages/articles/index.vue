<script setup lang="ts">
// 가계부 정보 글 목록 — 빌드 때 HTML로 미리 그려지는 공개 콘텐츠 (nuxt.config.ts routeRules).
import { sortedArticles } from '~/utils/articles'

definePageMeta({ layout: 'content' })

const TITLE = '가계부 팁 · 가계부'
const DESC = '연말정산 카드 소득공제, 맞벌이 공제 전략, 고정비 줄이기, 대출 중도상환, 월말 가계부 마감 루틴까지 — 생활 속 돈 관리에 바로 쓰는 글을 모았습니다.'
useHead({
  title: TITLE,
  meta: [
    { name: 'description', content: DESC },
    { property: 'og:title', content: TITLE },
    { property: 'og:description', content: DESC }
  ]
})

const list = sortedArticles()
</script>

<template>
  <div class="w-full max-w-3xl mx-auto px-4 sm:px-6 py-12">
    <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900">가계부 팁</h1>
    <p class="mt-3 text-slate-600 leading-relaxed">{{ DESC }}</p>

    <ul class="mt-8 space-y-4">
      <li v-for="a in list" :key="a.slug">
        <NuxtLink :to="`/articles/${a.slug}/`" class="block rounded-xl border border-slate-200 bg-white p-5 hover:border-brand-300 hover:shadow-sm transition">
          <div class="text-xs font-semibold text-brand-700">{{ a.category }}</div>
          <h2 class="mt-1 text-lg font-bold text-slate-900 leading-snug">{{ a.title }}</h2>
          <p class="mt-2 text-sm text-slate-600 leading-relaxed">{{ a.description }}</p>
          <div class="mt-3 text-xs text-slate-400">{{ a.published }} · 약 {{ a.minutes }}분</div>
        </NuxtLink>
      </li>
    </ul>
  </div>
</template>
