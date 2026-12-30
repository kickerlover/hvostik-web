import unittest
from local_browser import run,go,data,sync_pair
from test_care import care,command,submit
from test_edit_events import seed,offset,deadlines,save

class Groom(unittest.TestCase):
    def test_variant_does_not_copy_money_or_duplicate_other_series(self):
        with run() as (b,s):
            d=seed()
            d['records'][0].update(cost=450)
            d['records'].append(dict(id='other',pet='one',type='groom',title='Груминг',date=offset(-7),months=1))
            p=s.visit(b,'A',d,size=(320,568),offline=True)
            care(p)
            command(p,'templates')
            p.click('[data-panel=remember][data-v=nails]')
            submit(p)
            command(p,'repeat-groom')
            self.assertEqual(p.input_value('#f-cost'),'')
            self.assertEqual(p.input_value('#f-series'),'nails')
            save(p)
            self.assertEqual(len(deadlines(p)),2)
            self.assertEqual(sum(r.get('cost',0) for r in data(p)['records']),450)
            care(p)
            command(p,'templates')
            self.assertEqual(p.locator('[data-panel=remember][data-v=nails]').count(),0)
            command(p,'drop-template')
            command(p,'remove-keep')
            self.assertEqual(len(deadlines(p)),2)
            self.assertFalse(s.errors,s.errors)

    def test_date_exception_two_phones(self):
        with run() as (b,s):
            d=seed()
            d['records'][0].update(season='11-2')
            a,q=s.family(b,d)
            target=str(int(offset()[:4])+1)+'-03-01'
            go(a,'pet/one')
            a.locator('[data-act=move-when]').first.click()
            a.fill('#move-to',target)
            submit(a)
            self.assertIn('01.11.',a.inner_text('[data-panel=choose-season]'))
            command(a,'choose-date')
            sync_pair(s,a,q)
            for p in (a,q):
                p.reload()
                p.wait_for_selector('.shell')
                r=data(p)['records'][0]
                self.assertEqual(r.get('snooze'),target)
                self.assertEqual(r['ext']['moves'][-1]['to'],target)
            self.assertFalse(s.errors,s.errors)

    def test_booking_and_earlier_date(self):
        with run() as (b,s):
            p=s.visit(b,'A',seed(),offline=True)
            care(p)
            command(p,'templates')
            command(p,'appointment')
            p.fill('#book-title','Подстричь')
            p.fill('#book-day',offset(18))
            submit(p)
            p.locator('.pv-soon [data-act=move-when]').first.click()
            p.fill('#move-to',offset(6))
            submit(p)
            command(p,'choose-date')
            self.assertIn(['Подстричь',6],[r[:2] for r in deadlines(p)])
            self.assertFalse(s.errors,s.errors)
