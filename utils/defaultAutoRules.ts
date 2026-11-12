// 기본 분류 규칙(default) — 가맹점/내용 키워드 → 카테고리.
//
// 근거 두 가지:
//  ① 내 소비 패턴: expense-dashboard-data.json(2025-04~2026-04, 지출 839건)에서 가맹점별로 늘 같은 카테고리에 들어간 것
//  ② 일반 가맹점 지식: 국내 편의점·카페·배달·마트·교통·통신·구독 등 널리 쓰이는 브랜드/업종 키워드
// 카테고리 이름은 업로드 파일(뱅크샐러드식)의 대분류와 같다. 설정에 없는 카테고리는 거래를 저장할 때 자동으로 만들어진다.
//
// 순서가 곧 우선순위다(firstMatch = 위에서부터 처음 맞는 규칙). 그래서
//  - 좁고 특이한 것(개인 패턴, 이마트24, 동물병원, 스마트스토어…)이 위,
//  - 넓은 업종어(커피, 약국, 식당, 마트…)가 아래,
//  - 건물/몰 이름(백화점, 롯데월드몰)은 그 안의 매장(카페·영화관)이 먼저 잡히도록 맨 끝에 둔다.
// 키워드는 쉼표로 여러 개, 공백·대소문자 무시. 짧은 영문(CU, KT)은 단어 경계를 위해 regex로 쓴다.
// PG사 이름(나이스페이, NHN KCP, KICC)은 실제 가맹점을 알 수 없어 규칙에 넣지 않는다.
import { hasConditions, type AutoRule, type RuleMode } from './autoRules'

interface DefaultRuleDef {
  key: string
  keyword: string
  category: string
  mode?: RuleMode
}

const R = (key: string, category: string, keyword: string, mode: RuleMode = 'contains'): DefaultRuleDef => ({ key, keyword, category, mode })

