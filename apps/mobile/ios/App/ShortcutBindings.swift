struct ShortcutBinding {
  enum Chord { case plain, command, shiftCommand }
  let name: String
  let input: String
  let chord: Chord
  let title: String

  private init(_ name: String, _ input: String, _ chord: Chord, _ title: String) {
    self.name = name
    self.input = input
    self.chord = chord
    self.title = title
  }

  static func active(_ enabled: Set<String>, pad: Bool) -> [Self] {
    var bindings: [Self] = [
      .init("newTask", "n", .command, "New Task"),
      .init("focusSearch", "f", .command, "Find"),
      pad ? .init("commandPalette", "k", .command, "Command Palette")
          : .init("focusSearch", "k", .command, "Focus Search"),
      .init("paletteNext", "down", .plain, "Next Result"),
      .init("palettePrevious", "up", .plain, "Previous Result"),
      .init("paletteDismiss", "escape", .plain, "Close Command Palette"),
      .init("back", "[", .command, "Back"),
      .init("files", "f", .shiftCommand, "Open Files"),
      .init("terminal", "t", .shiftCommand, "Open Terminal"),
      .init("review", "r", .shiftCommand, "Open Review"),
      .init("copyThreadReference", "c", .shiftCommand, "Copy PR Link or Thread"),
      .init("toggleSidebar", "\\", .command, "Toggle Sidebar"),
      .init("cycleHost", "h", .shiftCommand, "Next Machine"),
    ]
    if pad {
      for index in 1...9 {
        bindings.append(.init("thread.jump.\(index)", String(index), .command, "Go to Thread \(index)"))
      }
    }
    return bindings.filter { enabled.contains($0.name) }
  }
}
