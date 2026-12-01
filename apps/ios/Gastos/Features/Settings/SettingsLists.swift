import SwiftUI

/// A list Settings used to print in full (the Shortcuts log). It only grows and
/// nothing in it is something you change, so Settings shows one row into it
/// and the list lives here, pushed on its stack. The past periods that used to
/// live here too moved to Resumen in 1.15 (PreviousPeriodsView), where a tap
/// opens the period; two lists of the same periods under the same name is what
/// the 2026-12-01 review found.

// MARK: - Payments from Shortcuts (diagnostic)

struct PaymentRunsView: View {
    @Environment(AppModel.self) private var model
    @State private var runs = PaymentRunLog()

    private var l10n: L10n { model.l10n }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                if runs.entries.isEmpty {
                    Card {
                        Text(l10n.t("paymentRuns.empty"))
                            .appFont(13.5)
                            .foregroundStyle(Theme.inkSecondary)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.vertical, 13)
                    }
                }
                // One card per month: the log keeps whole months, and "what
                // came in this month" is the question it is read to answer.
                ForEach(runs.byMonth(), id: \.month) { group in
                    SectionLabel(text: "\(monthTitle(group.month)) · \(group.entries.count)")
                        .padding(.horizontal, 4)
                        .padding(.top, 6)
                    Card {
                        VStack(alignment: .leading, spacing: 0) {
                            ForEach(Array(group.entries.enumerated()), id: \.element.id) { index, run in
                                row(run)
                                if index < group.entries.count - 1 {
                                    Divider().overlay(Theme.separator)
                                }
                            }
                        }
                    }
                }
                Text(l10n.t("paymentRuns.foot"))
                    .appFont(12)
                    .foregroundStyle(Theme.inkTertiary)
                    .padding(.horizontal, 4)
            }
            .padding(.horizontal, 20)
            .padding(.top, 8)
            .padding(.bottom, 24)
        }
        // Re-read on every visit: the actions write from the background while
        // this screen may already exist.
        .onAppear { runs = PaymentRunLog.load(from: .standard) }
        .background(Theme.bg.ignoresSafeArea())
        .navigationTitle(l10n.t("paymentRuns.title"))
        .navigationBarTitleDisplayMode(.inline)
    }

    private func monthTitle(_ month: Date) -> String {
        let text = month.formatted(.dateTime.month(.wide).year().locale(l10n.locale))
        return text.prefix(1).uppercased() + text.dropFirst()
    }

    /// Shows what Shortcuts handed over verbatim, so an empty or odd value is
    /// visible as such rather than formatted into something plausible.
    private func row(_ run: PaymentRunLog.Entry) -> some View {
        let missing = l10n.t("paymentRuns.missing")
        let outcome: String = switch run.outcome {
        case PaymentRunLog.running: l10n.t("paymentRuns.running")
        case "saved": l10n.t("paymentRuns.saved")
        case "savedOffline": l10n.t("paymentRuns.savedOffline")
        case "ignored: money in": l10n.t("paymentRuns.ignoredIncoming")
        case "ignored: not a purchase": l10n.t("paymentRuns.ignoredNotAPurchase")
        default: run.outcome
        }
        return VStack(alignment: .leading, spacing: 3) {
            Text(run.startedAt.formatted(.dateTime.day().month().hour().minute().second().locale(l10n.locale)))
                .appFont(11.5)
                .foregroundStyle(Theme.inkTertiary)
            Text("\(run.amount ?? missing) \(run.currency ?? "") · \(run.merchant ?? missing)")
                .appFont(13.5, .semibold)
                .foregroundStyle(Theme.ink)
            Text(outcome)
                .appFont(12.5)
                .foregroundStyle(Theme.inkSecondary)
                .textSelection(.enabled)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 11)
    }
}
