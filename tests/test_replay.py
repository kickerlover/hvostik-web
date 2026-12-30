"""Older local edits, damaged replies and delayed acknowledgements."""
import datetime
import unittest

from local_browser import (
    SNAP, add_weight, count, data, day, go, journal, queue, run, sync_pair, take
)
from test_edges import as_legacy
from test_reliability import snapshot, visit_course
from test_backup import CONFIRM, choose, download, restoration


class Replay(unittest.TestCase):
    def setUp(self):
        stack = run()
        self.browser, self.s = stack.__enter__()
        self.addCleanup(stack.__exit__, None, None, None)
        self.today = datetime.date.today().isoformat()
        self.seed = journal(self.today)

    def test_malformed_snapshot_stays_intact_and_cannot_start_a_sync(self):
        for fault in ['duplicate', 'missing', 'queue']:
            with self.subTest(fault=fault):
                p = self.s.visit(self.browser, fault, self.seed, offline=True)
                p.evaluate("""([k, fault]) => {
                  const value = JSON.parse(localStorage[k]);
                  if (fault === 'duplicate') value.db.weights.push(value.db.weights[0]);
                  if (fault === 'missing') value.db.pets = [null];
                  if (fault === 'queue') value.meta = {pending: {'weight:w0':null}, versions:{}, members:[], cursor:0};
                  sessionStorage.original = localStorage[k] = JSON.stringify(value);
                }""", [SNAP, fault])
                p.reload()
                self.assertIn('не перезаписаны', p.locator('.review').inner_text())
                self.s.online(p, fault)
                p.wait_for_timeout(175)
                self.assertTrue(p.evaluate("k => localStorage[k] === sessionStorage.original", SNAP))
                self.assertFalse(any(c[0] == fault and c[1] in ('sync', 'journal') for c in self.s.calls))
                p.context.close()

    def test_pending_v1_undo_is_not_recreated_by_migration(self):
        # v1 saved a count, not the event history. A pending reduction from
        # two to one is a real change, even though no event is available.
        self.seed['records'][0]['marks'] = {self.today: 2}
        a, b = self.s.family(self.browser, self.seed)
        self.s.online(b, 'B', False)
        as_legacy(b, 'mixed')
        self.assertEqual(count(b), 1)
        self.s.exchange(b, 'B', allow_pending=True)
        if b.locator('[data-act=review-local]').count():
            self.assertIn('1 из 2', b.locator('.review').inner_text())
            self.assertIn('2 из 2', b.locator('.review').inner_text())
            b.click('[data-act=review-local]')
        sync_pair(self.s, a, b)
        a.reload()
        b.reload()
        sync_pair(self.s, a, b)
        self.assertEqual((count(a), count(b)), (1, 1))
        self.assertEqual(snapshot(a), snapshot(b))

    def test_undo_on_both_sides_of_upgrade(self):
        self.seed['records'][0]['marks'] = {self.today: 2}
        a, b = self.s.family(self.browser, self.seed)
        self.s.online(b, 'B', False)
        as_legacy(b, 'mixed')
        visit_course(b)
        b.click('[data-act=untake]')
        self.assertEqual(count(b), 0)
        go(b)
        sync_pair(self.s, a, b, allow_pending=True)
        b.click('[data-act=review-local]')
        sync_pair(self.s, a, b)
        self.assertEqual((count(a), count(b)), (0, 0))
        self.assertEqual(len([e for e in data(a)['records'][0]['events'] if e['kind'] == 'undo']), 2)
        self.assertEqual(snapshot(a), snapshot(b))

    def test_partial_download_cannot_be_exported_as_a_full_backup(self):
        self.seed['weights'] = [dict(id='x'+str(i), pet='one', date=self.today, kg=6.9) for i in range(1001)]
        a = self.s.visit(self.browser, 'A', self.seed)
        self.s.exchange(a,'A')
        go(a, 'family')
        a.fill('#setup-name', 'Участник А')
        a.click('#setup-form button[type=submit]')
        a.wait_for_selector('#setup-form', state='detached')
        b = self.s.visit(self.browser, 'B')
        b.evaluate("""() => {const send = window.fetch; window.cut = true;
          window.fetch=(...args) => {
            if (window.cut && args[0]==='/api/sync' && JSON.parse(args[1].body).since>0)
              return Promise.resolve(new Response('{}',{status:503}));
            return send(...args);
          };
        }""")
        # Полная выгрузка D02 доступна только на другом устройстве владельца.
        self.s.join(a, b, first_page_only=True, same_participant=True)
        go(b, 'settings')
        self.assertEqual(len(data(b)['weights']), 998)
        self.assertTrue(b.locator('[data-act=export]').is_disabled())
        self.assertTrue(b.locator('[data-act=import]').is_disabled())
        self.assertIn('Ещё не все записи загружены', b.inner_text('#main'))
        b.evaluate("window.cut=false")
        b.click('[data-act=sync-now]')
        b.wait_for_selector('[data-act=export]:enabled')
        backup = download(b)
        self.assertEqual(len(backup['weights']), 1001)
        self.assertEqual({w['id'] for w in backup['weights']}, {w['id'] for w in self.seed['weights']})
        self.assertEqual(snapshot(a), snapshot(b))

    def test_truncated_reply_cannot_skip_a_weight(self):
        a, b = self.s.family(self.browser, self.seed)
        self.s.online(b, 'B', False)
        add_weight(a, '9,31')
        self.s.exchange(a, 'A')
        # A proxy may give us a valid-looking JSON envelope without a row.
        # The cursor must never move past an item that was never received.
        b.evaluate("""() => { const send = window.fetch; window.fetch = async (...args) => {
          const res = await send(...args);
          if(args[0]==='/api/sync' && !sessionStorage.cut) {
            const response = await res.json();
            if(response.items.length) {
              sessionStorage.cut = '1';
              response.items.pop();
            }
            return new Response(JSON.stringify(response),{status:200});
          }
          return res;
        }}""")
        self.s.online(b, 'B')
        b.wait_for_function("sessionStorage.cut==='1'")
        b.wait_for_timeout(120)
        b.reload()
        sync_pair(self.s, a, b)
        self.assertEqual(len(data(b)['weights']), 21)
        self.assertEqual(snapshot(a), snapshot(b))
        self.assertEqual(queue(a) + queue(b), [])

    def wait_drop(self, page, tag):
        self.s.drop.add(tag)
        self.s.online(page, tag)
        for _ in range(90):
            page.wait_for_timeout(40)
            if tag not in self.s.drop:
                break
        self.assertNotIn(tag, self.s.drop)
        self.s.online(page, tag, False)

    def test_interrupted_deletion_is_atomic_for_the_whole_pet(self):
        self.seed['weights'] = [dict(id='w' + str(i), date=self.today, kg=3 + i/100, pet='one')
                                for i in range(140)]
        a, b = self.s.family(self.browser, self.seed)
        before = snapshot(b)
        self.s.online(a, 'A', False)
        go(a, 'pet/one/edit')
        a.click('[data-act=del-pet]')
        a.click(CONFIRM)
        self.assertEqual(len(queue(a)), 142)
        self.wait_drop(a, 'A')
        self.s.exchange(b, 'B')
        self.assertEqual(snapshot(b), before)
        self.assertEqual(len(self.s.items()), 142)
        a.reload()
        sync_pair(self.s, a, b)
        self.assertEqual(snapshot(a), snapshot(b))
        self.assertEqual(snapshot(b), {'pets': [], 'records': [], 'weights': []})
        self.assertEqual(self.s.items(), [])

    @staticmethod
    def rename(page, field, value):
        go(page, 'pet/one/edit')
        page.fill('#pet-form [name=' + field + ']', value)
        page.click('#pet-form button[type=submit]')
        go(page)

    def edit_after_lost_reply(self, restore):
        a, b = self.s.family(self.browser, self.seed)
        original = data(a)['pets'][0]['name']
        if restore:
            # Владелец получает копию при подтверждённых правах. Связь
            # обрывается до локальной замены, ответ первого обмена потеряется.
            go(a, 'settings')
            copy = download(a)
        self.s.online(a, 'A', False)
        if restore:
            copy['pets'][0]['name'] = 'После правки'
            choose(a, copy)
            a.click(CONFIRM)
        else:
            self.rename(a, 'name', 'После правки')
        self.wait_drop(a, 'A')
        self.s.exchange(b, 'B')
        self.assertEqual(data(b)['pets'][0]['name'], 'После правки')
        self.rename(b, 'name', original)
        self.s.exchange(b, 'B')
        rev = next(i['rev'] for i in self.s.items() if i['kind'] == 'pet')
        if not restore:
            self.rename(a, 'breed', 'Новая порода')
        a.reload()
        sync_pair(self.s, a, b)
        self.assertEqual(snapshot(a), snapshot(b))
        self.assertEqual(data(a)['pets'][0]['name'], original)
        self.assertEqual(restoration(a), [False,False,0])
        if not restore:
            self.assertEqual(data(a)['pets'][0]['breed'], 'Новая порода')
        self.assertEqual(next(i['rev'] for i in self.s.items() if i['kind'] == 'pet'), rev + int(not restore))

    def test_lost_restore_ack_then_other_device_reverts_a_field(self):
        self.edit_after_lost_reply(True)

    def test_lost_edit_ack_then_other_device_reverts_a_field(self):
        self.edit_after_lost_reply(False)

    def test_wipe_cannot_delete_a_newer_family_journal(self):
        a, b = self.s.family(self.browser, self.seed)
        go(a, 'settings')
        a.click('[data-act=wipe]')
        add_weight(b, '11,35')
        self.s.exchange(b, 'B')
        a.click(CONFIRM)
        a.wait_for_function("() => document.querySelector('#toast').textContent.includes('Журнал изменился')")
        self.assertTrue(any(c[1] == 'journal' and c[2] == 409 for c in self.s.calls))
        sync_pair(self.s, a, b)
        self.assertEqual(len(data(a)['weights']), 21)
        self.assertEqual(snapshot(a), snapshot(b))
        self.assertEqual(len(self.s.items()), 23)

    def test_confirm_leave_rechecks_another_tab(self):
        a, b = self.s.family(self.browser, self.seed)
        extra = b.context.new_page()
        extra.set_default_timeout(6000)
        extra.add_init_script("Object.defineProperty(navigator,'onLine',{value:false,configurable:true})")
        go(extra)
        go(b, 'family')
        b.click('[data-act=leave]')
        add_weight(extra, '12,31')
        b.wait_for_timeout(150)
        b.click(CONFIRM)
        b.wait_for_timeout(120)
        self.assertEqual(len(data(b)['weights']), 21)
        self.assertFalse(any(c[1] == 'leave' for c in self.s.calls))
        sync_pair(self.s, a, b)
        self.assertEqual(sum(r['kg'] == 12.31 for r in data(a)['weights']), 1)

    def test_save_while_leave_in_flight_is_not_acknowledged(self):
        a, b = self.s.family(self.browser, self.seed)
        extra = b.context.new_page()
        extra.set_default_timeout(6000)
        go(extra)
        go(b, 'family')
        b.evaluate("""() => { const send = window.fetch; window.fetch = async (...args) => {
          if(args[0] === '/api/leave') {
            await new Promise(resolve => window.finishLeave = resolve);
            return new Response('{"error":"unavailable"}', {status:503});
          }
          return send(...args);
        }}""")
        b.click('[data-act=leave]')
        b.click(CONFIRM)
        b.wait_for_function('typeof window.finishLeave === "function"')
        add_weight(extra, '12,32')
        self.assertEqual(len(data(extra)['weights']), 20)
        self.assertEqual(extra.input_value('#f-kg'), '12,32')
        b.evaluate('window.finishLeave()')
        extra.wait_for_function("key=>!JSON.parse(localStorage[key]).meta.leaving", arg=SNAP)
        extra.wait_for_timeout(180)
        extra.click('#add-form button[type=submit]')
        sync_pair(self.s, a, extra)
        self.assertEqual(sum(r['kg'] == 12.32 for r in data(a)['weights']), 1)

    def equal_courses(self, merge):
        self.seed['records'] = []
        a, b = self.s.family(self.browser, self.seed)
        for page, tag in [(a,'A'), (b,'B')]:
            self.s.online(page, tag, False)
            page.click('.fab')
            page.click('[data-act=sheet-type][data-v=course]')
            page.fill('#f-title', 'Учебный курс')
            page.click('#add-form button[type=submit]')
            take(page)
        sync_pair(self.s, a, b)
        ids = {c['events'][0]['id'] for c in data(a)['records']}
        self.assertEqual(len(ids), 2)
        self.s.online(b, 'B', False)
        b.click('[data-act=review-one]' if merge else '[data-act=review-both]')
        self.wait_drop(b, 'B')
        b.reload()
        sync_pair(self.s, a, b)
        if merge:
            self.assertEqual(len(data(a)['records']), 1)
            a.click('[data-act=review-same]')
            sync_pair(self.s, a, b)
        a.reload()
        b.reload()
        sync_pair(self.s, a, b)
        self.assertEqual(snapshot(a), snapshot(b))
        self.assertEqual(len(data(b)['records']), 1 if merge else 2)
        self.assertEqual({e['id'] for c in data(a)['records'] for e in c['events'] if e['kind'] == 'take'}, ids)
        self.assertTrue(all(c['marks'][day(a)] == 1 for c in data(a)['records']))
        self.assertEqual(a.locator('.review').count() + b.locator('.review').count(), 0)

    def test_same_courses_keep_both_confirmations_when_joined(self):
        self.equal_courses(True)

    def test_two_independent_courses_with_the_same_title(self):
        self.equal_courses(False)


if __name__ == '__main__':
    unittest.main(verbosity=2)

