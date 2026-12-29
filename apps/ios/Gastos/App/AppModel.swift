import Foundation
import Observation
import OSLog
import Security
import FirebaseAuth
import FirebaseFirestore

/// App-wide observable state (MVVM: the screens are thin views over this).
@MainActor
@Observable
final class AppModel {

    /// For what is worth a device log and not an alert. Same subsystem as
    /// FirestoreService, so one `log stream` predicate shows both.
    private static let log = Logger(subsystem: "dev.cardozo.gastos", category: "model")

    enum Phase: Equatable {
        case loading
        case signedOut
        case onboarding   // signed in, no household yet
        case ready        // household loaded
    }

    // MARK: State

    private(set) var phase: Phase = .loading
    private(set) var uid: String?
    private(set) var authDisplayName: String = ""
    private(set) var userProfile: UserProfile?
    private(set) var household: Household?
    /// Materialized periods, ascending by startDate.
    private(set) var periods: [PeriodBudget] = []
    /// Expenses of the CURRENT period (bounded listener) — drives the entry pill.
    private(set) var currentExpenses: [ExpenseItem] = []
    /// Expenses of the period being VIEWED in Summary/History.
    private(set) var viewedExpenses: [ExpenseItem] = []
    /// Spent totals for past periods, keyed by startDate.
    private(set) var pastTotals: [String: Int] = [:]
    /// Calendar-month spend (budgeted categories only), from one server-side
    /// sum. nil while loading or when the query failed.
    private(set) var monthSpentCents: Int?
    /// Bank charges the Gmail ingestion imported and nobody has matched yet.
    private(set) var bankCharges: [BankCharge] = []

    /// The patterns that file a charge on their own. See RecurringRules.swift.
    private(set) var recurringRules: [RecurringRuleDoc] = []
    /// False until the rules listener has answered once.
    ///
    /// Kept because an empty list while loading is indistinguishable from "no
    /// rule matched", and the prompt would decide it had nothing to say a beat
    /// before the data arrived. The web hit exactly this.
    private(set) var recurringRulesLoaded = false
    /// False until the charges listener has answered once. Same reason.
    private(set) var bankChargesLoaded = false
    /// False until the current period's expenses have answered once. The rules
    /// wait for it too: run before the expenses are in, a rule filed a charge
    /// whose Wallet expense was already there, and auto-match — which needs
    /// that expense — found nothing left to match. One purchase, counted twice
    /// (2026-12-10 review, IOS-24).
    private(set) var currentExpensesLoaded = false
    /// Whether the last current-period snapshot held writes the server had
    /// not acknowledged yet. See the month total in refreshExpenseListeners.
    private var currentHadPendingWrites = false
    /// Start date of the period `currentExpenses` was read for.
    private var currentLedgerPeriodStart: String?
    /// Up while the recurring sheet is open. Opened from the chip in Gastos
    /// (`recurringToReview`), never by itself since 2026-12-11. Postponing
    /// loses nothing: what is left stays pending and keeps showing in Gastos.
    var showRecurringPrompt = false
    /// What the rules filed on their own, for the sheet to report.
    ///
    /// The claims, not a count. A count could say "se cargó 1 gasto" and that
    /// was the whole message — measured on the phone, where the answer to "did
    /// the Opal charge get filed?" was a number that could have meant any
    /// expense. It says which ones now.
    ///
    /// Captured rather than read live, because the listener empties the queue
    /// the moment the writes land. Accumulated rather than replaced: the
    /// charges arrive from the listener in more than one batch, so two runs a
    /// second apart each filing one would otherwise report "1" twice, or once.
    var recurringFiled: [ClaimedCharge] = []
    /// The questions the open sheet is working through, captured when they
    /// were planned. See runRecurringRulesIfNeeded for why not read live.
    var recurringAskQueue: [ClaimedCharge] = []
    /// Every charge this launch filed — by a rule or by answering the sheet.
    /// Separate from the sheet's report, which resets when it closes: this is
    /// what stops an undo from being filed straight back, and it must outlive
    /// the sheet.
    var filedChargeIds: Set<String> = []
    /// Charges already put through the rules this launch.
    ///
    /// A SET of ids, not a latch and not a count. A latch is what this was, and
    /// it was not the bug but it would have become one: the run has to be able
    /// to happen again, because a charge arrives whenever the bank sends the
    /// email, which is usually while the app is already open. And a count
    /// cannot be the memory either — filing removes the charge from the
    /// pending list, so the number goes back DOWN and the work re-triggers
    /// itself. Ids only ever get added.
    var evaluatedChargeIds: Set<String> = []
    /// Brings the rules back when a charge held for Wallet is released. See
    /// runRecurringRulesIfNeeded.
    var recurringHoldTask: Task<Void, Never>?
    /// Invite code for this household (created lazily), nil until generated.
    private(set) var inviteCode: String?

    var viewedPeriodIndex: Int?
    var showNewPeriodSheet = false
    /// True when the start-period screen was opened by hand from Settings
    /// rather than by a period starting — only then may it be closed.
    private(set) var newPeriodPromptIsManual = false

    /// How the periods logic sets the flag above from its own file.
    ///
    /// `private(set)` is file-scoped, so moving that logic out would otherwise
    /// mean opening the setter to the whole module — and then a view could
    /// assign it by accident, which is the failure the annotation exists to
    /// stop. A named method cannot be typed by accident.
    func setNewPeriodPrompt(manual: Bool) {
        newPeriodPromptIsManual = manual
    }

    /// The period start somebody pressed "Todavía no arrancar" on.
    ///
    /// In memory ONLY, so it lasts this launch and the question comes back
    /// next time the app opens. Not UserDefaults — the key there means "this
    /// device predates the period" and reusing it would silence the question
    /// for good, which is the silent default the screen exists to prevent.
    private(set) var deferredPeriodStart: String?

    /// The deferral is over — answered, so entry is allowed again at once.
    func clearDeferredPeriod() {
        deferredPeriodStart = nil
    }

    /// Close the start-period screen WITHOUT answering it. Writes nothing.
    func deferNewPeriod() {
        deferredPeriodStart = currentPeriod?.startDate
        showNewPeriodSheet = false
    }

    /// Refused while somebody chose to look without starting the period. See
    /// Core/PeriodGate.swift for why this reads the decision and not the data.
    var canAddExpense: Bool {
        PeriodGate.canAddExpense(
            currentPeriodStart: currentPeriod?.startDate,
            currentPeriodConfirmed: currentPeriod?.isConfirmed ?? false,
            deferredStart: deferredPeriodStart
        )
    }
    var authError: String?
    var isSigningIn = false
    /// A write the server REFUSED, in the user's words. Never set by being
    /// offline: Firestore queues those and sends them later. See
    /// FirestoreService.onWriteRejected for why silence was the wrong default.
    var writeError: String?
    /// A listener the server REFUSED — what is on screen may be incomplete.
    /// Shown by the same alert as `writeError`, which outranks it: a read
    /// failing a moment later must not cover the change that was lost.
    var readError: String?

    /// Main tab bar selection — settable from outside SwiftUI (App Intent /
    /// URL scheme) so Back Tap → "Registrar gasto" lands on quick entry.
    ///
    /// `more` is a menu, not a screen: the three daily destinations keep the
    /// bar, and everything consulted once a month lives one tap inside it.
    /// Settings used to be the fourth tab and is now the last row in there.
    enum MainTab: Hashable {
        case summary, history, cards, settings
    }

