<script setup lang="ts">
// 소개(랜딩) 페이지 — 빌드 때 HTML로 미리 그려지는 공개 콘텐츠 (nuxt.config.ts routeRules).
// 처음 온 방문자·검색엔진에게 서비스가 무엇인지 설명한다. 대시보드는 /dashboard 로 옮겼다.
//
// 앱을 이미 쓰는 브라우저는 여기서 바로 대시보드로 보낸다:
//  1) 페이지를 처음 열 때 <head>의 짧은 스크립트가 localStorage 표시(APP_USER_KEY)를 보고 그리기 전에 이동한다.
//  2) 표시가 없던 기존 사용자(이 변경 전부터 쓰던 브라우저)는 저장소에 거래가 있으면 표시를 남기고 이동한다.
// 사이트 안에서 '소개'를 눌러 온 경우(클라이언트 이동)와 '/?intro' 로 연 경우는 이동하지 않는다.
import { onMounted } from 'vue'
import { APP_USER_KEY, SITE_URL } from '~/utils/site'
import { storage } from '~/utils/storage'
import { sortedArticles } from '~/utils/articles'
import { CALCULATORS } from '~/utils/calculators'

definePageMeta({ layout: 'content' })

const TITLE = '가계부 — 엑셀로 시작하는 무료 우리 집 가계부'
const DESC = '카드·은행 엑셀을 올리면 지출을 자동 분류해 주는 무료 가계부. 카드 소득공제 추정, 대출·자산 관리까지 가입 없이 바로 씁니다.'

useHead({
  title: TITLE,
  meta: [
    { name: 'description', content: DESC },
    { property: 'og:title', content: TITLE },
    { property: 'og:description', content: DESC }
  ],
  script: [
    {
      key: 'app-user-redirect',
      tagPosition: 'head',
      innerHTML: `try{if(!/[?&]intro\\b/.test(location.search)&&localStorage.getItem('${APP_USER_KEY}'))location.replace('/dashboard/'+location.search+location.hash)}catch(e){}`
    },
    {
      key: 'ld-json',
      type: 'application/ld+json',
      innerHTML: JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'WebApplication',
        name: '가계부',
        url: SITE_URL + '/',
        applicationCategory: 'FinanceApplication',
        operatingSystem: 'Web',
        inLanguage: 'ko',
        description: DESC,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'KRW' }
      })
    }
  ]
})

const firstLoad = import.meta.client && useNuxtApp().isHydrating
onMounted(() => {
  if (!firstLoad || 'intro' in useRoute().query) return
  try {
    // 거래 저장 형태: { v, savedAt, fileName, transactions: [...] } (repositories/transactionsRepository.ts)
    const raw = storage.getRaw<{ transactions?: unknown[] }>('expense:transactions:v1')
    if (Array.isArray(raw?.transactions) && raw.transactions.length > 0) {
      localStorage.setItem(APP_USER_KEY, '1')
      navigateTo('/dashboard', { replace: true })
    }
  } catch { /* 저장소를 읽지 못하면 소개 페이지를 그대로 보여 준다 */ }
})

const latest = sortedArticles().slice(0, 4)

const audiences = [
  { icon: '👪', title: '맞벌이·가족 가계부가 필요한 분', body: '남편·아내·자녀처럼 구성원별로 가계부를 따로 저장하고, 필요한 사람만 골라 합산해 봅니다. 서로의 카드 사용을 한 화면에서 비교할 수 있습니다.' },
  { icon: '📑', title: '은행·카드 내역을 엑셀로 모아 둔 분', body: '뱅크샐러드 내보내기 파일이나 직접 정리한 엑셀을 그대로 올리면 됩니다. 날짜와 금액 두 열만 있으면 나머지는 자동으로 읽습니다.' },
  { icon: '🔒', title: '금융 데이터를 남의 서버에 맡기기 싫은 분', body: '회원가입이 없고, 가계부 데이터는 내 브라우저 안에만 저장됩니다. 은행 계정을 연결하거나 공인인증서를 요구하지 않습니다.' }
]

