"""Время приёма задаёт человек. Тесты не используют настоящую доставку."""
import unittest
from local_browser import run, data, go, journal, sync_pair, day
from test_edit_events import hist,save,offset


class Clock(unittest.TestCase):
    def test_scheduled_take_undo_and_edit_tomorrow(self):
        with run() as (b,s):
            d=journal(offset())
            d.update(records=[])
            a,q=s.family(b,d,size=(320,668))
            go(a,'pet/one')
            a.click('.fab')
            a.click('[data-act=sheet-type][data-v=course]')
            a.fill('#f-title','Новый курс')
            a.fill('#f-days','3')
            a.click('[data-act=sheet-perday][data-v="2"]')
            a.click('[data-act=slot-mode][data-v=timed]')
            a.fill('#f-slot-1','08:00')
            a.fill('#f-slot-2','08:00')
            a.click('#add-form button[type=submit]')
            self.assertEqual(a.get_attribute('#f-slot-2','aria-invalid'),'true')
            a.fill('#f-slot-2','20:00')
            save(a)
            sync_pair(s,a,q)
            go(q)
            self.assertIn('08:00',q.inner_text('.take'))
            q.click('.take')
            go(q,'pet/one')
            self.assertIn('Осталось 1 из 2',q.inner_text('.schedule-list'))
            q.click('[data-position="2"]')
            self.assertIn('Осталось 0',q.inner_text('.schedule-list'))
            q.click('[data-position="2"]')
            self.assertEqual(q.get_attribute('[data-position="1"]','data-act'),'untake')
            self.assertEqual(q.get_attribute('[data-position="2"]','data-act'),'take')
            sync_pair(s,a,q)
            hist(a)
            a.click('[data-act=edit-entry][data-type=course]')
            a.fill('#f-slot-2','21:30')
            save(a,True)
            sync_pair(s,a,q)
            row=data(q)['records'][0]
            self.assertEqual([x['time'] for x in row['ext']['slots']],['08:00','20:00','08:00','21:30','08:00','21:30'])
            self.assertEqual(row['marks'][day(a)],1)
            self.assertEqual(len(row['events']),3)
            self.assertLessEqual(q.evaluate('document.documentElement.scrollWidth'),320)

    def test_move_with_clock_and_return(self):
        with run() as (b,s):
            a=s.visit(b,'A',journal(offset()),offline=True)
            go(a,'pet/one')
            a.click('.fab')
            a.click('[data-act=sheet-type][data-v=visit]')
            a.click('[data-act=visit-mode][data-v=plan]')
            a.fill('#f-title','Осмотр')
            a.fill('#f-date',day(a))
            a.fill('#f-time','16:00')
            save(a)
            def current():
                return next(r for r in data(a)['records'] if r['type']=='visit')
            time=current()['ext']['instant']
            a.click('[data-act=snooze]')
            self.assertGreater(current()['ext']['instant'],time)
            a.click('#toast [data-act=undo-entry]')
            self.assertEqual(current()['ext']['instant'],time)
            a.reload()
            self.assertTrue(current()['ext']['moves'][0]['cancelledAt'])


    def test_move_start_against_take_in_both_orders(self):
        from local_browser import queue
        from test_reliability import snapshot
        for edit_first in [False,True]:
            with self.subTest(edit_first=edit_first),run() as (b,s):
                d=journal(offset())
                d['records']=[dict(id='new-rx',pet='one',type='course',title='Тест',date=offset(),days=3,perDay=2,marks={})]
                a,q=s.family(b,d,size=(320,612))
                s.online(a,'A',False)
                s.online(q,'B',False)
                hist(a)
                a.click('[data-act=edit-entry][data-type=course]')
                a.fill('#f-date',offset(1))
                a.fill('#f-cost','135,20')
                save(a,True)
                go(q)
                q.locator('[data-act=take][data-id=new-rx]').first.click()
                event=data(q)['records'][0]['events'][0]
                order=[(a,'A'),(q,'B')]
                if not edit_first:order.reverse()
                for p,tag in order:s.exchange(p,tag,True)
                p=order[-1][0]
                p.reload()
                p.wait_for_selector('[data-act=review-confirm-history]',timeout=2500)
                self.assertIn('отметк',p.inner_text('.review').lower())
                p.click('[data-act=review-confirm-history]')
                sync_pair(s,a,q)
                a.reload()
                q.reload()
                sync_pair(s,a,q)
                self.assertEqual(snapshot(a),snapshot(q))
                self.assertEqual(queue(a)+queue(q),[])
                for p,tag in order:
                    row=data(p)['records'][0]
                    self.assertEqual(row['date'],event['day'])
                    self.assertEqual(row['cost'],135.2)
                    self.assertEqual(row['events'],[event])
                    self.assertEqual(row['marks'],{event['day']:1})
                self.assertFalse(s.errors,s.errors)
