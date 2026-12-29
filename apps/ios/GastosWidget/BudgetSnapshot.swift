import Foundation

/// Mirror of the app's `WidgetBridge.Snapshot` (kept in sync by hand — the
/// widget shares no code with the app target). Written by the app to the
/// shared app-group UserDefaults whenever period/expense state changes.
struct BudgetSnapshot: Codable {
    var remainingCents: Int
    var budgetCents: Int
    /// "comfortable" | "warning" | "over".
    var state: String
    /// Inclusive period end, "YYYY-MM-DD" in the household timezone.
    var periodEndDate: String
    var currency: String
    /// IANA household timezone used for the days-left computation.
    var timezone: String
    var updatedAtEpoch: Int

    static let appGroupId = "group.dev.cardozo.gastos"
    static let key = "budgetSnapshot"

    static func load() -> BudgetSnapshot? {
        guard let data = UserDefaults(suiteName: appGroupId)?.data(forKey: key) else { return nil }
        return try? JSONDecoder().decode(BudgetSnapshot.self, from: data)
    }

    /// Redacted-placeholder data (also used in the widget gallery preview).
    static var sample: BudgetSnapshot {
        let end = Calendar.current.date(byAdding: .day, value: 3, to: Date()) ?? Date()
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd"
        formatter.timeZone = .current
        return BudgetSnapshot(
            remainingCents: 28760,
            budgetCents: 90000,
            state: "comfortable",
            periodEndDate: formatter.string(from: end),
            currency: "AUD",
            timezone: TimeZone.current.identifier,
            updatedAtEpoch: Int(Date().timeIntervalSince1970)
        )
    }

    /// spent / budget, clamped to 0...1 (bar clamps at 100% per design).
    var spentFraction: Double {
        guard budgetCents > 0 else { return 0 }
        let fraction = Double(budgetCents - remainingCents) / Double(budgetCents)
        return min(max(fraction, 0), 1)
    }

    /// Days left in the period including today, computed in the household
    /// timezone; nil when the period already ended (stale snapshot).
    func daysLeft(now: Date = Date()) -> Int? {
        let parts = periodEndDate.split(separator: "-")
        guard parts.count == 3,
              let year = Int(parts[0]), let month = Int(parts[1]), let day = Int(parts[2])
        else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timezone) ?? .current
        guard let end = calendar.date(from: DateComponents(year: year, month: month, day: day)) else { return nil }
        let todayStart = calendar.startOfDay(for: now)
        let endStart = calendar.startOfDay(for: end)
        let days = calendar.dateComponents([.day], from: todayStart, to: endStart).day ?? 0
        return days >= 0 ? days + 1 : nil
    }

    /// "$287.60", in the app's one format; bare "$" like the design. Whole
    /// amounts drop decimals when `compact`.
    func formattedRemaining(compact: Bool = false) -> String {
        let formatter = NumberFormatter()
        formatter.numberStyle = .currency
        // The app's one number format (MoneyFormatter): a point, no
        // grouping — not the device's region, since 2026-10-02.
        formatter.locale = Locale(identifier: "en_AU")
        formatter.usesGroupingSeparator = false
        formatter.currencySymbol = "$"
        let decimals = compact && remainingCents % 100 == 0 ? 0 : 2
        formatter.minimumFractionDigits = decimals
        formatter.maximumFractionDigits = decimals
        let amount = NSDecimalNumber(value: remainingCents).dividing(by: 100)
        return formatter.string(from: amount) ?? "$0"
    }

    /// Whole-dollar short form for the Lock Screen circular family ("$288").
    var shortRemaining: String {
        let dollars = Int((Double(remainingCents) / 100.0).rounded())
        // The sign before the symbol, as everywhere else in the app: over
        // budget this read "$-12" (2026-12-28 review, I-UI-41).
        return dollars < 0 ? "-$\(-dollars)" : "$\(dollars)"
    }
}
