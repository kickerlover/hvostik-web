import datetime
import json
import unittest
from local_browser import run,go,data,sync_pair
from test_care import care,command,submit,stock
from test_archive import seed,archive,attach,close,fake_image
from test_edit_events import deadlines

class Trips(unittest.TestCase):
    def test_shorter_trip_keeps_manual_items_and_real_journal(self):
        with run() as (b,s):
            d=seed()
            year=datetime.date.today().year+1
            d['records']+=[
                dict(id='course-trip',pet='two',type='course',title='Мой курс',date=f'{year-1}-12-28',days=7,perDay=2),
                dict(id='due',pet='one',type='visit',title='Зимняя встреча',date=f'{year}-01-05',
                     nextDate=f'{year}-01-05',ext=dict(planned=True))]
            a,q=s.family(b,d,size=(320,568))
            archive(a)
            attach(a,fake_image(a))
            close(a)
            care(a)
            stock(a)
            supplies=[r for r in data(a)['records'] if r['type'] in ('stock','stockOp')]
            self.assertEqual(len(supplies),1)
            close(a)
            care(a)
            command(a,'trips')
            command(a,'new-trip')
            a.fill('#trip-from',f'{year}-01-01')
            a.fill('#trip-to',f'{year}-01-05')
            a.check('#travel-two')
            submit(a)
            a.wait_for_selector('[data-panel=document]')
            self.assertEqual(a.locator('.trip-event').count(),2)
            a.click('[data-panel=trip-packed][data-v=course-trip]')
            a.fill('#item-name','Миска')
            a.click('#trip-item button[type=submit]')
            command(a,'manual-done')
            command(a,'trip-edit')
            a.fill('#trip-to',f'{year}-01-04')
            submit(a)
            self.assertEqual(a.locator('.trip-event').count(),1)
            close(a)
            sync_pair(s,a,q)
            care(q)
            command(q,'trips')
            command(q,'trip')
            q.wait_for_selector('#trip-files .small')
            self.assertIn('Мой курс',q.inner_text('.trip-event'))
            self.assertIn('Миска',q.inner_text('.trip-thing'))
            self.assertEqual(q.get_attribute('[data-panel=manual-done]','aria-pressed'),'true')
            self.assertEqual(q.get_attribute('[data-panel=trip-packed]','aria-pressed'),'true')
            self.assertIn('нет',q.inner_text('#trip-files'))
            self.assertEqual(q.locator('[data-panel=document]').count(),0)
            self.assertIn('Зимняя встреча',[u[0] for u in deadlines(q)])
            rows=data(q)['records']
            self.assertFalse(next(r for r in rows if r['type']=='course').get('events'))
            self.assertNotIn('private-file',json.dumps(rows))
            self.assertEqual([r['ext']['care'] for r in rows if r['type'] in ('stock','stockOp')],[supplies[0]['ext']['care']])
            self.assertFalse(s.errors,s.errors)

    def test_schedule_change_visible_while_adding_an_item(self):
        from test_edit_events import seed as weekly
        with run() as (b,s):
            a,q=s.family(b,weekly(),size=(320,568))
            care(a)
            command(a,'trips')
            command(a,'new-trip')
            submit(a)
            self.assertEqual(a.locator('.trip-event').count(),1)
            sync_pair(s,a,q)
            a.fill('#item-name','Переноска')
            a.evaluate("document.getElementById('item-name').setSelectionRange(1,4)")
            go(q)
            q.click('[data-act=snooze]')
            sync_pair(s,a,q)
            self.assertIn('Расписание изменилось',a.inner_text('.panel-view'))
            self.assertEqual(a.locator('.trip-event').count(),0)
            self.assertEqual(a.input_value('#item-name'),'Переноска')
            self.assertEqual(a.evaluate('let f=document.activeElement;[f.id,f.selectionStart,f.selectionEnd]'),['item-name',1,4])
            a.click('#trip-item button[type=submit]')
            self.assertIn('Переноска',a.inner_text('.trip-thing'))
            command(a,'confirm-plan')
            self.assertNotIn('Расписание изменилось',a.inner_text('.panel-view'))
            self.assertFalse(s.errors,s.errors)
