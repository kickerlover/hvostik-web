"""Lost family replies, including a committed join with no cookie at all."""
import base64
import datetime
import unittest

from local_browser import SNAP, add_weight, data, go, journal, queue, run


def member_count(page):
    return page.evaluate("k=>JSON.parse(localStorage[k]).meta.members.length", SNAP)


def invitation(a):
    a.click('[data-act=invite]')
    code = a.locator('#sheet .key').inner_text().rsplit('/', 1)[1]
    a.click('#sheet button[data-act=sheet-cancel]')
    a.wait_for_selector('#sheet .sheet', state='detached')
    return code


def submit_join(b, code):
    b.fill('#join-code', code)
    b.fill('#join-name', 'Участник Б')
    b.click('#join-form button[type=submit]')


class FamilyReplies(unittest.TestCase):
    def setUp(self):
        stack = run()
        self.browser, self.w = stack.__enter__()
        self.addCleanup(stack.__exit__, None, None, None)
        self.seed = journal(datetime.date.today().isoformat())
        a = self.a = self.w.visit(self.browser, 'A', self.seed)
        self.w.exchange(a, 'A')
        go(a, 'family')
        a.fill('#setup-name', 'Участник А')
        a.click('#setup-form button[type=submit]')
        a.wait_for_selector('#setup-form', state='detached')
        self.b = self.w.visit(self.browser, 'B')
        go(self.b, 'join')

    def test_join_lost_before_headers_one_time_code_and_no_third_member(self):
        a, b = self.a, self.b
        code = invitation(a)
        # Deliver the request to the actual handler but suppress the complete response.
        # This is deliberately different from losing JSON after Set-Cookie.
        lost = []
        def cut(route):
            req = route.request
            res = self.w.send(dict(url=req.url, method=req.method, headers=req.all_headers(),
                                   data=base64.b64encode(req.post_data_buffer).decode()))
            lost.append(res['status'])
            route.abort()
        b.route('**/api/join', cut, times=1)
        submit_join(b, code)
        b.wait_for_selector('#join-err:visible')
        self.assertEqual(lost, [200])
        self.assertFalse(b.context.cookies())
        b.wait_for_function('k=>!JSON.parse(localStorage[k]||"{}").connecting', arg=SNAP)
        with b.expect_response('**/api/join') as denied:
            submit_join(b, code)
        self.assertEqual(denied.value.status, 404)
        self.assertEqual(denied.value.json()['error'], 'bad_code')
        self.w.exchange(a, 'A')
        self.assertEqual(member_count(a), 1)
        submit_join(b, invitation(a))
        b.wait_for_selector('#join-form', state='detached')
        self.w.exchange(b, 'B')
        self.w.exchange(a, 'A')
        for p in (a, b):
            self.assertEqual(member_count(p), 2)
            self.assertEqual(len(data(p)['weights']), 20)
        self.assertEqual(a.locator('[data-act=kick]').count(), 1)

    def test_join_lost_after_headers_recovers_and_leaves_join_form(self):
        a, b = self.a, self.b
        b.evaluate("""()=>{const f=window.fetch;window.fetch=async(...args)=>{
          const r=await f(...args);
          if(args[0]==='/api/join' && r.ok) r.json=()=>Promise.reject(new Error('lost'));
          return r;
        }}""")
        submit_join(b, invitation(a))
        b.wait_for_function("k=>JSON.parse(localStorage[k]||'{}').db?.weights.length===20", arg=SNAP)
        b.wait_for_selector('#join-form', state='detached')
        self.w.exchange(a, 'A')
        self.assertEqual(member_count(a), 2)
        self.assertEqual(sum(call[:2] == ('B', 'join') for call in self.w.calls), 1)
        b.reload()
        self.w.exchange(b, 'B')
        self.assertEqual(member_count(b), 2)

    def test_open_family_updates_while_typing_and_after_blur(self):
        a, b = self.a, self.b
        self.assertEqual(len([c for c in self.w.calls if c[1] == 'invites']), 0)
        rights = a.locator('#invite-rights')
        self.assertTrue(rights.is_visible())
        for action in ('менять', 'скачать', 'заменить', 'удалить', 'отключать', 'ключ'):
            self.assertIn(action, rights.inner_text())
        code = invitation(a)
        a.fill('#rename', 'Ещё не сохранено')
        a.locator('#rename').evaluate('el=>el.setSelectionRange(2, 5)')
        self.assertEqual(a.evaluate('document.activeElement.id'), 'rename')
        submit_join(b, code)
        b.wait_for_selector('#join-form', state='detached')
        self.w.exchange(b, 'B')
        self.w.exchange(a, 'A')
        a.wait_for_selector('[data-act=kick]')
        self.assertEqual(a.locator('.fam-hero .num').inner_text(), '2')
        self.assertEqual(a.locator('#rename').evaluate(
            'el=>[el===document.activeElement,el.selectionStart,el.selectionEnd]'), [True, 2, 5])
        a.keyboard.press('Tab')
        go(b, 'family')
        b.fill('#rename', 'Обновлённая подпись')
        with b.expect_response('**/api/me'):
            b.click('#rename-form button')
        self.w.exchange(a, 'A')
        self.assertIn('Обновлённая подпись', a.locator('#family-members').inner_text())
        self.assertEqual(a.input_value('#rename'), 'Ещё не сохранено')
        self.assertNotIn('Ещё не сохранено', b.locator('#family-members').inner_text())

    def test_expired_session_restores_offline_weight_once_to_same_family(self):
        a, b = self.a, self.b
        self.w.join(a, b)
        self.w.online(b, 'B', False)
        add_weight(b, '8,83')
        self.assertEqual(len(queue(b)), 1)
        old_device = b.evaluate('k=>JSON.parse(localStorage[k]).meta.deviceId', SNAP)
        self.assertTrue(self.w.send({'cmd': 'expire', 'device': old_device})['ok'])
        go(b, 'family')
        self.w.online(b, 'B')
        b.get_by_text('Есть неотправленные изменения.', exact=False).first.wait_for()
        self.assertTrue(any(c[0] == 'B' and c[-1] == 'session_expired' for c in self.w.calls))
        b.reload()
        b.get_by_text('Есть неотправленные изменения.', exact=False).first.wait_for()
        self.assertEqual(len(queue(b)), 1)
        self.w.exchange(a, 'A')
        self.assertEqual(member_count(a), 1)
        self.w.join(a, b)
        for page, tag in ((a, 'A'), (b, 'B')):
            page.reload()
            self.w.exchange(page, tag)
            self.assertEqual(member_count(page), 2)
            self.assertEqual(queue(page), [])
            self.assertEqual([row['kg'] for row in data(page)['weights']].count(8.83), 1)
        self.assertEqual(sum(r['data'].get('kg') == 8.83 for r in self.w.items()), 1)

    def test_revoke_lost_reply_refreshes_family_without_losing_offline_boundary(self):
        a, b = self.a, self.b
        self.w.join(a, b)
        self.w.online(b, 'B', False)
        add_weight(b, '8,75')
        go(a, 'family')
        a.click('[data-act=kick]')
        dialog = a.locator('#sheet .sheet')
        for text in ('Без связи', 'неотправленные', 'Скачанные файлы', 'ключ восстановления'):
            self.assertIn(text, dialog.inner_text())
        a.keyboard.press('Escape')
        dialog.wait_for(state='detached')
        self.assertEqual(member_count(a), 2)
        self.assertFalse(any(c[1] == 'devices' for c in self.w.calls))
        a.evaluate("""()=>{const f=window.fetch;window.fetch=async(...args)=>{
          const r=await f(...args);
          if(String(args[0]).startsWith('/api/devices/') && r.ok)
            r.json=()=>Promise.reject(new Error('lost'));
          return r;
        }}""")
        a.click('[data-act=kick]')
        a.click('[data-act=confirm-ok]')
        a.wait_for_selector('#sheet .sheet', state='detached')
        a.wait_for_selector('[data-act=kick]', state='detached')
        self.assertEqual(member_count(a), 1)
        self.assertEqual((len(data(b)['weights']), len(queue(b))), (21, 1))
        self.w.online(b, 'B')
        b.wait_for_function("k=>!JSON.parse(localStorage[k])?.meta", arg=SNAP)
        b.reload()
        b.wait_for_selector('#main > *')
        self.assertFalse(data(b)['pets'] + data(b)['records'] + data(b)['weights'] + queue(b))
        go(a)
        add_weight(a, '8,95')
        self.w.exchange(a, 'A')
        a.reload()
        self.w.exchange(a, 'A')
        self.assertEqual(len(data(a)['records']), 1)
        self.assertEqual(len(data(a)['weights']), 21)
        self.assertIn(8.95, [w['kg'] for w in data(a)['weights']])
        self.assertNotIn(8.75, [w['kg'] for w in data(a)['weights']])
