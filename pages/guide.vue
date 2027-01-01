<script setup lang="ts">
// 사용법 페이지 — 정적 안내. 데이터 로직 없음.
// 한 페이지 구성: 시작 방법(엑셀 / 직접 입력 두 갈래) → 매달 루틴 → 단계별 설명 → 백업·동기화 → 자주 묻는 질문.
// 데스크톱은 왼쪽 고정 목차(현재 위치 표시), 모바일은 상단 가로 목차. 상단 검색은 단계·백업·질문을 거르고 강조한다.
// 단계는 groups(시작하기 · 정리·자동화 · 분석·계획 · 자산·일정)로 묶어 선언하고, 번호는 순서대로 매긴다.
// alt가 있는 단계(엑셀 업로드 A / 직접 입력 B)는 같은 번호를 나눠 쓰는 갈래다.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

// 빌드 때 HTML로 미리 그려지는 공개 콘텐츠다 (nuxt.config.ts routeRules) — 브라우저 저장소를 읽지 말 것.
// 앱 사이드바 대신 공개 사이트 레이아웃을 쓴다 (layouts/content.vue).
definePageMeta({ layout: 'content' })
const GUIDE_DESC = '엑셀 업로드부터 분류 규칙, 카드 소득공제 추정, 대출·자산 관리, 백업·동기화까지 가계부 메뉴별 사용법을 정리했습니다.'
useHead({
  title: '사용법 · 가계부',
  meta: [
    { name: 'description', content: GUIDE_DESC },
    { property: 'og:title', content: '사용법 · 가계부' },
    { property: 'og:description', content: GUIDE_DESC }
  ]
})

interface Step {
  id: string
  title: string
  path: string
  to: string
  lead: string
  points: string[]
  tip?: string
  /** 같은 번호를 나눠 쓰는 갈래 표시 ('A' | 'B') */
  alt?: string
}

interface Group {
  id: string
  title: string
  desc: string
  steps: Step[]
}

