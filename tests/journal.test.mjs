import test from 'node:test';
import assert from 'node:assert/strict';
import { actionsFor, completionId, courseAction, courseState, equivalent, reconcile, validEvents } from '../public/journal.js';

const day = '2026-12-29', tomorrow = '2026-12-30';
const course = () => ({ id: 'course', type: 'course', perDay: 3, marks: {} });
let serial = 0;
const take = (c, who = 'А', date = day) => courseAction(c, 'take', date, who, 'take-' + ++serial, 1000 + serial);
const undo = c => courseAction(c, 'undo', day, 'А', 'undo-' + ++serial);
const merge = (a,b,base=course()) => reconcile(base, a,b).value;

test('2 и 1 без сети → 3 действия, семья выбирает 2 либо 3 приёма в обоих порядках подключения', () => {
  const a = course(), b = course();
  take(a); take(a); take(b,'Б');
  for (const [left,right] of [[a,b],[b,a]]) {
    const saved = merge(left, right);
    const review = courseState(saved).reviews[0];
    assert.equal(saved.events.length, 3);
    assert.ok(review);
    assert.equal(take(saved), false);
    for (const [choice,expected] of [['same',2],['different',3]]) {
      const confirmed = structuredClone(saved);
      assert.ok(courseAction(confirmed,choice,day,'А','reply-' + choice,2000,review));
      assert.equal(confirmed.marks[day],expected);
      assert.equal(courseState(confirmed).reviews.length,0);
      assert.equal(merge(confirmed,b).marks[day],expected);
      assert.ok(undo(confirmed));
      assert.equal(confirmed.marks[day],expected-1);
      assert.equal(merge(confirmed, saved).marks[day],expected-1);
    }
  }
});

test('Одновременные разные решения о совпадении приводят к одной повторной сверке', () => {
  const a = course(), b = course();
  take(a); take(b,'Б');
  const shared = merge(a,b);
  const x = structuredClone(shared), y = structuredClone(shared);
  const review = courseState(shared).reviews[0];
  courseAction(x, 'same', day, 'А', 'first', 1800, review);
  courseAction(y, 'different', day, 'Б', 'second', 1900, review);
  const both = merge(x,y,shared);
  assert.equal(courseState(both).reviews.length, 1);
  assert.ok(courseAction(both,'same',day,'А','third',2100,courseState(both).reviews[0]));
  assert.equal(courseState(merge(both,x)).reviews.length, 0);
  assert.equal(both.marks[day],1);
});

test('Отмена учитывается один раз, прежняя отметка и отметка другого дня не исчезают', () => {
  const base = course(); base.marks[day] = 1;
  const a = structuredClone(base), b = structuredClone(base);
  take(a); take(b, 'Б',tomorrow);
  assert.equal(actionsFor(a)[0].id, actionsFor(b)[0].id);
  assert.ok(undo(a));
  const result = merge(a,b,base);
  assert.deepEqual(result.marks,{[day]:1,[tomorrow]:1});
  assert.equal(merge(result,a,base).events.length,4);
  assert.ok(validEvents(result.events));
  assert.equal(validEvents([...result.events, result.events[0]]),false);
  assert.ok(undo(result));
  assert.deepEqual(merge(result,b,base).marks,{[tomorrow]:1});
});

test('Одновременная отмена одной отметки не удаляет новую чужую отметку',()=>{
  const base=course();take(base);
  const a=structuredClone(base),b=structuredClone(base);
  undo(a);undo(b);take(b,'Б');
  assert.equal(merge(a,b,base).marks[day],1);
});

test('Одинаковые Готово сохраняют обе подписи в одном факте',async()=>{
  const id=await completionId('first');
  assert.equal(id,await completionId('first'));
  assert.notEqual(id,await completionId('second'));
  const r=(by,at)=>({id,sourceId:'first',by,created:at,date:day,type:'treatment',
    events:[{kind:'done',id:'done-'+at,by,day,at}]});
  const result=merge(r('А',300),r('Б',200),null);
  assert.equal(result.events.length,2);
  assert.ok(equivalent(result,merge(r('Б',200),r('А',300),null)));
});

test('Раздельные поля объединяются. Конкурирующие правки и удаление требуют решения',()=>{
  const base={name:'А',breed:'кот',ts:20};
  assert.equal(reconcile(base,{...base,name:'Б'},{...base,breed:'кошка'}).value.name,'Б');
  assert.ok(reconcile(base,{...base,name:'Б'},{...base,name:'В'}).conflict);
  assert.ok(reconcile(base,null,{...base,name:'Б'}).conflict);
  assert.deepEqual(reconcile(base,{...base,ts:32},null),{value:null});
});

test('Оба порядка обмена, все варианты сверки до трёх отметок с каждой стороны и повтор старых копий', () => {
  for (let left = 0; left <= 3; left++) for (let right = 0; right <= 3; right++) {
    const base = { ...course(), perDay: 6 };
    const a = structuredClone(base), b = structuredClone(base);
    for (let i = 0; i < left; i++) assert.ok(take(a));
    for (let i = 0; i < right; i++) assert.ok(take(b, 'Б'));
    assert.ok(take(a, 'A', tomorrow));
    const contested = Math.min(left, right);
    for (const [local, family] of [[a, b], [b, a]]) {
      for (let choices = 0; choices < (1 << contested); choices++) {
        const c = structuredClone(merge(local, family, base));
        let expected = Math.max(left, right);
        for (let i = 0; i < contested; i++) {
          const review = courseState(c).reviews[0];
          assert.equal(review.day, day);
          const different = choices & (1 << i);
          if (different) expected++;
          assert.ok(courseAction(c, different ? 'different' : 'same', day, 'А', 'choice-' + i, 900 + i, review));
        }
        assert.equal(courseState(c).reviews.length, 0);
        assert.equal(c.marks[day] ?? 0, expected);
        assert.equal(c.marks[tomorrow], 1);
        assert.equal(c.events.filter(e => e.kind === 'take').length, left + right + 1);
        const replay = structuredClone(merge(merge(c, local, base), family, base));
        assert.deepEqual(replay.marks, c.marks);
        assert.equal(replay.events.length, c.events.length);
        if (expected > 0) {
          const before = structuredClone(replay);
          assert.ok(undo(replay));
          const after = merge(replay, before, base);
          assert.equal(after.marks[day] ?? 0, expected - 1);
          assert.equal(after.marks[tomorrow], 1);
        }
      }
    }
  }
});

