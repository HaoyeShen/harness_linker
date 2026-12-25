import AppKit

let size = CGSize(width: 1024, height: 1024)
let image = NSImage(size: size)
image.lockFocus()
let box = NSBezierPath(roundedRect: CGRect(x: 92, y: 92, width: 840, height: 840), xRadius: 194, yRadius: 194)
let shadow = NSShadow()
shadow.shadowColor = NSColor.black.withAlphaComponent(0.22)
shadow.shadowOffset = CGSize(width: 0, height: -18)
shadow.shadowBlurRadius = 22
NSGraphicsContext.saveGraphicsState()
shadow.set()
NSColor.black.setFill()
box.fill()
NSGraphicsContext.restoreGraphicsState()
func color(_ r: Int, _ g: Int, _ b: Int) -> NSColor {
    NSColor(srgbRed: CGFloat(r) / 255, green: CGFloat(g) / 255, blue: CGFloat(b) / 255, alpha: 1)
}
NSGradient(colors: [color(40, 79, 146), color(16, 36, 77), color(18, 27, 55)])!.draw(in: box, angle: -63)
NSColor.white.withAlphaComponent(0.28).setStroke()
box.lineWidth = 5
box.stroke()
let ctx = NSGraphicsContext.current!.cgContext
ctx.translateBy(x: 512, y: 512)
ctx.rotate(by: .pi / 4)
let glow = NSShadow()
glow.shadowColor = color(20, 126, 255).withAlphaComponent(0.55)
glow.shadowOffset = CGSize(width: 0, height: -8)
glow.shadowBlurRadius = 28
for i in 0...1 {
    let x: CGFloat = i == 0 ? -371 : -62
    let path = NSBezierPath(roundedRect: CGRect(x: x, y: -173, width: 433, height: 346), xRadius: 173, yRadius: 173)
    path.append(
        NSBezierPath(roundedRect: CGRect(x: x + 91, y: -82, width: 251, height: 164), xRadius: 82, yRadius: 82))
    path.windingRule = .evenOdd
    NSGraphicsContext.saveGraphicsState()
    glow.set()
    color(42, 137, 249).setFill()
    path.fill()
    NSGraphicsContext.restoreGraphicsState()
    let colors =
        i == 0
        ? [color(41, 86, 241), color(65, 171, 255), color(111, 219, 255)]
        : [color(0, 161, 240), color(40, 231, 232), color(149, 255, 239)]
    NSGradient(colors: colors)!.draw(in: path, angle: 58)
    NSColor.white.withAlphaComponent(0.35).setStroke()
    path.lineWidth = 3
    path.stroke()
}
image.unlockFocus()
let rep = NSBitmapImageRep(data: image.tiffRepresentation!)!
try rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: "build/icon.png"))
