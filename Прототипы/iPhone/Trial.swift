import Foundation
import SwiftUI
import UserNotifications
import WidgetKit

struct TaskRow: Identifiable {
    let id: String
    let pet: String
    let title: String
    var date: Date
    var note = ""
}

struct Change: Identifiable {
    let id = UUID()
    let row: String
    let text: String
    let photo: Bool
}

@MainActor
final class Trial: ObservableObject {
    @Published var online = true { didSet { invalidate() } }
    @Published var detailed = false { didSet { refresh() } }
    @Published var pet = "" { didSet { refresh() } }
    @Published var local = false { didSet { replan() } }
    @Published var permit = false { didSet { replan() } }
    @Published private(set) var joined = false
    @Published private(set) var revoked = false
    @Published private(set) var queue = [Change]()
    @Published private(set) var applied = Set<UUID>()
    @Published private(set) var opened: TaskRow?
    @Published private(set) var pending: UNNotificationRequest?
    @Published private(set) var message = "Вход в пробный журнал ещё не подтверждён"
    @Published private(set) var rows = [TaskRow]()
    @Published private(set) var photo = false
    @Published private(set) var stopped = false

    private var source = [TaskRow]()
    private var sourcePhoto = false
    private var checked: Date?
    private var serial = 0

    init() {
        let calendar = Calendar.current
        let now = Date()
        let today = calendar.startOfDay(for: now)
        for i in 0..<18 {
            source.append(TaskRow(id: "care-\(i)", pet: i.isMultiple(of: 2) ? "one" : "two",
                                  title: "Уход", date: calendar.date(byAdding: .day, value: i - 40, to: today) ?? now))
        }
        let tomorrow = calendar.date(byAdding: .day, value: 1, to: today) ?? now
        let morning = calendar.date(bySettingHour: 9, minute: 0, second: 0, of: tomorrow) ?? tomorrow
        source.append(TaskRow(id: "visit", pet: "one", title: "Осмотр",
                              date: calendar.date(byAdding: .day, value: 2, to: today) ?? now))
        source.append(TaskRow(id: "course", pet: "two", title: "Утренний приём", date: morning))
        invalidate()
    }

    var nearest: TaskRow? {
        rows.filter { ($0.id == "visit" || ($0.id == "course" && !stopped)) &&
            (pet.isEmpty || $0.pet == pet) }.min { $0.date < $1.date }
    }

    func edit(picture: Bool) {
        guard joined, !revoked else { return }
        serial += 1
        let change = Change(row: "care-0", text: "Уточнение \(serial)", photo: picture)
        queue.append(change)
        if picture { photo = true }
        else if let i = rows.firstIndex(where: { $0.id == change.row }) { rows[i].note = change.text }
        message = "Правка сохранена в очереди до конца этой пробы"
    }

    @discardableResult
    func sync(lost: Bool = false) -> Bool {
        guard online, !revoked else {
            invalidate()
            message = revoked ? "Доступ отозван" : "Проверка возможна только при связи"
            return false
        }
        for change in queue where applied.insert(change.id).inserted {
            if change.photo { sourcePhoto = true }
            else if let i = source.firstIndex(where: { $0.id == change.row }) { source[i].note = change.text }
        }
        if lost {
            invalidate()
            message = "Ответ потерян. Очередь ждёт подтверждения"
            return false
        }
        queue.removeAll()
        joined = true
        photo = sourcePhoto
        rows = source
        checked = Date()
        refresh()
        replan()
        message = "Пробный журнал сверился"
        return true
    }

    func openNext() {
        guard sync() else { return }
        opened = nearest
        if opened == nil { message = "Ближайших дел нет" }
    }

    func changeHour() {
        guard let i = source.firstIndex(where: { $0.id == "course" }), !stopped else { return }
        let date = source[i].date
        source[i].date = Calendar.current.date(bySettingHour: 11, minute: 0, second: 0, of: date) ?? date
        if online { sync() } else { message = "Другой телефон изменил время. Вернитесь в сеть и сверьтесь" }
    }

    func finish() {
        guard online, !revoked else { return }
        stopped = true
        sync()
    }

    func revoke() {
        revoked = true
        joined = false
        rows = []
        queue = []
        photo = false
        permit = false
        detailed = false
        invalidate()
        message = "Доступ отозван. Виджет и сигналы очищены"
    }

    func invalidate() {
        checked = nil
        refresh()
    }

    func refresh() {
        opened = nil
        var item: Summary?
        if detailed, online, joined, !revoked, let checked, let task = nearest {
            item = Summary(title: "Тоша · \(task.title)",
                           when: task.date.formatted(date: .abbreviated, time: task.id == "course" ? .shortened : .omitted),
                           checked: checked, zone: TimeZone.current.identifier)
        }
        Summary.write(item)
        WidgetCenter.shared.reloadTimelines(ofKind: Summary.widget)
    }

    // Only build a request in memory. Never request authorisation, register or deliver it.
    private func replan() {
        pending = nil
        guard permit, local, joined, !revoked, !stopped,
              let course = rows.first(where: { $0.id == "course" }), course.date > Date() else { return }
        let content = UNMutableNotificationContent()
        content.title = "Хвостик"
        content.body = "Откройте журнал"
        var parts = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: course.date)
        parts.timeZone = TimeZone.current
        let trigger = UNCalendarNotificationTrigger(dateMatching: parts, repeats: false)
        pending = UNNotificationRequest(identifier: "trial.course.1", content: content, trigger: trigger)
    }
}
