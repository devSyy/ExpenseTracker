// 기간 비교(직전 기간 · 전년 동기)의 "같은 기간" 경계 계산 — 반응성에 의존하지 않는 순수 함수.
//
// 오늘이 속한 달·해는 아직 끝나지 않았다. 그 기간을 끝난 직전 기간 **전체**와 비교하면
// 매달 초에는 지출이 늘 크게 줄어든 것처럼 보인다 (예: 11/1~11/6 vs 10월 한 달).
// 그래서 현재 기간이 진행 중이면 비교 대상도 같은 날짜까지만 잘라 센다.

/** 비교 대상 기간에서 이 (월, 일)까지만 센다 */
export interface DayCutoff {
  month: number // 1..12
  day: number   // 1..31
}

/**
 * 선택한 기간(연, 월|null)이 오늘 기준으로 진행 중이면 오늘의 (월, 일)을, 이미 끝났거나 미래면 null을 돌려준다.
 *  - 연+월: 그 달이 이번 달일 때만
 *  - 연만: 그 해가 올해일 때만
 */
export function progressCutoff(year: number, month: number | null, today: Date): DayCutoff | null {
  if (year !== today.getFullYear()) return null
  const tm = today.getMonth() + 1
  if (month !== null && month !== tm) return null
  return { month: tm, day: today.getDate() }
}

/** 거래가 경계 안(그 월·일 이전)에 있는지. 경계가 없으면 항상 true */
export function withinCutoff(t: { month: number; date: Date }, c: DayCutoff | null): boolean {
  if (!c) return true
  if (t.month !== c.month) return t.month < c.month
  return t.date.getDate() <= c.day
}

/**
 * 연도를 바꾼 뒤에 쓸 월 — 새 연도에 거래가 없는 달이면 '전체'로 푼다.
 * 그대로 두면 월 선택지에는 없는 조건이 남아 칸은 비어 보이고 거래는 0건이 된다.
 */
export function monthForYear(month: 'all' | number, availableMonths: readonly number[]): 'all' | number {
  return month === 'all' || availableMonths.includes(month) ? month : 'all'
}

/** 잘라 센 기간을 라벨에 덧붙이는 문구 — 월 단위 "1~6일", 연 단위 "~11/6" */
export function cutoffSuffix(c: DayCutoff | null, unit: 'month' | 'year'): string {
  if (!c) return ''
  return unit === 'month' ? ` 1~${c.day}일` : ` ~${c.month}/${c.day}`
}
