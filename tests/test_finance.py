import datetime
import unittest
from local_browser import run,go,data,sync_pair
from test_care import command,submit
from test_archive import seed,close
from test_edit_events import offset

def report(p):
    go(p,'settings')
    p.click('[data-act=care][data-v=expense]')
    p.wait_for_selector('#finance-total')

def value(p):
    return ''.join(p.inner_text('#finance-total').split())

def event(d):
    d['records'][0].update(date=offset(),cost=450)
    d['records']+=[dict(type='groom',id='old',title='Шерсть',date=offset(),pet='one'),
                   dict(type='visit',id='free',title='Консультация',date=offset(),pet='one',cost=0,ext=dict(knownCost=True))]
    return d

class Finance(unittest.TestCase):
    def test_expense_and_correction_from_second_device(self):
        with run() as (b,s):
            a,q=s.family(b,event(seed()),size=(320,568))
            report(a)
            self.assertEqual(value(a),'450₽')
            self.assertIn('без цены 1 · бесплатно 1',a.inner_text('.panel-view'))
            command(a,'add-expense')
            a.fill('#expense-title','Стрижка')
            a.select_option('#expense-category','Уход')
            a.select_option('#expense-link','old')
            a.fill('#expense-value','1 500')
            a.click('#expense-edit [type=submit]')
            self.assertEqual(value(a),'1950₽')
            self.assertIn('без цены 0 · бесплатно 1',a.inner_text('.panel-view'))
            a.select_option('#period-unit','month')
            command(a,'month')
            self.assertIn('Стрижка',a.inner_text('#finance-lines'))
            sync_pair(s,a,q)
            report(q)
            command(q,'edit-expense')
            q.fill('#expense-value','1500,32')
            q.click('#expense-edit [type=submit]')
            close(q)
            sync_pair(s,a,q)
            self.assertEqual(value(a),'1950,32₽')
            self.assertEqual(a.input_value('#period-unit'),'month')
            self.assertIn('Стрижка',a.inner_text('#finance-lines'))
            self.assertTrue(a.is_visible('[data-panel=all-months]'))
            close(a)
            report(a)
            self.assertEqual(value(a),'1950,32₽')
            command(a,'edit-expense')
            command(a,'cancel-expense')
            command(a,'void-expense')
            close(a)
            sync_pair(s,a,q)
            report(q)
            self.assertEqual(value(q),'450₽')
            self.assertIn('без цены 1',q.inner_text('.panel-view'))
            self.assertFalse(s.errors,s.errors)

    def test_range_weight_table_and_narrow_display(self):
        with run() as (b,s):
            d=event(seed())
            d['weights']=[dict(id='w'+str(i),pet='one',date=offset(-i),kg=7+i*.1) for i in range(13)]
            d['weights'].append(dict(id='other',pet='two',date=offset(),kg=25))
            p=s.visit(b,'A',d,size=(320,568),offline=True)
            go(p,'pet/one')
            p.click('[data-act=pv-tab][data-v=pass]')
            p.click('[data-act=care][data-v=weight]')
            for n in (13,12,1,0):
                p.select_option('#period-unit','custom')
                p.fill('#period-from',offset(1-n if n else -20))
                p.fill('#period-to',offset(0 if n else -18))
                p.click('#finance-filter [type=submit]')
                self.assertEqual(p.locator('.numbers-table tbody tr').count(),n)
                self.assertEqual(p.locator('.panel-view .chart circle').count(),n if n>1 else 0)
                self.assertNotIn('25 кг',p.inner_text('.panel-view'))
                self.assertLessEqual(p.eval_on_selector('.panel-view','e=>e.scrollWidth-e.clientWidth'),1)
            close(p)
            report(p)
            p.select_option('#period-unit','quarter')
            self.assertIn('450',p.inner_text('#finance-total'))
            self.assertNotIn('Infinity',p.inner_text('.panel-view'))
            self.assertFalse(s.errors,s.errors)
