import XCTest

/// Runs `shared/recurring-vectors.json` against the Swift matcher. The
/// TypeScript one runs the same file in apps/web/src/lib/recurring.test.ts —
/// that shared file is the only thing keeping two implementations of a pattern
/// language from drifting apart.
final class RecurringRulesTests: XCTestCase {

    private struct Vectors: Decodable {
        struct MatchCase: Decodable {
            let name: String
            let pattern: String
            let merchant: String
            let expected: Bool
        }
        struct FirstCase: Decodable {
            let name: String
            let patterns: [String]
            let merchant: String
            let expected: String?
        }
        struct EstimateCase: Decodable {
            let name: String
            let usdCents: Int
            let rate: Double?
            let expected: Int?
        }
        struct Matches: Decodable { let cases: [MatchCase] }
        struct Estimate: Decodable { let cases: [EstimateCase] }
        struct FirstMatch: Decodable { let cases: [FirstCase] }
        let matches: Matches
        let firstMatch: FirstMatch
        let estimate: Estimate
    }

    private struct Rule: RecurringRuleLike {
        let pattern: String
        let amountAudCents: Int?
    }

    private static let vectors: Vectors = {
        guard let url = Bundle(for: RecurringRulesTests.self)
            .url(forResource: "recurring-vectors", withExtension: "json") else {
            fatalError("recurring-vectors.json missing from the test bundle")
        }
        do {
            return try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: url))
        } catch {
            fatalError("Could not decode recurring-vectors.json: \(error)")
        }
    }()

    /// IOS-42: a charge the notification just filed waits for Wallet's expense.
    /// The `held` group, which the web runs too.
    func testHeldForWalletMatchesTheSharedVectors() throws {
        struct Held: Decodable {
            struct Case: Decodable {
                let name: String; let source: String?; let ageSeconds: Double?; let expected: Bool
            }
            let holdSeconds: Double
            let cases: [Case]
        }
        struct File: Decodable { let held: Held }
        let url = try XCTUnwrap(
            Bundle(for: RecurringRulesTests.self).url(forResource: "recurring-vectors", withExtension: "json")
        )
        let held = try JSONDecoder().decode(File.self, from: Data(contentsOf: url)).held
        XCTAssertEqual(RecurringRules.walletHoldSeconds, held.holdSeconds)
        XCTAssertGreaterThan(held.cases.count, 4)
        for c in held.cases {
            XCTAssertEqual(
                RecurringRules.heldForWallet(source: c.source, ageSeconds: c.ageSeconds), c.expected, c.name
            )
        }
        let now = Date()
        XCTAssertEqual(
            RecurringRules.walletHoldRemaining(source: "notification", importedAt: now.addingTimeInterval(-30), now: now),
            90, accuracy: 0.001
        )
        XCTAssertEqual(RecurringRules.walletHoldRemaining(source: nil, importedAt: now, now: now), 0)
    }

    /// Every top-level section of the file is one a suite here reads, by NAME.
    ///
    /// The count below could not see this: it adds up the cases of the three
    /// sections it knows, so a fourth section added to the file — `run` was,
    /// on 24/9 — left it green while nothing on this side read it. A total
    /// answers "how many"; the question is "which". `run` is read by
    /// RecurringRunTests.
    func testNoSectionOfTheFileGoesUnread() throws {
        guard let url = Bundle(for: RecurringRulesTests.self)
            .url(forResource: "recurring-vectors", withExtension: "json") else {
            return XCTFail("recurring-vectors.json missing from the test bundle")
        }
        let object = try JSONSerialization.jsonObject(with: Data(contentsOf: url))
        let keys = Set((object as? [String: Any] ?? [:]).keys)
        XCTAssertEqual(
            keys,
            ["version", "comment", "matches", "firstMatch", "estimate", "run", "held"],
            "a section of recurring-vectors.json that no Swift test reads"
        )
    }

    /// A group added to the file that no test reads would leave this suite
    /// green while covering nothing — the same guard the period vectors carry.
    func testEveryVectorIsActuallyRun() {
        XCTAssertEqual(
            Self.vectors.matches.cases.count
                + Self.vectors.firstMatch.cases.count
                + Self.vectors.estimate.cases.count,
            31
        )
    }

    func testPatternsMatchTheSharedVectors() {
        for c in Self.vectors.matches.cases {
            XCTAssertEqual(
                RecurringRules.matches(pattern: c.pattern, merchant: c.merchant),
                c.expected,
                "\(c.name) — pattern \"\(c.pattern)\" against \"\(c.merchant)\""
            )
        }
    }

    func testTheMostSpecificRuleWins() {
        for c in Self.vectors.firstMatch.cases {
            let chosen = RecurringRules.rule(
                for: c.merchant,
                in: c.patterns.map { Rule(pattern: $0, amountAudCents: 1500) }
            )
            XCTAssertEqual(chosen?.pattern, c.expected, c.name)
        }
    }

    func testEstimatesMatchTheSharedVectors() {
        for c in Self.vectors.estimate.cases {
            XCTAssertEqual(
                RecurringRules.estimateAudCents(usdCents: c.usdCents, rate: c.rate),
                c.expected,
                "\(c.name) — US$ \(c.usdCents) at \(String(describing: c.rate))"
            )
        }
    }

    /// The one outcome a rule must never have, asserted rather than assumed.
    func testARuleNeverClaimsEverything() {
        for pattern in ["", "   ", "*", "***"] {
            XCTAssertFalse(
                RecurringRules.matches(pattern: pattern, merchant: "OPAL AUCKLAND ST"),
                "\"\(pattern)\" must claim nothing"
            )
        }
    }
}
