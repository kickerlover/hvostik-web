import {test} from 'node:test';
import assert from 'node:assert/strict';
import {monthEntries} from '../public/month.js';
const at=(r,day,today='2027-01-31')=>monthEntries({pets:[{id:'p'}],records:[{pet:'p',type:'groom',title:'Процедура',id:'r',...r}],weights:[]},'p',day,today).get(day);
test('February limits and forecasts remain separate from actual events',()=>{
  for (const [year,last] of [[2027,'28'],[2028,'29']]) {
    const row={date:year+'-01-31',months:1};
    assert.equal(at(row,year+'-02-'+last)[0].state,'plan');
    assert.equal(at(row,year+'-03-'+last)[0].state,'estimate');
  }
  assert.equal(at({date:'2027-06-15',months:3},'2027-07-15','2027-07-01').length,0);
});
test('explicit day outside season and no old debt at season start',()=>{
  const move={from:'2027-02-28',to:'2027-03-01',choice:'reschedule'};
  const r={date:'2027-01-31',months:1,season:'11-2',snooze:move.to,ext:{moves:[move]}};
  assert.deepEqual(at(r,move.from).map(e=>e.state),['moved']);
  assert.deepEqual(at(r,move.to).map(e=>e.state),['plan']);
  assert.equal(at(r,'2027-11-01','2027-11-01')[0].state,'now');
  move.choice='opening';move.to=r.snooze='2027-11-01';
  assert.equal(at(r,'2027-03-01').length,0);
  assert.equal(at(r,'2027-11-01')[0].state,'plan');
});
