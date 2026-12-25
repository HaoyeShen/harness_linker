import { peer } from '../tests/clients.mjs'
import { join } from 'node:path'
import { parse as jsonc } from 'jsonc-parser'
import { existsSync, readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { parse as toml } from 'smol-toml'
import assert from 'node:assert/strict'

const app = join(homedir(), 'Applications/harness_linker.app')
const bin = join(app, 'Contents/MacOS/node')
const script = join(app, 'Contents/Resources/mcp.cjs')
const dir = mkdtempSync(join(tmpdir(), 'hl-installed-'))
const peers = []
try {
  execFileSync('codesign', ['--verify', '--deep', '--strict', app])
  for (const [part, label] of [
    ['.codex/config.toml', 'Codex'],
    ['Library/Application Support/Codex API Key/config.toml', 'Codex API Key'],
    ['.gemini/config/mcp_config.json', 'Antigravity'],
    ['.claude.json', 'Claude Code'],
    ['Library/Application Support/Claude/claude_desktop_config.json', 'Claude Desktop'],
    ['Library/Application Support/Code/User/mcp.json', 'VS Code'],
    ['.cursor/mcp.json', 'Cursor'],
    ['.gemini/settings.json', 'Gemini CLI'],
  ]) {
    if (!existsSync(join(homedir(), part))) continue
    const raw = readFileSync(join(homedir(), part), 'utf8')
    const group = part.endsWith('.toml')
      ? toml(raw).mcp_servers
      : jsonc(raw)[label === 'VS Code' ? 'servers' : 'mcpServers']
    if (!group?.harness_linker) continue
    const expected = { command: bin, args: [script, '--harness', label] }
    assert.equal(group.harness_linker.command, bin)
    assert.deepEqual(group.harness_linker.args, expected.args)
    const p = await peer(dir, label, expected)
    peers.push(p)
    const tools = await p.list()
    const worker = tools.tools.find((t) => t.name === 'start_team')?.inputSchema.properties?.workers?.items
    assert.equal(worker?.properties?.model?.type, 'string')
    assert.equal(worker?.properties?.reasoning_effort?.type, 'string')
    console.log(label, tools.tools.length, 'tools')
  }
  assert(peers.length >= 3, 'This test requires three configured clients')
  const [a, b, c] = peers
  const { project } = await a.call('create_project', { name: 'A', title: 'isolated' })
  await b.call('join_project', { project, name: 'B' })
  await c.call('join_project', { project, name: 'C' })
  for (const [i, p] of peers.slice(3).entries()) {
    await p.call('join_project', { project, name: 'extra-' + i })
    await p.call('send_message', { text: 'joined-' + i })
  }
  const { id: task } = await a.call('create_task', { title: 'check', assignee: 'C' })
  await c.call('claim_task', { task })
  await c.call('update_task', { task, state: 'review', progress: 98 })
  await b.call('review_task', { task, approve: true })
  await b.call('send_message', { to: 'A', text: 'verified' })
  const snapshot = await a.call('sync')
  assert.equal(snapshot.events.at(-1).text, 'verified')
  assert.equal(snapshot.tasks[0].progress, 100)
  assert.equal(snapshot.agents.length, peers.length)
  for (const [i, p] of peers.slice(3).entries()) {
    const x = await p.call('sync')
    assert.equal(x.tasks[0].state, 'done')
    assert(!x.events.some((e) => e.text === 'verified'))
    assert(snapshot.events.some((e) => e.text === 'joined-' + i))
  }
  const options = await a.call('team_options')
  console.log(options.drivers.map((d) => [d.driver, d.available, d.enabled]))
  console.log('Installed MCP smoke test passed. No model requests.')
} finally {
  await Promise.all(peers.map((p) => p.close()))
  rmSync(dir, { recursive: true, force: true })
}
