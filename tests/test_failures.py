"""Faults at confirmation, stale dialogs and simultaneous edits."""
import unittest
import datetime

from local_browser import SNAP, add_weight, data, fail_save, go, journal, queue, resume, run, sync_pair, take


class Faults(unittest.TestCase):
    def setUp(self):
        stack=run()
        self.browser,self.s=stack.__enter__()
        self.addCleanup(stack.__exit__,None,None,None)
        self.seed=journal(datetime.date.today().isoformat())
        self.seed['records'].append(dict(id='weekly',pet='one',type='treatment',title='Обработка',
                                    date=(datetime.date.today()-datetime.timedelta(days=7)).isoformat(),repDays=7))

    def test_refused_deletes_pet_weight_record_never_report_success(self):
        a,b=self.s.family(self.browser,self.seed)
        self.s.online(b,'B',False)
        before=data(b)
        go(b,'pet/one')
        b.click('[data-act=pv-tab][data-v=hist]')
        fail_save(b)
        for act in ['del-record','del-weight']:
            b.locator('[data-act='+act+']').first.click()
            b.click('[data-act=confirm-ok]')
            self.assertIn('Не удалось сохранить',b.locator('#toast').inner_text())
            self.assertEqual(data(b),before)
            self.assertEqual(queue(b),[])
            b.keyboard.press('Escape')
            b.wait_for_selector('#sheet .sheet',state='detached')
        # D02: обычный участник не может удалить чужие записи целиком с карточкой.
        go(b,'pet/one/edit')
        self.assertEqual(b.locator('[data-act=del-pet]').count(),0)
        resume(b)
        b.reload()
        self.s.online(a,'A',False)
        go(a,'pet/one/edit')
        before_owner=data(a)
        fail_save(a)
        a.click('[data-act=del-pet]')
        a.click('[data-act=confirm-ok]')
        self.assertIn('Не удалось сохранить',a.locator('#toast').inner_text())
        self.assertEqual(data(a),before_owner)
        self.assertEqual(queue(a),[])
        resume(a)
        a.reload()
        sync_pair(self.s,a,b)
        self.assertEqual(data(b),before)
        self.assertEqual(len(self.s.items()),23)

    def test_refused_done_and_snooze(self):
        a,b=self.s.family(self.browser,self.seed)
        self.s.online(b,'B',False)
        before=data(b)
        for action in ('snooze','done'):
            fail_save(b)
            b.locator('[data-act='+action+']').first.click()
            b.wait_for_timeout(120)
            self.assertEqual(data(b),before)
            self.assertEqual(queue(b),[])
            self.assertIn('Не удалось сохранить',b.locator('#toast').inner_text())
            resume(b)
        b.locator('[data-act=done]').first.click()
        b.wait_for_function("key=>JSON.parse(localStorage[key]).db.records.length===3",arg=SNAP)
        sync_pair(self.s,a,b)
        self.assertEqual(len(data(a)['records']),3)
        self.assertEqual(len(self.s.items()),24)

    def test_changes_to_different_fields_merge(self):
        a,b=self.s.family(self.browser,self.seed)
        for p,tag,field,value in [(a,'A','breed','Порода'),(b,'B','name','Новая кличка')]:
            self.s.online(p,tag,False)
            go(p,'pet/one/edit')
            p.fill('#pet-form [name='+field+']',value)
            p.locator('#pet-form button[type=submit]').click()
        sync_pair(self.s,a,b)
        for p in (a,b):
            pet=data(p)['pets'][0]
            self.assertEqual((pet['name'],pet['breed']),('Новая кличка','Порода'))
            self.assertEqual(p.locator('.review').count(),0)

    def test_deletion_vs_edit_requires_a_decision(self):
        a,b=self.s.family(self.browser,self.seed)
        self.s.online(a,'A',False)
        self.s.online(b,'B',False)
        go(b,'pet/one');go(a,'pet/one')
        b.locator('[data-act=take]').first.click()
        a.click('[data-act=pv-tab][data-v=hist]')
        a.locator('[data-act=del-record][data-id=course01]').click()
        a.click('[data-act=confirm-ok]')
        self.s.exchange(a,'A')
        self.s.exchange(b,'B',True)
        b.wait_for_selector('[data-act=review-local]')
        self.assertIn('Удалено',b.locator('.review').inner_text())
        b.click('[data-act=review-local]')
        sync_pair(self.s,a,b)
        for p in (a,b):
            records=data(p)['records']
            self.assertEqual(len(records),2)
            self.assertEqual(len(next(r for r in records if r['type']=='course')['events']),1)

    def test_long_form_has_visible_error_and_stays_editable(self):
        a,b=self.s.family(self.browser,self.seed)
        b.locator('.fab').click()
        b.click('[data-act=sheet-type][data-v=visit]')
        b.fill('#f-title','Осмотр')
        b.locator('#f-concl').evaluate("e=>e.value='А'.repeat(1501)")
        b.click('#add-form button[type=submit]')
        self.assertIn('1500',b.locator('#add-form').inner_text())
        self.assertEqual(len(b.input_value('#f-concl')),1501)
        self.assertEqual(queue(b),[])
        b.fill('#f-concl','После правки')
        b.click('#add-form button[type=submit]')
        sync_pair(self.s,a,b)
        self.assertEqual(data(a)['records'][-1]['concl'],'После правки')

    def test_revocation_with_failed_snapshot_write(self):
        a,b=self.s.family(self.browser,self.seed)
        self.s.online(b,'B',False)
        add_weight(b)
        go(a,'family')
        a.click('[data-act=kick]'); a.click('[data-act=confirm-ok]')
        a.wait_for_selector('[data-act=kick]', state='detached')
        fail_save(b)
        self.s.online(b,'B')
        b.wait_for_timeout(430)
        self.assertFalse(b.evaluate("k=>!!localStorage.getItem(k)",SNAP))
        b.reload()
        self.assertEqual(b.locator('.pcard').count(),0)
        self.assertEqual(len(data(a)['weights']),20)
        self.assertEqual(len(self.s.items()),23)


    def test_short_screen_save_error_and_input_remain_usable(self):
        for height in [568, 323]:
            with self.subTest(height=height):
                tag = 'small' + str(height)
                p = self.s.visit(self.browser, tag, self.seed, size=(320, height), offline=True)
                add_weight(p, submit=False)
                fail_save(p)
                p.press('#f-kg', 'Enter')
                notice = p.locator('#add-form [role=alert]')
                self.assertIn('Не удалось сохранить', notice.inner_text())
                self.assertFalse(p.locator('#toast').is_visible())
                self.assertEqual(p.input_value('#f-kg'), '8,05')
                self.assertEqual(len(data(p)['weights']), 20)
                for selector in ['#f-kg', '#f-date', '#add-form button[type=submit]']:
                    el = p.locator(selector)
                    el.scroll_into_view_if_needed()
                    self.assertTrue(el.evaluate("""el => {
                      const r = el.getBoundingClientRect();
                      return el.contains(document.elementFromPoint(r.left + r.width/2, r.top + r.height/2));
                    }"""), selector)
                resume(p)
                p.click('#add-form button[type=submit]')
                self.assertEqual(len(data(p)['weights']), 21)
                p.context.close()

    def test_keyboard_cancel_returns_to_opener(self):
        a,b=self.s.family(self.browser,self.seed)
        b.locator('.fab').focus()
        b.keyboard.press('Enter')
        b.wait_for_selector('#add-form')
        b.locator('[data-act=sheet-type][data-v=visit]').focus()
        b.keyboard.press('Enter')
        for _ in range(32):
            b.keyboard.press('Tab')
            self.assertTrue(b.evaluate("!!document.activeElement.closest('#sheet')"))
        b.keyboard.press('Escape')
        b.wait_for_selector('#sheet .sheet',state='detached')
        self.assertTrue(b.evaluate("document.activeElement.matches('.fab')"))

if __name__ == '__main__':
    unittest.main(verbosity=2)

