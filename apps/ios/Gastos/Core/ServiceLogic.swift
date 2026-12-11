import Foundation

// MARK: - ServiceLogic
// Recurring bills — the "Servicios" register. NO Firebase imports here.
//
// The Swift twin of apps/web/src/lib/services.ts. Both sides answer the same
// two questions and must answer them identically: WHEN a bill falls due, and
// WHICH expense paid it.
//
// A stored due date would be wrong the moment the month turned, so a service
// stores a RULE (`dueDay` + `interval`, plus `anchorMonth` for anything less
// frequent than monthly, or `anchorDate` for a fortnightly one) and the date
// is derived from today. The cases both platforms run are
// shared/service-due-vectors.json.
//
// The money is not here. A charged service is an ordinary expense in the
// `services` category whose note is the service's name; the link between the
// two is that name and it is not stored anywhere. See shared/schema.md.

/// How often a bill falls due. Raw values match the Firestore contract.
enum ServiceInterval: String, Codable, CaseIterable, Sendable {
    case fortnightly, monthly, bimonthly, quarterly, biannual, yearly

    /// Months between two consecutive due dates. A fortnightly bill falls in
    /// every month, so for the month walk it behaves as monthly.
    var months: Int {
        switch self {
        case .fortnightly, .monthly: return 1
        case .bimonthly: return 2
        case .quarterly: return 3
        case .biannual: return 6
        case .yearly: return 12
        }
    }
}

/// Which card the bill is charged to.
enum PaidWith: String, Codable, CaseIterable, Sendable {
    case debit, credit
}

/// Everything the due-date maths needs; the Firestore doc carries more.
protocol DueRule {
    var interval: ServiceInterval { get }
    /// 1...31. Clamped down in months that are shorter than it.
    var dueDay: Int { get }
    /// 1...12 — which month the cycle lands on. Nil when monthly.
    var anchorMonth: Int? { get }
    /// `YYYY-MM-DD`, fortnightly only: any one date the bill falls due. A
    /// fortnight cannot be told from a day of the month — it drifts two or
    /// three days a month — so it needs a real date to count from.
    var anchorDate: String? { get }
}

enum ServiceLogic {
    /// The category an expense must be in to count as paying a service.
    static let categoryId = "services"

    /// Days between two consecutive due dates of a fortnightly bill.
    static let fortnightDays = 14

    /// `YYYY-MM-DD` for a (year, month, day), with the day clamped to the
    /// month's length. A bill due "on the 31st" is due on the 28th of
    /// February — moving it into March instead would report the wrong month.
    private static func clampedDate(year: Int, month: Int, day: Int) -> CalendarDate {
        let clamped = min(day, PeriodLogic.daysInMonth(year: year, month: month))
        return CalendarDate(String(format: "%04d-%02d-%02d", year, month, clamped))!
    }

    /// Whether a 1-based month is one this rule falls due in.
    static func isDueInMonth(_ rule: DueRule, month: Int) -> Bool {
        let step = rule.interval.months
        if step == 1 { return true }
        let anchor = rule.anchorMonth ?? 1
        return ((month - anchor) % step + step) % step == 0
    }

    /// The first due date on or after `today`. "On" matters: a bill due today
    /// is due today, not next month.
    ///
    /// Walks forward month by month rather than doing modular arithmetic in one
    /// shot, because the clamping makes the answer depend on each candidate
    /// month's length.
    /// The fortnightly anchor, when there is a usable one. Without it the bill
    /// is read as monthly on its `dueDay`, as the web reads it and as a client
    /// that predates fortnightly does. It used to count from TODAY, so such a
    /// bill read "due today" every day (2026-12-10 review, DIV-4). The rules
    /// keep such a document from existing; this is the defensive half.
    private static func fortnightAnchor(_ rule: DueRule) -> CalendarDate? {
        guard rule.interval == .fortnightly else { return nil }
        return rule.anchorDate.flatMap(CalendarDate.init)
    }

