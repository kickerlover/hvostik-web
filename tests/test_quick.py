import unittest
from local_browser import run,go,data
from test_archive import seed
from test_edit_events import offset

class Quick(unittest.TestCase):
    def test_explicit_access_same_name_and_hide(self):
        with run() as (b,s):
            d=seed()
            for row in d['pets']:row['name']='Одинаково'
            d['records']=[dict(id='nail'+pet,pet=pet,type='groom',title='Процедура'+pet,date=offset(-7),repDays=7) for pet in ('one','two')]
            p,q=s.family(b,d,size=(390,844))
            go(p,'settings')
            p.click('[data-act=quick-settings]')
            self.assertFalse(p.is_checked('#quick-detail'))
            p.select_option('#quick-pet','two')
            p.check('#quick-detail')
            p.click('#quick [type=submit]')
            go(p,'next')
            self.assertNotIn('Процедура',p.inner_text('#quick-card'))
            p.click('[data-act=quick-go]')
            p.wait_for_function("document.querySelector('#quick-card')?.innerText.includes('Процедураtwo')")
            self.assertFalse(p.locator('#quick-card [data-act=done]').count())
            p.reload()
            p.wait_for_selector('#quick-card')
            self.assertNotIn('Процедура',p.inner_text('#quick-card'))
            p.click('[data-act=quick-go]')
            p.wait_for_function("document.querySelector('#quick-card')?.innerText.includes('Процедураtwo')")
            p.click('[data-act=quick-go]')
            p.wait_for_url('**/#/pet/two')
            self.assertEqual(len(data(p)['records']),2)
            go(p,'settings')
            p.click('[data-act=quick-settings]')
            p.click('[data-panel=disable]')
            self.assertFalse(p.evaluate("Object.keys(localStorage).some(k=>k.endsWith(':nearest'))"))
            self.assertFalse(s.errors,s.errors)


    def test_detail_is_closed_on_revocation_offline_and_background(self):
        from local_browser import SNAP
        with run() as (b,s):
            d=seed()
            d['records']=[dict(id='nail',pet='one',type='groom',title='Личное дело',date=offset(-7),repDays=7)]
            a,p=s.family(b,d,size=(375,812))
            go(p,'settings')
            p.click('[data-act=quick-settings]')
            p.check('#quick-detail')
            p.click('#quick [type=submit]')
            go(p,'next')
            def show():
                p.click('[data-act=quick-go]')
                p.wait_for_function("document.querySelector('#quick-card')?.innerText.includes('Личное дело')")
            show()
            p.evaluate("window.dispatchEvent(new Event('pagehide'))")
            self.assertNotIn('Личное дело',p.inner_text('body'))
            show()
            s.online(p,'B',False)
            self.assertNotIn('Личное дело',p.inner_text('body'))
            s.exchange(p,'B')
            show()
            go(a,'family')
            a.click('[data-persist=family-rights] summary')
            a.click('[data-act=remove-participant]')
            a.click('[data-act=confirm-ok]')
            a.wait_for_selector('[data-act=kick]',state='detached')
            if p.locator('[data-act=quick-go]').count():
                p.click('[data-act=quick-go]')
            p.wait_for_function('k=>!JSON.parse(localStorage[k])?.meta',arg=SNAP)
            self.assertNotIn('Личное дело',p.inner_text('body'))
            self.assertFalse(p.evaluate("Object.keys(localStorage).some(k=>k.endsWith(':nearest'))"))
            self.assertFalse(s.errors,s.errors)
