// 표 정렬 상태 — 열 머리글을 누르면 그 열로 정렬, 같은 열을 다시 누르면 방향을 뒤집는다.
// 정렬 규칙은 utils/tableSort.ts, 머리글 버튼은 components/SortTh.vue.
import { computed, ref, type Ref } from 'vue'
import { sortRows, defaultDir, type SortValue } from '~/utils/tableSort'
import type { SortDir } from '~/utils/txTable'

export interface TableSorter<K extends string = string> {
  key: Ref<K>
  dir: Ref<SortDir>
  toggle: (k: K) => void
  active: (k: K) => boolean
  /** 화살표: 정렬 중이 아니면 ↕ */
  mark: (k: K) => string
  /** 머리글 aria-sort 값 */
  aria: (k: K) => 'ascending' | 'descending' | 'none'
}

// 열 이름(K)은 cols의 키에서 추론한다 — initial.key는 그중 하나여야 한다
export function useTableSort<T, C extends Record<string, (r: T) => SortValue>, K extends Extract<keyof C, string> = Extract<keyof C, string>>(
  rows: () => readonly T[],
  cols: C,
  initial: { key: K; dir: SortDir },
  tie?: (a: T, b: T) => number
): TableSorter<K> & { sorted: Readonly<Ref<T[]>> } {
  const key = ref(initial.key) as Ref<K>
  const dir = ref<SortDir>(initial.dir)
  const sorted = computed(() => sortRows(rows(), cols[key.value]!, dir.value, tie))
  function toggle(k: K) {
    if (key.value === k) {
      dir.value = dir.value === 'asc' ? 'desc' : 'asc'
      return
    }
    key.value = k
    const sample = rows().map(cols[k]!).find((v) => v !== null && v !== undefined && v !== '')
    dir.value = defaultDir(sample)
  }
  return {
    key,
    dir,
    sorted,
    toggle,
    active: (k) => key.value === k,
    mark: (k) => (key.value !== k ? '↕' : dir.value === 'desc' ? '↓' : '↑'),
    aria: (k) => (key.value !== k ? 'none' : dir.value === 'asc' ? 'ascending' : 'descending')
  }
}
