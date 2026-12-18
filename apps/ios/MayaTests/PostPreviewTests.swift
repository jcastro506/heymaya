import Foundation
import XCTest
@testable import Maya

private actor PreviewResponses {
  var count = 0
  func read(_ link: String) async -> PostPreview {
    count += 1
    await Task.yield()
    return count == 1 ? PostPreview.fallback(for: link) : PostPreview(
      thumbnail: URL(string: "https://p16.tiktokcdn-us.com/thumb"),
      author: nil, handle: PostPreview.handle(of: link), title: nil, platform: .tiktok)
  }
}

final class PostPreviewTests: XCTestCase {
  func testOnlyActualPostAddressesReceiveThePlatformLabel() {
    for link in ["https://not-tiktok.com/@fake/video/1","http://tiktok.com/@fake/video/1",
      "https://www.tiktok.com@example.test/@fake/video/1","https://example.test/?u=https://tiktok.com/@fake/video/1",
      "https://tiktok.com/@fake/video/1/more","https://tiktok.com/@fake/video/abc","https://tiktok.com/@fake/video/1%20",
      "https://tiktok.com:9876/@fake/video/1", "https://www.tiktok.com/@fake/video/1 https://another.test"] {
      XCTAssertNil(PostPreview.publicURL(link), link)
      XCTAssertEqual(PostPreview.platform(of: link), .other)
      XCTAssertEqual(EvidenceLabel.text(link), "The post")
    }
    let original = "https://m.tiktok.com/@my.name/video/1234/?tracking=identifier#clip"
    XCTAssertEqual(PostPreview.handle(of: original), "@my.name")
    XCTAssertEqual(PostPreview.publicURL(original)?.absoluteString,"https://www.tiktok.com/@my.name/video/1234")
    XCTAssertEqual(PostPreview.publicURL("https://vm.tiktok.com/AbC9/?caption=1")?.absoluteString,"https://vm.tiktok.com/AbC9/")
  }

  func testThumbnailHostsMatchTheBackendAndStoredCoversUseThisDeployment() {
    XCTAssertNil(PostPreview.thumbnailURL("https://example.test/img.jpg"))
    XCTAssertNil(PostPreview.thumbnailURL("https://p16.tiktokcdn-us.com.example.test/"))
    XCTAssertNotNil(PostPreview.thumbnailURL("https://p16.tiktokcdn-us.com/ok"))
    let source = "https://maya-123.convex.cloud"
    XCTAssertNotNil(PostPreview.storedURL(source + "/api/storage/abc", origin: source))
    XCTAssertNil(PostPreview.storedURL(source + "/api/storage/abc", origin: "https://other.convex.cloud"))
    XCTAssertNil(PostPreview.storedURL(source + "/other", origin: source))
  }

  func testInFlightAndWarmCallsShareOnePublicResultAndFailuresExpireSooner() async {
    let replies = PreviewResponses()
    let reader = PostPreviews { await replies.read($0) }
    let at = Date(timeIntervalSince1970: 1000)
    let link = "https://www.tiktok.com/@name/video/1"
    await withTaskGroup(of: Void.self) { group in
      for i in 1...10 {
        group.addTask { _ = await reader.preview(for: link + "?tracking=\(i)",now: at) }
      }
    }
    _ = await reader.preview(for: "https://wrong.example/other", now: at)
    _ = await reader.preview(for: link, now: at.addingTimeInterval(299))
    let first = await replies.count
    XCTAssertEqual(first,1)
    let next = await reader.preview(for:link,now:at.addingTimeInterval(300))
    XCTAssertNotNil(next.thumbnail)
    _ = await reader.preview(for:link,now:at.addingTimeInterval(6 * 3600 + 299))
    let warm = await replies.count
    XCTAssertEqual(warm,2)
    _ = await reader.preview(for:link,now:at.addingTimeInterval(6 * 3600 + 300))
    let cold = await replies.count
    XCTAssertEqual(cold,3)
  }
}
