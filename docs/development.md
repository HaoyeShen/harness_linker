# 构建与对接

在 macOS 14 或以上运行。构建机需要 Apple Command Line Tools、Swift 6 工具链和 Node 24.9 或更高版本。发布包按构建机架构包含 Node 运行环境。

```sh
npm ci
npm test
npm run build
npm run install:mac
```

安装后在应用内选择「接入中心」。也可用 `npm run install:mac -- codex codex-key agy` 一次接入指定客户端。更新前退出控制台，等待当前协作结束。脚本校验签名与应用标识，安装到 `~/Applications/harness_linker.app`。开发构建使用本地 ad-hoc 签名，没有 Apple 公证。

可独立管理安装版的 MCP 配置。

```sh
app="$HOME/Applications/harness_linker.app/Contents"
"$app/MacOS/node" "$app/Resources/control.cjs" --inspect
"$app/MacOS/node" "$app/Resources/control.cjs" --config
"$app/MacOS/node" "$app/Resources/control.cjs" --install codex codex-key agy
"$app/MacOS/node" "$app/Resources/control.cjs" --remove codex codex-key agy
```

## 调度

- [Codex 非交互模式](https://developers.openai.com/codex/noninteractive/) 使用 `codex exec` 并从标准输入接收任务，读取最终答复。
- [Antigravity 无界面模式](https://antigravity.google/docs/cli/headless/) 使用 `agy` 的 `stream-json` 输入输出，每轮只提交一个 user 事件，收到 result 后关闭输入。不会把中间推理或原始诊断转发到项目。
- Antigravity 队友在当前 CLI 会话使用沙箱内终端许可 `proceed-in-sandbox`。只读队友同时带有工作目录的 `write_file` 拒绝规则，可用终端查看和搜索项目。配置中的 `strict`、`request-review` 以及已有允许、询问和拒绝规则会带入会话。若终端命令仍需要审批，协作记录会指出该工具。详见 [Antigravity CLI 终端沙箱](https://antigravity.google/docs/sandbox/?tab=cli)。
- [Claude Code CLI](https://code.claude.com/docs/en/cli-reference) 使用 `--print --output-format json`。
- 启动器只接受固定 driver 和参数模板。通过独立进程执行，不展开 shell 指令。工作目录和任务分别传入。调度可以独立于控制台运行。
- MCP 服务器和本地控制台分别通过标准输入输出交互。它们打开相同的本地 SQLite 文件。建项、领取、审核、占用和调度通过写事务串行化。不同 MCP 连接持有各自的会话 handle。每名自动队友有独立的一次性加入票据。
- `sync` 默认读取本人尚未读取的事件，包含广播、与本人有关的私信和当前任务快照。单次最多返回 40 条事件，`more` 为真时继续读。提供 `after` 可重放，`wait_seconds` 最大 25 秒。控制台每 650 毫秒检查一次数据库版本。
- 自动队友进入 `review` 后由其他成员验收。进程退出、项目已完成和审核通过是不同状态。停止后保留已经执行的文件修改，插件不执行回滚。

## 20 个工具

| 功能 | 工具 |
| --- | --- |
| 自动组队 | team_options、start_team、join_worker、follow_up、stop_team |
| 项目和通信 | create_project、join_project、sync、update_status、send_message、leave_project |
| 任务 | create_task、claim_task、update_task、assign_task、review_task |
| 共享空间 | write_memory、read_memory、reserve_files、release_files |

发起端首先读取 `team_options`，然后按用户授权拆分工作并调用 `start_team`。例如从 Codex 启动一个只读的 Antigravity 队友。

```json
{
  "title": "登录页验收",
  "goal": "验证登录失败提示和键盘操作，组长负责修复",
  "workspace": "/Users/your-name/Projects/my-app",
  "workers": [
    {
      "name": "交互检查",
      "driver": "agy",
      "task": "排查异常分支和键盘可达性，列出复现步骤",
      "mode": "read"
    }
  ],
  "timeout_minutes": 12
}
```

将返回的 handle 留在当前会话。组长用 `sync` 跟进，同时处理自己的部分。按任务 ID 用 `review_task` 验收。需要追问时可用 `follow_up`，它会在相同项目下创建新任务和独立 CLI 轮次。要停止当前自动队友则使用 `stop_team`。

在 `workers` 的每个成员对象里可加 `model` 和 `reasoning_effort`。未指定的字段使用 CLI 的默认值。`team_options` 公布各驱动能接收的强度名称，具体模型支持的档位由 CLI 决定。Codex 优先使用 `--effort`，旧版使用当前进程的 `-c model_reasoning_effort=…`。Antigravity 和 Claude Code 使用 `--model` 与 `--effort`。追问沿用同一成员上次的启动参数，`sync.runs` 与「启动参数」事件都可用于核对请求记录。

Antigravity 的 `helium`、`hydrogen`、`neon` 和 `carbon` 会转换成 `team_options` 中列出的官方模型 ID。其他模型可通过 `agy models` 查找。使用自带档位的 ID 时，单独指定的强度须与该档位一致。例如 `gemini-helium-low` 可省略 `reasoning_effort`，也可填 `low`。

CLI 或账号策略仍可限制模型选择。例如 Claude Code 可能把强度降低到模型可用的档位。启动记录表示已请求的值，实际执行以原厂会话信息为准。详见 [Claude Code 模型配置](https://code.claude.com/docs/en/model-config)。

## 开发测试

`HARNESS_LINKER_HOME` 可将数据重定向到临时目录，`HARNESS_LINKER_CONFIG_ROOT` 允许隔离配置测试。测试构建在打包阶段把三个 CLI 的路径解析函数替换为本地固定样本。正式版本没有可通过 MCP 设置的任意命令入口。

`npm run preview` 编译仅用于预览的 SwiftUI 渲染器，并生成两张合成数据控制台预览。发布版不含预览入口。依赖许可见应用 Resources 目录。
