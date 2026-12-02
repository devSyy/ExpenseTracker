<script setup lang="ts">
// 문의 페이지 — 빌드 때 HTML로 미리 그려지는 공개 콘텐츠 (nuxt.config.ts routeRules).
import { CONTACT_EMAIL, SITE_NAME } from '~/utils/site'

definePageMeta({ layout: 'content' })

const TITLE = `문의 · ${SITE_NAME}`
const DESC = '가계부(myledger.kr) 사용 중 궁금한 점, 오류 제보, 기능 제안, 개인정보 관련 요청을 보내는 방법입니다.'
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
  <article class="doc-wrap py-12">
    <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900">문의</h1>
    <p class="mt-4">
      {{ SITE_NAME }}는 개인이 만들고 운영하는 무료 서비스입니다. 사용 중 궁금한 점, 오류 제보, 기능 제안,
      개인정보 관련 요청은 아래 이메일로 보내 주세요. 보통 영업일 기준 2~3일 안에 답장을 드립니다.
    </p>

    <div class="mt-6 rounded-xl border border-slate-200 bg-white p-5">
      <div class="text-sm text-slate-500">이메일</div>
      <a v-if="CONTACT_EMAIL" :href="`mailto:${CONTACT_EMAIL}`" class="mt-1 block text-lg font-bold">{{ CONTACT_EMAIL }}</a>
      <div v-else class="mt-1 text-lg font-bold text-slate-400">준비 중</div>
    </div>

    <h2>문의 전에 확인해 주세요</h2>
    <ul>
      <li><b>가계부 데이터는 운영자가 볼 수 없습니다.</b> 데이터가 사라졌거나 잘못 보인다면, 운영자가 서버에서 되살릴 수 없으니 먼저 설정 화면의 백업 파일로 복원할 수 있는지 확인해 주세요.</li>
      <li><b>오류를 제보할 때</b>는 어떤 화면에서 무엇을 눌렀을 때 생겼는지, 사용 중인 기기와 브라우저(예: 크롬, 사파리)를 함께 적어 주시면 빨리 고칠 수 있습니다.</li>
      <li><b>엑셀을 읽지 못하는 경우</b>에는 실제 금액·가맹점을 지운 예시 파일(머리글과 형식만 같은 파일)을 보내 주세요. 실제 거래내역이 담긴 파일은 보내지 않는 것이 안전합니다.</li>
      <li><b>기기 동기화 접속키</b>는 어떤 경우에도 운영자에게 알려 주지 마세요. 운영자는 접속키를 묻지 않습니다.</li>
    </ul>

    <h2>자주 찾는 안내</h2>
    <ul>
      <li><NuxtLink to="/guide/">사용법</NuxtLink> — 메뉴별 기능 설명과 자주 묻는 질문</li>
      <li><NuxtLink to="/privacy/">개인정보처리방침</NuxtLink> — 데이터 저장 위치, 쿠키, 광고에 관한 안내</li>
    </ul>
  </article>
</template>

<style scoped>
.doc-wrap { @apply w-full max-w-3xl mx-auto px-4 sm:px-6 text-[15px] leading-relaxed text-slate-700; }
.doc-wrap h2 { @apply mt-10 mb-3 text-lg font-bold text-slate-900; }
.doc-wrap ul { @apply mt-2 list-disc pl-5 space-y-2; }
.doc-wrap a { @apply text-brand-700 underline underline-offset-2; }
</style>
