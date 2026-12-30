"""Run the same loopback-only preview as in the local instructions."""
import datetime
import json
import subprocess
import unittest
from playwright.sync_api import sync_playwright
from local_browser import ASSETS, OLD, SNAP, data, journal, add_weight


class LocalPreview(unittest.TestCase):
    def test_isolated_server_two_contexts_restart_and_no_external_requests(self):
        process = subprocess.Popen(['node', 'scripts/preview.mjs', '--test'],
                                   cwd=ASSETS.parent, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                   encoding='utf-8', stderr=subprocess.DEVNULL)
        try:
            origin = process.stdout.readline().strip()
            self.assertRegex(origin, r'^http://127\.0\.0\.1:[0-9]+$')
            with sync_playwright() as pw:
                browser = pw.chromium.launch(headless=True, args=['--disable-background-networking',
                         '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
                external, errors = [], []
                def page(platform):
                    ctx = browser.new_context(viewport={'width': 390,'height': 844}, locale='ru-RU', user_agent=platform)
                    ctx.set_default_timeout(10000)
                    ctx.on('request', lambda r: external.append(r.resource_type) if
                           r.url.startswith(('http:', 'https:')) and not r.url.startswith(origin+'/') else None)
                    p = ctx.new_page()
                    p.add_init_script("localStorage.setItem('hvostik:install-seen','1')")
                    p.on('pageerror', lambda e: errors.append(e.name))
                    return p
                a, b = page('iPhone'), page('Android')
                a.add_init_script("if (!sessionStorage.seeded){sessionStorage.seeded='1';localStorage.setItem('"+
                                  OLD+"',JSON.stringify("+json.dumps(journal(datetime.date.today().isoformat()))+"))}")
                a.goto(origin)
                a.wait_for_function("key=>!!JSON.parse(localStorage[key]||'{}').meta?.lastReceived", arg=SNAP)
                a.wait_for_function("()=>Boolean(navigator.serviceWorker.controller)")
                self.assertEqual(len(data(a)['weights']),20)
                for path, code in [('/api/health',200),('/api/push/key',503),('/src/worker.js',404),
                                   ('/package.json',404),('/helper',200),('/../tests/local-db.mjs',404)]:
                    self.assertEqual(a.request.get(origin+path).status,code,path)
                self.assertEqual(a.request.get(origin+'/api/health',headers={'Origin':'https://example.invalid'}).status,403)
                a.goto(origin+'/#/family')
                a.wait_for_selector('#setup-form, [data-act=invite]')
                if a.locator('#setup-form').count():
                    a.fill('#setup-name','Участник А')
                    a.locator('#setup-form button[type=submit]').click()
                a.click('[data-act=invite]')
                code = a.locator('#sheet .key').inner_text().rsplit('/',1)[1]
                b.goto(origin)
                b.click('[data-act=demo]')
                b.wait_for_selector('[data-act=clear-demo]')
                self.assertEqual(len(data(b)['pets']),3)
                b.goto(origin+'/#/join')
                b.fill('#join-code',code)
                b.fill('#join-name','Участник Б')
                b.click('#join-form button[type=submit]')
                b.wait_for_function("key=>JSON.parse(localStorage[key]).db?.weights.length===20",arg=SNAP)
                b.goto(origin+'/#/')
                add_weight(b)
                b.wait_for_function("key=>!Object.keys(JSON.parse(localStorage[key]).meta.pending).length",arg=SNAP)
                a.reload()
                a.wait_for_function("key=>JSON.parse(localStorage[key]).db?.weights.length===21",arg=SNAP)
                self.assertEqual(data(b)['pets'],data(a)['pets'])
                for page, step, correct_invite in [(a, 'Поделиться','Подключить своё устройство'),
                                                    (b, 'Установить приложение', 'Подключить ещё одно устройство')]:
                    page.goto(origin+'/#/settings')
                    page.locator('[data-act=install-help]').last.click()
                    instructions = page.locator('#sheet').inner_text()
                    self.assertIn(step, instructions)
                    self.assertIn(correct_invite, instructions)
                    self.assertNotIn('«Пригласить»', instructions)
                    page.locator('#sheet button[data-act=install-ok]').click()
                b.context.set_offline(True)
                b.reload()
                b.wait_for_selector('.fab')
                self.assertEqual(len(data(b)['weights']),21)
                self.assertEqual(external,[])
                self.assertEqual(errors,[])
                browser.close()
        finally:
            process.stdin.close()
            try:
                process.wait(timeout=8)
            except subprocess.TimeoutExpired:
                process.terminate()
                process.wait(timeout=5)
                raise
            finally:
                process.stdout.close()
        self.assertEqual(process.returncode,0)
