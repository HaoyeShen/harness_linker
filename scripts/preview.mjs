import { writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
const project = { id: 'preview', title: '文档协作', goal: '构建实时文档编辑器', paused: 0 }
const agents = ['Codex', 'Antigravity', 'Claude Code'].map((harness, i) => ({
  name: ['架构', '后端', '体验'][i],
  harness,
  online: true,
  status: 'working',
  detail: '',
  seen: 0,
}))
const tasks = [100, 100, 78, 42, 90, 58, 24].map((progress, id) => ({
  id,
  title: '任务 ' + id,
  owner: '架构',
  progress,
  state: progress === 100 ? 'done' : 'working',
  priority: 'normal',
  version: 1,
  deps: [],
  note: '',
  detail: '',
}))
const messages = [
  { id: 1, sender: '后端', time: Date.now(), type: 'message', text: '接口已就绪，等待联调', kind: 'chat' },
]
const notes = [{ title: '接口规范', text: '', version: 1, author: '架构', updated: 0 }]
const clients = agents.map((a) => a.harness)
const runs = [{ task: 5, name: '后端', driver: 'agy', mode: 'read', state: 'running' }]
const data = {
  options: { enabled: true, drivers: [] },
  project,
  projects: [project],
  agents,
  tasks,
  messages,
  events: [],
  notes,
  files: [],
  runs,
  limit: 150,
  clients,
  custom: '',
  connectors: clients.map((label) => ({ id: label, label, state: 'installed', detected: true })),
}
writeFileSync('build/preview.json', JSON.stringify(data))
execFileSync('build/preview', ['--render', 'build/preview.json'])
