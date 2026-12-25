import { DatabaseSync } from 'node:sqlite'
import { build } from 'esbuild'
import { mkdtempSync, realpathSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { peer } from './clients.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

async function mock(t) {
  const dir = mkdtempSync(join(tmpdir(), 'hl test-auto-'))
  const bundle = join(dir, 'mcp.cjs')
  // Test-only compilation hardwires driver paths to fixtures. Never invoke live CLIs in npm test.
  const drivers = ['codex', 'agy', 'claude']
  for (const id of drivers) {
    const cmd =
      '#!/bin/sh\nexec "' +
      process.execPath +
      '" "' +
      resolve('tests/fake-cli.mjs') +
      '" "' +
      bundle +
      '" ' +
      id +
      ' "$@"\n'
    writeFileSync(join(dir, id), cmd, { mode: 0o700 })
  }
  await build({
    entryPoints: ['src/mcp.ts', 'src/runner.ts'],
    platform: 'node',
    bundle: true,
    format: 'cjs',
    outExtension: { '.js': '.cjs' },
    outdir: dir,
    plugins: [
      {
        name: 'stub',
        setup(b) {
          b.onLoad({ filter: /launchers\.ts$/ }, ({ path }) => {
            const contents = readFileSync(path, 'utf8')
              .replace(
                /export function resolveDriver[^]*?\n\}/,
                'export function resolveDriver(driver:Driver){return join(' + JSON.stringify(dir) + ',driver)}',
              )
              .replace(
                /^const agySettingsPath = .+$/m,
                'const agySettingsPath = ' + JSON.stringify(join(dir, 'agy-settings.json')),
              )
            if (contents.includes('paths.push')) throw Error('Live drivers not allowed')
            return { contents, loader: 'ts' }
          })
        },
      },
    ],
  })
  const connect = () => peer(dir, 'Local', { command: process.execPath, args: [bundle, '--harness', 'Local'] })
  const p = await connect()
  t.after(async () => {
    await p.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const request = { title: '虚构团队', goal: '协作测试', workspace: dir }
  return { p, request, connect, dir }
}
async function wait(p, until) {
  const events = []
  for (let i = 0; i < 70; i++) {
    const s = await p.call('sync')
    events.push(...s.events)
    if (until(s)) return { ...s, events }
    await delay(120)
  }
  assert.fail('team timeout')
}
const idle = (s) => s.runs.every((r) => !['queued', 'running', 'stopping'].includes(r.state))
test('one lead starts three mock official CLI adapters, peers join, send, report, return and follow up', async (t) => {
  const { p, request, dir } = await mock(t)
  const opt = await p.call('team_options')
  assert.equal(opt.drivers.length, 3)
  await assert.rejects(p.call('start_team', { ...request, workspace: '/' }))
  const r = await p.call('start_team', {
    ...request,
    workers: ['codex', 'agy', 'claude'].map((driver) => ({ driver, task: '联调 ' + driver })),
  })
  assert.equal(r.members.length, 3)
  await assert.rejects(p.call('start_team', request), /进行中/)
  const s = await wait(p, idle)
  for (const run of s.runs) {
    const args = JSON.parse(readFileSync(join(dir, 'args-' + run.task + '.json'), 'utf8'))
    assert(!args.includes('--model') && !args.includes('--effort') && !args.includes('-c'))
  }
  assert(
    s.runs.every((r) => r.state === 'finished'),
    JSON.stringify(s.runs),
  )
  assert(s.tasks.every((t) => t.state === 'review' && t.progress === 95))
  assert.equal(s.events.filter((e) => e.type === 'message' && e.kind === 'handoff').length, 3)
  assert(s.events.some((e) => e.recipient === '组长'))
  await p.call('review_task', { task: s.tasks[0].id, approve: true })
  await p.call('follow_up', { member: 'codex', task: '复查' })
  const final = await wait(p, idle)
  assert.equal(final.runs.length, 4)
  assert.equal(final.tasks[0].state, 'review')
})

test('per-worker model and effort reach CLI flags, persist on follow-up, and reject invalid settings', async (t) => {
  const { p, request, dir } = await mock(t)
  const readArgs = (task) => JSON.parse(readFileSync(join(dir, 'args-' + task + '.json'), 'utf8'))
  const valueOf = (args, flag) => {
    const index = args.indexOf(flag)
    return index === -1 ? undefined : args[index + 1]
  }
  const workers = [
    { driver: 'codex', task: '独立核对', model: 'test-codex', reasoning_effort: 'xhigh' },
    { driver: 'agy', task: 'TEST_MODEL_UNAVAILABLE', model: 'test-agy', reasoning_effort: 'medium' },
    { driver: 'claude', task: '独立验收', model: 'test-claude', reasoning_effort: 'high' },
  ]
  await assert.rejects(
    p.call('start_team', { ...request, workers: [{ ...workers[1], reasoning_effort: 'ultra' }] }),
    /推理强度可填/,
  )
  await assert.rejects(p.call('start_team', { ...request, workers: [{ ...workers[0], model: '--oss' }] }))
  const db = new DatabaseSync(join(dir, 'linker.sqlite'), { readOnly: true })
  try {
    assert.equal(db.prepare('SELECT count(*) n FROM projects').get().n, 0)
  } finally {
    db.close()
  }
  const r = await p.call('start_team', { ...request, workers })
  const s = await wait(p, idle)
  for (const [i, w] of workers.entries()) {
    const { task, model, reasoning_effort } = r.members[i]
    const run = s.runs.find((run) => run.task === task)
    const args = readArgs(task)
    assert.equal(model, w.model)
    assert.equal(reasoning_effort, w.reasoning_effort)
    assert.equal(run.model, w.model)
    assert.equal(run.reasoning_effort, w.reasoning_effort)
    assert.equal(valueOf(args, '--model'), w.model)
    assert.equal(valueOf(args, '--effort'), w.reasoning_effort)
    assert.equal(run.state, w.driver === 'agy' ? 'failed' : 'finished')
  }
  assert(s.events.some((e) => e.text.includes('CLI 不接受指定的模型或推理强度')))
  writeFileSync(join(dir, 'legacy-codex'), '')
  const follow = await p.call('follow_up', { member: 'codex', task: '复查' })
  const final = await wait(p, idle)
  const args = readArgs(follow.task)
  assert.equal(valueOf(args, '--model'), 'test-codex')
  assert.equal(valueOf(args, '--effort'), undefined)
  assert.equal(valueOf(args, '-c'), 'model_reasoning_effort="xhigh"')
  assert.equal(final.runs[0].state, 'finished')
})

test('Antigravity short names resolve to base model IDs and tier conflicts are reported', async (t) => {
  const { p, request, dir } = await mock(t)
  const opt = await p.call('team_options')
  const agy = opt.drivers.find((d) => d.driver === 'agy')
  const { members } = await p.call('start_team', {
    ...request,
    workers: [
      { driver: 'agy', name: 'helium', model: 'helium', reasoning_effort: 'low', task: '复核' },
      { driver: 'agy', name: 'hydrogen', model: 'hydrogen', reasoning_effort: 'medium', task: '复核' },
      {
        driver: 'agy',
        name: 'conflict',
        model: 'gemini-helium-high',
        reasoning_effort: 'low',
        task: 'TEST_AGY_EFFORT_CONFLICT',
      },
    ],
  })
  assert.equal(agy.model_aliases.helium, 'gemini-helium')
  assert.equal(agy.model_aliases.hydrogen, 'gemini-4-hydrogen')
  const final = await wait(p, idle)
  const expectedModels = ['gemini-helium', 'gemini-4-hydrogen', 'gemini-helium-high']
  for (const [i, member] of members.entries()) {
    const model = expectedModels[i]
    const args = JSON.parse(readFileSync(join(dir, 'args-' + member.task + '.json'), 'utf8'))
    const run = final.runs.find((r) => r.task === member.task)
    assert.deepEqual(args.slice(0, 4), ['--model', model, '--effort', i === 1 ? 'medium' : 'low'])
    assert.equal(member.model, model)
    assert.equal(run.model, model)
    assert.equal(run.state, i === 2 ? 'failed' : 'finished')
  }
  assert(final.events.some((e) => e.text.includes('自带的强度与「low」冲突')))
})

test('an Antigravity headless terminal denial is distinguished from an MCP approval error', async (t) => {
  const { p, request } = await mock(t)
  const { members } = await p.call('start_team', {
    ...request,
    workers: [
      { driver: 'agy', name: 'terminal', task: 'TEST_AGY_BASH_CONFIRMATION' },
      { driver: 'agy', name: 'mcp', task: 'TEST_AGY_MCP_CONFIRMATION' },
    ],
  })
  const final = await wait(p, idle)
  assert(final.runs.every((r) => r.state === 'failed'))
  for (const member of members) {
    assert(final.events.some((e) => e.ref === member.task && e.type === 'presence'))
  }
  assert.match(
    final.tasks.find((t) => t.id === members[0].task).note,
    /无界面会话拒绝了终端工具（Bash）（1 轮）/,
  )
  assert.match(final.tasks.find((t) => t.id === members[1].task).note, /请检查原应用的权限与沙箱/)
})

test('Antigravity enables sandboxed terminal without granting workspace writes to read workers', async (t) => {
  const { p, request, dir } = await mock(t)
  const file = join(dir, 'agy-settings.json')
  const saved = {
    permissions: {
      allow: ['mcp(other/info)'],
      ask: ['command(npm test)'],
      deny: ['write_file(/private/tmp/private)'],
    },
  }
  writeFileSync(file, JSON.stringify(saved))
  const { members } = await p.call('start_team', {
    ...request,
    workers: [
      { driver: 'agy', name: 'reader', task: '复核文件' },
      { driver: 'agy', name: 'editor', mode: 'edit', task: '实现分工' },
    ],
  })
  const readArgs = (task) => JSON.parse(readFileSync(join(dir, 'args-' + task + '.json'), 'utf8'))
  const session = (args) => JSON.parse(args[args.indexOf('--settings') + 1])
  const initial = await wait(p, idle)
  assert(initial.runs.every((run) => run.state === 'finished'))
  for (const { task, mode } of members) {
    const args = readArgs(task)
    assert(args.includes('--sandbox'))
    assert.equal(args[args.indexOf('--mode') + 1], mode === 'read' ? 'plan' : 'accept-edits')
    const settings = session(args)
    assert.equal(settings.toolPermission, 'proceed-in-sandbox')
    assert(settings.permissions.allow.includes('mcp(other/info)'))
    assert.deepEqual(settings.permissions.ask, saved.permissions.ask)
    assert.deepEqual(settings.permissions.deny, [
      ...saved.permissions.deny,
      ...(mode === 'read' ? [`write_file(${realpathSync(dir)})`] : []),
    ])
  }
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), saved)

  for (const toolPermission of ['strict', 'request-review']) {
    const restricted = { ...saved, toolPermission }
    writeFileSync(file, JSON.stringify(restricted))
    const next = await p.call('follow_up', { member: 'reader', task: '复查' })
    const final = await wait(p, idle)
    assert.equal(final.runs[0].state, 'finished')
    assert.equal(session(readArgs(next.task)).toolPermission, toolPermission)
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), restricted)
  }
})

