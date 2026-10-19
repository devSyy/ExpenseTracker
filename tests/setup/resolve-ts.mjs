// resolve 훅 — register.mjs 가 등록한다.
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

export async function resolve(specifier, context, next) {
  let spec = specifier
  if (spec.startsWith('~/')) spec = pathToFileURL(path.join(ROOT, spec.slice(2))).href
  const relative = spec.startsWith('./') || spec.startsWith('../') || spec.startsWith('file:')
  if (relative && !/\.[cm]?[jt]s$/.test(spec) && context.parentURL) {
    const file = fileURLToPath(new URL(spec, context.parentURL))
    if (existsSync(`${file}.ts`)) return next(pathToFileURL(`${file}.ts`).href, context)
  }
  return next(spec, context)
}
