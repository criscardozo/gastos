import WidgetKit
import SwiftUI

// MARK: - Timeline

struct BudgetEntry: TimelineEntry {
    let date: Date
    let snapshot: BudgetSnapshot?
}

struct BudgetProvider: TimelineProvider {
    func placeholder(in context: Context) -> BudgetEntry {
        BudgetEntry(date: Date(), snapshot: .sample)
    }

    func getSnapshot(in context: Context, completion: @escaping (BudgetEntry) -> Void) {
        let snapshot = BudgetSnapshot.load() ?? (context.isPreview ? .sample : nil)
        completion(BudgetEntry(date: Date(), snapshot: snapshot))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<BudgetEntry>) -> Void) {
        // Data changes arrive via reloadAllTimelines() from the app; the
        // hourly policy just keeps the "days left" line honest overnight.
        let snapshot = BudgetSnapshot.load()
        let now = Date()
        var entries = [BudgetEntry(date: now, snapshot: snapshot)]
        // A second entry at the household's next midnight, so "days left" and
        // the ended state turn over on the minute instead of up to an hour
        // late (2026-12-28 review, IOS-53). Same snapshot: only the day moved.
        if let snapshot, let zone = TimeZone(identifier: snapshot.timezone) {
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = zone
            if let midnight = calendar.nextDate(
                after: now, matching: DateComponents(hour: 0, minute: 0, second: 0),
                matchingPolicy: .nextTime
            ) {
                entries.append(BudgetEntry(date: midnight, snapshot: snapshot))
            }
        }
        let next = Calendar.current.date(byAdding: .hour, value: 1, to: now)
            ?? now.addingTimeInterval(3600)
        completion(Timeline(entries: entries, policy: .after(next)))
    }
}

// MARK: - Widget

struct BudgetWidget: Widget {
    let kind = "GastosBudgetWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: BudgetProvider()) { entry in
            BudgetWidgetView(entry: entry)
        }
        .configurationDisplayName(String(localized: "widget.name"))
        .description(String(localized: "widget.description"))
        .supportedFamilies([.systemSmall, .accessoryCircular, .accessoryRectangular, .accessoryInline])
    }
}

// MARK: - Views

