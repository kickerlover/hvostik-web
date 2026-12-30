"""Local restore acceptance. Synthetic browser profiles, intercepted Worker, in-memory DB."""
import datetime
import json
import unittest
from copy import deepcopy
from urllib.parse import urlsplit

from local_browser import SNAP, add_weight, data, fail_save, go, journal, queue, resume, run, sync_pair


CONFIRM = '#sheet [data-act=confirm-ok]'
CANCEL = '#sheet button[data-act=sheet-cancel]'
PREVIOUS = '[data-act=export-previous]'
LISTS = {'pet': 'pets', 'record': 'records', 'weight': 'weights'}


def file_for(payload):
    return {'name': 'synthetic.json', 'mimeType': 'application/json',
            'buffer': payload if isinstance(payload, bytes) else json.dumps(payload).encode()}


def choose(page, payload):
    with page.expect_file_chooser() as picker:
        page.click('[data-act=import]')
    picker.value.set_files(file_for(payload))
    page.wait_for_selector('#backup-details')
    return page.locator('#sheet').inner_text()


def dismiss(page, key='Escape'):
    page.keyboard.press(key)
    page.wait_for_selector('#sheet .sheet', state='detached')
    assert page.evaluate("document.activeElement?.dataset.act === 'import'")


def download(page, selector='[data-act=export]'):
    with page.expect_download() as downloaded:
        page.click(selector)
    result = json.loads(downloaded.value.path().read_bytes())
    assert set(result) == {'app', 'exported', 'version', 'demo', 'pets', 'records', 'weights'}
    assert result['app'] == 'hvostik' and result['version'] == 1
    return result


def rows(db):
    return {key: sorted(db[key], key=lambda x: x['id']) for key in LISTS.values()}


def restoration(page):
    return page.evaluate("""k => {const m = JSON.parse(localStorage.getItem(k))?.meta;
        return [!!m?.restoring, !!m?.previousData, Object.values(m?.pending || {}).filter(p => p.restoring).length]}""", SNAP)


