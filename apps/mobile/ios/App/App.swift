import BakeNativeKit
import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
  func application(_ application: UIApplication,
                   configurationForConnecting session: UISceneSession,
                   options: UIScene.ConnectionOptions) -> UISceneConfiguration {
    UISceneConfiguration(name: "Default", sessionRole: session.role)
  }
}

/// The whole app: a UIViewController hosting BakeNative's direct `BakeNativeRootView` for React (src/App.tsx).
final class RootViewController: UIViewController {
  private let rootView = BakeNativeRootView()
  weak var shortcutWindow: ShortcutWindow?
  private lazy var pickers = SystemPickers(root: self)

  override var preferredStatusBarStyle: UIStatusBarStyle { rootView.preferredStatusBarStyle }

  override func loadView() {
    rootView.isAppRoot = true
    view = rootView
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    rootView.installScreenStack(in: self)
    rootView.onPreferredChromeStyleChanged = { [weak self] in self?.setNeedsStatusBarAppearanceUpdate() }
    registerBakeViews()
    for module in bakeRegistryModules() where !(module is ActivityResultModule) {
      if let shortcuts = module as? HardwareShortcutsModule { shortcutWindow?.bind(shortcuts) }
      rootView.registerModule(module)
    }
    rootView.registerModule(ActivityResultModule(handlers: pickers.handlers))
    #if DEBUG
    if let path = ProcessInfo.processInfo.environment["BAKE_BUNDLE"], !path.isEmpty {
      #if targetEnvironment(simulator)
      let dir = URL(fileURLWithPath: path, isDirectory: true)
      #else
      // devicectl copies to a path inside this app's data container.
      let dir = URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent(path, isDirectory: true)
      #endif
      // Also report hydration when a prebuilt Swift package has no debug socket.
      let start = Date()
      rootView.onHydrated = { _ in
        let ms = Int(Date().timeIntervalSince(start) * 1000)
        FileHandle.standardError.write(Data("bake-dev shown hydrated \(ms) \(path)\n".utf8))
      }
      rootView.loadBundle(at: dir)
      return
    }
    #endif
    guard let dir = Bundle.main.url(forResource: "Bundle", withExtension: nil) else { return }
    rootView.loadBundle(at: dir)
  }
}

/// The text of the status bar follows the page on top.
final class NavigationController: UINavigationController {
  override var childForStatusBarStyle: UIViewController? { topViewController }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  #if DEBUG
  func sceneDidBecomeActive(_ scene: UIScene) {
    (window as? BakePerfWindow)?.syncMonitor()
  }

  #endif

  func sceneWillResignActive(_ scene: UIScene) {
    (window as? ShortcutWindow)?.releaseHints()
    #if DEBUG
    (window as? BakePerfWindow)?.stopMonitor()
    #endif
  }

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    guard let scene = scene as? UIWindowScene else { return }
    BakeNativeLinking.handleLaunch(options: options)
    #if DEBUG
    let window = BakePerfWindow(windowScene: scene)
    window.shakeMenu = true
    #else
    let window = ShortcutWindow(windowScene: scene)
    #endif
    let root = RootViewController()
    root.shortcutWindow = window
    let nav = NavigationController(rootViewController: root)
    // Hide the empty navigation bar by default so headerless screens do not get a 44pt phantom top
    // inset; screens that mount `<Header>` reveal the bar via `BakeNativeRootView` / `BakeScreenStack`.
    nav.isNavigationBarHidden = true
    window.rootViewController = nav
    window.makeKeyAndVisible()
    self.window = window
  }

  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    BakeNativeLinking.handleOpen(contexts: URLContexts)
  }

  func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    BakeNativeLinking.handleOpen(activity: userActivity)
  }
}
