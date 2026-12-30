import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Trial} from '../Прототипы/Телефон/model.mjs';

for (const mode of ['ios','android']) {
  test(mode+' · обновление, возврат, срок показа и очередь из 20 записей',()=>{
    const t=new Trial(+new Date(2026,11,26,12));
    const ids=t.db.records.map(r=>r.id);
    t.online=false;
    t.edit();t.edit(true);t.switch(mode);
    assert.equal(t.install(),false);
    t.online=true;
    assert.ok(t.install());
    assert.equal(t.db.pets[0].photo,'demo-rex');
    assert.equal(t.sync(true),false);
    t.install(); // переоткрытие с прежними кодами операций
    t.sync(true);t.sync();
    assert.equal(t.seen.size,2);
    assert.deepEqual(t.db.records.map(r=>r.id),ids);
    assert.equal(t.widget().neutral,true);
    t.detailed=true;t.pet='two';
    assert.equal(t.widget().pet,'two');
    t.now+=900000;
    assert.equal(t.widget().neutral,true);
    t.pet='one';assert.equal(t.open(),'one');
    t.online=false;assert.equal(t.open(),null);
    t.switch('web');t.online=true;t.sync();
    assert.equal(t.widget().neutral,true);
    assert.deepEqual(t.db.records.map(r=>r.id),ids);
    assert.equal(t.db.records[0].note,'Уточнение 1');
    assert.equal(t.db.pets[0].photo,'demo-rex');
  });

  test(mode+' · задержка отмены без сети, отказ, один отправитель и отзыв',()=>{
    const t=new Trial(+new Date(2026,11,26,12));
    t.switch(mode);t.install();
    t.sender='local';t.replan();
    assert.equal(t.fire(),false);
    t.permission=true;t.replan();
    const at=t.signal.at;
    t.online=false;t.changeCourse();
    assert.equal(t.signal.at,at);
    t.online=true;t.sync();
    assert.equal(t.signal.at-at,7200000);
    t.sender='server';t.replan();t.online=false;
    assert.equal(t.fire(),false);
    t.sender='local';t.replan();assert.ok(t.fire());
    t.online=true;t.sender='server';t.replan();
    assert.equal(t.fire(),false);
    t.online=false;t.changeCourse(true);
    assert.ok(t.signal);t.online=true;t.sync();
    assert.equal(t.signal,null);
    t.detailed=true;t.revoke();
    assert.equal(t.fire(),false);assert.equal(t.install(),false);
    assert.equal(t.widget().neutral,true);
  });
}

import {closestTask,quickSnapshot} from '../public/quick.js';
import {iso} from '../public/calendar.js';
test('Ближайшее дело предлагает сверку двух отметок до показа нового приёма',()=>{
  const now=+new Date(2026,11,30,11),day=iso(new Date(now));
  const c={id:'rx',type:'course',pet:'one',title:'Название курса',date:day,days:2,perDay:1,
    marks:{[day]:1},events:['a','b'].map((id,i)=>({kind:'take',id,day,at:now-5+i,by:id,slot:1}))};
  const db={records:[c],pets:[{id:'one',name:'Рекс'}]};
  const option={db,now,day,valid:true,verifiedAt:now-6000,detailed:true};
  assert.equal(quickSnapshot(option).label,'Рекс · Сверьте отметки курса');
  assert.equal(quickSnapshot({...option,valid:false}).neutral,true);
  assert.equal(quickSnapshot({...option,now:now+900000}).neutral,true);
  c.date='9999-12-31';c.days=1;c.events=[];c.marks={[c.date]:1};
  assert.equal(closestTask(db,'one',c.date),null);
});
