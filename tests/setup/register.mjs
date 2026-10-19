// node --test 용 모듈 해석 보강 — `node --import ./tests/setup/register.mjs` 로 불린다.
// utils/*.ts 는 Nuxt(Vite) 규칙대로 확장자 없이(./types) 또는 '~/' 별칭으로 서로를 import 한다.
// Node 기본 해석기는 이를 찾지 못하므로 resolve 훅에서 .ts 를 붙이고 '~/' 를 저장소 루트로 바꾼다.
import { register } from 'node:module'

register('./resolve-ts.mjs', import.meta.url)
