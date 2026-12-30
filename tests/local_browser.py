"""Tools for local end-to-end tests. Every profile has isolated cookies and storage.
The browser never talks to a listening HTTP server. API calls go to the project's
Worker over stdin, all other requests are intercepted or blocked.
"""
import base64
import contextlib
import json
import mimetypes
import os
from pathlib import Path
import subprocess
import threading
import time
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / 'public'
BASE = 'http://127.0.0.1:18763'
SNAP = 'hvostik:journal:v2'
OLD = 'hvostik:data:v1'
SYNC = 'hvostik:sync:v1'


class LocalWorker:
    def __init__(self, previous=None):
        command=['node','tests/worker-pipe.mjs']
        if previous is not None:
            command.append(str(previous/'src'/'worker.js'))
        self.pipe = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, cwd=ROOT)
        self.lock = threading.Lock()
        self.calls = []
        self.errors = []
        self.drop = set()
        self.lose_reply = set()
        self.reject = {}
        self.blocked = set()

    def send(self, payload):
        with self.lock:
            self.pipe.stdin.write((json.dumps(payload) + '\n').encode())
            self.pipe.stdin.flush()
            return json.loads(self.pipe.stdout.readline())

    def items(self):
        return self.send({'cmd': 'items'})

    def expire(self):
        assert self.send({'cmd': 'expire'})['ok']

    def close(self):
        self.pipe.stdin.close()
        self.pipe.wait(timeout=5)
        self.pipe.stdout.close()

    def intercept(self, route, tag):
        req = route.request
        address = urlsplit(req.url)
        path = address.path
        if not req.url.startswith(BASE + '/'):
            route.abort()
            return
        if not path.startswith('/api/'):
            asset = (ASSETS / (path.lstrip('/') or 'index.html')).resolve()
            if ASSETS not in asset.parents or not asset.is_file():
                route.fulfill(status=404, body='missing')
                return
            mime = {'.js': 'application/javascript', '.html': 'text/html; charset=utf-8', '.css': 'text/css'}.get(asset.suffix)
            route.fulfill(status=200, body=asset.read_bytes(), content_type=mime or mimetypes.guess_type(asset.name)[0] or 'application/octet-stream')
            return
        if tag in self.blocked:
            route.abort()
            return
        payload = req.post_data_buffer or b''
        packet = json.loads(payload) if payload else {}
        changes = packet.get('changes', [])
        check = path == '/api/sync'
        if check and changes and tag in self.reject:
            status, code = self.reject.pop(tag)
            self.calls.append((tag, 'sync', status, len(changes), code))
            route.fulfill(status=status, json={'error': code, 'index': 0})
            return
        response = self.send(dict(url=req.url, method=req.method, headers=req.all_headers(), data=base64.b64encode(payload).decode()))
        assert 'error' not in response, response.get('error')
        body = base64.b64decode(response['body'])
        code = json.loads(body).get('error', '') if body and response['status'] >= 400 else ''
        self.calls.append((tag, path.split('/')[2], response['status'], len(changes), code))
        if (tag,path) in self.lose_reply and response['status']==200:
            self.lose_reply.remove((tag,path))
            route.abort()
        elif check and changes and tag in self.drop and response['status'] == 200:
            self.drop.remove(tag)
            route.abort()
        else:
            route.fulfill(status=response['status'], headers=response['headers'], body=body)

    def visit(self, browser, tag, seed=None, meta=None, size=(390,844), offline=False, init=None, locale='ru-RU'):
        ctx = browser.new_context(service_workers='block', accept_downloads=True, locale=locale,
                                  viewport={'width':size[0],'height':size[1]})
        ctx.route('**/*',lambda route:self.intercept(route,tag))
        if hasattr(ctx,'route_web_socket'):
            ctx.route_web_socket('**/*', lambda ws:ws.close())
        p = ctx.new_page()
        p.set_default_timeout(6000)
        p.on('pageerror', lambda e:self.errors.append((tag, str(e).splitlines()[0][:130])))
        if seed is not None or meta is not None:
            rows = {k:v for k,v in [(OLD,seed),(SYNC,meta)] if v is not None}
            p.add_init_script("""if(!sessionStorage.seeded){sessionStorage.seeded='1';
              for(const [k,v] of Object.entries("""+json.dumps(rows)+""")) localStorage.setItem(k,JSON.stringify(v))}""")
        if offline:
            self.blocked.add(tag)
            p.add_init_script("if (!sessionStorage.ready) Object.defineProperty(navigator,'onLine',{value:false,configurable:true})")
        if init:
            p.add_init_script(init)
        p.goto(BASE)
        p.wait_for_selector('#main > *',state='attached')
        p.wait_for_timeout(90)
        return p

    def online(self,p,tag,connect=True):
        if connect:
            self.blocked.discard(tag)
            p.evaluate("""()=>{sessionStorage.ready='1';delete navigator.onLine;window.dispatchEvent(new Event('online'))}""")
        else:
            self.blocked.add(tag)
            p.evaluate("""()=>{sessionStorage.removeItem('ready');Object.defineProperty(navigator,'onLine',{value:false,configurable:true});window.dispatchEvent(new Event('offline'))}""")

    def exchange(self,p,tag,allow_pending=False):
        start = len(self.calls)
        self.online(p,tag)
        limit = time.monotonic()+7
        while time.monotonic()<limit:
            p.wait_for_timeout(55)
            syncs = [x for x in self.calls[start:] if x[0]==tag and x[1]=='sync']
            if syncs and syncs[-1][2] == 200:
                if allow_pending or not queue(p):
                    p.wait_for_timeout(90)
                    return
            assert not self.errors, self.errors
        raise AssertionError((tag,self.calls[-7:],len(queue(p)),self.errors))

    def family(self,browser,seed,size=(390,844)):
        a = self.visit(browser,'A',seed,size=size)
        self.exchange(a,'A')
        go(a,'family')
        if a.locator('#setup-form').count():
            a.fill('#setup-name','Участник А')
            a.locator('#setup-form button[type=submit]').click()
            a.wait_for_selector('#setup-form',state='detached')
        q = self.visit(browser,'B',size=size)
        self.join(a,q)
        return a,q

    def join(self,a,q,*,first_page_only=False,same_participant=False):
        go(a,'family')
        a.click('[data-act=invite-self]' if same_participant else '[data-act=invite]')
        code = a.locator('#sheet .key').inner_text().rsplit('/',1)[1]
        a.click('#sheet button[data-act=sheet-cancel]')
        go(q,'join')
        q.fill('#join-code',code)
        q.fill('#join-name','Участник Б')
        q.click('#join-form button[type=submit]')
        q.wait_for_selector('#join-form', state='detached')
        if first_page_only:
            # The app starts the first fetch as part of joining. In tests
            # that interrupt page two, wait for the durable cursor instead
            # of requiring another successful fetch after it was saved.
            q.wait_for_function("key=>JSON.parse(localStorage[key])?.meta?.more === true",arg=SNAP)
            return
        self.exchange(q,'B')
        self.exchange(a,'A')
        go(a)
        go(q)