export const DEFAULT_RULE_DEFS: readonly DefaultRuleDef[] = [
  // ── ① 내 소비 패턴 (거래 이력에서 일관되게 같은 카테고리였던 것) ──
  R('donation', '경조/선물', '복지회, 기부, 후원, 헌금'),
  R('lease', '자동차', '롯데렌터카, 렌터카, 렌트카'),
  R('carshare', '교통', '그린카, 쏘카, 이동의즐거움, 카카오t'),
  R('culture-fee', '문화/여가', '스마트파이브, 문화비, 봉봉스테이션'),
  R('meal-pattern', '식비', '아이랜드'),

  // ── ② 좁은 예외 (일반 규칙보다 먼저 걸려야 하는 것) ──
  R('pet', '반려동물', '동물병원, 펫푸드, 펫샵, 펫보험, 애견, 애묘, 반려'),
  R('delivery', '식비', '우아한형제들, 배달의민족, 쿠팡이츠, 요기요, 두잇, 배달'),
  R('cvs', '생활', '(^|[^a-z])cu([^a-z]|$)|gs\\s?25|지에스25|gs리테일|세븐일레븐|이마트24|미니스톱|bgf리테일', 'regex'),
  R('online-mall-brand', '온라인쇼핑', '홈플러스온라인, 이마트몰, ssg.com, ssg닷컴, 쓱닷컴, 롯데온, 스마트스토어'),
  // 구독 서비스는 쇼핑몰(쿠팡 → 쿠팡플레이)·앱 결제(Google/Apple → YouTube·Apple Music)보다 먼저 걸려야 한다
  R('media-subscription', '문화/여가', '넷플릭스, netflix, 유튜브, youtube, 쿠팡플레이, 디즈니플러스, 티빙, 웨이브, 왓챠, 스포티파이, spotify, 멜론, 지니뮤직, 밀리의서재, 애플뮤직, applemusic'),
  R('online-mall', '온라인쇼핑', '쿠팡, 쿠페이, 11번가, g마켓, 지마켓, 옥션, 위메프, 티몬, 알리익스프레스, 테무, 아마존, 마켓컬리, 오아시스마켓, 토스쇼핑'),
  R('subscription-digital', '온라인쇼핑', '^google|apple\\.com|^apple|인터넷등기소', 'regex'),

  // ── 교통 · 자동차 ──
  R('transit', '교통', '티머니, 캐시비, 지하철, 택시, 한국철도공사, korail, 시내버스, 마을버스, 고속버스, 시외버스, 현장발권, 공항철도, ratp'),
  // KTX·SRT는 역 안 매장 이름에도 붙는다("스타벅스 수서SRT점", "KTX역사 파리바게뜨") — 뒤에 '점'·'역사'가 오면 열차가 아니다
  R('transit-train', '교통', '(ktx|srt)(?!\\s*(역사|점))', 'regex'),
  // 아파트 관리실·관리사무소 청구(주차비 등)는 주거비다 — 자동차 규칙의 '주차'보다 먼저
  R('housing-office', '주거/통신', '관리실, 관리사무소, 입주자대표'),
  R('car', '자동차', '주유, gs칼텍스, sk에너지, 에스오일, s-oil, 현대오일뱅크, 알뜰주유, 충전소, 세차, 정비, 카센터, 자동차보험, 하이패스, 통행료, 도로공사, 주차'),

  // ── 여행 ──
  R('travel', '여행/숙박', '호텔, hotel, 리조트, 펜션, 모텔, 게스트하우스, 에어비앤비, airbnb, agoda, 아고다, booking.com, 야놀자, 여기어때, 트립닷컴, 클룩, 항공, 유심사, 숙박'),

  // ── 주거 · 통신 · 금융 ──
  R('telecom', '주거/통신', '^(\\(주\\))?(kt|skt|lg\\s?u\\+)(?![a-z&])|통신요금|sk텔레콤|엘지유플러스|알뜰폰|sk브로드밴드|헬로비전', 'regex'),
  R('housing', '주거/통신', '관리비, 월세, 도시가스, 한국전력, 전기요금, 수도요금, 가스요금'),
  R('finance', '금융', '보험, 연회비, 수수료, 대출이자, 카드사용알림'),

  // ── 의료 · 뷰티 · 패션 · 생활 ──
  R('medical', '의료/건강', '약국, 의원, 병원, 한의원, 치과, 안과, 내과, 정형외과, 이비인후과, 피부과, 산부인과, 소아과, 클리닉, 보건소, 건강검진, 에스더몰, 종근당건강'),
  R('beauty', '뷰티/미용', '헤어, 미용, 네일, 왁싱, 피부관리, 마사지, 이발, 바버, 올리브영, 아모레, 이니스프리, 에뛰드, 화장품, 애경, 현대바이오랜드'),
  R('fashion', '패션/쇼핑', '유니클로, uniqlo, jaju, 신세계인터내셔날, zara, h&m, 무신사, 에이블리, 지그재그, 나이키, 아디다스'),
  R('home-goods', '생활', '오늘의집, 다이소, 이케아, ikea, 한샘, 하이마트, 쿠쿠, lg전자, 삼성전자, 생활용품, 스토피아'),
  R('mart', '생활', '홈플러스, 이마트, 롯데마트, 코스트코, 트레이더스, 노브랜드, 하나로마트'),
  R('mart-generic', '생활', '(?<!스)마트', 'regex'),

  // ── 교육 · 경조 ──
  R('education', '교육', '학원, 교육, 강의, 인강, 클래스101, 인프런, 패스트캠퍼스, 유데미, 탈잉, 교재, 어린이집, 유치원, 등록금, 수강료'),
  R('gift', '경조/선물', '경조, 축의, 조의, 부조, 선물, 화환, 꽃집'),

  // ── 술 → 카페 → 여가 → 식사 (넓은 업종어) ──
  R('alcohol', '술/유흥', '호프, 포차, 포장마차, 주점, 이자카야, 술집, 와인, 소주, 맥주, 막걸리, 위스키, 펍, 유흥'),
  R('cafe', '카페/간식', '커피, coffee, 바나타이거, 스타벅스, 이디야, 메가엠지씨, 메가mgc, 메가커피, 빽다방, 컴포즈, 투썸, 할리스, 엔제리너스, 폴바셋, 블루보틀, 더벤티, 탐앤탐스, 공차, 설빙, 크리스피크림, 던킨, 파리바게뜨, 뚜레쥬르, 성심당, 베이커리, 제과, 빵집, 식빵, 단팥빵, 도넛, 디저트, 마카롱, 아이스크림, 배스킨, 나뚜루, 쥬씨'),
  R('cafe-word', '카페/간식', '(카페|cafe)(?!24)', 'regex'), // 카페24·cafe24(호스팅·PG)는 카페가 아니다
  R('leisure', '문화/여가', '영화관, 시네마, cgv, 메가박스, 오락실, 아케이드, 게임, 노래방, 볼링, 당구, 스크린골프, 헬스장, 필라테스, 교보문고, yes24, 예스24, 알라딘'),
  R('meal', '식비', '맥도날드, 버거킹, 롯데리아, kfc, 맘스터치, 서브웨이, 써브웨이, 파파존스, 도미노, 피자, 치킨, bhc, bbq, 교촌, 굽네, 푸라닭, 김밥, 국밥, 삼겹살, 족발, 보쌈, 곱창, 막창, 횟집, 초밥, 스시, 라멘, 우동, 칼국수, 냉면, 쌀국수, 마라탕, 마라샹궈, 샤브, 찌개, 순대, 떡볶이, 분식, 한식, 중국집, 반점, 식당, 푸드, 정육, 축산, 축협, 수산, 청과, 과일, 식자재'),

  // ── 건물/몰 이름 (안의 매장 규칙이 먼저 걸리도록 맨 끝) ──
  // 롯데역사는 역사(驛舍) 건물 운영사라 그 안의 매장(롯데시네마 등)이 먼저 잡혀야 한다
  R('department', '패션/쇼핑', '백화점, 아울렛, 롯데월드몰, 롯데물산, 롯데역사'),
  // 시장 안 음식점("광장시장 순대")은 위 식사 규칙이 먼저 잡고, 남은 시장 결제만 장보기로 본다
  R('market', '생활', '전통시장, 시장')
]