    /// The app opens on the summary, not on the entry form.
    ///
    /// Loading an expense is now a modal rather than a place you go: whatever
    /// you were looking at is still there behind it and still there after. So
    /// the first screen is the one you actually came to read.
    var selectedTab: MainTab = AppModel.tabFromLaunchArgument ?? .summary

    /// What is pushed on Resumen's stack. Held here so a launch argument (and,
    /// one day, a link) can open Servicios or the past periods, which left the
    /// tab bar in 1.15 and with it the only way `-gd-tab` had to reach them.
    var summaryPath: [SummaryLink] = AppModel.summaryPathFromLaunchArgument

    /// Which tab a debug build was launched onto (`-gd-tab cards`).
    ///
    /// Only exists so that a screen behind the tab bar can be photographed at
    /// an accessibility text size. This machine's simulator automation can
    /// screenshot and read the accessibility tree but cannot TAP, so without
    /// this the three tabs past the first two could not be checked at all —
    /// and "never looked at it" is how the app shipped for months with
    /// Dynamic Type doing nothing.
    ///
    /// DEBUG only: it is not a feature, and a release build has no business
    /// letting an argument choose its first screen.
    private static var tabFromLaunchArgument: MainTab? {
        #if DEBUG
        let arguments = ProcessInfo.processInfo.arguments
        guard let index = arguments.firstIndex(of: "-gd-tab"),
              index + 1 < arguments.count
        else { return nil }
        switch arguments[index + 1] {
        case "summary": return .summary
        case "history": return .history
        case "cards": return .cards
        case "settings": return .settings
        case "services", "pastPeriods": return .summary
        default: return nil
        }
        #else
        return nil
        #endif
    }

    /// `-gd-tab services` / `-gd-tab pastPeriods`: Resumen with that screen
    /// pushed. DEBUG only, like the tab itself.
    private static var summaryPathFromLaunchArgument: [SummaryLink] {
        #if DEBUG
        let arguments = ProcessInfo.processInfo.arguments
        guard let index = arguments.firstIndex(of: "-gd-tab"), index + 1 < arguments.count
        else { return [] }
        switch arguments[index + 1] {
        case "services": return [.services]
        case "pastPeriods": return [.pastPeriods]
        default: return []
        }
        #else
        return []
        #endif
    }

    /// Whether the quick-entry form is up as a sheet.
    ///
    /// Every way in sets this — the button on Resumen and Historial, Back Tap,
    /// Shortcuts, the iOS Control, the widget, `gastos://nuevo`.
    /// Loading an expense is an action taken from where you are, not a place
    /// in the bar.
    var showQuickEntry = false

    /// Manual appearance override (per-device preference, UserDefaults).
    enum AppearanceMode: String, CaseIterable {
        case system, light, dark
    }

    private static let appearanceKey = "appearanceMode"

    private(set) var appearance: AppearanceMode =
        AppearanceMode(rawValue: UserDefaults.standard.string(forKey: AppModel.appearanceKey) ?? "") ?? .system

    func setAppearance(_ mode: AppearanceMode) {
        appearance = mode
        UserDefaults.standard.set(mode.rawValue, forKey: Self.appearanceKey)
    }

    /// The live instance — lets App Intents reach the model. The app has
    /// exactly one AppModel (created in GastosApp.init).
    private(set) static weak var shared: AppModel?

    /// Requests that arrived before `start()` set `shared`: a notification
    /// tap, a Back Tap or a Shortcut that LAUNCHED the app can be delivered
    /// before the first view appears, and `shared?.…` dropped them silently
    /// (2026-12-01 review, IOS-8). Applied in order once the model starts.
    private static var pendingRequests: [(AppModel) -> Void] = []

    private static func whenReady(_ request: @escaping (AppModel) -> Void) {
        if let shared { request(shared) } else { pendingRequests.append(request) }
    }

    /// Open quick entry over whatever is on screen (Back Tap / Shortcuts /
    /// the Control / the widget / gastos://nuevo).
    ///
    /// It used to switch tabs, which moved you somewhere you had not asked to
    /// go and left you there after saving. A sheet returns you to where you
    /// were, which is the whole point.
    static func requestQuickEntry() {
        whenReady { $0.showQuickEntry = true }
    }

    /// Set by `gastos://cargos`; Historial opens the sheet and clears it.
    var openBankChargesRequest = false

    /// Jump straight to the bank charges waiting to be matched
    /// (gastos://cargos — handy as a Shortcut when the email arrives).
    static func requestBankCharges() {
        whenReady {
            $0.selectedTab = .history
            $0.openBankChargesRequest = true
        }
    }

    /// Jump to Resumen (gastos://resumen) — where the widget sends you once
    /// its period has ended.
    static func requestSummary() {
        whenReady {
            $0.selectedTab = .summary
            $0.summaryPath = []
        }
    }

    /// Jump to the history tab (gastos://historial).
    static func requestHistory() {
        whenReady { $0.selectedTab = .history }
    }

    /// Jump to Tarjetas — where a tapped credit-card charge alert lands.
    static func requestCards() {
        whenReady { $0.selectedTab = .cards }
    }

    /// Hands BankAlerts what this session had on screen, so the background
    /// refresh does not announce a charge or an expense somebody already saw.
    func markBankAlertsSeen() {
        BankAlerts.markSeen(
            chargeIds: BankChargeInbox.partition(bankCharges, now: Date()).pending.map(\.id),
            expenseIds: currentExpenses.compactMap { $0.expense.isFiledByRule ? $0.expense.id : nil }
        )
    }

    let googleSignInConfigured = AuthService.isGoogleSignInConfigured

    // MARK: Services & listeners

    let auth = AuthService()
    // Internal rather than private, because the periods logic lives in
    // AppModel+Periods.swift and Swift's `private` is file-scoped. These are
    // the model's own bookkeeping — nothing outside AppModel has a reason to
    // read them, and none of them is part of what a view observes. The state
    // a view DOES read keeps its `private(set)`.
    let firestore = FirestoreService()

    /// Handed to the screens that own their own listeners.
    ///
    /// Servicios and Tarjetas are looked at about once a month, so their data
    /// is NOT kept live for the app's whole lifetime the way the budget is —
    /// each screen starts its listeners when it appears and drops them when it
    /// leaves. On the free tier, a listener nobody is reading is a bill.
    var db: FirestoreService { firestore }

    private var authHandle: AuthStateDidChangeListenerHandle?
    private var userListener: ListenerRegistration?
    private var householdListener: ListenerRegistration?
    private var periodsListener: ListenerRegistration?
    private var currentExpensesListener: ListenerRegistration?
    private var bankChargesListener: ListenerRegistration?
    /// Charges `autoMatchIfConfident` already wrote a match for, so the
    /// snapshots that arrive before the server acknowledges it do not write it
    /// again.
    var autoMatchedChargeIds: Set<String> = []
    private var recurringRulesListener: ListenerRegistration?
    /// Charges already handed to the sweep, so it never asks twice.
    /// True while a manual fetch is in flight — gates the double tap. What tells
    /// the user it worked is a charge appearing, which the listener does.
    ///
    /// Lives here, with the two functions that WRITE it, rather than in
    /// AppModel+BankCharges.swift. An extension cannot hold stored state, and
    /// `private(set)` is per-file — so moving a writer across would have meant
    /// widening this to the whole module. The split gave way instead: the
    /// extension holds what reads and what acts, the mutators stay with what
    /// they mutate.
    private(set) var isFetchingCharges = false
    /// See refreshIngestHealth. `.unknown` until read, and for an ingestion
    /// that has never stamped a heartbeat.
    private(set) var ingestHealth: IngestHealth = .unknown

