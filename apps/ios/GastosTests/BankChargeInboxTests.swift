import XCTest

/// The 48-hour window a dismissed bank charge can be taken back in.
///
/// The TypeScript twin is tested in apps/web/src/lib/bank-charges.test.ts. What
/// the two must agree on — the states and the three lists — is in
/// shared/bank-charge-inbox-vectors.json, which both run
/// (testInboxMatchesTheSharedVectors here, bank-charge-inbox-vectors.test.ts
/// there).
final class BankChargeInboxTests: XCTestCase {

    private let now = Date(timeIntervalSince1970: 1_786_000_000)

    /// `hours` before `now`.
    private func ago(_ hours: Double) -> Date {
        now.addingTimeInterval(-hours * 3600)
    }

    private func charge(_ id: String, dismissedAt: Date?) -> BankCharge {
        BankCharge(
            docId: id,
            usdCents: 1000,
            date: "2026-08-14",
            merchant: "COLES 0831",
            cardLast4: nil,
            dismissedAt: dismissedAt
        )
    }

    func testWindowMatchesTheWeb() {
        // The web hard-codes the same number; if this changes, that does.
        XCTAssertEqual(BankChargeInbox.dismissWindowHours, 48)
    }

    func testPendingIsWhatWasNeverDismissed() {
        XCTAssertTrue(BankChargeInbox.isPending(charge("a", dismissedAt: nil)))
        XCTAssertFalse(BankChargeInbox.isPending(charge("a", dismissedAt: ago(1))))
    }

    func testFreshDismissalStaysRecoverable() {
        let c = charge("a", dismissedAt: ago(1))
        XCTAssertTrue(BankChargeInbox.isRecoverable(c, now: now))
        XCTAssertFalse(BankChargeInbox.isExpired(c, now: now))
    }

    func testPastTheWindowItIsExpired() {
        let c = charge("a", dismissedAt: ago(49))
        XCTAssertFalse(BankChargeInbox.isRecoverable(c, now: now))
        XCTAssertTrue(BankChargeInbox.isExpired(c, now: now))
    }

    func testExactlyFortyEightHoursIsOut() {
        // Keeps "recoverable for 48 hours" literally true.
        XCTAssertTrue(BankChargeInbox.isExpired(charge("a", dismissedAt: ago(48)), now: now))
        XCTAssertTrue(BankChargeInbox.isRecoverable(charge("a", dismissedAt: ago(47.98)), now: now))
    }

    func testAPendingChargeIsNeitherExpiredNorRecoverable() {
        // The sweep keys off isExpired, so a pending charge answering `true`
        // here would delete a charge nobody has even looked at.
        let c = charge("a", dismissedAt: nil)
        XCTAssertFalse(BankChargeInbox.isExpired(c, now: now))
        XCTAssertFalse(BankChargeInbox.isRecoverable(c, now: now))
    }

    func testAStampFromTheFutureNeverExpires() {
        // Clock skew between the server stamp and this device: err towards
        // keeping the charge, never towards deleting a recoverable one.
        XCTAssertFalse(BankChargeInbox.isExpired(charge("a", dismissedAt: ago(-2)), now: now))
    }

    func testAMatchedChargeIsListedNowhereUntilTheSweep() {
        // A match keeps the charge, so the bank's email for the same purchase
        // cannot file it again, and stamps it dismissed: it must not come back
        // under Descartados with a Restaurar that undoes nothing anybody did.
        var matched = charge("matched", dismissedAt: ago(2))
        matched.assignedAt = ago(2)
        var old = charge("old", dismissedAt: ago(72))
        old.assignedAt = ago(72)
        let result = BankChargeInbox.partition([matched, old], now: now)
        XCTAssertEqual(result.pending, [])
        XCTAssertEqual(result.dismissed, [])
        XCTAssertEqual(result.expired.map(\.id), ["old"])
    }

    func testPartitionSplitsTheThreeStatesAndLosesNothing() {
        let charges = [
            charge("pending", dismissedAt: nil),
            charge("fresh", dismissedAt: ago(2)),
            charge("stale", dismissedAt: ago(72)),
            charge("edge", dismissedAt: ago(47)),
        ]
        let result = BankChargeInbox.partition(charges, now: now)

        XCTAssertEqual(result.pending.map(\.id), ["pending"])
        XCTAssertEqual(result.dismissed.map(\.id), ["fresh", "edge"])
        XCTAssertEqual(result.expired.map(\.id), ["stale"])
        XCTAssertEqual(
            result.pending.count + result.dismissed.count + result.expired.count,
            charges.count
        )
    }

