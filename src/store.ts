import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { randomBytes } from 'node:crypto'
import { mkdirSync, chmodSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, posix } from 'node:path'
import { type Data, type Op, schemas } from './schemas.js'

export const home =
  process.env.HARNESS_LINKER_HOME || join(homedir(), 'Library/Application Support/harness_linker')
export const admin = '控制台'
const fresh = 45000
const token = (n = 15) => randomBytes(n).toString('base64url')
type Row = Record<string, any>
type Member = { project: string; name: string; session: string }
const filePath = (input: string) => {
  const p = posix.normalize(input.normalize('NFC').replaceAll('\\', '/')).replace(/\/$/, '')
  if (
    !p ||
    p === '.' ||
    p === '..' ||
    p.startsWith('../') ||
    p.startsWith('/') ||
    p.startsWith('~') ||
    /^[a-z]:/i.test(p) ||
    /[\u0000-\u001f]/.test(p)
  )
    throw Error('请使用项目内的相对路径')
  return p
}
export class Store {
  db: DatabaseSync
  session = token()
  handles = new Map<string, Member>()
  constructor(public harness: string) {
    mkdirSync(home, { recursive: true, mode: 0o700 })
    const path = join(home, 'linker.sqlite')
    this.db = new DatabaseSync(path)
    chmodSync(path, 0o600)
    // Concurrent first connections can hit SQLITE_BUSY on the WAL transition
    // itself. SQLite's busy timeout does not always cover that PRAGMA.
    this.db.exec('PRAGMA busy_timeout=8000')
    const deadline = Date.now() + 8000
    while (true) {
      try {
        this.db.exec('PRAGMA journal_mode=WAL')
        break
      } catch (e) {
        if ((e as { errcode?: number }).errcode !== 5 || Date.now() >= deadline) throw e
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 + Math.random() * 60)
      }
    }
    this.db.exec(`
      PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS projects(
        id TEXT PRIMARY KEY, title TEXT NOT NULL, goal TEXT NOT NULL, paused INTEGER DEFAULT 0, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS clients(session TEXT PRIMARY KEY, harness TEXT NOT NULL, seen INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS agents(
        project TEXT REFERENCES projects(id), name TEXT, harness TEXT NOT NULL, session TEXT NOT NULL,
        status TEXT DEFAULT 'idle', detail TEXT DEFAULT '', seen INTEGER DEFAULT 0, cursor INTEGER DEFAULT 0, PRIMARY KEY(project,name));
      CREATE TABLE IF NOT EXISTS tasks(
        id INTEGER PRIMARY KEY, project TEXT REFERENCES projects(id), title TEXT, detail TEXT, owner TEXT,
        state TEXT, progress INTEGER, note TEXT, priority TEXT, deps TEXT, version INTEGER, updated INTEGER);
      CREATE TABLE IF NOT EXISTS events(
        id INTEGER PRIMARY KEY, project TEXT REFERENCES projects(id), sender TEXT, recipient TEXT, type TEXT, text TEXT,
        ref INTEGER, time INTEGER, kind TEXT);
      CREATE TABLE IF NOT EXISTS notes(
        project TEXT REFERENCES projects(id), title TEXT, text TEXT, version INTEGER, author TEXT, updated INTEGER,
        PRIMARY KEY(project,title));
      CREATE TABLE IF NOT EXISTS claims(
        project TEXT REFERENCES projects(id), path TEXT, owner TEXT, expires INTEGER, PRIMARY KEY(project,path));
      CREATE TABLE IF NOT EXISTS teams(
        project TEXT PRIMARY KEY REFERENCES projects(id), leader TEXT NOT NULL, workspace TEXT NOT NULL, created INTEGER);
      CREATE TABLE IF NOT EXISTS runs(
        task INTEGER PRIMARY KEY REFERENCES tasks(id), project TEXT REFERENCES projects(id), name TEXT, driver TEXT, mode TEXT,
        state TEXT, ticket TEXT, created INTEGER, seen INTEGER, deadline INTEGER);
      CREATE TABLE IF NOT EXISTS run_model_settings(
        task INTEGER PRIMARY KEY REFERENCES runs(task) ON DELETE CASCADE, model TEXT, reasoning_effort TEXT);
      CREATE TABLE IF NOT EXISTS supervisors(
        task INTEGER PRIMARY KEY REFERENCES runs(task) ON DELETE CASCADE, pid INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS preferences(key TEXT PRIMARY KEY,value TEXT);
      CREATE INDEX IF NOT EXISTS active_runs ON runs(state,seen);
      CREATE INDEX IF NOT EXISTS events_project ON events(project,id);
      CREATE INDEX IF NOT EXISTS jobs ON tasks(project,id);
    `)
  }
  row(sql: string, ...args: SQLInputValue[]): Row | undefined {
    return this.db.prepare(sql).get(...args)
  }
  rows(sql: string, ...args: SQLInputValue[]): Row[] {
    return this.db.prepare(sql).all(...args)
  }
  run(sql: string, ...args: SQLInputValue[]) {
    return this.db.prepare(sql).run(...args)
  }
  transaction<T>(fn: () => T, read = false): T {
    this.db.exec(read ? 'BEGIN' : 'BEGIN IMMEDIATE')
    try {
      const data = fn()
      this.db.exec('COMMIT')
      return data
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  beat() {
    this.transaction(() => {
      const now = Date.now()
      this.run('DELETE FROM clients WHERE seen<?', now - fresh)
      this.run('INSERT OR REPLACE INTO clients VALUES(?,?,?)', this.session, this.harness, now)
      this.run('UPDATE agents SET seen=? WHERE session=?', now, this.session)
    })
  }
  close() {
    this.transaction(() => {
      this.run("UPDATE agents SET seen=0,session='' WHERE session=?", this.session)
      this.run('DELETE FROM clients WHERE session=?', this.session)
    })
    this.db.close()
  }
  project(id: string) {
    const p = this.row('SELECT * FROM projects WHERE id=?', id)
    if (!p) throw Error('项目不存在，请核对邀请码')
    return p
  }
  event(
    project: string,
    sender: string,
    type: string,
    text: string,
    ref: number | null = null,
    recipient: string | null = null,
    kind = '',
  ) {
    return Number(
      this.run(
        'INSERT INTO events(project,sender,recipient,type,text,ref,time,kind) VALUES(?,?,?,?,?,?,?,?)',
        project,
        sender,
        recipient,
        type,
        text,
        ref,
        Date.now(),
        kind,
      ).lastInsertRowid,
    )
  }
  create(title: string, goal: string) {
    const project = token(9)
    this.run('INSERT INTO projects(id,title,goal,created) VALUES(?,?,?,?)', project, title, goal, Date.now())
    this.event(project, admin, 'project', '创建了「' + title + '」')
    return project
  }
  enter(op: 'join_project' | 'create_project', input: unknown) {
    const handle = token()
    const info = this.transaction(() => {
      const { name } = schemas[op].parse(input)
      if (name === admin || name === '全体') throw Error('请使用其他成员名')
      const create = op === 'create_project' ? schemas.create_project.parse(input) : null
      const join = op === 'join_project' ? schemas.join_project.parse(input) : null
      const project = create ? this.create(create.title, create.goal) : join!.project
      const p = this.project(project)
      if (p.paused) throw Error('此项目已暂停')
      const old = this.row('SELECT * FROM agents WHERE project=? AND name=?', project, name)
      if (old) {
        if (this.row('SELECT 1 FROM runs WHERE project=? AND name=?', project, name))
          throw Error('此名称保留给自动协作成员')
        if (old.session === this.session) {
          const found = [...this.handles].find(([, v]) => v.project === project && v.name === name)
          if (found) throw Error('已连接，请使用原 handle，或换一个成员名')
        }
        if (old.harness !== this.harness || old.seen > Date.now() - fresh)
          throw Error('成员名已被占用，请换一个名称')
        if (!join?.resume) throw Error('同名成员已离线。如为你本人的会话，请使用 resume:true 恢复')
      }
      this.run(
        `INSERT INTO agents(project,name,harness,session,seen) VALUES(?,?,?,?,?)
        ON CONFLICT(project,name) DO UPDATE SET session=excluded.session, seen=excluded.seen, status='idle', detail=''`,
        project,
        name,
        this.harness,
        this.session,
        Date.now(),
      )
      this.event(project, name, 'presence', old ? '重新连接' : '加入了项目')
      return {
        project,
        name,
        title: p.title,
        goal: p.goal,
        handle,
        next: 'Call sync with this private handle. Do not share the handle.',
      }
    })
    this.handles.set(handle, { name: info.name, project: info.project, session: this.session })
    return info
  }
  member(handle: string) {
    const m = this.handles.get(handle)
    if (!m) throw Error('请先 join_project 或使用本次连接返回的 handle')
    const agent = this.row(
      'SELECT cursor FROM agents WHERE project=? AND name=? AND session=?',
      m.project,
      m.name,
      m.session,
    )
    if (!agent) throw Error('此连接已失效，请重新加入')
    if (this.project(m.project).paused) throw Error('此项目已暂停')
    return { ...m, cursor: agent.cursor as number }
  }
  runs(project: string) {
    return this.rows(
      `SELECT task,name,driver,mode,state,created,deadline,model,reasoning_effort
      FROM runs LEFT JOIN run_model_settings USING(task) WHERE project=? ORDER BY task DESC`,
      project,
    )
  }
  agents(project: string): Row[] {
    return this.rows(
      'SELECT name,harness,status,detail,seen FROM agents WHERE project=? ORDER BY rowid',
      project,
    ).map((a) => ({ ...a, online: a.seen > Date.now() - fresh }))
  }
  tasks(project: string) {
    return this.rows('SELECT * FROM tasks WHERE project=? ORDER BY id DESC', project).map((t) => ({
      ...t,
      deps: JSON.parse(t.deps),
    }))
  }
  claims(project: string) {
    return this.rows(
      'SELECT path,owner,expires FROM claims WHERE project=? AND expires>? ORDER BY path',
      project,
      Date.now(),
    )
  }
  sync(handle: string, input: Data<'sync'>, waiting = false) {
    // No write lock during an idle wait. Recheck the cursor inside the transaction.
    if (waiting) {
      const m = this.member(handle)
      if (
        !this.row(
          'SELECT 1 FROM events WHERE project=? AND id>? AND (recipient IS NULL OR recipient=? OR sender=?) LIMIT 1',
          m.project,
          input.after ?? m.cursor,
          m.name,
          m.name,
        )
      )
        return null
    }
    return this.transaction(() => {
      const { project, name, cursor } = this.member(handle)
      const events = this.rows(
        `SELECT id,sender,recipient,type,text,ref,time,kind FROM events
        WHERE project=? AND id>? AND (recipient IS NULL OR recipient=? OR sender=?) ORDER BY id LIMIT 41`,
        project,
        input.after ?? cursor,
        name,
        name,
      )
      if (!events.length && waiting) return null
      const more = events.length > 40
      if (more) events.pop()
      const next = events.at(-1)?.id ?? input.after ?? cursor
      if (events.length && next > cursor)
        this.run('UPDATE agents SET cursor=? WHERE project=? AND name=?', next, project, name)
      return {
        project: this.project(project),
        runs: this.runs(project),
        events,
        cursor: next,
        more,
        agents: this.agents(project),
        tasks: this.tasks(project),
        notes: this.rows(
          'SELECT title,author,version FROM notes WHERE project=? ORDER BY updated DESC',
          project,
        ),
        files: this.claims(project),
      }
    })
  }
  snapshot(project: string, limit = 150) {
    return this.transaction(() => {
      const projects = this.rows('SELECT * FROM projects ORDER BY created DESC,rowid DESC')
      const p = projects.find((p) => p.id === project) ?? projects[0]
      const id = p.id
      const events = this.rows('SELECT * FROM events WHERE project=? ORDER BY id DESC LIMIT ?', id, limit)
      const messages = this.rows(
        "SELECT * FROM events WHERE project=? AND type='message' ORDER BY id DESC LIMIT ?",
        id,
        limit,
      )
      return {
        projects,
        project: p,
        runs: this.runs(id),
        agents: this.agents(id),
        tasks: this.tasks(id),
        files: this.claims(id),
        notes: this.rows('SELECT * FROM notes WHERE project=? ORDER BY updated DESC', id),
        events,
        messages,
        clients: this.rows('SELECT DISTINCT harness FROM clients WHERE seen>?', Date.now() - fresh).map(
          (x) => x.harness,
        ),
      }
    }, true)
  }
  act(op: Op, args: unknown, identity: { handle: string } | { consoleProject: string }): unknown {
    const data = schemas[op].parse(args)
    const result = this.transaction(() => {
      const { project, name } =
        'handle' in identity ? this.member(identity.handle) : { project: identity.consoleProject, name: admin }
      this.project(project)
      return this.execute(op, data as Row, project, name)
    })
    if (op === 'leave_project' && 'handle' in identity) this.handles.delete(identity.handle)
    return result
  }
  private execute(op: Op, a: Row, p: string, me: string) {
    const user = me === admin
    const requireAgent = (target: string) => {
      if (!this.row('SELECT 1 FROM agents WHERE project=? AND name=?', p, target))
        throw Error('未找到项目成员 ' + target)
    }
    const log = (type: string, text: string, ref: number | null = null) => this.event(p, me, type, text, ref)
    switch (op) {
      case 'update_status':
        this.run('UPDATE agents SET status=?,detail=? WHERE project=? AND name=?', a.status, a.detail, p, me)
        log(
          'status',
          a.detail || ({ idle: '空闲', working: '工作中', blocked: '受阻', away: '暂离' } as Row)[a.status],
        )
        return { status: a.status }
      case 'leave_project':
        this.run("UPDATE agents SET session='',seen=0 WHERE project=? AND name=?", p, me)
        this.run('DELETE FROM claims WHERE project=? AND owner=?', p, me)
        log('presence', '离开了项目')
        return { left: true }
      case 'send_message': {
        if (a.to && a.to !== admin) requireAgent(a.to)
        if (a.to === me) throw Error('不能给自己发送私信')
        if (a.reply_to) {
          const prev = this.row(
            "SELECT * FROM events WHERE project=? AND id=? AND type='message'",
            p,
            a.reply_to,
          )
          if (
            !prev ||
            (prev.recipient &&
              !(
                (prev.sender === me && prev.recipient === a.to) ||
                (prev.recipient === me && prev.sender === a.to)
              ))
          )
            throw Error('回复消息不属于该会话')
        }
        if (
          !user &&
          this.row(
            "SELECT count(*) n FROM events WHERE project=? AND sender=? AND type='message' AND time>?",
            p,
            me,
            Date.now() - 60000,
          )!.n >= 30
        )
          throw Error('每分钟最多发送 30 条消息，请稍后再试')
        return { id: this.event(p, me, 'message', a.text, a.reply_to ?? null, a.to ?? null, a.kind) }
      }
      case 'create_task': {
        if (a.assignee) requireAgent(a.assignee)
        for (const id of a.depends_on) this.task(p, id)
        const id = Number(
          this.run(
            `INSERT INTO tasks(project,title,detail,owner,state,progress,note,priority,deps,version,updated)
          VALUES(?,?,?,?,'open',0,'',?,?,1,?)`,
            p,
            a.title,
            a.detail,
            a.assignee ?? null,
            a.priority,
            JSON.stringify([...new Set(a.depends_on)]),
            Date.now(),
          ).lastInsertRowid,
        )
        log('task', '创建 #' + id + ' ' + a.title + (a.assignee ? ' → ' + a.assignee : ''), id)
        return this.task(p, id)
      }
      case 'claim_task':
      case 'update_task':
      case 'review_task':
      case 'assign_task':
        return this.changeTask(op, a, p, me)
      case 'write_memory': {
        const old = this.row('SELECT version FROM notes WHERE project=? AND title=?', p, a.title)
        if ((old?.version ?? 0) !== a.version) throw Error('笔记已更新，请重新读取并合并后再保存')
        this.run(
          'INSERT OR REPLACE INTO notes VALUES(?,?,?,?,?,?)',
          p,
          a.title,
          a.text,
          a.version + 1,
          me,
          Date.now(),
        )
        log('memory', (old ? '更新' : '发布') + '了「' + a.title + '」')
        return { title: a.title, version: a.version + 1 }
      }
      case 'read_memory':
        if (a.title)
          return this.row('SELECT * FROM notes WHERE project=? AND title=?', p, a.title) ?? { found: false }
        return this.rows(
          `SELECT title,author,version,updated,substr(text,1,240) AS preview FROM notes
          WHERE project=? AND (instr(lower(title),lower(?)) OR instr(lower(text),lower(?))) ORDER BY updated DESC LIMIT 30 OFFSET ?`,
          p,
          a.query,
          a.query,
          a.offset,
        )
      case 'reserve_files':
      case 'release_files': {
        this.run('DELETE FROM claims WHERE expires<=?', Date.now())
        const expires = Date.now() + (a.minutes ?? 0) * 60000
        const paths = [...new Set<string>(a.paths.map(filePath))]
        for (const path of paths) {
          if (op === 'release_files') {
            const sql = 'DELETE FROM claims WHERE project=? AND path=?'
            const r = user ? this.run(sql, p, path) : this.run(sql + ' AND owner=?', p, path, me)
            if (!r.changes) throw Error('未持有该路径 ' + path)
          } else {
            const lower = path.toLowerCase() + '/'
            const conflict = this.claims(p).find((c) => {
              const other = c.path.toLowerCase() + '/'
              return c.owner !== me && (lower.startsWith(other) || other.startsWith(lower))
            })
            if (conflict) throw Error(conflict.owner + ' 已占用 ' + conflict.path)
            this.run('INSERT OR REPLACE INTO claims VALUES(?,?,?,?)', p, path, me, expires)
          }
        }
        log('files', (op === 'reserve_files' ? '占用 ' : '释放 ') + paths.join('、'))
        return { files: this.claims(p) }
      }
      default:
        throw Error('不支持的操作')
    }
  }
  private task(p: string, id: number) {
    const row = this.row('SELECT * FROM tasks WHERE project=? AND id=?', p, id)
    if (!row) throw Error('任务不存在')
    return { ...row, deps: JSON.parse(row.deps) } as Row
  }
  private changeTask(op: Op, a: Row, p: string, me: string) {
    const t = this.task(p, a.task)
    const before = t.state
    const user = me === admin
    if (a.version && t.version !== a.version) throw Error('任务已更新，请刷新后重试')
    if (t.state === 'done' && !(user && op === 'update_task' && a.state === 'open')) throw Error('任务已完成')
    const ready = () => {
      for (const id of t.deps) if (this.task(p, id).state !== 'done') throw Error('请先完成 #' + id)
    }
    let action = ''
    if (op === 'review_task') {
      if (t.state !== 'review' || t.owner === me) throw Error('仅可审核他人提交的待审核任务')
      t.state = a.approve ? 'done' : 'working'
      t.progress = a.approve ? 100 : Math.min(95, t.progress)
      if (a.note) t.note = a.note
      action = a.approve ? '验收' : '退回'
    } else {
      if (
        op === 'assign_task' &&
        this.row("SELECT 1 FROM runs WHERE task=? AND state IN ('queued','running','stopping')", t.id)
      )
        throw Error('自动成员仍在执行，请先停止或等待交接')
      if (!user && t.owner && t.owner !== me) throw Error('任务已分配给 ' + t.owner)
      if (op === 'claim_task') {
        if (t.state !== 'open' || user) throw Error('任务不可领取')
        ready()
        t.owner = me
        t.state = 'working'
        action = '领取'
      } else if (op === 'assign_task') {
        if (a.assignee && !this.row('SELECT 1 FROM agents WHERE project=? AND name=?', p, a.assignee))
          throw Error('成员不存在')
        t.owner = a.assignee
        t.state = 'open'
        t.progress = Math.min(t.progress, 99)
        action = a.assignee ? '指派给 ' + a.assignee : '取消指派'
      } else {
        if (!t.owner && !user) throw Error('请先领取任务')
        if (a.state !== 'open' && a.state !== 'blocked') ready()
        if (!user && a.state === 'done' && this.row('SELECT 1 FROM runs WHERE task=?', t.id)) a.state = 'review'
        if (
          !user &&
          a.state === 'open' &&
          this.row("SELECT 1 FROM runs WHERE task=? AND state='running'", t.id)
        )
          throw Error('执行中的自动任务请标记 blocked 并交接')
        if (a.state === 'review' && !t.owner) throw Error('请先分配任务')
        t.state = a.state ?? (t.state === 'open' ? 'working' : t.state)
        t.progress = a.progress ?? t.progress
        if (t.state === 'done') t.progress = 100
        if (t.state === 'open' && (before !== 'open' || !user)) {
          t.owner = null
          t.progress = 0
        }
        if (t.state !== 'done' && t.state !== 'review' && t.progress === 100)
          throw Error('100% 时请标记完成或待审核')
        t.note = a.note ?? t.note
        action = (
          {
            working: '进度 ' + t.progress + '%',
            open: '重新开放',
            blocked: '受阻',
            review: '提交审核',
            done: '完成',
          } as Row
        )[t.state]
      }
    }
    this.run(
      'UPDATE tasks SET owner=?,state=?,progress=?,note=?,updated=?,version=version+1 WHERE project=? AND id=?',
      t.owner,
      t.state,
      t.progress,
      t.note,
      Date.now(),
      p,
      t.id,
    )
    this.event(p, me, 'task', action + ' · #' + t.id + ' ' + t.title + (a.note ? ' · ' + a.note : ''), t.id)
    return this.task(p, t.id)
  }
}
