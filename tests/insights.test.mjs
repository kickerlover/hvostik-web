import test from 'node:test';
import assert from 'node:assert/strict';
import {parseQuestion,readScope,query,questionRange,monthStats} from '../public/insight-data.js';
const today='2026-12-30';
const pets=[{name:'Рекс',id:'r'},{name:'Луна',id:'l'}];
const row=(id,type,cost,pet='r',date=today)=>({id,pet,date,type,cost,title:id});
const source=readScope({pets,weights:[],records:[
  row('a','visit',40),row('b','visit',0),row('v','vaccine',60),row('other','visit',200,'l'),
  {...row('paid','expense',10),ext:{care:{category:'Врач',linked:'b'}}},
  {...row('food','expense',50),ext:{care:{category:'Корм'}}},
  row('future','visit',300,'r','2026-12-31')
]},'r',today);
const ask=text=>parseQuestion(text,pets,today);

test('По сумме различаем тип факта, категорию и всю выборку, не удваивая связанный платёж',()=>{
  const cost=text=>{
    const a=ask(text);
    return query(source,a.what,a.type,a.range,a.category)?.money?.cents;
  };
  assert.equal(cost('Сколько потратили на Рекса за квартал?'),16000);
  assert.equal(cost('Сколько потратили на визиты Рекса в этом году?'),5000);
  assert.equal(cost('Сколько стоили прививки Рекса?'),6000);
  assert.equal(cost('Какие расходы на корм у Рекса за декабрь?'),5000);
  assert.equal(ask('Сколько потратили на визиты и прививки у Рекса?').type,'');
  assert.equal(ask('Сколько потратили на корм и лекарства у Рекса?').type,'');
  assert.equal(ask('Когда измеряли вес Рекса?').type,'weight');
  assert.equal(ask('Когда Рекс был у врача?').type,'visit');
  assert.equal(ask('Когда Луна и Рекс ходили к врачу?').pet,'');
  assert.equal(ask('Сколько визитов у другого питомца?').pet,'');
  assert.equal(monthStats(source,'2026-12').money.cents,16000);
  assert.equal(monthStats(source,'2026-12').partial,true);
  assert.equal(monthStats(source,'2026-11').empty,true);
});

test('Для неоднозначного периода требуется уточнение. Для однозначного дня выборка узкая',()=>{
  const period=text=>questionRange(text,today);
  const pair=text=>[period(text)?.from,period(text)?.to];
  for (const q of ['за январь и май','за 2 месяца','вчера или сегодня','за 2024 и 2025','за 5 квартал','15.01.26','29 февраля 2026 года',
    'в прошлом году и на этой неделе','в декабре 2025 и 2026','с 25 декабря по 31 декабря 2026']) assert.equal(period(q),null,q);
  assert.deepEqual(pair('за май?'),['2026-05-01','2026-05-31']);
  assert.deepEqual(pair('в первом квартале 2025 года'),['2025-01-01','2025-03-31']);
  assert.deepEqual(pair('за четвёртый квартал'),['2026-10-01',today]);
  assert.deepEqual(pair('29 февраля 2024 года'),['2024-02-29','2024-02-29']);
  assert.deepEqual(pair('за 18 декабря'),['2026-12-18','2026-12-18']);
  assert.deepEqual(pair('с 21.12.2026'),['2026-12-21',today]);
  assert.deepEqual(pair('с 21.12.2026 до 23.12.2026'),['2026-12-21','2026-12-23']);
  assert.deepEqual(pair('за прошлый месяц'),['2026-11-01','2026-11-30']);
});
