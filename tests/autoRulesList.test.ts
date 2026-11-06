import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matches, moveRuleTo, invalidateResolutions, ruleMatches, previewRuleImpact, normalizeForSearch, exportRulesJson, parseRulesImport, mergeImportedRules, auditRules, type AutoRule } from '../utils/autoRules.ts'
import { buildDefaultRules, defaultRuleOf, isModifiedDefault } from '../utils/defaultAutoRules.ts'

const R = (id: string, keyword: string, category: string, extra: Partial<AutoRule> = {}): AutoRule =>
  ({ id, keyword, mode: 'contains', category, paymentMethod: '', tags: [], enabled: true, hits: 0, createdAt: '', ...extra })
const T = (id: string, description: string, category = '기타') => ({ id, description, category, paymentMethod: '', amount: 1000 })
const ids = (l: AutoRule[]) => l.map((r) => r.id)

test('정규식 규칙: NFD로 들어온 한글도 맞는다', () => {
  const r = R('m', '(?<!스)마트', '생활', { mode: 'regex' })
  assert.ok(matches(r, '하나로마트'.normalize('NFD')))
  assert.ok(!matches(r, '스마트스토어'.normalize('NFD')))
})

test('normalizeForSearch: 공백·대소문자 무시 (목록 검색이 분류 기준과 같다)', () => {
  assert.equal(normalizeForSearch('GS 25 '), 'gs25')
  assert.ok(normalizeForSearch('gs25, CU').includes(normalizeForSearch('GS 25')))
})

test('moveRuleTo: 원하는 자리로 옮기고, 범위를 넘으면 끝에 붙인다', () => {
  const l = [R('a', 'a', 'x'), R('b', 'b', 'x'), R('c', 'c', 'x'), R('d', 'd', 'x')]
  assert.deepEqual(ids(moveRuleTo(l, 'd', 0)), ['d', 'a', 'b', 'c'])
  assert.deepEqual(ids(moveRuleTo(l, 'a', 2)), ['b', 'c', 'a', 'd'])
  assert.deepEqual(ids(moveRuleTo(l, 'b', 99)), ['a', 'c', 'd', 'b'])
  assert.equal(moveRuleTo(l, 'b', 1), l)   // 제자리면 같은 객체
  assert.equal(moveRuleTo(l, 'zz', 0), l)  // 없는 id
})

test('invalidateResolutions: 바뀐 규칙의 확정과 그 규칙을 가리키는 확정, 없는 규칙 확정을 푼다', () => {
  const l = [R('a', '관리실', '주거', { resolvedWith: ['b', 'gone'] }), R('b', '주차', '자동차', { resolvedWith: ['c'] }), R('c', 'x', 'y')]
  const n1 = invalidateResolutions(l)
  assert.deepEqual(n1[0].resolvedWith, ['b'])
  assert.deepEqual(n1[1].resolvedWith, ['c'])
  const n2 = invalidateResolutions(l, new Set(['b']))
  assert.equal(n2[0].resolvedWith, undefined)
  assert.equal(n2[1].resolvedWith, undefined)
  assert.equal(invalidateResolutions([R('a', 'a', 'x')]).length, 1)
  const clean = [R('a', 'a', 'x')]
  assert.equal(invalidateResolutions(clean), clean)
})

test('키워드를 고쳐 확정을 풀면 새 충돌이 다시 점검에 뜬다', () => {
  const rules = [R('a', '관리실', '주거', { resolvedWith: ['b'] }), R('b', '주차', '자동차')]
  const txs = [T('1', '아파트관리실 주차')]
  assert.equal(auditRules(rules, txs).conflicts.length, 0)
  assert.equal(auditRules(invalidateResolutions(rules, new Set(['a'])), txs).conflicts.length, 1)
})

test('ruleMatches: 맞는 거래와 실제로 잡는 규칙 (가려짐 포함, 꺼진 규칙은 켰을 때 기준)', () => {
  const rules = [R('a', '쿠팡', '온라인쇼핑'), R('b', '이츠', '식비'), R('c', '배민', '식비', { enabled: false })]
  const txs = [T('1', '쿠팡이츠'), T('2', '이츠 단독'), T('3', '배민 강남'), T('4', '쿠팡이츠 환불', '환불')]
  const m = ruleMatches(rules, 'b', txs)
  assert.deepEqual(m.map((x) => [x.id, x.winner.id]), [['1', 'a'], ['2', 'b']])
  const off = ruleMatches(rules, 'c', txs)
  assert.deepEqual(off.map((x) => [x.id, x.winner.id]), [['3', 'c']])
  assert.deepEqual(ruleMatches(rules, 'zz', txs), [])
})

