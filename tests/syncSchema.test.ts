import { test } from 'node:test'
import assert from 'node:assert/strict'
import { APP_STORAGE_KEYS } from '../utils/storage.ts'
import { applyChanges, configFor, isRegisteredKey } from '../utils/syncSchema.ts'

test('모든 앱 저장 키의 동기화 단위가 명시되어 있다', () => {
  const missing = APP_STORAGE_KEYS.filter((k) => !isRegisteredKey(k))
  assert.deepEqual(missing, [], `syncSchema.ts EXPLICIT에 등록하세요: ${missing.join(', ')}`)
})

test('S-1: 배열 키는 값이 없어도 collection으로 본다', () => {
  for (const key of ['recurring:rules:v1', 'rules:auto:v1', 'savings:goals:v1']) {
    assert.equal(configFor(key).mode, 'collection', key)
    const next = applyChanges(configFor(key), undefined, [
      { id: 'a', data: { id: 'a', title: 'A' } },
      { id: 'b', data: { id: 'b', title: 'B' } }
    ])
    assert.deepEqual(next, [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }], key)
  }
})

test('doc 키는 id가 있는 변경으로 덮어쓰지 않는다', () => {
  const cur = { cash: 1 }
  assert.deepEqual(applyChanges(configFor('assets:state:v1'), cur, [{ id: 'x', data: { id: 'x' } }]), cur)
  assert.deepEqual(applyChanges(configFor('assets:state:v1'), cur, [{ id: null, data: { cash: 2 } }]), { cash: 2 })
})