const features = [
  { title: '지출 자동 분류', body: '가맹점 이름과 결제수단을 보고 식비·마트·공과금·통신·대출이자 같은 카테고리를 자동으로 붙입니다. "스타벅스가 들어가면 카페" 같은 분류 규칙을 직접 만들면 다음 달부터는 손댈 일이 거의 없습니다.' },
  { title: '수입이 어디로 갔는지 한 장으로', body: '이번 달 수입이 고정비·변동비·저축·대출 상환으로 어떻게 흘러갔는지 흐름도(Sankey)로 보여 줍니다. 지난달·작년 같은 달과의 차이, 저축률도 함께 계산합니다.' },
  { title: '환불·이체 자동 정리', body: '카드 취소나 환불은 원래 결제와 짝을 맞춰 지출에서 빼고, 내 계좌 사이의 이체는 지출로 잡지 않습니다. 가계부 합계가 실제보다 부풀려지는 가장 흔한 원인을 막아 줍니다.' },
  { title: '카드 소득공제 추정', body: '가족 구성원별 총급여를 넣으면 연말정산에서 신용카드 등 소득공제를 얼마나 받을 수 있는지 추정합니다. 공제 문턱(총급여의 25%)을 넘었는지, 남은 기간에 어느 카드를 쓰는 게 유리한지도 알려 줍니다.' },
  { title: '대출·주택 관리', body: '주택담보대출의 상환 일정, 금리 변동, 중도상환했을 때 줄어드는 이자, 집을 팔 때의 예상 손익까지 입력한 값으로 계산합니다. 원리금균등·원금균등 방식 모두 지원합니다.' },
  { title: '자산 현황과 저축 목표', body: '예금·적금·투자·부동산·부채를 모아 순자산 추이를 봅니다. "3년 뒤 5천만 원" 같은 목표를 정하면 매달 얼마씩 모아야 하는지, 지금 속도로는 언제 도달하는지 계산합니다.' },
  { title: '정기 거래와 일정', body: '월세·구독료·보험료처럼 반복되는 거래는 한 번 등록하면 자동으로 들어갑니다. 계약 만기, 기념일, 카드 결제일을 캘린더 하나에서 챙길 수 있습니다.' },
  { title: '월 마감 리포트', body: '한 달을 마감하며 수입·지출·저축을 요약하고, 예산을 넘은 카테고리와 다음 달에 줄일 항목을 정리합니다. 지출 목표와 카테고리 예산을 세워 진행률을 확인할 수 있습니다.' }
]

const steps = [
  { title: '내역 준비', body: '카드사·은행 앱이나 뱅크샐러드에서 거래내역을 엑셀로 내려받습니다. 엑셀이 없다면 거래를 한 건씩 직접 입력해도 됩니다. 샘플 데이터로 먼저 둘러볼 수도 있습니다.' },
  { title: '파일 올리기', body: '대시보드에 파일을 끌어다 놓으면 브라우저가 바로 읽어 날짜·금액·내용·결제수단 열을 찾고 카테고리를 붙입니다. 파일은 어디에도 업로드되지 않습니다.' },
  { title: '확인하고 저장', body: '거래내역 표에서 분류가 어색한 항목만 고치고 저장합니다. 같은 고침이 반복된다면 분류 규칙으로 만들어 두면 다음부터는 자동입니다.' }
]

const tips = [
  { title: '고정비와 변동비부터 나누세요', body: '월세·관리비·통신비·보험료·대출이자처럼 매달 거의 같은 돈은 고정비, 식비·쇼핑·여가처럼 마음먹기에 따라 달라지는 돈은 변동비입니다. 지출을 줄이고 싶다면 변동비를 아끼기보다 고정비를 한 번 손보는 편이 효과가 오래갑니다. 통신 요금제나 보험 특약 하나를 정리하면 매달 저절로 아껴집니다.' },
  { title: '"저축률"을 한 숫자로 보세요', body: '저축률은 저축(적금·투자·대출 원금 상환 포함)을 수입으로 나눈 값입니다. 지출 총액보다 저축률을 보는 편이 생활 수준의 변화와 관계없이 재무 상태를 비교하기 쉽습니다. 처음에는 지금 저축률을 그대로 기록하고, 다음 달에 1~2%p씩 올리는 것을 목표로 삼아 보세요.' },
  { title: '카드 소득공제는 "25% 문턱"을 먼저 보세요', body: '신용카드 등 소득공제는 1년 동안 카드·현금영수증으로 쓴 금액 중 총급여의 25%를 넘는 부분에만 적용됩니다. 문턱을 넘기 전에는 혜택이 좋은 신용카드를 쓰고, 문턱을 넘은 뒤에는 공제율이 높은 체크카드·현금영수증(신용카드 15%, 체크카드·현금 30%)을 쓰는 것이 일반적인 전략입니다. 맞벌이라면 누구 명의로 쓰느냐에 따라 결과가 달라지니 구성원별로 따로 계산해 보는 것이 좋습니다.' },
  { title: '월말 10분 마감 루틴을 만드세요', body: '가계부가 오래가지 않는 가장 큰 이유는 밀린 기록입니다. 매달 말일에 한 번, 카드·은행 내역을 내려받아 올리고 → 분류가 이상한 거래만 고치고 → 월 마감 리포트로 목표 대비 결과를 확인하는 세 단계만 반복해 보세요. 매일 영수증을 적지 않아도 한 달 흐름은 충분히 보입니다.' }
]

