import {test} from 'node:test';
import assert from 'node:assert/strict';
import {appointmentRows,passportRows,reportRows,scanDay} from '../public/scan-data.js';
import {reviewReportLines} from '../public/scan-privacy.js';

test('Явное начало, кратность и длительность сверяются независимо, двузначный год и неоднозначность остаются пустыми',()=>{
  const [a,b,c,d]=appointmentRows(['Назначения:',
    'Образец А, до 16.03.2026, 2 раза в день, 5 дней',
    'Образец Б, с 16.03.2026, 1 раз в 2 дня',
    'Образец В, с 16.03.2026, 1 раз в день, 5 дней',
    'Образец Г, с 16.03.26, 1 раз в день, 5–7 дней']);
  assert.deepEqual([a.date,a.perDay,a.days],['','2','5']);
  assert.deepEqual([b.date,b.perDay,b.days],['2026-03-16','','']);
  assert.deepEqual([c.date,c.perDay,c.days],['2026-03-16','1','5']);
  assert.deepEqual([d.date,d.perDay,d.days],['','1','']);
  for (const token of ['16.03.26','29.02.2027','15.03.2026 и 18.03.2026']) assert.equal(scanDay(token),'');
  const r=reportRows('Дата визита: 12.02.2026\nДата визита: 14.02.2026\nСледующий визит: 18.02.2026\nСледующий визит: 19.02.2026',{});
  assert.equal(r.visit.date,'');
  assert.equal(r.follow.date,'');
});

test('Заголовок другого питомца останавливает импорт вплоть до своего имени. Подпись и адрес остаются локально',()=>{
  const text='Владелец:\nСтрока владельца\nКличка: Снег\nВакцинации\nПостороннее 11.02.2025\nКличка: Ёж\nВакцинации\nОбразец 15.06.2025; серия 1\nПодпись:\nНижняя строка\nДата: 01.02.2026\nЛичный адрес';
  const page=passportRows(text,'Еж');
  assert.equal(page.rows.length,1);
  assert.equal(page.rows[0].title,'Образец');
  assert.equal(page.rows[0].note,'серия 1');
  assert.ok(page.excluded.includes('Постороннее 11.02.2025'));
  const r=reviewReportLines('Пациент: Снег\nЗаключение: чужое\nПитомец: Ёж\nЗаключение: своё',{petName:'Еж'});
  assert.deepEqual(r.lines,['Заключение: своё']);
});


test('Вариант, граница диапазона, интервал и дата окончания не подставляются как точное назначение',()=>{
  const read=s=>appointmentRows(['Назначения:','Образец, '+s])[0];
  for(const s of ['1 - 2 раза в день','от 1 до 2 раз в сутки','2 или 3 раза в день','не более 2 раз в день',
      'до 2 раз в день','1/ 2 раза в сутки','1, 2 раза в день','1,5 раза в день','дважды или 3 раза в день'])
    assert.equal(read(s).perDay,'',s);
  for(const s of ['до 4 дней','не более 5 дней','3 – 5 дней','1 раз в 3 дня','каждые 2 дня','через 2 дня','3 или 4 дня','от 3 до 5 дней'])
    assert.equal(read(s).days,'',s);
  for(const s of ['с 1 раза, до 16.03.2026','с 3 дня, конец 16.03.2026','отмена 16.03.2026'])
    assert.equal(read(s).date,'',s);
  const exact=read('начало курса: 12.02.2026, 2 раза в день, 5 дней');
  assert.deepEqual([exact.date,exact.perDay,exact.days],['2026-02-12','2','5']);
});
