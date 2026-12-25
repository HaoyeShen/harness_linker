import AppKit
import SwiftUI

struct ContentPage: View {
    @EnvironmentObject var app: Bridge
    let s: Snapshot
    var body: some View {
        switch app.page {
        case .home: Home(s: s)
        case .projects: Projects(s: s)
        case .connections: Connections(s: s)
        case .members: Members(s: s)
        case .jobs: TasksPage(s: s)
        case .chat: Chat(s: s)
        case .memory: Space(s: s)
        case .timeline: History(s: s)
        case .team: TeamPage(s: s)
        }
    }
}
struct Projects: View {
    @EnvironmentObject var app: Bridge
    let s: Snapshot
    var body: some View {
        VStack(spacing: 12) {
            HStack {
                Text("\(s.projects.count) 个项目").secondaryText()
                Spacer()
                ActionButton("新建项目", "plus", main: true) { app.sheet = .project(nil) }
            }
            ScrollView {
                GroupCard {
                    ForEach(s.projects) { p in
                        if p.id != s.projects.first?.id { Rule() }
                        HStack(spacing: 12) {
                            Button {
                                app.run("select", ["project": p.id]) { app.show(.home) }
                            } label: {
                                HStack(spacing: 12) {
                                    Image(systemName: p.id == s.project.id ? "checkmark.circle.fill" : "folder")
                                        .foregroundStyle(Color.sky).font(.title2)
                                    VStack(alignment: .leading, spacing: 5) {
                                        Text(p.title).fontWeight(.semibold).lineLimit(1)
                                        if !p.goal.isEmpty { Text(p.goal).secondaryText().lineLimit(2) }
                                    }
                                    Spacer()
                                    if p.isPaused { Text("已暂停").chip(.warn) }
                                }.contentShape(Rectangle())
                            }.buttonStyle(Press())
                            if p.id == s.project.id {
                                ActionButton("编辑") { app.sheet = .project(p) }
                            } else {
                                ActionButton("切换") { app.run("select", ["project": p.id]) { app.show(.home) } }
                            }
                        }.padding(15)
                    }
                }.padding(.bottom, 8)
            }.scrollClipDisabled(false)
        }
    }
}
struct Connections: View {
    @EnvironmentObject var app: Bridge
    let s: Snapshot
    @State var more = false
    var body: some View {
        let list = s.connectors.filter { more || $0.detected || $0.installed }
        VStack(spacing: 12) {
            HStack {
                ActionButton(more ? "本机配置" : "全部接入端", more ? "desktopcomputer" : "square.grid.2x2") {
                    more.toggle()
                }
                Spacer()
                ActionButton("复制配置", "doc.on.doc") { app.copy(s.custom, "已复制通用 MCP 配置") }
                ActionButton("刷新", "arrow.clockwise") { app.run("refresh") }.help("重新扫描本机配置")
            }
            ScrollView {
                GroupCard {
                    ForEach(list) { c in
                        if c.id != list.first?.id { Rule() }
                        HStack(spacing: 11) {
                            Image(systemName: glyph(c.label)).font(.system(size: 16, weight: .bold))
                                .foregroundStyle(Color.sky).frame(width: 26)
                            Text(c.label).fontWeight(.semibold)
                            Spacer()
                            if c.installed {
                                let status = s.sessionStatus(c)
                                Label("已接入", systemImage: "checkmark.circle.fill")
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(Color.minty).help("MCP 配置已保存")
                                Text(status.label).secondaryText().frame(width: 88, alignment: .center)
                                    .help(status.help)
                            } else if ["conflict", "invalid"].contains(c.state) {
                                Text(c.state == "conflict" ? "同名配置" : "格式异常").chip(.warn)
                            } else if s.clients.contains(c.label) {
                                Text("会话仍在线").secondaryText().help("现有会话结束后断开")
                            }
                            ActionButton(c.installed ? "移除" : "接入", main: !c.installed) {
                                if c.installed {
                                    app.sheet = .remove(c)
                                } else {
                                    app.run("configure", ["id": c.id, "install": true]) {
                                        app.notify("已接入 " + c.label + "，新会话生效")
                                    }
                                }
                            }.disabled(app.busy || !["installed", "available"].contains(c.state)).frame(width: 74)
                        }.padding(.vertical, 10).padding(.horizontal, 15)
                    }
                }.padding(.bottom, 6)
                if list.isEmpty { Blank(icon: "cable.connector", text: "未发现本机配置") }
            }
        }
    }
}
struct Members: View {
    @EnvironmentObject var app: Bridge
    let s: Snapshot
    var body: some View {
        VStack(spacing: 12) {
            HStack {
                Text("\(s.online.count) 位在线").secondaryText()
                Spacer()
                if !s.running.isEmpty { ActionButton("停止队友", "stop.fill") { app.sheet = .stop } }
                ActionButton("接入中心", "cable.connector") { app.show(.connections) }
                ActionButton("邀请成员", "person.badge.plus", main: true) { app.sheet = .invite }
            }
            if s.agents.isEmpty {
                Blank(icon: "person.2", text: "等待成员加入")
            } else {
                ScrollView {
                    GroupCard {
                        ForEach(s.agents) { agent in
                            if agent.id != s.agents.first?.id { Rule() }
                            HStack(spacing: 12) {
                                Image(systemName: glyph(agent.harness)).font(.title3).frame(width: 36, height: 36)
                                    .background(Color.tintFill, in: Circle()).foregroundStyle(Color.sky)
                                VStack(alignment: .leading, spacing: 4) {
                                    HStack {
                                        Text(agent.name).fontWeight(.semibold).lineLimit(1)
                                        Text(agent.harness).secondaryText().lineLimit(1)
                                    }
                                    if !agent.detail.isEmpty { Text(agent.detail).secondaryText().lineLimit(2) }
                                    if let job = s.tasks.first(where: {
                                        $0.owner == agent.name && $0.state != "done"
                                    }) {
                                        Text("#\(job.id)  " + job.title + "  ·  \(job.progress)%").secondaryText()
                                            .lineLimit(1)
                                    }
                                }
                                Spacer()
                                HStack(spacing: 6) {
                                    Dot(color: agent.color)
                                    Text(agent.label).secondaryText()
                                }.fixedSize()
                                ActionButton("私信", "paperplane") {
                                    app.target = agent.name
                                    app.show(.chat)
                                }
                            }.padding(14)
                        }
                    }.padding(.bottom, 6)
                }
            }
        }
    }
}
struct TasksPage: View {
    @EnvironmentObject var app: Bridge
    let s: Snapshot
    @State var filter = 0
    var body: some View {
        let rows = s.tasks.filter { job in
            switch filter {
            case 1: job.state == "open"
            case 2: ["working", "blocked"].contains(job.state)
            case 3: job.state == "review"
            case 4: job.state == "done"
            default: true
            }
        }.sorted { $0.priority == $1.priority ? $0.id > $1.id : $0.priority == "high" }
        VStack(spacing: 13) {
            HStack(spacing: 18) {
                Picker("任务状态", selection: $filter) {
                    ForEach(Array(["全部", "待办", "进行中", "待审核", "已完成"].enumerated()), id: \.offset) { i, t in
                        Text(t).tag(i)
                    }
                }.pickerStyle(.segmented).labelsHidden().frame(maxWidth: 415)
                Spacer(minLength: 6)
                ActionButton("新建任务", "plus", main: true) { app.sheet = .task(nil) }
            }
            if rows.isEmpty {
                Blank(icon: "checklist", text: "暂无任务")
            } else {
                ScrollView {
                    LazyVStack(spacing: 10) {
                        ForEach(rows) { job in
                            Button {
                                app.sheet = .task(job)
                            } label: {
                                VStack(alignment: .leading, spacing: 10) {
                                    HStack(spacing: 8) {
                                        if job.priority == "high" {
                                            Image(systemName: "flag.fill").foregroundStyle(Color.warn)
                                        }
                                        Text("#\(job.id)").secondaryText()
                                        Text(job.title).font(.system(size: 16, weight: .semibold)).lineLimit(1)
                                        Spacer()
                                        Text(job.label).chip(job.color)
                                    }
                                    HStack(spacing: 12) {
                                        Text(job.owner ?? "未分配").secondaryText().lineLimit(1).frame(
                                            width: 95, alignment: .leading)
                                        ProgressView(value: Double(job.progress), total: 100).tint(job.color)
                                        Text("\(job.progress)%").monospacedDigit().secondaryText()
                                    }
                                    if !job.note.isEmpty { Text(job.note).secondaryText().lineLimit(2) }
                                }.padding(14).glass().contentShape(Rectangle())
                            }.buttonStyle(Press())
                        }
                    }.padding(.bottom, 6)
                }
            }
        }
    }
}
struct Space: View {
    @EnvironmentObject var app: Bridge
    let s: Snapshot
    @State var files = false
    @State var search = ""
    var body: some View {
        let notes = s.notes.filter {
            search.isEmpty || ($0.title + $0.text).localizedCaseInsensitiveContains(search)
        }
        VStack(spacing: 12) {
            HStack {
                Picker("分类", selection: $files) {
                    Text("共享笔记").tag(false)
                    Text("文件占用").tag(true)
                }
                .pickerStyle(.segmented).labelsHidden().frame(width: 200)
                Spacer()
                if !files {
                    TextField("搜索笔记", text: $search).textFieldStyle(.roundedBorder).frame(maxWidth: 190)
                    ActionButton("写笔记", "square.and.pencil", main: true) { app.sheet = .note(nil) }
                } else {
                    Text("\(s.files.count) 条占用").secondaryText()
                }
            }.frame(height: 32)
            if files && s.files.isEmpty {
                Blank(icon: "folder", text: "暂无文件占用")
            } else if !files && notes.isEmpty {
                Blank(icon: "note.text", text: search.isEmpty ? "暂无共享笔记" : "没有匹配的笔记")
            } else {
                ScrollView {
                    GroupCard {
                        if files {
                            ForEach(s.files) { file in
                                if file.id != s.files.first?.id { Rule() }
                                HStack {
                                    Image(systemName: "lock.fill").foregroundStyle(Color.sky)
                                    VStack(alignment: .leading, spacing: 6) {
                                        Text(file.path).lineLimit(2).textSelection(.enabled)
                                        HStack {
                                            Text(file.owner)
                                            Text(Date(timeIntervalSince1970: file.expires / 1000), style: .time)
                                            Text("到期")
                                        }.secondaryText()
                                    }
                                    Spacer()
                                    ActionButton("释放") { app.sheet = .release(file) }
                                }.padding(15)
                            }
                        } else {
                            ForEach(notes) { note in
                                if note.id != notes.first?.id { Rule() }
                                Button {
                                    app.sheet = .note(note)
                                } label: {
                                    VStack(alignment: .leading, spacing: 7) {
                                        HStack {
                                            Text(note.title).fontWeight(.semibold).lineLimit(1)
                                            Spacer()
                                            Text(note.author + " · v\(note.version)").secondaryText()
                                        }
                                        Text(note.text).secondaryText().lineLimit(2).multilineTextAlignment(
                                            .leading)
                                    }.padding(15).contentShape(Rectangle())
                                }.buttonStyle(Press())
                            }
                        }
                    }.padding(.bottom, 6)
                }
            }
        }
    }
}
struct History: View {
    @EnvironmentObject var app: Bridge
    let s: Snapshot
    @State var search = ""
    var body: some View {
        let rows = s.events.filter {
            search.isEmpty || ($0.people + $0.text).localizedCaseInsensitiveContains(search)
        }
        VStack(spacing: 12) {
            HStack {
                TextField("搜索记录", text: $search).textFieldStyle(.roundedBorder).frame(maxWidth: 240)
                Spacer()
                ActionButton("项目消息", "bubble.left") { app.show(.chat) }
            }
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 9) {
                    ForEach(rows) { e in
                        HStack(alignment: .top, spacing: 12) {
                            Text(e.date, format: .dateTime.month().day().hour().minute()).secondaryText()
                                .monospacedDigit()
                            VStack(alignment: .leading, spacing: 5) {
                                Text(e.people).fontWeight(.semibold)
                                Text(e.text).textSelection(.enabled).secondaryText()
                            }
                            Spacer()
                        }.padding(13).glass(14)
                    }
                    if s.events.count >= s.limit { ActionButton("加载更早记录") { app.run("more") } }
                }.padding(.bottom, 7)
            }
        }
    }
}

