import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewReportLines } from '../public/scan-privacy.js';

test('Текст визита отделён от данных владельца, контактов и договора', () => {
  const clean = ['Заключение: без замечаний', 'Назначения: контроль через месяц'];
  const privateRows = ['Владелец: Пример', 'Телефон: 8 (000) 000-00-00',
    'test@example.invalid', 'Почта: тест[собака]пример', 'Адрес: Тестовая улица', 'Номер договора: АБ-00042'];
  assert.deepEqual(reviewReportLines([clean[0], ...privateRows, clean[1]].join('\r\n')),
    { lines: clean, excluded: privateRows });
});

test('Отдельное значение после подписи договора или ФИО не становится частью заключения', () => {
  const result = reviewReportLines('Диагноз\nОсмотр завершён\nДОГОВОР №\n\nТЕСТ/077\nФ. И. О.:\nОбразец\nТел.:\nНазначения: контроль');
  assert.deepEqual(result.lines, ['Диагноз', 'Осмотр завершён', 'Назначения: контроль']);
  assert.deepEqual(result.excluded, ['ДОГОВОР №', 'ТЕСТ/077', 'Ф. И. О.:', 'Образец', 'Тел.:']);
});

test('Смешанная строка остаётся для ручной сверки. Обычные данные не отфильтрованы', () => {
  const scan = reviewReportLines('Протокол исследования антител\nВизит 12.02.2026\nРезультат. Дог. №001\nВес 8,25 кг\nДоговoр N 5468');
  assert.deepEqual(scan.lines, ['Протокол исследования антител', 'Визит 12.02.2026', 'Вес 8,25 кг']);
  assert.deepEqual(scan.excluded, ['Результат. Дог. №001', 'Договoр N 5468']);
});

test('Нет общей памяти у последовательных разборов документа', () => {
  const first = reviewReportLines('Договор №\nМК-000');
  assert.equal(first.lines.length, 0);
  assert.deepEqual(reviewReportLines('Контрольный осмотр'), {lines:['Контрольный осмотр'], excluded:[]});
});

test('У договора и адреса отложены все строки значения до следующего раздела визита', () => {
  for (const header of ['Договор N', 'Договор No.', 'Договор №', 'Договор на услуги N°',
    'Адрес проживания:', 'Фактический адрес регистрации', 'Ф. И. О. владельца:']) {
    const privateRows = [header, 'ТЕСТ-123', 'Строка для сверки'];
    const clinical = ['Заключение: без замечаний', '2. План лечения: осмотр'];
    const raw = [clinical[0], ...privateRows, clinical[1]].join('\r\n\r\n');
    assert.deepEqual(reviewReportLines(raw), { lines: clinical, excluded: privateRows });
  }
});

test('Многострочные значения не забирают соседние медицинские разделы', () => {
  for (const field of ['Клинический диагноз', 'Терапия: осмотр', 'Цель визита: проверка',
    'Вес 8,25 кг', 'Повторный приём 01.01.2027', 'Контрольный осмотр: 01.01.2027',
    'Следующий визит', 'Назначения: второй осмотр']) {
    const rows = ['Договор N', 'КОНТРОЛЬНЫЙ-007', 'Адрес проживания:', 'Контрольная улица', 'Дом-пример'];
    assert.deepEqual(reviewReportLines([...rows, field].join('\n')), { lines: [field], excluded: rows });
  }
});