/** 기본 규칙의 id — 저장된 규칙에 이 id가 있으면 이미 들어 있는 것으로 본다. */
const DEFAULT_ID_PREFIX = 'ar_def_'
export const isDefaultRuleId = (id: string) => id.startsWith(DEFAULT_ID_PREFIX)

const EPOCH = '2026-10-17T00:00:00.000Z'

export function buildDefaultRules(): AutoRule[] {
  return DEFAULT_RULE_DEFS.map((d) => ({
    id: DEFAULT_ID_PREFIX + d.key,
    keyword: d.keyword,
    mode: d.mode ?? 'contains',
    category: d.category,
    paymentMethod: '',
    tags: [],
    enabled: true,
    hits: 0,
    createdAt: EPOCH
  }))
}

/**
 * 기본 규칙 중 아직 목록에 없는 것을 목록 맨 아래에 붙인다(사용자 규칙이 항상 우선).
 * id로 판단하므로 여러 번 불러도 중복되지 않고, 사용자가 고친 기본 규칙은 그대로 둔다.
 */
export function mergeDefaultRules(existing: AutoRule[]): { rules: AutoRule[]; added: number } {
  const have = new Set(existing.map((r) => r.id))
  const missing = buildDefaultRules().filter((r) => !have.has(r.id))
  return { rules: missing.length ? [...existing, ...missing] : existing, added: missing.length }
}

/**
 * 기본 규칙 키워드를 고친 이력 — 규칙 key → 예전 기본 키워드들.
 * 기본 규칙은 처음 쓸 때 저장소에 복사되므로 정의만 고쳐서는 기존 사용자에게 닿지 않는다.
 * 저장된 규칙의 키워드가 예전 기본값 그대로(= 사용자가 고치지 않음)일 때만 지금 값으로 올린다.
 */
export const KEYWORD_HISTORY: Record<string, string[]> = {
  'online-mall-brand': ['홈플러스온라인, 이마트몰, ssg, 쓱닷컴, 롯데온, 스마트스토어'],
  'cafe': ['커피, coffee, 카페, cafe, 바나타이거, 스타벅스, 이디야, 메가엠지씨, 메가mgc, 메가커피, 빽다방, 컴포즈, 투썸, 할리스, 엔제리너스, 폴바셋, 블루보틀, 더벤티, 탐앤탐스, 공차, 설빙, 크리스피크림, 던킨, 파리바게뜨, 뚜레쥬르, 성심당, 베이커리, 제과, 빵집, 식빵, 단팥빵, 도넛, 디저트, 마카롱, 아이스크림, 배스킨, 나뚜루, 쥬씨'],
  'meal': ['맥도날드, 버거킹, 롯데리아, kfc, 맘스터치, 서브웨이, 써브웨이, 파파존스, 도미노, 피자, 치킨, bhc, bbq, 교촌, 굽네, 푸라닭, 김밥, 국밥, 삼겹살, 족발, 보쌈, 곱창, 막창, 횟집, 초밥, 스시, 라멘, 우동, 칼국수, 냉면, 쌀국수, 마라, 샤브, 찌개, 순대, 떡볶이, 분식, 한식, 중국집, 반점, 식당, 푸드, 정육, 축산, 축협, 수산, 청과, 과일, 식자재'],
  // 2026-10 충돌·누락 보정 (구독·역사·주차·펫보험·시장·숙박·등록금, 공백 든 GS 25 / LG U+)
  'pet': ['동물병원, 펫푸드, 펫샵, 애견, 애묘, 반려'],
  'cvs': ['(^|[^a-z])cu([^a-z]|$)|gs25|지에스25|gs리테일|세븐일레븐|이마트24|미니스톱|bgf리테일'],
  'media-subscription': ['넷플릭스, 유튜브프리미엄, 디즈니플러스, 티빙, 웨이브, 왓챠, 스포티파이, 멜론, 지니뮤직, 밀리의서재'],
  'transit': ['티머니, 캐시비, 지하철, 택시, 한국철도공사, korail, ktx, srt, 시내버스, 마을버스, 고속버스, 시외버스, 현장발권, 공항철도, ratp'],
  'travel': ['호텔, hotel, 리조트, 펜션, 모텔, 게스트하우스, 에어비앤비, airbnb, agoda, 아고다, booking.com, 야놀자, 여기어때, 트립닷컴, 클룩, 항공, 유심사'],
  'telecom': ['^(\\(주\\))?(kt|skt|lgu\\+)(?![a-z&])|통신요금|sk텔레콤|엘지유플러스|알뜰폰|sk브로드밴드|헬로비전'],
  'mart': ['홈플러스, 이마트, 롯데마트, 코스트코, 트레이더스, 노브랜드, 하나로마트, 롯데역사'],
  'education': ['학원, 교육, 강의, 인강, 클래스101, 인프런, 패스트캠퍼스, 유데미, 탈잉, 교재, 어린이집, 유치원'],
  'department': ['백화점, 아울렛, 롯데월드몰, 롯데물산']
}

