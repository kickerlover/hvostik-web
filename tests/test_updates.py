"""Real cache management and browser updates. Traffic goes only to loopback."""
import base64
import datetime
import json
import mimetypes
import re
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
from local_browser import ASSETS, OLD, LocalWorker, add_weight, data, journal, queue


class Host(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def api(self):
        if self.server.block:
            return self.reply(503,b'{"error":"offline"}')
        packet = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        response = self.server.worker.send(dict(
            url=self.server.origin+self.path,method=self.command,headers=dict(self.headers),
            data=base64.b64encode(packet).decode()))
        if 'error' in response:
            self.server.problems.append(response['error'])
            return self.reply(500,b'{}')
        return self.reply(response['status'],base64.b64decode(response['body']),response['headers'])

    do_POST = do_DELETE = api

    def reply(self,status,body,headers=None):
        self.send_response(status)
        for key,value in (headers or {'content-type':'application/json'}).items():
            self.send_header(key,value)
        self.send_header('Content-Length',str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError):
            pass

    def do_GET(self):
        path = urlsplit(self.path).path
        if path.startswith('/api/'):
            return self.api()
        root=self.server.assets
        f = (root/(path.lstrip('/') or 'index.html')).resolve()
        if root not in f.parents or not f.is_file():
            return self.reply(404,b'{}')
        if self.server.off or path == self.server.broken:
            return self.reply(503,b'{}')
        content = f.read_bytes()
        if path == '/sw.js':
            number = self.server.build
            if number:
                content = re.sub(rb'hvostik-v\d+',b'hvostik-v'+str(number).encode(),content,count=1)
            if self.server.quota:
                content = b"Cache.prototype.addAll=async()=>{throw new DOMException('quota','QuotaExceededError')};\n" + content
        if path == '/app.js' and self.server.build:
            content = re.sub(rb"const APP_VERSION = '[^']+'",b"const APP_VERSION = 'previous'",content)
        mime={'.html':'text/html;charset=utf-8','.css':'text/css','.js':'application/javascript'}
        self.reply(200,content,{'Content-Type':mime.get(f.suffix,mimetypes.guess_type(f.name)[0] or 'application/octet-stream'),
            'Cache-Control':'no-cache','Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'"})


class Updates(unittest.TestCase):
    previous=None
    def setUp(self):
        self.worker=LocalWorker(self.previous)
        self.addCleanup(self.worker.close)
        h=self.host=ThreadingHTTPServer(('127.0.0.1',0),Host)
        h.worker=self.worker
        h.assets=(self.previous/'public') if self.previous else ASSETS
        h.build=0 if self.previous else 47
        h.block=h.off=h.quota=False
        h.broken=''
        h.problems=[]
        self.url=h.origin='http://127.0.0.1:'+str(h.server_port)
        threading.Thread(target=h.serve_forever,daemon=True).start()
        self.addCleanup(h.server_close)
        self.addCleanup(h.shutdown)
        pw=sync_playwright().start()
        self.addCleanup(pw.stop)
        self.browser=pw.chromium.launch(headless=True,args=['--disable-background-networking',
                  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
        self.addCleanup(self.browser.close)
        self.ctx=self.browser.new_context(viewport={'width':390,'height':844},locale='ru-RU')
        self.ctx.set_default_timeout(10000)
        self.revision=json.loads((ASSETS.parent/'package.json').read_text('utf-8'))['version']
        self.cache=re.search(r"hvostik-v\d+",(ASSETS/'sw.js').read_text('utf-8')).group()

    def until(self,p,condition,timeout=12):
        end=time.monotonic()+timeout
        while time.monotonic()<end:
            if condition(): return
            p.wait_for_timeout(75)
        self.fail(('condition not reached',self.host.problems,p.locator('#update-status').all_text_contents()))

    def start(self,seed=False):
        p=self.ctx.new_page()
        if seed:
            sample=journal(datetime.date.today().isoformat())
            p.add_init_script("if (!sessionStorage.seeded){sessionStorage.seeded='1';const x="+json.dumps(sample)+""";
             const canvas=document.createElement('canvas');canvas.width=canvas.height=800;
             x.pets[0].photo=canvas.toDataURL('image/jpeg');
             localStorage.setItem('"""+OLD+"""',JSON.stringify(x))}""")
        p.goto(self.url+'/#/settings')
        p.wait_for_selector('#update-status',state='attached')
        self.until(p,lambda:p.evaluate('Boolean(navigator.serviceWorker.controller)'))
        self.assertIn("previous",p.inner_text('#main'))
        p.evaluate("async()=>{await caches.open('another-app');await caches.open('hvostik-photos')}")
        return p

    def update(self,p,build=0):
        self.host.build=build
        return p.evaluate("""async()=>{
          const reg=await navigator.serviceWorker.getRegistration();
          await reg.update();
          if(!reg.installing) return reg.waiting?'installed':'no';
          return new Promise(resolve=>{
            const w=reg.installing;
            const check=()=>{if(['installed','redundant'].includes(w.state)) resolve(w.state)};
            w.addEventListener('statechange',check);check();
          });
        }""")

    def test_retained_photo_draft_and_queue_second_tab_offline_restart(self):
        p=self.start(True)
        self.until(p,lambda:len(self.worker.items())==22 and not queue(p))
        original=data(p)['pets'][0]['photo']
        self.host.block=True
        q=self.ctx.new_page()
        q.goto(self.url)
        q.wait_for_selector('.pcard')
        add_weight(q,'8,25')
        q.wait_for_selector('#add-form',state='detached')
        self.assertEqual(len(queue(p)),1)
        add_weight(q,'9,35',False)
        self.assertEqual(self.update(p),'installed')
        p.click('[data-act=check-update]')
        self.until(p,lambda:'отправку' in p.inner_text('#update-status'))
        self.assertEqual(q.input_value('#f-kg'),'9,35')
        self.assertFalse(p.is_visible('[data-act=confirm-ok]'))
        self.ctx.set_offline(True)
        p.reload(wait_until='domcontentloaded')
        p.wait_for_selector('[data-act=check-update]')
        self.assertIn('previous',p.inner_text('#main'))
        self.assertEqual(len(queue(p)),1)
        self.assertEqual(data(p)['pets'][0]['photo'],original)
        q.close()
        p.close()
        self.host.off=True
        # The final controlled tab is gone. Chromium activates the waiting version.
        r=self.ctx.new_page()
        r.goto(self.url+'/#/settings',wait_until='domcontentloaded')
        r.wait_for_selector('[data-act=check-update]')
        self.assertIn(self.revision,r.inner_text('#main'))
        self.assertEqual(data(r)['pets'][0]['photo'],original)
        self.assertEqual(len(data(r)['weights']),21)
        self.assertEqual(len(queue(r)),1)
        r.click('.fab')
        r.click('[data-act=sheet-type][data-v=weight]')
        self.assertEqual(r.input_value('#f-kg'),'9,35')
        r.keyboard.press('Escape')
        self.host.off=self.host.block=False
        self.ctx.set_offline(False)
        self.until(r,lambda:not queue(r) and len(self.worker.items())==23)
        self.assertEqual(sum(row['data'].get('kg')==8.25 for row in self.worker.items()),1)
        keys=r.evaluate('caches.keys()')
        self.assertTrue({'another-app','hvostik-photos',self.cache}.issubset(keys))
        self.assertNotIn('hvostik-v47',keys)
        status=r.evaluate("""async()=>{
          await document.fonts.ready;
          return Promise.all(['400 16px "Golos Text"','500 16px "Golos Text"','600 16px "Golos Text"',
             '500 16px "Unbounded"','700 16px "Unbounded"'].map(async name=>
              (await document.fonts.load(name,'Питомец')).map(font=>font.status)));
        }""")
        self.assertEqual(status,[['loaded']]*5)
        cached=r.evaluate("async name=>(await (await caches.open(name)).keys()).map(q=>new URL(q.url).pathname)",self.cache)
        self.assertFalse(any(k.startswith(('/api/','/helper.html','/helper.js')) for k in cached))
        self.assertFalse(self.host.problems)

    def test_explicit_activation_counts_tabs_and_checks_again(self):
        p=self.start()
        q=self.ctx.new_page()
        q.goto(self.url)
        self.assertEqual(self.update(p),'installed')
        p.click('[data-act=check-update]')
        self.until(p,lambda:'другой вкладке' in p.inner_text('#update-status'))
        q.close()
        p.click('[data-act=check-update]')
        p.wait_for_selector('[data-act=confirm-ok]')
        q=self.ctx.new_page()
        q.goto(self.url)
        p.click('[data-act=confirm-ok]')
        p.wait_for_selector('[data-act=confirm-ok]',state='detached')
        self.assertIn('previous',p.inner_text('#main'))
        q.close()
        p.click('[data-act=check-update]')
        p.click('[data-act=confirm-ok]')
        self.until(p,lambda:self.revision in p.inner_text('#main'))

    def test_quota_and_broken_module_keep_previous_application(self):
        p=self.start()
        self.host.quota=True
        self.assertEqual(self.update(p,81),'redundant')
        self.host.quota=False
        self.host.broken='/calendar.js'
        self.assertEqual(self.update(p,82),'redundant')
        self.ctx.set_offline(True)
        p.reload(wait_until='domcontentloaded')
        p.wait_for_selector('#update-status',state='attached')
        self.assertIn('previous',p.inner_text('#main'))
        self.assertIn('hvostik-v47',p.evaluate('caches.keys()'))
        p.click('[data-act=check-update]')
        self.assertIn('нужна связь',p.inner_text('#update-status'))

    def test_first_boot_without_module_gives_retry(self):
        self.host.broken='/calendar.js'
        p=self.ctx.new_page()
        p.goto(self.url)
        p.wait_for_selector('#boot-tip a')
        self.assertIn('Повторить',p.inner_text('#boot-tip'))
        self.host.broken=''
        p.click('#boot-tip a')
        p.wait_for_selector('#main > *')
        self.assertFalse(p.is_visible('#boot-tip'))
