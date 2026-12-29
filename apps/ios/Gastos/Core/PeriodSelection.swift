import Foundation

// MARK: - PeriodSelection
// Which period Resumen and Gastos show after the list of periods changes.
//
// The screen used to hold a bare INDEX into the list and keep it across
// snapshots. Two things move indices under it: "start the next period early"
// appends a period, so the index kept pointing at the one that had just ended
// and the expense typed today went into a period the list was not showing; and
// past the 26-period window every new period slides the window, so a browsed
// older period shifted by one each time (2026-12-10 review, IOS-22).
//
// The web never had this: it keeps the selection as a `startDate`
// (apps/web/src/lib/period-selection.ts). This does the same.

enum PeriodSelection {
    /// The index to show in the new list.
    ///
    /// - A screen that was on the current period stays on the current one, so
    ///   it follows an early start or a new period the way it follows the day.
    /// - One browsing another period stays on THAT period, found by its start
    ///   date, wherever it now sits in the list.
    /// - Nothing chosen yet, or the browsed period is gone: the current one,
    ///   or the newest when today is in none.
    static func reselect(
        viewedStartDate: String?,
        wasViewingCurrent: Bool,
        startDates: [String],
        currentIndex: Int?
    ) -> Int? {
        // With today in no period — the first day of one, opened offline,
        // before it can be materialised — the newest is shown, as on the web:
        // this used to answer nil, and the screen had no period and no way to
        // page back to one (2026-12-28 review, IOS-48).
        let fallback = currentIndex ?? (startDates.isEmpty ? nil : startDates.count - 1)
        guard let viewed = viewedStartDate, !wasViewingCurrent else { return fallback }
        return startDates.firstIndex(of: viewed) ?? fallback
    }
}
