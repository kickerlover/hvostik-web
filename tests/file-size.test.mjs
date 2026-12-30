import test from 'node:test';
import assert from 'node:assert/strict';
import {checkSize,checkSpace} from '../public/file-store.js';

test('Архив. Ровно 10 МБ на файл, ровно 100 МБ с миниатюрами и нехватка одного байта',()=>{
  assert.doesNotThrow(()=>checkSize(10000000));
  for (const n of [10000001,0,-1,NaN]) assert.throws(()=>checkSize(n));
  assert.doesNotThrow(()=>checkSpace(90000000,10000000));
  assert.throws(()=>checkSpace(90000001,10000000),/100 МБ/);
  assert.doesNotThrow(()=>checkSpace(300,101,101));
  assert.throws(()=>checkSpace(300,101,100),/только текст/);
});
