import Foundation
import FirebaseFirestore

/// Materializing the periods a household missed, and the three sanctioned ways
/// an end date moves: a week extended into a fortnight, a plain forward
/// stretch, and — the one move back — ending the period under way yesterday to
/// start the next one today. Each is fenced by its own branch in the security
/// rules, and each deletes the unanswered period it would overlap — the phantom
/// overlap in production came from the extend not doing that.
extension AppModel {
    // MARK: Period materialization

    /// The web's CARRYOVER_RETRY_MS, in seconds.
    static let carryoverRetrySeconds = 20

    func materializeIfNeeded() {
        // NEVER materialize from the offline cache. A period's endDate used to
        // be immutable, so a stale copy chained to the same answer as a fresh
        // one — extending a week into a fortnight ended that. Opening on a cache
        // written before an extension, this saw the OLD end date, decided the
        // period was over, and wrote a phantom period overlapping the real one:
        // a 2026-08-14 week inside a fortnight running to 2026-08-20, which is
        // what put the new-period sheet on screen mid-fortnight. The security
        // rules cannot catch it — that create is perfectly well formed — so the
        // guard belongs here.
        guard !periodsFromCache,
              !materializing,
              let household,
              let householdId = household.id ?? attachedHouseholdId,
              let anchor = CalendarDate(household.defaultBudget.anchorDate)
        else { return }

        let last: PeriodLogic.PeriodRange? = periods.last.flatMap { period in
            guard let start = period.start, let end = period.end else { return nil }
            return PeriodLogic.PeriodRange(startDate: start, endDate: end)
        }
        let missing = PeriodLogic.cascadeMaterialization(
            last: last,
            anchorDate: anchor,
            defaultPeriod: household.defaultBudget.period,
            today: today
        )
        guard !missing.isEmpty else { return }
        materializing = true
        let type = household.defaultBudget.period
        let amount = household.defaultBudget.amountCents
        let wantsRollover = household.defaultBudget.rollover == true
        let previous = periods.last
        let categoryIds = unbudgetedCategoryIds
        Task {
            // With rollover on, the period that just ended hands over whatever
            // was left (or the deficit). One server-side sum ⇒ one read.
            let spent: Int? = if wantsRollover, let previous {
                await firestore.fetchSpentCents(
                    householdId: householdId,
                    startDate: previous.startDate,
                    endDate: previous.endDate,
                    excluding: categoryIds
                )
            } else {
                nil
            }
            let carry = PeriodLogic.carryIntoNewPeriod(
                wantsRollover: wantsRollover,
                previousAmountCents: previous?.amountCents,
                spentCents: spent
            )
            guard case .carry(let carried) = carry else {
                // The leftover could not be read, so nothing is written: the
                // period doc is an immutable record with a deterministic id,
                // and a made-up zero spent the leftover for good — the next
                // pass sees the period exists and never recomputes it. Said,
                // and tried again, as the web does (providers.tsx). Usually a
                // blip; nothing else would bring this back round on its own.
                self.materializing = false
                self.readError = "periodBudgets: what the last period left over could not be read, so the new one waits"
                try? await Task.sleep(for: .seconds(Self.carryoverRetrySeconds))
                self.materializeIfNeeded()
                return
            }
            await firestore.materializePeriods(
                householdId: householdId,
                periods: missing,
                periodType: type,
                amountCents: amount,
                rolloverCents: carried
            )
            self.materializing = false
        }
    }

    /// "New period" sheet: first open inside a period nobody has answered for.
    ///
    /// `isConfirmed` lives on the period doc, so answering on any device settles
    /// it on all of them. It used to be decided by `source == "default"` plus
    /// this local key, and both halves were wrong: accepting the offered amount
    /// writes no change (so `source` stays "default"), and the key is per
    /// device — confirming here left the web asking again, every period.
    ///
    /// The key survives for one job: a period that started before this device
    /// ever saw the household is not a question worth asking.
    func checkNewPeriodPrompt() {
        guard let current = currentPeriod, let householdId = attachedHouseholdId else { return }
        let key = "seenPeriodStart.\(householdId)"
        let seen = UserDefaults.standard.string(forKey: key)
        // `-gd-force-new-period` makes this ask regardless of what this device
        // has already seen, so the screen can be reached in the simulator.
        //
        // It exists because reaching it any other way means changing the app's
        // UserDefaults from outside, and that fought back four different ways:
        // `simctl spawn defaults` writes the simulator's global domain and not
        // the app's container; the container UUID changes when the app is
        // reinstalled, so the path goes stale; cfprefsd serves a cached value
        // over a file written underneath it; and every read-back used the same
        // wrong channel as the write, so each attempt confirmed itself. Same
        // family as `-gd-tab`, and for the same reason: the supported way in
        // is a launch argument, not poking at state the app owns.
        let forced = CommandLine.arguments.contains("-gd-force-new-period")
        guard forced || seen != current.startDate else { return }
        if seen == nil && !forced {
            // First launch with this household (e.g. right after onboarding or
            // joining): don't prompt, just mark as seen.
            UserDefaults.standard.set(current.startDate, forKey: key)
            return
        }
        if current.isConfirmed && !forced {
            UserDefaults.standard.set(current.startDate, forKey: key)
        } else if deferredPeriodStart != current.startDate {
            // A period actually starting: no way out but answering it, or
            // "Todavía no arrancar", which closes it for this launch and
            // refuses expense entry until it IS answered.
            setNewPeriodPrompt(manual: false)
            showNewPeriodSheet = true
        }
    }

