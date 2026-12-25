import { createInterface } from 'node:readline'
import { z } from 'zod'
import { inspect, configure, custom } from './config.js'
import { cancel, recover, options } from './teams.js'
import { Store } from './store.js'
import { type Op, code } from './schemas.js'

process.umask(0o077)
const cli = process.argv[2]
if (cli) {
  if (cli === '--inspect') console.log(JSON.stringify(inspect()))
  else if (cli === '--config') console.log(custom())
  else if (cli === '--install' || cli === '--remove') {
    for (const id of process.argv.slice(3)) console.log(id, configure(id, cli === '--install'))
  } else throw Error('Unknown command')
} else start()

function start() {
  const store = new Store('console')
  let selected = store.transaction(
    () =>
      store.row("SELECT id FROM projects JOIN preferences ON id=value WHERE key='selected'")?.id ??
      store.row('SELECT id FROM projects ORDER BY created DESC LIMIT 1')?.id ??
      store.create('我的项目', ''),
  )
  let limit = 150
  let connectors = inspect()
  let last = ''
  function output(v: unknown) {
    process.stdout.write(JSON.stringify(v) + '\n')
  }
  function refresh(force = false) {
    const now = Date.now()
    const rev = store.row('PRAGMA data_version')!.data_version
    const sig = [rev, Math.floor(now / 5000), selected].join('/')
    if (!force && sig === last) return
    last = sig
    recover(store)
    const snapshot = store.snapshot(selected, limit)
    const active = store.row(
      "SELECT project FROM runs WHERE state IN ('running','queued','stopping') ORDER BY task DESC LIMIT 1",
    )?.project
    output({ snapshot: { ...snapshot, connectors, custom: custom(), limit, active, options: options(store) } })
  }
  const title = z.string().trim().min(1).max(120)
  const goal = z.string().trim().max(2000)
  function action(op: string, a: Record<string, any>) {
    switch (op) {
      case 'refresh':
        connectors = inspect()
        break
      case 'configure':
        configure(z.string().parse(a.id), z.boolean().parse(a.install))
        connectors = inspect()
        break
      case 'select':
        selected = store.project(code.parse(a.project)).id
        limit = 150
        break
      case 'more':
        limit += 150
        break
      case 'create':
        selected = store.transaction(() => store.create(title.parse(a.title), goal.parse(a.goal)))
        limit = 150
        break
      case 'edit':
        store.transaction(() => {
          store.run(
            'UPDATE projects SET title=?,goal=? WHERE id=?',
            title.parse(a.title),
            goal.parse(a.goal),
            selected,
          )
          store.event(selected, '控制台', 'project', '更新了项目信息')
        })
        break
      case 'switch_driver': {
        const key = z.enum(['auto', 'codex', 'agy', 'claude']).parse(a.key)
        store.run(
          'INSERT OR REPLACE INTO preferences VALUES(?,?)',
          'launch.' + key,
          z.boolean().parse(a.enabled) ? 'on' : 'off',
        )
        break
      }
      case 'stop':
        store.transaction(() => cancel(store, selected, '控制台'))
        break
      case 'pause':
        store.transaction(() => {
          const paused = z.boolean().parse(a.paused)
          if (paused) cancel(store, selected, '控制台')
          store.run('UPDATE projects SET paused=? WHERE id=?', paused ? 1 : 0, selected)
          store.event(selected, '控制台', 'project', paused ? '暂停了协作' : '恢复了协作')
        })
        break
      default:
        if (
          ![
            'create_task',
            'update_task',
            'assign_task',
            'review_task',
            'send_message',
            'write_memory',
            'release_files',
          ].includes(op)
        )
          throw Error('未知操作')
        store.act(op as Op, a, { consoleProject: selected })
    }
  }
  refresh(true)
  const timer = setInterval(() => {
    try {
      refresh()
    } catch {
      output({ error: '无法刷新项目' })
    }
  }, 650)
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
  input.on('line', (line) => {
    let request = ''
    try {
      const msg = JSON.parse(line)
      request = msg.request
      if (msg.project && msg.project !== selected && msg.op !== 'select') throw Error('项目已切换，请重试')
      action(msg.op, msg.args ?? {})
      if (msg.op === 'create' || msg.op === 'select')
        store.run("INSERT OR REPLACE INTO preferences VALUES('selected',?)", selected)
      refresh(true)
      output({ request, ok: true })
    } catch (e) {
      output({
        request,
        error: e instanceof z.ZodError ? '请核对必填项和长度' : e instanceof Error ? e.message : '操作失败',
      })
    }
  })
  input.on('close', () => {
    clearInterval(timer)
    store.db.close()
  })
}
