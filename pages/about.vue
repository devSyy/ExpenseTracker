<script setup lang="ts">
// 운영자 소개 페이지 — 빌드 때 HTML로 미리 그려지는 공개 콘텐츠 (nuxt.config.ts routeRules).
// 누가, 어떤 원칙으로 서비스와 글·계산기를 만드는지 밝힌다. 사실이 바뀌면 ABOUT_UPDATED도 함께 바꾼다.
import { ABOUT_UPDATED, CONTACT_EMAIL, SITE_NAME, SITE_URL } from '~/utils/site'
import { ARTICLES } from '~/utils/articles'
import { CALCULATORS } from '~/utils/calculators'

definePageMeta({ layout: 'content' })

const TITLE = `운영자 소개 · ${SITE_NAME}`
const DESC = '가계부(myledger.kr)를 누가 어떤 원칙으로 운영하는지, 글과 계산기를 어떻게 만들고 확인하는지 안내합니다.'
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
    <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900">운영자 소개</h1>
    <p class="mt-2 text-sm text-slate-500">마지막 수정 {{ ABOUT_UPDATED }}</p>

    <p class="mt-6">
      {{ SITE_NAME }}(myledger.kr)는 개인이 직접 만들고 운영하는 무료 가계부 서비스입니다. 회원가입 없이 브라우저에서 바로 쓰고,
      카드사·은행에서 내려받은 엑셀을 올려 수입·지출을 정리합니다. 이 페이지에서는 서비스를 어떤 원칙으로 운영하는지,
      사이트의 글과 계산기를 어떻게 만들고 확인하는지 설명합니다.
    </p>

    <h2>무엇을 하는 사이트인가요</h2>
    <ul>
      <li><b>가계부 앱</b> — 수입·지출, 카드, 대출, 주택, 저축 목표, 자산을 한곳에서 정리합니다. 메뉴별 쓰는 법은 <NuxtLink to="/guide/">사용법</NuxtLink>에 있습니다.</li>
      <li><b>가계부 팁</b> — 카드 소득공제, 대출 중도상환, 고정비 관리처럼 돈 관리에서 자주 고민하는 주제를 계산 예시와 함께 설명합니다. 지금 {{ ARTICLES.length }}편이 있습니다. (<NuxtLink to="/articles/">글 목록</NuxtLink>)</li>
      <li><b>계산기</b> — 가계부를 쓰지 않아도 대출 이자, 중도상환, 카드 소득공제, 목표 저축을 바로 계산할 수 있습니다. 지금 {{ CALCULATORS.length }}개가 있습니다. (<NuxtLink to="/calculators/">계산기 목록</NuxtLink>)</li>
    </ul>

    <h2>운영 원칙</h2>
    <ul>
      <li><b>가계부 데이터는 운영자에게 오지 않습니다.</b> 입력한 거래내역은 이용자 브라우저에만 저장됩니다. 기기 동기화를 직접 켠 경우에만 브라우저에서 암호화한 사본이 동기화 서버에 보관되며, 운영자는 그 내용을 풀어 볼 수 없습니다. 자세한 내용은 <NuxtLink to="/privacy/">개인정보처리방침</NuxtLink>에 있습니다.</li>
      <li><b>무료로 운영하고, 광고는 공개 페이지에만 싣습니다.</b> 소개·사용법·글·계산기 페이지에는 Google 애드센스 광고가 나올 수 있습니다. 가계부를 쓰는 앱 화면에는 광고를 싣지 않습니다.</li>
      <li><b>특정 금융상품을 권하지 않습니다.</b> 카드·대출·예적금 상품을 추천하거나 제휴 링크를 싣지 않습니다. 글과 계산기는 이용자가 스스로 판단할 수 있도록 계산 방법과 비교 결과를 보여 주는 데 목적이 있습니다.</li>
    </ul>

    <h2>글과 계산기를 만드는 방법</h2>
    <ul>
      <li><b>계산은 공식과 예시를 함께 보여 줍니다.</b> 글에 나오는 숫자는 본문에 적은 공식으로 다시 계산할 수 있도록 씁니다. 계산기 페이지에는 계산 방법, 예시 비교표, 결과를 읽는 법을 함께 실었습니다.</li>
      <li><b>앱과 계산기는 같은 계산 코드를 씁니다.</b> 계산기의 대출 상환·중도상환·소득공제·목표 저축 계산은 가계부 앱 메뉴와 같은 코드로 돌아가고, 대표 사례(예: 3억 원·연 4%·30년 원리금균등의 월 상환액)를 자동 테스트로 확인합니다.</li>
      <li><b>세법과 제도는 기준 연도를 밝힙니다.</b> 소득공제율·한도처럼 해마다 바뀔 수 있는 내용은 어느 해 기준인지 적고, 매년 다시 확인해 각 페이지의 '확인일'을 고칩니다.</li>
      <li><b>개인 상황에 맞는 판단은 대신하지 않습니다.</b> 실제 대출 조건, 중도상환수수료, 연말정산 결과는 금융회사 약정서와 국세청 홈택스에서 최종 확인해 주세요.</li>
    </ul>

    <h2>잘못된 내용을 발견했다면</h2>
    <p>
      글이나 계산기에서 틀린 숫자, 바뀐 제도, 이해하기 어려운 설명을 발견하면 <NuxtLink to="/contact/">문의</NuxtLink>로 알려 주세요.
      확인한 뒤 해당 페이지를 고치고 확인일을 갱신합니다.
    </p>

    <h2>운영 정보</h2>
    <table class="info-table">
      <tbody>
        <tr><th>서비스 이름</th><td>{{ SITE_NAME }}</td></tr>
        <tr><th>주소</th><td>{{ SITE_URL }}</td></tr>
        <tr><th>운영</th><td>개인 운영 (무료 서비스)</td></tr>
        <tr>
          <th>연락처</th>
          <td>
            <a v-if="CONTACT_EMAIL" :href="`mailto:${CONTACT_EMAIL}`">{{ CONTACT_EMAIL }}</a>
            <NuxtLink v-else to="/contact/">문의 페이지</NuxtLink>
          </td>
        </tr>
      </tbody>
    </table>
  </article>
</template>

<style scoped>
.doc-wrap { @apply w-full max-w-3xl mx-auto px-4 sm:px-6 text-[15px] leading-relaxed text-slate-700; }
.doc-wrap h2 { @apply mt-10 mb-3 text-lg font-bold text-slate-900; }
.doc-wrap ul { @apply mt-2 list-disc pl-5 space-y-2; }
.doc-wrap a { @apply text-brand-700 underline underline-offset-2; }
.info-table { @apply mt-3 w-full text-sm border-collapse bg-white; }
.info-table th { @apply w-32 text-left font-semibold text-slate-600 bg-slate-50 border border-slate-200 px-3 py-2; }
.info-table td { @apply border border-slate-200 px-3 py-2; }
</style>