const groups: Group[] = [
  {
    id: 'start', title: '시작하기', desc: '처음 한 번 준비하고, 엑셀을 올리거나 직접 입력한 뒤 거래내역에서 확인·저장합니다.',
    steps: [
      {
        id: 'family', title: '가족 설정', path: '사이드바 상단 · 가족 관리', to: '/family',
        lead: '가계부를 가족 구성원별로 따로 저장하고, 체크된 구성원만 합산해서 보여줍니다.',
        points: [
          '체크박스: 체크된 구성원의 데이터가 대시보드·수입/지출·카드 등에 합산됩니다.',
          '주(主) 멤버: 이름을 누르면 지정됩니다(주 배지). 엑셀 업로드가 이 멤버에게 저장되고, 직접 입력할 때 올린 사람의 기본값이 됩니다.',
          '사이드바의 가족 이름을 눌러 바로 수정할 수 있습니다 (Enter 저장 · Esc 취소).',
          '전체 링크: 모든 구성원을 한 번에 활성화합니다.',
          '연말정산 정보(가족 페이지 아래): 근로소득자마다 연간 총급여 · 세율 · 한도 가산 자녀 수를, 소득 없는 가족은 "공제 받는 사람"을 정합니다. 카드 소득공제 추정이 이 값으로 계산됩니다.'
        ],
        tip: '선택된 구성원이 0명이면 업로드가 비활성화되고 거래내역 표도 숨겨집니다.'
      },
      {
        id: 'taxonomy', title: '카테고리 · 결제수단 설정', path: '설정', to: '/settings',
        lead: '모든 집계의 기준이 되는 분류표입니다. 한 번 정해두면 모든 메뉴에 똑같이 적용됩니다.',
        points: [
          '유형: 지출 / 수입 / 이체 / 저축 / 충전. 유형이 집계 위치를 결정합니다. 틀리면 여기서 바꾸면 모든 거래가 바로 따라갑니다.',
          '고정비: 체크를 바꾸면 그 카테고리 거래의 구분(고정비/변동비)도 즉시 바뀝니다. 고정비·지출제외는 충전을 뺀 모든 유형에서 지정할 수 있습니다.',
          '저축 유형: 저축으로 지정한 카테고리는 거래내역의 카테고리 선택에서 "저축"과 "저축 인출" 두 그룹에 함께 나옵니다. 따로 인출용 카테고리를 만들 필요가 없습니다.',
          '결제수단 매핑: 결제수단에 기본/소비/저축 태그와 카테고리를 매핑하면 그 결제수단 거래의 카테고리가 자동으로 정해집니다. 기존 지출·저축 거래의 카테고리도 바로 바뀌어 저장됩니다(수입·이체·환불 거래는 그대로).',
          '지출제외: 지출은 지출 합계에서, 수입은 수입 합계에서 빠집니다. 저축은 켜도 저축 구성에 계속 집계됩니다. 거래내역에는 남습니다.',
          '엑셀의 "타입" 열이 있으면 새 카테고리의 유형을 그 값으로 추정해 등록합니다(이체 + 저축·적금·투자 등의 이름은 저축).',
          '이름 변경·삭제: 대시보드 거래와 수입/지출 관리 항목에 함께 반영됩니다.',
          '활성화 스위치: 끄면 거래내역에서 숨겨집니다. 가나다 정렬 버튼, ▲▼ 또는 드래그로 순서를 바꿉니다.',
          '결제수단 구분·색상: 신용카드 · 체크카드 · 계좌 · 기타와 색상을 정하면 카드 관리와 차트에 그대로 쓰입니다.',
          '지역화폐 탭: 선불 잔액을 관리하고 카드와 연결합니다.',
          '메뉴 관리 탭: 쓰지 않는 메뉴를 사이드바에서 숨깁니다. 대시보드와 설정은 숨길 수 없습니다.'
        ]
      },
      {
        id: 'upload', alt: 'A', title: '엑셀로 시작', path: '대시보드 · 업로드 카드', to: '/dashboard',
        lead: '가계부 엑셀을 올리면 브라우저 안에서 읽고 자동 분류합니다. 엑셀 파일 자체는 서버로 전송되지 않습니다.',
        points: [
          '필수 열: 날짜, 금액. 그 외 내용 · 카테고리 · 결제수단 · 구분(고정/변동) · 비고. 헤더는 한/영 모두 인식합니다.',
          '뱅크샐러드: 입출금 엑셀은 변환 없이 그대로 올리면 됩니다. "타입" 열이 지출인데 금액이 양수면 환불금으로 보고 원래 결제와 짝을 맞춥니다.',
          '환불 판정: "타입" 열이 없으면 통장·카드마다 음수가 지출인지 양수가 지출인지를 가려낸 뒤, 같은 금액의 결제와 짝이 맞는 거래를 환불로 분류합니다. 계좌이체·송금은 환불로 보지 않습니다.',
          '자동 분류: 카테고리가 비어 있으면 결제수단 매핑 → 분류 규칙 → "기타" 순서로 정합니다.',
          '규칙이 붙이는 태그와 규칙 적용 횟수는 [저장]을 누른 뒤에 반영됩니다.',
          '저장 대상은 사이드바의 주 멤버입니다. 샘플 데이터나 엑셀 양식으로 먼저 둘러볼 수도 있습니다.',
          '교체 저장: 그 구성원이 전에 올린 거래만 새 파일로 바뀝니다. 파일에 같은 거래가 있으면 직접 고친 카테고리·지출 제외·메모·태그 등은 그대로 이어집니다. 직접 입력한 거래는 남고, 파일에 날짜·내용·금액이 같은 거래가 있으면 직접 입력한 쪽만 남깁니다. 내용을 다르게 적은 거래는 걸러지지 않으니 확인해 주세요.',
          '저장 전 비교: 파일을 읽으면 [저장]을 누르기 전에 신규 · 기존과 같음 · 중복이라 건너뜀 · 직접 입력 유지 건수가 나옵니다. 교체 저장으로 사라질 거래가 있으면 빨간 칸을 펼쳐 목록을 확인하세요.',
          '문제가 있으면 노란 "주의" 박스에 경고가 표시됩니다.'
        ]
      },
      {
        id: 'manual', alt: 'B', title: '직접 입력으로 시작', path: '대시보드 거래내역 · + 추가 / 수입/지출', to: '/dashboard',
        lead: '엑셀이 없어도 됩니다. 거래를 한 건씩 넣으면 업로드한 거래와 똑같이 집계됩니다.',
        points: [
          '대시보드: 거래내역 표의 [+ 추가]를 눌러 날짜 · 내용 · 금액 · 카테고리 · 결제수단 · 구분 · 비고를 넣습니다. 거래가 하나도 없을 때도 표가 보입니다.',
          '환불 입력: [+ 추가]에서 카테고리를 "환불"로 고르면 원래 결제를 찾아 연결할 수 있습니다. 전액이든 일부든 환불받은 만큼만 원래 결제의 지출에서 빠집니다.',
          '수입: 급여처럼 수입 유형 카테고리를 고르면 수입으로 집계됩니다. 금액은 항상 양수로 넣습니다.',
          '수입/지출 메뉴: 구분(수입/지출)을 고르고 금액 · 날짜 · 카테고리를 입력합니다. 입력한 항목은 대시보드 거래로도 자동 반영됩니다.',
          '자동 분류: 카테고리를 "기타"로 두면 업로드와 같은 순서(결제수단 매핑 → 분류 규칙 → 기타)로 정해집니다. 결제수단을 고르면 매핑된 카테고리가 폼에 바로 채워집니다.',
          '반복되는 월세·구독료는 정기 거래에 등록하면 날짜마다 자동으로 입력됩니다.'
        ],
        tip: '대시보드에서 추가한 거래는 [저장]을 누르거나 다른 메뉴로 이동해야 보관됩니다.'
      },
      {
        id: 'transactions', title: '거래내역 확인 · 편집 · 저장', path: '사이드바 · 거래내역 (대시보드 하단에도 같은 표)', to: '/transactions',
        lead: '이 앱의 핵심 작업 화면입니다. 올리거나 입력한 거래를 확인하고 분류를 바로잡습니다.',
        points: [
          '카테고리 변경: 카테고리 셀을 눌러 해당 거래만(단건) 또는 같은 내용의 관련 거래를 일괄 변경합니다. 구분(고정/변동)도 새 카테고리에 맞춰집니다.',
          '저축 인출: 저축한 돈을 꺼낸 거래는 카테고리에서 "저축 인출" 그룹의 해당 카테고리를 고릅니다. 항상 그 거래 1건만 바뀌고(일괄 적용 없음), 같은 카테고리의 "저축" 그룹을 다시 고르면 납입으로 돌아갑니다.',
          '필터: 연도 · 월 · 카테고리 칩 · 결제수단 · 고정/변동 · 검색어. 고급 필터로 금액/날짜 범위와 상태까지 좁힙니다.',
          '카테고리 칩 색: 대시보드 구성과 같습니다 — 수입 파랑 · 지출 분홍 · 저축 청록 · 이체/충전 회색.',
          '정렬: 열 머리글 클릭 (문자열은 가나다, 날짜·금액은 큰 값부터). 컬럼 버튼으로 보일 열을 고릅니다 (내용·금액은 항상 표시).',
          '올린 사람: 가족 구성원이 2명 이상이면 거래를 올린 구성원이 표시되고, [필터]에서 구성원별로 거를 수 있습니다. 실제 쓴 사람과는 다를 수 있습니다.',
          '🏷 버튼: 거래 상세 서랍이 열려 태그 · 메모를 붙이고, "일회성 지출"로 표시할 수 있습니다.',
          '일회성 지출: 합계에는 그대로 들어가지만, 평균·추이·전월 비교의 "정상 기준선"에서는 빠집니다.',
          '배지: 수입 · 지출 · 이체 · 저축 · 인출 · 충전 · 환불 · 제외. 상단 알약은 환불 건수·금액과 지출 계산 제외 건수를 보여주고, 올리면 해당 거래 목록이 뜹니다.',
          '합계 푸터: 조회 결과 전체의 지출 · 수입 · 순액 · 제외 · 환불 상계분을 보여줍니다. "환불 상계분"은 환불과 짝이 맞아 지출 합계에서 뺀 원래 결제입니다. 타일에 올리면 거래 목록이 뜨고, 거래를 누르면 표에서 그 행으로 이동합니다.',
          '변경 반영: 카테고리·구분·제외를 바꾸거나 삭제하면 KPI, 구성, 흐름도, 카드, 수입/지출 관리에 모두 반영됩니다. 합계 푸터는 위 KPI와 항상 같은 값입니다.',
          '표시 행 수: [컬럼] 메뉴에서 한 화면에 보일 행 수(10 · 20 · 30행)를 고르고, 표 위 버튼으로 페이지당 행 수를 고릅니다.',
          '선택: [선택]을 누르면 체크박스가 나타납니다. 고른 거래의 카테고리 · 결제수단 · 지출 제외 · 일회성을 한 번에 바꾸거나 태그를 붙이고 삭제할 수 있습니다. 바꾼 직후 알림의 [되돌리기]로 취소합니다.',
          '나누기: 🏷 버튼으로 거래 상세를 열어 [카테고리로 나누기]를 누르면 한 번에 결제한 금액을 여러 지출 카테고리로 나눠 셉니다. 거래는 한 줄로 남고, 금액을 고치면 나누기는 적용되지 않습니다.',
          '환불 입력: 거래 상세의 [+ 환불 입력]으로 전액 또는 일부 환불을 넣습니다. 추가된 환불 거래를 지우면 원래대로 돌아갑니다.',
          '저장한 필터: 지금 걸린 조건을 이름 붙여 저장하고 다시 불러옵니다. "이번 달"과 "올해"는 날짜가 바뀌면 따라갑니다. 이 기기에만 저장됩니다.',
          '휴대폰: 두 줄 목록으로 보이고, 줄을 누르면 결제수단·구분·지출 제외를 고칠 수 있습니다. [표로 보기]로 바꿀 수 있습니다.'
        ],
        tip: '편집은 [저장]을 눌러야 보관됩니다. 저장하지 않고 다른 메뉴로 이동하면 자동 저장되며 토스트로 알려줍니다. "● 미저장 변경"이 보이면 아직 저장 전입니다.'
      }
    ]
  },
  {
    id: 'organize', title: '정리 · 자동화', desc: '분류를 자동화하고, 집계를 흔드는 거래를 찾아 바로잡습니다.',
    steps: [
      {
        id: 'rules', title: '분류 규칙', path: '사이드바 · 분류 규칙', to: '/rules',
        lead: '가맹점·내용에 키워드가 있으면 카테고리(와 결제수단·태그·고정/변동)를 자동으로 정합니다. 목록 위쪽 규칙이 먼저 적용됩니다.',
        points: [
          '+ 새 규칙: 키워드와 결과 카테고리(필요하면 결제수단·태그)를 정합니다. 입력 중에 시험해 보고, 저장 전에 과거 거래에 미칠 영향을 미리 봅니다.',
          '기존 거래에 적용 탭: 바뀔 거래를 미리 보고, 체크한 거래만 골라 적용합니다. 날짜 범위로 좁히고 열 머리글로 정렬할 수 있으며, 적용하면 바로 저장됩니다.',
          '규칙 목록: 검색·필터·정렬로 규칙을 찾습니다. 필터나 정렬 중에는 ↑↓·끌기로 순서를 바꿀 수 없고, 번호 입력과 맨 위로는 쓸 수 있습니다.',
          '규칙 점검 탭: 가려진 규칙, 충돌하는 규칙, 쓰이지 않은 규칙, 중복 규칙을 찾습니다. 충돌에는 실제로 부딪힌 키워드만 표시되고, [하나로 정리]로 고른 카테고리 하나로만 분류되게 규칙을 고칩니다.',
          '미분류 가맹점 탭: "기타"로 남은 가맹점을 많이 나온 순으로 보여주고, 바로 규칙으로 만듭니다.',
          '기본 규칙: 자주 쓰는 가맹점은 기본 규칙으로 들어 있습니다. 고치거나 끌 수 있고, 지웠다면 기본 규칙 추가로 다시 넣습니다.',
          '키워드는 공백·대소문자를 무시하고 비교합니다. 쉼표로 여러 개를 넣을 수 있고, 고급 사용자는 정규식 모드를 쓸 수 있습니다.'
        ],
        tip: '규칙은 업로드와 직접 입력 때 자동으로 쓰입니다. 이미 있는 거래는 "기존 거래에 적용"을 해야 바뀝니다.'
      },
      {
        id: 'data-check', title: '데이터 점검', path: '사이드바 · 데이터 점검', to: '/data-check',
        lead: '성격을 알 수 없는 입출금, 이체에 묻힌 급여, 연동이 빠진 달, 잘못 판정된 환불을 찾아 집계를 바로잡습니다.',
        points: [
          '① 이체 미분류: "입금 내역/출금 내역"·개인 송금을 방향·결제수단·내용으로 묶어 급여 / 내 계좌 / 타인 송금 / 기타로 일괄 분류합니다. 송금 상대가 본인이면 "내 계좌"를 추천하고, 분류와 함께 규칙으로 저장할 수 있습니다.',
          '추천대로 분류: 추천이 해당하는 거래만 바꿉니다. 급여와 이자가 섞인 묶음에서 이자까지 급여가 되지 않습니다.',
          '계좌 간 이체: 미분류 출금과 미분류 입금이 같은 금액·다른 통장·1일 이내면 짝으로 보여주고, 고른 짝의 두 행을 함께 "계좌이체"로 바꿉니다. 같은 조건의 다른 후보가 있던 짝은 "확인 필요"로 표시되며, 분류 직후 알림에서 되돌릴 수 있습니다.',
          '② 급여 탐지: 같은 계좌에 비슷한 금액(±20%)이 3개월 이상 비슷한 날짜(±4일)에 들어오면 급여 후보로 보여줍니다. 급여로 분류하고 정기 거래(자동 입력 꺼짐)로 등록할 수 있습니다.',
          '③ 수집 공백: 결제수단별 월 거래 건수가 직전 3개월 중앙값의 절반 미만인 달을 표시합니다. 소비가 줄었다기보다 연동이 빠졌을 가능성이 크니 먼저 연동을 확인하세요.',
          '④ 환불 다시 판정: 저장된 거래를 지금 환불 규칙으로 다시 판정합니다. 환불에서 풀리는 거래 · 새로 환불이 되는 거래 · 짝 표시만 바뀌는 거래를 미리 보고 적용합니다. 직접 "환불"로 바꾼 거래는 그대로 두며, 적용하면 바로 저장되고 알림에서 되돌릴 수 있습니다. 여러 번에 나눠 받은 환불도 원래 결제와 짝을 맞춥니다.',
          '⑤ 대출 상환 분할: 주택에 연결한 대출의 상환 출금 중 아직 원금/이자로 나누지 않은 거래를 찾습니다. 그대로 두면 원금까지 지출로 잡힙니다.',
          '⑥ 카드 명의자: 명의자가 없거나, 거래를 주로 올린 사람과 명의자가 다른 카드를 보여주고 추천 명의자로 확정합니다.',
          '⑦ 카드 공제 구분: 카드 소득공제에서 사람이 확인해야 하는 거래(애매한 키워드, 충전, 상품권 등)와 공제 구분을 정해야 하는 결제수단(간편결제·하이브리드 카드)을 모아 보여줍니다.',
          '분류할 필요가 없는 이체 묶음(이미 성격이 정해진 것)은 이체 미분류에서 흐리게 표시되고 선택되지 않습니다.'
        ],
        tip: '수집 공백이 의심되는 달은 월 리포트에도 표시되고, 지출 감소를 "좋음" 색으로 칠하지 않습니다.'
      },
      {
        id: 'recurring', title: '정기 거래', path: '사이드바 · 정기 거래', to: '/recurring',
        lead: '월세·구독료·통신비·대출 상환처럼 반복되는 수입/지출을 규칙으로 등록합니다.',
        points: [
          '주기(매주 · 매월 · 분기 · 매년)와 날짜, 시작/종료일을 정합니다. 시작일을 고르면 날짜가 맞춰집니다.',
          '자동 입력: "앱을 열 때 자동 입력"을 켜면 날짜가 된 건을 수입/지출 관리에 자동으로 입력합니다. 끄면 캘린더·예정 지출에만 쓰입니다.',
          '과거분 포함으로 만들면 시작일부터 지난 건을 바로 입력합니다.',
          '등록된 계약·대출에서 가져오기: 계약 결제와 대출 상환을 정기 거래로 만들 수 있습니다.'
        ],
        tip: '은행 엑셀로 들어오는 거래(급여 등)를 자동 입력까지 켜면 두 번 잡힙니다. 그런 건 자동 입력을 끄고 예정 지출·캘린더 용도로만 쓰세요.'
      },
      {
        id: 'tags', title: '태그', path: '거래 옆 🏷 버튼 → 태그 페이지', to: '/tags',
        lead: '카테고리와 별개로 거래를 묶어 봅니다 (여행 총비용, 경조사, 이사 비용 …).',
        points: [
          '거래내역과 수입/지출의 🏷 버튼으로 태그를 붙이면 태그 페이지에서 태그별 합계와 거래 목록을 봅니다.',
          '분류 규칙에 태그를 넣으면 업로드할 때 자동으로 붙습니다.',
          '거래가 지워져 연결이 끊긴 태그는 태그 페이지 상단의 정리 버튼으로 지웁니다.'
        ],
        tip: '태그 페이지는 사이드바 메뉴에 없습니다. 이 단계의 바로가기나 거래 상세 서랍에서 들어갑니다.'
      }
    ]
  },
  {
    id: 'analyze', title: '분석 · 계획', desc: '이번 달이 어땠는지 보고, 목표와 예산으로 다음 달을 계획합니다.',
    steps: [
      {
        id: 'analysis', title: '대시보드 분석', path: '대시보드 중간 영역', to: '/dashboard',
        lead: '수입이 어디로 갔는지, 이번 달이 지난달·작년과 어떻게 다른지 보는 영역입니다.',
        points: [
          '순수지 카드 + 수입 배분 카드: 수입이 어디로 갔는지 한눈에 봅니다.',
          'KPI 카드: 총 수입 · 총 지출 · 월 저축 금액 · 고정비 · 변동비와 전월/전년 동월 대비 증감.',
          '수입지출 흐름(Sankey)과 구성 막대: 수입 → 카테고리 → 지출/저축 흐름. 저축 구성에는 저축 유형 카테고리가 거래가 없어도 0원으로 표시됩니다.',
          '구성 막대 상세: 수입·지출·저축 구성의 항목에 올리거나 누르면 금액 · 비중 · 건수와 금액 상위 거래가 뜹니다. 거래를 누르면 거래내역 표에서 그 행으로 이동합니다.',
          '구성원별 구성: 체크한 구성원이 2명 이상이면 수입·지출·저축 구성에 올린 사람별 합계가, 항목 상세에 올린 사람별 금액이 나옵니다. 실제 쓴 사람과는 다를 수 있습니다.',
          '저축 인출: 저축한 돈을 꺼낸 거래는 거래내역의 카테고리에서 "저축 인출" 그룹의 해당 카테고리를 고릅니다. 그 거래 1건이 저축 합계(저축 구성·총저축·저축률·보고서)에서 빠지고, 수입·지출에는 반영되지 않습니다. 인출이 납입보다 많은 카테고리는 저축 구성에 음수("순인출")로 표시되고, 흐름도에는 띠로 그리지 않습니다.',
          '저축 인출 주의: 적금 통장과 입출금 통장 내역을 모두 올렸다면 같은 인출이 두 줄입니다. 같은 날·같은 금액의 출금 행과 입금 행을 둘 다 인출로 지정하면 한 번만 빼지만, 날짜나 금액이 다르면 한 줄만 인출로 두고 다른 줄은 계좌이체로 두세요. 꺼낸 돈으로 결제한 내역은 평소처럼 지출로 잡힙니다.',
          '저축률 카드: 저축 ÷ 수입. 저축 목표에서 정한 월 저축 목표가 기준선으로 표시됩니다.',
          '사이드바 하단 "이번 달 요약": 총 수입 / 총 지출 / 순수익 (달이 바뀌면 자동 갱신).'
        ],
        tip: '지출에서 빠지는 것: 내 계좌 간 이체, 저축·충전, 지출제외 카테고리, 환불과 짝이 맞은 원래 결제(환불 상계분), 직접 제외한 거래.'
      },
      {
        id: 'stats', title: '통계', path: '사이드바 · 통계', to: '/stats',
        lead: '어디에서, 무슨 요일에 많이 쓰는지 봅니다.',
        points: [
          '기간: 이번 달 · 지난달 · 최근 3개월 · 올해 · 전체. 진행 중인 기간의 하루 평균은 오늘까지의 날 수로 나눕니다.',
          '가맹점별 지출: 지점 이름과 간편결제 이름을 떼고 묶어 금액순 또는 횟수순으로 보여줍니다. 가맹점을 누르면 거래내역에서 찾아 줍니다.',
          '요일별 지출: 막대는 그 요일 하루에 쓰는 평균 금액입니다.'
        ]
      },
      {
        id: 'income-expense', title: '수입/지출 관리', path: '사이드바 · 수입/지출', to: '/income-expense',
        lead: '직접 입력한 항목과 대시보드 사용내역을 월×카테고리 합계로 보는 화면입니다.',
        points: [
          '구분(수입/지출) 선택 → 금액 · 날짜 · 카테고리 입력 → 추가. 입력한 거래는 대시보드에도 자동 반영됩니다.',
          '올린 사람: 체크한 구성원이 2명 이상이면 추가할 때 고르고, 직접 입력한 항목은 거래별 상세의 수정에서 바꿀 수 있습니다. 사용내역에서 가져온 합계는 구성원별로 나뉘며 원본 거래를 따릅니다.',
          '사용내역 가져오기: 같은 (연월, 카테고리)는 중복 추가되지 않습니다. 재동기화와 가져온 항목 제거도 가능합니다.',
          '카테고리 합산표는 행을 펼치면 개별 건이 보입니다. 지출제외 카테고리는 "제외" 배지가 붙습니다. 개별 건의 바로가기를 누르면 대시보드 거래내역에서 그 거래를 봅니다.',
          '정기 거래에서 자동 입력된 건도 여기에 쌓입니다.'
        ]
      },
      {
        id: 'spending-goals', title: '지출 목표 · 카테고리 예산 · 추이', path: '사이드바 · 지출 목표/추이', to: '/spending-goals',
        lead: '월 목표 하나로 지출을 관리하고, 카테고리별 예산과 기간별 지출 추이를 봅니다.',
        points: [
          '월 목표를 입력하면 분기(×3) · 반기(×6) · 연(×12) 목표가 자동 계산됩니다. 필요한 기간만 직접 덮어쓸 수 있고 [저장]을 눌러야 보관됩니다.',
          '목표 대비 지출: 이번 달·분기·반기·올해의 지출, 달성률, 오늘 기준 페이스 눈금, 남은 기간 하루 사용 가능액.',
          '카테고리별 월 예산: 이번 달 진행률을 봅니다. 최근 3개월 평균을 누르면 예산 칸에 채워지고, 예산 합계가 월 목표의 몇 %인지도 보여줍니다.',
          '지출 추이: 일 / 주 / 월 / 분기 / 반기 / 년도 중 하나를 고릅니다. 목표 점선과 초과 표시(빨강 + 글자), "표로 보기"로 같은 값을 표로 확인합니다.',
          '지출은 KPI와 같은 규칙으로 집계합니다. 가족 멤버 선택은 따르지만 대시보드의 기간·카테고리 필터는 적용되지 않습니다.'
        ],
        tip: '과거 기간의 초과 판정도 현재 목표를 기준으로 합니다. 목표를 바꾸면 지난 막대의 색도 달라집니다.'
      },
      {
        id: 'report', title: '월 마감 리포트', path: '사이드바 · 보고서', to: '/report',
        lead: '한 달을 마감하며 수입·지출·저축을 요약하고 다음 달을 준비하는 화면입니다.',
        points: [
          '이번 달 한눈에 보기: 수입 · 지출 · 저축과 전월/전년 동월 비교, 월 지출 목표 달성 여부.',
          '카테고리별 지출의 전월 대비 증감, 일별 · 요일별 · 결제수단별 지출, 가장 큰 지출 5건.',
          '올린 사람별 지출: 체크한 구성원이 2명 이상이면 월 지출을 거래를 올린 구성원별로 나누고, 큰 지출 5건에도 이름을 붙입니다.',
          '"정상 기준선" 비교: 일회성 지출을 뺀 값끼리 전월 비교·하루 평균을 볼 수 있습니다. 합계는 바뀌지 않습니다.',
          '수집 공백이 의심되는 달은 표시되어, 연동 누락을 지출 감소로 잘못 읽지 않게 합니다.',
          '다음 달 예정 지출: 대출 상환 · 적금 납입 · 계약 결제 · 정기 거래로 정해진 날짜에 나갈 돈.',
          '카드 소득공제: 연말정산 정보를 넣은 근로자마다 그 달까지의 공제 대상 사용액 · 공제 기준금액 · 공제액과 연말 예상 공제를 보여줍니다. [요약 복사]에도 함께 들어갑니다.',
          '이달의 메모를 남기고 [인쇄 / PDF]로 저장할 수 있습니다.'
        ]
      },
      {
        id: 'savings-goals', title: '저축 목표 플래너', path: '사이드바 "자산" 그룹 › 저축 목표', to: '/savings-goals',
        lead: '"언제까지 얼마"를 정하면 매달 얼마를 모아야 하는지, 지금 계획으로 언제 도달하는지 계산합니다.',
        points: [
          '목표 금액 · 목표일 · 이미 모은 금액 · 계획한 월 저축액 · 예상 연 수익률을 넣으면 필요한 월 저축액, 예상 도달 시점과 상태를 보여줍니다.',
          '예금/적금을 연결하면 그 납입 누계가 모은 금액에 더해집니다.',
          '월 저축 목표를 정하면 대시보드 저축률 그래프에 기준선으로 표시됩니다.'
        ]
      }
    ]
  },
  {
    id: 'assets', title: '자산 · 일정', desc: '자산·부채와 날짜로 챙길 것들을 따로 관리합니다.',
    steps: [
      {
        id: 'assets-overview', title: '자산 (현황 · 예적금 · 대출 · 카드)', path: '사이드바 "자산" 그룹', to: '/assets',
        lead: '자산과 부채, 카드 혜택을 따로 관리합니다.',
        points: [
          '자산 현황: 카테고리별 자산을 도넛과 타일로 보고 금액을 바로 수정합니다. "이번 달 스냅샷"으로 월별 변동 추이를 저장합니다.',
          '예금/적금: 적금 정보 입력 → 납입 입력. 가입일부터 월 납입 일괄 생성, 대시보드의 "정기적금" 카테고리 거래를 납입 이력으로 가져오기(이미 가져온 건은 건너뛰고, 저축 인출로 지정한 거래는 가져오지 않음).',
          '대출: 대출 목록, 상환 비중 도넛, 연 이자, 1년 이내 만기 강조.',
          '카드: 대시보드 결제수단마다 카드를 자동 생성·연결(한 결제수단은 한 카드에만). 기간별 사용금액과 혜택 달성 현황을 봅니다.',
          '카드 명의자: 카드를 편집해 명의자(가족 구성원)를 정하면 구성원 칩으로 거르고, 구성원별 합계를 카드 명의 기준으로 봅니다. 대시보드·리포트의 구성원 구분은 거래를 올린 사람 기준이라 공유 카드가 있으면 숫자가 다를 수 있습니다.',
          '카드 관리의 모든 표와 목록은 열 머리글이나 정렬 메뉴로 정렬할 수 있습니다.'
        ],
        tip: '지역화폐 같은 선불 자산은 카드와 연결해 쓰되 이중 집계되지 않도록 처리됩니다.'
      },
      {
        id: 'housing', title: '주택 (자산 · 주택담보대출)', path: '사이드바 "자산" 그룹 › 주택', to: '/housing',
        lead: '집을 자산으로 등록하고 연결한 대출의 상환·금리·조기상환·매도까지 한 화면의 탭으로 봅니다. 모든 결과는 입력한 값으로 계산한 추정치입니다.',
        points: [
          '주택: 주택명 · 매입 가격 · 매입일만 넣으면 저장됩니다. 취득세·중개료 등은 "분석 정확도 높이기"에서 나중에 채웁니다. 시세를 바꾸면 이력에 새 줄로 쌓입니다.',
          '대출: 주택에 대출을 새로 만들거나 대출 메뉴의 기존 대출을 연결합니다. 대출 본체는 대출 메뉴와 같은 것이라 양쪽에 함께 보입니다.',
          '상환 스케줄: 회차별 원금·이자와 실제 납부 기록. 거래 상세(🏷)에서 상환 출금을 원금/이자로 나누면 원금은 지출에서 빠집니다.',
          '시뮬레이션 · 금리 변동 · 조기상환 · 매도 손익: 가격 상승률, 금리 변화, 중도상환 계획(A/B 비교), 팔 때의 세후 손익과 손익분기를 계산합니다.',
          '현금흐름: 월별 상환액과 보유비용, LTV · DSR을 봅니다. DSR은 대출 메뉴의 모든 대출 기준 참고 지표입니다.'
        ],
        tip: '나누지 않은 대출 상환 출금은 데이터 점검 › 대출 상환 분할에서 찾을 수 있습니다.'
      },
      {
        id: 'card-deduction', title: '카드 소득공제 추정', path: '사이드바 "자산" 그룹 › 카드 › 소득공제 탭', to: '/cards?tab=deduction',
        lead: '카드·현금 사용액으로 근로자별 신용카드 등 소득공제를 추정합니다. 먼저 가족 페이지의 연말정산 정보에 총급여를 넣으세요.',
        points: [
          '요약: 근로자를 고르면 공제 대상 사용액 · 예상 공제액 · 예상 절세액, 공제 기준금액(총급여 25%) · 기본한도 · 추가한도 진행과 지금 무엇을 쓰면 유리한지 안내합니다. "연말 예상"은 최근 월평균으로 남은 달을 채운 값입니다.',
          '귀속: 거래는 카드 명의자에게, 소득 없는 가족이 쓴 돈은 그 가족의 "공제 받는 사람"에게 합산됩니다.',
          '구분 점검: 자동 판정(신용 15% · 체크·현금 30% · 문화체육 · 전통시장 40% · 대중교통 · 공제 제외)이 애매한 거래만 사유별로 묶어 보여줍니다. 맞으면 확인, 다르면 구분을 골라 한 번에 바꿉니다.',
          '가맹점 규칙: 구분 점검에서 "같은 가맹점에 계속 적용"을 켜고 바꾸면 같은 가맹점의 앞으로 올 거래에도 적용됩니다. 기준표 탭에서 지우거나 바꿉니다.',
          '기준표: 연도별 공제율 · 한도(2027년 사용분부터 대중교통은 결제수단 공제율)와 결제수단 · 카테고리별 공제 구분을 확인하고 고칩니다. 간편결제·페이는 연결된 카드나 충전 머니에 따라 신용 15% / 체크·선불 30%를 직접 정하세요.',
          '맞벌이 비교: 근로자가 둘 이상이면 남은 기간 함께 쓸 지출을 누구 카드로 결제할지(한쪽에 몰기 · 지금처럼 나누기 · 가장 유리하게 나누기)에 따라 절세액 합을 비교합니다.'
        ],
        tip: '세법(조세특례제한법 제126조의2) 기준의 추정치입니다. 실제 공제는 국세청 간소화 자료와 다른 공제에 따라 달라집니다.'
      },
      {
        id: 'car-plan', title: '차량 구매 (TCO · 비용 비교 · 혜택)', path: '사이드바 "자산" 그룹 › 차량 구매', to: '/car-plan',
        lead: '탭 3개로 차량 구매를 준비합니다. 가격은 조회하지 않고 모두 직접 입력한 값으로 계산하는 추정치입니다.',
        points: [
          'TCO 시뮬레이터: 후보 차량 최대 4대의 보유 기간 총 소유비용·월 현금 부담·km당 비용을 비교하고, 구매 후 월 지출을 봅니다.',
          '구매 비용 비교: 현금 · 카드 일시불 · 카드 할부 · 오토금융의 최종 총비용을 나란히 보고 최저 비용을 강조합니다. 금융사 견적이 나오면 "견적 확정" 칸으로 추정값을 대체합니다.',
          '확정 체크: 할인·인센티브·캐시백 중 미확정 혜택은 보장된 절감액으로 보지 않으며, "확정된 혜택만으로 비교"로 보수적으로 볼 수 있습니다.',
          '프로모션 손익분기: "저금리 연계 금융 vs 현금 할인"에서 필요 할인액과 금리 손익분기를 계산합니다. 견적은 최대 10개까지 저장해 비교합니다.',
          '혜택 체크리스트: 제조사·영업사원·카드·금융·자격 혜택을 상태·예상 금액·출처·마감일과 함께 추적합니다. 비용 비교에 자동 반영되지는 않습니다.',
          '차량 데이터: 페이지 상단에서 후보·견적·체크리스트만 따로 내보내고 올릴 수 있습니다(전체 백업 파일도 받음).',
          '입력값은 거래 집계(KPI·지출 추이)에 들어가지 않으며, 전체 백업에는 포함됩니다.'
        ],
        tip: '같은 혜택을 할인과 인센티브에 중복 입력하면 두 번 반영됩니다. 한 항목에만 넣으세요.'
      },
      {
        id: 'schedule', title: '일정 (계약 · 기념일 · 캘린더)', path: '사이드바 "일정" 그룹', to: '/calendar',
        lead: '날짜 기반으로 챙겨야 할 것들을 모아 둡니다.',
        points: [
          '계약 관리: 보험·통신·렌탈 등 계약을 등록하면 만료 D-day와 해지 통보 기한을 계산해 보여줍니다.',
          '기념일 관리: 생일·결혼기념일 등의 다음 발생일과 D-day를 자동 계산합니다. 2/29 같은 윤일 기념일은 평년에 별도 규칙으로 처리됩니다.',
          '만기·납부 캘린더: 대출·예적금·계약·기념일·정기 거래를 한 달력에 모읍니다. 날짜를 누르면 그날 일정이, 옆에는 앞으로 30일 목록이 나옵니다.',
          '캘린더 상단에 이달 나갈 돈 합계와 만기/통보 일정 건수가 표시됩니다.'
        ]
      }
    ]
  }
]