    static func nextDueDate(_ rule: DueRule, today: CalendarDate) -> CalendarDate {
        if let anchor = fortnightAnchor(rule) {
            // The anchor is one due date of the cycle, not where it starts, so
            // the cycle runs backwards from it too: an anchor typed as "the
            // next one, in three weeks" still has a due date this week.
            let offset = PeriodLogic.daysBetween(anchor, today)
            let ahead = ((-offset % fortnightDays) + fortnightDays) % fortnightDays
            return PeriodLogic.addDays(today, ahead)
        }
        let step = rule.interval.months
        var year = Int(today.raw.prefix(4))!
        var month = Int(today.raw.dropFirst(5).prefix(2))!

        for _ in 0...step {
            if isDueInMonth(rule, month: month) {
                let candidate = clampedDate(year: year, month: month, day: rule.dueDay)
                if candidate >= today { return candidate }
            }
            month += 1
            if month > 12 {
                month = 1
                year += 1
            }
        }
        // Unreachable: a due month always occurs within one full cycle.
        return clampedDate(year: year, month: month, day: rule.dueDay)
    }

    /// How many times the rule falls due in a calendar month: 0 or 1 for the
    /// month intervals, 2 or 3 for a fortnightly bill. The year matters only
    /// for the fortnightly one, whose dates do not repeat year to year.
    static func dueCountInMonth(_ rule: DueRule, year: Int, month: Int) -> Int {
        guard fortnightAnchor(rule) != nil else {
            return isDueInMonth(rule, month: month) ? 1 : 0
        }
        let first = CalendarDate(String(format: "%04d-%02d-01", year, month))!
        let last = clampedDate(year: year, month: month, day: 31)
        var count = 0
        var due = nextDueDate(rule, today: first)
        while due <= last {
            count += 1
            due = PeriodLogic.addDays(due, fortnightDays)
        }
        return count
    }

    /// Whole days from `today` to the next due date. 0 means "due today".
    static func daysUntilDue(_ rule: DueRule, today: CalendarDate) -> Int {
        PeriodLogic.daysBetween(today, nextDueDate(rule, today: today))
    }

    /// Case- and accent-insensitive comparison key for a name.
    ///
    /// The link between a service and the expense that paid it is the NAME,
    /// because that is the only thing a person types twice. "Telefonía" and
    /// "telefonia" are the same bill.
    static func nameKey(_ name: String) -> String {
        name
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "es"))
    }
}

/// Where a service stands this month.
struct ServiceStatus: Equatable {
    /// Falls due in the month being looked at.
    var dueThisMonth: Bool
    /// How many times it falls due that month: 1 for most, 2 or 3 fortnightly.
    var dueCount: Int = 1
    /// How many of its charges count: at most `dueCount`, earliest first.
    var landed: Int = 0
    /// Due this month and still owed a charge — when the screen offers an
    /// unmatched expense to link, not only when there is no charge at all
    /// (2026-12-10 review, SVC-1).
    var waiting: Bool = false
    /// The charge the row reports and compares: the LATEST of the counted
    /// ones, so a price that moves on the second fortnight shows that month
    /// (SVC-2). A monthly bill's one charge, as before; when it is not due
    /// this month, the earliest charge there is.
    var charge: Expense?
    /// Every expense that paid it this month, earliest first. One for a
    /// monthly bill; a fortnightly one is paid two or three times.
    var charges: [Expense] = []
    /// The expense disagrees with the amount on file. Nil when there is nothing
    /// to compare — no charge yet, or a service quoted only in USD, which an
    /// AUD expense cannot contradict.
    var differenceCents: Int?
}

/// This month's two figures.
struct ServiceMonthTotals: Equatable {
    /// What the month's services will cost, whether or not they have landed.
    var dueAudCents = 0
    var dueUsdCents = 0
    /// The part of `dueUsdCents` from services quoted ONLY in dollars. Those
    /// are absent from `dueAudCents`, so a screen leading with the AUD figure
    /// says "plus US$ X" for them rather than "of which US$ X".
    var dueUsdOnlyCents = 0
    /// What has actually been charged so far, from the expenses.
    var chargedAudCents = 0
    var chargedUsdCents = 0
    /// How many of the month's due dates have been charged, out of how many.
    var chargedCount = 0
    var dueCount = 0
}

