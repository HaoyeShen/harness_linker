import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import { Store } from './store.js'
import {
  antigravityModelAliases,
  assignment,
  childEnvironment,
  drivers,
  labels,
  reasoningEfforts,
  resolveDriver,
  resolveModelId,
  validateReasoningEffort,
  workspace,
  type Assignment,
} from './launchers.js'
import { code, name } from './schemas.js'

const allowedName = name.refine((n) => n !== '控制台' && n !== '全体')
const handle = code
const timeout = z.number().int().min(1).max(30).default(12)
export const teamTools = {
  team_options: z.strictObject({}),
  start_team: z.strictObject({
    title: z.string().trim().min(1).max(120),
    goal: z.string().trim().min(1).max(2000),
    workspace: z.string().trim().min(1).max(1024),
    leader: allowedName.default('组长'),
    workers: z.array(assignment).min(1).max(3).optional(),
    timeout_minutes: timeout,
  }),
  join_worker: z.strictObject({ ticket: code }),
  follow_up: z.strictObject({
    handle,
    member: name,
    task: z.string().trim().min(1).max(2000),
    timeout_minutes: timeout,
  }),
  stop_team: z.strictObject({ handle }),
}
export type TeamTool = keyof typeof teamTools
export const descriptions: Record<TeamTool, string> = {
  team_options:
    'List available official CLI teammates, their reasoning effort names, and supported Antigravity model aliases. For other Antigravity model IDs see agy models. Does not contact any model.',
  start_team:
    'When the user requests harness_linker collaboration, use this once from the lead session. Starts real local CLI teammates (uses their model quotas). Supply an absolute user-approved project workspace and 1–3 complementary assignments. If the user specifies a worker model or reasoning effort, put it in that assignment’s model or reasoning_effort field. CLI and account limits still apply. Default is a cross-harness read-only review. Share only the task, never secrets. You remain the working lead: do your part, use sync to monitor, respond and verify results before finishing.',
  join_worker:
    'Use only inside an automatically assigned worker session. Redeem the single-use ticket to obtain your handle and active task. Then use sync, send_message and update_task. Never launch other agents.',
  follow_up:
    'Lead only: send a specific follow-up to an already exited automatic teammate. Starts another metered CLI turn with its previous handoff and the same model and reasoning effort overrides. At most 3 total turns per teammate. Use only within the original assignment and user authorization. Never blindly retry a blocked worker.',
  stop_team: 'Lead only: stop the active CLI teammates for this project. No further prompts are submitted.',
}
const nonce = () => randomBytes(18).toString('base64url')
export function cancel(s: Store, project: string, actor: string) {
  const n = s.run(
    "UPDATE runs SET state='stopping', ticket='' WHERE project=? AND state IN ('queued','running')",
    project,
  ).changes
  if (n) s.event(project, actor, 'team', '请求停止自动协作')
  return { stopping: n }
}
export function recover(s: Store) {
  const rows = s.rows(
    "SELECT runs.*,supervisors.pid FROM runs LEFT JOIN supervisors USING(task) WHERE state IN ('queued','running','stopping') AND seen<?",
    Date.now() - 45000,
  )
  if (!rows.length) return
  s.transaction(() => {
    for (const r of rows) {
      const now = Date.now()
      // On wake the UI may run before the supervisor has refreshed its lease.
      // Never signal a PID read from storage. Probe only for process existence.
      if (r.pid && now < r.deadline + 86400000) {
        try {
          process.kill(r.pid, 0)
          continue
        } catch {}
      }
      if (
        !s.run(
          "UPDATE runs SET state='failed',ticket='' WHERE task=? AND seen=? AND state=?",
          r.task,
          r.seen,
          r.state,
        ).changes
      )
        continue
      s.run(
        "UPDATE tasks SET state='blocked',note=CASE WHEN note='' THEN '协作进程失联' ELSE note END,version=version+1 WHERE id=? AND state NOT IN ('review','done')",
        r.task,
      )
      s.run('DELETE FROM claims WHERE project=? AND owner=?', r.project, r.name)
      s.run('DELETE FROM supervisors WHERE task=?', r.task)
      s.run("UPDATE agents SET session='', seen=0 WHERE project=? AND name=?", r.project, r.name)
      s.event(r.project, r.name, 'team', '协作进程失联，请核对结果', r.task)
    }
  })
}
export function enabled(s: Store, key: string) {
  return s.row('SELECT value FROM preferences WHERE key=?', 'launch.' + key)?.value !== 'off'
}
export function options(s: Store) {
  return {
    host: s.harness,
    enabled: enabled(s, 'auto'),
    drivers: drivers.map((driver) => ({
      driver,
      label: labels[driver],
      available: !!resolveDriver(driver),
      enabled: enabled(s, driver),
      sameFamily: s.harness.startsWith(labels[driver]),
      reasoning_efforts: reasoningEfforts[driver],
      ...(driver === 'agy' && {
        model_aliases: Object.fromEntries(antigravityModelAliases),
        model_catalog_command: 'agy models',
      }),
    })),
    parallel: 3,
    perMemberTurns: 3,
  }
}
function budget(s: Store, project?: string) {
  if (!enabled(s, 'auto')) throw Error('控制台已关闭自动组队')
  if (
    process.env.HARNESS_LINKER_WORKER ||
    s.row(
      'SELECT 1 FROM agents a JOIN runs r ON a.project=r.project AND a.name=r.name WHERE a.session=?',
      s.session,
    )
  )
    throw Error('自动成员不能递归组队')
  if (s.row("SELECT 1 FROM runs WHERE state IN ('queued','running','stopping') AND project<>?", project ?? ''))
    throw Error('本机已有自动协作进行中')
  if (!project && s.row('SELECT count(*) n FROM teams WHERE created>?', Date.now() - 15 * 60000)!.n >= 3)
    throw Error('15 分钟内最多启动 3 个团队')
}
function schedule(s: Store, p: string, leader: string, worker: Assignment, minutes: number) {
  const { reasoning_effort } = worker
  const model = resolveModelId(worker.driver, worker.model)
  validateReasoningEffort(worker.driver, reasoning_effort)
  if (!enabled(s, worker.driver)) throw Error('控制台已停用 ' + labels[worker.driver] + ' 自动调度')
  if (!resolveDriver(worker.driver)) throw Error(labels[worker.driver] + ' CLI 未安装')
  const now = Date.now()
  const member = allowedName.parse(worker.name ?? worker.driver)
  const task = Number(
    s.run(
      `INSERT INTO tasks(project,title,detail,owner,state,progress,note,priority,deps,version,updated)
    VALUES(?,?,?,?,'open',0,'','normal','[]',1,?)`,
      p,
      worker.task.split('\n')[0].slice(0, 72),
      worker.task,
      member,
      now,
    ).lastInsertRowid,
  )
  s.run(
    "INSERT INTO runs VALUES(?,?,?,?,?,'queued',?,?,?,?)",
    task,
    p,
    member,
    worker.driver,
    worker.mode,
    nonce(),
    now,
    now,
    now + minutes * 60000,
  )
  if (model || reasoning_effort) {
    s.run('INSERT INTO run_model_settings VALUES(?,?,?)', task, model ?? null, reasoning_effort ?? null)
    const requested = [model, reasoning_effort].filter(Boolean).join(' / ')
    s.event(p, member, 'team', '启动参数 · ' + requested, task)
  }
  s.event(p, leader, 'task', '指派 #' + task + ' → ' + member + ' · ' + worker.task, task)
  return { member, driver: worker.driver, task, mode: worker.mode, model, reasoning_effort }
}
async function launch(s: Store, tasks: number[]) {
  try {
    const p = spawn(process.execPath, [join(__dirname, 'runner.cjs'), ...tasks.map(String)], {
      stdio: 'ignore',
      env: childEnvironment(),
      detached: true,
      cwd: __dirname,
    })
    await new Promise<void>((ok, fail) => {
      p.once('spawn', ok)
      p.once('error', fail)
    })
    for (const task of tasks)
      s.run(
        "INSERT OR IGNORE INTO supervisors SELECT task,? FROM runs WHERE task=? AND state='queued'",
        p.pid!,
        task,
      )
    p.unref()
  } catch {
    for (const task of tasks) s.run('UPDATE runs SET seen=0 WHERE task=?', task)
    recover(s)
    throw Error('本地协作进程启动失败')
  }
}
export async function teamCall(s: Store, op: TeamTool, input: unknown) {
  if (op === 'team_options') {
    return options(s)
  }
  if (op === 'join_worker') {
    const { ticket } = teamTools.join_worker.parse(input)
    const result = s.transaction(() => {
      const r = s.row(
        "SELECT * FROM runs WHERE ticket=? AND state='running' AND deadline>?",
        ticket,
        Date.now(),
      )
      if (!r || s.harness !== labels[r.driver as keyof typeof labels]) throw Error('无效或已使用的成员凭据')
      const { project, name } = r
      const p = s.project(project)
      if (p.paused) throw Error('项目已暂停')
      s.run("UPDATE runs SET ticket='' WHERE task=?", r.task)
      s.run(
        "UPDATE agents SET session=?,status='working',seen=? WHERE project=? AND name=?",
        s.session,
        Date.now(),
        project,
        name,
      )
      s.event(project, name, 'presence', '已接入共享频道', r.task)
      return { handle: nonce(), project, name, task: r.task, goal: p.goal }
    })
    s.handles.set(result.handle, { project: result.project, name: result.name, session: s.session })
    return result
  }
  if (op === 'start_team') {
    const req = teamTools.start_team.parse(input)
    const cwd = workspace(req.workspace)
    if (!enabled(s, 'auto')) throw Error('控制台已关闭自动组队')
    const auto = drivers.filter((d) => !s.harness.startsWith(labels[d]) && enabled(s, d) && resolveDriver(d))
    const workers =
      req.workers ??
      auto.slice(0, 2).map((driver, i): Assignment => ({
        driver,
        mode: 'read',
        task:
          i === 0
            ? '独立分析目标与实现路径，给出可验证的建议，向组长汇报。'
            : '独立检查边界条件与潜在风险，提出验收用例。',
      }))
    if (!workers.length) throw Error('没有可自动启动的其他 CLI，请指定已安装的队友或使用手动加入')
    recover(s)
    const result = s.transaction(() => {
      budget(s)
      const { leader } = req
      const project = s.create(req.title, req.goal)
      const now = Date.now()
      s.run('INSERT INTO teams VALUES(?,?,?,?)', project, leader, cwd, now)
      s.run(
        "INSERT INTO agents(project,name,harness,session,seen,status,detail) VALUES(?,?,?,?,?,'working','协调与整合')",
        project,
        leader,
        s.harness,
        s.session,
        now,
      )
      const names = new Set([leader])
      const members = workers.map((w) => {
        const workerName = w.name ?? w.driver
        if (names.has(workerName)) throw Error('同一项目成员名必须唯一')
        names.add(workerName)
        s.run(
          "INSERT INTO agents(project,name,harness,session,status,detail) VALUES(?,?,?,'','idle','等待启动')",
          project,
          workerName,
          labels[w.driver],
        )
        return schedule(s, project, leader, w, req.timeout_minutes)
      })
      s.event(project, leader, 'message', req.goal, null, null, 'decision')
      return { project, handle: nonce(), leader, members }
    })
    s.handles.set(result.handle, { name: result.leader, project: result.project, session: s.session })
    await launch(
      s,
      result.members.map((m) => m.task),
    )
    return {
      ...result,
      next: 'Work in parallel. Use sync with handle now and at milestones, then wait_seconds up to 25 while runs are active. Public updates appear in events. Verify handoffs; CLI exit alone does not prove completion.',
    }
  }
  const req = teamTools[op].parse(input)
  const leader = s.member(req.handle)
  const p = leader.project
  if (!s.row('SELECT 1 FROM teams WHERE project=? AND leader=?', p, leader.name))
    throw Error('仅本项目组长可调度')
  if (op === 'stop_team') return s.transaction(() => cancel(s, p, leader.name))
  const f = teamTools.follow_up.parse(input)
  const result = s.transaction(() => {
    budget(s, p)
    const rows = s.rows(
      `SELECT runs.*,model,reasoning_effort FROM runs LEFT JOIN run_model_settings USING(task)
      WHERE project=? AND name=? ORDER BY task DESC`,
      p,
      f.member,
    )
    const last = rows[0]
    if (!last || ['queued', 'running', 'stopping'].includes(last.state))
      throw Error('队友不存在或仍在工作，请使用 send_message')
    if (rows.length >= 3) throw Error('本成员已达到三轮上限')
    return schedule(
      s,
      p,
      leader.name,
      {
        name: f.member,
        driver: last.driver,
        mode: last.mode,
        task: f.task,
        model: last.model ?? undefined,
        reasoning_effort: last.reasoning_effort ?? undefined,
      },
      f.timeout_minutes,
    )
  })
  await launch(s, [result.task])
  return result
}