test('previewRuleImpact: 새 규칙을 맨 위에 넣으면 위 규칙에 가려지지 않는다', () => {
  const rules = [R('a', '쿠팡', '온라인쇼핑')]
  const txs = [T('1', '쿠팡이츠 A'), T('2', '쿠팡이츠 B')]
  const bottom = previewRuleImpact(rules, { keyword: '쿠팡이츠', mode: 'contains', category: '식비' }, txs)
  const top = previewRuleImpact(rules, { keyword: '쿠팡이츠', mode: 'contains', category: '식비', position: 'top' }, txs)
  assert.equal(bottom.wins, 0)
  assert.equal(top.wins, 2)
})

test('내보내기 → 가져오기: 그대로 되살아난다', () => {
  const rules = [R('a', 'GS25, CU', '생활', { tags: ['편의점'], hits: 3, paymentMethod: '현대카드' }), R('b', '^스타벅스', '카페', { mode: 'regex', enabled: false })]
  const r = parseRulesImport(exportRulesJson(rules), () => 'new')
  assert.ok(r.ok)
  if (!r.ok) return
  assert.deepEqual(r.rules, rules)
  assert.equal(r.skipped, 0)
})

test('parseRulesImport: 잘못된 항목은 건너뛰고, 배열 JSON도 받고, id가 없거나 겹치면 새로 만든다', () => {
  let n = 0
  const mk = () => `gen${++n}`
  const r = parseRulesImport(JSON.stringify([
    { keyword: '쿠팡', category: '쇼핑' },
    { id: 'x', keyword: '배민', category: '식비', mode: 'weird' },
    { id: 'x', keyword: '요기요', category: '식비' },
    { keyword: '', category: '식비' },
    { keyword: '(', category: '식비', mode: 'regex' },
    null
  ]), mk)
  assert.ok(r.ok)
  if (!r.ok) return
  assert.deepEqual(r.rules.map((x) => [x.id, x.keyword, x.mode]), [['gen1', '쿠팡', 'contains'], ['x', '배민', 'contains'], ['gen2', '요기요', 'contains']])
  assert.equal(r.skipped, 3)
  assert.equal(parseRulesImport('nope', mk).ok, false)
  assert.equal(parseRulesImport('{"a":1}', mk).ok, false)
})

test('mergeImportedRules: 같은 id는 그 자리에서 갱신(적용 횟수는 큰 쪽), 새 규칙은 맨 아래, replace는 통째로', () => {
  const cur = [R('a', '쿠팡', '쇼핑', { hits: 5 }), R('b', '배민', '식비')]
  const inc = [R('b', '배민, 요기요', '식비', { hits: 1 }), R('c', '스벅', '카페')]
  const m = mergeImportedRules(cur, inc)
  assert.deepEqual(ids(m.rules), ['a', 'b', 'c'])
  assert.equal(m.rules[1].keyword, '배민, 요기요')
  assert.equal(m.added, 1); assert.equal(m.updated, 1)
  const m2 = mergeImportedRules(cur, [R('a', '쿠팡', '쇼핑', { hits: 2 })])
  assert.equal(m2.rules[0].hits, 5)
  const rep = mergeImportedRules(cur, inc, 'replace')
  assert.deepEqual(ids(rep.rules), ['b', 'c'])
})

test('기본 규칙: 고쳤는지 판정하고 정의를 돌려준다', () => {
  const d = buildDefaultRules()[0]
  assert.equal(isModifiedDefault(d), false)
  assert.equal(isModifiedDefault({ ...d, category: '다른것' }), true)
  assert.equal(isModifiedDefault({ ...d, tags: ['x'] }), true)
  assert.equal(isModifiedDefault({ ...d, enabled: false, hits: 9 }), false) // 켜짐·횟수는 수정으로 보지 않는다
  assert.equal(isModifiedDefault(R('ar_user', 'x', 'y')), false)
  assert.equal(defaultRuleOf(d.id)?.keyword, d.keyword)
  assert.equal(defaultRuleOf('ar_user'), null)
})
