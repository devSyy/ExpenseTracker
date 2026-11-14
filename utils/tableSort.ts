// 표 정렬 — 순수 함수. 화면은 composables/useTableSort.ts + components/SortTh.vue로 쓴다.
//  - 숫자는 크기, 문자열은 한국어 사전순(숫자 포함 자연 정렬: '카드2' < '카드10')
//  - 값이 없는 행(null/undefined/빈 문자열/NaN)은 방향과 관계없이 **항상 맨 아래**
//  - 같은 값이면 tie(보조 정렬) → 그래도 같으면 원래 순서 유지(안정 정렬)

import type { SortDir } from './txTable' // 같은 정의를 거래표가 이미 export — 자동 import 이름 겹침을 피해 재사용
export type SortValue = string | number | null | undefined

const collator = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' })

function isEmpty(v: SortValue): boolean {
  return v === null || v === undefined || v === '' || (typeof v === 'number' && Number.isNaN(v))
}

/** 오름차순 비교 (빈 값 처리는 sortRows에서) */
export function compareValues(a: SortValue, b: SortValue): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return collator.compare(String(a), String(b))
}

export function sortRows<T>(
  rows: readonly T[],
  get: (r: T) => SortValue,
  dir: SortDir,
  tie?: (a: T, b: T) => number
): T[] {
  const sign = dir === 'asc' ? 1 : -1
  return rows
    .map((r, i) => ({ r, i, v: get(r) }))
    .sort((x, y) => {
      const ex = isEmpty(x.v), ey = isEmpty(y.v)
      if (ex !== ey) return ex ? 1 : -1
      const c = ex ? 0 : compareValues(x.v, y.v) * sign
      if (c !== 0) return c
      const t = tie ? tie(x.r, y.r) : 0
      return t !== 0 ? t : x.i - y.i
    })
    .map((x) => x.r)
}

/** 처음 누른 열의 기본 방향 — 숫자(금액·건수·날짜)는 큰 것부터, 글자는 가나다순 */
export function defaultDir(sample: SortValue): SortDir {
  return typeof sample === 'number' ? 'desc' : 'asc'
}
