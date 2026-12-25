import { z } from 'zod'

export const code = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_-]{6,40}$/)
export const name = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .regex(/^[^@\s\u0000-\u001f]+$/)
const title = z.string().trim().min(1).max(120)
const body = z.string().trim().min(1).max(5000)
const id = z.number().int().positive().safe()
const status = z.enum(['idle', 'working', 'blocked', 'away'])
const path = z.string().trim().min(1).max(500)
export const schemas = {
  create_project: z.strictObject({ title, goal: z.string().trim().max(2000).default(''), name }),
  join_project: z.strictObject({ project: code, name, resume: z.boolean().default(false) }),
  sync: z.strictObject({
    after: z.number().int().min(0).safe().optional(),
    wait_seconds: z.number().int().min(0).max(25).default(0),
  }),
  update_status: z.strictObject({ status, detail: z.string().trim().max(160).default('') }),
  send_message: z.strictObject({
    text: body,
    to: name.optional(),
    reply_to: id.optional(),
    kind: z.enum(['chat', 'help', 'decision', 'handoff']).default('chat'),
  }),
  create_task: z.strictObject({
    title,
    detail: z.string().trim().max(3000).default(''),
    assignee: name.optional(),
    depends_on: z.array(id).max(20).default([]),
    priority: z.enum(['normal', 'high']).default('normal'),
  }),
  claim_task: z.strictObject({ task: id }),
  update_task: z.strictObject({
    task: id,
    progress: z.number().int().min(0).max(100).optional(),
    state: z.enum(['working', 'blocked', 'review', 'done', 'open']).optional(),
    note: z.string().trim().max(2000).optional(),
    version: id.optional(),
  }),
  assign_task: z.strictObject({ task: id, assignee: name.nullable(), version: id.optional() }),
  review_task: z.strictObject({
    task: id,
    approve: z.boolean(),
    note: z.string().trim().max(2000).default(''),
    version: id.optional(),
  }),
  write_memory: z.strictObject({
    title,
    text: z.string().trim().min(1).max(16000),
    version: z.number().int().nonnegative().default(0),
  }),
  read_memory: z.strictObject({
    query: z.string().trim().max(120).default(''),
    title: title.optional(),
    offset: z.number().int().min(0).default(0),
  }),
  reserve_files: z.strictObject({
    paths: z.array(path).min(1).max(32),
    minutes: z.number().int().min(1).max(120).default(30),
  }),
  release_files: z.strictObject({ paths: z.array(path).min(1).max(32) }),
  leave_project: z.strictObject({}),
}
export type Op = keyof typeof schemas
export type Data<K extends Op> = z.infer<(typeof schemas)[K]>
export const help: Record<Op, string> = {
  create_project:
    'Create a local project and join. Return the project code to the user for invited peers. Prefer join_project when given a code.',
  join_project:
    'Join by exact invitation project code with a unique name. To restore your own offline membership on this harness specify resume:true. Returns a private handle for subsequent calls.',
  sync: 'Read project participants, task states, shared note index, file claims and new events including your inbox. Default starts at your saved read cursor. Use after:0 to replay. Return cursor for next call. Optional bounded wait for peer updates, never auto-loop.',
  update_status: 'Set your presence and a short current activity or blocker.',
  send_message:
    'Broadcast to the project, or direct to an exact member name or 控制台. Direct messages also appear in the local owner console. Optional reply_to event ID. Never send secrets.',
  create_task: 'Add a project task. Optional member name, priority and prerequisite task IDs.',
  claim_task: 'Atomically claim an available task. Respect existing assignments and dependencies.',
  update_task:
    'Report progress or a blocker on your own task. Use review for a peer check, done for completion, open to release. Include version from sync to detect conflicts.',
  assign_task: 'Delegate an open task or your own work by member name. Pass null to unassign.',
  review_task: 'Accept or return a peer task currently in review. You cannot review your own work.',
  write_memory:
    'Publish a shared decision, handoff or artifact reference. For edits supply the existing version from read_memory to avoid overwrites.',
  read_memory:
    'Find shared notes. Supply an exact title for full text. Otherwise returns paged search previews.',
  reserve_files:
    'Cooperatively reserve project-relative files or directories before editing. Does not touch files. Refresh before expiry.',
  release_files: 'Release your project-relative file claims.',
  leave_project:
    'Disconnect this member and release file claims. Work and messages remain available on resume.',
}