    /// Delete dismissals past the 48-hour window. Without Cloud Functions there
    /// is nothing server-side to expire them, so whichever client is listening
    /// does it — which makes the window a display rule rather than a retention
    /// guarantee. Nothing depends on this running: every reader already hides
    /// what it would delete.
    private func sweepExpiredDismissals(_ charges: [BankCharge], householdId: String) {
        let expired = BankChargeInbox.partition(charges, now: Date()).expired
        for charge in expired where !charge.id.isEmpty {
            // Asked once per launch: our own delete fires the listener again,
            // and re-issuing it would be a write per round trip.
            guard sweptChargeIds.insert(charge.id).inserted else { continue }
            // Not through `write`: this is housekeeping nobody asked for, so a
            // refusal is not the user's to answer — the charge stays, still
            // hidden, and the next launch sweeps it. The web logs it the same
            // way. It went through `write` while the refusal alert was never
            // seen; now that it is, it would interrupt for nothing.
            Task { [firestore] in
                do {
                    try await firestore.deleteBankCharge(
                        householdId: householdId,
                        chargeId: charge.id
                    )
                } catch {
                    Self.log.error("sweeping an expired charge failed: \(error.localizedDescription, privacy: .public)")
                }
            }
        }
    }

    /// Whether the ingestion is still running at all. Read when Historial
    /// appears and again once a "Traer del banco" has settled; a failed read
    /// leaves it as it was rather than raising the read alert over a list
    /// that is otherwise fine — this is glanced at, not relied on.
    func refreshIngestHealth() {
        guard let householdId = attachedHouseholdId else { return }
        Task {
            do {
                let ranAt = try await firestore.fetchIngestRanAt(householdId: householdId)
                ingestHealth = IngestHealth.of(ranAt: ranAt, now: Date())
            } catch {
                Self.log.error("ingestStatus read failed: \(error.localizedDescription, privacy: .public)")
            }
        }
    }

    func requestBankIngest() {
        guard let householdId = attachedHouseholdId, !isFetchingCharges else { return }
        isFetchingCharges = true
        write {
            defer {
                // Long enough that a charge has a chance to arrive before the
                // button invites another go.
                Task { @MainActor in
                    try? await Task.sleep(for: .seconds(4))
                    self.isFetchingCharges = false
                    // A run the press started has had its chance to stamp.
                    self.refreshIngestHealth()
                }
            }
            try await self.firestore.requestBankIngest(
                householdId: householdId,
                endpoint: Self.ingestEndpoint
            )
        }
    }

    /// Charges already swept this launch.
    private var sweptChargeIds: Set<String> = []
    private var viewedExpensesListener: ListenerRegistration?
    private var currentListenerRange: (String, String)?
    /// `LedgerSignature` of the current period's expenses as last delivered.
    /// The month's sum is asked again when it changes — see the listener.
    private var currentLedgerSignature: String?
    private var viewedListenerRange: (String, String)?
    var materializing = false
    /// Whether `periods` still comes from the offline cache. Materialization
    /// waits for the server, because a stale end date now means a wrong answer.
    var periodsFromCache = true
    private var creatingProfile = false

    // MARK: Writes

    /// Runs a Firestore write and surfaces a rejection instead of dropping it.
    /// Callers stay synchronous — awaiting a write would freeze the UI until
    /// the server answered, which is the whole reason these are fire-and-forget.
    // Internal for the same reason as the flags above. Worth knowing: while
    // this was private, a call from another file resolved to C's `write(2)`
    // instead of failing on visibility — the error read "trailing closure
    // passed to parameter of type 'Int32'", which says nothing about access.
    func write(_ operation: @escaping () async throws -> Void) {
        Task { await self.awaitWrite(operation) }
    }

    /// Same, for callers already inside an async context.
    func awaitWrite(_ operation: () async throws -> Void) async {
        do {
            try await operation()
        } catch {
            writeError = error.localizedDescription
        }
    }

    // MARK: Lifecycle

    func start() {
        AppModel.shared = self
        let pending = AppModel.pendingRequests
        AppModel.pendingRequests = []
        for request in pending { request(self) }
        // Writes that never go through this model (expenses are fire-and-forget
        // in the service) report here too.
        firestore.onWriteRejected = { [weak self] error in
            self?.writeError = error.localizedDescription
        }
        firestore.onListenFailed = { [weak self] error in
            self?.readError = error.localizedDescription
        }
        // The signing expiry moves with every re-signing, so re-schedule the
        // warnings each launch. Never prompts for permission (see the service).
        Task { await SigningExpiryService.scheduleWarnings(l10n: self.l10n) }
        // Watch relay: the phone (authenticated) writes expenses the watch
        // sends over WatchConnectivity. Safe to call before sign-in.
        WatchSyncService.shared.start()
        guard authHandle == nil else { return }
        signInForEmulatorIfRequested()
        authHandle = Auth.auth().addStateDidChangeListener { [weak self] _, user in
            Task { @MainActor in
                self?.authStateChanged(user)
            }
        }
    }

    private func authStateChanged(_ user: User?) {
        guard let user else {
            teardownSessionListeners()
            attachedHouseholdId = nil
            uid = nil
            userProfile = nil
            household = nil
            periods = []
            currentExpenses = []
            viewedExpenses = []
            rateWindowExpenses = []
            rateWindowKey = nil
            pastTotals = [:]
            monthSpentCents = nil
            inviteCode = nil
            viewedPeriodIndex = nil
            phase = .signedOut
            lastPublishedSnapshot = nil
            WidgetBridge.publish(nil)
            return
        }
        uid = user.uid
        authDisplayName = user.displayName ?? user.email ?? "?"
        listenUserDoc(uid: user.uid)
    }

    private func teardownSessionListeners() {
        userListener?.remove(); userListener = nil
        householdListener?.remove(); householdListener = nil
        periodsListener?.remove(); periodsListener = nil
        currentExpensesListener?.remove(); currentExpensesListener = nil
        viewedExpensesListener?.remove(); viewedExpensesListener = nil
        bankChargesListener?.remove(); bankChargesListener = nil
        recurringRulesListener?.remove(); recurringRulesListener = nil
        bankCharges = []
        recurringRules = []
        recurringRulesLoaded = false
        bankChargesLoaded = false
        currentExpensesLoaded = false
        currentLedgerPeriodStart = nil
        // What the rules did and were about to say belongs to the session
        // that is ending: left in place, the next person to sign in on this
        // phone inherited the chip and the "already filed" marks (2026-12-28
        // review, IOS-50).
        recurringHoldTask?.cancel(); recurringHoldTask = nil
        evaluatedChargeIds = []
        filedChargeIds = []
        recurringFiled = []
        recurringAskQueue = []
        sweptChargeIds = []
        autoMatchedChargeIds = []
        currentListenerRange = nil
        currentLedgerSignature = nil
        viewedListenerRange = nil
    }

