import json
import unittest
from local_browser import run,go,data,sync_pair
from test_care import care,command,submit
from test_archive import seed,close
from test_edit_events import save,hist
from test_backup import download

def add(p,name,address):
    command(p,'create-branch')
    p.fill('#clinic-name',name)
    p.fill('#clinic-address',address)
    p.fill('#clinic-phone','+7 (000) 000-00-00')
    p.fill('#clinic-hours','С утра')
    p.fill('#clinic-notes','Местный комментарий')
    submit(p)

class Clinics(unittest.TestCase):
    def test_only_shared_name_and_offline_archive(self):
        with run() as (b,s):
            d=seed()
            a,q=s.family(b,d,size=(320,612))
            care(a)
            command(a,'clinics')
            for addr in ('Тестовая 1','Тестовая 2'):
                add(a,'Пример',addr)
                self.assertEqual(a.get_attribute('.panel-view a','href'),'tel:+70000000000')
                command(a,'all-branches')
            add(a,'пример','тестовая 1')
            self.assertIn('уже есть',a.inner_text('#panel-error'))
            close(a)
            a.click('.fab')
            a.click('[data-act=sheet-type][data-v=visit]')
            a.fill('#f-title','Новый осмотр')
            a.select_option('#f-branch',label='Пример · Тестовая 2')
            self.assertEqual(a.input_value('#f-clinic'),'Пример')
            save(a)
            sync_pair(s,a,q)
            go(a,'settings')
            for book in (data(a),data(q),download(a)):
                dump=json.dumps(book,ensure_ascii=False)
                self.assertIn('Пример',dump)
                for local in ['Тестовая','000-00-00','Местный комментарий','С утра']:
                    self.assertNotIn(local,dump)
            hist(q)
            self.assertFalse(q.locator('.history-entry [data-v=clinics]').count())
            hist(a)
            a.click('.history-entry [data-v=clinics]')
            self.assertIn('Тестовая 2',a.inner_text('.panel-view'))
            command(a,'hide-branch')
            close(a)
            s.blocked.add('A')
            a.reload()
            hist(a)
            a.click('.history-entry [data-v=clinics]')
            self.assertIn('Тестовая 2',a.inner_text('.panel-view'))
            self.assertIn('в архиве',a.inner_text('.panel-view'))
            self.assertFalse(s.errors,s.errors)
