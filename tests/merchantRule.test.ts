// 가맹점 규칙 — 설계 §4-5 (P2). 같은 거래 내용(가맹점)에 고른 구분을 계속 적용한다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { classifyTx, merchantKey, type ClassifyContext, type DedTx } from '../utils/cardDeduction.ts'

const base: ClassifyContext = {
  paymentKind: (pm) => ({ 신용: '신용카드', 체크: '체크카드', 통장: '계좌' } as Record<string, string>)[pm]
}
const tx = (o: Partial<DedTx>): DedTx => ({ id: 'x', date: new Date(2026, 0, 1), description: '', amount: 10000, category: '식비', paymentMethod: '신용', ...o })

test('merchantKey: 앞뒤·연속 공백과 영문 대소문자만 무시', () => {
  assert.equal(merchantKey('  망원시장  청과 '), merchantKey('망원시장 청과'))
  assert.equal(merchantKey('Daiso Mapo'), merchantKey('DAISO  MAPO'))
  assert.notEqual(merchantKey('망원시장 청과'), merchantKey('망원시장청과'))
})

test('가맹점 규칙이 카테고리·키워드보다 먼저, 거래별 지정보다 뒤', () => {
  const ctx: ClassifyContext = { ...base, merchantMap: { [merchantKey('망원시장 청과')]: 'market' } }
  const c = classifyTx(tx({ description: '망원시장  청과' }), ctx)
  assert.equal(c.bucket, 'market')
  assert.equal(c.source, 'merchant')
  assert.equal(c.review, false)
  // 키워드(‘보험’ → 공제 제외·확인 필요)보다 먼저
  const ins: ClassifyContext = { ...base, merchantMap: { [merchantKey('보험빌딩 식당')]: 'credit' } }
  const c2 = classifyTx(tx({ description: '보험빌딩 식당' }), ins)
  assert.equal(c2.bucket, 'credit')
  assert.equal(c2.review, false)
  // 거래별 직접 지정이 이긴다
  assert.equal(classifyTx(tx({ description: '망원시장 청과' }), ctx, 'excluded').bucket, 'excluded')
})

test("'일반 결제'(신용·체크) 규칙은 실제 결제수단 공제율을 따른다", () => {
  const ctx: ClassifyContext = { ...base, merchantMap: { [merchantKey('CGV 상암')]: 'credit' } }
  assert.equal(classifyTx(tx({ description: 'CGV 상암', paymentMethod: '체크' }), ctx).bucket, 'debit')
  assert.equal(classifyTx(tx({ description: 'CGV 상암', paymentMethod: '신용' }), ctx).bucket, 'credit')
})

test('카드 결제가 아니면 규칙을 적용하지 않는다 (계좌이체를 전통시장으로 만들지 않음)', () => {
  const ctx: ClassifyContext = { ...base, merchantMap: { [merchantKey('망원시장 청과')]: 'market' } }
  assert.equal(classifyTx(tx({ description: '망원시장 청과', paymentMethod: '통장' }), ctx).bucket, 'none')
})

test('문화체육·대중교통 규칙은 원래 결제수단 구분을 fallback으로 든다', () => {
  const ctx: ClassifyContext = { ...base, merchantMap: { [merchantKey('동네 헬스장')]: 'culture' } }
  const c = classifyTx(tx({ description: '동네 헬스장', paymentMethod: '체크' }), ctx)
  assert.equal(c.bucket, 'culture')
  assert.equal(c.fallback, 'debit')
})
