import SwiftUI
import UIKit
import UserNotifications

@main
@MainActor
struct HvostikTrialApp: App {
    @StateObject private var trial = Trial()

    var body: some Scene {
        WindowGroup {
            TrialScreen(trial: trial)
                .environment(\.locale, Locale(identifier: "ru_RU"))
                .onOpenURL { url in
                    guard url.absoluteString == "hvostik-trial://next" else { return }
                    trial.openNext()
                }
        }
    }
}

struct TrialScreen: View {
    @ObservedObject var trial: Trial
    @Environment(\.scenePhase) private var phase

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Text("Вымышленный журнал на время пробы. Без связи с сервером и отправки уведомлений.")
                    Toggle("Имитировать связь", isOn: $trial.online)
                    Button(trial.joined ? "Сверить и повторить очередь" : "Открыть журнал") { trial.sync() }
                        .disabled(trial.revoked)
                    Text(trial.message).font(.callout).accessibilityLabel("Состояние. \(trial.message)")
                    if let task = trial.opened {
                        VStack(alignment: .leading) {
                            Text(task.pet == "one" ? "Тоша · собака" : "Тоша · кот").font(.title2.bold())
                            Text(task.title)
                            Text(task.date.formatted(date: .abbreviated, time: task.id == "course" ? .shortened : .omitted))
                        }
                    }
                }
                if trial.joined {
                    Section("Обмен") {
                        LabeledContent("Записей", value: String(trial.rows.count))
                        LabeledContent("В очереди", value: String(trial.queue.count))
                        LabeledContent("Применено один раз", value: String(trial.applied.count))
                        if let first = trial.rows.first, !first.note.isEmpty { Text(first.note) }
                        if trial.photo, let path = Bundle.main.path(forResource: "rex", ofType: "jpg"),
                           let image = UIImage(contentsOfFile: path) {
                            Image(uiImage: image).resizable().scaledToFit().clipShape(RoundedRectangle(cornerRadius: 16))
                                .accessibilityLabel("Фото собаки Тоши")
                        }
                        Button("Исправить запись") { trial.edit(picture: false) }
                        Button("Выбрать пробное фото") { trial.edit(picture: true) }
                        Button("Имитировать потерю ответа") { trial.sync(lost: true) }.disabled(!trial.online)
                    }
                    Section("Ближайшее дело") {
                        Picker("Для кого", selection: $trial.pet) {
                            Text("Вся семья").tag("")
                            Text("Тоша · собака").tag("one")
                            Text("Тоша · кот").tag("two")
                        }
                        Toggle("Подробности на виджете", isOn: $trial.detailed)
                        if Summary.store == nil {
                            Text("Общий контейнер недоступен. Виджет покажет только приглашение открыть приложение.")
                        }
                        Button("Проверить и открыть") { trial.openNext() }
                        Text("Сводка действует до 15 минут и только сегодня. Время обновления на экране определяет система.").font(.footnote)
                    }
                    Section("Проба напоминания") {
                        Picker("Отправитель", selection: $trial.local) {
                            Text("Сервер").tag(false)
                            Text("Телефон").tag(true)
                        }
                        Toggle("Разрешение в пробе", isOn: $trial.permit)
                        if let date = (trial.pending?.trigger as? UNCalendarNotificationTrigger)?.nextTriggerDate() {
                            Text("На телефоне · \(date.formatted(date: .abbreviated, time: .shortened))")
                        } else { Text("Локальная очередь пуста") }
                        Button("Перенести приём на 11 ч") { trial.changeHour() }.disabled(trial.stopped)
                        Button("Завершить курс") { trial.finish() }.disabled(!trial.online || trial.stopped)
                    }
                    Section {
                        Button("Отозвать пробный доступ", role: .destructive) { trial.revoke() }
                    }
                }
            }
            .navigationTitle("Хвостик")
            .onChange(of: phase) { _, value in
                if value == .active && trial.opened == nil { trial.refresh() }
            }
        }
        .tint(Color(red: 0.18, green: 0.44, blue: 0.31))
    }
}
