import AppKit
import SwiftUI

extension Color {
    init(_ hex: Int) {
        self.init(
            .sRGB, red: Double(hex >> 16 & 255) / 255, green: Double(hex >> 8 & 255) / 255,
            blue: Double(hex & 255) / 255, opacity: 1)
    }
    static func duo(_ light: Int, _ dark: Int) -> Color {
        Color(
            nsColor: NSColor(name: nil) { a in
                let h = a.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? dark : light
                return NSColor(
                    srgbRed: CGFloat(h >> 16 & 255) / 255, green: CGFloat(h >> 8 & 255) / 255,
                    blue: CGFloat(h & 255) / 255, alpha: 1)
            })
    }
    static let ink = duo(0x102c4b, 0xf3f9ff)
    static let hint = duo(0x3c5572, 0xc7def3)
    static let sky = duo(0x19569b, 0x9ce2ff)
    static let minty = duo(0x08777b, 0x79efdb)
    static let warn = duo(0x985619, 0xffd292)
    static let danger = duo(0xa82e4f, 0xffadba)
    static let tintFill = duo(0x155998, 0x96dfff).opacity(0.13)
    static let divider = ink.opacity(0.13)
}
struct Background: View {
    @Environment(\.colorScheme) var scheme
    @Environment(\.accessibilityReduceMotion) var reduceMotion
    @State private var shift = false
    var body: some View {
        let dark = scheme == .dark
        ZStack {
            Color(dark ? 0x10162b : 0xe8f4ff)
            pool(
                dark ? 0x007b86 : 0x55e3df, at: shift ? .init(x: 0.32, y: 0.1) : .init(x: 0.04, y: 0.22), size: 0.64
            )
            pool(
                dark ? 0x53439e : 0x979bff, at: shift ? .init(x: 0.66, y: 0.34) : .init(x: 0.88, y: 0.1), size: 0.63
            )
            pool(
                dark ? 0x924475 : 0xffafd9, at: shift ? .init(x: 0.89, y: 0.84) : .init(x: 0.54, y: 1.04),
                size: 0.55)
            pool(
                dark ? 0x15469a : 0x72aeff, at: shift ? .init(x: 0.24, y: 1.06) : .init(x: -0.05, y: 0.9),
                size: 0.55)
        }
        .ignoresSafeArea()
        .onAppear {
            guard !reduceMotion else { return }
            withAnimation(.easeInOut(duration: 16).repeatForever(autoreverses: true)) { shift = true }
        }
    }
    func pool(_ hex: Int, at point: UnitPoint, size: CGFloat) -> some View {
        GeometryReader { g in
            let d = g.size.width * size
            RadialGradient(
                colors: [
                    Color(hex).opacity(0.88), Color(hex).opacity(0.5), Color(hex).opacity(0.13),
                    Color(hex).opacity(0),
                ], center: .center, startRadius: 0, endRadius: d
            )
            .frame(width: 2 * d, height: 2 * d)
            .position(x: g.size.width * point.x, y: g.size.height * point.y)
        }
    }
}
struct Glass: ViewModifier {
    @Environment(\.colorScheme) var scheme
    @Environment(\.accessibilityReduceTransparency) var opaque
    var radius: CGFloat
    var hover: Bool
    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        let dark = scheme == .dark
        content.background {
            shape.fill(
                opaque
                    ? (dark ? Color(0x233048) : Color(0xf1f7ff))
                    : (dark ? Color(0x151d37).opacity(0.23) : Color.white.opacity(0.39))
            )
            .overlay {
                shape.fill(
                    LinearGradient(
                        colors: [
                            .white.opacity(dark ? 0.21 : 0.5), .white.opacity(dark ? 0.09 : 0.14),
                            .white.opacity(dark ? 0.13 : 0.23),
                        ], startPoint: .topLeading, endPoint: .bottomTrailing))
            }
            .overlay { shape.fill(Color.white.opacity(hover ? 0.10 : 0)) }
            .overlay {
                shape.strokeBorder(
                    LinearGradient(
                        colors: [
                            .white.opacity(dark ? 0.29 : 0.95), .white.opacity(dark ? 0.08 : 0.42),
                            Color.ink.opacity(0.18),
                        ], startPoint: .topLeading, endPoint: .bottomTrailing), lineWidth: 1.7)
            }
            .shadow(
                color: (dark ? Color.black : Color(0x335881)).opacity(hover ? 0.22 : 0.12), radius: hover ? 7 : 4,
                y: 3)
        }
    }
}
extension View {
    func glass(_ radius: CGFloat = 18, hover: Bool = false) -> some View {
        modifier(Glass(radius: radius, hover: hover))
    }
    func chip(_ color: Color = .sky) -> some View {
        self.font(.system(size: 13, weight: .semibold)).foregroundStyle(color).padding(.horizontal, 9).frame(
            height: 25
        )
        .background(Color.tintFill, in: RoundedRectangle(cornerRadius: 8))
    }
    func titleText() -> some View {
        self.font(.system(size: 18, weight: .semibold)).foregroundStyle(Color.ink).lineLimit(1).minimumScaleFactor(
            0.8)
    }
    func secondaryText() -> some View { self.font(.system(size: 14, weight: .medium)).foregroundStyle(Color.hint) }
}
struct Press: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.scaleEffect(configuration.isPressed ? 0.98 : 1)
            .opacity(configuration.isPressed ? 0.8 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}
