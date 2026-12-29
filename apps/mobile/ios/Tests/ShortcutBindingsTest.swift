// swiftc ios/App/ShortcutBindings.swift ios/Tests/ShortcutBindingsTest.swift -o <output>
@main
struct ShortcutBindingsTest {
  static func main() {
    let commands: Set<String> = ["focusSearch", "commandPalette", "files", "thread.jump.1",
                                 "thread.jump.9", "paletteDismiss", "copyThreadReference"]
    let phone = ShortcutBinding.active(commands, pad: false)
    let pad = ShortcutBinding.active(commands, pad: true)
    precondition(phone.first { $0.input == "k" }?.name == "focusSearch")
    precondition(pad.first { $0.input == "k" }?.name == "commandPalette")
    precondition(phone.allSatisfy { !$0.name.hasPrefix("thread.jump.") })
    precondition(pad.filter { $0.name.hasPrefix("thread.jump.") }.map(\.input) == ["1", "9"])
    precondition(pad.first { $0.input == "f" && $0.chord == .command }?.name == "focusSearch")
    precondition(pad.first { $0.input == "f" && $0.chord == .shiftCommand }?.name == "files")
    precondition(pad.first { $0.name == "paletteDismiss" }?.chord == .plain)
    precondition(ShortcutBinding.active(["commandPalette"], pad: false).isEmpty)
    precondition(ShortcutBinding.active([], pad: true).isEmpty)
    precondition(Set(pad.map { "\($0.input)-\($0.chord)" }).count == pad.count)
  }
}
