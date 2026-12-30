import test from 'node:test';
import assert from 'node:assert/strict';
import {fold,measurements,lookupHistory} from '../public/history.js';
test('H5-10 Время и точность расчёта соответствуют только видимым точкам',()=>{
  const points=[{id:'one',date:'2026-12-29',kg:7.15},{id:'two',date:'2026-12-30',kg:7.25}];
  const a=measurements(points.toReversed());
  assert.equal(a.change,0.1);
  assert.equal(a.days,1);
  assert.equal(measurements([...points,{id:'three',kg:7.16,date:'2027-01-08'}]).change,0.01);
  assert.deepEqual(measurements([...points,{id:'later',kg:7.16,date:'2027-01-08'}]).x,[0,0.1,1]);
  const same=Array.from({length:12},(_,i)=>({id:String(i),kg:7,date:'2026-12-30',ts:i+1}));
  assert.equal(measurements([points[0],...same]).change,0);
  assert.equal(measurements(same).days,0);
  assert.equal(new Set(measurements(same).x).size,12);
  assert.deepEqual(measurements([{kg:null}]).values,[]);
});
test('H5-13 Поиск по всем полям в пределах питомца, типа и дат',()=>{
  const r={pet:'one',type:'visit',date:'2026-12-30',meds:'   ТЁПЛАЯ    вода ',excluded:['личная строка']};
  const a=Array.from({length:24},()=>({...r,meds:''})).concat(r,{...r,pet:'two'});
  assert.equal(fold('  СЁМКа  '),'семка');
  assert.deepEqual(lookupHistory(a,'one',{q:'тЕплая вода'}).result,[r]);
  for(const opts of [{q:'личная'},{filter:'course'},{from:'2026-12-31'},{to:'2026-12-29'}])
    assert.equal(lookupHistory(a,'one',opts).result.length,0);
});
