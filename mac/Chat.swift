import SwiftUI

struct Chat: View {
    @EnvironmentObject var app: Bridge
    let s: Snapshot
    @State var draft = ""
    @State var reply: Event?
    @State var kind = "chat"
    @FocusState var typing: Bool
    var body: some View {
        let messages = s.messages.filter { e in
            app.target.isEmpty
                ? e.recipient == nil
                : (e.recipient == app.target && e.sender == "控制台" || e.recipient == "控制台" && e.sender == app.target)
        }
        VStack(spacing: 11) {
            HStack {
                Picker("发送给", selection: $app.target) {
                    Text("项目群聊").tag("")
                    ForEach(s.agents) { a in Text("私信 · " + a.name).tag(a.name) }
                }.frame(maxWidth: 265)
                Spacer()
                ActionButton("全部记录", "clock.arrow.circlepath") { app.show(.timeline) }
            }
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(spacing: 11) {
                        if s.messages.count >= s.limit { ActionButton("加载更早消息") { app.run("more") } }
                        ForEach(messages.reversed()) { e in
                            message(e).id(e.id)
                        }
                    }.padding(14)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Color.tintFill.opacity(0.42), in: RoundedRectangle(cornerRadius: 17))
                .overlay {
                    if messages.isEmpty {
                        Blank(icon: "bubble.left.and.bubble.right", text: "暂无消息").allowsHitTesting(false)
                    }
                }
                .onChange(of: messages.first?.id, initial: true) { _, id in
                    if let id { DispatchQueue.main.async { proxy.scrollTo(id, anchor: .bottom) } }
                }
            }
            if let reply {
                HStack {
                    Text("回复 " + reply.sender + "  ·  " + reply.text).lineLimit(1).secondaryText()
                    Spacer()
                    Button {
                        self.reply = nil
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                    }.buttonStyle(.plain)
                }
            }
            HStack(spacing: 10) {
                Picker("消息类型", selection: $kind) {
                    Text("消息").tag("chat")
                    Text("决策").tag("decision")
                    Text("求助").tag("help")
                    Text("交接").tag("handoff")
                }.labelsHidden().frame(width: 74)
                TextField(app.target.isEmpty ? "发给所有成员" : "发给 " + app.target, text: $draft, axis: .vertical)
                    .lineLimit(1...4).textFieldStyle(.plain).focused($typing)
                    .onSubmit { send() }.padding(10).background(
                        Color.tintFill, in: RoundedRectangle(cornerRadius: 10))
                ActionButton("发送", "paperplane.fill", main: true) { send() }.keyboardShortcut(
                    .return, modifiers: .command
                )
                .disabled(draft.trimmed.isEmpty || app.busy)
            }.padding(9).glass(16)
        }.onChange(of: app.target) { _, _ in
            draft = ""
            reply = nil
            kind = "chat"
        }
    }
    func message(_ e: Event) -> some View {
        let mine = e.sender == "控制台"
        return HStack {
            if mine { Spacer(minLength: 48) }
            VStack(alignment: mine ? .trailing : .leading, spacing: 6) {
                HStack(spacing: 6) {
                    Text(e.sender).fontWeight(.semibold)
                    if let tag = e.tag { Text(tag).chip(e.kind == "help" ? .warn : .sky) }
                    Text(e.date, format: .dateTime.month().day().hour().minute()).font(.system(size: 12))
                        .foregroundStyle(Color.hint)
                    Button {
                        reply = e
                        typing = true
                    } label: {
                        Image(systemName: "arrowshape.turn.up.left").font(.system(size: 12))
                    }
                    .buttonStyle(.plain).help("回复")
                }
                VStack(alignment: .leading, spacing: 7) {
                    if let id = e.ref {
                        Text(
                            s.messages.first(where: { $0.id == id }).map { $0.sender + " · " + $0.text }
                                ?? "回复 #\(id)"
                        )
                        .lineLimit(1).secondaryText()
                    }
                    Text(e.text).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                }.padding(.horizontal, 13).padding(.vertical, 10)
                    .background(mine ? Color.tintFill : Color.clear, in: RoundedRectangle(cornerRadius: 13)).glass(
                        13)
            }.contextMenu {
                Button("复制") { app.copy(e.text) }
                Button("回复") {
                    reply = e
                    typing = true
                }
            }
            if !mine { Spacer(minLength: 48) }
        }
    }
    func send() {
        guard !draft.trimmed.isEmpty, !app.busy else { return }
        let sent = draft
        var args: [String: Any] = ["text": sent, "kind": kind]
        if !app.target.isEmpty { args["to"] = app.target }
        if let reply { args["reply_to"] = reply.id }
        app.run("send_message", args) {
            if draft == sent { draft = "" }
            reply = nil
            kind = "chat"
            typing = true
        }
    }
}
extension String { var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) } }
