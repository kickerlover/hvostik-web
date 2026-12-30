"""Check what the owner sees before export and what survives closing the visit form."""
import datetime
import json
import unittest

from local_browser import SNAP, add_weight, data, go, journal, queue, run
from test_backup import CONFIRM, PREVIOUS, choose, download, rows
from test_printed_document import printed_sheet


class PrivacyControls(unittest.TestCase):
    def setUp(self):
        stack = run()
        self.browser, self.w = stack.__enter__()
        self.addCleanup(stack.__exit__, None, None, None)
        self.seed = journal(datetime.date.today().isoformat())

    def notice(self, page, action):
        button = page.locator(action)
        self.assertTrue(button.is_enabled())
        hint = page.locator('#' + button.get_attribute('aria-describedby'))
        self.assertTrue(hint.is_visible())
        self.assertLess(hint.bounding_box()['y'], button.bounding_box()['y'])
        for word in ('без пароля', 'фото', 'чип', 'здоровь', 'вес', 'заметк', 'расход', 'подписи', 'защищённом'):
            self.assertIn(word, hint.inner_text().lower())
        self.assertIn('не удалит', hint.inner_text())

    def test_current_and_pre_restore_copy_disclose_content_before_download(self):
        a, b = self.w.family(self.browser, self.seed)
        a.set_viewport_size({'width': 320, 'height': 568})
        downloads = []
        a.on('download', lambda _: downloads.append(True))
        go(a, 'settings')
        self.notice(a, '[data-act=export]')
        go(a)
        self.assertFalse(downloads)
        go(a, 'settings')
        original = download(a)
        go(a)
        add_weight(a, '9,2')
        self.w.exchange(a, 'A')
        latest = data(a)
        self.w.online(a, 'A', False)
        go(a, 'settings')
        choose(a, original)
        a.click(CONFIRM)
        a.wait_for_selector(PREVIOUS)
        self.notice(a, PREVIOUS)
        # An element can be visible in the DOM but above the viewport after import.
        a.wait_for_selector('#toast', state='hidden')
        note = a.locator('#settings-copy-note').bounding_box()
        previous = a.locator(PREVIOUS).bounding_box()
        self.assertGreaterEqual(note['y'], 0)
        self.assertLessEqual(previous['y'] + previous['height'], a.viewport_size['height'])
        self.assertTrue(a.locator(PREVIOUS).evaluate("""el=>{
            const r=el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        }"""))
        self.assertEqual(len(downloads), 1)
        a.click(PREVIOUS)
        self.assertIn('проверки прав', a.inner_text('#toast'))
        self.assertEqual(len(downloads), 1)
        self.w.exchange(a, 'A')
        a.reload()
        go(a, 'settings')
        self.assertEqual(rows(download(a, PREVIOUS)), rows(latest))
        self.assertFalse(a.locator(PREVIOUS).count())
        self.assertEqual(len(downloads), 2)
        self.assertEqual(rows(data(a)), rows(original))
        self.assertEqual(len(data(b)['weights']), 20)

    def test_notice_in_repair_card_when_storage_refuses_migration(self):
        script = """const store=Storage.prototype.setItem;
          Storage.prototype.setItem=function(k,v){
            if(k==='hvostik:journal:v2') throw new Error('test');
            return store.call(this,k,v);
          };"""
        p = self.w.visit(self.browser, 'A', self.seed, init=script, size=(320, 568))
        self.notice(p, '[data-act=review-export]')
        self.assertEqual(len(download(p, '[data-act=review-export]')['weights']), 20)
        self.assertFalse(self.w.items())

    def test_scan_preserves_entered_fields_and_offers_new_text_for_review(self):
        response = 'Заключение: новый текст\nНазначения: второй осмотр\nДоговор № УЧЕБНЫЙ-007'
        script = """window.Tesseract={createWorker:async() => ({
          recognize:async()=>({data:{text:%s}})
        })}""" % json.dumps(response)
        p = self.w.visit(self.browser, 'A', self.seed, init=script, size=(320, 568), offline=True)
        p.click('.fab')
        p.click('[data-act=sheet-type][data-v=visit]')
        p.fill('#f-concl', 'Ручное заключение')
        p.fill('#f-meds', 'Введено до распознавания')
        p.locator('#doc-file').set_input_files(printed_sheet(p, ['Тест']))
        p.click('[data-act=doc-ocr]')
        p.wait_for_selector('#scan-excluded summary')
        self.assertEqual(p.input_value('#f-concl'), 'Ручное заключение')
        self.assertEqual(p.input_value('#f-meds'), 'Введено до распознавания')
        text = p.get_by_label('Распознанный текст', exact=True)
        self.assertTrue(text.is_visible())
        self.assertIn('новый текст', text.input_value())
        self.assertIn('второй осмотр', text.input_value())
        self.assertNotIn('УЧЕБНЫЙ-007', text.input_value())
        self.assertFalse(queue(p))

    def test_scan_only_private_rows_and_cancel_without_storing_text(self):
        lines = ['Договор № УЧЕБНЫЙ-007', 'Клиент: <i>Пример</i>', 'Адрес: Тестовая улица']
        script = """window.Tesseract={createWorker:async()=>({
          recognize:async()=>({data:{text:%s}})
        })}""" % json.dumps('\n'.join(lines))
        p = self.w.visit(self.browser, 'A', self.seed, init=script, size=(320, 568), offline=True)
        old = data(p)
        p.click('.fab')
        p.click('[data-act=sheet-type][data-v=visit]')
        p.fill('#f-concl', 'Введено вручную')
        p.locator('#doc-file').set_input_files(printed_sheet(p, ['Тест']))
        p.click('[data-act=doc-ocr]')
        summary = p.locator('#scan-excluded summary')
        summary.press('Enter')
        self.assertEqual(p.locator('#scan-excluded li').all_text_contents(), lines)
        self.assertFalse(p.locator('#scan-excluded li i').count())
        self.assertEqual(p.input_value('#f-concl'), 'Введено вручную')
        self.assertFalse(p.input_value('#f-meds'))
        self.assertTrue(p.evaluate("key=>!localStorage[key].includes('УЧЕБНЫЙ-007')", SNAP))
        p.keyboard.press('Escape')
        p.wait_for_selector('#sheet .sheet', state='detached')
        self.assertEqual(data(p), old)
        self.assertFalse(queue(p))
        self.assertFalse(p.locator('#scan-excluded').count())
        p.click('.fab')
        p.click('[data-act=sheet-type][data-v=visit]')
        self.assertFalse(p.locator('#scan-excluded').count())
        self.assertFalse(p.input_value('#f-concl'))
        self.assertFalse(self.w.items())
