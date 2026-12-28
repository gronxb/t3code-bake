// swiftc ios/App/PickerSelection.swift ios/Tests/PickerSelectionTest.swift -o <output>
@main
struct PickerSelectionTest {
  final class Picker: Sendable {}
  enum Failure: Error { case busy, rejected }

  @MainActor static func main() async throws {
    let slot = PickerSelection<Picker, Int>()
    let first = Picker(), second = Picker()
    var closed = 0
    do {
      _ = try await slot.select(first, unavailable: Failure.busy, present: {
        throw Failure.rejected
      }, teardown: { closed += 1 })
      fatalError("Missing presentation error")
    } catch Failure.rejected {}
    precondition(!slot.isActive && closed == 1)

    let task = Task { @MainActor in
      try await slot.select(second, unavailable: Failure.busy, present: {}, teardown: { closed += 1 })
    }
    while !slot.isActive { await Task.yield() }
    do {
      _ = try await slot.select(first, unavailable: Failure.busy, present: {
        fatalError("Presented a second picker")
      }, teardown: { fatalError("Tore down a rejected request") })
      fatalError("Missing busy error")
    } catch Failure.busy {}
    slot.finish(first, .success([]))
    precondition(slot.isActive && closed == 1)
    slot.finish(second, .success([42]))
    slot.finish(second, .success([]))
    let result = try await task.value
    precondition(result == [42] && !slot.isActive && closed == 2)

    let cancel = Task { @MainActor in
      try await slot.select(first, unavailable: Failure.busy, present: {}, teardown: { closed += 1 })
    }
    while !slot.isActive { await Task.yield() }
    cancel.cancel()
    let canceled = try await cancel.value
    precondition(canceled.isEmpty && !slot.isActive && closed == 3)
    let early = Task { @MainActor in
      try await slot.select(second, unavailable: Failure.busy, present: {
        fatalError("Presented after cancellation")
      }, teardown: { fatalError("Closed an unpresented picker") })
    }
    early.cancel()
    let skipped = try await early.value
    precondition(skipped.isEmpty && !slot.isActive && closed == 3)
    print("PickerSelection passed")
  }
}