    private func listenUserDoc(uid: String) {
        userListener?.remove()
        userListener = firestore.listenUser(uid: uid) { [weak self] profile in
            guard let self else { return }
            if let profile {
                self.creatingProfile = false
                // The signing-expiry warnings are scheduled at launch, before
                // this arrives, so they were always written in Spanish. Once
                // the language is known — and whenever it changes — they are
                // scheduled again in it (2026-12-28 review, I-UI-42).
                if self.userProfile?.language != profile.language {
                    let l10n = L10n.resolve(userLanguage: profile.language)
                    Task { await SigningExpiryService.scheduleWarnings(l10n: l10n) }
                }
                self.userProfile = profile
                if let householdId = profile.householdId {
                    self.attachHousehold(id: householdId)
                } else {
                    self.phase = .onboarding
                }
            } else {
                // First sign-in: create users/{uid}.
                self.userProfile = nil
                self.phase = .onboarding
                guard !self.creatingProfile else { return }
                self.creatingProfile = true
                let name = self.authDisplayName
                write { try await self.firestore.createUserProfile(uid: uid, displayName: name) }
            }
        }
    }

    var attachedHouseholdId: String?

    private func attachHousehold(id: String) {
        guard attachedHouseholdId != id else { return }
        attachedHouseholdId = id
        rateWindowExpenses = []
        rateWindowKey = nil
        householdListener?.remove()
        periodsListener?.remove()
        bankChargesListener?.remove()
        recurringRulesListener?.remove()

        recurringRulesListener = firestore.listenRecurringRules(householdId: id) {
            [weak self] rules in
            guard let self else { return }
            self.recurringRules = rules
            self.recurringRulesLoaded = true
        }

        bankChargesListener = firestore.listenBankCharges(householdId: id) {
            [weak self] charges in
            guard let self else { return }
            self.bankCharges = charges
            self.bankChargesLoaded = true
            self.sweepExpiredDismissals(charges, householdId: id)
            self.autoMatchIfConfident()
        }

        householdListener = firestore.listenHousehold(id: id) { [weak self] household in
            guard let self else { return }
            self.household = household
            if household != nil {
                self.phase = .ready
                self.materializeIfNeeded()
                self.refreshExpenseListeners()
                self.publishWidgetSnapshot()
                // The household carries the timezone, so its "today" can move
                // with no clock involved.
                self.dayMayHaveChanged()
            }
        }
        periodsListener = firestore.listenPeriodBudgets(householdId: id) { [weak self] periods, fromCache in
            guard let self else { return }
            // Read before the list changes: which period was on screen, by its
            // start date, and whether it was the current one. See
            // PeriodSelection for why an index alone is not enough.
            let viewedStart = self.periods.isEmpty || self.viewedPeriodIndex == nil
                ? nil
                : self.viewedPeriod?.startDate
            let wasViewingCurrent = self.isViewingCurrentPeriod
            if self.observedDay.isEmpty { self.observedDay = self.today.raw }
            self.periods = periods
            self.periodsFromCache = fromCache
            self.viewedPeriodIndex = PeriodSelection.reselect(
                viewedStartDate: viewedStart,
                wasViewingCurrent: wasViewingCurrent,
                startDates: periods.map(\.startDate),
                currentIndex: self.currentPeriodIndex
            )
            self.materializeIfNeeded()
            self.refreshExpenseListeners()
            self.checkNewPeriodPrompt()
            self.loadPastTotals()
            self.loadMonthTotal()
            self.publishWidgetSnapshot()
            self.flushWatchExpenses()
        }
    }


    /// The household's day as of the last look, as "YYYY-MM-DD". Stored so
    /// that a new day is something SwiftUI can observe: `today` is computed
    /// fresh on every read, and nothing redrew when it moved.
    private(set) var observedDay = ""

    /// The day may have turned while the app was away or open.
    ///
    /// Nothing reacted to it before. Coming back to the foreground only
    /// refreshed past totals, so an app suspended on Thursday night and opened
    /// on Friday — the first day of a new period — kept last week's expense
    /// listener and showed the new budget minus last week's spending, or, if
    /// nobody had materialized the period yet, no period at all and no
    /// start-period screen. Cheap when the day has not moved: one comparison.
    func dayMayHaveChanged() {
        let now = today.raw
        guard now != observedDay else { return }
        let previous = observedDay
        observedDay = now
        guard attachedHouseholdId != nil, !previous.isEmpty else { return }
        // Screens that were on the period holding the old day follow the day;
        // one deliberately browsing an older period stays where it was.
        if let viewed = viewedPeriod, let old = CalendarDate(previous), viewed.contains(old) {
            viewedPeriodIndex = currentPeriodIndex
        }
        materializeIfNeeded()
        refreshExpenseListeners()
        checkNewPeriodPrompt()
        loadPastTotals()
        loadMonthTotal()
        publishWidgetSnapshot()
    }

    /// What the period before the current one left over — negative when it was
    /// overspent. nil when there is no previous period, or the read failed.
    func previousLeftoverCents() async -> Int? {
        guard let householdId = attachedHouseholdId,
              let index = currentPeriodIndex, index > 0
        else { return nil }
        let previous = periods[index - 1]
        let spent = await firestore.fetchSpentCents(
            householdId: householdId,
            startDate: previous.startDate,
            endDate: previous.endDate,
            excluding: unbudgetedCategoryIds
        )
        guard let spent else { return nil }
        return previous.amountCents - spent
    }

    // MARK: Expense listeners (ALWAYS bounded by date range)

