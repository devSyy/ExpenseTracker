import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matchingRules, previewRuleImpact, auditRules, merchantKey, unclassifiedMerchants, type AutoRule } from '../utils/autoRules.ts'

const R = (id: string, keyword: string, category: string, extra: Partial<AutoRule> = {}): AutoRule =>
  ({ id, keyword, mode: 'contains', category, paymentMethod: '', tags: [], enabled: true, hits: 0, createdAt: '', ...extra })
const T = (id: string, description: string, category = '기타', amount = 1000) => ({ id, description, category, paymentMethod: '', amount })

test('matchingRules: 맞는 규칙을 순서대로 전부 돌려준다', () => {
  const rules = [R('a', '쿠팡', '온라인쇼핑'), R('b', '쿠팡이츠', '식비'), R('c', '배민', '식비', { enabled: false })]
  assert.deepEqual(matchingRules(rules, '쿠팡이츠 강남').map((r) => r.id), ['a', 'b'])
  assert.deepEqual(matchingRules(rules, '배민'), [])
})

test('previewRuleImpact: 새 규칙은 맨 아래 → 위 규칙에 가려지는 건수를 센다', () => {
  const rules = [R('a', '쿠팡', '온라인쇼핑')]
  const txs = [T('1', '쿠팡이츠 A'), T('2', '쿠팡이츠 B'), T('3', '이츠 단독'), T('4', '쿠팡이츠 C', '식비')]
  const r = previewRuleImpact(rules, { keyword: '이츠', mode: 'contains', category: '식비' }, txs)
  assert.equal(r.matched, 4)
  assert.equal(r.wins, 1)          // '이츠 단독'만 이김
  assert.equal(r.changes, 1)
  assert.equal(r.shadowed[0].rule.id, 'a'); assert.equal(r.shadowed[0].count, 3)
})

test('previewRuleImpact: 기존 규칙 수정은 제자리 교체, overwrite=false면 이미 분류된 거래는 안 바뀜', () => {
  const rules = [R('a', '쿠팡', '온라인쇼핑'), R('b', '이츠', '식비')]
  const txs = [T('1', '쿠팡이츠'), T('2', '쿠팡이츠', '생활')]
  const r = previewRuleImpact(rules, { id: 'b', keyword: '이츠', mode: 'contains', category: '식비' }, txs)
  assert.equal(r.wins, 0); assert.equal(r.shadowed[0].count, 2)
  const r2 = previewRuleImpact(rules, { id: 'a', keyword: '쿠팡', mode: 'contains', category: '온라인쇼핑' }, txs)
  assert.equal(r2.wins, 2); assert.equal(r2.changes, 1)
  const r3 = previewRuleImpact(rules, { id: 'a', keyword: '쿠팡', mode: 'contains', category: '온라인쇼핑' }, txs, { overwrite: true })
  assert.equal(r3.changes, 2)
})

test('previewRuleImpact: 환불 거래는 제외', () => {
  const r = previewRuleImpact([], { keyword: '쿠팡', mode: 'contains', category: '식비' }, [T('1', '쿠팡', '환불')])
  assert.equal(r.matched, 0)
})

test('auditRules: 가려진 규칙·충돌·미사용·중복', () => {
  const rules = [R('a', '쿠팡', '온라인쇼핑'), R('b', '쿠팡이츠', '식비'), R('c', '없는가맹점', '생활'), R('d', 'GS25', '생활'), R('e', 'gs25', '생활')]
  const txs = [T('1', '쿠팡이츠 A'), T('2', '쿠팡이츠 B'), T('3', 'GS25 역삼')]
  const a = auditRules(rules, txs)
  assert.equal(a.shadowed.length, 2)                       // b는 a에, e는 d에 가려짐
  assert.ok(a.shadowed.some((s) => s.rule.id === 'b' && s.by.id === 'a'))
  assert.equal(a.conflicts.length, 1)                      // a>b만 카테고리가 다름 (d>e는 같음)
  assert.equal(a.conflicts[0].count, 2)
  assert.deepEqual(a.unused.map((r) => r.id), ['c'])
  assert.equal(a.duplicates.length, 1)
  assert.deepEqual(a.duplicates[0].map((r) => r.id), ['d', 'e'])
})

test('auditRules: 꺼진 규칙은 가려짐/미사용에 넣지 않는다', () => {
  const a = auditRules([R('a', '쿠팡', '식비', { enabled: false })], [T('1', '쿠팡')])
  assert.equal(a.shadowed.length, 0); assert.equal(a.unused.length, 0)
})

test('merchantKey: 괄호·(주)·숫자 토큰 제거 후 첫 토큰', () => {
  assert.equal(merchantKey('(주)그린카 서울 12'), '그린카')
  assert.equal(merchantKey('12345 스타벅스 강남R점'), '스타벅스')
  assert.equal(merchantKey('GS25 역삼점'), 'GS25')
  assert.equal(merchantKey('  '), '')
})

test('unclassifiedMerchants: 규칙에 안 걸린 미분류만 가맹점별로, 건수·금액 순', () => {
  const rules = [R('a', '쿠팡', '온라인쇼핑')]
  const txs = [T('1', '쿠팡 A'), T('2', '호걸커피 A', '기타', 5000), T('3', '호걸커피 B', '기타', 3000), T('4', '새가게', '기타', 99000), T('5', '식당', '식비'), T('6', '환불건', '환불')]
  const u = unclassifiedMerchants(rules, txs)
  assert.deepEqual(u.map((g) => g.key), ['호걸커피', '새가게'])
  assert.equal(u[0].count, 2); assert.equal(u[0].total, 8000)
})