test('failure, cancellation, reconnect and retained history', async (t) => {
  const { p, request, connect } = await mock(t)
  const { project } = await p.call('start_team', {
    ...request,
    workers: [
      { driver: 'agy', task: 'TEST_HANG' },
      { driver: 'codex', task: 'TEST_FAIL' },
    ],
  })
  await wait(p, (s) => s.runs.some((r) => r.state === 'failed'))
  await p.close()
  const lead = await connect()
  try {
    await lead.call('join_project', { project, name: '组长', resume: true })
    await lead.call('stop_team')
    const done = await wait(lead, idle)
    assert(done.runs.some((r) => r.state === 'cancelled'))
    assert(done.tasks.every((t) => t.state === 'blocked'))
  } finally {
    await lead.close()
  }
})
test('sleep gap: a stale heartbeat does not revoke a live supervisor or a peer update', async (t) => {
  const { p, request, dir } = await mock(t)
  const r = await p.call('start_team', { ...request, workers: [{ driver: 'agy', task: 'TEST_HANG' }] })
  await wait(p, (s) => s.runs[0]?.state === 'running')
  const db = new DatabaseSync(join(dir, 'linker.sqlite'))
  try {
    const stale = Date.now() - 125000
    db.prepare('UPDATE runs SET seen=? WHERE project=?').run(stale, r.project)
    assert(db.prepare('SELECT pid FROM supervisors WHERE task=?').get(r.members[0].task).pid > 0)
    await assert.rejects(p.call('start_team', request), /进行中/)
    assert.equal((await p.call('sync')).runs[0].state, 'running')
    await p.call('stop_team')
    assert.equal((await wait(p, idle)).runs[0].state, 'cancelled')
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM supervisors').get().n, 0)
  } finally {
    db.close()
  }
})
test('per-driver and master switches refuse new metered runs, with no partial projects', async (t) => {
  const { p, request, dir } = await mock(t)
  const db = new DatabaseSync(join(dir, 'linker.sqlite'))
  try {
    db.exec("INSERT INTO preferences VALUES ('launch.auto','off')")
    assert.equal((await p.call('team_options')).enabled, false)
    await assert.rejects(p.call('start_team', request), /关闭/)
    db.exec("UPDATE preferences SET value='on'; INSERT INTO preferences VALUES ('launch.agy','off')")
    await assert.rejects(
      p.call('start_team', {
        ...request,
        workers: [
          { driver: 'codex', task: '1' },
          { driver: 'agy', task: '2' },
        ],
      }),
      /停用/,
    )
    assert.equal(db.prepare('SELECT count(*) n FROM projects').get().n, 0)
    const r = await p.call('start_team', request)
    assert.deepEqual(
      r.members.map((m) => m.driver),
      ['codex', 'claude'],
    )
    await wait(p, idle)
  } finally {
    db.close()
  }
})
