import unittest

from local_browser import SNAP,run,go,data
from test_archive import seed


class Notice(unittest.TestCase):
    def test_only_after_online_confirmation(self):
        with run() as (b,s):
            d=seed()
            for row in d['pets']:row['name']='Одинаково'
            a,q=s.family(b,d,size=(320,568))
            q.evaluate("""() => {const send=window.fetch;window.fetch=async (...args)=>{
              if(args[0]==='/api/session' && !window.release) await new Promise(resolve=>window.release=resolve);
              return send(...args);
            }}""")
            go(q,'notice/two')
            q.wait_for_function('!!window.release')
            self.assertNotIn('Одинаково', q.inner_text('body'))
            self.assertFalse(q.is_visible('.nav'))
            q.evaluate("release()")
            q.wait_for_url('**/#/pet/two')
            self.assertIn('Одинаково', q.inner_text('#main'))
            self.assertTrue(q.is_visible('.nav'))
            s.online(a,'A',False)
            go(a,'notice')
            a.wait_for_selector('[data-act=notice-check]')
            self.assertNotIn('Одинаково', a.inner_text('body'))
            self.assertEqual(a.title(),'Хвостик')
            self.assertEqual(len(data(a)['pets']),2)
            s.online(a,'A')
            a.click('[data-act=notice-check]')
            a.wait_for_url('**/#/')
            a.wait_for_selector('.pcard')
            self.assertFalse(s.errors,s.errors)

    def test_revoked_after_signal(self):
        with run() as (b,s):
            a,q=s.family(b,seed())
            s.online(q,'B',False)
            go(a,'family')
            a.click('[data-act=kick]')
            a.click('[data-act=confirm-ok]')
            a.wait_for_selector('[data-act=kick]', state='detached')
            go(q,'notice/one')
            q.wait_for_selector('[data-act=notice-check]')
            s.blocked.discard('B')
            q.add_init_script("""new MutationObserver(()=>{
              if(document.querySelector('.pcard,.pv-hero,.review-item')) sessionStorage.leaked='1';
            }).observe(document,{subtree:true,childList:true})""")
            q.reload()
            q.wait_for_function("key=>!JSON.parse(localStorage[key])?.meta",arg=SNAP)
            self.assertFalse(q.evaluate('sessionStorage.leaked'))
            self.assertFalse(data(q)['pets'])
            self.assertTrue(data(a)['pets'])
            self.assertFalse(s.errors,s.errors)
