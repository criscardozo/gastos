import XCTest

/// The Tarjetas logic against the vectors the web runs too: statement windows
/// (shared/card-statement-vectors.json), the peso taxes
/// (shared/card-tax-vectors.json) and which USD→ARS rate values a statement
/// (shared/usd-ars-rate-vectors.json). The TypeScript side is
/// apps/web/src/lib/card-statement-vectors.test.ts, card-tax-vectors.test.ts
/// and usd-ars-rate-vectors.test.ts.
final class CardVectorsTests: XCTestCase {

    private func load<T: Decodable>(_ name: String, as type: T.Type) throws -> T {
        let url = try XCTUnwrap(
            Bundle(for: CardVectorsTests.self).url(forResource: name, withExtension: "json")
        )
        return try JSONDecoder().decode(T.self, from: Data(contentsOf: url))
    }

    private func day(_ raw: String) throws -> CalendarDate {
        try XCTUnwrap(CalendarDate(raw), raw)
    }

    // MARK: Statement windows

    private struct Range: Decodable {
        let startDate: String
        let closingDate: String
        let dueDate: String
    }

    private struct StatementVectors: Decodable {
        struct AddMonths: Decodable { let name, date: String; let months: Int; let expected: String }
        struct Next: Decodable { let name: String; let previous, expected: Range }
        struct First: Decodable { let name, today: String; let expected: Range }
        struct PastClosing: Decodable { let name, today: String; let statement: Range?; let expected: Bool }
        struct Clamp: Decodable { let name, today: String; let statement: Range?; let expected: String }
        let addMonthsKeepingDay: [AddMonths]
        let nextStatementProposal: [Next]
        let firstProposal: [First]
        let isPastClosing: [PastClosing]
        let clampToStatement: [Clamp]
    }

    private func range(_ r: Range?) throws -> StatementRange? {
        guard let r else { return nil }
        return StatementRange(
            startDate: try day(r.startDate),
            closingDate: try day(r.closingDate),
            dueDate: try day(r.dueDate)
        )
    }

    /// As raw strings, so a failure prints the dates rather than structs.
    private func raw(_ r: StatementRange) -> [String] {
        [r.startDate.raw, r.closingDate.raw, r.dueDate.raw]
    }

    private func raw(_ r: Range) -> [String] { [r.startDate, r.closingDate, r.dueDate] }

    func testStatementWindowsMatchTheSharedVectors() throws {
        let v = try load("card-statement-vectors", as: StatementVectors.self)

        XCTAssertGreaterThan(v.addMonthsKeepingDay.count, 2)
        for c in v.addMonthsKeepingDay {
            XCTAssertEqual(CardLogic.addMonthsKeepingDay(try day(c.date), c.months).raw, c.expected, c.name)
        }

        XCTAssertGreaterThan(v.nextStatementProposal.count, 2)
        for c in v.nextStatementProposal {
            let previous = try XCTUnwrap(try range(c.previous))
            XCTAssertEqual(raw(CardLogic.nextStatementProposal(after: previous)), raw(c.expected), c.name)
        }

        XCTAssertGreaterThan(v.firstProposal.count, 2)
        for c in v.firstProposal {
            XCTAssertEqual(raw(CardLogic.firstProposal(today: try day(c.today))), raw(c.expected), c.name)
        }

        XCTAssertGreaterThan(v.isPastClosing.count, 2)
        for c in v.isPastClosing {
            XCTAssertEqual(
                CardLogic.isPastClosing(today: try day(c.today), statement: try range(c.statement)),
                c.expected, c.name
            )
        }

        XCTAssertGreaterThan(v.clampToStatement.count, 2)
        for c in v.clampToStatement {
            XCTAssertEqual(
                CardLogic.clampToStatement(today: try day(c.today), statement: try range(c.statement)).raw,
                c.expected, c.name
            )
        }
    }

    // MARK: Card taxes

    private struct TaxVectors: Decodable {
        struct Conversion: Decodable { let name: String; let usdCents: Int; let rate: Double; let expected: Int }
        struct Line: Decodable, Equatable { let label: String; let arsCents: Int }
        struct Case: Decodable {
            let name: String
            let usdCents, digitalUsdCents: Int
            let rate: Double
            let commissionArsCents: Int
            let expected: [Line]
            let total: Int
        }
        let usdToArsCents: [Conversion]
        let lines: [Case]
    }

    func testCardTaxesMatchTheSharedVectors() throws {
        let v = try load("card-tax-vectors", as: TaxVectors.self)

        XCTAssertGreaterThan(v.usdToArsCents.count, 2)
        for c in v.usdToArsCents {
            XCTAssertEqual(CardTaxes.usdToArsCents(c.usdCents, rate: c.rate), c.expected, c.name)
        }

        XCTAssertGreaterThan(v.lines.count, 2)
        for c in v.lines {
            let lines = CardTaxes.lines(
                spend: StatementSpend(usdCents: c.usdCents, digitalUsdCents: c.digitalUsdCents),
                rate: c.rate,
                commissionArsCents: c.commissionArsCents,
                format: { "\($0)" }
            )
            XCTAssertEqual(lines.map { TaxVectors.Line(label: $0.label, arsCents: $0.arsCents) }, c.expected, c.name)
            XCTAssertEqual(CardTaxes.total(lines), c.total, c.name)
        }
    }

    // MARK: Which rate values a statement

    private struct RateVectors: Decodable {
        struct Expected: Decodable { let rate: Double; let origin: String }
        struct Case: Decodable {
            let name, closingDate, today: String
            let fallback: Double?
            let responses: [String: String]
            let requests: [String]
            let expected: Expected?
        }
        let cases: [Case]
    }

    /// Records what was asked, in order, from inside the injected fetch.
    private final class Requests: @unchecked Sendable {
        var urls: [String] = []
    }

    func testTheStatementRateMatchesTheSharedVectors() async throws {
        let v = try load("usd-ars-rate-vectors", as: RateVectors.self)
        XCTAssertGreaterThan(v.cases.count, 2)
        for c in v.cases {
            let asked = Requests()
            let responses = c.responses
            let resolved = await UsdArsRate.resolve(
                closingDate: try day(c.closingDate),
                today: try day(c.today),
                fallback: c.fallback,
                fetch: { url in
                    asked.urls.append(url.absoluteString)
                    // A URL the case does not list does not answer.
                    return responses[url.absoluteString].map { Data($0.utf8) }
                }
            )
            XCTAssertEqual(resolved?.rate, c.expected?.rate, c.name)
            XCTAssertEqual(
                resolved.map { $0.fromApi ? "api" : "manual" }, c.expected?.origin, c.name
            )
            XCTAssertEqual(asked.urls, c.requests, c.name)
        }
    }
}