const faqs = [
  { q: '정말 무료인가요?', a: '네. 모든 기능을 무료로 쓸 수 있고 회원가입도 필요 없습니다. 사이트 운영비는 공개 안내 페이지에 표시되는 광고로 충당합니다. 가계부 화면에는 광고를 넣지 않습니다.' },
  { q: '내 금융 데이터가 서버로 전송되나요?', a: '아니요. 올린 엑셀 파일과 가계부 데이터는 브라우저 안에서만 처리·저장됩니다. 여러 기기에서 같이 쓰려고 기기 동기화를 직접 켠 경우에만, 브라우저에서 암호화한 사본이 동기화 서버에 보관됩니다. 운영자는 그 내용을 풀어 볼 수 없습니다.' },
  { q: '브라우저 기록을 지우면 데이터도 사라지나요?', a: '사이트 데이터를 삭제하면 함께 지워집니다. 그래서 설정 화면에서 전체 데이터를 JSON 파일로 백업해 두기를 권합니다. 백업 파일로 언제든 같은 상태로 복원할 수 있고, 자동 백업 주기도 정할 수 있습니다.' },
  { q: '어떤 엑셀 형식을 지원하나요?', a: '.xlsx, .xls, .csv를 읽습니다. 날짜와 금액 열은 꼭 있어야 하고, 내용·카테고리·결제수단·구분 열이 있으면 함께 읽습니다. 머리글은 한글과 영어를 모두 인식하며, 뱅크샐러드 입출금 내보내기 파일은 변환 없이 바로 올리면 됩니다.' },
  { q: '휴대폰에서도 쓸 수 있나요?', a: '네. 화면이 작은 기기에서도 메뉴가 접히도록 만들어져 있어 휴대폰 브라우저에서 그대로 씁니다. 휴대폰과 PC에서 같은 데이터를 보려면 설정에서 기기 동기화를 켜면 됩니다.' },
  { q: '계산 결과(소득공제·대출·차량 비용)를 그대로 믿어도 되나요?', a: '입력한 값과 일반적인 계산 방식으로 낸 추정치입니다. 실제 연말정산 결과나 금융기관의 상환 조건과 다를 수 있으므로, 중요한 결정 전에는 국세청 홈택스나 해당 금융기관에서 확인하세요.' }
]
</script>

