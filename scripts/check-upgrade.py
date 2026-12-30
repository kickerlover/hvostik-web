"""Дополнительная проба с локальной копией программы 1.20.0 без данных."""
import datetime
import json
from pathlib import Path
import sys
import unittest

root=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(root/'tests'))
from local_browser import ASSETS, OLD, SNAP, add_weight, data, journal, queue
from test_updates import Updates


class Upgrade(Updates):
    def old_device(self,ctx,first):
        p=ctx.new_page()
        p.set_default_timeout(10000)
        if first:
            # Стартовый объект хранится только до первого открытия.
            p.add_init_script("if (!sessionStorage.seeded){sessionStorage.seeded='1';const x="+
                json.dumps(journal(datetime.date.today().isoformat()))+""";
                const canvas=document.createElement('canvas');canvas.width=canvas.height=800;
                x.pets[0].photo=canvas.toDataURL('image/jpeg');
                localStorage.setItem('"""+OLD+"""',JSON.stringify(x))}""")
        p.goto(self.url+'/#/settings')
        p.wait_for_selector('#main > *')
        self.assertIn('1.20.0',p.inner_text('#main'))
        self.until(p,lambda:p.evaluate('Boolean(navigator.serviceWorker.controller)'))
        self.assertIn('hvostik-v48',p.evaluate('caches.keys()'))
        return p

    def test_upgrade(self):
        a=self.old_device(self.ctx,True)
        self.until(a,lambda:len(self.worker.items())==22 and not queue(a))
        photo=data(a)['pets'][0]['photo']
        a.goto(self.url+'/#/family')
        if a.locator('#setup-form').count():
            a.fill('#setup-name','Участник А')
            a.click('#setup-form [type=submit]')
        a.click('[data-act=invite]')
        code=a.locator('#sheet .key').inner_text().rsplit('/',1)[1]
        a.click('#sheet button[data-act=sheet-cancel]')
        other=self.browser.new_context(viewport={'width':320,'height':660},locale='ru-RU')
        self.addCleanup(other.close)
        b=self.old_device(other,False)
        b.goto(self.url+'/#/join')
        b.fill('#join-code',code)
        b.fill('#join-name','Участник Б')
        b.click('#join-form [type=submit]')
        b.wait_for_selector('#join-form',state='detached')
        self.until(b,lambda:len((data(b) or {}).get('weights',[]))==20)
        tabs=self.ctx.new_page()
        tabs.goto(self.url)
        tabs.wait_for_selector('.pcard')
        self.host.block=True
        other.set_offline(True)
        add_weight(tabs,'8,25')
        add_weight(b,'8,35')
        self.assertEqual(len(queue(a)),1)
        self.assertEqual(len(queue(b)),1)
        self.assertEqual(self.worker.send({'cmd':'upgrade'}),{'ok':True})
        self.host.assets=ASSETS
        self.assertEqual(self.update(a),'installed')
        self.assertIn('hvostik-v48',a.evaluate('caches.keys()'))
        self.ctx.set_offline(True)
        tabs.close()
        a.close()
        r=self.ctx.new_page()
        r.goto(self.url+'/#/settings',wait_until='domcontentloaded')
        r.wait_for_selector('[data-act=check-update]')
        self.assertIn(self.revision,r.inner_text('#main'))
        self.assertNotIn('hvostik-v48',r.evaluate('caches.keys()'))
        self.assertEqual(data(r)['pets'][0]['photo'],photo)
        self.assertEqual(len(data(r)['weights']),21)
        self.assertEqual(len(queue(r)),1)
        self.host.block=False
        self.ctx.set_offline(False)
        self.until(r,lambda:not queue(r) and len(self.worker.items())==23)
        self.assertEqual(r.evaluate('k=>JSON.parse(localStorage[k]).meta.family.role',SNAP),'legacy')
        # Вторая сессия всё ещё работает со старым скриптом. Сервер не
        # принимает от неё устаревшие правки после записи нового формата.
        statuses=[]
        b.on('response',lambda res:statuses.append(res.status) if res.url.endswith('/api/sync') else None)
        other.set_offline(False)
        b.evaluate("window.dispatchEvent(new Event('online'))")
        self.until(b,lambda:409 in statuses)
        self.assertEqual(len(queue(b)),1)
        self.assertEqual(len(self.worker.items()),23)
        self.assertEqual(self.update(b),'installed')
        b.close()
        current=other.new_page()
        current.goto(self.url+'/#/settings')
        current.wait_for_selector('[data-act=check-update]')
        self.until(current,lambda:not queue(current) and len(self.worker.items())==24)
        r.evaluate("window.dispatchEvent(new Event('online'))")
        self.until(r,lambda:len(data(r)['weights'])==22)
        for page in [r,current]:
            self.assertEqual(len(data(page)['weights']),22)
            self.assertEqual(data(page)['pets'][0]['photo'],photo)
            self.assertFalse(queue(page))
        rows=self.worker.items()
        for value in [8.25,8.35]:
            self.assertEqual(sum(m['data'].get('kg')==value for m in rows),1)
        self.assertFalse(self.host.problems)


if __name__=='__main__':
    if len(sys.argv)!=2:
        sys.exit('Укажите путь к проверенной отдельной локальной копии Хвостика 1.20.0.')
    prev=Path(sys.argv[1]).resolve(strict=True)
    package=json.loads((prev/'package.json').read_text('utf-8-sig'))
    if prev==root or package['version']!='1.20.0' or package['name']!='hvostik-web':
        sys.exit('Нужна отдельная копия 1.20.0.')
    Upgrade.previous=prev
    result=unittest.TextTestRunner(verbosity=2,stream=sys.stdout).run(Upgrade('test_upgrade'))
    sys.exit(0 if result.wasSuccessful() else 1)
