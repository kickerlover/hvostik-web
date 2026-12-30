import json
import unittest
from local_browser import run,go,data,queue,sync_pair
from test_archive import seed,close,fake_image
from test_edit_events import deadlines
from test_care import command

def open_import(p,which='batch',text=None):
    go(p,'pet/one')
    p.click('[data-act=pv-tab][data-v=pass]')
    p.click('.scan-choices summary')
    p.click('[data-act=scan-'+which+']')
    if text:
        p.click('.paste-import summary')
        p.fill('#raw-lines',text)
        p.click('#import-text [type=submit]')
        p.wait_for_selector('#import-rows')

def confirm(p):
    p.check('#import-pet')
    p.click('#import-rows [type=submit]')

class ScanImport(unittest.TestCase):
    def test_require_schedule_and_save_only_selected(self):
        text='\n'.join(['Дата визита: 15.03.2026','Причина обращения: Пример осмотра','Заключение: Сверка',
            'Договор №','НЕ-ПЕРЕДАВАТЬ-123','Адрес:','Пример закрытой строки','Назначения:',
            'Пункт А, с 08.03.2026, 2 раза в день, 5 дней','Пункт Б, с 08.03.2026, 1 раз в день',
            'Повторный визит 11.03.2030'])
        with run() as (b,s):
            a,q=s.family(b,seed(),size=(320,612))
            open_import(a,text=text)
            self.assertEqual(a.locator('.candidate').count(),4)
            self.assertEqual(a.input_value('#scan-days-2'),'')
            self.assertEqual(a.input_value('#scan-count-1'),'2')
            self.assertEqual(a.input_value('#scan-date-0'),'2026-03-15')
            a.check('#choose-2')
            confirm(a)
            self.assertIn('длительность',a.inner_text('#panel-error'))
            self.assertFalse(queue(a))
            a.uncheck('#choose-2')
            a.check('#choose-0')
            confirm(a)
            rows=data(a)['records']
            self.assertEqual(len(rows),2)
            self.assertFalse([r for r in rows if r['type']=='course'])
            a.check('#choose-1')
            confirm(a)
            self.assertIn('подтвердите',a.inner_text('#panel-error'))
            a.check('#import-schedule')
            confirm(a)
            close(a)
            sync_pair(s,a,q)
            rows=data(q)['records']
            self.assertEqual(len(rows),3)
            self.assertEqual(len([r for r in rows if r['type']=='course']),1)
            for private in ['НЕ-ПЕРЕДАВАТЬ','закрытой строки']:
                self.assertNotIn(private,json.dumps(rows,ensure_ascii=False))
            open_import(a,text=text)
            self.assertIn('совпадение',a.locator('.candidate').first.inner_text())
            a.check('#choose-0')
            a.check('#choose-1')
            confirm(a)
            self.assertEqual(len(data(a)['records']),3)
            self.assertFalse(s.errors,s.errors)

    def test_local_passport_ambiguous_year_existing_and_rescan(self):
        text='\n'.join(['Владелец: скрыто','Закрытая строка','Вакцинации',
                    'Вакцина А 11.02.2025; серия 1','Вакцина Б 15.06.2025; серия 2','Вакцина В 08.11.26'])
        fake="window.Tesseract={createWorker:async()=>({recognize:async()=>({data:{text:"+json.dumps(text)+"}})})}"
        with run() as (b,s):
            d=seed()
            d['records'].append(dict(type='vaccine',title='Вакцина А',id='old',pet='one',date='2025-02-11',months=12))
            p=s.visit(b,'A',d,offline=True,init=fake)
            before=deadlines(p)
            open_import(p,'passport')
            p.set_input_files('#import-photo',fake_image(p))
            command(p,'rotate')
            p.locator('#doc-sel').press('Shift+ArrowLeft')
            command(p,'recognize')
            p.wait_for_selector('#import-rows')
            self.assertEqual(p.locator('.candidate').count(),3)
            self.assertEqual(p.input_value('#scan-date-2'),'')
            self.assertEqual(p.input_value('#match-0'),'old')
            p.check('#choose-2')
            confirm(p)
            self.assertIn('дату',p.inner_text('#panel-error'))
            p.uncheck('#choose-2')
            p.check('#choose-1')
            confirm(p)
            self.assertEqual(len(data(p)['records']),3)
            self.assertEqual(deadlines(p),before)
            close(p)
            p.reload()
            open_import(p,'passport',text)
            self.assertIn('совпадение',p.locator('.candidate').nth(1).inner_text())
            p.check('#choose-1')
            confirm(p)
            self.assertEqual(len(data(p)['records']),3)
            self.assertNotIn('Закрытая строка',json.dumps(data(p),ensure_ascii=False))
            self.assertFalse(s.errors,s.errors)

    def test_from_visit_preserve_manual_draft_exclude_other_pet_and_private_fields(self):
        from local_browser import fail_save,resume
        issue='Пункт второй, 3 дня'
        text='\n'.join(['Кличка: Снег','Заключение: Другой питомец','Кличка: Лиса',
            'Дата визита: 15.03.2026','Причина обращения: Пример осмотра','Заключение: Строка из документа',
            'Адрес:','Скрытая строка','Назначения:',issue,'Повторный визит: 18.06.2030'])
        fake="window.Tesseract={createWorker:async()=>({recognize:async()=>({data:{text:"+json.dumps(text)+"}})})}"
        with run() as (b,s):
            p=s.visit(b,'A',seed(),offline=True,init=fake)
            go(p,'pet/one')
            p.click('.fab')
            p.click('[data-act=sheet-type][data-v=visit]')
            for name,value in [('concl','Ручная пометка'),('note','Из формы'),('clinic','Пример'),('cost','132,15'),('next','2029-03-15')]:
                p.fill('#f-'+name,value)
            p.set_input_files('#doc-file',fake_image(p))
            p.click('[data-act=doc-ocr]')
            p.click('[data-act=scan-parts]')
            p.wait_for_selector('#import-rows')
            self.assertIn('Ручная пометка',p.input_value('#scan-concl-0'))
            self.assertEqual(p.input_value('#scan-date-0'),'2026-03-15')
            self.assertEqual(p.input_value('#scan-date-2'),'2029-03-15')
            self.assertFalse(p.is_checked('#keep-meds-0'))
            self.assertNotIn('Другой питомец',p.inner_text('#import-rows'))
            self.assertNotIn('Скрытая строка',p.inner_text('#import-rows'))
            p.check('#choose-0')
            fail_save(p)
            confirm(p)
            self.assertIn('Сохранение не завершилось',p.inner_text('#panel-error'))
            self.assertEqual(len(data(p)['records']),1)
            resume(p)
            confirm(p)
            p.wait_for_selector('#choose-0:disabled')
            self.assertEqual(len(data(p)['records']),2)
            v=data(p)['records'][1]
            self.assertEqual((v['concl'],v['cost'],v['ext']['clinic'],v['note']),
                             ('Ручная пометка',132.15,'Пример','Из формы'))
            self.assertFalse(v.get('meds'))
            self.assertFalse(v.get('nextDate'))
            self.assertFalse(p.evaluate("Object.keys(localStorage).some(k=>k.endsWith(':one:visit:new'))"))
            close(p)
            p.reload()
            s.exchange(p,'A')
            self.assertEqual(len(s.items()),4)
            self.assertTrue(all(x not in json.dumps(s.items(),ensure_ascii=False)
                                for x in [issue,'Скрытая строка','Другой питомец']))
            self.assertFalse(s.errors,s.errors)

    def test_confirm_new_distinct_passport_row_after_match(self):
        from test_backup import download
        text='Кличка: Рыжик\nВакцинации\nПосторонняя 02.03.2024\nКличка: Лиса\nВакцинации\nВакцина А 11.02.2025; серия 1'
        with run() as (b,s):
            d=seed()
            d['records'].append(dict(type='vaccine',title='Вакцина А',id='old',pet='one',date='2025-02-11',months=12))
            p=s.visit(b,'A',d,offline=True)
            before=deadlines(p)
            open_import(p,'passport',text)
            self.assertEqual(p.locator('.candidate').count(),1)
            self.assertEqual(p.input_value('#match-0'),'old')
            p.select_option('#match-0','')
            p.fill('#scan-date-0','2024-02-11')
            p.check('#choose-0')
            confirm(p)
            close(p)
            self.assertEqual(len(data(p)['records']),3)
            self.assertEqual(deadlines(p),before)
            go(p,'settings')
            copy=download(p)
            self.assertNotIn('Посторонняя',json.dumps(copy,ensure_ascii=False))
            self.assertEqual([r['date'] for r in copy['records'] if r['type']=='vaccine'],['2025-02-11','2024-02-11'])
            self.assertFalse(s.errors,s.errors)


    def test_printed_passport_and_visit_local_engine(self):
        from test_printed_document import printed_sheet
        with run() as (b,s):
            d=seed()
            d['records'].append(dict(type='vaccine',title='Вакцина Альфа',id='old',pet='one',date='2025-02-11',months=12))
            p=s.visit(b,'A',d,offline=True,size=(375,812))
            before=deadlines(p)
            def recognize(which,rows):
                open_import(p,which)
                p.set_input_files('#import-photo',printed_sheet(p,rows))
                command(p,'recognize')
                p.wait_for_selector('#import-rows',timeout=45000)
                self.assertEqual(p.locator('.candidate').count(),3,p.inner_text('.panel-view'))
            recognize('passport',['Вакцинации','Вакцина Альфа 11.02.2025','Вакцина Бета 15.06.2025','Вакцина Гамма 08.11.26'])
            self.assertEqual(p.input_value('#scan-date-2'),'')
            self.assertEqual(p.input_value('#scan-date-1'),'2025-06-15')
            self.assertEqual(p.input_value('#match-0'),'old')
            self.assertEqual(len(data(p)['records']),2)
            p.check('#choose-1')
            confirm(p)
            self.assertEqual(len(data(p)['records']),3)
            self.assertEqual(deadlines(p),before)
            close(p)
            recognize('batch',['Дата визита: 15.03.2026','Причина обращения: Осмотр','Заключение: Пример','Назначения:',
                               'Пункт Альфа, с 08.03.2026, 2 раза в день, 5 дней','Пункт Бета, с 08.03.2026, 1 раз в день'])
            self.assertEqual(p.input_value('#scan-date-0'),'2026-03-15')
            self.assertEqual(p.input_value('#scan-days-1'),'5')
            self.assertEqual(p.input_value('#scan-count-1'),'2')
            self.assertEqual(p.input_value('#scan-days-2'),'')
            close(p)
            self.assertEqual(len(data(p)['records']),3)
            self.assertFalse(s.errors,s.errors)
