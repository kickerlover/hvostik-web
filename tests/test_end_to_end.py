"""Сквозные маршруты из ТЗ. Стенд с искусственными часами и журналами."""
import datetime
import unittest
from local_browser import SNAP, run, go, data, queue, journal, add_weight, take, sync_pair
from test_calendar import fake_time
from test_reliability import snapshot


class Acceptance(unittest.TestCase):
    def test_r01_example_to_weekly_done_and_tomorrow(self):
        for action, expected in [('done','2027-01-05'),('snooze','2026-12-30')]:
            with self.subTest(action=action), run() as (b,s):
                p=s.visit(b,'A',init=fake_time('2026-12-29T11:00:00'),offline=True)
                p.click('[data-act=demo]')
                p.wait_for_selector('.pcard:nth-child(3)')
                example=data(p)
                p.click('.add-more')
                p.fill('#pf-name','Рута')
                p.click('#pet-form button[type=submit]')
                p.wait_for_selector('.pv-hero')
                p.click('.fab')
                p.click('[data-act=sheet-type][data-v=groom]')
                p.fill('#f-title','Недельный уход')
                p.fill('#f-date','2026-12-22')
                p.click('[data-act=sheet-rep][data-v=custom]')
                p.click('[data-act=sheet-unit][data-v=d]')
                p.fill('#f-rep-n','7')
                p.click('#add-form button[type=submit]')
                p.wait_for_selector('#add-form',state='detached')
                go(p)
                def due():
                    return p.evaluate("""async k=>{
                    const {iso,upcomingAt}=await import('/calendar.js');
                    const now=new Date(); now.setHours(12,0,0,0);
                    return upcomingAt(JSON.parse(localStorage[k]).db,now).map(x=>iso(x.next));
                    }""",SNAP)
                self.assertEqual(due(),['2026-12-29'])
                p.click('[data-act='+action+']')
                p.reload()
                p.wait_for_selector('.pcard')
                self.assertEqual(due(),[expected])
                s.exchange(p,'A')
                p.reload()
                s.exchange(p,'A')
                actual=data(p)
                self.assertFalse(actual['demo'])
                self.assertEqual(due(),[expected])
                self.assertEqual(sorted(x['date'] for x in actual['records']),
                                 ['2026-12-22','2026-12-29'] if action=='done' else ['2026-12-22'])
                self.assertEqual(len(actual['pets']),1)
                self.assertFalse(actual['pets'][0].get('photo'))
                self.assertTrue(all(x['pet']==actual['pets'][0]['id'] for x in actual['records']))
                self.assertEqual(queue(p),[])
                self.assertEqual(len(s.items()),1+len(actual['records']))
                self.assertTrue({x['id'] for x in s.items()}.isdisjoint(
                    x['id'] for key in ['pets','records','weights'] for x in example[key]))
                self.assertFalse(s.errors,s.errors)

    def test_h507_date_and_price_both_orders(self):
        from test_edit_events import seed,offset,hist,save,deadlines
        from test_backup import download
        for reverse in [False,True]:
            with self.subTest(reverse=reverse), run() as (b,s):
                d=seed()
                d['records'][0].update(cost=100,by='Первый автор')
                a,q=s.family(b,d)
                profiles=[(a,'A'),(q,'B')]
                for p,tag in profiles:
                    s.online(p,tag,False)
                    hist(p)
                    p.click('[data-act=edit-entry][data-id=nails]')
                    if p==a:
                        p.fill('#f-cost','321,05')
                        save(p)
                    else:
                        p.fill('#f-date',offset(-6))
                        save(p,True)
                if reverse:
                    profiles.reverse()
                for p,tag in profiles:
                    s.exchange(p,tag,True)
                p=profiles[-1][0]
                p.wait_for_selector('[data-act=review-local]')
                self.assertIn('321',p.inner_text('.review'))
                self.assertIn(offset(-6),p.inner_text('.review'))
                p.click('[data-act=review-local]' if reverse else '[data-act=review-remote]')
                sync_pair(s,a,q)
                a.reload()
                q.reload()
                sync_pair(s,a,q)
                self.assertEqual(snapshot(a),snapshot(q))
                self.assertEqual(deadlines(a),[["Стрижка когтей",1,"nails"]])
                for p,tag in profiles:
                    self.assertEqual(queue(p),[])
                    self.assertEqual(len(data(p)['records']),1)
                    row=data(p)['records'][0]
                    self.assertEqual((row['id'],row['cost'],row['date'],row['by']),('nails',321.05,offset(-6),'Первый автор'))
                    total=p.evaluate("""async k=>{const f=await import('/finance-data.js');
                      const r=f.summary(f.charges(JSON.parse(localStorage[k]).db,'2099-01-01'));
                      return [r.rows.length,r.cents,r.issues.length]}""",SNAP)
                    self.assertEqual(total,[1,32105,0])
                go(a,'settings')
                saved=download(a)
                self.assertEqual(saved['records'],data(a)['records'])

    def test_h703_offline_changes_visible_boundary_and_undo(self):
        from test_edit_events import offset
        d=journal(offset())
        d['pets'] += [dict(id='same',name='Лиса',kind='cat'),dict(id='third',name='Крот',kind='cat')]
        d['records'].append(dict(id='weekly',pet='same',type='groom',title='Уход',date=offset(-7),repDays=7))
        with run() as (b,s):
            a,q=s.family(b,d)
            s.online(q,'B',False)
            go(q,'pet/one')
            add_weight(q,'8,30')
            go(q,'pet/same')
            q.click('[data-act=snooze]')
            self.assertEqual(len(queue(q)),2)
            s.drop.add('B')
            s.online(q,'B')
            q.wait_for_timeout(450)
            q.reload()
            sync_pair(s,a,q)
            go(a,'family')
            a.click('[data-act=activity]')
            a.wait_for_selector('.change-line')
            self.assertEqual(a.locator('.change-line').count(),2)
            self.assertIn('Перенесено',a.inner_text('#sheet'))
            self.assertIn('Вес',a.inner_text('#sheet'))
            for pet in ['one','same']:
                self.assertEqual(a.locator('.change-line [data-pet='+pet+']').count(),1)
            go(q,'pet/one')
            s.online(q,'B',False)
            take(q)
            take(q)
            q.click('[data-act=untake]')
            s.exchange(q,'B')
            before=snapshot(q)
            a.click('[data-act=read-feed]')
            a.wait_for_selector('#sheet .sheet',state='detached')
            s.exchange(a,'A')
            self.assertEqual(a.evaluate('k=>JSON.parse(localStorage[k]).meta.family.unread',SNAP),3)
            self.assertEqual(snapshot(a),before)
            go(a,'pet/one')
            a.click('[data-act=activity]')
            a.wait_for_selector('.change-line')
            self.assertEqual(a.locator('.change-line').count(),4)
            self.assertEqual(a.inner_text('#sheet').count('Приём отмечен'),2)
            self.assertIn('Отменено',a.inner_text('#sheet'))
            self.assertFalse(a.locator('.change-line [data-pet=same]').count())
            self.assertEqual(next(r for r in data(a)['records'] if r['type']=='course')['marks'][offset()],1)
            a.reload()
            go(a,'pet/one')
            s.online(a,'A',False)
            a.click('[data-act=activity]')
            a.wait_for_selector('.change-line')
            self.assertEqual(a.locator('.change-line').count(),4)
            self.assertIn('Данные на',a.inner_text('#sheet'))
            self.assertEqual(snapshot(a),before)
            self.assertFalse(s.errors,s.errors)

    def test_h514_reschedule_twice_undo_next_instance_and_receipts(self):
        from test_edit_events import seed,hist
        d=seed()
        d['records'][0]['date']='2026-12-22'
        with run() as (b,s):
            a,q=s.family(b,d)
            for p in (a,q):
                p.add_init_script(fake_time('2026-12-29T11:00:00'))
                p.reload()
            s.online(a,'A',False)
            a.click('[data-act=snooze]')
            self.assertEqual(data(a)['records'][0]['snooze'],'2026-12-30')
            for p in (a,q):
                p.evaluate("jump('2026-12-30T12:00:00')")
                p.reload()
            a.click('[data-act=snooze]')
            sync_pair(s,a,q)
            for p in (a,q):
                hist(p)
                p.click('.moves summary')
                self.assertEqual(len(data(p)['records']),1)
                self.assertIn('Переносы · 2',p.inner_text('.moves'))
                self.assertIn('29 декабря',p.inner_text('.moves'))
                self.assertIn('31 декабря',p.inner_text('.moves'))
            s.online(a,'A',False)
            a.click('.history-tools [data-act=undo-entry]')
            s.drop.add('A')
            s.online(a,'A')
            a.wait_for_timeout(480)
            a.reload()
            sync_pair(s,a,q)
            self.assertEqual(snapshot(a),snapshot(q))
            for p in (a,q):
                r=data(p)['records'][0]
                self.assertEqual((r['snooze'],len(r['ext']['moves'])),('2026-12-30',2))
                self.assertEqual([bool(x.get('cancelledAt')) for x in r['ext']['moves']],[False,True])
                self.assertEqual(queue(p),[])
            go(q)
            q.click('[data-act=done]')
            q.wait_for_selector('#toast button')
            sync_pair(s,a,q)
            self.assertEqual(snapshot(a),snapshot(q))
            done=next(x for x in data(a)['records'] if x.get('sourceId')=='nails')
            self.assertFalse(done.get('ext',{}).get('moves'))
            self.assertFalse(done.get('snooze'))

    def test_h505_late_photo_and_cancel_preserve_identity(self):
        from test_archive import seed,fake_image
        with run() as (b,s):
            p=s.visit(b,'A',seed(),offline=True)
            go(p,'pet/one/edit')
            image=fake_image(p)
            p.evaluate("""()=>{
              const native=window.Image;
              window.Image=class extends native {
                set src(url){window.finishPhoto=()=>{super.src=url};}
              };
              window.resetPhoto=()=>{window.Image=native;};
            }""")
            p.set_input_files('#photo-file',image)
            p.wait_for_function("() => typeof finishPhoto==='function'")
            p.evaluate("resetPhoto()")
            go(p,'pet/two/edit')
            p.evaluate('finishPhoto()')
            p.wait_for_timeout(180)
            self.assertEqual(p.locator('#crop-view').count(),0)
            self.assertFalse(any(x.get('photo') for x in data(p)['pets']))
            p.set_input_files('#photo-file',image)
            p.wait_for_selector('#crop-view')
            p.click('[data-crop=rotate]')
            p.locator('#crop-view').press('ArrowDown')
            p.keyboard.press('Escape')
            p.wait_for_selector('#crop-view',state='detached')
            p.click('#pet-form [type=submit]')
            p.wait_for_selector('#pet-form',state='detached')
            self.assertFalse(any(x.get('photo') for x in data(p)['pets']))
            self.assertFalse(s.errors,s.errors)