class Backup(unittest.TestCase):
    def setUp(self):
        context = run()
        self.browser, self.s = context.__enter__()
        self.addCleanup(context.__exit__, None, None, None)
        self.seed = journal(datetime.date.today().isoformat())
        self.console = []

    def watch(self, page):
        # Do not log request content, cookies, file text or profile identifiers.
        def capture(msg):
            if msg.type == 'error':
                location = urlsplit(msg.location.get('url', ''))
                if location.hostname == 'fonts.googleapis.com':
                    self.console.append('blocked-font')
                elif location.path.startswith('/api/') and 'Failed to load resource' in msg.text:
                    self.console.append('interrupted-api')
                else:
                    self.console.append('unexpected')
        page.on('console', capture)
        return page

    def tearDown(self):
        print('console', {label: self.console.count(label) for label in set(self.console)}, 'pageerrors', len(self.s.errors))
        self.assertNotIn('unexpected', self.console)
        self.assertFalse(self.s.errors)

    def assert_converged(self, a, b, expected):
        sync_pair(self.s, a, b)
        self.assertEqual(queue(a) + queue(b), [])
        self.assertEqual(rows(data(a)), rows(data(b)))
        self.assertEqual(rows(data(a)), rows(expected))
        disk = {(kind, item['id']): item for kind, key in LISTS.items() for item in data(a)[key]}
        server = self.s.items()
        self.assertEqual(len(server), sum(len(expected[k]) for k in LISTS.values()))
        self.assertEqual(set(disk), {(item['kind'], item['id']) for item in server})
        for item in server:
            local = disk[item['kind'], item['id']]
            for key, value in item['data'].items():
                self.assertEqual(local[key], value)
        for page in [a, b]:
            pets = {p['id'] for p in data(page)['pets']}
            self.assertTrue(all(i['pet'] in pets for i in data(page)['records'] + data(page)['weights']))

    def test_empty_profile_rejects_bad_files_and_demo(self):
        p = self.watch(self.s.visit(self.browser, 'empty', offline=True))
        go(p, 'settings')
        source = dict(self.seed, app='hvostik')
        invalid = deepcopy(source)
        invalid['records'][0].pop('date')
        invalid['weights'][1]['kg'] = 0
        bad_event = dict(source['records'][0], events=[dict(
            id='event', kind='undo', at=0, day=self.seed['records'][0]['date'], by='', refs=['absent'])])
        errors = [
            (b'{', ['прочитать']),
            (dict(source, demo=True), ['пример']),
            (dict(source, version=2), ['файл копии']),
            (invalid, ['пропустить 2 строки', 'нет даты', 'вес должен', '20 взвешиваний']),
            (dict(source, weights=source['weights'] * 2), ['повторяется идентификатор']),
            (dict(source, records=[dict(source['records'][0], date='2026-02-29')]), ['несуществующая дата']),
            (dict(source, records=[bad_event]), ['связи отметок']),
            (dict(source, pets=[dict(source['pets'][0], photo='data:image/jpeg;base64,AAAA')]), ['повреждено фото']),
            (dict(source, weights=[dict(source['weights'][0], pet='absent')]), ['нет карточки']),
        ]
        before = data(p)
        for payload, details in errors:
            text = choose(p, payload)
            self.assertIn('Журнал не изменён', text)
            for part in details:
                self.assertIn(part, text)
            self.assertFalse(p.locator(CONFIRM).count())
            dismiss(p, 'Enter')
            self.assertEqual(data(p), before)
            self.assertEqual(queue(p), [])
        self.assertFalse(self.s.items())

    def test_leap_day_sizes_cancel_repeat(self):
        source = dict(journal('2028-02-29'), app='hvostik')
        for size in [(320, 568), (390, 844), (1440, 900)]:
            p = self.watch(self.s.visit(self.browser, 'empty', size=size, offline=True))
            go(p, 'settings')
            before = data(p)
            self.assertIn('Пропусков нет', choose(p, source))
            self.assertEqual(data(p), before)
            p.wait_for_timeout(360)
            controls = p.locator('#sheet button').evaluate_all("""buttons => buttons.map(b => {
                const r = b.getBoundingClientRect();
                return [Math.round(r.width), Math.round(r.height),
                    document.elementFromPoint(r.x+r.width/2, r.y+r.height/2) === b]
            })""")
            print('empty', size, 'cancel / restore width, height, available', controls)
            self.assertTrue(all(min(w, h) >= 44 and clear for w, h, clear in controls))
            self.assertTrue(p.evaluate("""document.documentElement.scrollWidth <= innerWidth &&
                document.querySelector('.sheet').scrollWidth <= document.querySelector('.sheet').clientWidth"""))
            self.assertTrue(p.locator(CANCEL).evaluate('b => b === document.activeElement'))
            p.keyboard.press('Tab')
            self.assertTrue(p.locator(CONFIRM).evaluate('b => b === document.activeElement'))
            p.keyboard.press('Shift+Tab')
            dismiss(p, 'Space')
            self.assertEqual(data(p), before)
            choose(p, source)
            p.keyboard.press('Tab')
            p.keyboard.press('Enter')
            p.wait_for_selector('#sheet .sheet', state='detached')
            self.assertEqual(data(p)['records'][0]['date'], '2028-02-29')
            self.assertEqual(len(data(p)['weights']), 20)
            after = data(p)
            choose(p, source)
            p.click(CONFIRM)
            self.assertIn('уже совпадает', p.inner_text('#toast'))
            p.reload()
            self.assertEqual(data(p), after)
            p.context.close()
        self.assertFalse(self.s.items())

    def test_family_cancel_local_failure_interruption_restart_and_resend(self):
        a, b = self.s.family(self.browser, self.seed)
        self.watch(a)
        self.watch(b)
        go(a, 'settings')
        copy = download(a)
        self.assertEqual(rows(copy), rows(data(a)))
        go(a)
        self.s.online(a, 'A', False)
        add_weight(a, '9,2')
        go(a, 'settings')
        self.assertIn('неотправленные', choose(a, copy))
        dismiss(a)
        self.assertEqual(len(queue(a)), 1)
        sync_pair(self.s, a, b)
        old = data(a)
        self.assertEqual(len(old['weights']), 21)
        self.assertTrue(any(w['kg'] == 9.2 for w in old['weights']))
        self.s.online(a, 'A', False)
        a.add_init_script("if (!sessionStorage.ready) Object.defineProperty(navigator, 'onLine', {value:false, configurable:true})")
        text = choose(a, copy)
        for expected in ['всех устройствах семьи', '20 взвешиваний', '21 взвешивание', 'удалятся']:
            self.assertIn(expected, text)
        dismiss(a)
        self.assertEqual(data(a), old)
        a.reload()
        self.assertEqual(data(a), old)
        choose(a, copy)
        fail_save(a)
        a.click(CONFIRM)
        self.assertIn('Не удалось сохранить', a.inner_text('#sheet'))
        self.assertEqual(data(a), old)
        self.assertEqual(queue(a), [])
        self.assertEqual(restoration(a), [False, False, 0])
        resume(a)
        dismiss(a)
        a.reload()
        self.assertEqual(data(a), old)
        choose(a, copy)
        a.click(CONFIRM)
        self.assertIn('Ждёт отправки', a.inner_text('#toast'))
        self.assertEqual(rows(data(a)), rows(copy))
        self.assertEqual(restoration(a), [True, True, 1])
        self.assertEqual(rows(data(b)), rows(old))
        a.reload()
        blocked = []
        a.on('download',lambda _: blocked.append(True))
        a.click(PREVIOUS)
        self.assertIn('проверки прав', a.inner_text('#toast'))
        self.assertEqual(blocked, [])
        self.assertEqual(rows(a.evaluate('k=>JSON.parse(localStorage[k]).meta.previousData', SNAP)), rows(old))
        self.assertIn('замена ещё не завершена', choose(a, copy))
        dismiss(a)
        self.assertEqual(restoration(a), [True, True, 1])
        self.s.drop.add('A')
        self.s.online(a, 'A')
        a.wait_for_timeout(500)
        self.assertNotIn('A', self.s.drop)
        self.assertEqual(len(self.s.items()), 22)
        self.assertEqual(restoration(a), [True, True, 1])
        self.assertEqual(rows(download(a, PREVIOUS)), rows(old))
        a.reload()
        self.assert_converged(a, b, copy)
        self.assertEqual(restoration(a), [False, False, 0])
        self.assertFalse(a.locator(PREVIOUS).count())
        calls = len(self.s.calls)
        choose(a, copy)
        a.click(CONFIRM)
        a.wait_for_selector('#sheet .sheet', state='detached')
        self.assertIn('уже совпадает', a.inner_text('#toast'))
        self.assert_converged(a, b, copy)
        self.assertFalse(any(call[3] for call in self.s.calls[calls:]))

    def test_family_rejects_demo_and_stale_confirmation(self):
        a, b = self.s.family(self.browser, self.seed)
        self.watch(a)
        go(a, 'settings')
        baseline = download(a)
        demo = self.s.visit(self.browser, 'demo', dict(self.seed, demo=True))
        go(demo, 'settings')
        example = download(demo)
        self.assertTrue(example['demo'])
        calls = len(self.s.calls)
        self.assertIn('пример', choose(a, example))
        dismiss(a)
        self.assertFalse(any(call[3] for call in self.s.calls[calls:]))
        self.assert_converged(a, b, baseline)
        choose(a, dict(baseline, weights=[]))
        add_weight(b, '9,2')
        self.s.exchange(b, 'B')
        a.click(CONFIRM)
        a.wait_for_selector('#backup-details:has-text("Журнал изменился")')
        self.assertFalse(a.locator(CONFIRM).count())
        dismiss(a)
        self.assertEqual(len(data(b)['weights']), 21)
        self.assert_converged(a, b, data(b))

    def test_cancel_during_family_check(self):
        a, b = self.s.family(self.browser, self.seed)
        self.watch(a)
        go(a, 'settings')
        before = data(a)
        choose(a, dict(before, weights=[]))
        a.evaluate("""() => {
          const send = window.fetch;
          window.fetch = async (url, opts) => {
            if (url === '/api/sync') {
              window.fetch = send;
              await new Promise(resolve => { window.releaseCheck = resolve; });
            }
            return send(url, opts);
          };
        }""")
        a.click(CONFIRM)
        a.wait_for_function("typeof window.releaseCheck === 'function'")
        self.assertTrue(a.locator(CONFIRM).is_disabled())
        self.assertTrue(a.locator(CANCEL).evaluate('b => b === document.activeElement'))
        dismiss(a)
        a.evaluate('releaseCheck()')
        self.assert_converged(a, b, before)
        self.assertEqual(restoration(a), [False, False, 0])

    def test_replace_pet_history_photo_and_authorship(self):
        a, b = self.s.family(self.browser, self.seed)
        self.watch(a)
        go(a, 'settings')
        source = download(a)
        image = a.evaluate("""() => {const c = document.createElement('canvas');
            c.width = c.height = 32; return c.toDataURL('image/jpeg')}""")
        source['pets'][0].update(id='another', photo=image, birth='2024-02-29')
        record = source['records'][0]
        date = record['date']
        record.update(pet='another', entryTag='entry-a', marks={date: 1}, events=[
            dict(kind='take', id='dose-1', slot=1, day=date, at=1, by='Тест'),
            dict(kind='take', id='dose-2', slot=2, day=date, at=2, by='Тест'),
            dict(kind='undo', id='undo-2', refs=['dose-2'], day=date, at=3, by='Тест')])
        for weight in source['weights']:
            weight['pet'] = 'another'
        source['weights'][0].update(entryTag='entry-a', separateFrom=['w1'], by='Тест')
        self.assertIn('Пропусков нет', choose(a, source))
        a.click(CONFIRM)
        a.wait_for_selector('#sheet .sheet', state='detached')
        actual = data(a)
        for key in LISTS.values():
            def without_ts(d):
                return [{k: v for k, v in row.items() if k != 'ts'} for row in d[key]]
            self.assertEqual(without_ts(source), without_ts(actual))
        self.assert_converged(a, b, actual)
        b.reload()
        go(b, 'settings')
        self.assertTrue(b.locator('[data-act=export]').is_disabled())
        self.assertEqual(rows(data(b)), rows(actual))
        go(a, 'settings')
        self.assertEqual(rows(download(a)), rows(actual))

    def test_late_file_callback_cannot_replace_second_choice(self):
        p = self.watch(self.s.visit(self.browser, 'race', offline=True))
        go(p, 'settings')
        p.evaluate("""() => {
          const read = FileReader.prototype.readAsText;
          FileReader.prototype.readAsText = function(file) {
            FileReader.prototype.readAsText = read;
            window.finishOld = () => read.call(this, file);
          }
        }""")
        p.set_input_files('#import-file', file_for(dict(self.seed, demo=True)))
        self.assertIn('Загрузить копию?', choose(p, self.seed))
        p.evaluate('finishOld()')
        p.wait_for_timeout(120)
        self.assertIn('Загрузить копию?', p.inner_text('#sheet'))
        p.click(CONFIRM)
        self.assertEqual(len(data(p)['weights']), 20)
        self.assertFalse(data(p)['demo'])


if __name__ == '__main__':
    unittest.main(verbosity=2)
