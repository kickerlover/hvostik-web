"""Static-only loopback fixture for a real service worker. No sync endpoint."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading
import datetime
import json
import unittest
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
from local_browser import ASSETS, OLD, count, journal, take


class Static(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        path=urlsplit(self.path).path
        if path.startswith('/api/'):
            self.send_response(503)
            self.send_header('Content-Type','application/json')
            self.end_headers()
            self.wfile.write(b'{"error":"offline_fixture"}')
            return
        asset=(ASSETS / (path.lstrip('/') or 'index.html')).resolve()
        if ASSETS not in asset.parents or not asset.is_file():
            self.send_error(404)
            return
        if self.server.fail and path!='/sw.js':
            self.send_error(503)
            return
        mime={'.html':'text/html;charset=utf-8','.css':'text/css','.js':'application/javascript',
              '.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'}
        self.send_response(200)
        self.send_header('Content-Type',mime.get(asset.suffix,'application/octet-stream'))
        self.send_header('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'")
        self.end_headers()
        self.wfile.write(asset.read_bytes())


class OfflineBrowser(unittest.TestCase):
    def test_service_worker_without_network_and_with_static_errors(self):
        http=ThreadingHTTPServer(('127.0.0.1',0),Static)
        http.fail=False
        t=threading.Thread(target=http.serve_forever,daemon=True)
        t.start()
        self.addCleanup(http.server_close)
        self.addCleanup(http.shutdown)
        url='http://127.0.0.1:'+str(http.server_port)
        with sync_playwright() as pw:
            browser=pw.chromium.launch(headless=True,args=['--disable-background-networking',
                  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
            ctx=browser.new_context(viewport={'width':390,'height':844})
            p=ctx.new_page()
            p.set_default_timeout(10000)
            errors=[]
            p.on('pageerror',lambda e: errors.append(e.name))
            seed=json.dumps(journal(datetime.date.today().isoformat()))
            p.add_init_script("if (!sessionStorage.seeded){sessionStorage.seeded='1';localStorage.setItem('"+OLD+"',JSON.stringify("+seed+"))}")
            p.goto(url)
            p.wait_for_selector('.pcard')
            # Wait for the browser event. Polling a string expression via
            # wait_for_function can trigger CSP's ban on dynamic evaluation.
            controlled = p.evaluate("""() => {
              const sw = navigator.serviceWorker;
              if (sw.controller) return true;
              return new Promise(resolve => {
                const timer = setTimeout(() => resolve(false), 10000);
                sw.addEventListener('controllerchange', () => {
                  clearTimeout(timer);
                  resolve(Boolean(sw.controller));
                }, {once: true});
              });
            }""")
            self.assertTrue(controlled, 'Service worker did not claim the page')
            cached=p.evaluate("""async()=>{const cache=await caches.open((await caches.keys()).find(k=>k.startsWith('hvostik-v')));
             return (await cache.keys()).map(req=>new URL(req.url).pathname)}""")
            self.assertTrue({'/','/app.js','/calendar.js','/journal.js','/notification-history.js','/scan-privacy.js','/styles.css'}.issubset(cached))
            self.assertFalse(any(k.startswith('/api/') for k in cached))
            ctx.set_offline(True)
            p.reload(wait_until='domcontentloaded')
            p.wait_for_selector('.pcard')
            take(p)
            self.assertEqual(count(p),1)
            p.reload(wait_until='domcontentloaded')
            p.wait_for_selector('.pcard')
            self.assertIn('1 из 2',p.locator('.pcard').inner_text())
            self.assertEqual(count(p),1)
            http.fail=True
            ctx.set_offline(False)
            p.reload(wait_until='domcontentloaded')
            p.wait_for_selector('.pcard')
            self.assertEqual(count(p),1)
            self.assertEqual(errors,[])
            browser.close()


if __name__ == '__main__':
    unittest.main(verbosity=2)

