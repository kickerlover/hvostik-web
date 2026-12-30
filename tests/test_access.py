"""Владелец, член семьи и отдельный помощник. Только локальные запросы."""
import datetime
import unittest

from local_browser import BASE, SNAP, data, go, journal, run


def seed():
    state=journal(datetime.date.today().isoformat())
    state['pets'].append({'id':'two','name':'Другая','kind':'cat'})
    state['records'][0]['note']='Личная заметка'
    return state


def issue(a):
    go(a,'family')
    a.click('[data-act=helpers]')
    a.click('[data-act=helper-create]')
    a.fill('#g-name','Тестовый помощник')
    a.fill('#g-instruction','Проверить по списку')
    a.check('#grant-form [value=course01]')
    a.click('#grant-form [type=submit]')
    panel=a.locator('#guest-tasks').inner_text()
    assert 'Личная заметка' not in panel and 'Другая' not in panel
    assert a.locator('#guest-tasks button').first.is_disabled()
    a.click('[data-act=helper-issue]')
    url=a.locator('#sheet .key').inner_text()
    a.click('#sheet button[data-act=sheet-cancel]')
    a.wait_for_selector('#sheet .sheet',state='detached')
    return url,panel


def enter(b,s,url):
    context=b.new_context(viewport=dict(width=320,height=660))
    context.route('**/*',lambda route:s.intercept(route,'G'))
    g=context.new_page()
    g.set_default_timeout(6000)
    g.on('pageerror',lambda e:s.errors.append(('G',str(e)[:100])))
    g.goto(url)
    return g


