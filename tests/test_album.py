import unittest,json
from local_browser import run,go,data
from test_archive import seed,archive,attach,close,fake_image
from test_care import command

def album(p):
    go(p,'pet/one')
    p.click('[data-act=pv-tab][data-v=pass]')
    p.click('[data-act=album]')
    p.wait_for_selector('#album-year')
    if p.input_value('#album-year')!='2026': p.select_option('#album-year','2026')

class Album(unittest.TestCase):
    def test_select_reorder_then_lost_cover(self):
        with run() as (b,s):
            p=s.visit(b,'A',seed(),offline=True,size=(320,612))
            before=data(p)
            archive(p)
            for day in ['2025-12-30','2026-03-19','2026-03-24','2026-05-01']:
                attach(p,fake_image(p),date=day)
            close(p)
            album(p)
            self.assertEqual(p.locator('.album-photo').count(),3)
            cover=p.locator('.album-photo').first.get_attribute('value')
            for el in p.locator('.album-photo').all():el.check()
            p.uncheck('#month-3')
            self.assertEqual(p.locator('.album-pick:visible').count(),1)
            p.check('#month-3')
            p.click('#album-choose [type=submit]')
            p.locator('.album-panel input').first.fill('Подпись домашнего альбома')
            p.locator('[data-panel=omit]').nth(1).click()
            command(p,'later')
            command(p,'save-album')
            p.wait_for_selector('.album-page')
            self.assertEqual(p.locator('.album-page').count(),2)
            self.assertIn('Подпись домашнего',p.locator('.album-page').last.inner_text())
            self.assertNotIn('Короткая заметка',p.inner_text('.panel-view'))
            close(p)
            p.reload()
            album(p)
            command(p,'preview')
            self.assertEqual(p.locator('.album-page').count(),2)
            close(p)
            archive(p)
            p.click('[data-panel=open][data-v="'+cover+'"]')
            command(p,'drop')
            command(p,'delete')
            p.wait_for_selector('#archive-list')
            close(p)
            album(p)
            self.assertIn('Исключено недоступных',p.inner_text('.panel-view'))
            command(p,'preview')
            self.assertEqual(p.locator('.album-page').count(),1)
            self.assertTrue(p.locator('.album-cover b').is_visible())
            self.assertEqual(data(p),before)
            self.assertFalse(s.errors,s.errors)
