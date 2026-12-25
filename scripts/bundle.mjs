import { build } from 'esbuild'
import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
mkdirSync('build', { recursive: true })
const meta = await build({
  entryPoints: ['src/mcp.ts', 'src/control.ts', 'src/runner.ts'],
  bundle: true,
  mainFields: ['module', 'main'],
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  outdir: 'build',
  outExtension: { '.js': '.cjs' },
  metafile: true,
  legalComments: 'eof',
  minifySyntax: true,
})
const deps = new Set()
for (const input of Object.keys(meta.metafile.inputs)) {
  if (!input.startsWith('node_modules/')) continue
  const prefix = input.slice(0, input.lastIndexOf('node_modules/') + 13)
  const suffix = input.slice(prefix.length)
  deps.add(
    prefix +
      suffix
        .split('/')
        .slice(0, suffix.startsWith('@') ? 2 : 1)
        .join('/'),
  )
}
let licenses = ''
for (const dir of [...deps].sort()) {
  if (!existsSync(dir)) throw Error(dir)
  const { name, version, license } = JSON.parse(readFileSync(join(dir, 'package.json')))
  const file = readdirSync(dir).find((f) => /^licen[sc]e(\.md|\.txt)?$/i.test(f))
  licenses +=
    '\n' +
    name +
    ' ' +
    version +
    ' (' +
    license +
    ')\n' +
    (file ? readFileSync(join(dir, file), 'utf8') : '') +
    '\n'
}
writeFileSync('build/ThirdPartyNotices.txt', licenses)
