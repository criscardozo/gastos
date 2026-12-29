import XCTest

/// shared/small-twin-vectors.json — the same cases the web runs in
/// apps/web/src/lib/small-twin-vectors.test.ts (2026-12-10 review, DIV-3).
final class SmallTwinVectorTests: XCTestCase {
    private struct Vectors: Decodable {
        struct Period: Decodable { let startDate: String; let confirmed: Bool }
        struct GateCase: Decodable {
            let name: String; let currentPeriod: Period?; let deferredStart: String?; let canAdd: Bool
        }
        struct SourceCase: Decodable {
            let name: String; let amountCents: Int; let defaultAmountCents: Int; let expected: String
        }
        struct Exp: Decodable { let id: String; let amountCents: Int; let date: String; let categoryId: String }
        struct SignatureCase: Decodable { let name: String; let expenses: [Exp]; let expected: String }
        struct ReopenCase: Decodable {
            let name: String; let expenseId: String
            let previousUsdCents: Int?; let newUsdCents: Int?; let expected: Bool
        }
        struct SelectionCase: Decodable {
            let name: String; let startDates: [String]
            let currentStart: String?; let selection: String?; let expected: String?
        }
        struct Group<T: Decodable>: Decodable { let cases: [T] }
        let periodGate: Group<GateCase>
        let periodSource: Group<SourceCase>
        let ledgerSignature: Group<SignatureCase>
        let reopensCharge: Group<ReopenCase>
        let periodSelection: Group<SelectionCase>
    }

    private func load() throws -> Vectors {
        let url = try XCTUnwrap(
            Bundle(for: SmallTwinVectorTests.self).url(forResource: "small-twin-vectors", withExtension: "json")
        )
        return try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: url))
    }

    func testPeriodGate() throws {
        let v = try load()
        XCTAssertGreaterThan(v.periodGate.cases.count, 3)
        for c in v.periodGate.cases {
            XCTAssertEqual(
                PeriodGate.canAddExpense(
                    currentPeriodStart: c.currentPeriod?.startDate,
                    currentPeriodConfirmed: c.currentPeriod?.confirmed ?? false,
                    deferredStart: c.deferredStart
                ),
                c.canAdd, c.name
            )
        }
    }

    func testPeriodSource() throws {
        for c in try load().periodSource.cases {
            XCTAssertEqual(PeriodSource.of(amountCents: c.amountCents, defaultAmountCents: c.defaultAmountCents), c.expected, c.name)
        }
    }

    func testLedgerSignature() throws {
        for c in try load().ledgerSignature.cases {
            let expenses = c.expenses.map {
                Expense(id: $0.id, amountCents: $0.amountCents, categoryId: $0.categoryId,
                        note: "", date: $0.date, createdBy: "u1")
            }
            XCTAssertEqual(LedgerSignature.of(expenses), c.expected, c.name)
        }
    }

    func testReopensCharge() throws {
        let cases = try load().reopensCharge.cases
        XCTAssertGreaterThan(cases.count, 4)
        for c in cases {
            XCTAssertEqual(
                BankChargeInbox.reopensCharge(
                    expenseId: c.expenseId, previousUsdCents: c.previousUsdCents, newUsdCents: c.newUsdCents
                ),
                c.expected, c.name
            )
        }
    }

    func testPeriodSelection() throws {
        let cases = try load().periodSelection.cases
        XCTAssertGreaterThan(cases.count, 4)
        for c in cases {
            let index = PeriodSelection.reselect(
                viewedStartDate: c.selection, wasViewingCurrent: false,
                startDates: c.startDates,
                currentIndex: c.currentStart.flatMap { c.startDates.firstIndex(of: $0) }
            )
            XCTAssertEqual(index.map { c.startDates[$0] }, c.expected, c.name)
        }
    }
}
