import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseExpenseFile, isSupportedFileName, decodeText } from '../utils/parseExcel.ts'
import { toDate } from '../utils/classify.ts'
import { formatDate } from '../utils/format.ts'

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

// ── 해가 바뀔 때의 날짜 ──
const NOW = new Date(2027, 0, 10, 9, 0)
const parseDates = async (dates: string[], now = NOW) => {
  const r = await parseExpenseFile(csv('d.csv', ['날짜,내용,금액', ...dates.map((d, i) => `"${d}",t${i},1000`)].join('\n')), {}, now)
  const by = new Map(r.transactions.map((t) => [t.description, t]))
  return { r, days: dates.map((_, i) => { const t = by.get(`t${i}`); return t ? `${formatDate(t.date)} ${t.monthLabel}` : null }) }
}

test('CSV: 밤 23:58~23:59 거래는 다음 날·다음 해로 넘어가지 않는다', async () => {
  const { r, days } = await parseDates(['2026-12-31 23:57', '2026-12-31 23:58', '2026-12-31 23:59:30', '2026/12/31 23:59:59', '12/31/2026 23:59', '2027-01-01 00:00', '2027-01-01'])
  assert.deepEqual(days, [...Array(5).fill('2026-12-31 2026-12'), '2027-01-01 2027-01', '2027-01-01 2027-01'])
  assert.equal(r.transactions.find((t) => t.description === 't2')!.date.getHours(), 23) // 같은 날 결제·취소의 순서를 위해 시각은 남긴다
})

test('CSV: 연도 없는 날짜는 2001년이 아니라 가장 최근의 지난 날짜가 되고 안내가 나온다', async () => {
  const { r, days } = await parseDates(['12/31', '01/05', '1-5', '01.05', '1월 5일', '12/31 13:20', '12/31(목)', '01/10', '01/11', '02/29'])
  const dec = '2026-12-31 2026-12', jan = '2027-01-05 2027-01'
  assert.deepEqual(days, [dec, jan, jan, jan, jan, dec, dec, '2027-01-10 2027-01', '2026-01-11 2026-01', '2024-02-29 2024-02'])
  assert.ok(r.warnings.some((w) => w.includes('연도가 없는 날짜 10행') && w.includes('2024-02-29 ~ 2027-01-10')))
})

test('CSV: 연도가 있는 날짜는 추정하지 않고, 읽을 수 없는 연도 없는 날짜는 건너뛴다', async () => {
  const { r, days } = await parseDates(['27/01/01', '26.12.31', '12/31/26', '31-Dec-2026', '31-Dec-26', '20261231', '46387', '2001-03-04', 'Dec 31', '13/45'])
  const dec = '2026-12-31 2026-12'
  assert.deepEqual(days, ['2027-01-01 2027-01', dec, dec, dec, dec, dec, dec, '2001-03-04 2001-03', null, null])
  assert.equal(r.skipped?.noDate, 2)
  assert.ok(!r.warnings.some((w) => w.includes('연도가 없는')))
})

test('엑셀: 글자로 적힌 연도 없는 날짜도 같은 규칙, 날짜 셀은 저녁 시각이어도 그날이다', async () => {
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['날짜', '내용', '금액'], ['12/31', 'a', 1000], [46387.9995, 'b', 1000], [46388, 'c', 1000]]), '내역')
  const r = await parseExpenseFile(new File([XLSX.write(wb, { type: 'array', bookType: 'xlsx' })], 'a.xlsx'), {}, NOW)
  assert.deepEqual(r.transactions.map((t) => [t.description, formatDate(t.date)]), [['a', '2026-12-31'], ['b', '2026-12-31'], ['c', '2027-01-01']])
})

test('toDate: 시각을 모르는 자정 오차(23:59:08)는 계속 다음 날 자정으로 보정한다', () => {
  const d = new Date(2026, 11, 31, 23, 59, 8)
  assert.equal(formatDate(toDate(d)!), '2027-01-01')
  assert.equal(formatDate(toDate(d, true)!), '2026-12-31')
  assert.equal(toDate('01/05'), null)
})
