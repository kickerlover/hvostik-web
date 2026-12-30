"""Storage migration, switching journals, failure isolation and interrupted reads."""
import datetime
import unittest

from local_browser import (
    BASE, SNAP, OLD, SYNC, add_weight, count, data, day, fail_save, go, journal,
    queue, resume, run, sync_pair, take
)


def as_legacy(p, direction='normal'):
    # Recreate the two separate keys from v1 using only the two synthetic profiles.
    p.evaluate("""([k,d,s,kind])=>{
      const state=JSON.parse(localStorage[k]);
      const {db,meta:m}=state;
      const legacy={journalId:m.journalId,deviceId:m.deviceId,members:m.members,
        cursor:m.cursor,name:m.name,setupDone:true,pending:{}};
      if (kind==='partial') {
        db.weights.push({id:'missing-weight',pet:'one',date:db.records[0].date,kg:8.77,ts:Date.now()});
        legacy.pending['weight:w0']={ts:Date.now(),deleted:false};
      }
      if(kind==='invalid'){
        db.records.push({id:'bad-date',pet:'one',title:'Уход',type:'groom',date:'2026-02-29',ts:Date.now()});
        db.weights.push({id:'valid-weight',pet:'one',date:db.records[0].date,kg:8.89,ts:Date.now()});
        legacy.pending['record:bad-date']={ts:Date.now(),deleted:false};
      }
      if (kind==='mixed'){
        const r=db.records[0];r.marks[r.date]=1;r.ts=Date.now();
        legacy.pending['record:course01']={ts:r.ts,deleted:false};
      }
      localStorage[d]=JSON.stringify(db);localStorage[s]=JSON.stringify(legacy);localStorage.removeItem(k);
    }""",[SNAP,OLD,SYNC,direction])
    p.reload()
    p.wait_for_timeout(200)


