import XCTest

/// IOS-22 (2026-12-10 review): the period on screen is kept by start date.
final class PeriodSelectionTests: XCTestCase {
    func testAnEarlyStartTakesTheCurrentScreenToTheNewPeriod() {
        // The household was on 2026-12-05 (current); starting the next one
        // early appends 2026-12-11, which is now current.
        XCTAssertEqual(
            PeriodSelection.reselect(
                viewedStartDate: "2026-12-05", wasViewingCurrent: true,
                startDates: ["2026-11-28", "2026-12-05", "2026-12-11"], currentIndex: 2
            ),
            2
        )
    }

    func testABrowsedPeriodStaysPutWhenTheWindowSlides() {
        // Past the window the oldest drops off and every index moves by one.
        XCTAssertEqual(
            PeriodSelection.reselect(
                viewedStartDate: "2026-11-21", wasViewingCurrent: false,
                startDates: ["2026-11-21", "2026-11-28", "2026-12-05"], currentIndex: 2
            ),
            0
        )
    }

    func testNothingChosenOrAGonePeriodFallsBackToTheCurrentOne() {
        XCTAssertEqual(
            PeriodSelection.reselect(
                viewedStartDate: nil, wasViewingCurrent: false,
                startDates: ["2026-12-05"], currentIndex: 0
            ),
            0
        )
        XCTAssertEqual(
            PeriodSelection.reselect(
                viewedStartDate: "2026-10-01", wasViewingCurrent: false,
                startDates: ["2026-11-28", "2026-12-05"], currentIndex: 1
            ),
            1
        )
    }
}
