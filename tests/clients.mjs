import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { resolve } from 'node:path'
export async function peer(dir, label, config) {
  const env = { ...process.env, HARNESS_LINKER_HOME: dir }
  const client = new Client({ name: 'local-test-client', version: '1.0.0' })
  const transport = new StdioClientTransport({
    command: config?.command ?? process.execPath,
    args: config?.args ?? [resolve('build/mcp.cjs'), '--harness', label],
    env,
  })
  await client.connect(transport)
  let handle
  const call = async (name, args = {}) => {
    const payload =
      handle && !['join_project', 'create_project', 'team_options', 'start_team', 'join_worker'].includes(name)
        ? { handle, ...args }
        : args
    const res = await client.callTool({ name, arguments: payload })
    if (res.isError) throw Error(res.content[0].text)
    const data = JSON.parse(res.content[0].text)
    if (data.handle) handle = data.handle
    return data
  }
  return { call, list: () => client.listTools(), close: () => client.close() }
}
