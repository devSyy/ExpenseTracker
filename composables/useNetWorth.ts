// 순자산 추이 컴포저블 — 자산(자산 현황) − 부채(대출) 월별 스냅샷.
// 예금/적금 납입 누계는 '현금 및 예금' 자산 항목과 겹칠 수 있어 기본으로는 넣지 않고, 옵션으로만 더한다.
import { computed, ref } from 'vue'
import { netWorthRepo } from '~/repositories/featureRepositories'
import { useAssets } from '~/composables/useAssets'
import { useLoans } from '~/composables/useLoans'
import { useSavings } from '~/composables/useSavings'
import { storage } from '~/utils/storage'
import { upsertSnapshot, toRows, currentYm, type NetSnapshot } from '~/utils/netWorth'

const snapshots = netWorthRepo.state
const PREF_KEY = 'networth:includeSavings:v1'
const includeSavings = ref<boolean>(storage.getRaw<boolean>(PREF_KEY) === true)

function setIncludeSavings(v: boolean) {
  includeSavings.value = v
  storage.set(PREF_KEY, v)
}

export function useNetWorth() {
  const { total } = useAssets()
  const { totalBalance } = useLoans()
  const { productSummaries } = useSavings()

  /** 지금 시점의 값 */
  const live = computed<NetSnapshot>(() => ({
    ym: currentYm(),
    assets: Math.round(total.value),
    loans: Math.round(totalBalance.value),
    savings: includeSavings.value ? Math.round(productSummaries.value.reduce((s, p) => s + p.paid, 0)) : 0
  }))

  const rows = computed(() => toRows(snapshots.value))
  const hasThisMonth = computed(() => snapshots.value.some((s) => s.ym === live.value.ym))

  /** 이번 달 스냅샷을 현재 값으로 기록(같은 달이면 덮어쓴다) */
  function captureNow() {
    snapshots.value = upsertSnapshot(snapshots.value, live.value)
  }
  /** 이번 달 기록이 아직 없으면 만든다 — 페이지를 열 때 호출 */
  function ensureThisMonth() {
    if (!hasThisMonth.value) captureNow()
  }
  function remove(ym: string) {
    snapshots.value = snapshots.value.filter((s) => s.ym !== ym)
  }

  return { snapshots, rows, live, includeSavings, setIncludeSavings, captureNow, ensureThisMonth, hasThisMonth, remove }
}
