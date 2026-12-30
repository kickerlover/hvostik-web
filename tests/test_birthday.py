import unittest
from local_browser import run,go,data
from test_archive import seed
from test_edit_events import offset

class Birthday(unittest.TestCase):
    def test_hidden_until_next_year_and_change_date(self):
        with run() as (b,s):
            d=seed()
            d['pets'][0]['birth']=str(int(offset()[:4])-2)+offset()[4:]
            p=s.visit(b,'A',d,offline=True)
            go(p,'pet/one')
            self.assertIn('2 года',p.inner_text('.pv-bday'))
            self.assertEqual(p.locator('.pv-bday').count(),1)
            p.click('[data-act=birthday-hide]')
            p.reload()
            p.wait_for_selector('.pv-tabs')
            self.assertFalse(p.locator('.pv-bday').count())
            go(p,'pet/one/edit')
            p.fill('#pf-birth','2024-02-29')
            p.select_option('#pf-leap','03-01')
            p.click('#pet-form [type=submit]')
            self.assertEqual(data(p)['pets'][0]['ext']['leap'],'03-01')
            go(p,'pet/one/edit')
            p.fill('#pf-birth','')
            p.click('#pet-form [type=submit]')
            self.assertFalse(data(p)['pets'][0].get('ext',{}).get('leap'))
            self.assertFalse(p.locator('.pv-bday').count())
            self.assertFalse(s.errors,s.errors)
