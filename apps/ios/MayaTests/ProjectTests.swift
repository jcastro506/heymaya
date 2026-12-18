import XCTest
@testable import Maya

final class ProjectTests: XCTestCase {
  private func video(_ stage: String = "planned", at: Int = 100, blocker: String = "opening") throws -> Idea {
    let json = """
    {"id":"\(at)","status":"hearted","saved":true,"newForYou":false,"fitWhy":"My idea",
    "evidenceLinks":[],"messageText":"","version":{"from":"starter","hook":"My desk"},
    "shotList":"Show the mess.\\nChange one thing.\\nMatch the first frame.",
    "project":{"stage":"\(stage)","changedAt":\(at),"blocker":"\(blocker)"},
    "effort":{"camera":"hands","minutes":10,"atHome":true}}
    """
    return try JSONDecoder().decode(Idea.self, from: Data(json.utf8))
  }

  func testPicksActiveWorkAheadOfNewFindsAndParkedWork() throws {
    let rows = try [video("parked", at: 200), video("editing", at: 91), video("filmed", at: 95)]
    XCTAssertEqual(Idea.working(rows).map(\.id), ["95", "91"])
    XCTAssertFalse(IdeaFilter.new.includes(rows[1]))
    XCTAssertTrue(IdeaFilter.saved.includes(rows[0]))
    XCTAssertTrue(PracticalFilter.footage.includes(rows[1]))
    XCTAssertFalse(PracticalFilter.footage.includes(rows[0]))
  }

  func testUsesExplicitConstraintsAndBlocker() throws {
    let work = try video("editing", blocker: "confidence")
    XCTAssertEqual(work.nextAction, CreativeBlock.confidence.tip)
    XCTAssertTrue(PracticalFilter.noFace.includes(work))
    XCTAssertTrue(PracticalFilter.home.includes(work))
    XCTAssertTrue(PracticalFilter.short.includes(work))
    XCTAssertEqual(work.project?.step?.next?.1, .ready)
    XCTAssertEqual(work.shotList?.components(separatedBy: .newlines).count, 3)
    XCTAssertFalse(try video("futureState").inProgress)
  }

  func testChoosingOneFocusPrefersRecentWorkAndRespectsSetAside() throws {
    var suggested = try video(at: 210)
    suggested.project = nil
    let active = try video("editing", at: 90)
    let parked = try video("parked", at: 220)
    let unknown = try video("new-stage", at: 230)
    XCTAssertEqual(TodayFocus(ideas: [suggested, parked, active], madeStarter: true), .work(active))
    XCTAssertEqual(TodayFocus(ideas: [parked, suggested], madeStarter: false), .suggestion(suggested))
    XCTAssertEqual(TodayFocus(ideas: [parked, unknown], madeStarter: true), .own)
    XCTAssertEqual(TodayFocus(ideas: [], madeStarter: false), .start)
  }

  func testShotNumbersTimesAndNotesStayDistinct() {
    let text = "   \n 1. Start close.\r\n2) Pull back.\n• 0:02 Hold.\n\nShow the words.\nYou can skip the intro."
    let short = VideoPlan(text: text, hasEffort: true)
    XCTAssertEqual(short.shots, ["Start close.", "Pull back.", "0:02 Hold."])
    XCTAssertEqual(short.notes, ["Show the words.", "You can skip the intro."])
    let long = VideoPlan(text: text, hasEffort: false)
    XCTAssertEqual(long.shots.count, 5)
    XCTAssertTrue(long.notes.isEmpty)
    XCTAssertTrue(VideoPlan(text: " \t ", hasEffort: true).shots.isEmpty)
  }

  func testNextActionFollowsStageInsteadOfReusingTheFirstShot() throws {
    var row = try video("planned", blocker: "")
    XCTAssertEqual(row.nextAction, "Show the mess.")
    XCTAssertTrue(row.openLabel.contains("shot list"))
    row.shotList = "  \n "
    XCTAssertFalse(row.openLabel.contains("shot list"))
    XCTAssertFalse(row.nextAction.isEmpty)
    for stage in ["filmed", "editing", "ready"] {
      let idea = try video(stage, blocker: "")
      XCTAssertFalse(idea.openLabel.contains("shot list"))
      XCTAssertNotEqual(idea.nextAction, "Show the mess.")
    }
    let stuck = try video("planned", blocker: "time")
    XCTAssertEqual(stuck.nextAction, CreativeBlock.time.tip)
    XCTAssertFalse(stuck.openLabel.contains("shot list"))
  }

