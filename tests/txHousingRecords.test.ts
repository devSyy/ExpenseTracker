// 거래 삭제 때 딸린 주택 기록 정리와 되돌리기 — utils/housingLedger.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { detachTxRecords, reattachTxRecords } from '../utils/housingLedger.ts'
import { defaultHousingState, type HousingState } from '../utils/housingData.ts'

const state = (): HousingState => ({
  ...defaultHousingState(),
  txSplits: { a: { loanId: 'L', principal: 900, interest: 100 }, b: { loanId: 'L', principal: 800, interest: 200 } },
  payments: [
    { id: 'p1', loanId: 'L', seq: 1, date: '2026-11-01', principal: 900, interest: 100, txId: 'a' },
    { id: 'p2', loanId: 'L', seq: 2, date: '2026-12-01', principal: 800, interest: 200, txId: 'b' },
    { id: 'p3', loanId: 'L', seq: 3, date: '2027-01-01', principal: 1, interest: 1 }
  ],
  costs: [{ id: 'c1', houseId: 'H', date: '2026-12-01', kind: '관리비', amount: 5, txId: 'c' }, { id: 'c2', houseId: 'H', date: '2026-12-01', kind: '관리비', amount: 6 }] as HousingState['costs']
})

test('지운 거래의 분할·납부·비용만 떼고 직접 입력한 기록은 남긴다 (미러 접두사 포함)', () => {
  const r = detachTxRecords(state(), ['ie::a', 'c'])
  assert.equal(r.txCount, 2)
  assert.deepEqual(Object.keys(r.state.txSplits), ['b'])
  assert.deepEqual(r.state.payments.map((p) => p.id), ['p2', 'p3'])
  assert.deepEqual(r.state.costs.map((c) => c.id), ['c2'])
})
test('연결된 기록이 없으면 상태를 그대로 돌려준다', () => {
  const s = state()
  assert.equal(detachTxRecords(s, ['zzz']).state, s)
})
test('되돌리면 모두 돌아오고, 그사이 같은 회차에 넣은 납부는 지킨다', () => {
  const r = detachTxRecords(state(), ['a', 'c'])
  const back = reattachTxRecords(r.state, r.removed)
  assert.deepEqual(back.payments.map((p) => p.id).sort(), ['p1', 'p2', 'p3'])
  assert.deepEqual(back.txSplits, state().txSplits)
  assert.equal(back.costs.length, 2)
  const later = { ...r.state, payments: [...r.state.payments, { id: 'new', loanId: 'L', seq: 1, date: '2026-11-01', principal: 1, interest: 1 }] }
  assert.deepEqual(reattachTxRecords(later, r.removed).payments.map((p) => p.id).sort(), ['new', 'p2', 'p3'])
})
