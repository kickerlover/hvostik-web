"""Проверка правок, серий, планов визитов и обратимых действий на локальной базе."""
import unittest
from datetime import date, timedelta
from local_browser import run, data, go, journal, sync_pair, day, queue

def offset(n=0):
    return (date.today()+timedelta(days=n)).isoformat()

def seed():
    d=journal(offset())
    d.update(records=[dict(id='nails',pet='one',type='groom',title='Стрижка когтей',date=offset(-7),repDays=7)],
             weights=[dict(id='scale',pet='one',date=offset(-1),kg=7.15)])
    return d

def hist(p):
    go(p,'pet/one')
    p.click('[data-act=pv-tab][data-v=hist]')

def save(p,preview=False):
    p.click('#add-form button[type=submit]')
    if preview:
        p.wait_for_selector('.edit-preview')
        p.click('#add-form button[type=submit]')
    p.wait_for_selector('#add-form',state='detached')

def deadlines(p):
    return p.evaluate("""async()=>{const {upcomingAt,parseIso}=await import('/calendar.js');
    const d=new Date();d.setHours(12,0,0,0);return upcomingAt(JSON.parse(localStorage['hvostik:journal:v2']).db,d)
      .map(x=>[x.title,x.d,x.id])}""")

class EditEvents(unittest.TestCase):
    def setUp(self):
        env=run()
        self.browser,self.s=env.__enter__()
        self.addCleanup(env.__exit__,None,None,None)

    def visit(self,rows=None):
        return self.s.visit(self.browser,'A',rows or seed(),size=(320,568),offline=True)

    def test_move_then_undo_last_after_restart(self):
        p=self.visit()
        p.click('[data-act=snooze]')
        self.assertEqual(deadlines(p)[0][1],1)
        p.reload()
        hist(p)
        p.click('.moves summary')
        self.assertIn('завтра',p.inner_text('.moves'))
        p.click('.history-tools [data-act=undo-entry]')
        self.assertEqual(deadlines(p)[0][1],0)
        self.assertEqual(len(data(p)['records']),1)
        self.assertTrue(data(p)['records'][0]['ext']['moves'][0]['cancelledAt'])
        self.assertEqual(p.locator('.history-tools [data-act=undo-entry]').count(),0)

    def test_done_correction_redo_and_repeated_sync(self):
        a,b=self.s.family(self.browser,seed())
        self.s.online(a,'A',False)
        go(a,'')
        a.click('[data-act=done]')
        a.wait_for_selector('#toast button')
        self.assertEqual(deadlines(a)[0][1],7)
        a.click('#toast [data-act=undo-entry]')
        self.assertEqual(deadlines(a)[0][1],0)
        sync_pair(self.s,a,b)
        self.assertEqual(deadlines(b)[0][1],0)
        hist(b)
        self.assertEqual(b.locator('.history-entry [data-act=del-record]').count(),1)
        go(b,'')
        b.click('[data-act=done]')
        b.wait_for_selector('#toast button')
        sync_pair(self.s,a,b)
        self.assertEqual(len(data(a)['records']),2)
        self.assertEqual(deadlines(a)[0][1],7)
        self.assertFalse(self.s.errors)

    def test_series_rename_and_explicit_disable(self):
        p=self.visit()
        def add(choice):
            p.click('.fab')
            p.click('[data-act=sheet-type][data-v=groom]')
            p.fill('#f-title','Подстричь когти')
            p.select_option('#f-series',choice)
        add('nails')
        p.click('[data-act=sheet-months][data-v="1"]')
        save(p)
        self.assertEqual(len(deadlines(p)),1)
        self.assertEqual(deadlines(p)[0][0],'Подстричь когти')
        last=deadlines(p)[0][2]
        add('')
        p.click('[data-act=sheet-rep][data-v=none]')
        save(p)
        self.assertEqual(deadlines(p)[0][2],last)
        add(last)
        p.click('[data-act=sheet-rep][data-v=none]')
        p.click('#add-form button[type=submit]')
        self.assertTrue(p.locator('#f-series[aria-invalid=true]').count())
        p.click('[data-act=keep-series][data-v=stop]')
        save(p)
        p.reload()
        p.wait_for_selector('.pcard')
        self.assertEqual(deadlines(p),[])
        self.assertFalse(self.s.errors)

    def test_correct_weight_and_search_deep_after_exchange(self):
        d=seed()
        for i in range(25):
            d['records'].append(dict(id='vis'+str(i),pet='one',type='visit',date=offset(-i),title='Визит',meds='СЁМГА   и вода' if i==24 else ''))
        a,b=self.s.family(self.browser,d)
        hist(a)
        a.fill('#history-q','семга и')
        self.assertEqual(a.locator('.history-entry').count(),1)
        self.assertIn('СЁМГА',a.inner_text('.match'))
        a.click('.history-entry [data-act=edit-entry]')
        a.fill('#f-meds','Новая строка')
        save(a)
        self.assertEqual(a.input_value('#history-q'),'семга и')
        self.assertFalse(a.locator('.history-entry').count())
        a.click('[data-act=reset-history]')
        a.click('[data-act=pv-filter][data-v=weight]')
        a.click('[data-act=edit-entry][data-id=scale]')
        a.fill('#f-kg','7,25')
        save(a)
        sync_pair(self.s,a,b)
        b.reload()
        hist(b)
        weights=data(b)['weights']
        self.assertEqual([(w['id'],w['kg']) for w in weights],[('scale',7.25)])
        self.assertEqual(weights[0]['ext']['revision'],2)
        b.fill('#history-q','новая')
        self.assertEqual(b.get_attribute('.history-entry','data-entry'),'vis24')
        self.assertFalse(self.s.errors)

    def test_two_planned_visits_are_separate_from_facts(self):
        p=self.visit()
        go(p,'pet/one')
        for h in ('10:00','16:00'):
            p.click('.fab')
            p.click('[data-act=sheet-type][data-v=visit]')
            p.click('[data-act=visit-mode][data-v=plan]')
            p.fill('#f-title','Консультация')
            p.fill('#f-date',offset(2))
            p.fill('#f-time',h)
            p.fill('#f-clinic','Клиника '+h)
            save(p)
        plans=[r for r in data(p)['records'] if r.get('ext',{}).get('planned')]
        self.assertEqual(len(plans),2)
        p.click('[data-act=pv-tab][data-v=pass]')
        self.assertNotIn('Консультация',p.inner_text('.pv-pass'))
        p.click('[data-act=pv-tab][data-v=todo]')
        first,second=[r['id'] for r in plans]
        p.click(f'[data-act=edit-entry][data-id="{first}"]')
        p.fill('#f-date',offset(3))
        save(p,True)
        self.assertEqual([x[1] for x in deadlines(p)],[0,2,3])
        p.click(f'[data-act=cancel-visit][data-id="{first}"]')
        p.click('[data-act=confirm-ok]')
        p.click(f'[data-act=done][data-id="{second}"]')
        p.fill('#f-cost','457,95')
        p.fill('#f-concl','Осмотрено')
        p.fill('#f-next',offset(7))
        save(p)
        self.assertEqual([x[1] for x in deadlines(p)],[0,7])
        self.assertEqual(sum(r.get('cost',0) for r in data(p)['records']),457.95)
        self.assertEqual(len([r for r in data(p)['records'] if r.get('sourceId')==second]),1)
        self.assertFalse(self.s.errors)
