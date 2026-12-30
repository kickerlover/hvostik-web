"""End-to-end check with the bundled Russian Tesseract data, no remote OCR."""
import base64
import datetime
import json
import unittest

from local_browser import SNAP, data, go, journal, queue, run
from test_backup import download


def printed_sheet(page, rows):
    # Synthetic large print. No file, clipboard or camera access.
    content = page.evaluate("""rows=>{
        const el=document.createElement('canvas'), ctx=el.getContext('2d');
        el.width=1500;el.height=830;ctx.fillStyle='white';ctx.fillRect(0,0,1500,830);
        ctx.fillStyle='black';ctx.font='52px Arial';
        rows.forEach((s,i)=>ctx.fillText(s,120,125+i*95));
        return el.toDataURL('image/png').split(',')[1];
    }""", rows)
    return {'name': 'sample.png', 'mimeType': 'image/png', 'buffer': base64.b64decode(content)}


class PrintedDocument(unittest.TestCase):
    def test_multiline_contract_and_address_do_not_reach_family_or_export(self):
        private_rows = ['Договор N', 'ТЕСТ-123', 'Адрес проживания:', 'Контрольная улица', 'Дом-пример']
        text = '\n'.join(['Заключение: без замечаний', *private_rows, 'Назначения: повторный осмотр'])
        init = """window.Tesseract={createWorker:async()=>({
          recognize:async()=>({data:{text:%s}})
        })}""" % json.dumps(text)
        with run() as (browser, worker):
            a, b = worker.family(browser, journal(datetime.date.today().isoformat()))
            a.evaluate(init)
            a.click('.fab')
            a.click('[data-act=sheet-type][data-v=visit]')
            a.locator('#doc-file').set_input_files(printed_sheet(a, ['Тест']))
            a.click('[data-act=doc-ocr]')
            a.wait_for_selector('#scan-excluded summary')
            self.assertEqual(a.input_value('#f-concl'), 'без замечаний')
            self.assertEqual(a.input_value('#f-meds'), 'повторный осмотр')
            self.assertEqual(a.locator('#scan-excluded li').all_text_contents(), private_rows)
            worker.online(a, 'A', False)
            a.click('#add-form button[type=submit]')
            a.wait_for_selector('#add-form', state='detached')
            self.assertEqual(len(queue(a)), 1)
            pending = a.evaluate("k=>localStorage[k]", SNAP)
            worker.exchange(a, 'A')
            worker.exchange(b, 'B')
            go(b, 'settings')
            self.assertTrue(b.locator('[data-act=export]').is_disabled())
            go(a, 'settings')
            for content in [pending, data(a), data(b), worker.items(), download(a)]:
                body = json.dumps(content, ensure_ascii=False)
                self.assertIn('без замечаний', body)
                self.assertIn('повторный осмотр', body)
                for row in private_rows:
                    self.assertNotIn(row, body)

    def test_local_ocr_no_private_text_in_family_or_backup(self):
        with run() as (browser, worker):
            a, b = worker.family(browser, journal(datetime.date.today().isoformat()))
            form = printed_sheet(a, [
                'Заключение: без замечаний', 'Владелец: Образец',
                'Телефон: 8 000 000 00 00', 'Адрес: Тестовая улица',
                'Почта: test@example.invalid', 'Договор № 654321',
                'Назначения: повторный осмотр'
            ])
            a.click('.fab')
            a.click('[data-act=sheet-type][data-v=visit]')
            a.locator('#doc-file').set_input_files(form)
            a.click('[data-act=doc-ocr]')
            a.wait_for_selector('[data-act=scan-doc]:enabled', timeout=45000)
            self.assertIn('без замечаний', a.input_value('#f-concl').lower())
            self.assertIn('осмотр', a.input_value('#f-meds').lower())
            review = a.locator('#scan-excluded')
            self.assertFalse(review.locator('li').first.is_visible())
            review.locator('summary').press('Enter')
            self.assertIn('654321', review.inner_text())
            self.assertEqual(review.locator('li').count(), 5)
            self.assertEqual(queue(a), [])
            self.assertTrue(a.evaluate("k=>!localStorage[k].includes('654321')", SNAP))
            worker.online(a, 'A', False)
            a.click('#add-form button[type=submit]')
            a.wait_for_selector('#add-form', state='detached')
            self.assertEqual(len(queue(a)), 1)
            self.assertTrue(a.evaluate("k=>!localStorage[k].includes('654321')", SNAP))
            worker.exchange(a, 'A')
            worker.exchange(b, 'B')
            go(b, 'settings')
            self.assertTrue(b.locator('[data-act=export]').is_disabled())
            go(a, 'settings')
            copy = download(a)
            for records in [data(a)['records'], data(b)['records'], copy['records'],
                            [r['data'] for r in worker.items()]]:
                visits = [r for r in records if r.get('type') == 'visit']
                self.assertEqual(len(visits), 1)
                text = ' '.join(visits[0].get(k, '') for k in ('title','note','concl','meds')).lower()
                self.assertIn('без замечаний', text)
                self.assertIn('осмотр', text)
                for mark in ['образец','654321','000','улица','договор','владелец',
                             'телефон','адрес','почта','example','@']:
                    self.assertNotIn(mark, text)
