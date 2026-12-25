import { accessSync, constants, readFileSync, realpathSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { homedir, tmpdir } from 'node:os'
import { join, isAbsolute, relative } from 'node:path'
import { z } from 'zod'

export const drivers = ['codex', 'agy', 'claude'] as const
export type Driver = (typeof drivers)[number]
export const labels = { codex: 'Codex', agy: 'Antigravity', claude: 'Claude Code' }
export const reasoningEfforts: Record<Driver, readonly string[]> = {
  codex: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
  agy: ['low', 'medium', 'high', 'xhigh', 'max'],
  claude: ['low', 'medium', 'high', 'xhigh', 'max', 'ultracode'],
}
export const antigravityModelAliases = new Map([
  ['helium', 'gemini-helium'],
  ['hydrogen', 'gemini-4-hydrogen'],
  ['neon', 'gemini-4-neon'],
  ['carbon', 'gemini-4-carbon'],
])

export function resolveModelId(driver: Driver, model?: string) {
  if (driver !== 'agy' || !model) return model
  const alias = model.toLowerCase().replace(/^gemini(?:[ -]4)?[ -]+/, '')
  return antigravityModelAliases.get(alias) ?? model
}
const user = homedir()
const agySettingsPath = join(user, '.gemini', 'antigravity-cli', 'settings.json')
const binRoots = [join(user, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin']
const direct = 'Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'
const bundled = join('Contents/Resources/ChatGPT.app', direct)
export function resolveDriver(driver: Driver): string | null {
  const paths = binRoots.map((dir) => join(dir, driver))
  if (driver === 'codex') {
    for (const root of ['/Applications', join(user, 'Applications')]) {
      paths.push(
        join(root, 'ChatGPT.app', direct),
        join(root, 'Codex.app', direct),
        join(root, 'Codex.app', bundled),
      )
    }
    for (const root of ['/Applications', join(user, 'Applications')]) {
      paths.push(join(root, 'Codex API Key.app', bundled))
    }
  }
  for (const path of paths) {
    try {
      accessSync(path, constants.X_OK)
      if (statSync(path).isFile()) return path
    } catch {}
  }
  return null
}
export function workspace(input: string) {
  if (!isAbsolute(input)) throw Error('请提供用户指定项目的绝对目录')
  const cwd = realpathSync(input)
  const allowed = [user, tmpdir(), '/private/tmp'].some((base) => {
    const rel = relative(realpathSync(base), cwd)
    return rel && !rel.startsWith('.') && rel !== 'Library' && !rel.startsWith('Library/') && !isAbsolute(rel)
  })
  if (!allowed || !statSync(cwd).isDirectory()) throw Error('请选择用户目录内的具体项目或临时工作目录')
  return cwd
}
export const assignment = z.strictObject({
  driver: z.enum(drivers),
  name: z
    .string()
    .trim()
    .min(1)
    .max(32)
    .regex(/^[^@\s\u0000-\u001f]+$/)
    .optional(),
  task: z.string().trim().min(1).max(2000),
  mode: z
    .enum(['read', 'edit'])
    .default('read')
    .describe('Use edit only for user-approved edits within the workspace, assigning disjoint paths.'),
  model: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .refine((value) => !value.startsWith('-') && !/[\u0000-\u001f\u007f]/.test(value))
    .optional()
    .describe('Explicit model ID or CLI model alias for this worker. Set it when specified by the user.'),
  reasoning_effort: z
    .string()
    .trim()
    .min(1)
    .max(16)
    .optional()
    .describe(
      'Explicit reasoning level for this worker. Consult team_options for names. Availability depends on the model.',
    ),
})
export type Assignment = z.infer<typeof assignment>
type ModelSelection = Pick<Assignment, 'model' | 'reasoning_effort'>

export function validateReasoningEffort(driver: Driver, effort?: string) {
  const supported = reasoningEfforts[driver]
  if (effort && !supported.includes(effort))
    throw Error(
      labels[driver] + ' 的推理强度可填 ' + supported.join('、') + '，实际范围取决于所选模型和 CLI 版本',
    )
}

function modelArgs(driver: Driver, exe: string, selection: ModelSelection) {
  const { model, reasoning_effort: effort } = selection
  const args = model ? ['--model', model] : []
  if (!effort) return args
  validateReasoningEffort(driver, effort)
  if (driver === 'codex') {
    const help = spawnSync(exe, ['exec', '--help'], {
      env: childEnvironment(),
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8',
      timeout: 3000,
    })
    if (help.status !== 0 || !help.stdout) throw Error('无法读取 Codex CLI 的推理强度参数')
    if (!/^\s*--effort(?:\s|=)/m.test(help.stdout)) {
      if (!/--config(?:\s|=)/.test(help.stdout)) throw Error('此 Codex CLI 不支持指定推理强度')
      // Older Codex builds use an inline config override for this invocation.
      return [...args, '-c', 'model_reasoning_effort=' + JSON.stringify(effort)]
    }
  }
  return [...args, '--effort', effort]
}
const collaborationTools = [
  'join_worker',
  'sync',
  'send_message',
  'update_task',
  'update_status',
  'read_memory',
  'write_memory',
  'reserve_files',
  'release_files',
]
const cliPermissions = z.object({
  allow: z.array(z.string()).nullish(),
  ask: z.array(z.string()).nullish(),
  deny: z.array(z.string()).nullish(),
})
const agySettings = z.object({ toolPermission: z.string().optional(), permissions: cliPermissions.nullish() })

function antigravitySessionSettings(mode: Assignment['mode'], cwd: string) {
  let saved: z.infer<typeof agySettings> = {}
  try {
    saved = agySettings.parse(JSON.parse(readFileSync(agySettingsPath, 'utf8')))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT')
      throw Error('无法读取 Antigravity CLI 的权限设置，请检查 settings.json')
  }
  const permissions = saved.permissions
  const preset = saved.toolPermission
  return JSON.stringify({
    toolPermission: preset === 'strict' || preset === 'request-review' ? preset : 'proceed-in-sandbox',
    permissions: {
      allow: [
        ...new Set([
          ...(permissions?.allow ?? []),
          ...collaborationTools.map((tool) => 'mcp(harness_linker/' + tool + ')'),
        ]),
      ],
      ask: permissions?.ask ?? [],
      deny: [...new Set([...(permissions?.deny ?? []), ...(mode === 'read' ? [`write_file(${cwd})`] : [])])],
    },
  })
}
export function invocation(
  driver: Driver,
  exe: string,
  mode: 'read' | 'edit',
  prompt: string,
  cwd: string,
  selection: ModelSelection,
) {
  const edit = mode === 'edit'
  const selectionArgs = modelArgs(driver, exe, selection)
  switch (driver) {
    case 'codex':
      return {
        args: [
          'exec',
          '--ephemeral',
          '--sandbox',
          edit ? 'workspace-write' : 'read-only',
          '--color',
          'never',
          '--cd',
          cwd,
          '--skip-git-repo-check',
          ...selectionArgs,
          '-',
        ],
        stdin: prompt + '\n',
      }
    case 'agy':
      return {
        args: [
          ...selectionArgs,
          '--sandbox',
          '--mode',
          edit ? 'accept-edits' : 'plan',
          '--settings',
          antigravitySessionSettings(mode, cwd),
          '--input-format',
          'stream-json',
          '--output-format',
          'stream-json',
        ],
        stdin: JSON.stringify({ event: 'user', message: { content: prompt } }) + '\n',
      }
    case 'claude':
      return {
        args: [
          ...selectionArgs,
          '--print',
          '--output-format',
          'json',
          '--permission-mode',
          edit ? 'acceptEdits' : 'plan',
          '--max-turns',
          '32',
          '--allowedTools',
          collaborationTools.map((tool) => 'mcp__harness_linker__' + tool).join(','),
        ],
        stdin: prompt + '\n',
      }
  }
}
export function resultText(driver: Driver, output: string): string {
  if (driver === 'codex') return output.trim()
  if (driver === 'claude') {
    const result = JSON.parse(output)
    if (!result.is_error && typeof result.result === 'string') return result.result.trim()
  } else {
    for (const line of output.trim().split('\n').reverse()) {
      try {
        const msg = JSON.parse(line)
        if (
          msg.event === 'result' &&
          msg.result.status === 'SUCCESS' &&
          typeof msg.result.response === 'string'
        )
          return msg.result.response.trim()
      } catch {}
    }
  }
  throw Error('未收到可确认的结果')
}
// No credentials, inherited Node options, custom endpoints or parent thread IDs.
export function childEnvironment() {
  const env: NodeJS.ProcessEnv = {
    HOME: user,
    PATH: [...binRoots, '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':'),
    LANG: 'en_US.UTF-8',
    HARNESS_LINKER_WORKER: '1',
  }
  for (const k of ['USER', 'LOGNAME', 'TMPDIR', 'HARNESS_LINKER_HOME'])
    if (process.env[k]) env[k] = process.env[k]
  return env
}
