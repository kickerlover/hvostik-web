"""Calendar and family decisions across two real, temporary Chromium profiles."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from playwright.sync_api import sync_playwright

from local_browser import BASE, OLD, SNAP, LocalWorker, data, go, journal, queue, take
from test_calendar import fake_time
from test_reliability import snapshot


class CalendarSync(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory(prefix='hvostik-calendar-')
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.worker = LocalWorker()
        self.addCleanup(self.worker.close)
        self.pw = sync_playwright().start()
        self.addCleanup(self.pw.stop)
        self.pages = {}
        self.addCleanup(self.shutdown)

    def shutdown(self):
        while self.pages:
            self.pages.popitem()[1].context.close()

    def boot(self, tag, seed=None, offline=False, date='2027-07-14'):
        ctx = self.pw.chromium.launch_persistent_context(
            user_data_dir=str(self.root / tag), headless=True, service_workers='block',
            locale='ru-RU', timezone_id='UTC', viewport={'width': 390, 'height': 844},
            args=['--disable-background-networking',
                  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
        ctx.route('**/*', lambda route: self.worker.intercept(route, tag))
        if hasattr(ctx, 'route_web_socket'):
            ctx.route_web_socket('**/*', lambda ws: ws.close())
        p = self.pages[tag] = ctx.pages[0] if ctx.pages else ctx.new_page()
        p.set_default_timeout(7000)
        p.on('pageerror', lambda e: self.worker.errors.append((tag, e.name)))
        p.add_init_script(fake_time(date + 'T13:00:00'))
        if seed:
            p.add_init_script('if(!localStorage.length) localStorage.setItem(' + json.dumps(OLD)
                              + ',JSON.stringify(' + json.dumps(seed) + '))')
        if offline:
            self.worker.blocked.add(tag)
            p.add_init_script("""if(!sessionStorage.ready)
                Object.defineProperty(navigator,'onLine',{value:false,configurable:true})""")
        p.goto(BASE)
        p.wait_for_selector('#main > *', state='attached')
        return p

    def restart(self, date):
        before = {tag: (snapshot(p), sorted(queue(p))) for tag, p in self.pages.items()}
        self.shutdown()
        for tag in 'AB':
            p = self.boot(tag, offline=True, date=date)
            self.assertEqual((snapshot(p), sorted(queue(p))), before[tag])
            go(p, 'pet/one')

    def exchange(self, order):
        for tag in order * 2:
            self.worker.exchange(self.pages[tag], tag)
        for p in self.pages.values():
            self.assertEqual(queue(p), [])
            p.wait_for_function("""key => {const m=JSON.parse(localStorage[key]).meta;
                return m.planRevision === m.cursor && !!m.planSent}""", arg=SNAP)
        a, b = self.pages.values()
        self.assertEqual(snapshot(a), snapshot(b))
        items = self.worker.items()
        self.assertEqual(len(items), 4)
        local = {r['id']: r for r in data(a)['records'] + data(a)['pets']}
        for row in items:
            for key, value in row['data'].items():
                self.assertEqual(local[row['id']][key], value, key)
        completion, = [r for r in local.values() if r.get('sourceId') == 'weekly']
        self.assertEqual(completion['date'], '2027-07-15')
        self.assertCountEqual([e['by'] for e in completion['events']], ['Участник А', 'Участник Б'])
        self.assertEqual(self.worker.errors, [])
        return local['course01']['marks']

    def plan(self, first, review=False):
        # Check the stored plan, not just the client's intended upload.
        plan = self.worker.send({'cmd': 'plan'})
        expected = [(f'2027-07-{d}', 'Курс А, 2 раза в день') for d in range(first, 21)]
        if review:
            expected[0] = ('2027-07-16', 'Курс А — сверьте отметки')
        expected += [('2027-07-21', 'Завтра: Обработка'),
                     ('2027-07-22', 'Сегодня: Обработка'),
                     ('2027-07-25', 'Просрочено на 3 дня: Обработка'),
                     ('2027-07-29', 'Просрочено на неделю: Обработка')]
        self.assertEqual(plan, [dict(day=d, text=t, petId='one', pet='Лиса') for d, t in expected])
        for p in self.pages.values():
            self.assertEqual(p.evaluate('k=>JSON.parse(JSON.parse(localStorage[k]).meta.planSent)', SNAP), plan)

    def scenario(self, order, choice):
        seed = journal('2027-07-14')
        seed['weights'] = []
        seed['records'].append(dict(id='weekly', pet='one', type='treatment',
                                    title='Обработка', date='2027-07-08', repDays=7))
        a = self.boot('A', seed)
        self.worker.exchange(a, 'A')
        go(a, 'family')
        a.fill('#setup-name', 'Участник А')
        a.click('#setup-form button[type=submit]')
        a.wait_for_selector('#setup-form', state='detached')
        self.worker.join(a, self.boot('B'))
        initial = self.worker.send({'cmd': 'plan'})
        self.assertTrue(initial)
        for tag, p in self.pages.items():
            self.worker.online(p, tag, False)
            go(p, 'pet/one')
            if tag == 'A':
                take(p)
            p.evaluate("jump('2027-07-15T13:00:00')")
            if tag == 'B':
                take(p)
            p.click('[data-act=done][data-id=weekly]')
            p.wait_for_selector('[data-act=done][data-id=weekly]', state='detached')
            self.assertEqual(len(queue(p)), 2)
            self.assertIn('ждёт отправки', p.locator('[data-sync-status]').first.inner_text())
        self.restart('2027-07-15')
        first = order[0]
        p = self.pages[first]
        self.worker.reject[first] = (503, 'db_unavailable')
        self.worker.online(p, first)
        error = p.locator('[data-sync-status][data-state=error]').first
        self.assertEqual(error.inner_text(), 'Ждёт отправки · повторим')
        self.worker.online(p, first, False)
        self.assertEqual(len(queue(p)), 2)
        self.assertEqual(len(self.worker.items()), 3)
        self.assertEqual(self.worker.send({'cmd': 'plan'}), initial)
        marks = {'2027-07-14': 1, '2027-07-15': 1}
        self.assertEqual(self.exchange(order), marks)
        self.plan(15)

        # On the third day both people mark the same dose independently.
        for tag, p in self.pages.items():
            self.assertEqual(p.locator('.course-card .part').count(), 2)
            self.assertIn('Сегодня 1 из 2', p.locator('.course-card').inner_text())
            self.worker.online(p, tag, False)
            p.evaluate("jump('2027-07-16T13:00:00')")
            take(p)
        self.exchange(order)
        self.plan(16, review=True)
        for p in self.pages.values():
            review = p.locator('.review')
            self.assertIn('Это один приём или два?', review.inner_text())
            self.assertIn('Лиса · Курс А · 16 июля', review.inner_text())
            self.assertEqual(review.locator('button').all_inner_texts(), ['Один приём', 'Два разных'])
        self.pages[order[-1]].click(f'[data-act=review-{choice}]')
        count = 1 if choice == 'same' else 2
        marks['2027-07-16'] = count
        self.assertEqual(self.exchange(order), marks)
        self.restart('2027-07-16')
        self.plan(15 + count)
        for p in self.pages.values():
            self.assertEqual(p.locator('.review').count(), 0)
            self.assertIn(f'Сегодня {count} из 2', p.locator('.course-card').inner_text())
            self.assertEqual(p.locator('.pv-soon .nrow').count(), 1)
            self.assertIn('22 июля', p.locator('.pv-soon').inner_text())
            p.click('[data-act=pv-tab][data-v=hist]')
            self.assertIn(f'приёмов отмечено: {2 + count}', p.locator('.pv-hist').inner_text())
            p.click('[data-act=pv-tab][data-v=year]')
            self.assertIn('22 июля', p.locator('.pv-year').inner_text())
        self.assertEqual(self.worker.errors, [])

    def test_calendar_A_then_B(self):
        self.scenario('AB', 'same')

    def test_calendar_B_then_A(self):
        self.scenario('BA', 'different')


if __name__ == '__main__':
    unittest.main(verbosity=2)