struct TeamPage: View {
    @EnvironmentObject var app: Bridge
    let s: Snapshot
    let prompt =
        "请用 harness_linker 自动组队完成下面的任务。先调用 team_options，再用 start_team 启动其他已启用的 Harness 队友。你负责分工并完成自己的一部分，用 sync 跟进、交流、处理阻塞，验收并汇总结果。任务是"
    var body: some View {
        VStack(spacing: 13) {
            HStack {
                Text("允许启动新队友").fontWeight(.semibold)
                toggle("auto", s.options.enabled)
                Spacer()
                ActionButton("接入中心", "cable.connector") { app.show(.connections) }
            }.frame(height: 32)
            ScrollView {
                GroupCard {
                    ForEach(s.options.drivers) { d in
                        if d.id != s.options.drivers.first?.id { Rule() }
                        HStack(spacing: 12) {
                            Image(systemName: glyph(d.label)).frame(width: 25).fontWeight(.semibold)
                                .foregroundStyle(Color.sky)
                            Text(d.label).fontWeight(.semibold)
                            Spacer()
                            if !d.available {
                                Text("未找到 CLI").secondaryText()
                            } else if !s.installed.contains(where: { $0.label == d.label }) {
                                Button("接入 MCP") { app.show(.connections) }.buttonStyle(.plain).foregroundStyle(
                                    Color.sky)
                            } else {
                                Text("CLI + MCP").chip(.minty)
                            }
                            toggle(d.driver, d.enabled && d.available).disabled(!d.available || !s.options.enabled)
                        }.padding(.horizontal, 15).frame(height: 53)
                    }
                }
                VStack(alignment: .leading, spacing: 12) {
                    HStack {
                        Text("告诉一个 Agent").fontWeight(.semibold)
                        Spacer()
                        ActionButton("复制指令", "doc.on.doc", main: true) { app.copy(prompt, "已复制，补上任务即可") }.disabled(
                            !s.options.enabled)
                    }
                    Text("用 harness_linker 自动组队，一起完成……").foregroundStyle(Color.hint).textSelection(.enabled)
                }.padding(16).glass().padding(.top, 4)
                Text("自动组队使用各自的模型额度。开关仅影响新启动。").secondaryText().padding(.top, 5)
            }
        }
    }
    func toggle(_ key: String, _ value: Bool) -> some View {
        Toggle(
            "",
            isOn: Binding(
                get: { value },
                set: { next in
                    app.run("switch_driver", ["key": key, "enabled": next])
                })
        ).labelsHidden().toggleStyle(.switch).tint(.blue).accessibilityLabel(key)
    }
}
