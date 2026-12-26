// '사용내역 가져오기' 합계 항목(수입/지출 관리)의 묶음 키.
// 합계는 (연월 × 카테고리 × 올린 구성원)마다 한 건이다 — 구성원을 섞어 묶으면 합계 전체가 한 사람 것이 되어
// 사이드바에서 그 사람만 체크하거나 해제할 때 다른 사람 금액까지 함께 나오거나 사라진다.

const PREFIX = 'agg::'
const MEMBER_MARK = '::@'

/** kind: 카테고리의 기본 유형과 다른 묶음일 때만 넣는다 (예: 수입 카테고리의 음수 = '지출') */
export function aggSourceId(ym: string, category: string, kind: string | null, memberId: string | undefined): string {
  return `${PREFIX}${ym}::${category}${kind ? `::${kind}` : ''}${MEMBER_MARK}${memberId ?? ''}`
}

export function isAggSourceId(id: string | undefined): boolean {
  return !!id && id.startsWith(PREFIX)
}

/** 구성원을 나누지 않던 구버전 합계 키 — 새 합계와 함께 두면 같은 거래를 두 번 센다 */
export function isLegacyAggId(id: string | undefined): boolean {
  return isAggSourceId(id) && !id!.includes(MEMBER_MARK)
}
