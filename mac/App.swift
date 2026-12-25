import AppKit
import SwiftUI

struct Console: View {
    @EnvironmentObject var app: Bridge
    var body: some View {
        ZStack {
            Background()
            if !app.issue.isEmpty {
                VStack {
                    Text(app.issue)
                    ActionButton("重新连接", "arrow.clockwise") { app.start() }
                }
            } else if let s = app.state {
                VStack(spacing: 0) {
                    Header(s: s)
                    ContentPage(s: s).id(app.page).frame(maxWidth: .infinity, maxHeight: .infinity)
                }.padding(.horizontal, 15).padding(.bottom, 15)
                    .disabled(app.sheet != nil)
                if let sheet = app.sheet {
                    Color.black.opacity(0.27).ignoresSafeArea()
                    Editor(sheet: sheet, s: s).id(sheet.id).transition(.scale(scale: 0.97).combined(with: .opacity))
                }
            } else {
                ProgressView().controlSize(.small)
            }
            if !app.toast.isEmpty {
                Text(app.toast).font(.system(size: 14, weight: .medium)).padding(.horizontal, 17).padding(
                    .vertical, 10
                )
                .background(.regularMaterial, in: Capsule()).shadow(radius: 6).allowsHitTesting(false)
                .frame(maxHeight: .infinity, alignment: .top).padding(.top, 54)
            }
        }.foregroundStyle(Color.ink).font(.system(size: 15)).tint(Color.sky)
            .animation(.easeOut(duration: 0.14), value: app.sheet?.id)
            .alert("harness_linker", isPresented: Binding(get: { app.error != nil }, set: { _ in app.error = nil }))
        {
            Button("好") { app.error = nil }
        } message: {
            Text(app.error ?? "")
        }
            .ignoresSafeArea()
    }
}

@main
class Application: NSObject, NSApplicationDelegate, NSWindowDelegate {
    let bridge = Bridge()
    var status: NSStatusItem?
    static func main() {
        let app = NSApplication.shared
        #if PREVIEW
            if CommandLine.arguments.contains("--render") {
                MainActor.assumeIsolated { renderPreview() }
                return
            }
        #endif
        let delegate = Application()
        app.setActivationPolicy(.regular)
        app.delegate = delegate
        app.run()
        withExtendedLifetime(delegate) {}
    }
    func applicationDidFinishLaunching(_ notification: Notification) {
        signal(SIGPIPE, SIG_IGN)
        bridge.applyTheme()
        menus()
        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 718, height: 470),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered, defer: false)
        bridge.window = window
        window.title = "harness_linker"
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.isMovableByWindowBackground = true
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.contentMinSize = NSSize(width: 660, height: 456)
        window.contentMaxSize = NSSize(width: 1320, height: 940)
        let view = NSHostingView(rootView: Console().environmentObject(bridge))
        view.sizingOptions = []
        window.contentView = view
        window.center()
        window.setFrameAutosaveName("harness_linker_console")
        bridge.start()
        show()
    }
    func applicationWillTerminate(_ notification: Notification) { bridge.stop() }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        show()
        return true
    }
    @objc func show() {
        bridge.window?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }
    @objc func go(_ item: NSMenuItem) {
        show()
        if bridge.sheet == nil { bridge.show(Page.allCases[item.tag]) }
    }
    func menus() {
        let main = NSMenu()
        let root = NSMenu()
        main.addItem(withTitle: "", action: nil, keyEquivalent: "").submenu = root
        root.addItem(
            withTitle: "关于 harness_linker", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)),
            keyEquivalent: "")
        root.addItem(.separator())
        root.addItem(withTitle: "隐藏 harness_linker", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        root.addItem(
            withTitle: "退出 harness_linker", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let edit = NSMenu(title: "编辑")
        main.addItem(withTitle: "", action: nil, keyEquivalent: "").submenu = edit
        for (title, action, key) in [
            ("撤销", "undo:", "z"), ("重做", "redo:", "Z"), ("剪切", "cut:", "x"), ("复制", "copy:", "c"),
            ("粘贴", "paste:", "v"), ("全选", "selectAll:", "a"),
        ] {
            edit.addItem(withTitle: title, action: Selector(action), keyEquivalent: key)
        }
        let view = NSMenu(title: "前往")
        main.addItem(withTitle: "", action: nil, keyEquivalent: "").submenu = view
        for (idx, page) in Page.allCases.enumerated() {
            let item = view.addItem(
                withTitle: idx == 0 ? "控制台" : page.rawValue, action: #selector(go(_:)),
                keyEquivalent: String(idx + 1))
            item.tag = idx
            item.target = self
        }
        let windows = NSMenu(title: "窗口")
        main.addItem(withTitle: "", action: nil, keyEquivalent: "").submenu = windows
        windows.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windows.addItem(withTitle: "关闭", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        NSApp.windowsMenu = windows
        NSApp.mainMenu = main
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        item.button?.image = NSImage(systemSymbolName: "link", accessibilityDescription: "harness_linker")
        item.button?.toolTip = "harness_linker"
        item.button?.target = self
        item.button?.action = #selector(show)
        status = item
    }
}