extension ServiceLogic {
    /// Which service each of this month's service expenses paid, and whether
    /// the amount on file still matches what was actually charged.
    ///
    /// `expenses` must already be limited to the month in question; this does
    /// not filter by date, so the caller decides which month "this month" is.
    static func statuses(
        services: [ServiceDoc],
        expenses: [Expense],
        year: Int,
        month: Int
    ) -> [String: ServiceStatus] {
        var charges: [String: [Expense]] = [:]
        for expense in expenses {
            guard expense.categoryId == categoryId else { continue }
            let key = nameKey(expense.note)
            guard !key.isEmpty else { continue }
            charges[key, default: []].append(expense)
        }
        // Earliest first, by date then id, so two charges for the same service
        // in one month give a stable answer rather than whichever arrived
        // last. `id` is a @DocumentID and so optional; an empty string sorts
        // first, which is fine — it only ever breaks a same-date tie.
        for key in charges.keys {
            charges[key]?.sort {
                $0.date == $1.date ? ($0.id ?? "") < ($1.id ?? "") : $0.date < $1.date
            }
        }

        var out: [String: ServiceStatus] = [:]
        for service in services {
            let paid = charges[nameKey(service.name)] ?? []
            let dueCount = dueCountInMonth(service, year: year, month: month)
            let counted = paid.prefix(dueCount)
            let charge = counted.last ?? paid.first
            let expected = service.amountAudCents
            let difference: Int? = {
                guard let charge, let expected else { return nil }
                return charge.amountCents - expected
            }()
            out[service.id] = ServiceStatus(
                dueThisMonth: dueCount > 0,
                dueCount: dueCount,
                landed: counted.count,
                waiting: dueCount > 0 && counted.count < dueCount,
                charge: charge,
                charges: paid,
                differenceCents: difference
            )
        }
        return out
    }

    /// The two figures the screen leads with: what this month costs, and how
    /// much of it has already been charged.
    ///
    /// The due side counts the amount ON FILE for services that fall due; the
    /// charged side counts what the expenses say, so a bill that came in higher
    /// makes the two disagree on purpose.
    static func monthTotals(
        services: [ServiceDoc],
        statuses: [String: ServiceStatus]
    ) -> ServiceMonthTotals {
        var totals = ServiceMonthTotals()
        for service in services {
            guard let status = statuses[service.id], status.dueThisMonth else { continue }
            // Each due date counts once: a fortnightly bill owes its amount
            // two or three times a month, and the figure has to say so.
            let times = status.dueCount
            totals.dueCount += times
            totals.dueAudCents += (service.amountAudCents ?? 0) * times
            totals.dueUsdCents += (service.amountUsdCents ?? 0) * times
            if service.amountAudCents == nil {
                totals.dueUsdOnlyCents += (service.amountUsdCents ?? 0) * times
            }
            // At most one charge per due date, so a duplicate does not
            // inflate what has landed.
            for charge in status.charges.prefix(times) {
                totals.chargedCount += 1
                totals.chargedAudCents += charge.amountCents
                totals.chargedUsdCents += charge.usdCents ?? 0
            }
        }
        return totals
    }

    /// Soonest due first, ties broken by name so the order never flickers.
    static func sortedByDueDate(_ services: [ServiceDoc], today: CalendarDate) -> [ServiceDoc] {
        services.sorted { a, b in
            let da = nextDueDate(a, today: today)
            let db = nextDueDate(b, today: today)
            if da != db { return da < db }
            return a.name.localizedCompare(b.name) == .orderedAscending
        }
    }
}

extension ServiceLogic {
    /// Expenses filed under Servicios that match no service, for the month.
    ///
    /// The link is by name and nothing says so. Somebody registers "Internet
    /// Casa", pays it, files the expense noted "Amaysim Internet Casa" because
    /// that is what the bill says — and the service goes on reading "Todavía
    /// no se cobró" with no hint of why. Reported exactly that way: "no
    /// encuentro la manera de vincularlos".
    ///
    /// There is no way to link them because nothing is stored to link: the
    /// name IS the link. So the fix is not a new field, it is showing these
    /// where the question gets asked. The TypeScript twin is
    /// `unmatchedServiceExpenses` in apps/web/src/lib/services.ts.
    static func unmatchedExpenses(
        services: [ServiceDoc],
        expenses: [Expense]
    ) -> [Expense] {
        let known = Set(services.map { nameKey($0.name) })
        return expenses
            // A blank note has nothing in it to link (SVC-3).
            .filter {
                $0.categoryId == categoryId
                    && !nameKey($0.note).isEmpty
                    && !known.contains(nameKey($0.note))
            }
            .sorted {
                $0.date == $1.date
                    ? ($0.id ?? "") < ($1.id ?? "")
                    : $0.date > $1.date
            }
    }
}

