"""Regression cases for the actual UI and Worker. No network, accounts or real data."""
import datetime
import unittest
from local_browser import (
    BASE, SNAP, OLD, SYNC, LocalWorker, add_weight, count, data, day, fail_save, go, journal,
    queue, resume, run, sync_pair, take
)


def snapshot(p):
    """Compare every field, including event IDs, without assuming insertion order."""
    d = data(p)
    return {k: sorted(d[k], key=lambda x:x['id']) for k in ('pets','records','weights')}


def meta_fields(p):
    return p.evaluate("""key=>{const m=JSON.parse(localStorage.getItem(key)).meta; return m ?
      [m.cursor,Object.keys(m.pending).length,m.planSent?.includes('Курс А')??false]:[0,0,false]}""",SNAP)


def confirm(p):
    p.locator('#sheet [data-act=confirm-ok]').click()


def visit_course(p):
    go(p,'pet/one')
    p.locator('[data-act=pv-tab][data-v=todo]').click()


class Reliability(unittest.TestCase):
    def setUp(self):
        stack=run()
        self.browser,self.s=stack.__enter__()
        self.addCleanup(stack.__exit__,None,None,None)
        self.today=datetime.date.today().isoformat()
        self.seed=journal(self.today)

    def family(self):
        self.a,self.b=self.s.family(self.browser,self.seed)
        self.assertEqual(self.today,day(self.a))
        return self.a,self.b

    def converge(self, restart=False):
        a,b=self.a,self.b
        sync_pair(self.s,a,b)
        if restart:
            a.reload()
            b.reload()
            sync_pair(self.s,a,b)
        self.assertEqual(queue(a)+queue(b),[])
        self.assertEqual(snapshot(a),snapshot(b))
        on_disk={(kind,x['id']) for kind,key in [('pet','pets'),('weight','weights'),('record','records')] for x in data(a)[key]}
        server=self.s.items()
        self.assertSetEqual(on_disk,{(x['kind'],x['id']) for x in server})
        for row in server:
            key={'pet':'pets','record':'records','weight':'weights'}[row['kind']]
            item=next(x for x in data(a)[key] if x['id']==row['id'])
            for k,v in row['data'].items():
                self.assertEqual(item[k],v,k)
        self.assertEqual(self.s.errors,[])

    def test_partial_save_retry_cancel_and_stop(self):
        a,b=self.family()
        self.s.online(b,'B',False)
        fail_save(b)
        take(b)
        self.assertEqual(count(b),0)
        self.assertIn('0 из 2',b.locator('.pcard').first.inner_text())
        self.assertEqual(queue(b),[])
        resume(b)
        take(b)
        self.assertEqual(count(b),1)
        self.assertEqual(len(queue(b)),1)
        self.assertIn('ждёт отправки',b.locator('[data-sync-status]').first.inner_text().lower())
        self.converge(restart=True)
        self.assertEqual((count(a),count(b)),(1,1))
        self.assertTrue(meta_fields(a)[2])
        visit_course(b)
        take(b)
        self.assertEqual(count(b),2)
        b.click('[data-act=untake]')
        self.assertEqual(count(b),1)
        fail_save(b)
        b.click('[data-act=stop-course]')
        confirm(b)
        self.assertFalse(data(b)['records'][0]['stopped'])
        self.assertIn('Не удалось сохранить',b.locator('#toast').inner_text())
        resume(b)
        self.converge(restart=True)
        self.assertEqual(count(a),1)
        self.assertEqual(len(data(a)['records'][0]['events']),3)
        self.assertTrue(meta_fields(b)[2])

    def test_weight_failure_and_lost_response(self):
        a,b=self.family()
        self.s.online(b,'B',False)
        fail_save(b)
        add_weight(b)
        self.assertEqual(len(data(b)['weights']),20)
        self.assertEqual(b.input_value('#f-kg'),'8,05')
        resume(b)
        b.locator('#add-form button[type=submit]').click()
        self.assertEqual(len(data(b)['weights']),21)
        self.s.drop.add('B')
        self.s.online(b,'B')
        b.wait_for_timeout(450)
        self.assertNotIn('B',self.s.drop)
        self.assertEqual(len(queue(b)),1)
        self.assertEqual(len(self.s.items()),23)
        b.reload()
        self.converge(restart=True)
        self.assertEqual(len(data(a)['weights']),21)

    def test_ack_storage_failure_reopens_with_queue(self):
        a,b=self.family()
        self.s.online(b,'B',False)
        take(b)
        old=meta_fields(b)[:2]
        fail_save(b)
        self.s.online(b,'B')
        b.wait_for_timeout(520)
        self.assertEqual(meta_fields(b)[:2],old)
        self.assertEqual([x['data']['marks'] for x in self.s.items() if x['kind']=='record'],[{day(b):1}])
        b.reload()
        self.converge()
        self.assertEqual(count(a),1)
        self.assertEqual(len(data(b)['records'][0]['events']),1)

    def contested(self,reverse,choice):
        self.seed['records'][0]['perDay']=3
        a,b=self.family()
        self.s.online(a,'A',False)
        self.s.online(b,'B',False)
        take(a);take(a);take(b)
        self.assertEqual((count(a),count(b)),(2,1))
        if reverse:
            self.s.exchange(b,'B')
        self.converge(restart=True)
        for p in (a,b):
            self.assertEqual(len(data(p)['records'][0]['events']),3)
            self.assertIn('Это один приём или два',p.locator('.review').inner_text())
        b.click('[data-act=review-'+choice+']')
        self.converge(restart=True)
        self.assertEqual(count(a),3 if choice=='different' else 2)
        self.assertEqual(a.locator('.review').count(),0)
        self.assertEqual(len(data(a)['records'][0]['events']),4)

    def test_concurrent_A_then_B(self):
        self.contested(False,'same')

    def test_concurrent_B_then_A(self):
        self.contested(True,'different')

    def test_done_from_two_profiles(self):
        self.seed['records']=[dict(id='weekly',pet='one',type='treatment',title='Обработка',
                                   date=(datetime.date.today()-datetime.timedelta(days=7)).isoformat(),repDays=7)]
        a,b=self.family()
        for p,tag in [(a,'A'),(b,'B')]:
            self.s.online(p,tag,False)
            p.locator('[data-act=done]').first.click()
            p.wait_for_function("key=>JSON.parse(localStorage[key]).db.records.length===2",arg=SNAP)
        self.converge(restart=True)
        self.assertEqual(len(data(a)['records']),2)
        done=next(r for r in data(b)['records'] if r.get('sourceId')=='weekly')
        self.assertEqual({e['by'] for e in done['events']},{'Участник А','Участник Б'})

    def test_edit_conflict(self):
        a,b=self.family()
        for p,tag,field in [(a,'A','Альфа'),(b,'B','Бета')]:
            self.s.online(p,tag,False)
            go(p,'pet/one/edit')
            p.fill('#pet-form [name=name]',field)
            p.locator('#pet-form button[type=submit]').click()
            go(p)
        self.s.exchange(a,'A')
        self.s.exchange(b,'B',True)
        b.reload();b.wait_for_selector('[data-act=review-local]')
        self.assertIn('Альфа',b.locator('.review').inner_text())
        self.assertIn('Бета',b.locator('.review').inner_text())
        b.click('[data-act=review-local]')
        self.converge(restart=True)
        self.assertEqual(data(a)['pets'][0]['name'],'Бета')

    def test_revocation_clears_only_second_device(self):
        a,b=self.family()
        self.s.online(b,'B',False)
        take(b)
        go(a,'family')
        a.click('[data-act=kick]')
        confirm(a)
        a.wait_for_selector('[data-act=kick]',state='detached')
        self.s.online(b,'B')
        b.wait_for_function("key=>!JSON.parse(localStorage[key])?.meta",arg=SNAP)
        b.reload();b.wait_for_timeout(320)
        self.assertEqual(data(b)['pets']+data(b)['records']+data(b)['weights']+queue(b),[])
        self.assertEqual(count(a),0)
        go(a);take(a)
        self.s.exchange(a,'A')
        self.assertEqual(count(a),1)
        self.assertEqual(len(self.s.items()),22)

    def test_expired_session_preserves_unsent(self):
        a,b=self.family()
        self.s.online(b,'B',False);take(b)
        # Expire only the synthetic second browser's cookie, leave the first active.
        b.context.clear_cookies()
        self.s.online(b,'B')
        b.wait_for_timeout(500)
        b.reload();b.wait_for_timeout(400)
        self.assertEqual(len(queue(b)),1)
        self.assertEqual(count(b),1)
        self.s.join(a,b)
        self.converge(restart=True)
        self.assertEqual(count(a),1)


if __name__ == '__main__':
    unittest.main(verbosity=2)

