import datetime
import unittest
from local_browser import SNAP, add_weight, data, go, journal, run
from test_backup import file_for

class Inspection(unittest.TestCase):
    def test_only_read_and_never_prepare_replacement(self):
        with run() as (b,s):
            d=journal(datetime.date.today().isoformat())
            p=s.visit(b,'A',d,offline=True,size=(320,568))
            add_weight(p,'9,2')
            go(p,'settings')
            before=p.evaluate('k=>localStorage[k]',SNAP)
            start=len(s.calls)
            bad=dict(d,weights=[dict(d['weights'][0],kg=0),dict(d['weights'][1],date='2026-02-29')])
            for raw,words in [(d,['Формат 1','20 взвешиваний','Последняя дата']),
                              ({'app':'other'},['Нужен файл']), (dict(d,demo=True),['пример']),
                              (bad,['вес должен','несуществующая дата']), (b'{',['Не удалось прочитать'])]:
                with p.expect_file_chooser() as picker:
                    p.click('[data-act=inspect]')
                picker.value.set_files(file_for(raw))
                p.wait_for_selector('#inspect-details')
                for word in words:
                    self.assertIn(word,p.inner_text('#inspect-details'))
                self.assertFalse(p.locator('#sheet [data-act=confirm-ok]').count())
                if raw is d:
                    p.select_option('#inspect-row','1')
                    self.assertIn('кг',p.inner_text('#inspect-preview'))
                p.keyboard.press('Escape')
                p.wait_for_selector('#inspect-details',state='detached')
                self.assertEqual(p.evaluate('k=>localStorage[k]',SNAP),before)
            self.assertEqual(len([c for c in s.calls[start:] if c[1]=='sync']),0)
            self.assertEqual(data(p)['weights'][-1]['kg'],9.2)