class Edges(unittest.TestCase):
    def setUp(self):
        stack=run()
        self.browser,self.s=stack.__enter__()
        self.addCleanup(stack.__exit__,None,None,None)
        self.seed=journal(datetime.date.today().isoformat())

    def family(self):
        return self.s.family(self.browser,self.seed)

    def test_legacy_partial_pair_and_missing_queue_item(self):
        a,b=self.family()
        self.s.online(b,'B',False)
        as_legacy(b,'partial')
        self.assertEqual(len(data(b)['weights']),21)
        sync_pair(self.s,a,b)
        self.assertEqual(queue(a)+queue(b),[])
        for p in (a,b):
            self.assertEqual(len(data(p)['weights']),21)
            self.assertIn('w0',[x['id'] for x in data(p)['weights']])
        self.assertEqual(len(self.s.items()),23)

    def test_legacy_course_needs_review_instead_of_overwrite(self):
        a,b=self.family()
        self.s.online(b,'B',False)
        as_legacy(b,'mixed')
        take(a)
        sync_pair(self.s,a,b)
        self.assertEqual(len(data(a)['records'][0]['events']),2)
        b.click('[data-act=review-same]')
        sync_pair(self.s,a,b)
        self.assertEqual(count(b),1)
        self.assertEqual(count(a),1)

    def test_bad_legacy_date_can_be_fixed_while_the_queue_drains(self):
        a,b=self.family()
        self.s.online(b,'B',False)
        as_legacy(b,'invalid')
        self.s.exchange(b,'B')
        self.s.exchange(a,'A')
        self.assertEqual(len(data(a)['weights']),21)
        self.assertEqual(len(data(a)['records']),1)
        self.assertIn('2026-02-29',b.locator('.review').inner_text())
        b.fill('#repair-day','2028-02-29')
        b.click('[data-act=review-fix]')
        sync_pair(self.s,a,b)
        self.assertEqual(queue(b),[])
        self.assertEqual(len(data(a)['records']),2)
        self.assertEqual(data(a)['records'][-1]['date'],'2028-02-29')

    def test_failed_migration_retains_readable_original(self):
        script="""if(!sessionStorage.release){
          const set=Storage.prototype.setItem;
          Storage.prototype.setItem=function(k,v){
            if(k==='hvostik:journal:v2')throw new Error('test');
            return set.call(this,k,v)};}"""
        p=self.s.visit(self.browser,'C',self.seed,init=script)
        self.assertTrue(p.evaluate("([k,d])=>!localStorage[k] && JSON.parse(localStorage[d]).weights.length===20",[SNAP,OLD]))
        self.assertIn('Исходная копия',p.locator('.review').inner_text())
        self.assertEqual(self.s.items(),[])
        p.evaluate("sessionStorage.release='1'")
        p.reload()
        self.s.exchange(p,'C')
        self.assertEqual(len(data(p)['weights']),20)
        self.assertEqual(len(self.s.items()),22)

    def test_create_interrupted_after_new_cookie(self):
        script="""const fetch0=window.fetch; window.fetch=async(...args)=>{
          const response=await fetch0(...args);
          if(args[0]==='/api/journal' && !sessionStorage.lost) {
            sessionStorage.lost='1';response.json=()=>Promise.reject(new Error('lost'));
          }return response;
        }"""
        p=self.s.visit(self.browser,'C',self.seed,init=script)
        p.wait_for_function("sessionStorage.lost==='1'")
        self.assertEqual(len(data(p)['weights']),20)
        p.reload()
        self.s.exchange(p,'C')
        self.assertEqual(len(self.s.items()),22)
        self.assertEqual(len([x for x in self.s.calls if x[1]=='journal']),1)
        self.assertEqual(queue(p),[])

    def test_join_other_family_blocked_while_dirty(self):
        a,b=self.family()
        c=self.s.visit(self.browser,'C',self.seed)
        self.s.exchange(c,'C')
        go(c,'family')
        c.click('[data-act=invite]')
        code=c.locator('#sheet .key').inner_text().rsplit('/',1)[1]
        self.s.online(b,'B',False)
        take(b)
        go(b,'join')
        self.s.blocked.discard('B')
        b.fill('#join-code',code)
        b.fill('#join-name','Участник Б')
        b.click('#join-form button[type=submit]')
        b.wait_for_selector('#join-err')
        self.assertIn('неотправленные',b.locator('#join-err').inner_text())
        self.assertEqual(len(queue(b)),1)
        sync_pair(self.s,a,b)
        self.assertEqual(count(a),1)
        self.assertEqual(count(c),0)

    def test_change_during_inflight_first_answer(self):
        a,b=self.family()
        self.s.online(b,'B',False)
        take(b)
        b.evaluate("""()=>{const f=window.fetch;window.fetch=async(...a)=>{
          const r=await f(...a);if(a[0]==='/api/sync' && !window.gate){
          await new Promise(resolve=>window.gate=resolve)}return r;}}""")
        self.s.online(b,'B')
        b.wait_for_function("typeof window.gate==='function'")
        take(b)
        b.evaluate("void window.gate()")
        sync_pair(self.s,a,b)
        self.assertEqual(count(a),2)
        self.assertEqual(count(b),2)
        self.assertEqual(len(data(b)['records'][0]['events']),2)
        self.assertEqual(len(self.s.items()),22)

    def test_server_rejects_one_item_remaining_items_still_arrive(self):
        a,b=self.family()
        self.s.online(b,'B',False)
        take(b);add_weight(b)
        self.s.reject['B']=(400,'bad_change')
        self.s.exchange(b,'B',True)
        b.wait_for_timeout(300)
        self.assertEqual(len(queue(b)),1)
        self.s.exchange(a,'A')
        self.assertEqual(len(data(a)['weights']),21)
        b.click('[data-act=review-retry]')
        sync_pair(self.s,a,b)
        self.assertEqual(count(a),1)
        self.assertEqual(queue(b),[])

    def test_timeout_body_keeps_pending_and_retries(self):
        a,b=self.family()
        self.s.online(b,'B',False)
        take(b)
        b.evaluate("""()=>{const f=window.fetch;const timer=window.setTimeout;
          window.setTimeout=(fn,ms,...a)=>timer(fn,ms===15000?300:ms,...a);
          window.fetch=async(...args)=>{const r=await f(...args);
            if(args[0]==='/api/sync'&&!window.delayed){window.delayed=true;
              r.json=()=>new Promise(()=>{})}return r;
          }}""")
        self.s.online(b,'B')
        b.wait_for_timeout(520)
        self.assertEqual(len(queue(b)),1)
        self.assertIn('повторим',b.locator('[data-sync-status]').first.inner_text())
        b.wait_for_function("key=>Object.keys(JSON.parse(localStorage[key]).meta.pending).length===0",arg=SNAP)
        sync_pair(self.s,a,b)
        self.assertEqual(count(a),1)
        self.assertEqual(len(data(a)['records'][0]['events']),1)

    def test_unchanged_form_after_failed_weight_and_switch_back_to_visit(self):
        a,b=self.family()
        b.locator('.fab').click()
        b.click('[data-act=sheet-type][data-v=visit]')
        b.fill('#f-concl','Синтетическое заключение')
        b.fill('#f-meds','Тестовое назначение')
        b.fill('#f-next',(datetime.date.today()+datetime.timedelta(days=7)).isoformat())
        b.click('[data-act=sheet-type][data-v=groom]')
        b.click('[data-act=sheet-type][data-v=visit]')
        self.assertIn('заключение',b.input_value('#f-concl'))
        self.assertIn('назначение',b.input_value('#f-meds'))
        self.assertTrue(b.input_value('#f-next'))
        b.fill('#f-concl','\\'*1500)
        b.fill('#f-meds','"'*1500)
        b.locator('#add-form button[type=submit]').click()
        sync_pair(self.s,a,b)
        self.assertEqual(data(a)['records'][-1]['meds'],'"'*1500)
        self.assertEqual(data(a)['records'][-1]['concl'],'\\'*1500)


    def _weight_pair(self,choice):
        a,b=self.family()
        for p,tag in [(a,'A'),(b,'B')]:
            self.s.online(p,tag,False)
            add_weight(p)
        sync_pair(self.s,a,b)
        self.assertIn('похожие записи',b.locator('.review').inner_text())
        self.assertEqual(len(data(b)['weights']),22)
        b.click('[data-act=review-'+choice+']')
        sync_pair(self.s,a,b)
        for p in (a,b):
            p.reload()
            p.wait_for_timeout(200)
            self.assertEqual(p.locator('.review').count(),0)
            self.assertEqual(len(data(p)['weights']),21 if choice=='one' else 22)
        self.assertEqual(len(self.s.items()),23 if choice=='one' else 24)

    def test_equal_weights_two_distinct_measurements(self):
        self._weight_pair('both')

    def test_equal_weights_one_measurement(self):
        self._weight_pair('one')

    def test_save_while_ack_overlaps_restores_one_copy(self):
        a,b=self.family()
        self.s.online(b,'B',False)
        take(b)
        self.s.drop.add('B')
        self.s.online(b,'B')
        b.wait_for_timeout(400)
        self.assertNotIn('B',self.s.drop)
        self.s.online(b,'B',False)
        go(b,'pet/one')
        b.click('[data-act=untake]')
        self.assertEqual(count(b),0)
        sync_pair(self.s,a,b)
        for p in (a,b):
            self.assertEqual(count(p),0)
            self.assertEqual(len(data(p)['records'][0]['events']),2)

    def test_recovery_of_interrupted_page_before_parent(self):
        # 1001 weights before the latest version of their parent and before a reload.
        self.seed['weights']=[dict(id='x'+str(i),pet='one',date=datetime.date.today().isoformat(),kg=6)
                              for i in range(1001)]
        a=self.s.visit(self.browser,'A',self.seed)
        self.s.exchange(a,'A')
        go(a,'pet/one/edit')
        a.fill('#pet-form [name=name]','Лисёнок')
        a.locator('#pet-form button[type=submit]').click()
        self.s.exchange(a,'A')
        b=self.s.visit(self.browser,'B')
        b.evaluate("""()=>{const f=window.fetch;window.fetch=(...args)=>{
          if(args[0]==='/api/sync' && JSON.parse(args[1].body).since>0)
            return Promise.resolve(new Response('{}',{status:503}));
          return f(...args);
        }}""")
        self.s.join(a,b,first_page_only=True)
        self.assertEqual(len(data(b)['pets']),0)
        self.assertEqual(len(data(b)['weights'])+len(data(b)['records']),1000)
        self.assertEqual(b.locator('[data-act=review-link]').count(),0)
        b.reload()
        self.s.exchange(b,'B')
        self.assertEqual(len(data(b)['weights']),1001)
        self.assertEqual(len(data(b)['records']),1)
        self.assertEqual(data(b)['pets'][0]['name'],'Лисёнок')
        self.assertEqual(len(self.s.items()),1003)
        self.assertEqual(b.locator('.review').count(),0)

    def test_return_to_original_value_after_lost_answer(self):
        a,b=self.family()
        self.s.online(b,'B',False)
        def change(name):
            go(b,'pet/one/edit')
            b.fill('#pet-form [name=name]',name)
            b.locator('#pet-form button[type=submit]').click()
            go(b)
        change('Новое имя')
        self.s.drop.add('B')
        self.s.online(b,'B')
        b.wait_for_timeout(450)
        self.assertNotIn('B',self.s.drop)
        self.assertEqual(next(x['data']['name'] for x in self.s.items() if x['kind']=='pet'),'Новое имя')
        self.s.online(b,'B',False)
        change('Лиса')
        self.assertEqual(data(b)['pets'][0]['name'],'Лиса')
        b.reload()
        sync_pair(self.s,a,b)
        self.assertEqual(data(b)['pets'][0]['name'],'Лиса')
        self.assertEqual(data(a)['pets'][0]['name'],'Лиса')

if __name__ == '__main__':
    unittest.main(verbosity=2)

