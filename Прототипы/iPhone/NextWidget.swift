import SwiftUI
import WidgetKit

struct Snapshot: TimelineEntry {
    let date: Date
    let value: Summary?
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> Snapshot { Snapshot(date: Date(), value: nil) }

    func getSnapshot(in context: Context, completion: @escaping (Snapshot) -> Void) {
        completion(placeholder(in: context))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<Snapshot>) -> Void) {
        let value = Summary.read()
        var entries = [Snapshot(date: Date(), value: value)]
        // A neutral entry at expiry avoids requesting a network refresh from WidgetKit.
        if let value { entries.append(Snapshot(date: value.expiry, value: nil)) }
        completion(Timeline(entries: entries, policy: .never))
    }
}

struct Face: View {
    let entry: Snapshot
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let value = entry.value, value.fresh {
                Text(value.title).font(.headline).lineLimit(2)
                Text(value.when).font(.subheadline)
                Text("Обновлено \(value.checked.formatted(date: .omitted, time: .shortened))")
                    .font(.caption2)
            } else {
                Label("Откройте Хвостик", systemImage: "pawprint.fill").font(.headline)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .foregroundStyle(Color(red: 0.12, green: 0.24, blue: 0.18))
        .containerBackground(for: .widget) { Color(red: 0.84, green: 0.95, blue: 0.36) }
        .privacySensitive()
        .widgetURL(URL(string: "hvostik-trial://next"))
    }
}

@main
struct NextWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: Summary.widget, provider: Provider()) { entry in Face(entry: entry) }
            .configurationDisplayName("Хвостик · проба")
            .description("Ближайшее дело из вымышленного журнала.")
            .supportedFamilies([.systemSmall, .systemMedium])
    }
}