// 단계 번호는 그룹 순서대로 1부터 이어서 매긴다. alt 'B'는 바로 앞 'A'와 같은 번호를 쓴다.
type NumberedStep = Step & { no: string }
const numbered: Array<Omit<Group, 'steps'> & { steps: NumberedStep[] }> = (() => {
  let n = 0
  return groups.map(g => ({
    ...g,
    steps: g.steps.map(s => {
      if (s.alt !== 'B') n++
      return { ...s, no: s.alt ? `${n}${s.alt}` : String(n) }
    })
  }))
})()
const stepById = new Map(numbered.flatMap(g => g.steps).map(s => [s.id, s]))
const noOf = (id: string) => stepById.get(id)?.no ?? ''

const faqs: Array<[string, string]> = [
  ['엑셀 없이 시작할 수 있나요?', '네. 대시보드 거래내역 표의 [+ 추가] 또는 수입/지출 메뉴에서 직접 입력하면 됩니다. 업로드한 거래와 똑같이 집계됩니다.'],
  ['내 통장 → 내 통장 이체는 어떻게 잡히나요?', '이체 유형이라 수입·지출 어느 쪽에도 잡히지 않습니다. "입금 내역/출금 내역"처럼 성격을 모르는 이체는 데이터 점검에서 분류하세요.'],
  ['카테고리에 "지출제외"를 체크하면?', '지출·수입 합계에서 빠지고 거래내역에는 남습니다. 저축은 저축 구성에 계속 집계됩니다.'],
  ['환불은 어떻게 처리되나요?', '같은 금액의 결제와 짝이 맞으면 환불로 분류되어 카테고리가 "환불"로 바뀌고, 원래 결제와 함께 지출 합계에서 빠집니다. 빠진 원래 결제는 거래내역 아래 "환불 상계분"에서 볼 수 있습니다. 계좌이체·송금은 환불로 보지 않습니다. 판정이 틀렸다면 데이터 점검 › 환불 다시 판정을 쓰거나 카테고리를 직접 바꾸세요.'],
  ['저축한 돈을 꺼내 썼어요. 어떻게 넣나요?', '꺼낸 거래의 카테고리를 "저축 인출" 그룹의 해당 카테고리로 바꾸세요. 저축 합계에서만 빠지고 지출로는 잡히지 않습니다. 꺼낸 돈으로 결제한 내역은 따로 지출로 집계됩니다. 적금 통장과 입출금 통장을 모두 올렸다면 같은 인출이 두 줄이니 사용법의 저축 인출 주의를 확인하세요.'],
  ['일부만 환불받았어요', '원래 결제의 🏷 버튼을 눌러 거래 상세에서 [+ 환불 입력]에 돌려받은 금액을 넣으세요. 그만큼만 지출에서 빠집니다. 환불이 이미 엑셀로 올라와 있다면 두 번 잡히지 않게 그 거래를 지우고 입력하세요.'],
  ['일회성 지출로 표시하면 합계에서 빠지나요?', '아니요. 합계에는 들어갑니다. 평균·추이·전월 비교의 "정상 기준선"에서만 빠집니다.'],
  ['카테고리가 비어 있는 거래는?', '결제수단 매핑 → 분류 규칙(위쪽 규칙 우선) → "기타" 순서로 정해집니다. 업로드와 직접 입력이 같습니다.'],
  ['분류 규칙을 고쳤는데 기존 거래가 그대로예요', '규칙은 앞으로 들어올 거래부터 적용됩니다. 기존 거래는 분류 규칙 › "기존 거래에 적용"에서 체크한 거래만 골라 바꿉니다.'],
  ['음수 금액 거래는?', '카드 명세서처럼 양수가 지출인 내역에서는 같은 금액의 결제와 짝이 맞는 음수가 환불로 분류됩니다. 짝이 없는 음수는 원래 카테고리의 지출로 집계됩니다(저축 카테고리는 저축). 은행 입출금처럼 음수가 지출인 내역에서는 양수(입금)가 지출 카테고리여도 지출로 세지 않습니다.'],
  ['카테고리 이름 · 유형 · 순서를 바꾸면?', '모든 메뉴에 동일하게 반영됩니다.'],
  ['저장하지 않고 다른 메뉴로 이동하면?', '자동 저장되고 토스트로 알려줍니다.'],
  ['거래내역을 처음부터 다시 올리고 싶어요', '설정 › 거래내역 초기화로 거래만 지우고 다시 업로드하세요. 카테고리·결제수단 등은 유지됩니다. 되돌릴 수 없으니 먼저 백업 JSON을 받아 두세요.'],
  ['카드 소득공제 금액이 실제 연말정산과 다를 수 있나요?', '네. 앱은 올린 거래로 계산한 추정치입니다. 내역을 올리지 않은 카드·현금영수증, 간편결제의 실제 결제수단, 의료비 등 다른 공제와의 관계는 반영되지 않습니다. 정확한 금액은 국세청 연말정산 간소화 자료로 확인하세요.'],
  ['맞벌이면 누구 카드로 쓰는 게 유리한가요?', '정해진 답은 없습니다. 총급여가 적은 쪽은 공제 기준금액(총급여 25%)을 빨리 넘고, 세율이 높은 쪽은 같은 공제액으로 세금이 더 줄어듭니다. 카드 › 소득공제 › 맞벌이 비교에서 두 사람의 지금 사용액으로 경우별 절세액을 계산해 보세요.'],
  ['동기화를 켰는데 백업도 해야 하나요?', '네. 동기화는 기기끼리 같은 데이터를 맞추는 기능이고, 잘못 지우거나 덮어쓴 내용도 그대로 퍼집니다. 되돌릴 시점을 남기는 것은 백업 JSON입니다.']
]