<template>
  <div>
    <!-- 히어로 -->
    <section class="bg-white border-b border-slate-200">
      <div class="lp-wrap py-14 sm:py-20">
        <p class="text-sm font-semibold text-brand-700">회원가입 없는 무료 가계부</p>
        <h1 class="mt-2 text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 leading-tight">
          엑셀 한 번 올리면 정리되는<br class="hidden sm:block" /> 우리 집 가계부
        </h1>
        <p class="mt-4 max-w-2xl text-base sm:text-lg text-slate-600 leading-relaxed">
          카드·은행 거래내역을 올리면 지출을 자동으로 분류하고, 이번 달 수입이 어디로 갔는지 한눈에 보여 줍니다.
          가족 구성원별 가계부, 카드 소득공제 추정, 대출·주택·자산 관리까지 브라우저 하나로 끝납니다.
        </p>
        <div class="mt-7 flex flex-wrap gap-3">
          <NuxtLink to="/dashboard" class="x-btn-primary !min-h-[44px] !px-6 !text-base">가계부 시작하기</NuxtLink>
          <NuxtLink to="/guide/" class="lp-btn-ghost">사용법 보기</NuxtLink>
        </div>
        <p class="mt-4 text-xs text-slate-500">데이터는 내 브라우저에만 저장됩니다 · 은행 계정 연결 없음 · 광고 없는 가계부 화면</p>
      </div>
    </section>

    <!-- 이런 분께 -->
    <section class="lp-wrap py-12">
      <h2 class="lp-h2">이런 분께 맞습니다</h2>
      <div class="mt-6 grid gap-4 md:grid-cols-3">
        <article v-for="a in audiences" :key="a.title" class="lp-card">
          <div class="text-2xl" aria-hidden="true">{{ a.icon }}</div>
          <h3 class="mt-2 font-bold text-slate-900">{{ a.title }}</h3>
          <p class="mt-2 text-sm text-slate-600 leading-relaxed">{{ a.body }}</p>
        </article>
      </div>
    </section>

    <!-- 주요 기능 -->
    <section class="bg-white border-y border-slate-200">
      <div class="lp-wrap py-12">
        <h2 class="lp-h2">주요 기능</h2>
        <p class="mt-2 text-slate-600">기록은 자동으로, 판단은 한눈에. 가계부를 "쓰는" 시간보다 "보는" 시간이 길어지도록 만들었습니다.</p>
        <div class="mt-6 grid gap-x-8 gap-y-6 md:grid-cols-2">
          <article v-for="f in features" :key="f.title">
            <h3 class="font-bold text-slate-900">{{ f.title }}</h3>
            <p class="mt-1.5 text-sm text-slate-600 leading-relaxed">{{ f.body }}</p>
          </article>
        </div>
      </div>
    </section>

    <!-- 시작 방법 -->
    <section class="lp-wrap py-12">
      <h2 class="lp-h2">3단계로 시작하기</h2>
      <ol class="mt-6 grid gap-4 md:grid-cols-3">
        <li v-for="(s, i) in steps" :key="s.title" class="lp-card">
          <div class="w-8 h-8 rounded-full bg-brand-600 text-white grid place-items-center font-bold text-sm">{{ i + 1 }}</div>
          <h3 class="mt-3 font-bold text-slate-900">{{ s.title }}</h3>
          <p class="mt-2 text-sm text-slate-600 leading-relaxed">{{ s.body }}</p>
        </li>
      </ol>
      <p class="mt-4 text-sm text-slate-600">
        메뉴별 자세한 설명은 <NuxtLink to="/guide/" class="text-brand-700 font-semibold underline underline-offset-2">사용법</NuxtLink>에 정리해 두었습니다.
      </p>
    </section>

    <!-- 데이터 저장 방식 -->
    <section class="bg-white border-y border-slate-200">
      <div class="lp-wrap py-12">
        <h2 class="lp-h2">내 데이터는 어디에 저장되나요?</h2>
        <div class="mt-6 grid gap-6 md:grid-cols-3 text-sm text-slate-600 leading-relaxed">
          <div>
            <h3 class="font-bold text-slate-900">기본: 내 브라우저 안</h3>
            <p class="mt-1.5">거래내역, 분류 규칙, 자산·대출 정보는 모두 사용 중인 브라우저의 저장소(IndexedDB)에 저장됩니다. 엑셀 파일도 브라우저 안에서 읽고 끝나며, 운영 서버로 보내지 않습니다.</p>
          </div>
          <div>
            <h3 class="font-bold text-slate-900">선택: 암호화 동기화</h3>
            <p class="mt-1.5">휴대폰과 PC에서 같이 쓰고 싶을 때만 기기 동기화를 켭니다. 데이터는 브라우저에서 먼저 암호화된 뒤 서버에 보관되고, 암호를 푸는 접속키는 내가 연결한 기기에만 있습니다.</p>
          </div>
          <div>
            <h3 class="font-bold text-slate-900">백업은 파일로 직접</h3>
            <p class="mt-1.5">브라우저 데이터는 기록 삭제나 기기 교체로 사라질 수 있습니다. 설정에서 전체 데이터를 JSON 파일로 내려받아 두면 언제든 그대로 복원할 수 있습니다.</p>
          </div>
        </div>
        <p class="mt-6 text-sm text-slate-500">
          방문 통계와 광고에 쓰이는 쿠키 등 자세한 내용은 <NuxtLink to="/privacy/" class="text-brand-700 underline underline-offset-2">개인정보처리방침</NuxtLink>을 참고하세요.
        </p>
      </div>
    </section>

    <!-- 가계부 팁 -->
    <section class="lp-wrap py-12">
      <h2 class="lp-h2">가계부를 오래 쓰는 네 가지 방법</h2>
      <div class="mt-6 grid gap-4 md:grid-cols-2">
        <article v-for="t in tips" :key="t.title" class="lp-card">
          <h3 class="font-bold text-slate-900">{{ t.title }}</h3>
          <p class="mt-2 text-sm text-slate-600 leading-relaxed">{{ t.body }}</p>
        </article>
      </div>
    </section>

    <!-- 가계부 팁 (utils/articles.ts) -->
    <section class="lp-wrap pb-12">
      <div class="flex items-end justify-between gap-3">
        <h2 class="lp-h2">가계부 팁</h2>
        <NuxtLink to="/articles/" class="text-sm font-semibold text-brand-700 hover:underline">전체 보기 →</NuxtLink>
      </div>
      <ul class="mt-6 grid gap-4 md:grid-cols-2">
        <li v-for="a in latest" :key="a.slug">
          <NuxtLink :to="`/articles/${a.slug}/`" class="lp-card block h-full hover:border-brand-300">
            <div class="text-xs font-semibold text-brand-700">{{ a.category }}</div>
            <h3 class="mt-1 font-bold text-slate-900 leading-snug">{{ a.title }}</h3>
            <p class="mt-2 text-sm text-slate-600 leading-relaxed line-clamp-2">{{ a.description }}</p>
          </NuxtLink>
        </li>
      </ul>
    </section>

    <!-- 공개 계산기 (utils/calculators.ts) -->
    <section class="lp-wrap pb-12">
      <div class="flex items-end justify-between gap-3">
        <h2 class="lp-h2">바로 쓰는 계산기</h2>
        <NuxtLink to="/calculators/" class="text-sm font-semibold text-brand-700 hover:underline">전체 보기 →</NuxtLink>
      </div>
      <p class="mt-2 text-slate-600">가계부 데이터 없이도 숫자 몇 개만 넣으면 바로 계산합니다.</p>
      <ul class="mt-6 grid gap-4 md:grid-cols-2">
        <li v-for="c in CALCULATORS" :key="c.slug">
          <NuxtLink :to="`/calculators/${c.slug}/`" class="lp-card block h-full hover:border-brand-300">
            <h3 class="font-bold text-slate-900 leading-snug">{{ c.name }}</h3>
            <p class="mt-2 text-sm text-slate-600 leading-relaxed">{{ c.description }}</p>
          </NuxtLink>
        </li>
      </ul>
    </section>

    <!-- FAQ -->
    <section class="bg-white border-t border-slate-200">
      <div class="lp-wrap py-12">
        <h2 class="lp-h2">자주 묻는 질문</h2>
        <dl class="mt-6 divide-y divide-slate-200">
          <div v-for="f in faqs" :key="f.q" class="py-4">
            <dt class="font-semibold text-slate-900">{{ f.q }}</dt>
            <dd class="mt-1.5 text-sm text-slate-600 leading-relaxed">{{ f.a }}</dd>
          </div>
        </dl>
        <div class="mt-8 flex flex-wrap gap-3">
          <NuxtLink to="/dashboard" class="x-btn-primary !min-h-[44px] !px-6 !text-base">가계부 시작하기</NuxtLink>
          <NuxtLink to="/contact/" class="lp-btn-ghost">문의하기</NuxtLink>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.lp-wrap { @apply w-full max-w-5xl mx-auto px-4 sm:px-6; }
.lp-h2 { @apply text-xl sm:text-2xl font-bold text-slate-900; }
.lp-card { @apply rounded-xl border border-slate-200 bg-white p-5; }
.lp-btn-ghost {
  @apply inline-flex items-center justify-center min-h-[44px] px-6 rounded-lg border border-slate-300 bg-white
    text-base font-semibold text-slate-700 hover:bg-slate-50;
}
</style>
