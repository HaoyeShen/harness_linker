import AppKit
import SwiftUI

private func checkConnectionStates(_ preview: Snapshot) {
    let connectors = ["Codex", "Antigravity", "Codex API Key"].map {
        Connector(id: $0, label: $0, state: "installed", detected: true)
    }
    func check(_ clients: [String], auto: Bool = true, codex: Bool = true, agyAvailable: Bool = true,
               expected: [String]) {
        let options = Options(enabled: auto, drivers: [
            Driver(driver: "codex", label: "Codex", available: true, enabled: codex),
            Driver(driver: "agy", label: "Antigravity", available: agyAvailable, enabled: true),
        ])
        let s = Snapshot(options: options, runs: [], active: nil, projects: [preview.project],
                         project: preview.project, agents: [], tasks: [], events: [], messages: [],
                         files: [], notes: [], clients: clients, connectors: connectors, custom: "", limit: 150)
        precondition(s.installed.count == 3)
        precondition(s.connected.count == expected.filter { $0 == "会话在线" }.count)
        precondition(connectors.map { s.sessionStatus($0).label } == expected)
    }
    check(["Codex", "Codex", "Antigravity"], expected: ["会话在线", "会话在线", "暂无会话"])
    check([], expected: ["按需启动", "按需启动", "暂无会话"])
    check([], codex: false, expected: ["暂无会话", "按需启动", "暂无会话"])
    check([], agyAvailable: false, expected: ["按需启动", "暂无会话", "暂无会话"])
    check(["Codex API Key"], auto: false, expected: ["暂无会话", "暂无会话", "会话在线"])
}

@MainActor func renderPreview() {
    let bridge = Bridge()
    let file = URL(fileURLWithPath: CommandLine.arguments[2])
    let preview = try! JSONDecoder().decode(Snapshot.self, from: Data(contentsOf: file))
    checkConnectionStates(preview)
    bridge.state = preview
    for dark in [true, false] {
        let mode = dark ? "dark" : "light"
        NSApp.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        let view = Console().environmentObject(bridge)
            .environment(\.colorScheme, dark ? .dark : .light)
            .frame(width: 718, height: 470)
            .clipShape(RoundedRectangle(cornerRadius: 21))
        let renderer = ImageRenderer(content: view)
        renderer.scale = 2
        let img = renderer.cgImage!
        let bitmap = NSBitmapImageRep(cgImage: img)
        let url = URL(fileURLWithPath: "docs/dashboard-" + mode + ".png")
        try! bitmap.representation(using: .png, properties: [:])!.write(to: url)
    }
}