    func testNewestDismissalComesFirst() {
        // The likeliest slip is the most recent one, so it is the one on top.
        let result = BankChargeInbox.partition(
            [
                charge("old", dismissedAt: ago(40)),
                charge("new", dismissedAt: ago(1)),
                charge("mid", dismissedAt: ago(20)),
            ],
            now: now
        )
        XCTAssertEqual(result.dismissed.map(\.id), ["new", "mid", "old"])
    }

    func testEmptyInEmptyOut() {
        XCTAssertEqual(BankChargeInbox.partition([], now: now), BankChargeInbox.Partition())
    }

    /// The undo on a filed expense's row updates its charge, so it is only
    /// offered while the charge is still there to update. Offered after the
    /// sweep, it failed with "No se pudo guardar" (the web's e2e drives the
    /// same case through the screen).
    func testAFilingCanBeUndoneOnlyWhileItsChargeIsThere() {
        let charges = [
            charge("kept", dismissedAt: ago(1)),
            charge("stale", dismissedAt: ago(49)),
        ]
        XCTAssertTrue(BankChargeInbox.canUndoFiling(chargeId: "kept", charges: charges, now: now))
        XCTAssertFalse(
            BankChargeInbox.canUndoFiling(chargeId: "stale", charges: charges, now: now),
            "past the window: the sweep is about to take it"
        )
        XCTAssertFalse(
            BankChargeInbox.canUndoFiling(chargeId: "swept", charges: charges, now: now),
            "already gone"
        )
        XCTAssertFalse(
            BankChargeInbox.canUndoFiling(chargeId: nil, charges: charges, now: now),
            "typed, not filed"
        )
    }

    // MARK: Shared vectors

