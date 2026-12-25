import { peer } from './clients.mjs'
import assert from 'node:assert/strict'
import { existsSync, writeFileSync, writeSync } from 'node:fs'
import { dirname, join } from 'node:path'
const [bundle, driver, ...args] = process.argv.slice(2)
const label = { codex: 'Codex', agy: 'Antigravity', claude: 'Claude Code' }[driver]
if (driver === 'codex' && args.join(' ') === 'exec --help') {
  const flag = existsSync(join(dirname(bundle), 'legacy-codex'))
    ? '-c, --config <key=value>'
    : '--effort <LEVEL>'
  console.log('Options:\n  ' + flag)
  process.exit(0)
}
let raw = ''
for await (const chunk of process.stdin) {
  raw += chunk
  if (driver === 'agy' && raw.includes('\n')) break
}
if (driver === 'agy') {
  assert(!args.includes('--print'))
  const settings = JSON.parse(args[args.indexOf('--settings') + 1])
  assert(settings.permissions.allow.includes('mcp(harness_linker/join_worker)'))
  assert(!settings.permissions.allow.some((t) => t.includes('*') || t.includes('start_team')))
}
const prompt = driver === 'agy' ? JSON.parse(raw).message.content : raw
const task = prompt.match(/已领取 #(\d+)/)[1]
writeFileSync(join(dirname(bundle), 'args-' + task + '.json'), JSON.stringify(args))
if (driver === 'agy' && args[args.indexOf('--mode') + 1] === 'plan') {
  assert(args.includes('--sandbox'))
  assert.match(prompt, /在终端沙箱内执行只读命令/)
  assert.match(prompt, /不要修改项目文件/)
}
if (driver === 'agy' && prompt.includes('TEST_AGY_EFFORT_CONFLICT')) {
  const model = args[args.indexOf('--model') + 1]
  const effort = args[args.indexOf('--effort') + 1]
  const error = `invalid model selection (--model "${model}" --effort "${effort}"): --model ${model} conflicts with --effort=${effort}`
  writeSync(1, JSON.stringify({ event: 'result', result: { status: 'ERROR', error } }) + '\n')
  process.exit(1)
}
assert.equal(
  args.some((a) => a.startsWith('--dangerously')),
  false,
)
if (prompt.includes('TEST_HANG')) await new Promise((r) => setTimeout(r, 60000))
if (prompt.includes('TEST_FAIL')) process.exit(13)
if (prompt.includes('TEST_MODEL_UNAVAILABLE')) {
  console.error('invalid model selection')
  process.exit(13)
}
const ticket = prompt.match(/ticket 为 ([a-zA-Z0-9_-]+)/)[1]
const p = await peer(process.env.HARNESS_LINKER_HOME, label, {
  command: process.execPath,
  args: [bundle, '--harness', label],
})
try {
  const data = await p.call('join_worker', { ticket })
  await assert.rejects(p.call('join_worker', { ticket }))
  const nested = await p
    .call('start_team', { title: '禁止递归', workspace: process.cwd(), goal: 'block' })
    .then(
      () => false,
      () => true,
    )
  assert(nested)
  const group = await p.call('sync')
  assert(group.agents.length >= 2)
  const deniedTool = {
    TEST_AGY_BASH_CONFIRMATION: 'run_command',
    TEST_AGY_MCP_CONFIRMATION: 'call_mcp_tool',
  }[prompt.match(/TEST_AGY_(?:BASH|MCP)_CONFIRMATION/)?.[0]]
  if (driver === 'agy' && deniedTool) {
    const step = {
      step_type: 'tool',
      tool_name: deniedTool,
      tool_info: { error: { type: 'PERMISSION_DENIED', message: 'Tool confirmation required' } },
    }
    const result = { status: 'ERROR', num_turns: 1, error: 'Tool confirmation unavailable in headless mode' }
    writeSync(1, JSON.stringify({ event: 'step_update', step_update: step }) + '\n')
    writeSync(1, JSON.stringify({ event: 'result', result }) + '\n')
    await p.close()
    process.exit(0)
  }
  await p.call('update_task', { task: data.task, progress: 55, note: '核对中' })
  await p.call('send_message', { text: driver + ' 已接入' })
  if (driver === 'codex') await p.call('send_message', { text: '联调完成', to: '组长' })
  await p.call('update_task', { task: data.task, state: 'review', progress: 95, note: '完成验证' })
  const result = 'HL_READY\n' + driver + ' accepted'
  console.log(
    driver === 'codex'
      ? result
      : JSON.stringify(
          driver === 'agy' ? { event: 'result', result: { status: 'SUCCESS', response: result } } : { result },
        ),
  )
} finally {
  await p.close()
}
