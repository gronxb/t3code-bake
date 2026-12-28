/// One presentation owns the reply until its own delegate, dismissal or task cancellation wins.
@MainActor
final class PickerSelection<Picker: AnyObject & Sendable, Item> {
  private var pending: (picker: Picker, reply: CheckedContinuation<[Item], Error>, teardown: () -> Void)?
  var isActive: Bool { pending != nil }

  func select(
    _ picker: Picker, unavailable: @autoclosure () -> Error,
    present: () throws -> Void, teardown: @escaping () -> Void
  ) async throws -> [Item] {
    try await withTaskCancellationHandler {
      try await withCheckedThrowingContinuation { reply in
        guard !Task.isCancelled else { reply.resume(returning: []); return }
        guard pending == nil else { reply.resume(throwing: unavailable()); return }
        pending = (picker, reply, teardown)
        do { try present() }
        catch { finish(picker, .failure(error)) }
      }
    } onCancel: {
      Task { @MainActor [weak self, weak picker] in
        if let picker { self?.finish(picker, .success([])) }
      }
    }
  }

  func finish(_ picker: Picker, _ result: Result<[Item], Error>) {
    guard let current = pending, current.picker === picker else { return }
    pending = nil
    current.teardown()
    current.reply.resume(with: result)
  }
}
