import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, lstatSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { parse as toml } from 'smol-toml'
import { parse as jsonc, modify, applyEdits, type ParseError } from 'jsonc-parser'
import { home } from './store.js'

const root = process.env.HARNESS_LINKER_CONFIG_ROOT || homedir()
const targets = [
  ['codex-key', 'Codex API Key', 'Library/Application Support/Codex API Key/config.toml'],
  ['codex', 'Codex', '.codex/config.toml'],
  ['claude', 'Claude Code', '.claude.json'],
  ['agy', 'Antigravity', '.gemini/config/mcp_config.json'],
  ['desktop', 'Claude Desktop', 'Library/Application Support/Claude/claude_desktop_config.json'],
  ['code', 'VS Code', 'Library/Application Support/Code/User/mcp.json'],
  ['cursor', 'Cursor', '.cursor/mcp.json'],
  ['gemini', 'Gemini CLI', '.gemini/settings.json'],
]
const key = 'harness_linker'
function read(file: string) {
  if (!existsSync(file)) return ''
  const s = lstatSync(file)
  if (!s.isFile() || s.size > 16000000) throw Error('非常规配置文件，请手动接入')
  return readFileSync(file, 'utf8')
}
function decode(raw: string, isToml: boolean) {
  if (isToml) return toml(raw) as Record<string, any>
  const errors: ParseError[] = []
  const result = jsonc(raw || '{}', errors, { allowTrailingComma: true })
  if (errors.length || !result || typeof result !== 'object' || Array.isArray(result))
    throw Error('配置格式错误，已保留原文件')
  return result
}
function entry(id: string) {
  const found = targets.find((x) => x[0] === id)
  if (!found) throw Error('未知的接入端')
  const [, label, part] = found
  const file = join(root, part)
  const isToml = file.endsWith('.toml')
  const section = isToml ? 'mcp_servers' : id === 'code' ? 'servers' : 'mcpServers'
  const config = { command: process.execPath, args: [join(__dirname, 'mcp.cjs'), '--harness', label] }
  const raw = read(file)
  const obj = decode(raw, isToml)
  const group = obj[section]
  if (group !== undefined && (!group || Array.isArray(group) || typeof group !== 'object'))
    throw Error('原配置无法识别')
  const current = group?.[key]
  const state =
    current === undefined
      ? 'available'
      : isDeepStrictEqual(config, current, { skipPrototype: true })
        ? 'installed'
        : 'conflict'
  return { file, raw, config, section, state, obj, isToml }
}
export function inspect() {
  return targets.map(([id, label, part]) => {
    const detected = existsSync(join(root, part))
    try {
      return { id, label, detected, state: entry(id).state }
    } catch {
      return { id, label, detected, state: 'invalid' }
    }
  })
}
export function custom() {
  return JSON.stringify(
    {
      mcpServers: {
        [key]: { command: process.execPath, args: [join(__dirname, 'mcp.cjs'), '--harness', 'Custom'] },
      },
    },
    null,
    2,
  )
}
export function configure(id: string, install: boolean) {
  const { file, raw, config, section, state, obj, isToml } = entry(id)
  if (state === 'conflict') throw Error('检测到其他同名配置，请先手动核对')
  if (install === (state === 'installed')) return { changed: false }
  let next: string
  if (isToml) {
    const block =
      '[' +
      section +
      '.' +
      key +
      ']\ncommand = ' +
      JSON.stringify(config.command) +
      '\nargs = ' +
      JSON.stringify(config.args) +
      '\n'
    if (install) next = raw + '\n' + block
    else {
      if (!raw.includes(block)) throw Error('配置曾被改动，已停止自动移除')
      next = raw.replace('\n' + block, '').replace(block, '')
    }
  } else {
    const text = raw || '{}\n'
    next = applyEdits(
      text,
      modify(text, [section, key], install ? config : undefined, {
        formattingOptions: { insertSpaces: true, tabSize: 2, eol: '\n' },
      }),
    )
  }
  // Compare the full parsed structures to prevent edits to unrelated MCPs and settings.
  if (install) {
    obj[section] ??= {}
    obj[section][key] = config
  } else delete obj[section][key]
  const check = decode(next, isToml)
  if (isToml && !install && !Object.keys(obj[section]).length && !check[section]) delete obj[section]
  if (!isDeepStrictEqual(check, obj, { skipPrototype: true })) throw Error('配置校验失败，未写入')
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const temp = join(dirname(file), '.hl-' + randomUUID())
  try {
    writeFileSync(temp, next, { mode: 0o600, flag: 'wx' })
    if (raw) {
      const backups = join(home, 'backups')
      mkdirSync(backups, { mode: 0o700, recursive: true })
      writeFileSync(join(backups, id + '-' + Date.now() + '-' + randomUUID() + '.bak'), raw, {
        mode: 0o600,
        flag: 'wx',
      })
    }
    if (read(file) !== raw) throw Error('配置刚刚变更，请重试')
    renameSync(temp, file)
  } finally {
    rmSync(temp, { force: true })
  }
  return { changed: true }
}
