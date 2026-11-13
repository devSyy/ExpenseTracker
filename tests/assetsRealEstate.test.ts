// 실행: npm test — 자산 현황 '부동산' ↔ 주택 메뉴 연동(이중 반영 방지)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { editableAssetKey, realEstateView } from '../utils/assetsRealEstate.ts'

const entries = { realEstate: { amount: 950_000_000, note: '아파트 1채' }, realEstateOther: { amount: 50_000_000, note: '토지' } }

test('주택이 없으면 직접 입력한 부동산 금액 그대로', () => {
  const v = realEstateView(entries, { count: 0, price: 0 })
  assert.equal(v.managed, false)
  assert.equal(v.amount, 950_000_000)
  assert.equal(v.ignoredManual, 0)
})

test('주택이 있으면 시세 합계 + 기타 부동산, 예전 직접 입력값은 합계에서 뺀다', () => {
  const v = realEstateView(entries, { count: 1, price: 980_000_000 })
  assert.equal(v.managed, true)
  assert.equal(v.amount, 1_030_000_000)
  assert.equal(v.housePrice, 980_000_000)
  assert.equal(v.other, 50_000_000)
  assert.equal(v.otherNote, '토지')
  assert.equal(v.ignoredManual, 950_000_000)
})

test('기타 부동산이 없으면 0, 편집 키는 관리 중일 때만 기타 부동산', () => {
  assert.equal(realEstateView({ realEstate: { amount: 1, note: '' } }, { count: 2, price: 5 }).amount, 5)
  assert.equal(editableAssetKey('realEstate', true), 'realEstateOther')
  assert.equal(editableAssetKey('realEstate', false), 'realEstate')
  assert.equal(editableAssetKey('cash', true), 'cash')
})
