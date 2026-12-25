import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { peer } from './clients.mjs'
import { setTimeout as delay } from 'node:timers/promises'
import { parse as toml } from 'smol-toml'
import { parse as jsonc } from 'jsonc-parser'

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'hl test-'))
  const peers = []
  t.after(async () => {
    await Promise.all(peers.map((p) => p.close()))
    rmSync(dir, { recursive: true, force: true })
  })
  const connect = async (label) => {
    const p = await peer(dir, label)
    peers.push(p)
    return p
  }
  return { dir, connect }
}
async function team(t) {
  const { dir, connect } = setup(t)
  const [a, b, c] = await Promise.all(['Codex', 'Claude', 'Antigravity'].map(connect))
  const { project } = await a.call('create_project', { title: '联调', name: '架构' })
  await Promise.all([
    b.call('join_project', { project, name: '前端' }),
    c.call('join_project', { project, name: '后端' }),
  ])
  return { a, b, c, dir, connect, project }
}

test('three independent MCP connections, scoped inbox, reply, cursor, long poll and resume', async (t) => {
  const { a, b, c, connect, project } = await team(t)
  const tools = await a.list()
  assert.equal(tools.tools.length, 20)
  assert.equal((await a.call('sync')).agents.length, 3)
  await assert.rejects(a.call('send_message', { text: 'x', sender: 'someone' }))
  const group = await a.call('send_message', { text: '任务开始' })
  const dm = await b.call('send_message', { text: '🔒', to: '后端' })
  const reply = await c.call('send_message', { text: '已收到', to: '前端', reply_to: dm.id })
  await assert.rejects(c.call('send_message', { text: '不应公开', reply_to: dm.id }))
  assert.deepEqual(
    (await a.call('sync')).events.map((e) => e.id),
    [group.id],
  )
  assert((await b.call('sync')).events.some((e) => e.id === reply.id))
  const wait = b.call('sync', { wait_seconds: 4 })
  await delay(200)
  await a.call('send_message', { text: 'wake', to: '前端' })
  assert.equal((await wait).events[0].text, 'wake')
  assert.equal((await b.call('sync')).events.length, 0)
  await b.close()
  await a.call('send_message', { text: 'mail', to: '前端' })
  const reconnect = await connect('Claude')
  await assert.rejects(reconnect.call('join_project', { project, name: '前端' }), /resume/)
  await reconnect.call('join_project', { project, name: '前端', resume: true })
  assert((await reconnect.call('sync')).events.some((e) => e.text === 'mail'))
  await reconnect.call('leave_project')
  await assert.rejects(reconnect.call('sync'), /handle/)
})