    /// Re-open the start-period screen for the period already under way, for
    /// when it was answered by accident (or nobody was around when it opened).
    func openNewPeriodPrompt() {
        guard currentPeriod != nil else { return }
        setNewPeriodPrompt(manual: true)
        showNewPeriodSheet = true
    }

    // MARK: - Extending the week under way

    /// Where the period under way would end if it were stretched to two weeks,
    /// or nil when there is nothing to stretch (it is already a fortnight).
    /// Drives whether the button is even offered.
    var extendedEndDate: CalendarDate? {
        guard let current = currentPeriod,
              let start = CalendarDate(current.startDate),
              let end = CalendarDate(current.endDate)
        else { return nil }
        return PeriodLogic.extendToFortnight(
            startDate: start, endDate: end, period: current.period
        )?.endDate
    }

    /// Turn the week under way into a fortnight, adding `addedCents` to its
    /// budget. ONE-WAY: nothing here or in the security rules walks it back.
    ///
    /// `rolloverCents` is deliberately untouched — it records what was carried
    /// IN at the start of the period, which this does not change.
    func extendCurrentPeriod(addedCents: Int) {
        guard let current = currentPeriod,
              let householdId = attachedHouseholdId,
              let endDate = extendedEndDate,
              addedCents > 0
        else { return }
        let total = current.amountCents + addedCents
        // Whatever the longer week now runs over. Usually nothing — the next
        // period is materialized lazily and normally does not exist yet — but
        // if the extension happens after it appeared, leaving it there gives
        // those days two budgets at once.
        let swallowed = periods.first {
            $0.startDate > current.startDate && $0.startDate <= endDate.raw
        }
        write {
            try await self.firestore.extendPeriodToFortnight(
                householdId: householdId,
                startDate: current.startDate,
                endDate: endDate.raw,
                amountCents: total,
                swallowedStartDate: swallowed?.startDate
            )
        }
    }

    // MARK: - Starting the next period early

    /// What starting the next period today would do, or nil when it is not on
    /// offer: the arithmetic refuses (`PeriodLogic.startNextEarly`), or a later
    /// period somebody already answered sits in the days the new one would
    /// take — a decision this does not overrule. One nobody answered is
    /// replaced in the same batch.
    var earlyStart: PeriodLogic.EarlyStart? {
        guard let current = currentPeriod, let household,
              let start = current.start, let end = current.end,
              let early = PeriodLogic.startNextEarly(
                  startDate: start, endDate: end, today: today,
                  nextPeriod: household.defaultBudget.period
              )
        else { return nil }
        let overlapped = periods.filter {
            $0.startDate > current.startDate && $0.startDate <= early.nextEndDate.raw
        }
        return overlapped.allSatisfy { !$0.isConfirmed } ? early : nil
    }

    /// End the period under way yesterday and start the next one today. The
    /// new one is created unanswered, so the start-period sheet then asks about
    /// it as it asks about every period; the carry-over is worked out as
    /// materialization does, from the days the current period keeps.
    func startNextPeriodEarly() {
        guard let early = earlyStart, let current = currentPeriod, let household,
              let householdId = attachedHouseholdId
        else { return }
        let dropped = periods.filter {
            $0.startDate > current.startDate && $0.startDate <= early.nextEndDate.raw
        }.map(\.startDate)
        let type = household.defaultBudget.period
        let amount = household.defaultBudget.amountCents
        let wantsRollover = household.defaultBudget.rollover == true
        let categoryIds = unbudgetedCategoryIds
        write {
            let spent: Int? = if wantsRollover {
                await self.firestore.fetchSpentCents(
                    householdId: householdId,
                    startDate: current.startDate,
                    endDate: early.endDate.raw,
                    excluding: categoryIds
                )
            } else {
                nil
            }
            // The same decision materialization makes, for the same reason:
            // the new period is an immutable record with a deterministic id,
            // so writing it with a made-up zero spends the leftover for good.
            // It used to keep `carried = 0` on a failed read and write anyway.
            // Nothing is written and the read alert says so; somebody asked
            // for this, so they can ask again — no retry of its own.
            guard case .carry(let carried) = PeriodLogic.carryIntoNewPeriod(
                wantsRollover: wantsRollover,
                previousAmountCents: current.amountCents,
                spentCents: spent
            ) else {
                self.readError = "periodBudgets: what this period has left could not be read, so the next one was not started"
                return
            }
            try await self.firestore.startPeriodEarly(
                householdId: householdId,
                currentStartDate: current.startDate,
                early: early,
                periodType: type,
                amountCents: amount,
                rolloverCents: carried,
                dropStartDates: dropped
            )
        }
    }

