import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isUnsafeRegex, compileRegex, regexError, matches, parseRulesImport, type AutoRule } from '../utils/autoRules.ts'
import { buildDefaultRules } from '../utils/defaultAutoRules.ts'

const R = (keyword: string): AutoRule =>
  ({ id: 'x', keyword, mode: 'regex', category: 'c', paymentMethod: '', tags: [], enabled: true, hits: 0, createdAt: '' })

test('반복 안에 반복이 든 정규식은 위험한 식으로 본다', () => {
  for (const src of ['^(a+)+$', '(a*)*', '(\\w+\\s?)*', '(x|y+){2,}', '((ab)+)+', '(?:a+)+b', '(a+)*'])
    assert.equal(isUnsafeRegex(src), true, src)
})

test('일반적인 가맹점 정규식은 통과한다', () => {
  for (const src of ['^스타벅스|이디야', 'gs\\s?25', '(ktx|srt)(?!\\s*(역사|점))', '(카페|cafe)(?!24)', '(a+){2,5}', '[(+]+', '\\(a+\\)+', '(ab)+', '^(\\(주\\))?(kt|skt)'])
    assert.equal(isUnsafeRegex(src), false, src)
})

test('기본 규칙의 정규식은 모두 안전한 식으로 판정된다', () => {
  for (const r of buildDefaultRules()) if (r.mode === 'regex') assert.equal(isUnsafeRegex(r.keyword), false, r.id)
})

test('위험한 식은 컴파일하지 않고, 저장된 규칙이어도 매칭하지 않는다 (페이지가 멈추지 않음)', () => {
  assert.equal(compileRegex('^(a+)+$'), null)
  const t0 = Date.now()
  assert.equal(matches(R('^(a+)+$'), 'a'.repeat(30) + '!'), false)
  assert.ok(Date.now() - t0 < 100)
})

test('regexError: 문법 오류와 위험한 식을 구분한다', () => {
  assert.equal(regexError('스타벅스'), null)
  assert.equal(regexError('(abc'), '정규식이 올바르지 않습니다')
  assert.match(regexError('(a+)+') ?? '', /반복 안에 반복/)
})

test('가져오기에서 위험한 정규식 규칙은 건너뛴다', () => {
  const r = parseRulesImport(JSON.stringify([{ keyword: '(a+)+', mode: 'regex', category: 'c' }, { keyword: 'gs25', mode: 'regex', category: 'c' }]), () => 'n')
  assert.ok(r.ok)
  if (r.ok) { assert.equal(r.rules.length, 1); assert.equal(r.skipped, 1) }
})