@contextlib.contextmanager
def run():
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, args=['--disable-background-networking',
                  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
        worker = LocalWorker()
        try:
            yield browser,worker
            # A background request may still be reading its headers. Keep the
            # pages and Worker alive until intercepted requests have finished.
            # Block new network access before removing the local routes.
            for context in browser.contexts:
                context.set_offline(True)
                context.unroute_all(behavior='wait')
            assert not worker.errors,worker.errors
        finally:
            browser.close()
            worker.close()


def go(p,where=''):
    p.goto(BASE+'/#/'+where)
    p.wait_for_timeout(80)


def data(p):
    return p.evaluate("key=>JSON.parse(localStorage.getItem(key))?.db", SNAP)


def queue(p):
    return p.evaluate("key=>Object.keys(JSON.parse(localStorage.getItem(key))?.meta?.pending||{})", SNAP)


def day(p):
    return p.evaluate("""()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')}""")


def journal(date, per=2):
    return {'version':1,'demo':False,'pets':[{'id':'one','name':'Лиса','kind':'dog'}],
            'records':[{'id':'course01','pet':'one','title':'Курс А','type':'course','date':date,
                        'days':7,'perDay':per,'marks':{}}],
            'weights':[{'id':'w'+str(i),'pet':'one','date':date,'kg':7+i/100} for i in range(20)]}


def fail_save(p):
    p.evaluate("""key=>{const set=Storage.prototype.setItem; window.resumeWrites=()=>{Storage.prototype.setItem=set};
      Storage.prototype.setItem=function(k,v){if(k===key) throw new DOMException('test','QuotaExceededError');return set.call(this,k,v)}}""", SNAP)


def resume(p):
    p.evaluate('window.resumeWrites()')


def count(p):
    for r in data(p)['records']:
        if r['type'] == 'course':
            return r['marks'].get(day(p),0)


def take(p):
    p.locator('[data-act=take]').first.click()


def add_weight(p,kg='8,05',submit=True):
    p.locator('.fab').click()
    p.locator('[data-act=sheet-type][data-v=weight]').click()
    p.fill('#f-kg',kg)
    if submit:
        p.locator('#add-form button[type=submit]').click()


def sync_pair(s,a,b,allow_pending=False):
    for page, tag in [(a,'A'),(b,'B'),(a,'A'),(b,'B')]:
        s.exchange(page,tag,allow_pending)