// 백업·동기화 섹션의 검색용 본문 (아래 템플릿 내용과 같은 낱말)
const BACKUP_TEXT = '백업 JSON 파일 동기화 복원 가져오기 전체 데이터 백업 자동 저장 백업 자동화 폴더 알림 브라우저 저장소 사이트 데이터 삭제 시크릿 PC 교체 거래내역 초기화 기기 동기화 접속ID 접속키 QR 참여 링크 공유 진행률 남은 시간 진단 저장 공간 미저장 변경'

// ── 검색 ──
const query = ref('')
const tokens = computed(() => query.value.trim().toLowerCase().split(/\s+/).filter(Boolean))
const searching = computed(() => tokens.value.length > 0)
const matches = (text: string) => {
  const t = text.toLowerCase()
  return tokens.value.every(k => t.includes(k))
}
const stepText = (s: Step) => [s.title, s.path, s.lead, ...s.points, s.tip ?? ''].join(' ')

const shownGroups = computed(() => searching.value
  ? numbered.map(g => ({ ...g, steps: g.steps.filter(s => matches(stepText(s))) })).filter(g => g.steps.length > 0)
  : numbered)
const shownFaqs = computed(() => searching.value ? faqs.filter(f => matches(f.join(' '))) : faqs)
const showBackup = computed(() => !searching.value || matches(BACKUP_TEXT))
const resultCount = computed(() =>
  shownGroups.value.reduce((n, g) => n + g.steps.length, 0) + shownFaqs.value.length + (searching.value && showBackup.value ? 1 : 0))