  func testInternalReasoningNeverBecomesAHeadingOrMessage() throws {
    func sample(_ text: String) throws -> Idea {
      let json = """
      {"id":"video","status":"sent","saved":false,"newForYou":false,
      "fitWhy":"internal ranking","evidenceLinks":[],"sentAt":100,
      "messageText":"\(text)","version":{"why":"Mirrors her top post","hook":"  "}}
      """
      return try JSONDecoder().decode(Idea.self, from: Data(json.utf8))
    }
    let unsafe = try sample("A title — mirrors her top post")
    XCTAssertEqual(unsafe.videoTitle, "A video idea")
    XCTAssertNil(unsafe.creatorMessage)
    XCTAssertNil(try sample("Internal ranking").creatorMessage)
    XCTAssertEqual(try sample("Try the wide shot.").creatorMessage, "Try the wide shot.")
  }

  @MainActor
  func testNumbersDropOutOfTodayWhenStaleOrInTheFuture() {
    let now = Date(timeIntervalSince1970: 1_800_000_000)
    func post(_ hours: Double) -> OwnPost {
      OwnPost(id: String(hours), url: "", platform: "tiktok", createTime: 0, views: 20, multiple: 1,
              metricsAsOf: (now.timeIntervalSince1970 - hours * 3600) * 1000)
    }
    let all = [post(84 * 24), post(49), post(48), post(0), post(-1)]
    XCTAssertEqual(PostsSection.recent(all, now: now), [post(48), post(0)])
  }

  func testOnlySubscribesToNeededSupportingQueries() throws {
    let now = Date(timeIntervalSince1970: 1_800_000_000)
    let stamp = now.timeIntervalSince1970 * 1000
    let empty = Today(statusLine: "", linked: false, paired: true, dossier: false, sentToday: [], nextBlock: nil, week: [])
    let first = TodayNeeds(empty, now: now)
    XCTAssertFalse(first.calendar)
    XCTAssertFalse(first.week)
    XCTAssertFalse(first.reading)
    var linked = empty
    linked.linked = true
    XCTAssertTrue(TodayNeeds(linked, now: now).reading)
    let post = OwnPost(id: "recent", url: "", platform: "tiktok", createTime: stamp, views: 20, multiple: nil, metricsAsOf: stamp)
    let block = NextBlock(kind: "film", start: stamp + 1_000, end: stamp + 1_100, title: "Film", status: "confirmed")
    let creator = Today(statusLine: "", linked: true, paired: true, dossier: true, sentToday: [], nextBlock: block, week: [post])
    let current = TodayNeeds(creator, now: now)
    XCTAssertTrue(current.calendar)
    XCTAssertTrue(current.week)
    XCTAssertFalse(current.reading)
    XCTAssertFalse(TodayNeeds(creator, now: now.addingTimeInterval(50 * 3_600)).week)
  }

  #if DEBUG
  func testOfflineVideoFixturesDecodeByWholeQueryAndNeverBorrowCapturedRows() throws {
    for scene in VideoFixture.allCases {
      let today = try XCTUnwrap(scene.decode("ui:today", as: Today.self))
      let round = try XCTUnwrap(scene.decode("engage/round:today", as: EngageRound.self))
      let projects = try XCTUnwrap(scene.decode("ui:ideas", as: [Idea].self))
      let plan = try XCTUnwrap(scene.decode("ui:plan", as: Plan.self))
      let edits = try XCTUnwrap(scene.decode("agent/draftGuide:list", as: [EditRecord].self))
      XCTAssertTrue(round.items.isEmpty)
      XCTAssertTrue(today.sentToday.isEmpty)
      XCTAssertEqual(projects.count, scene == .new ? 0 : 1)
      XCTAssertEqual(plan.blocks.count, scene == .proposed ? 1 : 0)
      XCTAssertEqual(edits.count, scene == .editing ? 1 : 0)
      if scene == .editing { XCTAssertEqual(edits.first?.ideaId, projects.first?.id) }
      XCTAssertNil(scene.decode("other:today", as: Today.self))
    }
  }
  #endif
}
