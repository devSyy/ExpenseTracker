// 차량 구매 혜택 체크리스트 — 순수 모듈 (Vue/저장소/alias import 없음).
//
// 원칙
//  - "30대라서 자동으로 받는다"고 가정하지 않는다. 모든 항목의 기본 상태는 '미확인'이고, 자격 요건은 항목마다 직접 확인한다.
//  - 혜택 합계는 '확정(status=confirmed)'과 '예상(그 외 해당 항목)'을 나눠서 보여준다. 미확정 금액을 확정 절감액처럼 합치지 않는다.
//  - 'other'(기타 구매 비용) 카테고리는 혜택이 아니라 비용이다 → 혜택 합계에서 빼고 별도 합계로 낸다.
//  - 체크리스트 금액은 비용 비교 탭 계산에 자동으로 들어가지 않는다 (같은 혜택이 두 번 반영되는 것을 막기 위해 사용자가 직접 입력 탭에 옮긴다).

export type CategoryKey = 'manufacturer' | 'salesperson' | 'card' | 'financing' | 'eligibility' | 'other'
export type ItemStatus = 'notChecked' | 'inProgress' | 'applied' | 'confirmed' | 'na'

export interface CategoryMeta { key: CategoryKey; label: string; isBenefit: boolean; amountLabel: string }

export const BENEFIT_CATEGORIES: CategoryMeta[] = [
  { key: 'manufacturer', label: '제조사 혜택', isBenefit: true, amountLabel: '예상 혜택액' },
  { key: 'salesperson', label: '영업사원 혜택', isBenefit: true, amountLabel: '예상 혜택액' },
  { key: 'card', label: '카드 혜택', isBenefit: true, amountLabel: '예상 혜택액' },
  { key: 'financing', label: '금융 혜택', isBenefit: true, amountLabel: '예상 혜택액' },
  { key: 'eligibility', label: '연령·자격 기반 혜택', isBenefit: true, amountLabel: '예상 혜택액' },
  { key: 'other', label: '기타 구매 비용', isBenefit: false, amountLabel: '예상 비용' }
]

export const STATUSES: { key: ItemStatus; label: string }[] = [
  { key: 'notChecked', label: '미확인' },
  { key: 'inProgress', label: '확인 중' },
  { key: 'applied', label: '신청/적용' },
  { key: 'confirmed', label: '확정' },
  { key: 'na', label: '해당 없음' }
]

export interface ChecklistItem {
  id: string
  category: CategoryKey
  title: string
  status: ItemStatus
  /** 예상 혜택액(또는 'other' 카테고리의 예상 비용) */
  amount: number
  /** 확인 출처 (딜러, 카드사 상담, 공식 페이지 등) */
  source: string
  /** 신청 마감일 'YYYY-MM-DD' 또는 '' */
  deadline: string
  note: string
  /** 공식 혜택·프로모션 페이지 (http/https만 허용) */
  url: string
  custom?: boolean
}

const CHECK = '자격 요건을 직접 확인하세요.'
const AGE = '연령 요건은 프로모션마다 다릅니다. 30대라고 자동으로 해당되지 않으니 약관의 대상 조건을 확인하세요.'

type Seed = [string, CategoryKey, string, string?]
const SEEDS: Seed[] = [
  ['mfr-promo', 'manufacturer', '제조사 공식 프로모션', `대상 차종·기간·중복 적용 여부. ${CHECK}`],
  ['mfr-inventory', 'manufacturer', '재고 차량 할인', '재고 차량의 연식·색상·옵션 조건과 할인 금액 확인'],
  ['mfr-display', 'manufacturer', '전시차 할인', '주행거리·보증 개시일·상태 확인'],
  ['sales-cash', 'salesperson', '영업사원 추가 현금 지원', '계약서·서면에 남기고, 지급 시점과 조건 확인'],
  ['sales-tint', 'salesperson', '윈도우 틴팅 사양', '브랜드·필름 등급·시공 범위(전면 포함 여부)·보증'],
  ['sales-dashcam', 'salesperson', '블랙박스 모델·사양', '모델명·채널 수·메모리 용량·설치비 포함 여부'],
  ['sales-etc', 'salesperson', '기타 무상 용품·서비스', '매트·코팅·썬팅 등 제공 항목을 서면으로 확인'],
  ['card-cashback', 'card', '자동차 구매 캐시백 프로모션', '대상 차종·결제 금액 기준·한도·지급 시점'],
  ['card-limit', 'card', '자동차 구매 특별 한도', '일시 한도 상향 가능 여부와 신청 기한'],
  ['card-new', 'card', '신규 발급 프로모션', '신규 발급 자격(최근 보유 이력 제외 등)과 혜택 조건'],
  ['card-installment', 'card', '카드 할부 혜택(무이자·부분 무이자)', '대상 개월 수·카드사 부담 범위'],
  ['card-stacking', 'card', '캐시백 대상·중복 적용 제한', '제조사 프로모션·다른 카드 혜택과의 중복 가능 여부'],
  ['card-annual', 'card', '연회비·전월 실적 조건', '실적 충족 방법과 연회비를 비용에 반영했는지'],
  ['fin-promo', 'financing', '제조사 연계 금융 프로모션', '저금리·유예형 조건, 현금 할인과 택일인지 여부'],
  ['fin-card-rate', 'financing', '카드 할부 금리', '개월별 금리와 수수료 구조'],
  ['fin-capital-rate', 'financing', '캐피탈사 금리', '신용 등급별 금리, 복수 금융사 견적 비교'],
  ['fin-fee', 'financing', '금융 취급 수수료', '정액·정률 여부, 대출금에 포함되는지'],
  ['fin-early', 'financing', '중도상환수수료', '면제 시점·요율·상환 방식'],
  ['elig-age', 'eligibility', '연령 조건이 있는 프로모션', AGE],
  ['elig-first', 'eligibility', '생애 첫 차 구매 자격', '생애최초 기준(과거 명의 이력)과 적용 세목·한도'],
  ['elig-child', 'eligibility', '다자녀 가구 세금 혜택', '자녀 수·연령 기준과 감면 한도, 신청 서류'],
  ['elig-ev', 'eligibility', '전기·수소차 보조금·세제 혜택 (해당 시)', '차종 해당 여부, 지자체 보조금 잔여 물량·신청 기한, 연도별 기준'],
  ['oth-insurance', 'other', '자동차보험 직접 견적', '다이렉트 견적을 복수 비교(운전자 범위·특약 동일 조건)'],
  ['oth-acq-tax', 'other', '취득세·등록 비용', '차종별 세율·감면 적용 후 금액'],
  ['oth-bond', 'other', '지역개발채권(공채) 비용', '매입 금액과 즉시 매도 시 할인 비용'],
  ['oth-delivery', 'other', '탁송료', '출고지에서 인수지까지의 탁송 비용'],
  ['oth-docs', 'other', '계약서·지원금 증빙 서류', '약속된 지원금·사은품이 계약서/확인서에 명시됐는지']
]