struct ActionButton: View {
    var text: String
    var symbol: String
    var main = false
    var wide = false
    var action: () -> Void
    @Environment(\.isEnabled) var enabled
    @State private var hover = false
    init(
        _ text: String, _ symbol: String = "", main: Bool = false, wide: Bool = false, action: @escaping () -> Void
    ) {
        self.text = text
        self.symbol = symbol
        self.main = main
        self.wide = wide
        self.action = action
    }
    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if !symbol.isEmpty { Image(systemName: symbol) }
                if !text.isEmpty { Text(text).lineLimit(1) }
            }
            .font(.system(size: 14, weight: .semibold))
            .frame(maxWidth: wide ? .infinity : nil)
            .padding(.horizontal, text.isEmpty ? 9 : 13).frame(height: wide ? 38 : 32)
            .foregroundStyle(main ? .white : Color.sky)
            .background {
                if main {
                    RoundedRectangle(cornerRadius: 11).fill(
                        LinearGradient(
                            colors: [Color(hover ? 0x448bea : 0x347add), Color(0x2156ad)], startPoint: .top,
                            endPoint: .bottom)
                    )
                    .overlay(RoundedRectangle(cornerRadius: 11).strokeBorder(.white.opacity(0.22)))
                    .shadow(color: Color(0x0d397c).opacity(0.18), radius: 3, y: 2)
                } else {
                    Color.clear.glass(11, hover: hover)
                }
            }
            .contentShape(Rectangle())
        }.buttonStyle(Press()).onHover { hover = $0 }.opacity(enabled ? 1 : 0.46)
    }
}
struct CircleButton: View {
    let icon: String
    let label: String
    let action: () -> Void
    @State private var hover = false
    var body: some View {
        Button(action: action) {
            Image(systemName: icon).font(.system(size: 15, weight: .medium)).frame(width: 30, height: 30).glass(
                15, hover: hover)
        }.buttonStyle(Press()).onHover { hover = $0 }.help(label).accessibilityLabel(label)
    }
}
struct Dot: View {
    var color: Color
    var size: CGFloat = 8
    var body: some View { Circle().fill(color).frame(width: size, height: size) }
}
struct Tile<Content: View>: View {
    let action: () -> Void
    @ViewBuilder var content: () -> Content
    @State private var hover = false
    var body: some View {
        Button(action: action) {
            content().frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading).padding(.horizontal, 17)
                .padding(.vertical, 15)
                .contentShape(RoundedRectangle(cornerRadius: 18)).glass(18, hover: hover)
        }.buttonStyle(Press()).onHover { hover = $0 }.animation(.easeOut(duration: 0.16), value: hover)
    }
}
struct GroupCard<Content: View>: View {
    @ViewBuilder var content: () -> Content
    var body: some View {
        VStack(alignment: .leading, spacing: 0) { content() }.frame(maxWidth: .infinity, alignment: .leading)
            .glass()
    }
}
struct Rule: View {
    var body: some View { Rectangle().fill(Color.divider).frame(height: 1).padding(.horizontal, 14) }
}
struct Blank: View {
    let icon: String
    let text: String
    var body: some View {
        VStack(spacing: 12) {
            Image(systemName: icon).font(.system(size: 30, weight: .medium)).foregroundStyle(Color.sky)
            Text(text).font(.system(size: 16, weight: .medium)).foregroundStyle(Color.hint)
        }.frame(maxWidth: .infinity, maxHeight: .infinity).padding(30)
    }
}
extension Agent {
    var color: Color {
        !online ? Color.hint.opacity(0.55) : status == "blocked" ? .warn : status == "away" ? .hint : .minty
    }
}
extension Job {
    var color: Color { state == "done" ? .minty : state == "blocked" ? .warn : state == "open" ? .hint : .sky }
}
struct AppMark: View {
    var size: CGFloat
    var body: some View {
        ZStack {
            ForEach(0..<2, id: \.self) { i in
                Capsule().stroke(
                    LinearGradient(
                        colors: i == 0 ? [Color(0x4596ff), Color(0x2854e9)] : [Color(0x23f2df), Color(0x20adf8)],
                        startPoint: .leading, endPoint: .trailing), lineWidth: size * 0.133
                )
                .frame(width: size * 0.57, height: size * 0.38).offset(x: size * (i == 0 ? -0.18 : 0.18))
            }
        }.rotationEffect(.degrees(-43)).frame(width: size, height: size)
    }
}
