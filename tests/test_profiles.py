"""Two separate browser processes. No reset or injection of storage on restart."""
import datetime
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from playwright.sync_api import sync_playwright
from local_browser import BASE, OLD, LocalWorker, add_weight, count, data, go, journal, queue, sync_pair, take
from test_reliability import snapshot


class Restart(unittest.TestCase):
    def test_two_process_restarts_with_unsent_and_unacknowledged_actions(self):
        # The directories are created solely for this test. Never open a user's
        # browser profile, save login data to test logs, or contact a remote site.
        with TemporaryDirectory(prefix='hvostik-profiles-') as fresh, sync_playwright() as pw:
            profiles = {}
            backend = LocalWorker()

            def boot(tag, seed=None, offline=False):
                self.assertNotIn(tag, profiles)
                ctx = pw.chromium.launch_persistent_context(
                    user_data_dir=str(Path(fresh) / tag), headless=True,
                    service_workers='block', locale='ru-RU',
                    viewport={'width': 390 if tag == 'A' else 360, 'height': 820},
                    args=['--disable-background-networking',
                          '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
                profiles[tag] = ctx
                ctx.route('**/*', lambda route: backend.intercept(route, tag))
                if hasattr(ctx, 'route_web_socket'):
                    ctx.route_web_socket('**/*', lambda ws: ws.close())
                p = ctx.pages[0] if ctx.pages else ctx.new_page()
                p.set_default_timeout(10000)
                p.on('pageerror', lambda e: backend.errors.append((tag, e.name)))
                if offline:
                    backend.blocked.add(tag)
                    p.add_init_script("if (!sessionStorage.ready) Object.defineProperty(navigator,'onLine',{value:false,configurable:true})")
                if seed is not None:
                    p.add_init_script("if (!localStorage.length) localStorage.setItem(" + json.dumps(OLD)
                                      + ", JSON.stringify(" + json.dumps(seed) + "))")
                p.goto(BASE)
                p.wait_for_selector('#main > *', state='attached')
                return p

            def stop(tag):
                profiles.pop(tag).close()

            try:
                a = boot('A', journal(datetime.date.today().isoformat()))
                backend.exchange(a, 'A')
                go(a, 'family')
                if a.locator('#setup-form').count():
                    a.fill('#setup-name', 'Участник А')
                    a.click('#setup-form button[type=submit]')
                    a.wait_for_selector('#setup-form', state='detached')
                b = boot('B')
                backend.join(a, b)
                for page, tag, kg in [(a, 'A', '9,11'), (b, 'B', '10,25')]:
                    backend.online(page, tag, False)
                    take(page)
                    add_weight(page, kg)
                    self.assertEqual(len(queue(page)), 2)
                    self.assertEqual(count(page), 1)
                    stop(tag)
                self.assertEqual(len(backend.items()), 22)

                # No cookies or local storage are copied into the restarted browser.
                a, b = boot('A', offline=True), boot('B', offline=True)
                for page in [a, b]:
                    self.assertEqual(len(queue(page)), 2)
                    self.assertEqual(len(data(page)['weights']), 21)
                    self.assertEqual(count(page), 1)
                backend.drop.add('A')
                backend.online(a, 'A')
                for _ in range(120):
                    a.wait_for_timeout(40)
                    if 'A' not in backend.drop:
                        break
                self.assertNotIn('A', backend.drop)
                self.assertEqual(len(queue(a)), 2)
                self.assertEqual(len(backend.items()), 23)
                stop('A')
                backend.exchange(b, 'B')
                a = boot('A', offline=True)
                sync_pair(backend, a, b)
                self.assertEqual(len(data(a)['records'][0]['events']), 2)
                self.assertEqual(snapshot(a), snapshot(b))
                b.click('[data-act=review-same]')
                sync_pair(backend, a, b)
                expected = snapshot(a)
                self.assertEqual(expected, snapshot(b))
                self.assertEqual(len(expected['weights']), 22)
                for kg in [9.11, 10.25]:
                    self.assertEqual(sum(row['kg'] == kg for row in expected['weights']), 1)
                self.assertEqual(len(backend.items()), 24)
                self.assertEqual(len(expected['records'][0]['events']), 3)
                for tag in ['A', 'B']:
                    stop(tag)
                    p = boot(tag, offline=True)
                    self.assertEqual(snapshot(p), expected)
                    self.assertEqual(count(p), 1)
                    self.assertEqual(queue(p), [])
                    self.assertEqual(p.locator('.review').count(), 0)
                self.assertFalse(backend.errors)
            finally:
                for tag in list(profiles):
                    stop(tag)
                backend.close()


if __name__ == '__main__':
    unittest.main(verbosity=2)