struct BudgetWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: BudgetEntry

    var body: some View {
        Group {
            // A snapshot of a period that already ended is not shown: its
            // figure is last period's, and read on the home screen it looked
            // like this one's until the app was next opened (2026-12-01 review).
            if let snapshot = entry.snapshot, snapshot.daysLeft(now: entry.date) == nil {
                ended
            } else if let snapshot = entry.snapshot {
                switch family {
                case .accessoryCircular:
                    circular(snapshot)
                case .accessoryRectangular:
                    rectangular(snapshot)
                case .accessoryInline:
                    inline(snapshot)
                default:
                    small(snapshot)
                        // Tapping the small widget jumps straight to quick entry.
                        .widgetURL(URL(string: "gastos://nuevo"))
                }
            } else {
                empty
            }
        }
        .containerBackground(for: .widget) { WidgetBackground(state: entry.snapshot?.state) }
    }

    // MARK: Home Screen small

    /// Home Screen small.
    ///
    /// Three bands rather than a stack drifting to the top: the brand pinned to
    /// the top, the figure taking the middle it deserves, the bar and the
    /// countdown along the bottom. The old layout left the bottom third empty
    /// and spent its only splash of colour on a 7pt dot that repeated what the
    /// bar already said — so the dot is gone and the state now tints the card
    /// itself, faintly.
    private func small(_ snapshot: BudgetSnapshot) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
                appMark
                Text(String(localized: "widget.remaining.label").uppercased())
                    .font(.system(size: 10.5, weight: .bold))
                    .kerning(0.7)
                    .foregroundStyle(WidgetTheme.inkTertiary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }

            Spacer(minLength: 2)

            Text(snapshot.formattedRemaining(compact: true))
                .font(.system(size: 30, weight: .bold, design: .rounded))
                .monospacedDigit()
                .foregroundStyle(snapshot.state == "over" ? WidgetTheme.red : WidgetTheme.ink)
                .lineLimit(1)
                .minimumScaleFactor(0.45)

            Spacer(minLength: 6)

            bar(snapshot)
                .padding(.bottom, 7)

            if let days = snapshot.daysLeft() {
                Text(daysText(days))
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(WidgetTheme.inkSecondary)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    /// The app icon, small — the one thing that makes the widget
    /// identifiable at a glance among two dozen others. Clipped to the same
    /// squircle the home screen puts on the icon (~22.4% of the side).
    private var appMark: some View {
        Image("AppMark")
            .resizable()
            .frame(width: 21, height: 21)
            .clipShape(RoundedRectangle(cornerRadius: 21 * 0.224, style: .continuous))
    }

    private func bar(_ snapshot: BudgetSnapshot) -> some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(
                    snapshot.state == "over"
                        ? WidgetTheme.red.opacity(0.2)
                        : WidgetTheme.track
                )
                Capsule()
                    .fill(WidgetTheme.stateColor(snapshot.state))
                    // A sliver even at zero, so the bar never looks broken.
                    .frame(width: max(geo.size.width * snapshot.spentFraction, 8))
            }
        }
        .frame(height: 8)
    }

    // MARK: Lock Screen accessories

    private func circular(_ snapshot: BudgetSnapshot) -> some View {
        Gauge(value: snapshot.spentFraction) {
            Text("$")
        } currentValueLabel: {
            Text(snapshot.shortRemaining)
                .monospacedDigit()
                .minimumScaleFactor(0.5)
        }
        .gaugeStyle(.accessoryCircular)
        .tint(WidgetTheme.stateColor(snapshot.state))
    }

    private func rectangular(_ snapshot: BudgetSnapshot) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(remainingText(snapshot))
                .font(.system(size: 15, weight: .bold, design: .rounded))
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.6)
            ProgressView(value: snapshot.spentFraction)
                .tint(WidgetTheme.stateColor(snapshot.state))
            if let days = snapshot.daysLeft() {
                Text(daysText(days))
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func inline(_ snapshot: BudgetSnapshot) -> some View {
        Text(remainingText(snapshot))
    }

    // MARK: Period ended (the snapshot is last period's)

    private var ended: some View {
        Group {
            switch family {
            case .accessoryCircular:
                Image(systemName: "arrow.up.forward.app")
            case .accessoryInline, .accessoryRectangular:
                Text(String(localized: "widget.ended.title"))
            default:
                VStack(spacing: 5) {
                    Image(systemName: "calendar.badge.checkmark")
                        .font(.system(size: 20, weight: .medium))
                        .foregroundStyle(WidgetTheme.inkTertiary)
                    Text(String(localized: "widget.ended.title"))
                        .font(.system(size: 13, weight: .bold, design: .rounded))
                        .foregroundStyle(WidgetTheme.ink)
                        .multilineTextAlignment(.center)
                    Text(String(localized: "widget.ended.body"))
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(WidgetTheme.inkSecondary)
                        .multilineTextAlignment(.center)
                }
                .widgetURL(URL(string: "gastos://resumen"))
            }
        }
    }

    // MARK: Empty state (no snapshot written yet)

    private var empty: some View {
        Group {
            switch family {
            case .accessoryCircular:
                Image(systemName: "arrow.up.forward.app")
            case .accessoryInline, .accessoryRectangular:
                Text(String(localized: "widget.empty.title"))
            default:
                VStack(spacing: 5) {
                    Image(systemName: "arrow.up.forward.app")
                        .font(.system(size: 20, weight: .medium))
                        .foregroundStyle(WidgetTheme.inkTertiary)
                    Text(String(localized: "widget.empty.title"))
                        .font(.system(size: 13, weight: .bold, design: .rounded))
                        .foregroundStyle(WidgetTheme.ink)
                    Text(String(localized: "widget.empty.body"))
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(WidgetTheme.inkSecondary)
                        .multilineTextAlignment(.center)
                }
            }
        }
    }

    // MARK: Localized fragments (widget locale = system locale)

    /// Lock Screen accessories: the active currency only — there is no room
    /// for a second figure in these families.
    private func remainingText(_ snapshot: BudgetSnapshot) -> String {
        String(
            format: String(localized: "widget.remaining"),
            locale: .autoupdatingCurrent,
            snapshot.formattedRemaining(compact: true)
        )
    }

    private func daysText(_ days: Int) -> String {
        if days == 1 {
            return String(localized: "widget.days.one")
        }
        return String(
            format: String(localized: "widget.days.other"),
            locale: .autoupdatingCurrent,
            days
        )
    }
}