    // MARK: - Stretching the period that just ended

    /// The period the start-period screen would stretch, or nil when there is
    /// nothing to offer.
    ///
    /// Four conditions, each load-bearing:
    ///   - there IS a period before the current one — it is the thing being
    ///     stretched, and it holds the money that was left over;
    ///   - the current period is the last materialized, so nothing sits past
    ///     the end date about to move;
    ///   - nobody answered the current period yet, which is also what the
    ///     rules check before allowing it to be deleted;
    ///   - both dates parse.
    var stretchablePreviousPeriod: PeriodBudget? {
        guard let index = currentPeriodIndex, index > 0,
              let current = currentPeriod,
              !current.isConfirmed,
              index == periods.count - 1
        else { return nil }
        let previous = periods[index - 1]
        guard previous.start != nil, previous.end != nil else { return nil }
        return previous
    }

    /// The window of end dates worth offering: from the day after the current
    /// end (or today, when the period being asked about has been running a
    /// while) to the cap the shared vectors declare.
    var stretchEndDateRange: ClosedRange<CalendarDate>? {
        guard let previous = stretchablePreviousPeriod,
              let start = previous.start, let end = previous.end
        else { return nil }
        let earliest = today > end ? today : PeriodLogic.addDays(end, 1)
        let latest = PeriodLogic.addDays(start, PeriodLogic.maxStretchedDays - 1)
        guard earliest <= latest else { return nil }
        return earliest...latest
    }

    /// Keep the previous period going until `toEndDate`, and drop the one that
    /// was starting. The budget is untouched: this buys days, not money.
    ///
    /// The date is validated by the same arithmetic the web uses, so a value
    /// the rules cannot check (they have no date arithmetic) is refused here
    /// rather than written.
    func stretchPreviousPeriod(to toEndDate: CalendarDate) {
        guard let previous = stretchablePreviousPeriod,
              let current = currentPeriod,
              let householdId = attachedHouseholdId,
              let start = previous.start, let end = previous.end,
              let stretched = PeriodLogic.stretchPeriodTo(
                  startDate: start, endDate: end,
                  toEndDate: toEndDate, today: today
              )
        else { return }
        // The question is answered — by being made irrelevant. The period it
        // was about to ask about is the one going away.
        UserDefaults.standard.set(previous.startDate, forKey: "seenPeriodStart.\(householdId)")
        showNewPeriodSheet = false
        setNewPeriodPrompt(manual: false)
        defer { fileHeldExpense() }
        write {
            try await self.firestore.stretchPeriod(
                householdId: householdId,
                startDate: previous.startDate,
                toEndDate: stretched.endDate.raw,
                dropStartDate: current.startDate
            )
        }
    }

    /// Closing the manually-opened screen also counts as "seen".
    func markNewPeriodSeen() {
        guard let current = currentPeriod, let householdId = attachedHouseholdId else { return }
        UserDefaults.standard.set(current.startDate, forKey: "seenPeriodStart.\(householdId)")
        showNewPeriodSheet = false
        setNewPeriodPrompt(manual: false)
        // Answering clears the deferral now rather than waiting for
        // `confirmedAt` to come back. Both are local decisions, and keying the
        // release on the round-trip leaves a window where the period has been
        // started and adding an expense is still refused.
        clearDeferredPeriod()
        fileHeldExpense()
    }

    /// Answer the start-period screen. `rolloverCents` is how much of
    /// `amountCents` was carried in from the period before — recorded next to
    /// the figure so the dashboard can explain a budget that looks unusual.
    func confirmNewPeriod(amountCents: Int, rolloverCents: Int) {
        guard let current = currentPeriod, let householdId = attachedHouseholdId,
              amountCents > 0
        else { return }
        UserDefaults.standard.set(current.startDate, forKey: "seenPeriodStart.\(householdId)")
        showNewPeriodSheet = false
        setNewPeriodPrompt(manual: false)
        defer { fileHeldExpense() }
        // Two shapes, and the difference is not cosmetic. Changing the amount
        // re-budgets AND confirms in one write; accepting what was offered
        // changes no figure, so it writes only the confirmation — which this
        // used to skip entirely, leaving the answer in this phone's
        // UserDefaults and every other client still asking.
        if amountCents != current.amountCents
            || rolloverCents != (current.rolloverCents ?? 0) {
            write {
                try await self.firestore.updatePeriodBudget(
                    householdId: householdId,
                    startDate: current.startDate,
                    amountCents: amountCents,
                    rolloverCents: rolloverCents,
                    // The badge reads beside the figure, so it keys on the
                    // figure — see Core/PeriodSource.swift.
                    source: PeriodSource.of(
                        amountCents: amountCents,
                        defaultAmountCents: self.household?.defaultBudget.amountCents ?? amountCents
                    ),
                    confirm: !current.isConfirmed
                )
            }
        } else if !current.isConfirmed {
            write {
                try await self.firestore.confirmPeriod(
                    householdId: householdId,
                    startDate: current.startDate
                )
            }
        }
    }

}
