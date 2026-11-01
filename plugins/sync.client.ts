// 동기화 엔진 기동 + 거래 리포지토리 연결 + QR 참여 링크 처리
import { watch } from 'vue'
import { configFor, extract, hashOf } from '~/utils/syncSchema'
import { initSync, pendingJoin, registerReloader } from '~/utils/syncEngine'
import { parseJoinHash } from '~/utils/syncCodec'

const TX_KEY = 'expense:transactions:v1'

export default defineNuxtPlugin(async (nuxtApp) => {
  const api = String(useRuntimeConfig().public.syncApi ?? '')
  // 데이터 모듈은 저장소를 불러온 뒤(plugins/00.storage.client.ts)에 읽어야 하므로 동적으로 불러온다
  const { useExpenses } = await import('~/composables/useExpenses')
  const expenses = useExpenses()

  // 대시보드 거래는 명시 저장 방식이라, 저장하지 않은 편집이 있으면 수신을 미룬다.
  // 판단 기준은 "마지막으로 불러오거나 저장한 시점의 화면 상태"다. 저장소 원본과 비교하면
  // 불러올 때 채워지는 기본값(excluded:false 등) 때문에 늘 다르게 보인다.
  // 미러 행(수입/지출 관리에서 자동 생성)만 바뀐 경우는 편집으로 보지 않는다.
  const liveSig = () => {
    const v = expenses.exportSnapshot()[TX_KEY]
    return hashOf([...extract(configFor(TX_KEY, v), v)].sort(([a], [b]) => String(a).localeCompare(String(b))))
  }
  let baseline = liveSig()
  watch(expenses.unsavedChanges, (dirty) => { if (!dirty) baseline = liveSig() }, { flush: 'sync' })

  registerReloader(TX_KEY, {
    reload: () => { expenses.loadFromStorage() },
    isDirty: () => expenses.unsavedChanges.value && liveSig() !== baseline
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
