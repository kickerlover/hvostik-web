"""Two independent profiles against the real Worker and a fresh in-memory DB."""
import datetime
import json
import subprocess
import unittest

from local_browser import (
    BASE, ROOT, SNAP, add_weight, data, day, go, journal, queue, run, sync_pair,
)


class Readiness(unittest.TestCase):
    def test_worker_requires_database_and_current_schema(self):
        # Do not log request headers, session information, or the successful journal body.
        check = """
          import worker from './src/worker.js';
          import { localDB } from './tests/local-db.mjs';
          console.log = () => {};
          globalThis.fetch = () => { throw new Error('No external fetch'); };
          const old = localDB({through: 4}), current = localDB();
          const origin = 'http://127.0.0.1';
          async function probe(env, path) {
            const options = path === 'journal' ? {
              method:'POST', headers:{origin, 'content-type':'application/json'},
              body:JSON.stringify({name:'Test'})
            } : {};
            const r = await worker.fetch(new Request(origin+'/api/'+path, options), env);
            return [r.status, r.ok ? null : (await r.json()).error];
          }
          const out = [
            await probe({},'health'), await probe({},'journal'),
            await probe(old,'health'), await probe(current,'health'), await probe(current,'journal')
          ];
          old.db.close(); current.db.close();
          process.stdout.write(JSON.stringify(out));
        """
        result = subprocess.run(['node', '--input-type=module', '-e', check], cwd=ROOT,
                                capture_output=True, check=True, timeout=15)
        self.assertEqual(json.loads(result.stdout),
                         [[503, 'db_unavailable']] * 3 + [[200, None]] * 2)


def fill_visit(page, note='Контроль'):
    page.click('.fab')
    page.click('[data-act=sheet-type][data-v=visit]')
    page.fill('#f-title', 'Осмотр')
    page.fill('#f-concl', 'Синтетическое заключение')
    page.fill('#f-meds', 'Тестовое назначение')
    page.fill('#f-note', note)
    page.fill('#f-cost', '15,75')
    today = datetime.date.fromisoformat(day(page))
    page.fill('#f-next', (today + datetime.timedelta(days=5)).isoformat())


def submit(page):
    page.click('#add-form button[type=submit]')
    page.wait_for_selector('#add-form', state='detached')


def by_id(db):
    return {key: sorted(db[key], key=lambda x: x['id']) for key in ('pets', 'records', 'weights')}


