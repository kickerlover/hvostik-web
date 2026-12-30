import datetime
import unittest
from local_browser import run,go,data,sync_pair,queue
from test_archive import seed,close


def care(p):
    go(p,'pet/one')
    p.get_by_role('button',name='Ежедневные дела',exact=True).click()
    p.wait_for_selector('#opt-feeding')


def command(p,name):
    p.locator('[data-panel="'+name+'"]').first.click()


def submit(p):
    p.click('.panel-view button[type=submit]')


def stock(p):
    command(p,'stock')
    command(p,'new-stock')
    p.fill('#s-title','Гранулы')
    p.select_option('#s-unit','кг')
    p.fill('#s-start','3')
    p.fill('#s-threshold','2')
    submit(p)
    p.wait_for_selector('#stock-op')


class Care(unittest.TestCase):
    def test_stock_explicit_movement_undo_and_return_meal(self):
        with run() as (b,s):
            d=seed()
            a,q=s.family(b,d,size=(320,612))
            care(a)
            stock(a)
            a.select_option('#s-method','use')
            a.select_option('#s-op-unit','г')
            a.fill('#s-number','1')
            submit(a)
            self.assertIn('не совпали',a.inner_text('#panel-error'))
            for n in (2,1):
                a.select_option('#s-op-unit','кг')
                a.select_option('#s-method','use')
                a.fill('#s-number','1')
                submit(a)
                self.assertIn(f'{n} кг',a.inner_text('.panel-view h4'))
                self.assertEqual(a.locator('.row-link').count(),1)
            for _ in range(2):
                command(a,'void-stock')
            self.assertFalse(a.locator('.row-link').count())
            self.assertIn('3 кг',a.inner_text('.panel-view h4'))
            close(a)
            care(a)
            a.check('#opt-feeding')
            command(a,'meals')
            command(a,'feed')
            a.fill('#meal-qty','1')
            a.select_option('#meal-unit','кг')
            a.select_option('#meal-use',index=1)
            submit(a)
            self.assertEqual(a.locator('.row-link').count(),1)
            command(a,'undo-meal')
            command(a,'refund')
            self.assertEqual(a.locator('.row-link').count(),0)
            sync_pair(s,a,q)
            care(q)
            command(q,'stock')
            self.assertIn('3 кг',q.inner_text('.panel-view'))
            self.assertFalse(queue(q))

    def test_two_offline_meals_one_plan(self):
        with run() as (b,s):
            a,q=s.family(b,seed())
            care(a)
            a.check('#opt-feeding')
            command(a,'meals')
            for name in ['Завтрак','Ужин']:
                command(a,'meal-plan')
                a.fill('#meal-title',name)
                submit(a)
            close(a)
            sync_pair(s,a,q)
            for p,tag in [(a,'A'),(q,'B')]:
                s.online(p,tag,False)
                care(p)
                command(p,'meals')
                p.locator('.line',has_text='Завтрак').locator('[data-panel=feed]').click()
                submit(p)
                close(p)
            sync_pair(s,a,q)
            care(a)
            command(a,'meals')
            command(a,'join-meals')
            self.assertIn('Ужин',a.inner_text('.panel-view'))
            close(a)
            sync_pair(s,a,q)
            for p in (a,q):
                meals=[r for r in data(p)['records'] if r['type']=='meal' and not r['ext']['care'].get('duplicateOf')]
                self.assertEqual(len(meals),1)
                self.assertEqual(sorted(meals[0]['ext']['care']['authors']),['Участник А','Участник Б'])

    def test_walk_with_midnight_and_other_finisher(self):
        with run() as (b,s):
            a,q=s.family(b,seed())
            a.evaluate("window.routes=0;Object.defineProperty(navigator,'geolocation',{get(){window.routes++;throw new Error('location')}})")
            go(a)
            self.assertFalse(a.locator('[data-act=care][data-v=walks]').count())
            care(a)
            self.assertFalse(a.is_checked('#opt-walks'))
            self.assertFalse(a.locator('[data-panel=walks]').count())
            a.check('#opt-walks')
            command(a,'walks')
            command(a,'past')
            a.fill('#walk-start','2026-03-26T23:50')
            a.fill('#walk-end','2026-03-26T00:10')
            submit(a)
            self.assertIn('после начала',a.inner_text('#panel-error'))
            a.fill('#walk-end','2026-03-27T00:10')
            submit(a)
            self.assertIn('20 мин',a.inner_text('.panel-view'))
            self.assertEqual(a.evaluate('window.routes'),0)
            command(a,'start')
            a.reload()
            sync_pair(s,a,q)
            care(q)
            command(q,'walks')
            command(q,'finish')
            submit(q)
            sync_pair(s,a,q)
            rows=[r for r in data(a)['records'] if r['type']=='walk']
            self.assertEqual(len(rows),2)
            self.assertTrue(all(r['ext']['care']['end']>=r['ext']['care']['start'] for r in rows))
            self.assertIn('Участник Б',[r['ext']['care']['endedBy'] for r in rows])

    def test_planned_amount_user_choice_and_single_stock_movement(self):
        with run() as (b,s):
            a,q=s.family(b,seed())
            care(a)
            stock(a)
            close(a)
            care(a)
            a.check('#opt-feeding')
            command(a,'meals')
            command(a,'meal-plan')
            a.fill('#meal-title','Завтрак')
            a.fill('#meal-qty','0,3')
            a.select_option('#meal-unit','кг')
            a.fill('#meal-note','Любимая миска')
            self.assertFalse(a.locator('#meal-use').count())
            submit(a)
            close(a)
            sync_pair(s,a,q)
            for p,tag in [(a,'A'),(q,'B')]:
                s.online(p,tag,False)
                care(p)
                command(p,'meals')
                p.locator('.line',has_text='Завтрак').locator('[data-panel=feed]').click()
                self.assertEqual(p.input_value('#meal-qty'),'0,3')
                self.assertEqual(p.input_value('#meal-unit'),'кг')
                self.assertEqual(p.input_value('#meal-note'),'Любимая миска')
                self.assertEqual(p.input_value('#meal-use'),'')
                if p==q:
                    p.select_option('#meal-use',index=1)
                submit(p)
                close(p)
            s.drop.add('B')
            s.online(q,'B')
            q.wait_for_timeout(480)
            q.reload()
            sync_pair(s,a,q)
            care(a)
            command(a,'meals')
            command(a,'join-meals')
            a.locator('[data-panel=keep-meal]',has_text='Гранулы').click()
            close(a)
            sync_pair(s,a,q)
            for p in (a,q):
                p.reload()
                care(p)
                command(p,'stock')
                self.assertIn('2,7 кг',p.inner_text('.panel-view'))
                close(p)
            care(q)
            command(q,'meals')
            command(q,'undo-meal')
            command(q,'refund')
            close(q)
            sync_pair(s,a,q)
            care(a)
            command(a,'stock')
            self.assertIn('3 кг',a.inner_text('.panel-view'))
            self.assertFalse(s.errors,s.errors)

    def test_two_starts_then_two_finishes_leave_one_closed_interval(self):
        with run() as (b,s):
            d=seed()
            d['pets'][0]['ext']=dict(walks=True)
            a,q=s.family(b,d)
            for p,tag in [(a,'A'),(q,'B')]:
                s.online(p,tag,False)
                care(p)
                command(p,'walks')
                command(p,'start')
                close(p)
            s.exchange(q,'B')
            sync_pair(s,a,q)
            care(q)
            command(q,'walks')
            self.assertEqual(q.locator('[data-panel=keep-walk]').count(),2)
            command(q,'keep-walk')
            close(q)
            sync_pair(s,a,q)
            for p,tag in [(a,'A'),(q,'B')]:
                s.online(p,tag,False)
                care(p)
                command(p,'walks')
                command(p,'finish')
                p.fill('#walk-note','Отметка '+tag)
                submit(p)
                close(p)
            s.exchange(a,'A')
            s.exchange(q,'B',allow_pending=True)
            q.wait_for_selector('[data-act=review-remote]')
            self.assertIn('Отметка A',q.inner_text('.review'))
            self.assertIn('Отметка B',q.inner_text('.review'))
            q.click('[data-act=review-remote]')
            sync_pair(s,a,q)
            a.reload()
            q.reload()
            sync_pair(s,a,q)
            for p in (a,q):
                rows=[r for r in data(p)['records'] if r['type']=='walk' and not r['ext']['care'].get('voided')]
                self.assertEqual(len(rows),1)
                self.assertEqual(rows[0]['note'],'Отметка A')
                self.assertIn('end',rows[0]['ext']['care'])
                self.assertFalse(queue(p))

    def test_shared_stock_movements_and_trip_survive_deleting_either_profile(self):
        from test_edit_events import offset
        from test_backup import download
        from local_browser import SNAP
        for deleted,remaining in [('one','two'),('two','one')]:
            with self.subTest(deleted=deleted),run() as (b,s):
                d=seed()
                d['records']=[]
                def row(id,pet,kind,care):
                    d['records'].append(dict(id=id,pet=pet,type=kind,date=offset(),title=kind,created=100+len(d['records']),
                        note='Личная заметка о кормлении' if kind=='meal' else '',ext={'care':care}))
                row('shared','one','stock',dict(unit='г',initial=300000,threshold=10000,shared=True))
                row('buy','one','stockOp',dict(stockId='shared',unit='г',amount=100000,method='add'))
                row('ate1','one','meal',dict(stockId='shared',unit='г',amount=20000,time='08:00'))
                row('ate2','two','meal',dict(stockId='shared',unit='г',amount=30000,time='09:00'))
                row('gone','one','meal',dict(stockId='shared',unit='г',amount=40000,time='09:00',voided=True))
                row('t','one','trip',dict(pets=['one','two'],end=offset(3),manual=[dict(id='bag',name='Сумка',packed=True,done=False)],
                    packed=[],done=[],snapshot='[]'))
                a,q=s.family(b,d)
                def amount(p):
                    return p.evaluate("""async k=>{
                      const {stockState}=await import('/care-data.js');
                      const db=JSON.parse(localStorage[k]).db;
                      const row=db.records.find(r=>r.id==='shared');
                      return row?stockState(db,row).amount:null;
                    }""",SNAP)
                self.assertEqual(amount(a),350000)
                go(a,'pet/'+deleted+'/edit')
                a.click('[data-act=del-pet]')
                a.click('[data-act=confirm-ok]')
                a.wait_for_selector('#sheet .sheet',state='detached')
                sync_pair(s,a,q)
                for p,tag in [(a,'A'),(q,'B')]:
                    p.reload()
                    s.exchange(p,tag)
                    self.assertEqual(amount(p),350000)
                    db=data(p)
                    self.assertEqual([x['id'] for x in db['pets']],[remaining])
                    self.assertTrue(all(x['pet']==remaining for x in db['records']))
                    place=next(r for r in db['records'] if r['type']=='trip')
                    self.assertEqual(place['ext']['care']['pets'],[remaining])
                    self.assertTrue(place['ext']['care']['manual'][0]['packed'])
                    self.assertEqual(sum(r['type']=='meal' and not r['ext']['care'].get('voided') for r in db['records']),1)
                    self.assertFalse(queue(p))
                go(a,'settings')
                shared=download(a)
                self.assertEqual(sum(r.get('note')=='Личная заметка о кормлении' and r['type']!='meal' for r in shared['records']),0)
                self.assertFalse(s.errors,s.errors)

    def test_signed_balance_after_concurrent_debits_and_live_walk_with_other_profile(self):
        for reversed_order in (False,True):
            with self.subTest(reversed_order=reversed_order),run() as (b,s):
                a,q=s.family(b,seed(),size=(320,612))
                care(a)
                a.check('#opt-walks')
                stock(a)
                sync_pair(s,a,q)
                care(q)
                command(q,'stock')
                command(q,'item')
                pair=[(a,'A'),(q,'B')]
                if reversed_order:
                    pair.reverse()
                for p,tag in pair:
                    s.online(p,tag,False)
                    p.select_option('#s-method','use')
                    p.fill('#s-number','2')
                    submit(p)
                    self.assertIn('1 кг',p.inner_text('.panel-view h4'))
                fill=pair[0][0]
                fill.fill('#s-note','Проверить упаковку')
                fill.focus('#s-note')
                fill.evaluate("document.getElementById('s-note').setSelectionRange(2,7)")
                for p,tag in pair:
                    s.exchange(p,tag)
                sync_pair(s,a,q)
                for p,_ in pair:
                    self.assertIn('-1 кг',p.inner_text('.panel-view h4'))
                    self.assertIn('Сверьте движения',p.inner_text('.panel-view'))
                self.assertEqual(fill.input_value('#s-note'),'Проверить упаковку')
                self.assertEqual(fill.evaluate('let f=document.activeElement;[f.id,f.selectionStart,f.selectionEnd]'),['s-note',2,7])
                a.select_option('#s-method','set')
                a.fill('#s-number','5')
                submit(a)
                sync_pair(s,a,q)
                for p,_ in pair:
                    self.assertIn('5 кг',p.inner_text('.panel-view h4'))
                    self.assertNotIn('Сверьте движения',p.inner_text('.panel-view'))
                    close(p)
                    care(p)
                    command(p,'walks')
                command(a,'start')
                sync_pair(s,a,q)
                self.assertTrue(q.is_visible('[data-panel=finish]'))
                command(q,'finish')
                submit(q)
                sync_pair(s,a,q)
                self.assertTrue(a.is_visible('[data-panel=start]'))
                self.assertEqual(a.locator('[data-panel=cancel-walk]').count(),1)
                self.assertFalse(s.errors,s.errors)