test('atomic claims, progress, assignment, dependency, conflict detection, review', async (t) => {
  const { a, b, c } = await team(t)
  const { id: task } = await a.call('create_task', { title: 'API' })
  const { id: dep } = await a.call('create_task', { title: '测试', depends_on: [task], assignee: '前端' })
  await assert.rejects(b.call('claim_task', { task: dep }), /先完成/)
  const result = await Promise.allSettled([b.call('claim_task', { task }), c.call('claim_task', { task })])
  assert.equal(result.filter((r) => r.status === 'fulfilled').length, 1)
  const winner = result[0].status === 'fulfilled' ? b : c
  await winner.call('update_task', { task, progress: 45, note: '迁移中' })
  await assert.rejects(winner.call('update_task', { task, version: 2, state: 'done' }), /更新/)
  await winner.call('update_task', { task, state: 'review', progress: 100 })
  await assert.rejects(winner.call('review_task', { task, approve: true }), /他人/)
  await a.call('review_task', { task, approve: false, note: '修复' })
  await winner.call('update_task', { task, state: 'review' })
  await a.call('review_task', { task, approve: true })
  await b.call('claim_task', { task: dep })
  await b.call('assign_task', { task: dep, assignee: '后端' })
  assert.equal((await c.call('claim_task', { task: dep })).owner, '后端')
  assert.equal((await c.call('sync')).tasks.find((x) => x.id === task).progress, 100)
})
test('memory versions, directory conflicts, batch rollback, project isolation', async (t) => {
  const { a, b, c, connect } = await team(t)
  await c.call('write_memory', { title: '接口', text: '版本 1' })
  await assert.rejects(b.call('write_memory', { title: '接口', text: '意外覆盖' }), /更新/)
  assert.equal((await a.call('read_memory', { query: '版本' })).length, 1)
  await b.call('write_memory', { title: '接口', text: '版本 2', version: 1 })
  assert.equal((await c.call('read_memory', { title: '接口' })).version, 2)
  await b.call('reserve_files', { paths: ['src/ui/'] })
  await assert.rejects(a.call('reserve_files', { paths: ['free', 'SRC/ui/page.ts'] }), /占用/)
  assert.equal((await a.call('sync')).files.length, 1)
  await assert.rejects(a.call('reserve_files', { paths: ['src'] }))
  await assert.rejects(a.call('release_files', { paths: ['src/ui'] }))
  await assert.rejects(a.call('reserve_files', { paths: ['../x'] }))
  await b.call('release_files', { paths: ['src/ui'] })
  const d = await connect('Codex')
  const { id: task } = await a.call('create_task', { title: '仅当前项目' })
  await d.call('create_project', { title: '独立', name: '另一个' })
  assert.equal((await d.call('sync')).notes.length, 0)
  await assert.rejects(d.call('claim_task', { task }), /不存在/)
  await assert.rejects(d.call('send_message', { to: '前端', text: '测试' }), /成员/)
})
test('native console pipe, pause/resume, status and persistence', async (t) => {
  const { dir, a, project } = await team(t)
  const proc = spawn(process.execPath, ['build/control.cjs'], {
    env: { ...process.env, HARNESS_LINKER_HOME: dir, HARNESS_LINKER_CONFIG_ROOT: dir },
  })
  t.after(() => proc.stdin.end())
  const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]()
  const next = async () => JSON.parse((await lines.next()).value)
  assert.equal((await next()).snapshot.project.id, project)
  const cmd = async (op, args) => {
    proc.stdin.write(JSON.stringify({ op, args, request: 'test', project }) + '\n')
    let snapshot
    for (;;) {
      const msg = await next()
      if (msg.snapshot) snapshot = msg.snapshot
      if (msg.request) {
        assert(msg.ok, msg.error)
        return snapshot
      }
    }
  }
  await cmd('pause', { paused: true })
  await assert.rejects(a.call('send_message', { text: 'paused' }), /暂停/)
  await cmd('pause', { paused: false })
  await a.call('update_status', { status: 'blocked', detail: '等待决策' })
  const result = await cmd('send_message', { text: '继续', to: '架构' })
  assert.equal(result.agents.find((x) => x.name === '架构').detail, '等待决策')
  assert.equal((await a.call('sync')).events.at(-1).text, '继续')
})
test('config merge and removal preserve TOML, JSONC, comments, old servers and backups', (t) => {
  const { dir } = setup(t)
  const run = (...args) =>
    execFileSync(process.execPath, ['build/control.cjs', ...args], {
      env: { ...process.env, HARNESS_LINKER_HOME: dir, HARNESS_LINKER_CONFIG_ROOT: dir },
      stdio: 'pipe',
    })
  mkdirSync(join(dir, '.codex'))
  const f = join(dir, '.codex/config.toml')
  const old = '# Existing\n[mcp_servers.other]\ncommand = "example"\n'
  writeFileSync(f, old)
  const g = join(dir, '.claude.json')
  writeFileSync(g, '{\n// hi\n"mcpServers":{"other":{"command":"x"}},\n}')
  run('--install', 'codex', 'claude', 'agy')
  run('--install', 'codex')
  assert.equal(toml(readFileSync(f, 'utf8')).mcp_servers.harness_linker.args.at(-1), 'Codex')
  assert.equal(jsonc(readFileSync(g, 'utf8')).mcpServers.other.command, 'x')
  assert.equal(readdirSync(join(dir, 'backups')).length, 2)
  run('--remove', 'codex', 'claude', 'agy')
  assert.equal(readFileSync(f, 'utf8'), old)
  assert(readFileSync(g, 'utf8').includes('// hi'))
  writeFileSync(f, '[mcp_servers.harness_linker]\ncommand="different"')
  assert.throws(() => run('--install', 'codex'), /同名/)
  assert(readFileSync(f, 'utf8').includes('different'))
})

test('closing and reopening both desktop MCP transports preserves setup, membership and unread messages', async (t) => {
  const { dir } = setup(t)
  const env = { ...process.env, HARNESS_LINKER_HOME: dir, HARNESS_LINKER_CONFIG_ROOT: dir }
  execFileSync(process.execPath, ['build/control.cjs', '--install', 'codex', 'agy'], { env })
  const files = [join(dir, '.codex/config.toml'), join(dir, '.gemini/config/mcp_config.json')]
  const before = files.map((file) => readFileSync(file, 'utf8'))
  const cfg = [toml(before[0]).mcp_servers.harness_linker, JSON.parse(before[1]).mcpServers.harness_linker]
  const consoleSnapshot = () => {
    const frame = JSON.parse(
      execFileSync(process.execPath, ['build/control.cjs'], { env, input: '', encoding: 'utf8' })
        .trim()
        .split('\n')[0],
    )
    const installed = frame.snapshot.connectors
      .filter((x) => x.state === 'installed')
      .map((x) => x.label)
      .sort()
    assert.deepEqual(installed, ['Antigravity', 'Codex'])
    return frame.snapshot
  }
  assert.equal(consoleSnapshot().clients.length, 0)
  const live = new Set()
  async function start(index) {
    const p = await peer(dir, cfg[index].args.at(-1), cfg[index])
    live.add(p)
    await p.call('team_options')
    return p
  }
  t.after(async () => Promise.all([...live].map((p) => p.close())))
  const a = await start(0),
    b = await start(1)
  const { project } = await a.call('create_project', { name: '组长', title: '启动验证' })
  await b.call('join_project', { project, name: '队友' })
  assert.deepEqual(consoleSnapshot().clients.sort(), ['Antigravity', 'Codex'])
  await b.close()
  assert.deepEqual(consoleSnapshot().clients, ['Codex'])
  await a.call('send_message', { to: '队友', text: '离线交接' })
  await a.close()
  const offline = consoleSnapshot()
  assert.deepEqual(offline.clients, [])
  assert(offline.agents.every((a) => !a.online))
  const b2 = await start(1)
  await b2.call('join_project', { project, name: '队友', resume: true })
  assert((await b2.call('sync')).events.some((e) => e.text === '离线交接'))
  const a2 = await start(0)
  await a2.call('join_project', { project, name: '组长', resume: true })
  assert.deepEqual(consoleSnapshot().clients.sort(), ['Antigravity', 'Codex'])
  assert.deepEqual(
    files.map((file) => readFileSync(file, 'utf8')),
    before,
  )
})
