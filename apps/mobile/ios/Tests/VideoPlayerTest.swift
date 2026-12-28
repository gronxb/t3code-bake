// swiftc native/video-player/VideoSource.ios.swift ios/Tests/VideoPlayerTest.swift -o <output>
import Foundation

@main
struct VideoPlayerTest {
  static func main() async throws {
    let fs = FileManager.default
    let root = fs.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    let home = root.appendingPathComponent("app")
    let sibling = root.appendingPathComponent("app-other")
    try fs.createDirectory(at: home, withIntermediateDirectories: true)
    try fs.createDirectory(at: sibling, withIntermediateDirectories: true)
    let file = home.appendingPathComponent("a clip.mov")
    let outside = sibling.appendingPathComponent("other.mov")
    try Data([1]).write(to: file)
    try Data([2]).write(to: outside)
    let link = home.appendingPathComponent("link.mov")
    try fs.createSymbolicLink(at: link, withDestinationURL: outside)
    let local = try VideoInput.url(file.absoluteString, home: home)
    precondition(local == file.resolvingSymlinksInPath())
    for raw in ["https://example.org/a?token=a%2Bb", "http://localhost:9000/clip"] {
      let remote = try VideoInput.url(raw, home: home)
      precondition(remote.absoluteString == raw)
    }
    for raw in ["", "https:///missing-host", "data:video/mp4,abc", "content://media/123",
                "file://server/share/file.mov", file.path, home.absoluteString, outside.absoluteString,
                link.absoluteString, home.appendingPathComponent("missing").absoluteString,
                home.absoluteString + "/../app-other/other.mov"] {
      do {
        _ = try VideoInput.url(raw, home: home)
        fatalError("Accepted invalid video source: \(raw)")
      } catch VideoInput.Failure.invalidSource {}
    }

    precondition(VideoInput.edge(Int.max) == 2048 && VideoInput.edge(480) == 480)
    precondition(VideoInput.edge(-2) == 1)
    precondition(VideoInput.position(-1, duration: 10) == 0)
    precondition(VideoInput.position(12, duration: 10) == 10)
    precondition(VideoInput.position(12, duration: .nan) == 12)
    precondition(VideoInput.position(.infinity, duration: 20) == 0)
    let handles = VideoHandles()
    let ids = await withTaskGroup(of: Int.self) { group in
      for _ in 0..<1000 { group.addTask { handles.next() } }
      var result = Set<Int>()
      for await id in group { result.insert(id) }
      return result
    }
    precondition(ids == Set(1...1000))
    print("Video source, symlink confinement, seek, poster bounds and concurrent handle tests passed")
  }
}