    func testInboxMatchesTheSharedVectors() throws {
        struct Vectors: Decodable {
            struct State: Decodable {
                let name, now: String
                let dismissedAt: String?
                let assigned, pending, expired, recoverable: Bool
            }
            struct Charge: Decodable {
                let id: String
                let dismissedAt: String?
                let assigned: Bool
            }
            struct Lists: Decodable, Equatable {
                let pending, dismissed, expired: [String]
            }
            struct Partition: Decodable {
                let name, now: String
                let charges: [Charge]
                let expected: Lists
            }
            let dismissWindowHours: Double
            let states: [State]
            let partitions: [Partition]
        }
        let url = try XCTUnwrap(
            Bundle(for: BankChargeInboxTests.self)
                .url(forResource: "bank-charge-inbox-vectors", withExtension: "json")
        )
        let vectors = try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: url))
        XCTAssertEqual(BankChargeInbox.dismissWindowHours, vectors.dismissWindowHours)

        let iso = ISO8601DateFormatter()
        func instant(_ raw: String) throws -> Date { try XCTUnwrap(iso.date(from: raw), raw) }
        func make(_ id: String, _ dismissedAt: String?, assigned: Bool) throws -> BankCharge {
            var c = charge(id, dismissedAt: try dismissedAt.map(instant))
            // The web's `assigned` flag is `assignedAt != nil` here; matching
            // stamps both fields in the same write.
            if assigned { c.assignedAt = c.dismissedAt ?? now }
            return c
        }

        XCTAssertGreaterThan(vectors.states.count, 2)
        for v in vectors.states {
            let c = try make("x", v.dismissedAt, assigned: v.assigned)
            let at = try instant(v.now)
            XCTAssertEqual(BankChargeInbox.isPending(c), v.pending, v.name)
            XCTAssertEqual(BankChargeInbox.isExpired(c, now: at), v.expired, v.name)
            XCTAssertEqual(BankChargeInbox.isRecoverable(c, now: at), v.recoverable, v.name)
        }

        XCTAssertGreaterThan(vectors.partitions.count, 2)
        for v in vectors.partitions {
            let charges = try v.charges.map { try make($0.id, $0.dismissedAt, assigned: $0.assigned) }
            let result = BankChargeInbox.partition(charges, now: try instant(v.now))
            XCTAssertEqual(
                Vectors.Lists(
                    pending: result.pending.map(\.id),
                    dismissed: result.dismissed.map(\.id),
                    expired: result.expired.map(\.id)
                ),
                v.expected, v.name
            )
        }
    }

    // MARK: Reopening the charge behind a verification

    private func assigned(_ id: String, usd: Int, date: String) -> BankCharge {
        var c = BankCharge(
            docId: id, usdCents: usd, date: date, merchant: "COLES 0831",
            cardLast4: "2024", dismissedAt: ago(1)
        )
        c.assignedAt = ago(1)
        return c
    }

    func testReopensTheAssignedChargeWithThatUsdNearestTheExpense() throws {
        let day = try XCTUnwrap(CalendarDate("2026-12-01"))
        let charges = [
            assigned("far", usd: 2609, date: "2026-11-27"),   // 4 days: outside
            assigned("near", usd: 2609, date: "2026-12-02"),  // 1 day
            assigned("other", usd: 1857, date: "2026-12-01"), // another amount
        ]
        XCTAssertEqual(
            BankChargeInbox.chargeToReopen(charges, usdCents: 2609, expenseDate: day)?.id,
            "near"
        )
    }

    func testSavingTheSameUsdDoesNotTakeTheVerificationBack() {
        // IOS-21: the verify sheet saved untouched reopened the charge.
        XCTAssertFalse(BankChargeInbox.verificationTakenBack(previousUsdCents: 2609, newUsdCents: 2609))
        XCTAssertTrue(BankChargeInbox.verificationTakenBack(previousUsdCents: 2609, newUsdCents: 2610))
        XCTAssertTrue(BankChargeInbox.verificationTakenBack(previousUsdCents: 2609, newUsdCents: nil))
        // Nothing verified it, so there is nothing to take back.
        XCTAssertFalse(BankChargeInbox.verificationTakenBack(previousUsdCents: nil, newUsdCents: 2609))
    }

    func testOnlyAssignedChargesAreReopened() throws {
        let day = try XCTUnwrap(CalendarDate("2026-12-01"))
        // Pending, or dismissed by hand: neither is what verified the expense.
        let pending = charge("pending", dismissedAt: nil)
        let dismissed = charge("dismissed", dismissedAt: ago(2))
        var both = [pending, dismissed]
        for i in both.indices { both[i].usdCents = 2609; both[i].date = "2026-12-01" }
        XCTAssertNil(BankChargeInbox.chargeToReopen(both, usdCents: 2609, expenseDate: day))
        XCTAssertNil(BankChargeInbox.chargeToReopen(
            [assigned("x", usd: 2609, date: "2026-11-20")], usdCents: 2609, expenseDate: day
        ), "outside the window: not this expense's charge")
    }

    func testReopenMatchesTheSharedVectors() throws {
        struct Vectors: Decodable {
            struct Charge: Decodable {
                let id: String
                let usdCents: Int
                let date: String
                let assigned: Bool
            }
            struct Case: Decodable {
                let name: String
                let usdCents: Int
                let expenseDate: String
                let charges: [Charge]
                let expected: String?
            }
            let reopenWindowDays: Int
            let cases: [Case]
        }
        let url = try XCTUnwrap(
            Bundle(for: BankChargeInboxTests.self)
                .url(forResource: "bank-charge-reopen-vectors", withExtension: "json")
        )
        let vectors = try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: url))
        XCTAssertEqual(BankChargeInbox.reopenWindowDays, vectors.reopenWindowDays)
        XCTAssertGreaterThan(vectors.cases.count, 2)
        for c in vectors.cases {
            let charges = c.charges.map { v -> BankCharge in
                var charge = BankCharge(
                    docId: v.id, usdCents: v.usdCents, date: v.date, merchant: "",
                    cardLast4: nil, dismissedAt: v.assigned ? ago(1) : nil
                )
                if v.assigned { charge.assignedAt = ago(1) }
                return charge
            }
            let day = try XCTUnwrap(CalendarDate(c.expenseDate))
            XCTAssertEqual(
                BankChargeInbox.chargeToReopen(charges, usdCents: c.usdCents, expenseDate: day)?.id,
                c.expected, c.name
            )
        }
    }
}
