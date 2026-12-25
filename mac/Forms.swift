import SwiftUI

struct FormPanel<Content: View>: View {
    @EnvironmentObject var app: Bridge
    let title: String
    var submit: String
    var canSave: Bool
    var save: () -> Void
    @ViewBuilder var content: () -> Content
    init(
        _ title: String, _ submit: String = "保存", valid: Bool = true, save: @escaping () -> Void,
        @ViewBuilder content: @escaping () -> Content
    ) {
        self.title = title
        self.submit = submit
        self.canSave = valid
        self.save = save
        self.content = content
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(title).titleText()
            content()
            HStack(spacing: 12) {
                Spacer()
                ActionButton("取消") { app.sheet = nil }.keyboardShortcut(.cancelAction)
                ActionButton(submit, main: true, action: save).keyboardShortcut(.defaultAction).disabled(
                    !canSave || app.busy)
            }
        }.padding(21).frame(width: 470)
            .background(Color.duo(0xe4f0ff, 0x192544), in: RoundedRectangle(cornerRadius: 23))
            .glass(23).shadow(color: .black.opacity(0.25), radius: 30, y: 9)
    }
}
struct Entry: View {
    let placeholder: String
    @Binding var value: String
    var height: CGFloat?
    var body: some View {
        Group {
            if let height {
                ZStack(alignment: .topLeading) {
                    if value.isEmpty {
                        Text(placeholder).foregroundStyle(Color.hint.opacity(0.75)).padding(.horizontal, 5)
                    }
                    TextEditor(text: $value).font(.system(size: 15)).scrollContentBackground(.hidden)
                }.frame(height: height)
            } else {
                TextField(placeholder, text: $value).textFieldStyle(.plain)
            }
        }.padding(10).background(Color.tintFill, in: RoundedRectangle(cornerRadius: 11))
    }
}
struct Editor: View {
    @EnvironmentObject var app: Bridge
    let sheet: Sheet
    let s: Snapshot
    @State var title = ""
    @State var detail = ""
    @State var owner = ""
    @State var status = "open"
    @State var progress = 0.0
    @State var high = false
    @State var deps = Set<Int>()
    @State var taskNote = ""
    @State var loaded = false
    var body: some View {
        Group {
            switch sheet {
            case .project(let existing):
                FormPanel(
                    existing == nil ? "新建项目" : "编辑项目", existing == nil ? "创建" : "保存",
                    valid: validTitle && detail.count <= 2000
                ) {
                    app.run(existing == nil ? "create" : "edit", ["title": title, "goal": detail]) {
                        app.sheet = nil
                        app.show(.home)
                    }
                } content: {
                    Entry(placeholder: "项目名称", value: $title)
                    Entry(placeholder: "共同目标", value: $detail, height: 96)
                }
            case .invite:
                FormPanel(
                    "邀请成员", "复制邀请",
                    valid: !s.project.isPaused && !title.contains(where: { $0.isWhitespace || $0 == "@" })
                        && title.count <= 32 && title != "控制台" && title != "全体"
                        && !s.agents.contains(where: { $0.name == title })
                ) {
                    app.copy(app.invite(s.project, name: title, job: detail), "已复制，粘贴到 Agent 会话即可")
                    app.sheet = nil
                } content: {
                    HStack {
                        Text(s.project.title).lineLimit(1).fontWeight(.medium)
                        Spacer()
                        Text(s.project.id).font(.system(.body, design: .monospaced)).textSelection(.enabled)
                            .foregroundStyle(Color.sky)
                    }
                    Entry(placeholder: "成员名（留空自动命名）", value: $title)
                    Entry(placeholder: "分工（可选）", value: $detail, height: 65)
                    if s.project.isPaused {
                        Text("请先恢复协作").secondaryText()
                    } else if s.agents.contains(where: { $0.name == title }) {
                        Text("成员名已被占用").secondaryText()
                    } else {
                        Button {
                            app.sheet = nil
                            app.show(.connections)
                        } label: {
                            Label("先接入 MCP，再将邀请粘贴至会话", systemImage: "cable.connector").secondaryText()
                        }.buttonStyle(.plain)
                    }
                }
            case .note(let n):
                FormPanel(n == nil ? "写笔记" : "编辑笔记", valid: validTitle && !detail.trimmed.isEmpty) {
                    app.run("write_memory", ["title": title, "text": detail, "version": n?.version ?? 0]) {
                        app.sheet = nil
                    }
                } content: {
                    if n == nil {
                        Entry(placeholder: "标题", value: $title)
                    } else {
                        Text(title).fontWeight(.semibold).lineLimit(1).textSelection(.enabled)
                    }
                    Entry(placeholder: "共享内容", value: $detail, height: 180)
                }
            case .task(let job):
                if let job { editTask(job) } else { createTask }
            case .remove(let c):
                FormPanel("移除 " + c.label + " 接入", "移除") {
                    app.run("configure", ["id": c.id, "install": false]) {
                        app.sheet = nil
                        app.notify("重载 " + c.label + " 后生效")
                    }
                } content: {
                    Text("仅移除 harness_linker，保留项目和历史记录。").secondaryText()
                }
            case .stop:
                FormPanel("停止自动协作", "停止") {
                    app.run("stop") { app.sheet = nil }
                } content: {
                    Text("结束本项目的自动队友进程，保留任务与交接记录。").secondaryText()
                }
            case .pause:
                FormPanel("暂停当前项目", "暂停") {
                    app.run("pause", ["paused": true]) { app.sheet = nil }
                } content: {
                    Text("暂停成员读写并停止自动队友。手动会话不受控制。").secondaryText()
                }
            case .release(let file):
                FormPanel("释放文件占用", "释放") {
                    app.run("release_files", ["paths": [file.path]]) { app.sheet = nil }
                } content: {
                    Text(file.owner + " · " + file.path).secondaryText()
                }
            }
        }.onAppear {
            guard !loaded else { return }
            loaded = true
            switch sheet {
            case .project(let p):
                title = p?.title ?? ""
                detail = p?.goal ?? ""
            case .note(let n):
                title = n?.title ?? ""
                detail = n?.text ?? ""
            case .task(let j):
                if let j {
                    owner = j.owner ?? ""
                    status = j.state
                    progress = Double(j.progress)
                    taskNote = j.note
                }
            default: break
            }
        }
    }
    var validTitle: Bool { !title.trimmed.isEmpty && title.count <= 120 }
    var people: some View {
        Picker("负责人", selection: $owner) {
            Text("未分配").tag("")
            ForEach(s.agents) { a in Text(a.name).tag(a.name) }
        }.frame(maxWidth: 235)
    }
    var createTask: some View {
        FormPanel("新建任务", "创建", valid: validTitle) {
            var fields: [String: Any] = [
                "title": title, "detail": detail, "priority": high ? "high" : "normal", "depends_on": Array(deps),
            ]
            if !owner.isEmpty { fields["assignee"] = owner }
            app.run("create_task", fields) { app.sheet = nil }
        } content: {
            Entry(placeholder: "任务名称", value: $title)
            Entry(placeholder: "目标与验收条件", value: $detail, height: 77)
            HStack {
                people
                Spacer()
                Toggle("优先", isOn: $high)
            }
            if !s.tasks.isEmpty {
                Menu {
                    ForEach(s.tasks) { j in
                        Button {
                            if deps.contains(j.id) {
                                deps.remove(j.id)
                            } else if deps.count < 20 {
                                deps.insert(j.id)
                            }
                        } label: {
                            Text((deps.contains(j.id) ? "✓ " : "") + "#\(j.id) " + j.title)
                        }
                    }
                } label: {
                    Text(deps.isEmpty ? "前置任务（可选）" : "已选 \(deps.count) 项前置任务")
                }.frame(maxWidth: 235)
            }
        }
    }
    func editTask(_ j: Job) -> some View {
        let reassign = owner != (j.owner ?? "")
        let done = j.state == "done"
        return FormPanel("#\(j.id)  " + j.title, done ? "重新开放" : reassign ? "变更负责人" : "保存") {
            var fields: [String: Any] = ["task": j.id, "version": j.version]
            if reassign {
                if owner.isEmpty { fields["assignee"] = NSNull() } else { fields["assignee"] = owner }
                app.run("assign_task", fields) { app.sheet = nil }
            } else {
                fields["progress"] = Int(progress)
                fields["note"] = taskNote
                fields["state"] = done ? "open" : status
                app.run("update_task", fields) { app.sheet = nil }
            }
        } content: {
            if !j.detail.isEmpty || !j.deps.isEmpty {
                ScrollView {
                    VStack(alignment: .leading, spacing: 5) {
                        if !j.detail.isEmpty {
                            Text(j.detail).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                        }
                        if !j.deps.isEmpty {
                            Text("依赖 " + j.deps.map { "#\($0)" }.joined(separator: "、")).foregroundStyle(Color.sky)
                        }
                    }.frame(maxWidth: .infinity, alignment: .leading).secondaryText()
                }.frame(height: 55)
            }
            HStack {
                people.disabled(done)
                Spacer()
                if done || reassign {
                    Text(done ? "已完成" : "待领取").chip()
                } else {
                    Picker("状态", selection: $status) {
                        if j.state == "open" { Text(j.label).tag("open") }
                        Text("进行中").tag("working")
                        Text("受阻").tag("blocked")
                        Text("待审核").tag("review")
                        Text("已完成").tag("done")
                    }.frame(width: 167)
                }
            }
            if !reassign {
                HStack {
                    Slider(value: $progress, in: 0...100, step: 1).disabled(done)
                        .onChange(of: progress) { _, v in
                            if v == 100 && status != "review" {
                                status = "done"
                            } else if v > 0 && status == "open" {
                                status = "working"
                            }
                        }
                    Text("\(Int(progress))%").monospacedDigit().frame(width: 52)
                }
                Entry(placeholder: "进度、阻塞或成果", value: $taskNote, height: 57).disabled(done)
                if j.state == "review" {
                    HStack {
                        ActionButton("退回", "arrow.uturn.backward") { review(j, false) }
                        ActionButton("验收", "checkmark") { review(j, true) }
                    }
                }
            }
        }
    }
    func review(_ job: Job, _ approve: Bool) {
        app.run("review_task", ["task": job.id, "version": job.version, "approve": approve, "note": taskNote]) {
            app.sheet = nil
        }
    }
}
