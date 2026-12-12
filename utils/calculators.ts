// 공개 계산기 목록 (공개 콘텐츠 — /calculators, /calculators/<slug>).
// 가계부 데이터 없이 누구나 바로 쓰는 도구다. 빌드 때 기본값으로 계산한 결과까지 HTML로 미리 그려진다
// (nuxt.config.ts routeRules · nitro.prerender, sitemap.xml 은 utils/feeds.ts 가 이 목록으로 만든다).
// 서버에서도 불리므로 브라우저 API를 쓰지 않는다. 계산은 앱과 같은 utils/ 순수 함수를 쓴다.
//
// 계산기를 추가하면: 이 배열에 넣고 pages/calculators/<slug>.vue 를 만든다 (tests/calculators.test.ts 가 확인한다).

export interface Calculator {
  slug: string
  /** 페이지 제목(h1) */
  title: string
  /** 목록 카드·메뉴에 쓰는 짧은 이름 */
  name: string
  /** meta description — 네이버 권장 80자 이내 */
  description: string
  /** 처음 게시한 날 / 계산 기준·설명을 마지막으로 확인한 날 (YYYY-MM-DD) */
  published: string
  reviewed: string
  /** 함께 읽으면 좋은 글 (utils/articles.ts slug) */
  relatedArticles: string[]
  /** 같은 계산을 내 데이터로 이어서 하는 앱 화면 */
  appLink: { to: string; label: string }
}

export const CALCULATORS: Calculator[] = [
  {
    slug: 'loan-repayment',
    title: '대출 이자 계산기 — 원리금균등·원금균등·만기일시 비교',
    name: '대출 이자 계산기',
    description: '대출금·금리·기간을 넣으면 상환 방식별 월 상환액과 총이자, 연도별 잔액을 바로 계산합니다.',
    published: '2026-12-10',
    reviewed: '2026-12-10',
    relatedArticles: ['loan-repayment-methods', 'jeonse-vs-monthly-rent', 'card-installment-fee', 'mortgage-prepayment'],
    appLink: { to: '/loans', label: '내 대출을 등록하고 상환 일정 관리하기' }
  },
  {
    slug: 'prepayment',
    title: '대출 중도상환 계산기 — 이자 절감액과 수수료 비교',
    name: '중도상환 계산기',
    description: '목돈을 미리 갚으면 이자가 얼마나 줄고 기간이 얼마나 짧아지는지, 수수료를 빼고 계산합니다.',
    published: '2026-12-10',
    reviewed: '2026-12-10',
    relatedArticles: ['mortgage-prepayment'],
    appLink: { to: '/housing', label: '내 주택담보대출로 중도상환 효과 계산하기' }
  },
  {
    slug: 'card-deduction',
    title: '신용카드 소득공제 계산기 — 2026년 사용분 기준',
    name: '카드 소득공제 계산기',
    description: '총급여와 결제수단별 사용액을 넣으면 신용카드 등 소득공제액과 예상 절세액을 계산합니다.',
    published: '2026-12-10',
    reviewed: '2026-12-10',
    relatedArticles: ['december-year-end-tax-check', 'year-end-tax-refund-or-payment', 'card-deduction-basics', 'dual-income-card-deduction'],
    appLink: { to: '/cards?tab=deduction', label: '내 카드 내역으로 공제액 자동 추정하기' }
  },
  {
    slug: 'savings-goal',
    title: '목표 저축 계산기 — 매달 얼마씩 모아야 할까',
    name: '목표 저축 계산기',
    description: '목표 금액과 기간, 금리를 넣으면 매달 모아야 할 금액과 지금 속도로 도달하는 시점을 계산합니다.',
    published: '2026-12-10',
    reviewed: '2026-12-10',
    relatedArticles: ['emergency-fund', 'budget-50-30-20', 'annual-irregular-expenses', 'installment-savings-interest'],
    appLink: { to: '/savings-goals', label: '저축 목표를 등록하고 진행률 확인하기' }
  }
]

export function findCalculator(slug: string): Calculator | undefined {
  return CALCULATORS.find((c) => c.slug === slug)
}
