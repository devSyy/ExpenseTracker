<script setup lang="ts">
// 개인정보처리방침 — 빌드 때 HTML로 미리 그려지는 공개 콘텐츠 (nuxt.config.ts routeRules).
// 실제 동작이 바뀌면(수집 항목·외부 서비스 추가 등) 이 문서와 PRIVACY_EFFECTIVE_DATE 를 같이 고친다.
import { CONTACT_EMAIL, PRIVACY_EFFECTIVE_DATE, SITE_NAME } from '~/utils/site'

definePageMeta({ layout: 'content' })

const TITLE = `개인정보처리방침 · ${SITE_NAME}`
const DESC = '가계부(myledger.kr)가 처리하는 정보와 브라우저 저장, 기기 동기화, Google Analytics·AdSense 쿠키 사용에 관한 안내입니다.'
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
    <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900">개인정보처리방침</h1>
    <p class="mt-2 text-sm text-slate-500">시행일: {{ PRIVACY_EFFECTIVE_DATE }}</p>

    <p class="mt-6">
      {{ SITE_NAME }}(myledger.kr, 이하 "서비스")는 회원가입을 받지 않으며, 이용자가 입력한 가계부 데이터를 운영 서버에 수집하지 않습니다.
      이 방침은 그럼에도 서비스 이용 과정에서 처리될 수 있는 정보와, 서비스가 사용하는 외부 서비스(방문 통계·광고)의 쿠키에 대해 설명합니다.
    </p>

    <h2>1. 가계부 데이터의 저장 위치</h2>
    <ul>
      <li>이용자가 올린 엑셀 파일과 입력한 거래내역, 분류 규칙, 자산·대출·카드 정보 등 가계부 데이터는 <b>이용자 브라우저의 저장소(IndexedDB 또는 localStorage)</b>에만 저장됩니다.</li>
      <li>엑셀 파일은 브라우저 안에서 읽고 처리하며 운영 서버로 전송하지 않습니다.</li>
      <li>운영자는 이용자의 가계부 데이터를 열람·수집·보관하지 않습니다. 브라우저의 사이트 데이터를 삭제하면 가계부 데이터도 함께 삭제되므로, 설정 화면의 백업 기능으로 파일을 보관하시기 바랍니다.</li>
    </ul>

    <h2>2. 기기 동기화(선택)를 켠 경우</h2>
    <ul>
      <li>여러 기기에서 같은 가계부를 쓰기 위해 이용자가 기기 동기화를 직접 켠 경우에만, 가계부 데이터가 <b>브라우저에서 암호화(AES-GCM 256)된 상태로</b> 동기화 서버(Cloudflare)에 보관됩니다.</li>
      <li>암호를 푸는 접속키는 서버로 전송되지 않으며 이용자가 연결한 기기에만 있습니다. 따라서 운영자는 보관된 데이터의 내용을 볼 수 없고, 접속키를 잃으면 데이터를 복구할 수 없습니다.</li>
      <li>동기화 서버에는 암호화된 데이터, 동기화 공간을 구분하는 접속ID, 접속키에서 만든 인증값의 해시, 항목별 변경 시각과 무작위 기기 구분값이 저장됩니다.</li>
      <li>접속키를 잘못 입력하는 시도가 반복되면 무단 접근을 막기 위해 해당 IP 주소와 실패 횟수를 일시적으로 기록하며, 이 기록은 잠금이 풀린 뒤 자동으로 삭제됩니다. 이 밖에 서버 제공자(Cloudflare)의 정책에 따라 통신 기록이 처리될 수 있습니다.</li>
      <li>이용자는 설정 화면에서 언제든 동기화를 끄거나 동기화 공간의 데이터를 삭제할 수 있습니다.</li>
    </ul>

    <h2>3. 자동으로 수집되는 정보와 쿠키</h2>
    <p>서비스는 방문 통계와 광고를 위해 다음 외부 서비스를 사용합니다. 이 서비스들은 쿠키 또는 유사한 기술로 정보를 수집할 수 있습니다.</p>
    <h3>Google Analytics (방문 통계)</h3>
    <ul>
      <li>수집 항목: 방문 페이지, 방문 일시, 브라우저·기기 종류, 대략적인 지역, 쿠키 식별자, IP 주소(Google에서 처리)</li>
      <li>목적: 어떤 안내가 도움이 되는지 파악하고 서비스를 개선하기 위한 통계</li>
      <li>가계부 데이터(거래내역·금액 등)는 Google Analytics로 보내지 않습니다.</li>
      <li>수집을 원하지 않으면 <a href="https://tools.google.com/dlpage/gaoptout" target="_blank" rel="noopener">Google 애널리틱스 차단 브라우저 부가기능</a>을 사용할 수 있습니다.</li>
    </ul>
    <h3>Google AdSense (광고)</h3>
    <ul>
      <li>서비스의 공개 안내 페이지(소개·사용법 등)에는 Google AdSense 광고가 표시될 수 있습니다. 가계부 화면(대시보드 등)에는 광고를 넣지 않습니다.</li>
      <li>Google을 비롯한 제3자 광고 사업자는 쿠키를 사용하여 이용자가 이 사이트나 다른 사이트를 방문한 기록을 바탕으로 광고를 게재할 수 있습니다.</li>
      <li>Google은 광고 쿠키를 사용하여 이용자의 이 사이트 및 다른 사이트 방문 기록에 기반한 맞춤 광고를 제공할 수 있습니다.</li>
      <li>이용자는 <a href="https://adssettings.google.com" target="_blank" rel="noopener">Google 광고 설정</a>에서 맞춤 광고를 끌 수 있으며, <a href="https://www.aboutads.info/choices" target="_blank" rel="noopener">aboutads.info</a>에서 다른 광고 사업자의 맞춤 광고 쿠키도 거부할 수 있습니다.</li>
      <li>Google의 데이터 사용 방식은 <a href="https://policies.google.com/technologies/partner-sites" target="_blank" rel="noopener">Google 파트너 사이트 데이터 사용 정책</a>에서 확인할 수 있습니다.</li>
    </ul>
    <h3>쿠키 거부 방법</h3>
    <p>브라우저 설정에서 쿠키 저장을 거부하거나 삭제할 수 있습니다. 쿠키를 거부해도 가계부 기능은 그대로 쓸 수 있습니다. 다만 브라우저 저장소 전체를 차단하면 가계부 데이터도 저장되지 않습니다.</p>

    <h2>4. 개인정보의 제3자 제공·처리 위탁</h2>
    <p>서비스는 이용자의 개인정보를 제3자에게 판매하거나 제공하지 않습니다. 위 3항의 Google 서비스와 2항의 동기화 서버 제공자(Cloudflare)는 각 사의 개인정보 처리방침에 따라 정보를 처리하며, 이 과정에서 정보가 국외(미국 등)에서 처리될 수 있습니다.</p>

    <h2>5. 보유 기간과 파기</h2>
    <ul>
      <li>브라우저에 저장된 가계부 데이터: 이용자가 직접 삭제하거나 브라우저 데이터를 지울 때까지 이용자 기기에 남습니다. 운영자는 보유하지 않습니다.</li>
      <li>동기화 서버의 암호화 데이터: 이용자가 동기화 공간을 삭제할 때 파기됩니다. 삭제된 항목의 흔적(내용 없는 삭제 표시)은 일정 기간 뒤 자동으로 정리됩니다.</li>
      <li>접속 실패 기록(IP 주소): 잠금이 풀리고 일정 시간이 지나면 자동으로 삭제됩니다.</li>
      <li>방문 통계·광고 정보: Google의 보관 정책에 따릅니다.</li>
    </ul>

    <h2>6. 이용자의 권리</h2>
    <p>이용자는 언제든 브라우저에서 가계부 데이터를 삭제하고, 동기화를 끄고, 쿠키와 맞춤 광고를 거부할 수 있습니다. 서비스가 보관하는 정보에 대한 열람·삭제 요청이나 문의는 아래 연락처로 보내 주시면 지체 없이 처리하겠습니다.</p>

    <h2>7. 개인정보 보호책임자 및 문의</h2>
    <ul>
      <li>책임자: {{ SITE_NAME }} 운영자</li>
      <li>연락처: <a v-if="CONTACT_EMAIL" :href="`mailto:${CONTACT_EMAIL}`">{{ CONTACT_EMAIL }}</a><span v-else>준비 중</span> (<NuxtLink to="/contact/">문의 페이지</NuxtLink>)</li>
    </ul>
    <p>개인정보 침해에 대한 신고나 상담은 개인정보침해신고센터(privacy.kisa.or.kr, 국번 없이 118), 개인정보분쟁조정위원회(kopico.go.kr, 1833-6972)에 문의할 수 있습니다.</p>

    <h2>8. 방침의 변경</h2>
    <p>이 방침의 내용이 바뀌는 경우 시행일과 함께 이 페이지에 게시합니다.</p>
  </article>
</template>

<style scoped>
.doc-wrap { @apply w-full max-w-3xl mx-auto px-4 sm:px-6 text-[15px] leading-relaxed text-slate-700; }
.doc-wrap h2 { @apply mt-10 mb-3 text-lg font-bold text-slate-900; }
.doc-wrap h3 { @apply mt-5 mb-2 font-semibold text-slate-900; }
.doc-wrap p { @apply mt-3; }
.doc-wrap ul { @apply mt-2 list-disc pl-5 space-y-1.5; }
.doc-wrap a { @apply text-brand-700 underline underline-offset-2; }
</style>
