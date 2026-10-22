import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matchingRules, previewRuleImpact, auditRules, merchantKey, unclassifiedMerchants, matchedKeywords, planConflictResolution, firstMatch, type AutoRule } from '../utils/autoRules.ts'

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

test('matchedKeywords: 규칙 키워드 중 실제로 맞은 것만 적힌 표기로', () => {
  assert.deepEqual(matchedKeywords(R('a', '커피, 스타벅스, 빵', '카페'), '스타벅스 커피 강남'), ['커피', '스타벅스'])
  assert.deepEqual(matchedKeywords(R('b', '^gs\\s?25', '생활', { mode: 'regex' }), 'GS 25 역삼'), ['^gs\\s?25'])
  assert.deepEqual(matchedKeywords(R('c', '커피', '카페'), '빵집'), [])
})

test('auditRules 충돌: 부딪힌 키워드만 모으고, 확정한 쌍은 빼고 본다', () => {
  const rules = [R('h', '관리실, 관리비', '주거'), R('c', '주유, 주차', '자동차')]
  const txs = [T('1', '관리실 주차비'), T('2', '관리실 주차 정산')]
  const [c] = auditRules(rules, txs).conflicts
  assert.deepEqual([c.winnerKeys, c.loserKeys, c.count], [['관리실'], ['주차'], 2])
  const ok = [{ ...rules[0], resolvedWith: ['c'] }, rules[1]]
  assert.equal(auditRules(ok, txs).conflicts.length, 0)
})

const clashRules = () => [R('mine', '스타벅스', '식비'), R('cafe', '커피, 스타벅스', '카페/간식')]
const clashTxs = [T('1', '스타벅스 강남'), T('2', '동네커피')]

test('planConflictResolution: 같은 키워드가 두 카테고리에 있으면 상대 규칙에서 뺀다', () => {
  const rules = clashRules()
  const c = auditRules(rules, clashTxs).conflicts[0]
  const p = planConflictResolution(rules, c, 'mine', clashTxs)!
  assert.equal(p.method, 'strip')
  assert.deepEqual(p.removed, ['스타벅스'])
  assert.equal(p.rules.find((r) => r.id === 'cafe')!.keyword, '커피')
  assert.equal(firstMatch(p.rules, '동네커피')!.category, '카페/간식')    // 다른 거래는 그대로
  assert.equal(auditRules(p.rules, clashTxs).conflicts.length, 0)
})

test('planConflictResolution: 아래 규칙을 고르면 위로 올리고 충돌을 다시 띄우지 않는다', () => {
  const rules = clashRules()
  const c = auditRules(rules, clashTxs).conflicts[0]
  const p = planConflictResolution(rules, c, 'cafe', clashTxs)!     // mine은 키워드가 하나뿐이라 뺄 수 없음
  assert.equal(p.method, 'reorder')
  assert.deepEqual(p.rules.map((r) => r.id), ['cafe', 'mine'])
  assert.equal(p.sideEffects, 0)
  assert.equal(firstMatch(p.rules, '스타벅스 강남')!.category, '카페/간식')
  assert.equal(auditRules(p.rules, clashTxs).conflicts.length, 0)
})

test('planConflictResolution: 키워드를 빼면 다른 거래가 바뀌면 빼지 않고 확정만', () => {
  const rules = [R('h', '관리실', '주거'), R('c', '주유, 주차', '자동차')]
  const txs = [T('1', '관리실 주차비'), T('2', '공영주차장')]
  const c = auditRules(rules, txs).conflicts[0]
  const p = planConflictResolution(rules, c, 'h', txs)!
  assert.equal(p.method, 'accept')
  assert.equal(p.rules.find((r) => r.id === 'c')!.keyword, '주유, 주차')   // '주차'는 공영주차장에도 필요
  assert.equal(firstMatch(p.rules, '공영주차장')!.category, '자동차')
  assert.equal(auditRules(p.rules, txs).conflicts.length, 0)
})

test('planConflictResolution: 서로 다른 키워드는 지금 거래에 다른 예가 없어도 빼지 않는다', () => {
  const rules = [R('h', '관리실', '주거'), R('c', '주유, 주차', '자동차')]
  const txs = [T('1', '관리실 주차비')]                               // '주차'만 맞는 거래가 지금은 없다
  const c = auditRules(rules, txs).conflicts[0]
  const p = planConflictResolution(rules, c, 'h', txs)!
  assert.equal(p.method, 'accept')
  assert.equal(p.rules.find((r) => r.id === 'c')!.keyword, '주유, 주차')
})

test('planConflictResolution: 겹치는 키워드(포함 관계)도 같은 말로 보고 뺀다', () => {
  const rules = [R('mine', '스타벅스 리저브', '식비'), R('cafe', '커피, 스타벅스', '카페/간식')]
  const txs = [T('1', '스타벅스리저브 광화문'), T('2', '동네커피')]
  const p = planConflictResolution(rules, auditRules(rules, txs).conflicts[0], 'mine', txs)!
  assert.equal(p.method, 'strip')
  assert.deepEqual(p.removed, ['스타벅스'])
})

test('planConflictResolution: 순서를 올려 다른 거래가 바뀌면 그 수를 알린다', () => {
  const rules = [R('h', '관리실', '주거'), R('m', '공영', '공공'), R('c', '주차', '자동차')]
  const txs = [T('1', '관리실 주차비'), T('2', '공영주차장')]
  const c = auditRules(rules, txs).conflicts.find((x) => x.winner.id === 'h' && x.loser.id === 'c')!
  const p = planConflictResolution(rules, c, 'c', txs)!
  assert.equal(p.method, 'reorder')
  assert.equal(p.sideEffects, 1)                                     // 공영주차장: 공공 → 자동차
})
