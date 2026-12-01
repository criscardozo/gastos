import SwiftUI

/// Auth state → onboarding or the main tab bar.
struct RootView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        Group {
            switch model.phase {
            case .loading:
                ZStack {
                    Theme.bg.ignoresSafeArea()
                    ProgressView()
                        .tint(Theme.accent)
                }
            case .signedOut, .onboarding:
                OnboardingView()
            case .ready:
                MainTabView()
                    // Full screen, and deliberately not dismissable: a period
                    // starting is a question, and swiping it away used to
                    // answer it silently with the default budget.
                    .fullScreenCover(isPresented: $model.showNewPeriodSheet) {
                        NewPeriodScreen(manual: model.newPeriodPromptIsManual)
                    }
                    // On MainTabView, NOT on the Group that wraps the switch.
                    //
                    // Attached out there the state flipped correctly and
                    // nothing ever came up: a `.sheet` on a Group whose content
                    // is a switch has no stable host to present from, and it
                    // fails silently rather than complaining. Cost an hour, and
                    // the symptom was an expense filed with no word about it.
                    //
                    // A sheet rather than a cover on purpose: unlike a period
                    // starting, this may be postponed. What it has not filed
                    // stays pending and keeps showing in Historial, so swiping
                    // it away answers nothing.
                    .sheet(isPresented: $model.showRecurringPrompt, onDismiss: {
                        model.recurringPromptDismissed()
                    }) {
                        RecurringPromptSheet(filed: model.recurringFiled)
                    }
                    // onChange, not `.task(id:)`, and keyed on the charges
                    // themselves rather than on "the listeners answered".
                    //
                    // It was `.task(id: model.recurringInputsReady)`, and that
                    // key is a latch: false → true once, never again. So the
                    // rules ran exactly once per cold start, and a charge that
                    // arrived afterwards — which is every charge, because the
                    // bank emails when it feels like it — waited for the next
                    // one. Measured against production: a rule matching its
                    // charge exactly, amount and all, had filed nothing in two
                    // days, and coming back from the background did not help.
                    //
                    // `.task(id:)` cannot be the fix either: it cancels the
                    // running task when its key moves, and filing a charge
                    // moves this key. That is the shape that once filed an
                    // expense correctly and never showed the sheet.
                    // `initial: true` keeps the run on open.
                    .onChange(of: model.recurringTrigger, initial: true) {
                        Task { await model.runRecurringRulesIfNeeded() }
                    }
            }
        }
        .tint(Theme.accent)
        // A refused write is worth interrupting for: the change looks applied
        // in the local cache and is saved nowhere, so a banner that scrolls
        // away would leave the app quietly lying. Not shown when merely
        // offline — Firestore queues those writes instead of failing them. A
        // refused READ gets the same alert with its own words, because an
        // empty list is exactly what a refused listener hands back.
        //
        // Presented by RefusalAlert, not by an `.alert` here: see that file
        // for the measurement. The state is cleared as soon as it is handed
        // over, so the same message twice in a row is still a change.
        .onChange(of: model.writeError) { _, detail in
            guard let detail else { return }
            RefusalAlert.show(
                kind: .write,
                title: model.l10n.t("error.write.title"),
                message: "\(model.l10n.t("error.write.body"))\n\n\(detail)",
                done: model.l10n.t("common.done")
            )
            model.writeError = nil
        }
        .onChange(of: model.readError) { _, detail in
            guard let detail else { return }
            RefusalAlert.show(
                kind: .read,
                title: model.l10n.t("error.read.title"),
                message: "\(model.l10n.t("error.read.body"))\n\n\(detail)",
                done: model.l10n.t("common.done")
            )
            model.readError = nil
        }
        .environment(\.locale, model.l10n.locale)
        // Manual appearance override (Sistema/Claro/Oscuro in Settings).
        .preferredColorScheme(model.appearance.colorScheme)
        .animation(.easeInOut(duration: 0.25), value: model.phase)
    }
}

extension AppModel.AppearanceMode {
    var colorScheme: ColorScheme? {
        switch self {
        case .system: return nil
        case .light: return .light
        case .dark: return .dark
        }
    }
}

/// Resumen / Gastos / Tarjetas / Ajustes.
///
/// Four tabs, each a place you look at. Loading an expense is not one of
/// them (see below), and the screens consulted once a month hang off the
/// tabs instead of taking a slot: Servicios and Períodos anteriores are
/// pushed from the foot of Resumen (since 1/11/2026). The tab that reads
/// "Gastos" is HistoryView, the old Historial.
struct MainTabView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        let l10n = model.l10n
        // No "Nuevo" tab: loading an expense is an action, not a place, so it
        // lives as a button on the two screens you would be looking at when
        // you need it — and reachable from anywhere else through Back Tap, a
        // Shortcut, the Control or the widget.
        TabView(selection: $model.selectedTab) {
            // A stack of its own since 1/11/2026: Períodos anteriores and
            // Servicios are pushed from the foot of Resumen.
            NavigationStack(path: $model.summaryPath) { SummaryView() }
                .tabItem {
                    Label(l10n.t("tab.summary"), systemImage: "chart.pie.fill")
                }
                .tag(AppModel.MainTab.summary)
            HistoryView()
                .tabItem {
                    Label(l10n.t("tab.history"), systemImage: "list.bullet.rectangle.fill")
                }
                .tag(AppModel.MainTab.history)
            // Each sets its own navigation title, so each brings its own stack.
            NavigationStack { CardsView() }
                .tabItem {
                    Label(l10n.t("tab.cards"), systemImage: "creditcard.fill")
                }
                .tag(AppModel.MainTab.cards)
            NavigationStack { SettingsView() }
                .tabItem {
                    Label(l10n.t("tab.settings"), systemImage: "gearshape.fill")
                }
                .tag(AppModel.MainTab.settings)
        }
        // onDismiss: an expense held back during a deferred period brings the
        // start-period question up only once this sheet is gone — asked for
        // while it is still up, on the same host, it may never appear.
        .sheet(isPresented: $model.showQuickEntry, onDismiss: { model.quickEntryClosed() }) {
            QuickEntryView { model.showQuickEntry = false }
        }
    }
}
