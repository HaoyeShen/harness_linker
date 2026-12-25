import SwiftUI

func glyph(_ harness: String) -> String {
    if harness.contains("Claude") { return "asterisk" }
    if harness.contains("Antigravity") { return "chevron.up" }
    if harness.contains("Gemini") { return "sparkle" }
    if harness.contains("VS Code") { return "chevron.left.forwardslash.chevron.right" }
    if harness.contains("Cursor") { return "cube" }
    return "terminal.fill"
}
struct LinkMap: View {
    let s: Snapshot
    @Environment(\.accessibilityReduceMotion) var reduce
    @State private var phase = false
    var body: some View {
        let agents = Array((s.online + s.agents.filter { !$0.online }).prefix(6))
        let configs = s.installed.isEmpty ? s.connectors.filter(\.detected) : s.installed
        let labels = agents.isEmpty ? Array(configs.prefix(6).map(\.label)) : agents.map(\.harness)
        let n = labels.count
        GeometryReader { g in
            let w = g.size.width
            let h = g.size.height
            let mid = CGPoint(x: w / 2, y: h / 2)
            ZStack {
                LinearGradient(
                    colors: [Color(0x0e2549), Color(0x213466), Color(0x172749)], startPoint: .topLeading,
                    endPoint: .bottomTrailing)
                RadialGradient(
                    colors: [Color(0x118cd2).opacity(0.47), Color.clear], center: .center, startRadius: 0,
                    endRadius: w * 0.47)
                Canvas { ctx, size in
                    for x in stride(from: CGFloat(9), to: size.width, by: 14) {
                        for y in stride(from: CGFloat(8), to: size.height, by: 14) {
                            ctx.fill(
                                Path(ellipseIn: CGRect(x: x, y: y, width: 1.5, height: 1.5)),
                                with: .color(.white.opacity(0.16)))
                        }
                    }
                }
                ForEach(0..<n, id: \.self) { i in
                    let angle =
                        2 * Double.pi * Double(i) / Double(max(n, 1))
                        + (n == 2 ? 0 : n == 3 ? -Double.pi / 2 : n == 4 ? Double.pi / 4 : Double.pi / 6)
                    let pt = CGPoint(x: mid.x + cos(angle) * w * 0.37, y: mid.y + sin(angle) * h * 0.348)
                    let online = agents.isEmpty ? s.clients.contains(labels[i]) : agents[i].online
                    Path { path in
                        path.move(to: mid)
                        path.addLine(to: pt)
                    }
                    .stroke(
                        online ? Color(0x88ebff) : Color(0x89caff).opacity(0.6),
                        style: StrokeStyle(lineWidth: 1.5, lineCap: .round, dash: online ? [] : [3, 5]))
                    if online && !reduce && !s.project.isPaused {
                        Circle().fill(.white).frame(width: 5, height: 5).shadow(color: .cyan, radius: 4)
                            .position(phase ? pt : mid).animation(
                                .linear(duration: 2).delay(Double(i) * 0.11).repeatForever(autoreverses: true),
                                value: phase)
                    }
                    Image(systemName: glyph(labels[i])).font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(.white.opacity(online ? 1 : 0.83)).frame(width: 31, height: 31)
                        .background(Color(online ? 0x1d7398 : 0x29446b), in: Circle())
                        .overlay(Circle().strokeBorder(Color(online ? 0x6ff4e6 : 0x95c9ff).opacity(0.65)))
                        .shadow(color: .black.opacity(0.23), radius: 3, y: 2)
                        .help(agents.isEmpty ? labels[i] : agents[i].name + " · " + labels[i])
                        .position(pt)
                }
                AppMark(size: 33).frame(width: 48, height: 48)
                    .background(Color(0x102348), in: Circle()).overlay(
                        Circle().strokeBorder(Color(0x70cfff).opacity(0.6))
                    )
                    .shadow(color: Color(0x1397f8).opacity(0.68), radius: 10)
            }.onAppear { phase = true }
        }.clipShape(RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(.white.opacity(0.24)))
    }
}
struct Home: View {
    @EnvironmentObject var app: Bridge
    let s: Snapshot
    var body: some View {
        GeometryReader { geo in
            let width = geo.size.width
            let row = (geo.size.height - 22) / 3
            VStack(spacing: 11) {
                HStack(spacing: 11) {
                    project.frame(width: width * 0.4)
                    VStack(spacing: 11) {
                        connections
                        HStack(spacing: 11) {
                            members
                            space
                        }
                    }
                }.frame(height: row * 2 + 11)
                HStack(spacing: 11) {
                    jobs.frame(width: width * 0.55)
                    chat
                }.frame(height: row)
            }
        }
    }
    var project: some View {
        VStack(spacing: 11) {
            Button {
                app.show(.projects)
            } label: {
                VStack(spacing: 9) {
                    HStack {
                        Text(s.project.title).titleText()
                        Image(systemName: "chevron.down").font(.system(size: 12, weight: .bold)).foregroundStyle(
                            Color.hint)
                        Spacer(minLength: 2)
                        if !s.running.isEmpty {
                            Text("协作中").chip(.minty)
                        } else {
                            Image(systemName: "folder").foregroundStyle(Color.sky)
                        }
                    }
                    LinkMap(s: s)
                }.contentShape(Rectangle())
            }.buttonStyle(Press()).help("项目管理")
            ActionButton(
                s.running.isEmpty ? "自动组队" : "查看协作", s.running.isEmpty ? "person.2.fill" : "waveform", main: true,
                wide: true
            ) {
                app.show(s.running.isEmpty ? .team : .members)
            }
        }.padding(.horizontal, 17).padding(.vertical, 15).glass()
    }
    var connections: some View {
        Tile(action: { app.show(.connections) }) {
            VStack(alignment: .leading, spacing: 0) {
                HStack {
                    Text("接入中心").titleText()
                    Spacer()
                    Text("已接入 \(s.installed.count) · 在线 \(s.connected.count)")
                        .secondaryText()
                }
                Spacer()
                HStack(spacing: 11) {
                    Text("MCP").chip(.ink)
                    Dashes().stroke(Color.sky.opacity(0.45), style: StrokeStyle(lineWidth: 1.4, dash: [3, 4]))
                        .frame(minWidth: 10, maxWidth: .infinity).frame(height: 2)
                    let first = s.connected.first?.label ?? s.installed.first?.label
                    Dot(color: s.connected.isEmpty ? .hint.opacity(0.5) : .minty)
                    Text(
                        first.map {
                            $0 + ((s.connected.isEmpty ? s.installed.count : s.connected.count) > 1 ? " 等" : "")
                        } ?? "添加接入"
                    )
                    .lineLimit(1).font(.system(size: 16, weight: .semibold)).layoutPriority(1)
                }
            }
        }
    }
    var members: some View {
        Tile(action: { app.show(.members) }) {
            VStack(alignment: .leading, spacing: 0) {
                HStack {
                    Text("协作成员").titleText()
                    Spacer()
                    Text("\(s.online.count)/\(s.agents.count)").foregroundStyle(Color.minty).font(
                        .system(size: 16, weight: .semibold))
                }
                Spacer()
                HStack(spacing: 7) {
                    Image(systemName: "person.2.fill").foregroundStyle(Color.sky)
                    Text(
                        s.agents.isEmpty
                            ? "等待加入"
                            : s.online.isEmpty ? "全部离线" : s.online.first!.name + (s.online.count > 1 ? " 等" : "")
                    ).lineLimit(1)
                }.secondaryText()
            }
        }
    }
    var space: some View {
        Tile(action: { app.show(.memory) }) {
            VStack(alignment: .leading, spacing: 0) {
                Text("共享空间").titleText()
                Spacer()
                HStack(spacing: 6) {
                    Image(systemName: "note.text").foregroundStyle(Color.sky)
                    Text("\(s.notes.count) 篇笔记").lineLimit(1)
                }.secondaryText()
            }
        }
    }
    var jobs: some View {
        Tile(action: { app.show(.jobs) }) {
            HStack {
                VStack(alignment: .leading, spacing: 7) {
                    Text("任务看板").titleText()
                    let done = s.tasks.filter { $0.state == "done" }.count
                    Text("已完成 \(done) / \(s.tasks.count)").secondaryText()
                }
                Spacer()
                if s.tasks.isEmpty {
                    Image(systemName: "plus").font(.system(size: 19, weight: .medium)).foregroundStyle(Color.sky)
                        .frame(width: 40, height: 40).background(Color.tintFill, in: Circle())
                } else {
                    HStack(alignment: .bottom, spacing: 6) {
                        ForEach(s.tasks.prefix(7).reversed()) { job in
                            ZStack(alignment: .bottom) {
                                Capsule().fill(Color.tintFill).frame(height: 43)
                                Capsule().fill(job.color).frame(height: max(5, 0.43 * CGFloat(job.progress)))
                            }.frame(width: 10).help(job.title + " · " + String(job.progress) + "%")
                        }
                    }
                }
            }
        }
    }
    var chat: some View {
        Tile(action: { app.show(.chat) }) {
            HStack {
                VStack(alignment: .leading, spacing: 7) {
                    Text("项目消息").titleText()
                    Text(s.messages.first.map { $0.sender + " · " + $0.text } ?? "发送消息").secondaryText().lineLimit(
                        1)
                }
                Spacer()
                Image(systemName: "bubble.left.and.bubble.right.fill").font(.system(size: 22)).foregroundStyle(
                    Color.sky)
            }
        }
    }
}
struct Dashes: Shape {
    func path(in rect: CGRect) -> Path {
        Path { p in
            p.move(to: CGPoint(x: 0, y: rect.midY))
            p.addLine(to: CGPoint(x: rect.width, y: rect.midY))
        }
    }
}
struct Header: View {
    @EnvironmentObject var app: Bridge
    let s: Snapshot
    var body: some View {
        ZStack {
            if app.page == .home {
                HStack(spacing: 5) {
                    AppMark(size: 27)
                    Text("harness_linker").font(.system(size: 20, weight: .semibold, design: .rounded)).tracking(
                        -0.6)
                }
            }
            HStack(spacing: 9) {
                if app.page != .home {
                    ActionButton("", "chevron.left") { app.show(.home) }.keyboardShortcut(.escape, modifiers: [])
                        .help("返回")
                    Text(app.page.rawValue).titleText()
                }
                Spacer()
                if app.page == .home {
                    CircleButton(
                        icon: ["circle.lefthalf.filled", "sun.max", "moon.stars"][app.theme],
                        label: ["跟随系统", "浅色", "深色"][app.theme]
                    ) {
                        app.theme = (app.theme + 1) % 3
                        app.notify(["跟随系统", "浅色外观", "深色外观"][app.theme])
                    }
                    if !s.running.isEmpty {
                        CircleButton(icon: "stop.fill", label: "停止自动协作") { app.sheet = .stop }
                    }
                    CircleButton(
                        icon: s.project.isPaused ? "play.fill" : "pause.fill",
                        label: s.project.isPaused ? "恢复协作" : "暂停协作"
                    ) {
                        if s.project.isPaused { app.run("pause", ["paused": false]) } else { app.sheet = .pause }
                    }
                    Button {
                        app.show(.timeline)
                    } label: {
                        HStack(spacing: 6) {
                            Dot(color: s.project.isPaused ? .warn : .minty, size: 7)
                            Text(s.project.isPaused ? "已暂停" : "本机运行").font(.system(size: 13, weight: .semibold))
                        }.foregroundStyle(s.project.isPaused ? Color.warn : Color.minty).padding(.horizontal, 10)
                            .frame(height: 29).glass(15)
                    }.buttonStyle(Press()).help("协作记录")
                } else {
                    Menu {
                        ForEach(Page.allCases, id: \.self) { page in
                            Button {
                                app.show(page)
                            } label: {
                                Label(page == .home ? "控制台" : page.rawValue, systemImage: page.icon)
                            }
                        }
                    } label: {
                        HStack(spacing: 6) {
                            Text(s.project.title).lineLimit(1)
                            Image(systemName: "chevron.down").font(.caption)
                        }.chip()
                    }.menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().frame(
                        maxWidth: 240, alignment: .trailing
                    ).clipped()
                }
            }.padding(.leading, app.page == .home ? 0 : 78)
        }.frame(height: 58)
    }
}
