// 페이지 이동 진행 막대가 실제로 그려지게 한 프레임 양보한다.
//
// 진행 막대(app.vue의 NuxtLoadingIndicator)는 router.beforeEach에서 시작되지만,
// 바로 이어서 새 페이지의 setup·렌더(거래 집계 등)가 메인 스레드를 붙잡으면 브라우저가
// 막대를 한 번도 칠하지 못한 채 이동이 끝나 버린다. 그래서 이동마다 한 프레임만 기다렸다가 진행한다.
// 탭이 백그라운드라 requestAnimationFrame이 멈춰 있어도 이동이 걸리지 않게 50ms 상한을 둔다.
export default defineNuxtRouteMiddleware(async (to, from) => {
  if (import.meta.server || to.path === from.path) return
  await new Promise<void>((resolve) => {
    const done = () => { clearTimeout(fallback); resolve() }
    const fallback = setTimeout(done, 50)
    requestAnimationFrame(() => setTimeout(done, 0))
  })
})
