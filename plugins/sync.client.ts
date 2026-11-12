// 동기화 엔진 기동 + 거래 리포지토리 연결 + QR 참여 링크 처리
import { toRaw, watch } from 'vue'
import type { Transaction } from '~/utils/types'
import { configFor, extract, hashOf } from '~/utils/syncSchema'
import { initSync, pendingJoin, registerReloader } from '~/utils/syncEngine'
import { parseJoinHash } from '~/utils/syncCodec'

const TX_KEY = 'expense:transactions:v1'

export default defineNuxtPlugin(async (nuxtApp) => {
  const api = String(useRuntimeConfig().public.syncApi ?? '')
  // 데이터 모듈은 저장소를 불러온 뒤(plugins/00.storage.client.ts)에 읽어야 하므로 동적으로 불러온다
  // (거래 리포지토리도 마찬가지 — 맨 위에서 정적으로 import하면 저장소보다 먼저 만들어져 빈 상태로 시작한다)
  const { useExpenses } = await import('~/composables/useExpenses')
  const { serializeTransactions } = await import('~/repositories/transactionsRepository')
  const expenses = useExpenses()

  // 대시보드 거래는 명시 저장 방식이라, 저장하지 않은 편집이 있으면 수신을 미룬다.
  // 판단 기준은 "마지막으로 불러오거나 저장한 시점의 화면 상태"다. 저장소 원본과 비교하면
  // 불러올 때 채워지는 기본값(excluded:false 등) 때문에 늘 다르게 보인다.
  // 미러 행(수입/지출 관리에서 자동 생성)만 바뀐 경우는 편집으로 보지 않는다.
  const sigOf = (txs: Transaction[]) => {
    const v = serializeTransactions(txs, '')   // 서명은 거래 항목만 본다 (파일명·저장 시각은 extract가 버린다)
    return hashOf([...extract(configFor(TX_KEY), v)].sort(([a], [b]) => String(a).localeCompare(String(b))))
  }
  const liveSig = () => sigOf(expenses.transactions.value)
  // 기준 서명은 **필요할 때** 계산한다. 예전에는 저장할 때마다 그 자리에서 전체 거래를 직렬화·해시해
  // (거래 약 8천 건에서 200ms 안팎) 메뉴 이동 시 자동 저장이 그만큼 화면을 멈췄다.
  // 저장 시점에는 그때의 거래 배열만 잡아 둔다 — 거래 편집은 항상 배열과 바뀐 항목을 새로 만들어 바꿔 끼우므로
  // (useExpenses의 미저장 변경 추적과 같은 전제) 잡아 둔 배열은 이후 편집에도 저장 시점 그대로다.
  let baselineTxs: Transaction[] = toRaw(expenses.transactions.value)
  let baselineSig: string | null = null
  const baseline = () => (baselineSig ??= sigOf(baselineTxs))
  watch(expenses.unsavedChanges, (dirty) => {
    if (!dirty) { baselineTxs = toRaw(expenses.transactions.value); baselineSig = null }
  }, { flush: 'sync' })

  registerReloader(TX_KEY, {
    reload: () => { expenses.loadFromStorage() },
    isDirty: () => expenses.unsavedChanges.value && liveSig() !== baseline()
  })

  // 접속 QR로 열린 경우: #join=<접속ID>.<접속키> → 참여 화면으로.
  // 라우터 초기 이동이 끝난 뒤 replace로 옮겨야 주소창과 방문 기록에 비밀값이 남지 않는다.
  const join = parseJoinHash(window.location.hash)
  if (join) {
    pendingJoin.value = join
    nuxtApp.hook('app:mounted', () => { void navigateTo('/settings', { replace: true }) })
  }

  void initSync(api)
})
