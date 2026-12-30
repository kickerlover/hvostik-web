import {test} from 'node:test';
import assert from 'node:assert/strict';
import {charges,bounds,summary,compare,monthly,parsePrice} from '../public/finance-data.js';

const today='2028-04-04';
const make=(id,cost,extra={})=>({id,cost,type:'visit',pet:'p',date:'2028-03-31',title:id,...extra});
const ex=(id,cost,linked,other={})=>make(id,cost,{type:'expense',ext:{care:{category:'Корм',linked,...other}}});
const db={pets:[{id:'p'},{id:'q'}],records:[
  make('a',450),ex('b',1500,'c'),make('c',0),make('unknown',0),make('free',0,{ext:{knownCost:true}}),
  make('outside',123,{date:'2028-04-01'}),make('other',44,{pet:'q'}),
  make('plan',0,{ext:{planned:true}}),ex('cancel',99,null,{voided:true}),make('future',67,{date:'2029-01-02'})]};
test('money is counted in kopecks, one completed charge, free and legacy zero differ',()=>{
  const graph=charges(db,today);
  const a=summary(graph,{...bounds('quarter','2028-03-31',today),pet:'p'});
  assert.equal(a.cents,195000);
  assert.equal(a.missing,1);
  assert.equal(a.free,1);
  assert.equal(a.rows.length,4);
  assert.equal(a.byCategory.reduce((s,n)=>s+n.cents,0),a.cents);
  assert.equal(summary(graph,{pet:'q'}).cents,4400);
  assert.equal(summary(graph,{category:'Корм'}).cents,150000);
  const before=structuredClone(db);
  before.records[1].ext.care.voided=true;
  const cancelled=summary(charges(before,today),{pet:'p',to:'2028-03-31'});
  assert.equal(cancelled.cents,45000);assert.equal(cancelled.missing,2);
  assert.equal(summary(charges(before,today),{pet:'p',to:'2028-03-31'}).cents,45000);
});
test('date boundaries, leap year, previous period and monthly data',()=>{
  const a=bounds('quarter',today,today);
  assert.deepEqual([a.from,a.to,a.prevFrom,a.prevTo],['2028-04-01',today,'2028-01-01','2028-01-04']);
  const b=bounds('month','2028-02-10',today);
  assert.deepEqual([b.from,b.to,b.prevFrom,b.prevTo],['2028-02-01','2028-02-29','2028-01-01','2028-01-31']);
  assert.equal(compare({cents:300,missing:0},{cents:0,missing:0}).percent,null);
  assert.equal(compare({cents:300,missing:1},{cents:600,missing:0}).percent,null);
  assert.equal(compare({cents:300,missing:0},{cents:600,missing:0}).percent,-50);
  const totals=monthly(charges(db,today),{...bounds('year',today,today),pet:'p'});
  assert.deepEqual(totals.map(a=>a.cents),[0,0,195000,12300]);
  assert.equal(totals[3].to,today);
});
test('one financial source never counted twice and numeric validation',()=>{
  const both=structuredClone(db);
  both.records.push(ex('duplicate',1500,'c'),ex('extra',23,'a'));
  const check=summary(charges(both,today),{pet:'p',to:'2028-03-31'});
  assert.equal(check.cents,195000);assert.equal(check.issues.length,2);
  assert.deepEqual(['0','650,12','1 500,3','3.456','-2','NaN','1e9',''].map(parsePrice),[0,65012,150030,null,null,null,null,null]);
});