class Integration(unittest.TestCase):
    def setUp(self):
        stack = run()
        self.browser, self.s = stack.__enter__()
        self.addCleanup(stack.__exit__, None, None, None)
        self.today = datetime.date.today()
        self.seed = journal(self.today.isoformat())

    def family(self):
        self.a, self.b = self.s.family(self.browser, self.seed)
        self.pages = {'A': self.a, 'B': self.b}
        self.assertEqual(day(self.a), self.today.isoformat())
        self.assertEqual(day(self.b), day(self.a))
        return self.a, self.b

    def disconnect(self):
        for tag, page in self.pages.items():
            self.s.online(page, tag, False)

    def reopen_offline(self, tag):
        page = self.pages[tag]
        self.s.online(page, tag, False)
        before = (data(page), queue(page))
        page.add_init_script("""if (!sessionStorage.ready)
          Object.defineProperty(navigator,'onLine',{value:false,configurable:true})""")
        page.reload()
        page.wait_for_selector('#main > *', state='attached')
        self.assertEqual((data(page), queue(page)), before)

    def interrupt(self, tag, status):
        """Either reject before writing, or drop the reply after a successful commit."""
        page = self.pages[tag]
        pending = queue(page)
        self.assertTrue(pending)
        initial = self.s.items()
        if status == 503:
            self.s.reject[tag] = (503, 'sync_busy')
            event = 'response'
        else:
            self.s.drop.add(tag)
            event = 'requestfailed'
        with page.expect_event(event, predicate=lambda obj: obj.url == BASE + '/api/sync'):
            self.s.online(page, tag)
        state = 'error' if status == 503 else 'offline'
        label = page.locator('[data-sync-status][data-state=' + state + ']').first
        label.wait_for(state='visible')
        self.assertIn('ждёт отправки', label.inner_text().lower())
        if status == 503:
            self.assertIn('повторим', label.inner_text())
            self.assertIn((tag, 'sync', 503, len(pending), 'sync_busy'), self.s.calls)
            self.assertEqual(self.s.items(), initial)
        else:
            self.assertNotIn(tag, self.s.drop)
            self.assertNotEqual(self.s.items(), initial)
        self.s.online(page, tag, False)
        self.assertEqual(queue(page), pending)

    def assert_converged(self):
        sync_pair(self.s, self.a, self.b)
        left, right = by_id(data(self.a)), by_id(data(self.b))
        self.assertEqual(left, right)
        self.assertEqual(queue(self.a) + queue(self.b), [])
        # Compare actual rows and references, including all IDs and repeated entries.
        server = {'pets': [], 'records': [], 'weights': []}
        for row in self.s.items():
            obj = row['data']
            self.assertEqual(row['id'], obj['id'])
            if row['kind'] == 'record':
                # The client expands optional visit fields on non-visit records.
                for key in ('concl', 'meds', 'nextDate'):
                    obj.setdefault(key, '')
            server[row['kind'] + 's'].append(obj)
        self.assertEqual(by_id(server), left)
        ids = {p['id'] for p in left['pets']}
        for entry in left['weights'] + left['records']:
            self.assertIn(entry['pet'], ids)
        self.assertEqual(self.s.errors, [])
        return left

    def mixed_changes(self, first, second):
        a, b = self.family()
        self.disconnect()
        add_weight(a, '8,25')
        fill_visit(a)
        submit(a)
        add_weight(b, '9,5')
        b.click('.fab')
        b.click('[data-act=sheet-type][data-v=course]')
        b.fill('#f-title', 'Препарат Б')
        b.fill('#f-days', '10')
        b.click('[data-act=sheet-perday][data-v="3"]')
        submit(b)
        expected = data(a)
        expected['weights'].append(data(b)['weights'][-1])
        expected['records'].append(data(b)['records'][-1])
        for tag in (first, second):
            self.assertEqual(len(queue(self.pages[tag])), 2)
            self.interrupt(tag, 503)
        self.reopen_offline(first)
        self.interrupt(first, 200)
        self.assertEqual(len(self.s.items()), 24)
        self.interrupt(second, 200)
        written = self.s.items()
        self.assertEqual(len(written), 26)
        self.reopen_offline(second)
        self.s.exchange(self.pages[second], second)
        self.s.exchange(self.pages[first], first)
        result = self.assert_converged()
        self.assertEqual(self.s.items(), written, 'A retry changed a committed revision')
        self.assertEqual(result['weights'], by_id(expected)['weights'])
        self.assertEqual(result['pets'], expected['pets'])
        self.assertEqual(len(result['records']), 3)
        for local in expected['records']:
            row = next(r for r in result['records'] if r['id'] == local['id'])
            self.assertEqual(local, {k: row[k] for k in local})
        visit = next(r for r in result['records'] if r['type'] == 'visit')
        course = next(r for r in result['records'] if r['title'] == 'Препарат Б')
        self.assertEqual((visit['cost'], visit['by'], visit['nextDate']),
                         (15.75, 'Участник А', (self.today + datetime.timedelta(days=5)).isoformat()))
        self.assertEqual((course['days'], course['perDay'], course['by']), (10, 3, 'Участник Б'))
        for page in (a, b):
            self.assertEqual(page.locator('.review').count(), 0)
            page.reload()
        self.assertEqual(self.assert_converged(), result)

    def test_mixed_changes_a_first(self):
        self.mixed_changes('A', 'B')

    def test_mixed_changes_b_first(self):
        self.mixed_changes('B', 'A')

    def test_service_recovers_after_two_503_without_user_action(self):
        a, b = self.family()
        self.s.online(b, 'B', False)
        add_weight(b, '8,82')
        attempts = []

        def remember(response):
            if response.url == BASE + '/api/sync':
                attempts.append((response.status, response.request.timing['startTime']))
                if len(attempts) == 1:
                    self.s.reject['B'] = (503, 'db_unavailable')

        b.on('response', remember)
        self.s.reject['B'] = (503, 'db_unavailable')
        with b.expect_response(lambda r: r.url == BASE + '/api/sync' and r.status == 200,
                               timeout=15000):
            self.s.online(b, 'B')
            b.wait_for_selector('[data-sync-status][data-state=error]')
            self.assertEqual(len(queue(b)), 1)
            self.assertEqual(len(self.s.items()), 22)
            self.assertEqual(len(data(a)['weights']), 20)
            self.assertIn('повторим', b.locator('[data-sync-status]').first.inner_text())
        b.remove_listener('response', remember)
        self.assertEqual([status for status, _ in attempts], [503, 503, 200])
        # Check minimum backoff without imposing a maximum on a busy test machine.
        self.assertGreaterEqual(attempts[1][1] - attempts[0][1], 1400)
        self.assertGreaterEqual(attempts[2][1] - attempts[1][1], 2900)
        b.wait_for_function("key=>!Object.keys(JSON.parse(localStorage[key]).meta.pending).length",
                            arg=SNAP)
        self.assertEqual(len(self.s.items()), 23)
        result = self.assert_converged()
        self.assertEqual(len([w for w in result['weights'] if w['kg'] == 8.82]), 1)

    def matching_visits(self, choice, tag):
        a, b = self.family()
        self.disconnect()
        for page in (a, b):
            fill_visit(page)
            submit(page)
        # Same title and date, different note. This visit must survive either decision.
        fill_visit(a, 'Отдельный визит')
        submit(a)
        independent = data(a)['records'][-1]
        result = self.assert_converged()
        matching = [r for r in result['records'] if r['note'] == 'Контроль']
        self.assertEqual(len(matching), 2)
        self.assertEqual({r['by'] for r in matching}, {'Участник А', 'Участник Б'})
        for p in (a, b):
            text = p.locator('.review').inner_text()
            for label in ('Осмотр', day(p), 'Участник А', 'Участник Б'):
                self.assertIn(label, text)
        self.disconnect()
        self.pages[tag].click('[data-act=review-' + choice + ']')
        self.interrupt(tag, 200)
        accepted = self.s.items()
        self.reopen_offline(tag)
        final = self.assert_converged()
        visits = [r for r in final['records'] if r['note'] == 'Контроль']
        self.assertEqual([r['id'] for r in visits],
                         [r['id'] for r in matching[:1 if choice == 'one' else 2]])
        self.assertIn(independent, final['records'])
        self.assertEqual(self.s.items(), accepted)
        for p in (a, b):
            p.reload()
        self.assertEqual(self.assert_converged(), final)
        for p in (a, b):
            self.assertEqual(p.locator('.review').count(), 0)

    def test_same_visit_decision_survives_lost_reply(self):
        self.matching_visits('one', 'A')

    def test_distinct_visits_decision_survives_lost_reply(self):
        self.matching_visits('both', 'B')

    def remove_pet_during_visit(self, remaining):
        if remaining:
            self.seed['pets'].append(dict(id='two', kind='cat', name='Кот'))
        a, b = self.family()
        fill_visit(b)
        before = {key: b.input_value('#f-' + key) for key in
                  ('title', 'concl', 'meds', 'note', 'next', 'cost', 'date')}
        go(a, 'pet/one/edit')
        a.click('[data-act=del-pet]')
        a.click('[data-act=confirm-ok]')
        self.s.exchange(a, 'A')
        self.s.exchange(b, 'B')
        self.assertEqual([p['id'] for p in data(b)['pets']], ['two'] if remaining else [])
        b.click('#add-form button[type=submit]')
        self.assertTrue(b.locator('#add-form').is_visible(), 'Deleted pet discarded the draft')
        self.assertIn('удалили', b.locator('#add-form [role=alert]').inner_text())
        self.assertEqual(queue(b), [])
        self.assertEqual(len(self.s.items()), int(remaining))
        self.assertEqual(b.locator('[data-act=sheet-pet][aria-pressed=true]').count(), 0)
        for key, value in before.items():
            self.assertEqual(b.input_value('#f-' + key), value)
        return b, before

    def test_last_pet_removed_keeps_text_until_cancel(self):
        b, _ = self.remove_pet_during_visit(False)
        self.assertIn('Скопируйте', b.locator('#add-form [role=alert]').inner_text())
        b.keyboard.press('Escape')
        b.wait_for_selector('#add-form', state='detached')
        b.reload()
        self.assertEqual(self.assert_converged(), {'pets': [], 'records': [], 'weights': []})

    def test_visit_draft_after_pet_removed(self):
        b, before = self.remove_pet_during_visit(True)
        b.click('[data-act=sheet-pet][data-v=two]')
        for key, value in before.items():
            self.assertEqual(b.input_value('#f-' + key), value)
        submit(b)
        result = self.assert_converged()
        self.assertEqual([(r['pet'], r['concl']) for r in result['records']], [('two', before['concl'])])

    def test_old_tab_cannot_overwrite_arriving_pet_edit(self):
        a, b = self.family()
        old = a.context.new_page()
        old.set_default_timeout(6000)
        old.on('pageerror', lambda e: self.s.errors.append(('old', e.name)))
        go(old, 'pet/one/edit')
        old.fill('#pf-name', 'Черновик')
        go(b, 'pet/one/edit')
        b.fill('#pf-name', 'Новая кличка')
        b.click('#pet-form button[type=submit]')
        self.s.exchange(b, 'B')
        self.s.exchange(a, 'A')
        self.assertEqual(data(old)['pets'][0]['name'], 'Новая кличка')
        self.assertEqual(old.input_value('#pf-name'), 'Черновик')
        old.click('#pet-form button[type=submit]')
        self.assertIn('изменилась', old.locator('#pf-err').inner_text())
        self.assertEqual(old.input_value('#pf-name'), 'Черновик')
        self.assertEqual(queue(old), [])
        old.close()
        self.assertEqual(self.assert_converged()['pets'][0]['name'], 'Новая кличка')

    def test_late_answer_keeps_groom_edited_in_another_tab(self):
        a, b = self.family()
        self.disconnect()
        a.click('.fab')
        a.click('[data-act=sheet-type][data-v=groom]')
        a.fill('#f-title', 'Новый уход')
        a.click('[data-act=sheet-months][data-v="1"]')
        submit(a)
        groom_id = data(a)['records'][-1]['id']
        tab = a.context.new_page()
        tab.set_default_timeout(6000)
        tab.on('pageerror', lambda e: self.s.errors.append(('tab', e.name)))
        tab.add_init_script("Object.defineProperty(navigator,'onLine',{value:false,configurable:true})")
        go(tab, 'pet/one')
        tab.click('[data-act=pv-tab][data-v=hist]')
        tab.click('[data-act=edit-rep]')
        tab.click('[data-act=sheet-months][data-v="6"]')
        add_weight(b, '8,7')
        self.s.exchange(b, 'B')
        # A committed the 1-month interval, but its first reply is still in flight.
        a.evaluate("""()=>{const f=window.fetch;window.fetch=async(...args)=>{
          const result=await f(...args);
          if (args[0]==='/api/sync' && !window.release)
            await new Promise(resolve=>window.release=resolve)
          return result
        }}""")
        self.s.online(a, 'A')
        a.wait_for_function("typeof window.release==='function'")
        self.assertEqual([r['data']['months'] for r in self.s.items() if r['id'] == groom_id], [1])
        tab.click('#rep-form button[type=submit]')
        self.assertEqual(data(tab)['records'][-1]['months'], 6)
        self.s.reject['A'] = (503, 'sync_busy')
        a.evaluate('void window.release()')
        a.wait_for_selector('[data-sync-status][data-state=error]')
        self.s.online(a, 'A', False)
        self.assertEqual(queue(a), ['record:' + groom_id])
        self.assertEqual(data(a)['records'][-1]['months'], 6)
        self.assertEqual(len(data(a)['weights']), 21)
        tab.close()
        self.reopen_offline('A')
        result = self.assert_converged()
        self.assertEqual([(r['id'], r['months']) for r in result['records'] if r['type'] == 'groom'],
                         [(groom_id, 6)])
        self.assertEqual(len([w for w in result['weights'] if w['kg'] == 8.7]), 1)


if __name__ == '__main__':
    unittest.main(verbosity=2)
