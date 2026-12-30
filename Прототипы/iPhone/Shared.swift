import Foundation

// Only synthetic preview text crosses into the app group. No session or record id.
struct Summary: Codable {
    static let group = "group.local.hvostik.prototype"
    static let widget = "HvostikNext"
    private static let key = "hvostik.trial.next.v1"

    let title: String
    let when: String
    let checked: Date
    let zone: String

    var expiry: Date {
        let calendar = Calendar.current
        let tomorrow = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: checked)) ?? checked
        return min(checked.addingTimeInterval(900), tomorrow)
    }

    var fresh: Bool {
        let now = Date()
        return TimeZone.current.identifier == zone && now >= checked && now < expiry
    }

    static var store: UserDefaults? {
        guard FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) != nil else { return nil }
        return UserDefaults(suiteName: group)
    }

    static func write(_ value: Summary?) {
        guard let value, value.fresh, let data = try? JSONEncoder().encode(value) else {
            store?.removeObject(forKey: key)
            return
        }
        store?.set(data, forKey: key)
    }

    static func read() -> Summary? {
        guard let data = store?.data(forKey: key),
              let value = try? JSONDecoder().decode(Summary.self, from: data), value.fresh else { return nil }
        return value
    }
}
