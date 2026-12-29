import Foundation

/// The 48-hour window a dismissed bank charge can be taken back in.
///
/// Dismissing used to delete the document, which made "I discarded that by
/// mistake" unrecoverable: the charge was gone from Firestore and the ingestion
/// remembers the Gmail message id, so no future sweep would bring it back.
/// Instead a dismissal stamps `dismissedAt` and the charge merely stops being
/// pending — for 48 hours it can be restored, after which a client sweep
/// deletes it for real.
///
/// Matching a charge to an expense stamps it dismissed AND assigned: it leaves
/// every list at once (reconciling is not a mistake anyone needs to take back),
/// but the document stays until the sweep, so the bank's email for the same
/// purchase collides with it instead of filing it again as pending.
///
/// Pure: no Firebase, no SwiftUI. `now` is always passed in, never read from the
/// clock, so every case here is testable.
///
/// The TypeScript twin is `apps/web/src/lib/bank-charges.ts`. Both run
/// shared/bank-charge-inbox-vectors.json (the window, the `>=` edge, which list
/// a charge is in and in what order) and shared/bank-charge-reopen-vectors.json
/// (`chargeToReopen`). Change the vector first.
enum BankChargeInbox {
    /// How long a dismissed charge stays recoverable.
    static let dismissWindowHours: Double = 48

    static var dismissWindow: TimeInterval { dismissWindowHours * 3600 }

    static func isPending(_ charge: BankCharge) -> Bool {
        charge.dismissedAt == nil
    }

    /// Past the window, so it should be deleted and must not be listed. Note
    /// this is `>=`: a charge dismissed exactly 48 hours ago is out, which keeps
    /// "recoverable for 48 hours" literally true.
    static func isExpired(_ charge: BankCharge, now: Date) -> Bool {
        guard let dismissedAt = charge.dismissedAt else { return false }
        return now.timeIntervalSince(dismissedAt) >= dismissWindow
    }

    /// Dismissed and still inside the window.
    static func isRecoverable(_ charge: BankCharge, now: Date) -> Bool {
        charge.dismissedAt != nil && !isExpired(charge, now: now)
    }

    /// Whether the undo on an expense filed from `chargeId` can work. Its batch
    /// deletes the expense and UPDATES the charge, so once the sweep has taken
    /// the charge — or is about to — the undo can only fail, and it used to be
    /// offered anyway. Nil `chargeId` is an expense somebody typed.
    static func canUndoFiling(chargeId: String?, charges: [BankCharge], now: Date) -> Bool {
        guard let chargeId else { return false }
        return charges.contains { $0.id == chargeId && !isExpired($0, now: now) }
    }

    struct Partition: Equatable {
        /// Never dismissed — the working list.
        var pending: [BankCharge] = []
        /// Dismissed within the window, newest dismissal first: the one most
        /// likely to have been a slip is the one at the top.
        var dismissed: [BankCharge] = []
        /// Past the window. Nobody renders these; the sweep deletes them.
        /// Matched charges land here once their window passes, and in no list
        /// before.
        var expired: [BankCharge] = []
    }

    static func partition(_ charges: [BankCharge], now: Date) -> Partition {
        var result = Partition()
        for charge in charges {
            if charge.dismissedAt == nil {
                result.pending.append(charge)
            } else if isExpired(charge, now: now) {
                result.expired.append(charge)
            } else if charge.assignedAt == nil {
                result.dismissed.append(charge)
            }
            // Matched and inside the window: in no list, waiting for the sweep.
        }
        result.dismissed.sort {
            ($0.dismissedAt ?? .distantPast) > ($1.dismissedAt ?? .distantPast)
        }
        return result
    }

    /// The charge a verification came from, so taking the verification back
    /// can put that charge back in the pending list.
    ///
    /// An expense does not record which charge verified it — only the USD it
    /// carries. So: an assigned charge with exactly that USD, dated within a
    /// few days of the expense (the two dates are the bank's and the person's,
    /// and they drift), the nearest one when there are several. Without this a
    /// wrong match, auto or by hand, cost the charge for good: undoing it wrote
    /// only the expense, and the charge sat assigned and invisible until the
    /// sweep deleted it (2026-12-01 review, IOS-2).
    static let reopenWindowDays = 3

    /// Whether writing `newUsdCents` over an expense's `previousUsdCents` takes
    /// its verification back. Only when there was one and the figure moves:
    /// saving the verify sheet untouched reopened the charge while the expense
    /// stayed verified, and a recurring rule for that merchant could then file
    /// the purchase a second time (2026-12-10 review, IOS-21). The web has
    /// always had this guard (`previous.usdCents !== usdCents`).
    static func verificationTakenBack(previousUsdCents: Int?, newUsdCents: Int?) -> Bool {
        previousUsdCents != nil && previousUsdCents != newUsdCents
    }

    /// Whether changing an expense's USD (nil = cleared, or the expense
    /// deleted) puts the bank charge behind it back in the pending list.
    ///
    /// `verificationTakenBack`, and NOT for an expense filed FROM a charge
    /// (`auto_` id). Such an expense's own charge is dismissed, never
    /// assigned, so `chargeToReopen` could only find ANOTHER purchase's
    /// charge with the same USD — and put that one back to pending with its
    /// expense still verified, for a rule to file again (2026-12-28 review,
    /// IOS-43). The web's twin is `reopensCharge` in lib/bank-charges.ts;
    /// both run shared/small-twin-vectors.json.
    static func reopensCharge(expenseId: String, previousUsdCents: Int?, newUsdCents: Int?) -> Bool {
        guard !expenseId.hasPrefix(Expense.autoPrefix) else { return false }
        return verificationTakenBack(previousUsdCents: previousUsdCents, newUsdCents: newUsdCents)
    }

    static func chargeToReopen(
        _ charges: [BankCharge], usdCents: Int, expenseDate: CalendarDate
    ) -> BankCharge? {
        charges
            .compactMap { charge -> (BankCharge, Int)? in
                guard charge.assignedAt != nil, charge.usdCents == usdCents,
                      let date = CalendarDate(charge.date)
                else { return nil }
                let distance = abs(PeriodLogic.daysBetween(expenseDate, date))
                return distance <= reopenWindowDays ? (charge, distance) : nil
            }
            .min { $0.1 < $1.1 }?
            .0
    }
}