class Access(unittest.TestCase):
    def test_guest_loses_access_but_fact_stays(self):
        with run() as (b,s):
            a,q=s.family(b,seed(),size=(320,680))
            go(q,'family')
            self.assertFalse(q.locator('[data-act=helpers]').count())
            url,panel=issue(a)
            g=enter(b,s,url)
            self.assertEqual(g.locator('#guest-tasks').inner_text(),panel)
            self.assertEqual(g.url,BASE+'/helper.html')
            self.assertEqual(g.evaluate('localStorage.length + sessionStorage.length'),0)
            self.assertLessEqual(g.evaluate('document.documentElement.scrollWidth'),320)
            self.assertFalse([x for x in s.calls if x[0]=='G' and x[1]!='helper'])
            g.click('[data-op=take]')
            g.wait_for_selector('[data-op=undo]')
            g.context.set_offline(True)
            g.wait_for_selector('#guest-tasks',state='detached')
            self.assertNotIn('Курс А',g.locator('body').inner_text())
            g.context.set_offline(False)
            g.wait_for_selector('[data-op=undo]')
            a.click('[data-act=helpers]')
            a.click('[data-act=helper-revoke]')
            a.click('[data-act=confirm-ok]')
            a.wait_for_selector('[data-act=helper-create]')
            g.reload()
            g.wait_for_selector('#guest-form')
            self.assertNotIn('Курс А',g.locator('body').inner_text())
            s.exchange(q,'B')
            self.assertEqual(data(q)['records'][0]['events'][0]['by'],'Тестовый помощник')
            go(q,'family')
            q.click('[data-act=activity]')
            self.assertIn('Тестовый помощник',q.locator('.change-line').first.inner_text())

    def test_explicit_transfer_drops_previous_privileges(self):
        with run() as (b,s):
            a,q=s.family(b,seed())
            go(a,'family')
            a.click('[data-persist=family-rights] summary')
            a.click('[data-act=transfer]')
            a.click('[data-act=confirm-ok]')
            a.wait_for_selector('#sheet .sheet',state='detached')
            self.assertTrue(a.locator('[data-act=helpers]').count())
            s.exchange(q,'B')
            go(q,'family')
            q.click('[data-act=accept-owner]')
            q.click('[data-act=confirm-ok]')
            q.wait_for_selector('#sheet .key')
            q.click('#sheet button[data-act=sheet-cancel]')
            s.exchange(a,'A')
            self.assertEqual(a.evaluate('k=>JSON.parse(localStorage[k]).meta.family.role',SNAP),'family')
            self.assertFalse(a.locator('[data-act=helpers],[data-act=invite]').count())
            self.assertTrue(q.locator('[data-act=helpers]').count())

    def test_stale_owner_cannot_download_from_settings(self):
        with run() as (b,s):
            a,q=s.family(b,seed())
            go(a,'family')
            a.click('[data-persist=family-rights] summary')
            a.click('[data-act=transfer]')
            a.click('[data-act=confirm-ok]')
            a.wait_for_selector('#sheet .sheet',state='detached')
            go(a,'settings')
            downloads=[]
            a.on('download',lambda _:downloads.append(True))
            s.exchange(q,'B')
            go(q,'family')
            q.click('[data-act=accept-owner]')
            q.click('[data-act=confirm-ok]')
            q.wait_for_selector('#sheet .key')
            self.assertTrue(a.locator('[data-act=export]').is_enabled())
            a.click('[data-act=export]')
            a.wait_for_function("() => document.querySelector('[data-act=export]')?.disabled",timeout=2500)
            self.assertFalse(downloads)
            self.assertEqual(a.evaluate('k=>JSON.parse(localStorage[k]).meta.family.role',SNAP),'family')

    def test_pending_pet_deletion_after_transfer_keeps_family_and_files(self):
        from test_archive import seed as with_visit, archive, attach, fake_image, close
        from local_browser import queue
        with run() as (b,s):
            a,q=s.family(b,with_visit())
            archive(a)
            attach(a,fake_image(a))
            close(a)
            go(a,'family')
            a.click('[data-persist=family-rights] summary')
            a.click('[data-act=transfer]')
            a.click('[data-act=confirm-ok]')
            a.wait_for_selector('#sheet .sheet',state='detached')
            s.online(a,'A',False)
            go(a,'pet/one/edit')
            a.click('[data-act=del-pet]')
            a.click('[data-act=confirm-ok]')
            a.wait_for_selector('#sheet .sheet',state='detached')
            self.assertEqual(len(data(a)['pets']),1)
            s.exchange(q,'B')
            go(q,'family')
            q.click('[data-act=accept-owner]')
            q.click('[data-act=confirm-ok]')
            q.wait_for_selector('#sheet .key')
            s.exchange(a,'A',allow_pending=True)
            a.wait_for_selector('[data-act=review-family-state]',timeout=3500)
            self.assertEqual(len(data(q)['pets']),2)
            before=queue(a)
            a.click('[data-act=review-family-state]')
            a.click('#sheet [data-act=sheet-cancel]')
            self.assertEqual(queue(a),before)
            a.click('[data-act=review-family-state]')
            a.click('#sheet [data-act=confirm-ok]')
            s.exchange(a,'A')
            self.assertEqual(len(data(a)['pets']),2)
            self.assertEqual(data(a)['records'],data(q)['records'])
            self.assertEqual(queue(a),[])
            archive(a)
            self.assertEqual(a.locator('.file-row').count(),1)

    def test_concurrent_claims_without_network(self):
        with run() as (b,s):
            a,q=s.family(b,seed())
            for p,tag in [(a,'A'),(q,'B')]:
                s.online(p,tag,False)
                go(p,'pet/one')
                p.click('[data-act=claim]')
                self.assertIn('Ждёт',p.locator('.claim').inner_text())
            s.exchange(a,'A')
            s.exchange(q,'B')
            s.exchange(a,'A')
            for p in (a,q):
                p.wait_for_function('k=>!JSON.parse(localStorage[k]).meta.claimQueue?.length',arg=SNAP)
                self.assertIn('Участник А',p.locator('.claim').inner_text())
                self.assertFalse(data(p)['records'][0]['marks'])
            self.assertEqual(q.locator('[data-act=claim]').count(),0)


    def test_owner_links_second_member_phone_and_excludes_all(self):
        with run() as (b,s):
            a,q=s.family(b,seed(),size=(320,612))
            go(a,'family')
            a.click('[data-persist=family-rights] summary')
            a.click('[data-act=invite-member]')
            code=a.locator('#sheet .key').inner_text().rsplit('/',1)[1]
            self.assertIn('Участник Б',a.inner_text('#sheet'))
            a.click('#sheet button[data-act=sheet-cancel]')
            r=s.visit(b,'C')
            go(r,'join')
            r.fill('#join-code',code)
            r.fill('#join-name','Другой телефон')
            r.click('#join-form button[type=submit]')
            r.wait_for_selector('#join-form',state='detached')
            for p,tag in [(r,'C'),(a,'A'),(q,'B')]:
                s.exchange(p,tag)
            who=lambda p:p.evaluate('k=>JSON.parse(localStorage[k]).meta.family.participantId',SNAP)
            self.assertEqual(who(q),who(r))
            self.assertNotEqual(who(a),who(q))
            go(r,'family')
            self.assertFalse(r.locator('[data-act=invite],[data-act=invite-member],[data-act=transfer]').count())
            self.assertEqual(a.locator('[data-act=kick]').count(),2)
            tools=a.locator('.member-tools')
            self.assertEqual(tools.count(),1)
            self.assertIn('Другой телефон',tools.inner_text())
            self.assertIn('Устройств — 2',tools.inner_text())
            a.click('[data-act=remove-participant]')
            a.click('[data-act=confirm-ok]')
            a.wait_for_selector('[data-act=kick]',state='detached')
            for p,tag in [(r,'C'),(q,'B')]:
                s.online(p,tag)
                p.wait_for_function('k=>!JSON.parse(localStorage[k])?.meta',arg=SNAP)
                self.assertFalse(data(p)['pets'])
            self.assertTrue(data(a)['pets'])
            self.assertFalse(s.errors,s.errors)

    def test_h704_claim_release_and_execution_by_other_member_both_orders(self):
        from local_browser import sync_pair
        from test_edit_events import seed as weekly, deadlines
        for reverse in (False,True):
            with self.subTest(reverse=reverse),run() as (b,s):
                a,q=s.family(b,weekly(),size=(320,568))
                users=[(a,'A','Участник А'),(q,'B','Участник Б')]
                if reverse:
                    users.reverse()
                for p,tag,_ in users:
                    s.online(p,tag,False)
                    go(p,'pet/one')
                    p.click('[data-act=claim][data-id=nails]')
                for p,tag,_ in users:
                    s.exchange(p,tag)
                sync_pair(s,a,q)
                first,second=users[0][0],users[1][0]
                for p,_,_ in users:
                    self.assertIn(users[0][2],p.inner_text('.claim'))
                    self.assertEqual(len(data(p)['records']),1)
                    self.assertEqual(deadlines(p)[0][1],0)
                first.click('[data-act=claim][data-id=nails]')
                sync_pair(s,a,q)
                second.click('[data-act=claim][data-id=nails]')
                sync_pair(s,a,q)
                self.assertIn(users[1][2],first.inner_text('.claim'))
                first.click('[data-act=done][data-id=nails]')
                first.wait_for_selector('#toast button')
                sync_pair(s,a,q)
                for p,tag,_ in users:
                    p.reload()
                    s.exchange(p,tag)
                    result=next(x for x in data(p)['records'] if x.get('sourceId')=='nails')
                    self.assertEqual(result['by'],users[0][2])
                    self.assertEqual(deadlines(p)[0][1],7)
                    self.assertIn('Свободно',p.inner_text('.claim'))
                self.assertFalse(s.errors,s.errors)


    def test_owner_activation_reply_is_lost_reissue_and_return(self):
        with run() as (b,s):
            a,q=s.family(b,seed(),size=(320,612))
            go(a,'family')
            a.click('[data-persist=family-rights] summary')
            a.click('[data-act=transfer]')
            a.click('[data-act=confirm-ok]')
            a.wait_for_selector('#sheet .sheet',state='detached')
            s.exchange(q,'B')
            go(q,'family')
            q.click('[data-act=accept-owner]')
            s.lose_reply.add(('B','/api/family/accept'))
            q.click('[data-act=confirm-ok]')
            q.wait_for_selector('#sheet .sheet',state='detached')
            self.assertFalse(s.lose_reply)
            self.assertFalse(q.locator('#sheet .key').count())
            for p,tag in [(a,'A'),(q,'B')]:
                p.reload()
                s.exchange(p,tag)
                go(p,'family')
            role=lambda page:page.evaluate('k=>JSON.parse(localStorage[k]).meta.family.role',SNAP)
            self.assertEqual((role(a),role(q)),('family','owner'))
            self.assertFalse(a.locator('[data-act=helpers],[data-act=invite]').count())
            self.assertFalse(q.locator('[data-act=accept-owner]').count())
            go(a,'settings')
            for act in ('wipe','import','export'):
                self.assertEqual(a.locator(f'[data-act={act}]:enabled:visible').count(),0)
            q.click('[data-act=rotate]')
            q.click('[data-act=confirm-ok]')
            recovery=q.locator('#sheet .key').inner_text()
            r=s.visit(b,'C')
            go(r,'join')
            r.fill('#join-code',recovery)
            r.fill('#join-name','Возврат')
            r.click('#join-form [type=submit]')
            r.wait_for_selector('#join-form',state='detached')
            s.exchange(r,'C')
            self.assertEqual(role(r),'owner')
            actor=lambda page:page.evaluate('k=>JSON.parse(localStorage[k]).meta.family.participantId',SNAP)
            self.assertEqual(actor(q),actor(r))
            self.assertNotEqual(actor(a),actor(r))
            self.assertEqual(len(data(r)['pets']),2)
            self.assertFalse(s.errors,s.errors)

    def test_guest_lost_receipt_then_live_revoke(self):
        with run() as (b,s):
            a,q=s.family(b,seed(),size=(320,680))
            url,_=issue(a)
            g=enter(b,s,url)
            s.lose_reply.add(('G','/api/helper/mark'))
            g.click('[data-op=take]')
            g.wait_for_selector('#retry')
            self.assertFalse(s.lose_reply)
            self.assertIn('Результат отметки неизвестен',g.inner_text('#message'))
            self.assertFalse(g.locator('[data-op=take]').count())
            g.click('#retry')
            g.wait_for_selector('[data-op=undo]')
            self.assertIn('подтверждена',g.inner_text('#message'))
            a.click('[data-act=helpers]')
            a.click('[data-act=helper-revoke]')
            a.click('[data-act=confirm-ok]')
            a.wait_for_selector('[data-act=helper-create]')
            g.evaluate("window.dispatchEvent(new Event('online'))")
            g.wait_for_selector('#guest-form')
            self.assertNotIn('Курс А',g.inner_text('body'))
            self.assertEqual(g.evaluate('localStorage.length + sessionStorage.length'),0)
            s.exchange(q,'B')
            facts=next(row for row in data(q)['records'] if row['id']=='course01')['events']
            self.assertEqual(len(facts),1)
            self.assertEqual(facts[0]['by'],'Тестовый помощник')
            self.assertFalse(s.errors,s.errors)
