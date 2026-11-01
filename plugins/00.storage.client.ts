// 저장소 준비 — 다른 플러그인·화면이 데이터를 읽기 전에 IndexedDB를 메모리로 불러온다 (utils/storage.ts).
// 리포지토리는 모듈을 처음 불러올 때 값을 읽는다. Nuxt 라우터 플러그인(enforce: 'pre' = order -20)이
// 첫 화면의 페이지 컴포넌트를 불러오므로, 그보다 앞선 order -25로 실행한다.
// 데이터 모듈을 정적으로 import하는 플러그인을 새로 만들지 말 것 (plugins/sync.client.ts는 동적 import).
import { hydrateStorage } from '~/utils/storage'

export default defineNuxtPlugin({
  name: 'et:storage',
  order: -25,
  async setup() {
    await hydrateStorage()
  }
})