export function defaultChecklist(): ChecklistItem[] {
  return SEEDS.map(([id, category, title, note]) => ({
    id, category, title, status: 'notChecked' as ItemStatus, amount: 0, source: '', deadline: '', note: note ?? '', url: ''
  }))
}

// ── 검증 ──

/** http/https 외 스킴(javascript: 등)은 막는다. 통과하면 정규화된 URL, 아니면 ''. */
export function safeUrl(raw: string): string {
  const s = (raw ?? '').trim()
  if (!s) return ''
  try {
    const u = new URL(s)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : ''
  } catch {
    return ''
  }
}

export function isValidYmd(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const [y, m, d] = s.split('-').map(Number)
  const dt = new Date(y, m - 1, d)
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d
}

export interface ItemIssue { field: 'amount' | 'url' | 'deadline'; message: string }

export function validateItem(it: ChecklistItem): ItemIssue[] {
  const out: ItemIssue[] = []
  if (!Number.isFinite(it.amount) || it.amount < 0) out.push({ field: 'amount', message: '금액은 0 이상이어야 합니다.' })
  if (it.url.trim() && !safeUrl(it.url)) out.push({ field: 'url', message: 'http:// 또는 https:// 로 시작하는 주소만 사용할 수 있습니다.' })
  if (it.deadline && !isValidYmd(it.deadline)) out.push({ field: 'deadline', message: '마감일 형식이 올바르지 않습니다.' })
  return out
}

/** 마감일이 지났는데 아직 신청/확정되지 않은 항목 */
export function isOverdue(it: ChecklistItem, todayYmd: string): boolean {
  if (!it.deadline || !isValidYmd(it.deadline)) return false
  if (it.status === 'applied' || it.status === 'confirmed' || it.status === 'na') return false
  return it.deadline < todayYmd
}

// ── 집계 / 필터 ──

export interface ChecklistSummary {
  /** 전체 항목 수 */
  total: number
  /** 해당 없음을 뺀 항목 수 */
  applicable: number
  /** 신청/적용 + 확정 */
  completed: number
  confirmed: number
  /** 아직 '미확인'인 해당 항목 */
  remainingUnchecked: number
  /** 혜택 카테고리 합계: 확정 / 그 외 해당 항목(예상) / 둘의 합 */
  confirmedBenefit: number
  estimatedBenefit: number
  totalBenefit: number
  /** 기타 구매 비용 합계 (혜택 아님) */
  otherCosts: number
}

const amt = (it: ChecklistItem) => (Number.isFinite(it.amount) && it.amount > 0 ? it.amount : 0)
const isBenefitCat = (c: CategoryKey) => BENEFIT_CATEGORIES.find((x) => x.key === c)?.isBenefit ?? true

export function summarizeChecklist(items: ChecklistItem[]): ChecklistSummary {
  const s: ChecklistSummary = {
    total: items.length, applicable: 0, completed: 0, confirmed: 0, remainingUnchecked: 0,
    confirmedBenefit: 0, estimatedBenefit: 0, totalBenefit: 0, otherCosts: 0
  }
  for (const it of items) {
    if (it.status === 'na') continue
    s.applicable++
    if (it.status === 'applied' || it.status === 'confirmed') s.completed++
    if (it.status === 'confirmed') s.confirmed++
    if (it.status === 'notChecked') s.remainingUnchecked++
    if (isBenefitCat(it.category)) {
      if (it.status === 'confirmed') s.confirmedBenefit += amt(it)
      else s.estimatedBenefit += amt(it)
    } else {
      s.otherCosts += amt(it)
    }
  }
  s.totalBenefit = s.confirmedBenefit + s.estimatedBenefit
  return s
}

export function filterItems(items: ChecklistItem[], f: { category: CategoryKey | 'all'; status: ItemStatus | 'all' }): ChecklistItem[] {
  return items.filter((it) => (f.category === 'all' || it.category === f.category) && (f.status === 'all' || it.status === f.status))
}

export function isValidChecklist(x: unknown): x is ChecklistItem[] {
  return Array.isArray(x) && x.every((it) => !!it && typeof it === 'object'
    && typeof (it as any).id === 'string'
    && BENEFIT_CATEGORIES.some((c) => c.key === (it as any).category)
    && STATUSES.some((s) => s.key === (it as any).status))
}
