import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseExpenseFile, isSupportedFileName, decodeText } from '../utils/parseExcel.ts'

const csv = (name: string, text: string) => new File([new TextEncoder().encode(text)], name, { type: 'text/csv' })

test('뱅크샐러드형 CSV: 타입 열·지출 음수 규약 — 환불·이체·입출금 분류', async () => {
  const text = [
    '날짜,시간,타입,대분류,소분류,내용,금액,화폐,결제수단,메모',
    '2026-03-01,12:00,지출,식비,한식,김밥천국,-8000,KRW,카드A,',
    '2026-03-02,09:00,지출,여행/숙박,호텔,Agoda,-300000,KRW,카드A,',
    '2026-03-05,10:00,지출,여행/숙박,호텔,Agoda,300000,KRW,카드A,',
    '2026-03-10,08:00,이체,미분류,미분류,입금 내역,2500000,KRW,급여통장,',
    '2026-03-11,08:00,이체,이체,미분류,유*열,-100000,KRW,급여통장,',
    '2026-03-12,08:00,지출,식비,카페,,0,KRW,카드A,'
  ].join('\n')
  const r = await parseExpenseFile(csv('banksalad.csv', text))
  assert.equal(r.transactions.length, 5)
  assert.equal(r.skipped?.noAmount, 1)

  const byDesc = (d: string) => r.transactions.filter((t) => t.description === d)
  const [pay, refund] = byDesc('Agoda').sort((a, b) => a.date.getTime() - b.date.getTime())
  assert.equal(refund!.refund, true)
  assert.equal(refund!.category, '환불')
  assert.equal(pay!.refundPair, 'origin')

  const deposit = byDesc('입금 내역')[0]!
  assert.equal(deposit.category, '입출금')               // 내용 기반 오버라이드
  assert.equal(deposit.fileType, '이체')
  assert.equal(deposit.negativeAmount, false)

  const remit = byDesc('유*열')[0]!
  assert.equal(remit.category, '이체')
  assert.equal(remit.negativeAmount, true)
  assert.equal(remit.amount, 100000)                        // 금액은 크기로 보관

  assert.equal(r.transactions[0]!.date.getDate(), 1)        // 날짜 오름차순, 시간대 밀림 없음
})

test('제목 줄이 위에 있는 카드사 명세서: 헤더 행을 찾아낸다', async () => {
  const text = ['○○카드 이용대금 명세서', '', '이용일자,가맹점명,이용금액', '2026.04.01,스타벅스,"4,500"', '2026.04.02,GS25,1200'].join('\n')
  const r = await parseExpenseFile(csv('card.csv', text))
  assert.equal(r.headerRow, 3)
  assert.deepEqual(r.transactions.map((t) => [t.description, t.amount]), [['스타벅스', 4500], ['GS25', 1200]])
})

test('빈 파일·지원 확장자·인코딩', async () => {
  const empty = await parseExpenseFile(new File([], 'x.csv'))
  assert.equal(empty.transactions.length, 0)
  assert.ok(empty.warnings.length > 0)
  assert.equal(isSupportedFileName('a.XLSX'), true)
  assert.equal(isSupportedFileName('a.pdf'), false)
  assert.equal(decodeText(new TextEncoder().encode('날짜')).text, '날짜')
})
