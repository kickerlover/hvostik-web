"""A family must not see the first half of a replacement journal."""
import datetime
import unittest
from local_browser import SNAP, add_weight, data, go, journal, queue, run, sync_pair
from test_backup import CONFIRM, PREVIOUS, choose, download, restoration, rows


class RestoreParts(unittest.TestCase):
    def setUp(self):
        stack=run()
        self.browser,self.s=stack.__enter__()
        self.addCleanup(stack.__exit__,None,None,None)
        self.seed=journal(datetime.date.today().isoformat())
        self.a,self.b=self.s.family(self.browser,self.seed)
        go(self.a,'settings')
        self.original=download(self.a)
        self.copy=dict(self.original)
        self.copy['weights']=[dict(id='new-'+str(i),pet='one',kg=5+i/100,date=self.seed['records'][0]['date']) for i in range(260)]

    def prepare(self):
        a,b=self.a,self.b
        self.s.online(a,'A',False)
        choose(a,self.copy)
        a.click(CONFIRM)
        self.assertEqual(len(data(a)['weights']),260)
        self.assertEqual(len(data(b)['weights']),20)
        self.assertEqual(len(queue(a)),280)

    def test_disconnect_mid_copy_does_not_change_live_journal(self):
        a,b=self.a,self.b
        self.prepare()
        self.s.drop.add('A')
        self.s.online(a,'A')
        a.wait_for_timeout(470)
        self.assertNotIn('A',self.s.drop)
        self.s.online(a,'A',False)
        self.s.exchange(b,'B')
        self.assertEqual(rows(data(b)),rows(self.original))
        self.assertEqual(len(self.s.items()),22)
        self.assertEqual(len(queue(a)),280)
        # D08. До повторного подтверждения роли версия остаётся в
        # браузере. После обмена доступен тот же файл, вплоть до полей.
        downloads=[]
        a.on('download',lambda _:downloads.append(True))
        a.click(PREVIOUS)
        self.assertIn('проверки прав',a.inner_text('#toast'))
        self.assertFalse(downloads)
        self.assertEqual(rows(a.evaluate('k=>JSON.parse(localStorage[k]).meta.previousData',SNAP)),rows(self.original))
        a.reload()
        sync_pair(self.s,a,b)
        go(a,'settings')
        self.assertEqual(rows(download(a,PREVIOUS)),rows(self.original))
        self.assertEqual(len(downloads),1)
        self.assertEqual(len(self.s.items()),262)
        self.assertEqual(rows(data(a)),rows(data(b)))
        self.assertEqual(len(data(a)['weights']),260)
        self.assertEqual(restoration(a),[False,False,0])

    def test_concurrent_weight_during_restore_is_not_deleted(self):
        a,b=self.a,self.b
        self.prepare()
        a.evaluate("""()=>{const f=window.fetch;window.fetch=async(...args)=>{
          if(args[0]==='/api/sync' && JSON.parse(args[1].body).restore?.start>0 && !window.gate)
            await new Promise(resolve=>window.gate=resolve);
          return f(...args);
        }}""")
        self.s.online(a,'A')
        a.wait_for_function("typeof window.gate==='function'")
        self.assertEqual(len(self.s.items()),22)
        add_weight(b,'12,34')
        self.s.exchange(b,'B')
        self.assertEqual(len(self.s.items()),23)
        a.evaluate("void window.gate()")
        a.wait_for_timeout(270)
        self.assertTrue(any(x[-1]=='restore_changed' for x in self.s.calls))
        self.assertEqual(len(self.s.items()),23)
        sync_pair(self.s,a,b)
        b.reload()
        self.s.exchange(b,'B')
        self.assertEqual(rows(data(a)),rows(data(b)))
        self.assertEqual(len(data(a)['weights']),261)
        self.assertEqual(sum(r['kg']==12.34 for r in data(b)['weights']),1)
        self.assertEqual(len(self.s.items()),263)


if __name__ == '__main__':
    unittest.main(verbosity=2)