/**
 * 나중에 생긴 기본 규칙 key → 바로 앞에 와야 할 규칙 key.
 * 앞 규칙을 이번에 올릴 때만 그 뒤에 끼워 넣는다 — 사용자가 지운 규칙을 매번 되살리지 않기 위해서다.
 * 같은 앞 규칙에 여럿이 걸리면 여기 적힌 순서대로 들어간다.
 */
const INSERTED_AFTER: Record<string, string> = {
  'cafe-word': 'cafe',
  'transit-train': 'transit',
  'housing-office': 'transit',
  'market': 'department'
}

/**
 * 자리를 옮긴 기본 규칙 key → 바로 뒤에 와야 할 규칙 key.
 * 저장된 규칙은 순서가 사용자 것이므로, 그 규칙을 이번에 올릴 때(= 사용자가 고치지 않았을 때)만 옮긴다.
 */
const MOVED_BEFORE: Record<string, string> = { 'media-subscription': 'online-mall' }

/** 고치지 않은 기본 규칙을 지금 정의로 올린다. 켜짐/꺼짐·적용 횟수·태그는 그대로 둔다. 여러 번 불러도 결과가 같다. */
export function upgradeDefaultRules(existing: AutoRule[]): { rules: AutoRule[]; upgraded: number } {
  const defs = new Map(buildDefaultRules().map((r) => [r.id, r]))
  const have = new Set(existing.map((r) => r.id))
  const out: AutoRule[] = []
  const moving: { rule: AutoRule; beforeId: string }[] = []
  let upgraded = 0
  for (const r of existing) {
    const key = r.id.slice(DEFAULT_ID_PREFIX.length)
    const def = isDefaultRuleId(r.id) ? defs.get(r.id) : undefined
    if (!def || !KEYWORD_HISTORY[key]?.includes(r.keyword)) { out.push(r); continue }
    const next = { ...r, keyword: def.keyword, mode: def.mode }
    if (MOVED_BEFORE[key]) moving.push({ rule: next, beforeId: DEFAULT_ID_PREFIX + MOVED_BEFORE[key] })
    else out.push(next)
    upgraded++
    for (const [newKey, after] of Object.entries(INSERTED_AFTER)) {
      const add = defs.get(DEFAULT_ID_PREFIX + newKey)
      if (after === key && add && !have.has(add.id)) { out.push({ ...add, enabled: r.enabled }); have.add(add.id) }
    }
  }
  // 옮길 규칙은 목표 규칙 바로 앞에 넣는다. 목표가 없으면(사용자가 지움) 원래 자리를 지킨다
  for (const { rule, beforeId } of moving) {
    const at = out.findIndex((x) => x.id === beforeId)
    if (at >= 0) out.splice(at, 0, rule)
    else out.splice(Math.min(existing.findIndex((x) => x.id === rule.id), out.length), 0, rule)
  }
  return { rules: upgraded ? out : existing, upgraded }
}

/** 이 id의 지금 기본 규칙 정의 (기본 규칙이 아니거나 정의에서 빠졌으면 null) */
export function defaultRuleOf(id: string): AutoRule | null {
  if (!isDefaultRuleId(id)) return null
  return buildDefaultRules().find((r) => r.id === id) ?? null
}

/** 기본 규칙을 사용자가 고쳤는지 — 키워드·방식·카테고리·결제수단·태그 중 하나라도 지금 정의와 다르거나 조건을 붙였으면 true */
export function isModifiedDefault(r: AutoRule): boolean {
  const d = defaultRuleOf(r.id)
  if (!d) return false
  return hasConditions(r) || d.keyword !== r.keyword || d.mode !== r.mode || d.category !== r.category || d.paymentMethod !== r.paymentMethod || d.tags.join('\u0000') !== r.tags.join('\u0000')
}
