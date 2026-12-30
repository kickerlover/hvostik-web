"""One local Worker, two isolated browsers and inert push subscriptions."""
import json
import unittest

from local_browser import SNAP, data, go, journal, run, take
from test_calendar import fake_time


def simulated_push(label):
    # No browser permission prompt, outbound endpoint or service worker registration.
    # This JSON-shaped test subscription is never passed to a network transport.
    return """
    Object.defineProperty(window, 'Notification', { value: {
      get permission() { return sessionStorage.permission || 'granted'; },
      async requestPermission() { return this.permission; }
    }});
    Object.defineProperty(window, 'PushManager', { value: class {} });
    const registration = { pushManager: { async getSubscription() {
        return {
          toJSON() { return {endpoint:'https://synthetic.push.apple.com/' + %s,
             keys:{p256dh:'A'.repeat(87),auth:'B'.repeat(22)}}; },
          async unsubscribe() {return true;}
        };
    } } };
    Object.defineProperty(navigator, 'serviceWorker', { value: {
      async register() {return registration;}, ready: Promise.resolve(registration)
    }});
    """ % json.dumps(label)


def device(page):
    return page.evaluate('k=>JSON.parse(localStorage[k]).meta.deviceId', SNAP)


def enable(page, hour=10):
    go(page, 'settings')
    page.select_option('#push-hour', str(hour))
    page.click('[data-act=push-on]')
    page.wait_for_selector('[data-act=push-off]')
    page.wait_for_function('k=>!!JSON.parse(localStorage[k]).meta.planSent', arg=SNAP)
    go(page)


