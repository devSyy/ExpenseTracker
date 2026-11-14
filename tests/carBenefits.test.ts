import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  defaultChecklist, filterItems, isOverdue, isValidChecklist, isValidYmd, safeUrl, summarizeChecklist, validateItem,
  type ChecklistItem
} from '../utils/carBenefits.ts'

const mk = (over: Partial<ChecklistItem>): ChecklistItem => ({
  id: 'x', category: 'card', title: 't', status: 'notChecked', amount: 0, source: '', deadline: '', note: '', url: '', ...over
})

test('기본 체크리스트: 전 항목 미확인 상태, 자동 자격 가정 없음', () => {
  const items = defaultChecklist()
  assert.ok(items.length >= 25)
  assert.ok(items.every((i) => i.status === 'notChecked' && i.amount === 0))
  assert.equal(new Set(items.map((i) => i.id)).size, items.length)
  const age = items.find((i) => i.id === 'elig-age')!
  assert.match(age.note, /자동으로 해당되지 않/)
  assert.ok(isValidChecklist(items))
})

test('집계: 총 개수·완료·확정·남은 미확인', () => {
  const items = [
    mk({ id: 'a', status: 'notChecked' }),
    mk({ id: 'b', status: 'inProgress' }),
    mk({ id: 'c', status: 'applied' }),
    mk({ id: 'd', status: 'confirmed' }),
    mk({ id: 'e', status: 'na' })
  ]
  const s = summarizeChecklist(items)
  assert.equal(s.total, 5)
  assert.equal(s.applicable, 4)
  assert.equal(s.completed, 2) // applied + confirmed
  assert.equal(s.confirmed, 1)
  assert.equal(s.remainingUnchecked, 1) // na 는 남은 일에서 제외
})

test('혜택 합계: 확정과 예상을 분리, 해당 없음 제외, 기타 비용은 혜택에서 제외', () => {
  const items = [
    mk({ id: 'a', status: 'confirmed', amount: 500_000 }),
    mk({ id: 'b', status: 'inProgress', amount: 300_000 }),
    mk({ id: 'c', status: 'notChecked', amount: 200_000 }),
    mk({ id: 'd', status: 'na', amount: 9_999_999 }),
    mk({ id: 'e', category: 'other', status: 'inProgress', amount: 4_000_000 })
  ]
  const s = summarizeChecklist(items)
  assert.equal(s.confirmedBenefit, 500_000)
  assert.equal(s.estimatedBenefit, 500_000)
  assert.equal(s.totalBenefit, 1_000_000)
  assert.equal(s.otherCosts, 4_000_000)
})

test('음수·NaN 금액은 합계에 들어가지 않는다', () => {
  const s = summarizeChecklist([mk({ amount: -100, status: 'confirmed' }), mk({ id: 'n', amount: NaN, status: 'confirmed' })])
  assert.equal(s.totalBenefit, 0)
})

test('필터: 카테고리 × 상태 조합', () => {
  const items = [
    mk({ id: '1', category: 'card', status: 'confirmed' }),
    mk({ id: '2', category: 'card', status: 'notChecked' }),
    mk({ id: '3', category: 'financing', status: 'confirmed' })
  ]
  assert.equal(filterItems(items, { category: 'all', status: 'all' }).length, 3)
  assert.deepEqual(filterItems(items, { category: 'card', status: 'all' }).map((i) => i.id), ['1', '2'])
  assert.deepEqual(filterItems(items, { category: 'all', status: 'confirmed' }).map((i) => i.id), ['1', '3'])
  assert.deepEqual(filterItems(items, { category: 'card', status: 'confirmed' }).map((i) => i.id), ['1'])
})

test('URL 검증: http/https 만 허용, javascript:/data: 차단', () => {
  assert.equal(safeUrl('https://example.com/promo?a=1'), 'https://example.com/promo?a=1')
  assert.ok(safeUrl('http://example.com'))
  assert.equal(safeUrl('javascript:alert(1)'), '')
  assert.equal(safeUrl('data:text/html,<script>1</script>'), '')
  assert.equal(safeUrl('example.com'), '')
  assert.equal(safeUrl(''), '')
})

test('마감일 형식·달력 검증과 지연 판정', () => {
  assert.ok(isValidYmd('2026-10-17'))
  assert.ok(!isValidYmd('2026-02-30'))
  assert.ok(!isValidYmd('26-1-1'))
  assert.ok(isOverdue(mk({ deadline: '2026-10-01', status: 'inProgress' }), '2026-10-17'))
  assert.ok(!isOverdue(mk({ deadline: '2026-10-01', status: 'confirmed' }), '2026-10-17'))
  assert.ok(!isOverdue(mk({ deadline: '2026-10-30', status: 'notChecked' }), '2026-10-17'))
  assert.ok(!isOverdue(mk({ deadline: '', status: 'notChecked' }), '2026-10-17'))
})

test('항목 검증: 음수 금액·잘못된 URL·잘못된 마감일', () => {
  assert.deepEqual(validateItem(mk({})), [])
  const f = validateItem(mk({ amount: -1, url: 'javascript:x', deadline: '2026-13-01' })).map((i) => i.field).sort()
  assert.deepEqual(f, ['amount', 'deadline', 'url'])
})