/** 검색어 강조용 조각 */
function parts(text: string): Array<{ t: string; m: boolean }> {
  if (!searching.value) return [{ t: text, m: false }]
  // split에 캡처 그룹을 쓰면 홀수 번째 조각이 일치한 부분이다
  const re = new RegExp(`(${tokens.value.map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'i')
  return text.split(re).map((t, i) => ({ t, m: i % 2 === 1 })).filter(p => p.t)
}

/** "라벨: 설명" 형태의 항목은 라벨을 굵게 */
function splitPoint(p: string): { label: string; body: string } {
  const m = /^([^:]{1,24}):\s+(.+)$/.exec(p)
  return m ? { label: m[1]!, body: m[2]! } : { label: '', body: p }
}

// ── 단계별 펼치기 (항목이 많은 단계는 3개만 먼저 보인다) ──
const PREVIEW = 3
const open = ref(new Set<string>())
function toggle(id: string) {
  const s = new Set(open.value)
  if (s.has(id)) s.delete(id); else s.add(id)
  open.value = s
}
const visiblePoints = (s: Step) => (searching.value || open.value.has(s.id) ? s.points : s.points.slice(0, PREVIEW))

// ── 이동 · 목차 현재 위치 ──
function goTo(id: string) {
  if (searching.value) query.value = ''
  nextTick(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
}

// 화면 위 25% 선을 지난 마지막 섹션이 현재 위치다. 요소는 매번 조회한다(검색·재렌더로 바뀌어도 그대로 동작).
const active = ref('overview')
let raf = 0
function updateActive() {
  raf = 0
  const line = window.innerHeight * 0.25
  let cur = ''
  for (const el of document.querySelectorAll<HTMLElement>('[data-spy]')) {
    if (el.getBoundingClientRect().top <= line) cur = el.id
    else break
  }
  active.value = cur || document.querySelector<HTMLElement>('[data-spy]')?.id || 'overview'
}
const onScroll = () => { if (!raf) raf = requestAnimationFrame(updateActive) }
onMounted(() => {
  window.addEventListener('scroll', onScroll, { passive: true, capture: true })
  updateActive()
})
watch(searching, () => nextTick(updateActive))
onBeforeUnmount(() => {
  window.removeEventListener('scroll', onScroll, { capture: true })
  if (raf) cancelAnimationFrame(raf)
})

const groupOfActive = computed(() => numbered.find(g => g.steps.some(s => s.id === active.value))?.id)
</script>

<template>
  <div class="page-shell section-gap">
    <!-- 헤더 + 검색 -->
    <div class="flex flex-wrap items-end justify-between gap-3">
      <div class="min-w-0">
        <h1 class="text-2xl font-bold text-slate-900">사용법</h1>
        <p class="text-sm text-slate-500 mt-0.5">처음이라면 "시작 방법"부터 따라가세요. 데이터는 이 브라우저에 저장되고, 기기 동기화를 켠 경우에만 암호화된 사본이 서버에 올라갑니다.</p>
      </div>
      <label class="relative w-full sm:w-80">
        <span class="sr-only">사용법 검색</span>
        <svg class="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
        <input v-model="query" type="search" class="x-input !pl-9" placeholder="검색 — 예: 환불, 규칙, 백업" @keydown.esc="query = ''" />
      </label>
    </div>

    <div class="guide-layout">
      <!-- 목차 (데스크톱 고정) -->
      <nav class="hidden lg:block" aria-label="사용법 목차">
        <div class="sticky top-14 max-h-[calc(100vh-4.5rem)] overflow-y-auto pr-1 text-sm">
          <a href="#overview" :class="['toc-link font-semibold', active === 'overview' && 'on']" @click.prevent="goTo('overview')">시작 방법</a>
          <div v-for="g in numbered" :key="g.id" class="mt-3">
            <a :href="`#group-${g.id}`" :class="['toc-group', groupOfActive === g.id && 'on']" @click.prevent="goTo(`group-${g.id}`)">{{ g.title }}</a>
            <a v-for="s in g.steps" :key="s.id" :href="`#${s.id}`" :class="['toc-link', active === s.id && 'on']" @click.prevent="goTo(s.id)">
              <span class="toc-no">{{ s.no }}</span>{{ s.title.split(' (')[0] }}
            </a>
          </div>
          <div class="mt-3 border-t border-slate-200 pt-3">
            <a href="#backup" :class="['toc-link font-semibold !text-emerald-700', active === 'backup' && 'on-green']" @click.prevent="goTo('backup')">★ 백업 · 동기화</a>
            <a href="#faq" :class="['toc-link font-semibold', active === 'faq' && 'on']" @click.prevent="goTo('faq')">자주 묻는 질문</a>
          </div>
        </div>
      </nav>

      <div class="min-w-0 section-gap">
        <!-- 목차 (모바일 가로) -->
        <nav class="lg:hidden -mx-1 flex gap-1.5 overflow-x-auto pb-1 px-1" aria-label="사용법 목차">
          <button type="button" class="x-chip shrink-0" @click="goTo('overview')">시작 방법</button>
          <button v-for="g in numbered" :key="g.id" type="button" class="x-chip shrink-0" @click="goTo(`group-${g.id}`)">{{ g.title }}</button>
          <button type="button" class="x-chip shrink-0 !bg-emerald-50 !text-emerald-700" @click="goTo('backup')">★ 백업</button>
          <button type="button" class="x-chip shrink-0" @click="goTo('faq')">질문</button>
        </nav>

        <!-- 검색 결과 요약 -->
        <div v-if="searching" class="flex items-center justify-between rounded-xl bg-brand-50 border border-brand-200 px-4 py-2.5 text-sm text-brand-900">
          <span>"<b>{{ query.trim() }}</b>" 검색 결과 {{ resultCount }}개</span>
          <button type="button" class="x-btn-sm" @click="query = ''">검색 지우기</button>
        </div>
        <div v-if="searching && resultCount === 0" class="card x-empty">
          맞는 내용이 없습니다. 다른 낱말로 찾아보세요.
        </div>

        <!-- ═══ 시작 방법 ═══ -->
        <template v-if="!searching">
          <section id="overview" data-spy class="card scroll-mt-14">
            <h3 class="text-lg font-bold text-slate-900">시작 방법</h3>
            <p class="text-sm text-slate-500 mt-0.5">준비 → 거래 넣기(엑셀 또는 직접 입력) → 확인하고 저장. 카드를 누르면 자세한 설명으로 이동합니다.</p>

            <div class="start-flow mt-4">
              <!-- 준비 -->
              <div class="flex flex-col gap-2">
                <div class="flow-cap">준비 · 처음 한 번</div>
                <button type="button" class="sum-card" @click="goTo('family')">
                  <div class="shot space-y-1">
                    <div class="shot-row">☑ 😀 견우 <span class="ml-auto px-1 rounded bg-brand-600 text-white text-[8px] font-bold">주</span></div>
                    <div class="shot-row">☑ 😊 직녀</div>
                    <div class="shot-row text-slate-400">☐ 🧒 아이</div>
                  </div>
                  <div class="sum-title"><span class="no">{{ noOf('family') }}</span>가족 선택</div>
                  <div class="sum-short">체크한 가족만 합산돼요</div>
                </button>
                <button type="button" class="sum-card" @click="goTo('taxonomy')">
                  <div class="shot space-y-1">
                    <div class="shot-row"><span class="w-10">식비</span><span class="shot-pill bg-rose-50 text-rose-600">지출</span><span class="ml-auto">☐ 고정</span></div>
                    <div class="shot-row"><span class="w-10">관리비</span><span class="shot-pill bg-rose-50 text-rose-600">지출</span><span class="ml-auto">☑ 고정</span></div>
                    <div class="shot-row"><span class="w-10">급여</span><span class="shot-pill bg-blue-50 text-blue-600">수입</span></div>
                  </div>
                  <div class="sum-title"><span class="no">{{ noOf('taxonomy') }}</span>분류 정하기</div>
                  <div class="sum-short">카테고리 유형 · 고정비 · 결제수단 매핑</div>
                </button>
              </div>

              <div class="flow-arrow" aria-hidden="true">→</div>

              <!-- 거래 넣기: 두 갈래 -->
              <div class="flex flex-col gap-2">
                <div class="flow-cap">거래 넣기 · 둘 중 편한 쪽</div>
                <button type="button" class="sum-card" @click="goTo('upload')">
                  <div class="shot h-full flex flex-col items-center justify-center gap-1.5 !border-dashed !border-slate-300 !bg-white">
                    <div class="flex items-center gap-1 text-slate-700"><span class="w-4 h-5 rounded-sm bg-emerald-600 text-white text-[8px] font-bold grid place-items-center">X</span>가계부.xlsx</div>
                    <div class="text-slate-400">↓</div>
                    <div class="text-emerald-700 font-semibold">128건 자동 분류 ✓</div>
                  </div>
                  <div class="sum-title"><span class="no">{{ noOf('upload') }}</span>엑셀로 시작</div>
                  <div class="sum-short">올리면 자동으로 분류돼요 · 뱅크샐러드 그대로</div>
                </button>
                <div class="or-line"><span>또는</span></div>
                <button type="button" class="sum-card" @click="goTo('manual')">
                  <div class="shot space-y-1">
                    <div class="flex items-center justify-between"><b class="text-slate-700">새 거래 추가</b><span class="px-1.5 rounded bg-white border border-slate-200">× 닫기</span></div>
                    <div class="shot-row"><span class="text-slate-400">10-24</span><span>점심</span><span class="shot-pill bg-rose-50 text-rose-600">식비</span><span class="ml-auto">12,000</span></div>
                    <div class="flex justify-end"><span class="px-1.5 py-0.5 rounded bg-brand-600 text-white font-semibold">추가</span></div>
                  </div>
                  <div class="sum-title"><span class="no">{{ noOf('manual') }}</span>직접 입력으로 시작</div>
                  <div class="sum-short">엑셀 없이 한 건씩 · [+ 추가]</div>
                </button>
              </div>

              <div class="flow-arrow" aria-hidden="true">→</div>

              <!-- 확인 · 저장 -->
              <div class="flex flex-col gap-2">
                <div class="flow-cap">확인 · 매번</div>
                <button type="button" class="sum-card sum-card-key" @click="goTo('transactions')">
                  <div class="shot space-y-1">
                    <div class="flex items-center justify-between"><span class="text-rose-600 font-bold">● 미저장</span><span class="px-1.5 py-0.5 rounded bg-brand-600 text-white font-semibold">저장</span></div>
                    <div class="shot-row"><span>이마트</span><span class="ml-auto shot-pill bg-rose-50 text-rose-700">마트 ▾</span><span class="w-12 text-right text-rose-600">-52,300</span></div>
                    <div class="shot-row"><span>쿠팡</span><span class="ml-auto shot-pill bg-brand-50 text-brand-700 ring-1 ring-brand-400">쇼핑 ▾</span><span class="w-12 text-right text-rose-600">-18,900</span></div>
                  </div>
                  <div class="sum-title"><span class="no">{{ noOf('transactions') }}</span>확인하고 저장</div>
                  <div class="sum-short">틀린 분류를 고치고 [저장]</div>
                </button>
                <button type="button" class="sum-card !py-2.5 !border-emerald-500 !bg-emerald-50" @click="goTo('backup')">
                  <div class="text-sm font-bold text-emerald-800">★ 그다음 백업</div>
                  <div class="text-xs text-emerald-700 mt-0.5">사이드바 하단 녹색 버튼 → JSON 보관</div>
                </button>
              </div>
            </div>
          </section>

          <!-- 매달 루틴 -->
          <section class="card">
            <h3 class="font-semibold text-slate-900">매달 한 번 챙기기</h3>
            <div class="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
              <button type="button" class="sum-card" @click="goTo('data-check')">
                <div class="shot h-full flex flex-col justify-between">
                  <div class="shot-row"><span>입금 내역 ×12</span><span class="text-slate-400">→</span><span class="shot-pill bg-blue-50 text-blue-600">급여?</span><span class="ml-auto px-1.5 rounded bg-brand-600 text-white font-semibold">적용</span></div>
                  <div class="flex items-end gap-1 h-10 px-1">
                    <span class="flex-1 bg-slate-300 rounded-t" style="height: 80%" />
                    <span class="flex-1 bg-slate-300 rounded-t" style="height: 90%" />
                    <span class="flex-1 bg-slate-300 rounded-t" style="height: 75%" />
                    <span class="flex-1 bg-amber-400 rounded-t relative" style="height: 25%"><span class="absolute -top-3.5 left-1/2 -translate-x-1/2 text-amber-700 font-bold whitespace-nowrap">공백?</span></span>
                    <span class="flex-1 bg-slate-300 rounded-t" style="height: 85%" />
                  </div>
                </div>
                <div class="sum-title">데이터 점검</div>
                <div class="sum-short">이체 · 급여 · 빠진 달 찾기</div>
              </button>
              <button type="button" class="sum-card" @click="goTo('report')">
                <div class="shot space-y-1.5">
                  <div class="grid grid-cols-3 gap-1 text-center">
                    <div class="rounded bg-white border border-slate-200 py-1"><div class="text-slate-400">수입</div><div class="font-bold text-blue-600">+3%</div></div>
                    <div class="rounded bg-white border border-slate-200 py-1"><div class="text-slate-400">지출</div><div class="font-bold text-emerald-600">−8%</div></div>
                    <div class="rounded bg-white border border-slate-200 py-1"><div class="text-slate-400">저축률</div><div class="font-bold text-slate-800">32%</div></div>
                  </div>
                  <div class="space-y-0.5">
                    <div class="flex items-center gap-1"><span class="w-7">식비</span><span class="h-1.5 rounded bg-brand-500" style="width: 60%" /></div>
                    <div class="flex items-center gap-1"><span class="w-7">쇼핑</span><span class="h-1.5 rounded bg-brand-300" style="width: 35%" /></div>
                  </div>
                </div>
                <div class="sum-title">월 리포트</div>
                <div class="sum-short">지난달과 비교하고 마감</div>
              </button>
              <button type="button" class="sum-card" @click="goTo('spending-goals')">
                <div class="shot h-full flex flex-col justify-center gap-1.5">
                  <div class="flex justify-between"><span class="text-slate-700 font-semibold">이번 달 목표</span><span class="text-slate-500">68%</span></div>
                  <div class="relative h-2.5 rounded-full bg-slate-200">
                    <span class="absolute inset-y-0 left-0 rounded-full bg-brand-500" style="width: 68%" />
                    <span class="absolute -top-1 -bottom-1 w-0.5 bg-slate-700" style="left: 60%" title="오늘 페이스" />
                  </div>
                  <div class="text-slate-500">남은 기간 하루 <b class="text-slate-800">2.1만원</b></div>
                </div>
                <div class="sum-title">지출 목표</div>
                <div class="sum-short">예산 대비 얼마 썼나</div>
              </button>
            </div>
          </section>
        </template>

        <!-- ═══ 단계별 설명 ═══ -->
        <template v-for="g in shownGroups" :key="g.id">
          <div :id="`group-${g.id}`" class="pt-3 scroll-mt-14">
            <h3 class="text-lg font-bold text-slate-900">{{ g.title }}</h3>
            <p class="text-sm text-slate-500 mt-0.5">{{ g.desc }}</p>
          </div>

          <section v-for="s in g.steps" :id="s.id" :key="s.id" data-spy class="card scroll-mt-14">
            <div :class="['grid gap-5 items-start', ['family', 'taxonomy', 'manual', 'transactions'].includes(s.id) ? 'xl:grid-cols-[1fr_20rem]' : '']">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span :class="['step-no', s.alt && 'step-no-alt']">{{ s.no }}</span>
                  <h4 class="font-bold text-slate-900 text-lg">
                    <template v-for="(p, i) in parts(s.title)" :key="i"><mark v-if="p.m">{{ p.t }}</mark><template v-else>{{ p.t }}</template></template>
                  </h4>
                  <NuxtLink :to="s.to" class="ml-auto x-btn-sm !text-brand-700">바로가기 →</NuxtLink>
                </div>
                <div class="mt-1.5"><span class="path-chip">📍 {{ s.path }}</span></div>
                <p class="text-[15px] text-slate-700 mt-2.5 leading-relaxed">
                  <template v-for="(p, i) in parts(s.lead)" :key="i"><mark v-if="p.m">{{ p.t }}</mark><template v-else>{{ p.t }}</template></template>
                </p>
                <ul class="point-list">
                  <li v-for="pt in visiblePoints(s)" :key="pt">
                    <b v-if="splitPoint(pt).label" class="text-slate-800">
                      <template v-for="(p, i) in parts(splitPoint(pt).label)" :key="i"><mark v-if="p.m">{{ p.t }}</mark><template v-else>{{ p.t }}</template></template>
                    </b>
                    <template v-for="(p, i) in parts(splitPoint(pt).body)" :key="i"><mark v-if="p.m">{{ p.t }}</mark><template v-else>{{ p.t }}</template></template>
                  </li>
                </ul>
                <button v-if="!searching && s.points.length > PREVIEW" type="button" class="mt-1.5 text-sm font-semibold text-brand-600 hover:text-brand-700" :aria-expanded="open.has(s.id)" @click="toggle(s.id)">
                  {{ open.has(s.id) ? '접기 ▴' : `자세히 ${s.points.length - PREVIEW}개 더 ▾` }}
                </button>
                <div v-if="s.tip" class="mt-3 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-[13px] text-amber-900">
                  💡 <template v-for="(p, i) in parts(s.tip)" :key="i"><mark v-if="p.m">{{ p.t }}</mark><template v-else>{{ p.t }}</template></template>
                </div>
              </div>

              <!-- 화면 예시 (일부 단계만) -->
              <div v-if="['family', 'taxonomy', 'manual', 'transactions'].includes(s.id)" class="rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11.5px] text-slate-500 overflow-x-auto min-w-0">
                <div class="text-[10px] font-bold uppercase tracking-wide text-slate-400 mb-2">화면 예시</div>
                <template v-if="s.id === 'family'">
                  <div class="flex justify-between mb-2"><b class="text-slate-800">FAMILY · 견우와 직녀 ✎</b><span>전체 · 관리</span></div>
                  <div class="rounded-md border border-slate-200 bg-white px-2 py-1.5 mb-1 text-slate-800">☑ 😀 견우 <span class="ml-1 px-1.5 rounded bg-brand-600 text-white text-[9px] font-bold">주</span></div>
                  <div class="rounded-md border border-slate-200 bg-white px-2 py-1.5 mb-1 text-slate-800">☑ 😊 직녀 <span class="float-right">배우자</span></div>
                  <div class="rounded-md border border-dashed border-slate-300 px-2 py-1.5 text-center">+ 가족 추가</div>
                  <p class="mt-2">체크 = 합산 포함 · 이름 클릭 = 주 멤버 지정</p>
                </template>
                <template v-else-if="s.id === 'taxonomy'">
                  <table class="w-full bg-white border border-slate-200 rounded-md overflow-hidden">
                    <thead class="bg-slate-50"><tr><th class="text-left p-1.5">카테고리</th><th class="text-left p-1.5">유형</th><th class="p-1.5">고정비</th><th class="p-1.5">지출제외</th></tr></thead>
                    <tbody class="text-slate-800">
                      <tr class="border-t"><td class="p-1.5">식비</td><td class="p-1.5">지출</td><td class="text-center">☐</td><td class="text-center">☐</td></tr>
                      <tr class="border-t"><td class="p-1.5">관리비</td><td class="p-1.5">지출</td><td class="text-center">☑</td><td class="text-center">☐</td></tr>
                      <tr class="border-t"><td class="p-1.5">급여</td><td class="p-1.5">수입</td><td class="text-center">☐</td><td class="text-center">☐</td></tr>
                      <tr class="border-t"><td class="p-1.5">정기적금</td><td class="p-1.5">저축</td><td class="text-center">☐</td><td class="text-center">☐</td></tr>
                      <tr class="border-t"><td class="p-1.5">계좌이체</td><td class="p-1.5">이체</td><td class="text-center">☐</td><td class="text-center">☑</td></tr>
                      <tr class="border-t"><td class="p-1.5">환불</td><td class="p-1.5">지출</td><td class="text-center">☐</td><td class="text-center">☑</td></tr>
                    </tbody>
                  </table>
                  <p class="mt-2">고정비 / 지출제외는 충전을 뺀 모든 유형에서 지정합니다. 이체와 환불은 지출제외가 기본으로 켜져 있습니다.</p>
                </template>
                <template v-else-if="s.id === 'manual'">
                  <div class="flex justify-between items-center mb-2">
                    <b class="text-slate-800">거래 내역</b>
                    <span class="px-2 py-0.5 rounded-md border border-brand-300 bg-brand-50 text-brand-700 font-semibold">+ 추가</span>
                  </div>
                  <div class="rounded-md border border-brand-200 bg-white p-2 space-y-1.5">
                    <div class="font-semibold text-slate-700">새 거래 추가</div>
                    <div class="grid grid-cols-3 gap-1">
                      <span class="rounded border border-slate-200 px-1.5 py-1 text-slate-800">2026-10-24</span>
                      <span class="rounded border border-slate-200 px-1.5 py-1 text-slate-800">점심</span>
                      <span class="rounded border border-slate-200 px-1.5 py-1 text-right text-slate-800">12,000</span>
                      <span class="rounded border border-slate-200 px-1.5 py-1 text-slate-800">식비 ▾</span>
                      <span class="rounded border border-slate-200 px-1.5 py-1 text-slate-800">삼성카드 ▾</span>
                      <span class="rounded border border-slate-200 px-1.5 py-1 text-slate-800">변동비 ▾</span>
                    </div>
                    <div class="flex justify-end gap-1"><span class="px-2 py-0.5 rounded bg-brand-600 text-white font-semibold">추가</span><span class="px-2 py-0.5 rounded border border-slate-200">취소</span></div>
                  </div>
                  <p class="mt-2">추가 → 표에 바로 반영 · [저장]으로 보관</p>
                </template>
                <template v-else>
                  <div class="flex justify-between items-center mb-2">
                    <b class="text-rose-600">● 미저장 변경</b>
                    <span class="px-2.5 py-1 rounded-md bg-brand-600 text-white font-semibold">저장</span>
                  </div>
                  <div class="flex flex-wrap gap-1 mb-2">
                    <span class="px-1.5 rounded-full bg-blue-50 border border-blue-100 text-blue-900">급여</span>
                    <span class="px-1.5 rounded-full bg-rose-50 border border-rose-100 text-rose-900">식비</span>
                    <span class="px-1.5 rounded-full bg-teal-50 border border-teal-100 text-teal-900">적금</span>
                    <span class="px-1.5 rounded-full bg-slate-100 border border-slate-200 text-slate-600">내계좌이체</span>
                  </div>
                  <table class="w-full bg-white border border-slate-200 rounded-md overflow-hidden text-slate-800">
                    <thead class="bg-slate-50 text-slate-500"><tr><th class="text-left p-1.5">날짜</th><th class="text-left p-1.5">내용</th><th class="text-left p-1.5">카테고리</th><th class="text-right p-1.5">금액</th></tr></thead>
                    <tbody>
                      <tr class="border-t"><td class="p-1.5">10-03</td><td class="p-1.5">이마트 🏷</td><td class="p-1.5">마트 ▾</td><td class="p-1.5 text-right text-rose-600">-52,300</td></tr>
                      <tr class="border-t"><td class="p-1.5">10-02</td><td class="p-1.5">하이마트 <span class="text-amber-700 bg-amber-50 rounded px-1 text-[9px] font-bold">일회성</span></td><td class="p-1.5">가전 ▾</td><td class="p-1.5 text-right text-rose-600">-890,000</td></tr>
                      <tr class="border-t"><td class="p-1.5">10-02</td><td class="p-1.5">쿠팡 <span class="text-amber-600 border border-amber-400 rounded px-1 text-[9px]">환불</span></td><td class="p-1.5">환불 ▾</td><td class="p-1.5 text-right text-blue-600 line-through">+18,900</td></tr>
                    </tbody>
                  </table>
                  <p class="mt-2">칩 색 = 수입 · 지출 · 저축 · 이체 · 셀 클릭으로 카테고리 변경</p>
                </template>
              </div>
            </div>
          </section>
        </template>

        <!-- ═══ 백업 · 동기화 ═══ -->
        <section v-if="showBackup" id="backup" data-spy class="scroll-mt-14 rounded-2xl border-2 border-emerald-500 bg-white p-4 sm:p-6 shadow-[0_0_0_4px_rgba(5,150,105,0.12)]">
          <div class="flex items-center gap-2">
            <span class="step-no !bg-emerald-600">★</span>
            <h3 class="font-bold text-slate-900 text-xl">백업 · 동기화 — 가장 중요</h3>
          </div>
          <div class="mt-3 rounded-lg bg-emerald-600 text-white font-bold px-4 py-3">
            📦 언제든 되돌릴 수 있는 내 데이터의 사본은 "백업 JSON 파일"입니다. 동기화를 켜도 백업은 따로 해 두세요.
          </div>

          <!-- 박스 3개 + 화살표 라벨은 박스 사이 별도 칸에 둔다 (겹침 없음). 좁은 화면에서는 세로 배치 -->
          <div class="mt-4 grid grid-cols-1 md:grid-cols-[1fr_auto_1fr_auto_1.2fr] items-stretch gap-2">
            <div class="rounded-xl border border-slate-200 bg-white p-3">
              <div class="text-sm font-bold text-slate-900">화면 (메모리)</div>
              <div class="text-xs text-slate-500 mt-1">편집 중인 거래</div>
              <div class="text-xs text-rose-600 mt-0.5">● 미저장 변경</div>
            </div>
            <div class="flow-link"><span class="flow-arrow">→</span><span class="flow-label">[저장] 또는<br class="hidden md:inline" /> 메뉴 이동</span></div>
            <div class="rounded-xl border border-slate-200 bg-white p-3">
              <div class="text-sm font-bold text-slate-900">브라우저 저장소</div>
              <div class="text-xs text-slate-500 mt-1">이 PC · 이 브라우저에 저장</div>
              <div class="text-xs text-slate-500 mt-0.5">가족별 독립 저장</div>
            </div>
            <div class="flow-link"><span class="flow-arrow !text-emerald-600">→</span><span class="flow-label text-emerald-700 font-semibold">전체 데이터<br class="hidden md:inline" /> 백업</span></div>
            <div class="rounded-xl border-[3px] border-emerald-600 bg-emerald-50 p-3">
              <div class="text-base font-bold text-emerald-700">★ 백업 JSON 파일</div>
              <div class="text-xs text-slate-600 mt-1 break-all">expense-backup-날짜.json</div>
              <div class="text-xs text-slate-600 mt-0.5">PC · 클라우드 · USB 2곳 이상 보관</div>
            </div>
          </div>
          <div class="mt-2 rounded-lg border border-dashed border-emerald-500 px-3 py-2 text-xs text-emerald-800">
            ↩ 복원: <b>설정 › 백업·복원 › 가져오기</b>로 JSON을 다시 불러오면 브라우저 저장소가 복구됩니다.
          </div>

          <div class="mt-4 grid gap-3 md:grid-cols-2">
            <ul class="text-sm text-slate-700 divide-y divide-dashed divide-slate-200">
              <li class="py-1.5">✅ <b>언제</b> — 엑셀 업로드 직후, 대량 편집 후, 최소 월 1회</li>
              <li class="py-1.5">✅ <b>어디에</b> — 다운로드된 JSON을 PC 외 클라우드/USB에도 복사</li>
              <li class="py-1.5">✅ <b>복원</b> — 설정 › 백업·복원에서 JSON 선택 → 덮어쓰기 등 전략 선택, 완료 후 자동 새로고침</li>
              <li class="py-1.5">✅ <b>자동 저장</b> — 다른 메뉴로 이동하면 미저장 변경이 저장됩니다.</li>
              <li class="py-1.5">✅ <b>백업 자동화</b> — 설정 › 백업 자동화에서 "며칠 이상 백업이 없으면 알림"을 정하고, Chrome·Edge에서는 폴더를 연결해 자동으로 백업할 수 있습니다.</li>
              <li class="py-1.5">🗑 <b>거래내역 초기화</b> — 설정 아래쪽에서 저장된 거래내역만 모두 지웁니다(카테고리·결제수단 등은 유지). 되돌릴 수 없으니 먼저 백업하세요.</li>
              <li class="py-1.5 text-rose-700">⛔ 브라우저 사이트 데이터 삭제 · 시크릿 모드 · PC 교체 시 JSON(또는 동기화)이 없으면 복구할 수 없습니다.</li>
            </ul>

            <!-- 기기 동기화 -->
            <div class="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div class="font-semibold text-slate-900">🔄 기기 동기화 <span class="text-xs font-medium text-slate-400">· 설정 › 기기 동기화</span></div>
              <p class="text-sm text-slate-600 mt-1">PC·휴대폰, 가족 기기가 같은 가계부를 씁니다. 회원가입 없이 접속ID와 접속키로 연결하며, 서버에는 이 기기에서 암호화한 데이터만 저장됩니다.</p>
              <ul class="mt-2 space-y-1 text-sm text-slate-600 list-disc list-inside">
                <li><b>이 기기에서 시작</b>: 새 공간을 만들고 접속ID·접속키(또는 접속 QR)를 받습니다. 접속 정보는 60초 뒤 자동으로 가려집니다. 휴대폰에서는 [공유]로 접속ID와 접속키를 따로 보낼 수 있습니다.</li>
                <li><b>다른 기기의 공간에 참여</b>: 접속ID·접속키를 입력하거나 참여 링크를 붙여 넣습니다.</li>
                <li><b>[동기화]</b> 버튼 하나로 받기 → 반영 → 보내기를 모두 합니다. 오래 걸리면 진행률과 남은 시간이 표시됩니다.</li>
                <li><b>저장하지 않은 편집</b>: 거래내역에 미저장 변경이 있으면 다른 기기의 거래 변경을 받는 것을 미룹니다. [저장]한 뒤 다시 동기화하세요.</li>
                <li><b>동기화가 안 될 때</b>: 화면 맨 위에 이유와 함께 경고가 뜹니다. [전체 데이터 백업]으로 이 기기의 데이터를 먼저 파일로 남겨 두세요.</li>
                <li><b>저장소 · 동기화 진단</b>: 설정 아래쪽에서 저장 위치와 사용량, 보내지 못한 변경, 최근 오류를 확인하고 [지금 동기화]나 진단 정보 복사를 할 수 있습니다.</li>
              </ul>
              <div class="mt-3 rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-[13px] text-rose-800">
                접속키를 잃으면 서버 데이터는 누구도 되살릴 수 없습니다. 접속키는 안전한 곳에 따로 보관하세요.
              </div>
            </div>
          </div>
          <NuxtLink to="/settings" class="inline-flex items-center gap-1 mt-3 text-sm font-semibold text-emerald-700 hover:text-emerald-800">설정 › 백업·복원 · 동기화 바로가기 →</NuxtLink>
        </section>

        <!-- ═══ 자주 묻는 질문 ═══ -->
        <section v-if="shownFaqs.length > 0" id="faq" data-spy class="card scroll-mt-14">
          <h3 class="text-lg font-bold text-slate-900">자주 묻는 질문</h3>
          <div class="mt-2 divide-y divide-slate-100">
            <details v-for="f in shownFaqs" :key="f[0]" class="faq" :open="searching">
              <summary>
                <template v-for="(p, i) in parts(f[0])" :key="i"><mark v-if="p.m">{{ p.t }}</mark><template v-else>{{ p.t }}</template></template>
              </summary>
              <p class="pb-3 pl-6 text-sm text-slate-600 leading-relaxed">
                <template v-for="(p, i) in parts(f[1])" :key="i"><mark v-if="p.m">{{ p.t }}</mark><template v-else>{{ p.t }}</template></template>
              </p>
            </details>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 목차 + 본문 2단 (lg 이상) */
.guide-layout { display: block; }
@media (min-width: 1024px) {
  .guide-layout { display: grid; grid-template-columns: 13rem minmax(0, 1fr); gap: 1.75rem; align-items: start; }
  /* 목차 칸은 본문 높이만큼 늘어나야 안쪽 sticky 목차가 따라 내려온다 */
  .guide-layout > nav { align-self: stretch; }
}

/* 목차 */
.toc-group { display: block; padding: 0.25rem 0.625rem; font-size: 11px; font-weight: 800; letter-spacing: 0.03em; color: #94a3b8; }
.toc-group.on { color: #1e40af; }
.toc-link { display: flex; align-items: baseline; gap: 0.375rem; padding: 0.3rem 0.625rem; border-left: 2px solid transparent; color: #475569; line-height: 1.35; }
.toc-link:hover { color: #0f172a; background: #f1f5f9; }
.toc-link.on { border-left-color: #2563eb; background: #eff6ff; color: #1e3a8a; font-weight: 700; }
.toc-link.on-green { border-left-color: #059669; background: #ecfdf5; }
.toc-no { flex: none; min-width: 1.4rem; font-size: 11px; font-weight: 700; color: #94a3b8; font-variant-numeric: tabular-nums; }
.toc-link.on .toc-no { color: #2563eb; }

/* 시작 방법 흐름: 준비 → 거래 넣기(두 갈래) → 확인 */
.start-flow { display: grid; grid-template-columns: 1fr; gap: 0.75rem; }
@media (min-width: 900px) {
  .start-flow { grid-template-columns: 1fr auto 1fr auto 1fr; align-items: start; }
  .start-flow > .flow-arrow { align-self: center; }
}
.flow-cap { font-size: 11px; font-weight: 800; color: #64748b; letter-spacing: 0.02em; }
.or-line { display: flex; align-items: center; gap: 0.5rem; font-size: 11px; font-weight: 700; color: #94a3b8; }
.or-line::before, .or-line::after { content: ''; flex: 1; height: 1px; background: #e2e8f0; }

/* 흐름 화살표: 데스크톱은 가로(→), 좁은 화면은 세로 배치라 ↓ 방향으로 돌린다 */
.flow-arrow {
  display: grid;
  place-items: center;
  font-size: 18px;
  font-weight: 700;
  color: #94a3b8;
  line-height: 1;
}
.flow-link {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  padding: 2px 4px;
  text-align: center;
}
.flow-label { font-size: 11px; line-height: 1.3; color: #64748b; white-space: nowrap; }
@media (max-width: 899px) {
  .start-flow > .flow-arrow { transform: rotate(90deg); }
}
@media (max-width: 767px) {
  .flow-link .flow-arrow { transform: rotate(90deg); }
  .flow-label { white-space: normal; }
  .flow-link { flex-direction: row; gap: 8px; justify-content: center; }
}

/* 요약 카드 + 미니 화면 일러스트 */
.sum-card {
  display: block;
  width: 100%;
  text-align: left;
  border: 1px solid #e2e8f0;
  border-radius: 0.875rem;
  background: #fff;
  padding: 0.75rem;
  transition: border-color 0.15s, box-shadow 0.15s;
}
.sum-card:hover { border-color: #93c5fd; box-shadow: 0 4px 12px rgba(15, 23, 42, 0.06); }
.sum-card-key { border: 2px solid #2563eb; background: #f8fbff; }
.sum-title { display: flex; align-items: center; gap: 0.5rem; margin-top: 0.5rem; font-weight: 700; color: #0f172a; }
.sum-title .no { flex: none; min-width: 1.25rem; height: 1.25rem; padding: 0 0.3rem; border-radius: 999px; background: #2563eb; color: #fff; font-size: 11px; font-weight: 700; display: grid; place-items: center; }
.sum-short { margin-top: 0.125rem; font-size: 12px; color: #64748b; }
.shot {
  height: 6.5rem;
  overflow: hidden;
  border: 1px solid #e2e8f0;
  border-radius: 0.625rem;
  background: #f8fafc;
  padding: 0.5rem;
  font-size: 10px;
  line-height: 1.35;
  color: #475569;
}
.shot-row {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  border: 1px solid #e2e8f0;
  border-radius: 0.375rem;
  background: #fff;
  padding: 0.25rem 0.375rem;
  color: #1e293b;
  white-space: nowrap;
}
.shot-pill { padding: 0 0.3rem; border-radius: 0.25rem; font-weight: 600; }

/* 단계 카드 */
.step-no { flex: none; min-width: 1.75rem; height: 1.75rem; padding: 0 0.4rem; border-radius: 999px; background: #2563eb; color: #fff; display: grid; place-items: center; font-size: 13px; font-weight: 700; }
.step-no-alt { background: #fff; color: #1d4ed8; box-shadow: inset 0 0 0 2px #2563eb; }
.path-chip { display: inline-block; padding: 0.125rem 0.5rem; border-radius: 0.375rem; background: #f1f5f9; font-size: 12px; color: #64748b; }
.point-list { margin-top: 0.625rem; display: flex; flex-direction: column; gap: 0.375rem; font-size: 14px; color: #475569; line-height: 1.6; }
.point-list li { position: relative; padding-left: 1rem; }
.point-list li::before { content: ''; position: absolute; left: 0.2rem; top: 0.65em; width: 5px; height: 5px; border-radius: 999px; background: #93c5fd; }
.point-list b { margin-right: 0.25rem; }
.point-list b::after { content: ' ·'; color: #cbd5e1; font-weight: 400; }

/* 자주 묻는 질문 */
.faq summary { display: flex; gap: 0.5rem; padding: 0.75rem 0; cursor: pointer; list-style: none; font-size: 14px; font-weight: 600; color: #1e293b; }
.faq summary::-webkit-details-marker { display: none; }
.faq summary::before { content: 'Q'; flex: none; width: 1rem; color: #2563eb; font-weight: 800; }
.faq[open] summary { color: #1d4ed8; }

mark { background: #fef08a; color: inherit; border-radius: 2px; padding: 0 1px; }
</style>