class Notifications(unittest.TestCase):
    def setUp(self):
        stack = run()
        self.browser, self.worker = stack.__enter__()
        self.addCleanup(stack.__exit__, None, None, None)
        self.pages = {}

    def boot(self, start='2027-01-08T09:50:00Z', zones=('UTC', 'UTC'), size=(390, 844), seed=None):
        self.worker.send(dict(cmd='clock', at=start))
        if seed is None:
            seed = journal(start[:10])
        seed['weights'] = []
        for tag, zone in zip('AB', zones):
            p = self.worker.visit(self.browser, tag, seed if tag == 'A' else None,
                                  size=size, init=fake_time(start) + simulated_push(tag))
            self.pages[tag] = p
            p.context.new_cdp_session(p).send('Emulation.setTimezoneOverride', {'timezoneId': zone})
            p.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        a = self.pages['A']
        self.worker.exchange(a, 'A')
        go(a, 'family')
        a.fill('#setup-name', 'Участник А')
        a.click('#setup-form button[type=submit]')
        a.wait_for_selector('#setup-form', state='detached')
        if 'B' in self.pages:
            self.worker.join(a, self.pages['B'])
        return tuple(self.pages.values())

    def tick(self, at, **results):
        ids = {device(p): tag for tag, p in self.pages.items()}
        for p in self.pages.values():
            p.evaluate('value=>jump(value)', at)
        reply = self.worker.send(dict(cmd='tick', at=at, responses={
            key: results.get(tag, 201) for key, tag in ids.items()}))
        # Count calls as well as replies, even if a device was contacted twice.
        return sorted((ids[row['device']], row['result']) for row in reply['attempts'])

    def log(self, p):
        go(p)
        with p.expect_response('**/api/push/log') as info:
            go(p, 'notifications')
        self.assertEqual(info.value.status, 200)
        return info.value.json()

    def card(self, p, status, mine=True, attempt=1):
        card = p.locator(f'[data-delivery="{status}"][data-mine="{str(mine).lower()}"]')
        card.wait_for()
        text = card.inner_text()
        self.assertIn('Это устройство' if mine else 'Другое устройство', text)
        self.assertIn(f'Попытка {attempt}', text)
        self.assertNotIn('Пришли', p.locator('#main').inner_text())
        return text

    def add_course(self, a, title):
        go(a, 'pet/one')
        a.click('.seg-body [data-act=add]')
        a.click('[data-act=sheet-type][data-v=course]')
        a.fill('#f-title', title)
        a.fill('#f-days', '1')
        a.click('#add-form button[type=submit]')
        self.worker.exchange(a, 'A')
        a.wait_for_function("""([k,title])=>{
            const m=JSON.parse(localStorage[k]).meta;
            return m.planRevision===m.cursor && JSON.parse(m.planSent||'[]').some(
                i=>i.day==='2027-01-08' && i.text.includes(title));
        }""", arg=[SNAP, title])

    def test_owner_adds_course_after_empty_first_run(self):
        seed = journal('2027-01-08')
        seed['records'] = []
        a, = self.boot(zones=('UTC',), seed=seed)
        enable(a)
        self.assertEqual(self.tick('2027-01-08T10:00:00Z'), [])
        self.assertEqual(self.log(a)['deliveries'], [])
        self.assertEqual(a.locator('[data-delivery]').count(), 0)
        a.evaluate("jump('2027-01-08T10:30:00Z')")
        self.add_course(a, 'После утренней проверки')
        self.assertEqual(self.tick('2027-01-08T11:00:00Z'), [('A', 201)])
        self.assertEqual(self.tick('2027-01-08T12:00:00Z'), [])
        row, = self.log(a)['deliveries']
        self.assertIn('После утренней проверки', row['items'][0]['text'])
        self.assertEqual((row['lastAttemptHour'], row['attempts']), (11, 1))
        accepted = self.card(a, 'accepted')
        self.assertIn('После утренней проверки', accepted)
        self.assertIn('11:00', accepted)

    def test_signals_are_optional_and_attempts_visible_by_device(self):
        start='2027-01-08T07:50:00Z'
        seed=journal(start[:10])
        seed['records'][0].update(days=1,ext={'zone':'UTC','slots':[
            {'day':start[:10],'zone':'UTC','time':time,'at':stamp,'position':pos}
            for pos,time,stamp in [(1,'08:15',1799396100000),(2,'20:45',1799441100000)]
        ]})
        a,b=self.boot(start=start,seed=seed)
        for p in (a,b):
            enable(p)
            go(p,'settings')
            self.assertFalse(p.is_checked('#timed-push'))
        for p in (a,b):
            p.check('#timed-push')
            p.wait_for_function('k=>!!JSON.parse(localStorage[k]).meta.timedEnabled',arg=SNAP)
        self.assertEqual(self.tick('2027-01-08T08:15:00Z',B=503),[('A',201),('B',503)])
        self.assertEqual(self.tick('2027-01-08T08:20:00Z'),[('B',201)])
        self.assertEqual(self.tick('2027-01-08T20:45:00Z'),[('A',201),('B',201)])
        rows=self.log(b)['timed']
        self.assertEqual(len([r for r in rows if r['me']]),3)
        b.click('[data-persist=clock-history] summary')
        self.assertIn('Временный отказ',b.inner_text('[data-persist=clock-history]'))
        self.assertIn('Служба приняла',b.inner_text('[data-persist=clock-history]'))
        self.assertEqual(len([r for r in rows if r['status']=='accepted']),4)
        go(b,'settings')
        b.uncheck('#timed-push')
        b.wait_for_function('k=>JSON.parse(localStorage[k]).meta.timedEnabled===false',arg=SNAP)
        self.assertTrue(self.log(a)['timedEnabled'])
        self.assertFalse(self.log(b)['timedEnabled'])

    def test_changed_plan_is_visible_between_attempts(self):
        seed = journal('2027-01-08', per=1)
        seed['records'][0]['days'] = 1
        a, = self.boot(zones=('UTC',), seed=seed)
        enable(a)
        self.assertEqual(self.tick('2027-01-08T10:00:00Z', A=503), [('A', 503)])
        a.evaluate("jump('2027-01-08T10:30:00Z')")
        go(a, 'pet/one')
        take(a)
        self.worker.exchange(a, 'A')
        a.wait_for_function("""k=>{const m=JSON.parse(localStorage[k]).meta;
            return m.planRevision===m.cursor && m.planSent==='[]'}""", arg=SNAP)
        self.log(a)
        self.assertIn('дел больше нет', self.card(a, 'retryable'))
        self.add_course(a, 'Другой курс')
        self.log(a)
        previous = self.card(a, 'retryable')
        self.assertIn('Курс А', previous)
        self.assertIn('План изменился', previous)
        planned = a.locator('#main .nlog:not([data-delivery])').inner_text()
        self.assertIn('Другой курс', planned)
        self.assertNotIn('Курс А', planned)
        self.assertEqual(self.tick('2027-01-08T11:00:00Z'), [('A', 201)])
        self.log(a)
        final = self.card(a, 'accepted', attempt=2)
        self.assertIn('Другой курс', final)
        self.assertNotIn('Курс А', final)
        self.assertEqual(self.tick('2027-01-08T12:00:00Z'), [])

    def test_disconnected_and_expired_subscriptions(self):
        a, b = self.boot()
        enable(a)
        enable(b)
        self.assertEqual(self.tick('2027-01-08T10:00:00Z', A='disconnect', B=410),
                         [('A', 'disconnect'), ('B', 410)])
        self.assertEqual(self.tick('2027-01-08T11:00:00Z'), [])
        self.assertEqual(self.tick('2027-01-08T12:00:00Z'), [])
        for p in (a, b):
            res = self.log(p)
            self.assertEqual(res['log'], [])
            self.assertEqual(sorted(r['status'] for r in res['deliveries']), ['expired', 'unknown'])
            self.assertEqual(res['subscription'] is None, p == b)
            self.assertIn('Нет подтверждения', self.card(p, 'unknown', mine=p == a))
            self.assertIn('Подписка истекла', self.card(p, 'expired', mine=p == b))
        b.wait_for_function('k=>!JSON.parse(localStorage[k]).meta.push', arg=SNAP)
        go(b, 'settings')
        b.wait_for_selector('[data-act=push-on]')
        self.assertEqual(self.tick('2027-01-09T10:00:00Z'), [('A', 201)])

    def test_midnight_and_local_dates_on_two_devices(self):
        a, b = self.boot('2027-01-01T04:30:00Z', ('Europe/Moscow', 'America/Los_Angeles'),
                         seed=journal('2026-12-31'))
        enable(a, 8)
        enable(b, 22)
        self.assertEqual(self.tick('2027-01-01T05:30:00Z'), [('A', 201)])
        self.assertEqual(self.tick('2027-01-01T06:30:00Z'), [('B', 201)])
        self.assertEqual(self.tick('2027-01-01T07:30:00Z'), [])
        for p in (a, b):
            res = self.log(p)
            self.assertEqual({row['tz']: (row['day'], row['lastAttemptHour']) for row in res['deliveries']},
                             {'Europe/Moscow': ('2027-01-01', 8), 'America/Los_Angeles': ('2026-12-31', 22)})
            self.assertEqual(set(res['coveredDays']), {'2026-12-31', '2027-01-01'})
            self.assertEqual(len([r for r in res['deliveries'] if r['me']]), 1)
            east = self.card(p, 'accepted', mine=p == a)
            west = self.card(p, 'accepted', mine=p == b)
            self.assertIn('1 января', east)
            self.assertIn('8:30', east)
            self.assertIn('31 декабря', west)
            self.assertIn('22:30', west)

    def test_partial_hour_offset_is_shown_for_both_viewers(self):
        a, b = self.boot('2027-01-08T04:30:00Z', ('Asia/Kathmandu', 'UTC'))
        enable(a)
        self.assertEqual(self.tick('2027-01-08T05:00:00Z'), [('A', 201)])
        for p in (a, b):
            self.log(p)
            self.assertIn('10:45', self.card(p, 'accepted', mine=p == a))
        # A browser with older time zone data can still show the hour recorded by the server.
        go(b)
        b.evaluate("""() => {
            const format = Intl.DateTimeFormat;
            Intl.DateTimeFormat = function (locale, options) {
                if (options?.timeZone?.startsWith('Asia/')) throw new RangeError('unknown zone');
                return new format(locale, options);
            };
        }""")
        self.log(b)
        self.assertIn('с 10:00 до 10:59', self.card(b, 'accepted', mine=False))

    def test_repeated_failure_stops_in_window(self):
        a, = self.boot(zones=('UTC',))
        enable(a)
        for hour in (10, 11, 12):
            self.assertEqual(self.tick(f'2027-01-08T{hour}:00:00Z', A=503), [('A', 503)])
            self.assertEqual(self.tick(f'2027-01-08T{hour}:30:00Z'), [])
        self.assertEqual(self.tick('2027-01-08T13:00:00Z'), [])
        res = self.log(a)
        self.assertEqual(res['log'], [])
        self.assertEqual([(r['status'], r['attempts']) for r in res['deliveries']], [('failed', 3)])
        text = self.card(a, 'failed', attempt=3)
        self.assertIn('Служба не приняла', text)
        self.assertNotIn('Возможен повтор', text)

    def test_device_specific_retry_and_history(self):
        a, b = self.boot()
        enable(a)
        enable(b)
        self.assertEqual(self.tick('2027-01-08T10:00:00Z', B=503), [('A', 201), ('B', 503)])
        for p in (a, b):
            log = self.log(p)
            self.assertEqual(len(log['log']), 1)
            rows = {r['deviceId']: r for r in log['deliveries']}
            self.assertEqual(rows[device(a)]['status'], 'accepted')
            self.assertEqual(rows[device(b)]['status'], 'retryable')
            self.assertTrue(rows[device(p)]['me'])
            self.assertEqual(sum(r['me'] for r in rows.values()), 1)
            accepted = self.card(p, 'accepted', mine=p == a)
            retry = self.card(p, 'retryable', mine=p == b)
            self.assertIn('Служба приняла', accepted)
            self.assertIn('Временный отказ', retry)
            self.assertIn('Курс А', retry)
            if p == b:
                self.assertIn('Возможен повтор', retry)
            self.assertIn('План на неделю', p.locator('#main').inner_text())
            self.assertNotIn('Устройство неизвестно', p.locator('#main').inner_text())
        self.assertEqual(self.tick('2027-01-08T11:00:00Z'), [('B', 201)])
        self.assertEqual(self.tick('2027-01-08T12:00:00Z'), [])
        for p in (a, b):
            log = self.log(p)
            self.assertEqual(len(log['log']), 1)
            self.assertEqual(sorted((r['status'], r['attempts']) for r in log['deliveries']),
                             [('accepted', 1), ('accepted', 2)])
            self.assertIn('11:00', self.card(p, 'accepted', mine=p == b, attempt=2))
            self.assertIn('10:00', self.card(p, 'accepted', mine=p == a))
            self.assertEqual(p.locator('[data-delivery]').count(), 2)

    def test_offline_history_keeps_both_results_until_reconnected(self):
        a, b = self.boot()
        enable(a)
        enable(b)
        self.tick('2027-01-08T10:00:00Z', B=503)
        self.log(b)
        self.card(b, 'retryable')
        self.worker.online(b, 'B', False)
        b.reload()
        self.card(b, 'accepted', mine=False)
        self.card(b, 'retryable')
        b.locator('#log-status').filter(has_text='Не удалось').wait_for()
        self.assertEqual(self.tick('2027-01-08T11:00:00Z'), [('B', 201)])
        self.worker.exchange(b, 'B')
        self.card(b, 'accepted', attempt=2)
        b.locator('#log-status').wait_for(state='hidden')
        self.assertEqual(b.locator('[data-delivery=retryable]').count(), 0)

    def test_disabled_then_denied_and_demo_do_not_erase_due_dates_or_subscribe(self):
        a, = self.boot(zones=('UTC',))
        enable(a)
        initial = data(a)['records']
        self.assertEqual(self.tick('2027-01-08T10:00:00Z', A=503), [('A', 503)])
        go(a, 'settings')
        a.locator('[data-act=push-off]').press('Space')
        a.wait_for_selector('[data-act=push-on]')
        self.assertTrue(a.evaluate("document.activeElement.matches('[data-act=push-on], #push-hour')"))
        self.assertIsNone(self.log(a)['subscription'])
        self.assertNotIn('Возможен повтор', self.card(a, 'retryable'))
        a.locator('#main a[href="#/settings"]').press('Enter')
        a.wait_for_selector('[data-act=push-on]')
        a.evaluate("sessionStorage.permission='denied'")
        self.log(a)
        self.assertIn('запрещены', a.locator('#main').inner_text())
        go(a, 'settings')
        self.assertIn('запрещены', a.locator('#main').inner_text())
        self.assertEqual(a.locator('[data-act=push-on]').count(), 0)
        self.assertEqual(self.tick('2027-01-08T11:00:00Z'), [])
        self.assertEqual(data(a)['records'], initial)

        demo = self.worker.visit(self.browser, 'demo', init=simulated_push('demo'))
        demo.click('[data-act=demo]')
        demo.wait_for_function('k=>!!JSON.parse(localStorage.getItem(k))?.db?.demo', arg=SNAP)
        go(demo, 'notifications')
        self.assertIn('В примере', demo.locator('#main').inner_text())
        self.assertEqual(demo.locator('[data-delivery]').count(), 0)
        go(demo, 'settings')
        self.assertEqual(demo.locator('[data-act=push-on]').count(), 0)
        self.assertFalse(any(tag == 'demo' and path == 'push' for tag, path, *_ in self.worker.calls))
