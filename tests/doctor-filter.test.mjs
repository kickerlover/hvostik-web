import test from 'node:test';
import assert from 'node:assert/strict';
import {doctorView,safeLines} from '../public/doctor-data.js';
import {reviewReportLines} from '../public/scan-privacy.js';

test('Для показа отложены отдельные строки цены, входа и значения под заголовком',()=>{
  const marked=['Данные до встречи','Оплата','65432,10','из расчёта 12','Назначения: пример',
    'Ключ восстановления','Синтетическое значение','Заключение: без изменений','Подпись','Отложить строку'];
  assert.equal(safeLines(marked.join('\n')),'Данные до встречи\nНазначения: пример\nЗаключение: без изменений');
  assert.equal(safeLines('Контроль 15.04.2026 · 4,75 кг'),'Контроль 15.04.2026 · 4,75 кг');
});
test('Коды из двух и четырёх групп исключены из документов и отчётов',()=>{
  // Образцы одной формы без соответствующей учётной записи.
  const part='Z9'.repeat(2)+'Q',short=[part,part].join('-'),long=short+'-'+short;
  for (const token of [short,long,short.toLowerCase(),long.replaceAll('-',''),short.replaceAll('-',''),long.replaceAll('-',' ')]) {
    const row='Пример '+token;
    assert.equal(safeLines(row),'');
    assert.deepEqual(reviewReportLines(row).lines,[]);
  }
  assert.equal(safeLines('Серия D-0000 от 15.04.2026'),'Серия D-0000 от 15.04.2026');
});
test('Период для вопросов из общих визитов и наблюдений. Личные вопросы по выбору',()=>{
  const db={pets:[{name:'Лиса',id:'one'},{name:'Лиса',id:'two'}],weights:[],records:[]};
  const from='2026-03-01',to='2026-03-31';
  for (const [pet,date,l] of [['one','2026-02-28','раньше'],['one',from,'первый'],
    ['one',to,'второй'],['one','2026-04-01','позже'],['two',to,'посторонний']]) {
    db.records.push({type:'visit',id:'visit'+l,pet,date,title:l,ext:{visitQuestions:['Вопрос '+l]}});
    db.records.push({type:'observation',id:'note'+l,pet,date,note:l,ext:{observed:'08:15'}});
  }
  const state={from,to,sections:['questions','observations'],pdf:true,questions:[{id:'one',text:'Личный вопрос'}]};
  const result=doctorView(db,'one',state,'2026-04-02');
  assert.deepEqual(result.sections.map(s=>s.id),['observations','questions']);
  for (const section of result.sections) {
    assert.equal(section.rows.length,2);
    assert.match(section.rows.join(' '),/первый/);
    assert.match(section.rows.join(' '),/второй/);
  }
  assert.doesNotMatch(JSON.stringify(result),/раньше|позже|посторонний|Личный/);
});
