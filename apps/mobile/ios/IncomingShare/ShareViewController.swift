import UIKit

final class ShareViewController: UIViewController {
  private let status = UILabel()
  private let save = UIButton(type: .system)
  private let cancel = UIButton(type: .system)
  private var providers: [NSItemProvider] = []

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    providers = (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { item in
      if let attachments = item.attachments, !attachments.isEmpty { return attachments }
      guard let text = item.attributedContentText?.string, !text.isEmpty else { return [] }
      return [NSItemProvider(object: text as NSString)]
    }
    status.numberOfLines = 0
    status.textAlignment = .center
    status.font = .preferredFont(forTextStyle: .headline)
    status.adjustsFontForContentSizeCategory = true
    status.text = "Save to B3Code?\nOpen B3Code afterwards to finish your draft."
    save.configuration = .filled()
    save.setTitle("Save to B3Code", for: .normal)
    save.addTarget(self, action: #selector(submit), for: .touchUpInside)
    cancel.setTitle("Cancel", for: .normal)
    cancel.addTarget(self, action: #selector(dismissShare), for: .touchUpInside)
    let stack = UIStackView(arrangedSubviews: [status, save, cancel])
    stack.axis = .vertical
    stack.spacing = 16
    stack.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(stack)
    NSLayoutConstraint.activate([
      stack.centerXAnchor.constraint(equalTo: view.centerXAnchor),
      stack.centerYAnchor.constraint(equalTo: view.safeAreaLayoutGuide.centerYAnchor),
      stack.widthAnchor.constraint(lessThanOrEqualTo: view.safeAreaLayoutGuide.widthAnchor, constant: -40),
    ])
    if !(1...ShareInbox.limit).contains(providers.count) {
      save.isHidden = true
      status.text = ShareFailure.count.localizedDescription
    }
  }

  @objc private func dismissShare() {
    extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
  }

  @objc private func submit() {
    guard save.isEnabled else { return }
    save.isEnabled = false
    cancel.isEnabled = false
    isModalInPresentation = true
    status.text = "Saving…"
    Task {
      do {
        guard let inbox = ShareInbox.configured() else { throw ShareFailure.unavailable }
        try await ShareLoader.save(providers, to: inbox)
        extensionContext?.completeRequest(returningItems: nil)
      } catch {
        status.text = (error as? ShareFailure ?? .unreadable).localizedDescription
        save.isEnabled = true
        cancel.isEnabled = true
        isModalInPresentation = false
      }
    }
  }
}
