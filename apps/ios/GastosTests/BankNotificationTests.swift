import XCTest

final class BankNotificationTests: XCTestCase {

    private func charge(_ text: String) -> BankNotification.Charge? {
        if case .success(let c) = BankNotification.parse(text) { return c }
        return nil
    }

    func testReadsTheNotificationsBBVASent() {
        // Verbatim from the phone, 24 and 26 October 2026.
        XCTAssertEqual(
            charge("Por USD7,24 a ALDI STORES, con tu tarjeta Visa *2024"),
            .init(usdCents: 724, merchant: "ALDI STORES", cardLast4: "2024")
        )
        XCTAssertEqual(
            charge("Por USD35,35 a WOOLWORTHS/ROCKDAL, con tu tarjeta Visa *2024"),
            .init(usdCents: 3535, merchant: "WOOLWORTHS/ROCKDAL", cardLast4: "2024")
        )
        XCTAssertEqual(
            charge("Por USD15,53 a SQ *OLIVER BROWN R, con tu tarjeta Visa *2024"),
            .init(usdCents: 1553, merchant: "SQ *OLIVER BROWN R", cardLast4: "2024")
        )
        XCTAssertEqual(
            charge("Por USD235,59 a Coles Online, con tu tarjeta Visa *6576"),
            .init(usdCents: 23559, merchant: "Coles Online", cardLast4: "6576")
        )
    }

    func testCopesWithTheTitleAndThousands() {
        XCTAssertEqual(
            charge("Compra aprobada\nPor USD1.234,56 a QANTAS, con tu tarjeta Visa *6576"),
            .init(usdCents: 123456, merchant: "QANTAS", cardLast4: "6576")
        )
        XCTAssertEqual(charge("Por USD8 a OPAL, con tu tarjeta Visa *2024")?.usdCents, 800)
        XCTAssertEqual(charge("Por USD8,5 a OPAL, con tu tarjeta Visa *2024")?.usdCents, 850)
    }

    func testRefusesMoneyThatCameIn() {
        // Verbatim from the phone, 17 November 2026 — the spaces are BBVA's.
        let text = "Recibiste una transferencia DEBIN de USD        1.046,54 de 2GXYVR2026111703022N en la CA-USD ***775/0."
        XCTAssertEqual(BankNotification.parse(text), .failure(.incomingMoney(text)))
        let small = "Recibiste una transferencia DEBIN de USD           10,57 de 9DEZOL2026111703007N en la CA-USD ***775/0."
        XCTAssertEqual(BankNotification.parse(small), .failure(.incomingMoney(small)))
        let titled = "Transferencia recibida\n" + small
        XCTAssertEqual(BankNotification.parse(titled), .failure(.incomingMoney(titled)))
        // A purchase whose shop happens to contain one of the words still files.
        XCTAssertEqual(
            charge("Por USD9,99 a RECIBISTE CAFE, con tu tarjeta Visa *2024")?.usdCents, 999
        )
    }

    func testFilesOnlyWhatLooksLikeAPurchase() {
        // Shapes nobody has seen from BBVA yet, which is the point: anything
        // without a shop or a card is not filed, whatever its verb.
        for text in [
            "Enviaste una transferencia de USD 50,00 a JUAN PEREZ",
            "Te devolvimos USD 12,30 de una compra",
            "Rechazamos una compra por USD 99,00",
        ] {
            XCTAssertEqual(BankNotification.parse(text), .failure(.notAPurchase(text)), text)
        }
        // A purchase with no card number still files: the shop is enough.
        XCTAssertEqual(
            charge("Por USD9,99 a OPAL, con tu tarjeta Visa")?.merchant, "OPAL"
        )
    }

    func testRefusesWhatIsNotACharge() {
        XCTAssertEqual(
            BankNotification.parse("Tu resumen ya está disponible"),
            .failure(.notACharge("Tu resumen ya está disponible"))
        )
        // A dot for decimals is not the bank's shape: refused, not read as 6390.
        XCTAssertEqual(
            BankNotification.parse("Por USD63.90 a COLES, con tu tarjeta Visa *2024"),
            .failure(.unreadableAmount("63.90"))
        )
    }

    func testTheChargeIdMatchesTheSharedVectors() throws {
        struct Vectors: Decodable {
            struct Case: Decodable {
                let name: String
                let date: String
                let usdCents: Int
                let cardLast4: String?
                let expected: String
            }
            let cases: [Case]
        }
        let url = try XCTUnwrap(
            Bundle(for: BankNotificationTests.self)
                .url(forResource: "bank-charge-id-vectors", withExtension: "json")
        )
        let vectors = try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: url))
        XCTAssertGreaterThan(vectors.cases.count, 2)
        for c in vectors.cases {
            XCTAssertEqual(
                BankNotification.chargeId(date: c.date, usdCents: c.usdCents, cardLast4: c.cardLast4),
                c.expected, c.name
            )
        }
    }

    func testTheNeighbouringIdsMatchTheSharedVectors() throws {
        struct Vectors: Decodable {
            struct Group: Decodable {
                struct Case: Decodable {
                    let name: String
                    let date: String
                    let usdCents: Int
                    let cardLast4: String?
                    let expected: [String]
                }
                let cases: [Case]
            }
            let neighbours: Group
        }
        let url = try XCTUnwrap(
            Bundle(for: BankNotificationTests.self)
                .url(forResource: "bank-charge-id-vectors", withExtension: "json")
        )
        let vectors = try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: url))
        XCTAssertGreaterThan(vectors.neighbours.cases.count, 2)
        for c in vectors.neighbours.cases {
            XCTAssertEqual(
                BankNotification.neighbourChargeIds(date: c.date, usdCents: c.usdCents, cardLast4: c.cardLast4),
                c.expected, c.name
            )
        }
    }

    /// INF-11: a neighbour is the same purchase only when the other source
    /// filed it. The same group the Gmail ingestion runs.
    func testNeighbourSourceMatchesTheSharedVectors() throws {
        struct Vectors: Decodable {
            struct Case: Decodable {
                let name: String
                let filing: BankNotification.FilingSource
                let neighbourSource: String?
                let bothSources: Bool
                let expected: Bool
            }
            struct Group: Decodable { let cases: [Case] }
            let neighbourIsSamePurchase: Group
        }
        let url = try XCTUnwrap(
            Bundle(for: BankNotificationTests.self)
                .url(forResource: "bank-charge-id-vectors", withExtension: "json")
        )
        let vectors = try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: url))
        XCTAssertGreaterThan(vectors.neighbourIsSamePurchase.cases.count, 3)
        for c in vectors.neighbourIsSamePurchase.cases {
            XCTAssertEqual(
                BankNotification.neighbourIsSamePurchase(
                    filing: c.filing, neighbourSource: c.neighbourSource, bothSources: c.bothSources
                ),
                c.expected, c.name
            )
        }
    }

    /// The Gmail ingestion's moneyToCents runs the same file: both file the
    /// same bank's charges under the same id, so they must read the same figure.
    func testUsdAmountsMatchTheSharedVectors() throws {
        struct Vectors: Decodable {
            struct Case: Decodable {
                let name: String
                let raw: String
                let expected: Int?
            }
            let cases: [Case]
        }
        let url = try XCTUnwrap(
            Bundle(for: BankNotificationTests.self)
                .url(forResource: "usd-amount-vectors", withExtension: "json")
        )
        let vectors = try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: url))
        XCTAssertGreaterThan(vectors.cases.count, 2)
        for c in vectors.cases {
            XCTAssertEqual(BankNotification.usdCents(c.raw), c.expected, c.name)
        }
    }
}