    /// The current period's listener errored, and Firestore does not restart
    /// one that has. Forget its range, so the next refresh attaches a new one,
    /// and ask for that refresh in 30 seconds — the listener used to stay dead
    /// until the period changed or the app restarted.
    private func currentExpensesListenerFailed() {
        currentExpensesListener?.remove()
        currentExpensesListener = nil
        currentListenerRange = nil
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(30))
            self?.refreshExpenseListeners()
        }
    }

    private func refreshExpenseListeners() {
        guard let householdId = attachedHouseholdId else { return }

        if let current = currentPeriod {
            let range = (current.startDate, current.endDate)
            if currentListenerRange?.0 != range.0 || currentListenerRange?.1 != range.1 {
                // A NEW period (not the same one with its end moved): what is
                // in memory is the previous period's ledger, and until the new
                // listener answers it is not this period's. `currentExpensesLoaded`
                // was a latch that only signing out reset, so on the first day
                // of a period the rules ran against last period's expenses —
                // a Wallet purchase could be filed a second time — and the
                // widget and the watch could be sent "the new budget less the
                // old period's spending" (2026-12-28 review, IOS-41).
                // Keyed on the period the LIST belongs to, not on the listener's
                // range: a listener that failed forgets its range to be
                // attached again, and must not empty the list it had read.
                if currentLedgerPeriodStart != range.0 {
                    currentLedgerPeriodStart = range.0
                    currentExpensesLoaded = false
                    currentHadPendingWrites = false
                    if isViewingCurrentPeriod { viewedExpenses = [] }
                    currentExpenses = []
                }
                currentListenerRange = range
                currentLedgerSignature = nil
                currentExpensesListener?.remove()
                currentExpensesListener = firestore.listenExpenses(
                    householdId: householdId,
                    startDate: range.0,
                    endDate: range.1,
                    onError: { [weak self] in self?.currentExpensesListenerFailed() }
                ) { [weak self] items in
                    guard let self else { return }
                    self.currentExpensesLoaded = true
                    self.currentExpenses = items.sorted {
                        ($0.expense.date, $0.expense.createdAt ?? .distantPast)
                            > ($1.expense.date, $1.expense.createdAt ?? .distantPast)
                    }
                    if self.isViewingCurrentPeriod {
                        self.viewedExpenses = self.currentExpenses
                    }
                    // "Gastado este mes" is a server-side sum, not a live
                    // query: it only moved when the periods listener fired or
                    // Resumen reappeared after its 60-second throttle, so an
                    // expense just typed was missing from it. Ask again when
                    // the ledger's figures change — one read per change, not
                    // per snapshot (the pending and acknowledged snapshots of
                    // one expense sign the same). The first delivery is skipped:
                    // the periods listener has just asked.
                    let signature = LedgerSignature.of(items.map(\.expense))
                    // Also when a write the server had not acknowledged now
                    // is: the total is a SERVER sum, and asked on the pending
                    // snapshot it could land before the write did and leave
                    // the expense out — and the acknowledged snapshot signs
                    // the same, so nothing asked again (2026-12-10 review,
                    // IOS-23).
                    let pending = items.contains(where: \.hasPendingWrites)
                    let settled = self.currentHadPendingWrites && !pending
                    self.currentHadPendingWrites = pending
                    if let previous = self.currentLedgerSignature, previous != signature || settled {
                        self.loadMonthTotal()
                    }
                    self.currentLedgerSignature = signature
                    self.publishWidgetSnapshot()
                    self.autoMatchIfConfident()
                }
            }
        }

        refreshViewedListener()
        loadRateWindow()
    }

    private func refreshViewedListener() {
        guard let householdId = attachedHouseholdId, let viewed = viewedPeriod else { return }

        if isViewingCurrentPeriod {
            viewedExpensesListener?.remove()
            viewedExpensesListener = nil
            viewedListenerRange = nil
            viewedExpenses = currentExpenses
            return
        }

        let range = (viewed.startDate, viewed.endDate)
        if viewedListenerRange?.0 != range.0 || viewedListenerRange?.1 != range.1 {
            viewedListenerRange = range
            viewedExpensesListener?.remove()
            viewedExpenses = []
            viewedExpensesListener = firestore.listenExpenses(
                householdId: householdId,
                startDate: range.0,
                endDate: range.1,
                // Like the current period's: a failed read listens again
                // rather than standing as "no expenses" (IOS-28).
                onError: { [weak self] in
                    guard let self else { return }
                    self.viewedExpensesListener?.remove()
                    self.viewedExpensesListener = nil
                    self.viewedListenerRange = nil
                    Task { [weak self] in
                        try? await Task.sleep(for: .seconds(30))
                        self?.refreshViewedListener()
                    }
                }
            ) { [weak self] items in
                self?.viewedExpenses = items.sorted {
                    ($0.expense.date, $0.expense.createdAt ?? .distantPast)
                        > ($1.expense.date, $1.expense.createdAt ?? .distantPast)
                }
            }
        }
    }

    func navigatePeriod(by delta: Int) {
        guard let index = viewedPeriodIndex ?? currentPeriodIndex else { return }
        let target = index + delta
        guard periods.indices.contains(target) else { return }
        viewedPeriodIndex = target
        refreshViewedListener()
    }

    // MARK: Past period totals

    private var loadingPastTotals = false
    /// A full refresh asked for while one was running. It used to be dropped,
    /// so an edit made mid-run could leave a past total stale (IOS-23).
    private var pastTotalsAskedAgain = false
    private var lastPastTotalsRefresh = Date.distantPast

    /// Fetches past-period spent totals via server-side SUM aggregations
    /// (1 read per period) and caches them in memory keyed by startDate.
    /// `refreshAll` re-runs every past period (they can still be edited);
    /// otherwise only never-fetched periods are queried.
    private func loadPastTotals(refreshAll: Bool = false) {
        guard let householdId = attachedHouseholdId else { return }
        guard !loadingPastTotals else {
            if refreshAll { pastTotalsAskedAgain = true }
            return
        }
        let targets = refreshAll
            ? pastPeriods
            : pastPeriods.filter { pastTotals[$0.startDate] == nil }
        guard !targets.isEmpty else { return }
        loadingPastTotals = true
        if refreshAll { lastPastTotalsRefresh = Date() }
        Task {
            for period in targets {
                if let total = await firestore.fetchSpentCents(
                    householdId: householdId,
                    startDate: period.startDate,
                    endDate: period.endDate,
                    excluding: self.unbudgetedCategoryIds
                ) {
                    self.pastTotals[period.startDate] = total
                }
            }
            self.loadingPastTotals = false
            if self.pastTotalsAskedAgain {
                self.pastTotalsAskedAgain = false
                self.loadPastTotals(refreshAll: true)
            }
        }
    }

    /// Aggregations are not live queries: re-run them when the app
    /// foregrounds or the Summary tab appears, throttled so tab switches
    /// don't burn reads.
    func refreshPastTotals() {
        guard phase == .ready else { return }
        guard Date().timeIntervalSince(lastPastTotalsRefresh) > 60 else { return }
        loadPastTotals(refreshAll: true)
        loadMonthTotal()
    }

    /// One server-side sum for the current calendar month (1 read).
    func loadMonthTotal() {
        guard let householdId = attachedHouseholdId,
              let range = currentMonthRange
        else { return }
        let categoryIds = unbudgetedCategoryIds
        let monthKey = range.start.raw
        monthTotalRequest += 1
        let request = monthTotalRequest
        Task {
            let spent = await firestore.fetchSpentCents(
                householdId: householdId,
                startDate: range.start.raw,
                endDate: range.end.raw,
                excluding: categoryIds
            )
            // Only the newest request answers: two in flight can finish out of
            // order, and the older one overwrote the newer figure.
            guard request == self.monthTotalRequest else { return }
            if let spent {
                self.monthSpentCents = spent
                self.monthSpentKey = monthKey
            } else if self.monthSpentKey != monthKey {
                // A failed read (offline, say) used to blank the card. The last
                // figure stays as long as it is for this same month.
                self.monthSpentCents = nil
            }
        }
    }

    /// Which `loadMonthTotal` call is the newest, and which month the figure
    /// on screen belongs to.
    private var monthTotalRequest = 0
    private var monthSpentKey: String?

    // MARK: The window the bank's rate is learned from

    /// The expenses of `BankMatch.rateWindow`, read once — the same 45 days the
    /// background run reads, so the app and the run price a charge alike. Not a
    /// listener: the current and viewed periods' listeners already keep the
    /// recent part live (`learnedBankRate` merges them over this), and what is
    /// older than the current period seldom changes.
    var rateWindowExpenses: [Expense] = []
    /// Which household and window `rateWindowExpenses` belongs to.
    private var rateWindowKey: String?

    /// Asks again only when the window moved (a new day) or the household
    /// changed, so a periods snapshot does not cost a read of 45 days.
    private func loadRateWindow() {
        guard let householdId = attachedHouseholdId else { return }
        let window = BankMatch.rateWindow(today: today)
        let key = "\(householdId)/\(window.start.raw)"
        guard key != rateWindowKey else { return }
        rateWindowKey = key
        Task {
            do {
                let expenses = try await firestore.fetchExpenses(
                    householdId: householdId,
                    startDate: window.start.raw,
                    endDate: window.end.raw
                )
                guard key == self.rateWindowKey else { return }
                self.rateWindowExpenses = expenses
            } catch {
                // The last window stays; the next day or launch asks again.
                if key == self.rateWindowKey { self.rateWindowKey = nil }
            }
        }
    }

    // MARK: Auth actions

    /// Emulator-only: sign in without Google so the app can be driven in a
    /// Simulator (`-useEmulators -devSignIn` as launch arguments). A no-op
    /// anywhere else — see AuthService.signInForEmulator.
    func signInForEmulatorIfRequested() {
        guard FirestoreService.emulatorsRequested,
              CommandLine.arguments.contains("-devSignIn"),
              Auth.auth().currentUser == nil
        else { return }
        Task {
            try? await auth.signInForEmulator(
                name: "Cristian Simulador",
                email: "simulador@test.dev"
            )
        }
    }

    func signInWithGoogle() {
        guard !isSigningIn else { return }
        isSigningIn = true
        authError = nil
        Task {
            do {
                try await auth.signInWithGoogle()
            } catch let error as AuthService.AuthError {
                self.authError = error.errorDescription
            } catch {
                let ns = error as NSError
                // User-cancelled sign-in is not an error worth surfacing.
                if !(ns.domain == "com.google.GIDSignIn" && ns.code == -5) {
                    self.authError = error.localizedDescription
                }
            }
            self.isSigningIn = false
        }
    }

    func signOut() {
        try? auth.signOut()
        attachedHouseholdId = nil
        // The watch queue lives in global defaults, not per account: left in
        // place, expenses queued under this account would be written into
        // whichever household signs in next (2026-12-01 review).
        UserDefaults.standard.removeObject(forKey: Self.watchPendingKey)
        UserDefaults.standard.removeObject(forKey: Self.watchProcessedKey)
    }

    // MARK: Onboarding actions

    func createHousehold(amountCents: Int, period: PeriodType, anchorDate: CalendarDate) async {
        guard let uid else { return }
        let budget = DefaultBudget(
            amountCents: amountCents,
            period: period,
            anchorDate: anchorDate.raw
        )
        do {
            let id = try await self.firestore.createHousehold(
                uid: uid,
                displayName: authDisplayName,
                memberColor: "#2A6FDB",
                defaultBudget: budget,
                timezone: "Australia/Sydney"
            )
            // Suppress the "new period" sheet for the period we just set up.
            UserDefaults.standard.set(anchorDate.raw, forKey: "seenPeriodStart.\(id)")
        } catch {
            authError = error.localizedDescription
        }
    }

    func joinHousehold(code: String) async -> Bool {
        guard let uid else { return false }
        let normalized = Self.normalizeInviteCode(code)
        do {
            let id = try await self.firestore.joinHousehold(
                code: normalized,
                uid: uid,
                displayName: authDisplayName,
                memberColor: "#E0447C"
            )
            UserDefaults.standard.removeObject(forKey: "seenPeriodStart.\(id)")
            return true
        } catch {
            return false
        }
    }

    static func normalizeInviteCode(_ raw: String) -> String {
        var code = raw.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        code = code.replacingOccurrences(of: "‑", with: "-")  // non-breaking hyphen
        if !code.hasPrefix("GD-") {
            code = "GD-" + code
        }
        return code
    }

    // MARK: Invite code

    func ensureInviteCode() {
        guard inviteCode == nil,
              let householdId = attachedHouseholdId,
              let uid,
              members.count < 2
        else { return }

        let key = "inviteCode.\(householdId)"
        if let stored = UserDefaults.standard.string(forKey: key) {
            inviteCode = stored
            return
        }
        let code = Self.generateInviteCode()
        inviteCode = code
        Task {
            do {
                try await self.firestore.createInvite(code: code, householdId: householdId, uid: uid)
                UserDefaults.standard.set(code, forKey: key)
            } catch {
                self.inviteCode = nil
            }
        }
    }

    private static func generateInviteCode() -> String {
        // Crypto-random, unambiguous alphabet; "GD-" prefix included in the
        // doc ID (total length 11 ≥ the rules' minimum of 10).
        let alphabet = Array("ABCDEFGHJKMNPQRSTUVWXYZ23456789")
        var code = "GD-"
        for _ in 0..<8 {
            var random: UInt32 = 0
            _ = withUnsafeMutableBytes(of: &random) { SecRandomCopyBytes(kSecRandomDefault, 4, $0.baseAddress!) }
            code.append(alphabet[Int(random) % alphabet.count])
        }
        return code
    }

    // MARK: Expense actions

    /// An expense typed while the period under way was deferred. Kept here,
    /// not thrown away, and filed the moment the period is answered.
    ///
    /// The form used to reset and close whatever `saveExpense` did, so an
    /// expense typed during "Todavía no arrancar" was gone, with a success
    /// haptic on top. In memory only, like the deferral it waits on.
    struct HeldExpense: Equatable {
        var amountCents: Int
        var categoryId: String
        var note: String
        var date: CalendarDate?
    }
    private(set) var heldExpense: HeldExpense?

    /// Whether the expense was written. `false` means it was HELD: refused
    /// while the period under way is deferred, kept in `heldExpense`, and the
    /// start-period question brought back — straight away, or once the quick
    /// entry sheet has gone, since a cover asked for while a sheet is up on
    /// the same host may never appear.
    @discardableResult
    func saveExpense(
        amountCents: Int,
        categoryId: String,
        note: String,
        date: CalendarDate?
    ) -> Bool {
        guard canAddExpense else {
            heldExpense = HeldExpense(
                amountCents: amountCents, categoryId: categoryId, note: note, date: date
            )
            if !showQuickEntry { askToStartPeriodForHeldExpense() }
            return false
        }
        guard let householdId = attachedHouseholdId, let uid else { return false }
        firestore.createExpense(
            householdId: householdId,
            uid: uid,
            amountCents: amountCents,
            categoryId: categoryId,
            note: note,
            date: (date ?? today).raw
        )
        return true
    }

    /// The quick entry sheet finished closing. If it held an expense back,
    /// this is when the start-period question can actually come up.
    func quickEntryClosed() {
        if heldExpense != nil && !canAddExpense { askToStartPeriodForHeldExpense() }
    }

    /// The start-period screen as a period starting shows it — answer it, or
    /// "Todavía no arrancar", which keeps the expense waiting — and not the
    /// manual one, whose "Cancelar" clears the deferral and would file the
    /// expense without the period ever being started.
    private func askToStartPeriodForHeldExpense() {
        guard currentPeriod != nil else { return }
        setNewPeriodPrompt(manual: false)
        showNewPeriodSheet = true
    }

    /// The period was just answered: file what was held. Written straight
    /// through rather than via `saveExpense`, whose gate reads the
    /// confirmation back from the listener and may not have it yet.
    func fileHeldExpense() {
        // What the watch sent during the deferral waited for the same answer.
        defer { flushWatchExpenses() }
        guard let held = heldExpense, let householdId = attachedHouseholdId, let uid else { return }
        heldExpense = nil
        firestore.createExpense(
            householdId: householdId,
            uid: uid,
            amountCents: held.amountCents,
            categoryId: held.categoryId,
            note: held.note,
            date: (held.date ?? today).raw
        )
    }

    /// The watch's `clientId`s already written. Also the Firestore doc id, so
    /// a WatchConnectivity redelivery never double-writes.
    private static let watchProcessedKey = "watchProcessedClientIds"

    /// Expenses from the watch not written yet, in UserDefaults so they
    /// outlive the app being killed.
    ///
    /// They used to be written on arrival or DROPPED: while the period under
    /// way was deferred (the watch cannot show the start-period screen), and
    /// on a cold launch, where WatchConnectivity delivers queued transfers
    /// right after activation — before the household is attached. Either way
    /// the watch had already said "Guardado", and WatchConnectivity never
    /// delivers a transfer twice. Now they wait here and are written as soon
    /// as an expense may be.
    private static let watchPendingKey = "watchPendingExpenses"

    func saveExpenseFromWatch(
        clientId: String, amountCents: Int, categoryId: String, dateYMD: String,
        enteredAt: Double? = nil
    ) {
        guard amountCents > 0 else { return }
        var pending = UserDefaults.standard.array(forKey: Self.watchPendingKey) as? [[String: Any]] ?? []
        guard !pending.contains(where: { $0["clientId"] as? String == clientId }) else { return }
        var entry: [String: Any] = [
            "clientId": clientId, "amountCents": amountCents,
            "categoryId": categoryId, "dateYMD": dateYMD,
        ]
        if let enteredAt { entry["enteredAt"] = enteredAt }
        pending.append(entry)
        UserDefaults.standard.set(pending, forKey: Self.watchPendingKey)
        flushWatchExpenses()
    }

    /// Write whatever the watch left waiting, if an expense may be written
    /// now: the household and its periods loaded, and the period under way not
    /// deferred. Called on arrival, when the periods load, and when the period
    /// is answered.
    func flushWatchExpenses() {
        guard canAddExpense, !periods.isEmpty, household != nil,
              let householdId = attachedHouseholdId, let uid
        else { return }
        let pending = UserDefaults.standard.array(forKey: Self.watchPendingKey) as? [[String: Any]] ?? []
        guard !pending.isEmpty else { return }
        UserDefaults.standard.removeObject(forKey: Self.watchPendingKey)
        for entry in pending {
            guard let clientId = entry["clientId"] as? String,
                  let amountCents = entry["amountCents"] as? Int,
                  let categoryId = entry["categoryId"] as? String,
                  let dateYMD = entry["dateYMD"] as? String
            else { continue }
            writeWatchExpense(
                householdId: householdId, uid: uid, clientId: clientId,
                amountCents: amountCents, categoryId: categoryId,
                dateYMD: dateYMD, enteredAt: entry["enteredAt"] as? Double
            )
        }
    }

    private func writeWatchExpense(
        householdId: String, uid: String, clientId: String,
        amountCents: Int, categoryId: String, dateYMD: String, enteredAt: Double?
    ) {
        // The household's day, not the watch's: see WatchExpenseDate.
        guard let date = WatchExpenseDate.resolve(
            enteredAt: enteredAt, dateYMD: dateYMD,
            householdTimeZone: householdTimeZone
        ) else { return }

        // Idempotency guard: skip payloads we've already processed.
        //
        // Marked BEFORE the write is acknowledged, on purpose. Moving the mark
        // after the ack recovers nothing: WatchConnectivity delivers a
        // transfer once, so no redelivery would come to retry, and a write the
        // rules refuse would be refused again with the same payload. What a
        // refusal needs is to be seen, and createExpense reports it through
        // the refusal alert. (Re-raised by the 30/9 review plan as D3.)
        var processed = UserDefaults.standard.stringArray(forKey: Self.watchProcessedKey) ?? []
        guard !processed.contains(clientId) else { return }
        processed.append(clientId)
        // Keep the set small (last 50 ids).
        if processed.count > 50 { processed.removeFirst(processed.count - 50) }
        UserDefaults.standard.set(processed, forKey: Self.watchProcessedKey)

        firestore.createExpense(
            householdId: householdId,
            uid: uid,
            amountCents: amountCents,
            categoryId: categoryId,
            note: "",
            date: date.raw,
            expenseId: clientId
        )
    }

    func updateExpense(
        id: String,
        amountCents: Int,
        categoryId: String,
        note: String,
        date: CalendarDate,
        clearVerification: Bool = false,
        dropEstimate: Bool = false
    ) {
        guard let householdId = attachedHouseholdId else { return }
        if clearVerification { reopenChargeBehind(expenseId: id, newUsdCents: nil) }
        firestore.updateExpense(
            householdId: householdId,
            expenseId: id,
            amountCents: amountCents,
            categoryId: categoryId,
            note: note,
            date: date.raw,
            clearVerification: clearVerification,
            dropEstimate: dropEstimate
        )
        loadPastTotals(refreshAll: true)  // date edits can move expenses across periods
    }

    /// Record what the bank charged for an expense in USD — or clear it, which
    /// drops the expense back to unverified. Nothing about the budget changes:
    /// `amountCents` is still the only figure any total reads.
    func setExpenseVerification(id: String, usdCents: Int?) {
        guard let householdId = attachedHouseholdId else { return }
        // Cleared, or changed to another figure: either way the charge that
        // verified it no longer does, so it goes back to the pending list.
        // Saved unchanged, it still does, and it stays where it is.
        reopenChargeBehind(expenseId: id, newUsdCents: usdCents)
        firestore.setExpenseVerification(
            householdId: householdId,
            expenseId: id,
            usdCents: usdCents
        )
    }

    /// The bank charge that verified this expense, back to pending — read
    /// BEFORE the expense loses its USD, which is the only link between them.
    /// See BankChargeInbox.chargeToReopen.
    private func reopenChargeBehind(expenseId: String, newUsdCents: Int?) {
        guard let householdId = attachedHouseholdId,
              let expense = (currentExpenses + viewedExpenses)
                  .map(\.expense).first(where: { $0.id == expenseId }),
              BankChargeInbox.reopensCharge(
                  expenseId: expenseId,
                  previousUsdCents: expense.usdCents, newUsdCents: newUsdCents
              ),
              let usd = expense.usdCents,
              let date = CalendarDate(expense.date),
              let charge = BankChargeInbox.chargeToReopen(bankCharges, usdCents: usd, expenseDate: date)
        else { return }
        firestore.reopenBankCharge(householdId: householdId, chargeId: charge.id)
    }

    func deleteExpense(id: String) {
        guard let householdId = attachedHouseholdId else { return }
        // The bank charge that verified it goes back to pending, as when the
        // verification is cleared (2026-12-10 review, IOS-IMP-4). Which
        // expenses that applies to is BankChargeInbox.reopensCharge's call.
        reopenChargeBehind(expenseId: id, newUsdCents: nil)
        // The sums are the server's, so they are asked again once the server
        // has the delete, not only now: a deleted document is in no snapshot,
        // so nothing else ever tells this the write has landed (2026-12-28
        // review, IOS-44).
        firestore.deleteExpense(householdId: householdId, expenseId: id) { [weak self] in
            self?.loadPastTotals(refreshAll: true)
            self?.loadMonthTotal()
        }
        loadPastTotals(refreshAll: true)  // the expense may belong to a past period
    }

    // MARK: Settings actions

    func setLanguage(_ language: String) {
        guard let uid else { return }
        userProfile?.language = language
        write { try await self.firestore.updateUser(uid: uid, fields: ["language": language]) }
        let l10n = self.l10n
        Task { await ReminderService.languageChanged(l10n: l10n) }
    }

    /// Renames the household, trimming and capping to the 60 characters the
    /// rules accept. Applied optimistically; the listener confirms.
    func setHouseholdName(_ name: String) {
        guard let householdId = attachedHouseholdId else { return }
        let trimmed = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(60))
        guard !trimmed.isEmpty, trimmed != household?.name else { return }
        household?.name = trimmed
        write { try await self.firestore.updateHouseholdName(householdId: householdId, name: trimmed) }
    }

    /// Turns the carry-the-leftover policy on or off for future periods.
    func setRollover(_ enabled: Bool) {
        guard let householdId = attachedHouseholdId else { return }
        household?.defaultBudget.rollover = enabled
        write { try await self.firestore.updateRollover(householdId: householdId, enabled: enabled) }
    }

    func setDefaultBudget(amountCents: Int? = nil, period: PeriodType? = nil) {
        guard let household, let householdId = attachedHouseholdId else { return }
        var budget = household.defaultBudget
        if let amountCents { budget.amountCents = amountCents }
        if let period { budget.period = period }
        write { try await self.firestore.updateDefaultBudget(householdId: householdId, budget: budget) }
    }

    func adjustCurrentPeriodBudget(amountCents: Int) {
        guard let current = currentPeriod, let householdId = attachedHouseholdId, amountCents > 0 else { return }
        write {
            try await self.firestore.updatePeriodBudget(
                householdId: householdId,
                startDate: current.startDate,
                amountCents: amountCents
            )
        }
    }

    // MARK: Category actions

    /// Renaming ALWAYS stores a literal `name` and drops the i18n `key`
    /// (shared/schema.md contract) — renaming back does not restore the key.
    func renameCategory(id: String, name: String) {
        guard let householdId = attachedHouseholdId,
              var category = household?.categories[id]
        else { return }
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        category.key = nil
        category.name = trimmed
        household?.categories[id] = category  // optimistic; listener confirms
        let data = category.firestoreData
        write { try await self.firestore.setCategory(householdId: householdId, id: id, data: data) }
    }

    /// `materialIcon` is the Material Symbols name (schema stores material
    /// names; iOS maps them to SF Symbols for display).
    func addCategory(name: String, colorHex: String, materialIcon: String) {
        guard let householdId = attachedHouseholdId, let household else { return }
        guard household.categories.count < SeedCategories.maxCategories else { return }
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let id = "c" + UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased().prefix(12)
        let sortOrder = (household.categories.values.map(\.sortOrder).max() ?? -1) + 1
        let category = Category(key: nil, name: trimmed, icon: materialIcon, color: colorHex, sortOrder: sortOrder)
        self.household?.categories[id] = category
        let data = category.firestoreData
        write { try await self.firestore.setCategory(householdId: householdId, id: id, data: data) }
    }

    /// Flips whether a category eats into the period budget.
    func setCategoryCountsToBudget(id: String, counts: Bool) {
        guard let householdId = attachedHouseholdId,
              var category = household?.categories[id]
        else { return }
        category.countsToBudget = counts ? nil : false
        household?.categories[id] = category  // optimistic; listener confirms
        let data = category.firestoreData
        write { try await self.firestore.setCategory(householdId: householdId, id: id, data: data) }
        publishWidgetSnapshot()  // the remaining figure just changed
    }

    /// Archive instead of delete: the entry stays, so its expenses keep their
    /// name, and nothing new can go in (the rules refuse it). The last ACTIVE
    /// one stays — with none, no expense could be added at all.
    func archiveCategory(id: String) {
        guard let householdId = attachedHouseholdId,
              var category = household?.categories[id],
              (household?.entryCategories().count ?? 0) > 1
        else { return }
        category.archived = true
        household?.categories[id] = category  // optimistic; listener confirms
        let data = category.firestoreData
        write { try await self.firestore.setCategory(householdId: householdId, id: id, data: data) }
        publishWidgetSnapshot()
    }

    /// Back to active. The entry is written whole, so the flag is simply left
    /// out — absent is what "active" means in the schema.
    func unarchiveCategory(id: String) {
        guard let householdId = attachedHouseholdId,
              var category = household?.categories[id]
        else { return }
        category.archived = nil
        household?.categories[id] = category
        let data = category.firestoreData
        write { try await self.firestore.setCategory(householdId: householdId, id: id, data: data) }
        publishWidgetSnapshot()
    }

    /// The permanent one, offered only from the archived list. Existing
    /// expenses keep their categoryId and fall back to the gray "Otros"
    /// placeholder (Category.missing) — which is why archiving is the default.
    func deleteCategory(id: String) {
        guard let householdId = attachedHouseholdId,
              (household?.categories.count ?? 0) > 1  // rules require >= 1
        else { return }
        household?.categories.removeValue(forKey: id)
        write { try await self.firestore.deleteCategory(householdId: householdId, id: id) }
    }

    /// List reorder: rewrites sortOrder to the new visual index. The offsets
    /// are the ACTIVE list's — the one the manager lets you drag — so the
    /// reorder is worked out on that list, not on all of them.
    func moveCategories(fromOffsets: IndexSet, toOffset: Int) {
        guard let householdId = attachedHouseholdId, let household else { return }
        var ordered = household.entryCategories()
        ordered.move(fromOffsets: fromOffsets, toOffset: toOffset)
        var orders: [String: Int] = [:]
        for (index, entry) in ordered.enumerated() where entry.category.sortOrder != index {
            orders[entry.id] = index
            self.household?.categories[entry.id]?.sortOrder = index
        }
        guard !orders.isEmpty else { return }
        write { try await self.firestore.updateCategorySortOrders(householdId: householdId, orders: orders) }
    }

    // MARK: Widget snapshot

    private var lastPublishedSnapshot: WidgetBridge.Snapshot?
    private var lastPublishedArchivedIds: [String] = []

    /// Publishes the budget snapshot the widget renders. Called whenever
    /// period/expense state changes; skips the write when nothing visible
    /// changed (listeners fire often).
    func publishWidgetSnapshot() {
        guard phase == .ready, let period = currentPeriod, let household else { return }
        // Not before this period's expenses are in: "remaining" worked out
        // from an empty or a previous period's ledger is a wrong figure on the
        // home screen, and the listener publishes as soon as it answers.
        guard currentExpensesLoaded else { return }
        let snapshot = WidgetBridge.Snapshot(
            remainingCents: currentRemainingCents,
            budgetCents: period.amountCents,
            state: currentBudgetState.rawValue,
            periodEndDate: period.endDate,
            currency: household.currency,
            timezone: household.timezone,
            updatedAtEpoch: Int(Date().timeIntervalSince1970)
        )
        // The watch also learns which categories are archived: it carries its
        // own list (the seed categories) and would go on offering one the
        // household archived, which the rules then refuse.
        // Deleted counts too: the watch's list is the seed categories, so one
        // the household deleted was still offered, and the rules accepted the
        // write into a category that no longer exists — it landed as "Otros"
        // (2026-12-10 review, IOS-IMP-6).
        let deletedSeedIds = SeedCategories.all.map(\.id).filter { household.categories[$0] == nil }
        let archivedIds = Array(Set(
            household.categories.filter { $0.value.isArchived }.map(\.key) + deletedSeedIds
        )).sorted()
        if var last = lastPublishedSnapshot {
            last.updatedAtEpoch = snapshot.updatedAtEpoch
            if last == snapshot && archivedIds == lastPublishedArchivedIds { return }
        }
        lastPublishedSnapshot = snapshot
        lastPublishedArchivedIds = archivedIds
        WidgetBridge.publish(snapshot)
        WatchSyncService.shared.updateBudgetContext(
            remainingCents: snapshot.remainingCents,
            budgetCents: snapshot.budgetCents,
            state: snapshot.state,
            currency: snapshot.currency,
            archivedCategoryIds: archivedIds
        )
    }
}
