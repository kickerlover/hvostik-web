import unittest
from local_browser import run,go,data,sync_pair,journal
from test_edit_events import seed,offset

def view(p):
    go(p,'pet/one')
    p.click('[data-act=pv-tab][data-v=year]')
    p.click('[data-act=calendar-mode][data-v=month]')
    p.wait_for_selector('#calendar-picker')

class CalendarMonth(unittest.TestCase):
    def test_six_events_in_day_by_list_and_open(self):
        with run() as (b,s):
            d=seed()
            d.update(weights=[],records=[dict(id='v'+str(i),pet='one',type='visit',title='Визит '+str(i),
                date=offset(),nextDate=offset(),ext=dict(planned=True)) for i in range(6)])
            p=s.visit(b,'A',d,offline=True,size=(320,568))
            view(p)
            self.assertFalse(p.is_visible('.month-grid'))
            p.click('.month-list summary')
            p.click('.month-list button')
            self.assertEqual(p.locator('.month-event').count(),6)
            self.assertIn('на устройстве',p.inner_text('#calendar-events'))
            self.assertTrue(p.evaluate('document.documentElement.scrollWidth<=innerWidth'))
            p.click('.month-event[data-id=v5]')
            self.assertTrue(p.is_visible('[data-act=done][data-id=v5]'))
            self.assertFalse(s.errors,s.errors)

    def test_family_course_month_and_changes(self):
        with run() as (b,s):
            d=journal(offset())
            a,q=s.family(b,d)
            view(q)
            a.locator('[data-act=take]').first.click()
            sync_pair(s,a,q)
            self.assertIn('1 из 2',q.inner_text('#calendar-events'))
            self.assertEqual(q.inner_text('#calendar-events').count('1 из 2'),1)
            view(q)
            self.assertIn('1 из 2',q.inner_text('#calendar-events'))
            self.assertEqual(q.locator('.month-grid > span').first.inner_text(),'Пн')
            q.click('[data-act=calendar-step][data-v=next]')
            q.click('[data-act=calendar-step][data-v=today]')
            self.assertEqual(q.input_value('#calendar-picker'),offset())
            self.assertFalse(s.errors,s.errors)
