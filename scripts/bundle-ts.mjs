// 개발용: TS 유틸을 esbuild로 묶어 node에서 바로 검증할 때 쓴다.
//   node scripts/bundle-ts.mjs utils/loanSim.ts /tmp/loanSim.mjs
import { build } from 'esbuild'
const [, , entry, out] = process.argv
await build({ entryPoints: [entry], bundle: true, format: 'esm', outfile: out, platform: 'node', logLevel: 'error' })
