import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sortRows, defaultDir } from '../utils/tableSort.ts'

const rows = [
  { n: '카드10', a: 300 },
  { n: '카드2', a: 100 },
  { n: '가나', a: null as number | null },
  { n: '', a: 200 },
  { n: '나다', a: 100 }
]

test('sortRows: 숫자 크기순, 빈 값은 방향과 관계없이 맨 아래', () => {
  assert.deepEqual(sortRows(rows, (r) => r.a, 'desc').map((r) => r.a), [300, 200, 100, 100, null])
  assert.deepEqual(sortRows(rows, (r) => r.a, 'asc').map((r) => r.a), [100, 100, 200, 300, null])
})

test('sortRows: 한국어 자연 정렬(카드2 < 카드10), 빈 문자열 맨 아래', () => {
  assert.deepEqual(sortRows(rows, (r) => r.n, 'asc').map((r) => r.n), ['가나', '나다', '카드2', '카드10', ''])
  assert.deepEqual(sortRows(rows, (r) => r.n, 'desc').map((r) => r.n), ['카드10', '카드2', '나다', '가나', ''])
})

test('sortRows: 같은 값이면 보조 정렬, 그래도 같으면 원래 순서 유지', () => {
  assert.deepEqual(sortRows(rows, (r) => r.a, 'asc').slice(0, 2).map((r) => r.n), ['카드2', '나다']) // 원래 순서
  assert.deepEqual(sortRows(rows, (r) => r.a, 'asc', (x, y) => x.n.localeCompare(y.n, 'ko')).slice(0, 2).map((r) => r.n), ['나다', '카드2'])
  assert.equal(rows[0]!.n, '카드10') // 원본 배열은 그대로
})

test('defaultDir: 숫자는 큰 것부터, 글자는 가나다순', () => {
  assert.equal(defaultDir(3), 'desc')
  assert.equal(defaultDir('a'), 'asc')
  assert.equal(defaultDir(undefined), 'asc')
})
