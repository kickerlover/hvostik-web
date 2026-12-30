"""Device-level reminder text. Browser permissions and the delivery transport are inert."""
import unittest

from local_browser import SNAP, fail_save, go, journal, resume, run
from test_calendar import fake_time
from test_notifications import device, enable, simulated_push


START = '2027-01-08T09:50:00Z'
SUBSCRIBE = '**/api/push/subscribe'
MODE = '#push-privacy'


def lose_next_confirmation(p):
    p.evaluate("""()=>{ const fetch=window.fetch; window.fetch=async(...args)=>{
      const r=await fetch(...args);
      if(args[0]==='/api/push/subscribe' && r.ok) {
        window.fetch=fetch;
        r.json=()=>Promise.reject(new Error('lost'));
      }
      return r;
    }}""")


def delay_permission(p):
    p.evaluate("""()=>{ const normal=Notification.requestPermission;
      Notification.requestPermission=()=>{
        Notification.requestPermission=normal;
        return new Promise(resolve=>window.releaseFirst=()=>resolve('granted'));
      };
    }""")


class PushPrivacy(unittest.TestCase):
    def setUp(self):
        stack = run()
        self.browser, self.w = stack.__enter__()
        self.addCleanup(stack.__exit__, None, None, None)
        self.w.send(dict(cmd='clock', at=START))

    def visit(self, label, seed=None, size=(390, 844)):
        p = self.w.visit(self.browser, label, seed, size=size, init=fake_time(START) + simulated_push(label))
        p.context.new_cdp_session(p).send('Emulation.setTimezoneOverride', {'timezoneId': 'UTC'})
        if seed:
            self.w.exchange(p, label)
            go(p, 'family')
            p.fill('#setup-name', 'Участник А')
            p.click('#setup-form button[type=submit]')
            p.wait_for_selector('#setup-form', state='detached')
        return p

    def saved(self, p, hidden, hour=10):
        p.wait_for_function("""([k,hide,h]) => {
            const m=JSON.parse(localStorage[k]).meta;
            return m.push?.hour===h && m.hideDetails===hide && !m.pushUnconfirmed;
        }""", arg=[SNAP, hidden, hour])
        self.assertEqual(p.input_value(MODE), 'hide' if hidden else 'show')
        self.assertEqual(p.input_value('#push-hour'), str(hour))
        self.assertEqual(p.locator('#push-error').count(), 0)

    def tick(self, at, *pages, responses=None):
        for p in pages:
            p.evaluate('value=>jump(value)', at)
        attempts = self.w.send(dict(cmd='tick', at=at, responses=responses or {}))['attempts']
        self.assertEqual(len(attempts), len({row['device'] for row in attempts}))
        return {row['device']:row['message'] for row in attempts}

    def test_device_only_one_then_many_and_back_to_details(self):
        seed = journal(START[:10])
        seed['records'].append(dict(seed['records'][0], id='second', date='2027-01-09', title='Курс Б'))
        a = self.visit('A', seed)
        b = self.visit('B')
        self.w.join(a, b)
        enable(a)
        enable(b)
        go(b, 'settings')
        field = b.get_by_role('combobox', name='Текст на этом устройстве')
        self.assertEqual(field.input_value(), 'show')
        self.assertIn('Подробности в приложении', b.inner_text('#push-example'))
        b.focus('#push-hour')
        b.keyboard.press('Tab')
        self.assertTrue(field.evaluate('el=>el===document.activeElement'))
        b.keyboard.press('ArrowDown')
        self.saved(b, True)
        self.assertTrue(field.evaluate('el=>el===document.activeElement'))
        for day in ('2027-01-08', '2027-01-09'):
            with self.subTest(day=day):
                calls = self.tick(day+'T10:00:00Z', a, b)
                self.assertEqual(calls[device(b)], dict(title='Напоминание', body='Подробности в приложении.',
                                                         tag='hvostik-'+day))
                self.assertIn('Лиса', str(calls[device(a)]))
                self.assertIn('Курс А', str(calls[device(a)]))
                with b.expect_response('**/api/push/log') as info:
                    go(b, 'notifications')
                self.assertTrue(info.value.json()['hideDetails'])
                own = b.locator('[data-delivery=accepted][data-mine=true]').first
                own.filter(has_text='Курс А').wait_for()
                self.assertIn('Лиса', own.inner_text())
                if day.endswith('09'):
                    own.filter(has_text='Курс Б').wait_for()
                    self.assertIn('Курс Б', own.inner_text())
                    self.assertIn('Курс Б', str(calls[device(a)]))
                go(b, 'settings')
        field.select_option('show')
        self.saved(b, False)
        self.assertEqual(self.tick('2027-01-09T11:00:00Z', a, b), {})
        self.assertIn('Курс Б', str(self.tick('2027-01-10T10:00:00Z', a, b)[device(b)]))

    def test_choose_before_enabling_cancel_change_hour_retry_and_resubscribe(self):
        p = self.visit('A', journal(START[:10]), size=(320, 568))
        go(p, 'settings')
        p.select_option(MODE, 'hide')
        go(p)
        go(p, 'settings')
        self.assertEqual(p.input_value(MODE), 'show')
        self.assertFalse(p.evaluate("k=>!!JSON.parse(localStorage[k]).meta.push", SNAP))
        p.select_option(MODE, 'hide')
        p.select_option('#push-hour', '11')
        delay_permission(p)
        p.locator('[data-act=push-on]').press('Enter')
        self.assertTrue(p.is_disabled(MODE))
        self.assertTrue(p.is_disabled('#push-hour'))
        self.assertTrue(p.is_disabled('[data-act=push-on]'))
        p.evaluate('releaseFirst()')
        self.saved(p, True, 11)
        with p.expect_response(SUBSCRIBE) as info:
            p.select_option('#push-hour', '10')
        self.assertNotIn('hideDetails', info.value.request.post_data_json)
        self.saved(p, True)
        p.reload()
        self.saved(p, True)
        for h, result in [(10, 503), (11, 201)]:
            msg = self.tick(f'2027-01-08T{h}:00:00Z', p, responses={device(p):result})[device(p)]
            self.assertEqual(msg['body'], 'Подробности в приложении.')
        p.locator('[data-act=push-off]').press('Space')
        p.wait_for_selector('[data-act=push-on]')
        p.reload()
        self.assertEqual(p.input_value(MODE), 'hide')
        with p.expect_response(SUBSCRIBE) as info:
            p.click('[data-act=push-on]')
        self.assertNotIn('hideDetails', info.value.request.post_data_json)
        self.saved(p, True)

    def test_failure_lost_reply_and_recheck_after_restart(self):
        p = self.visit('A', journal(START[:10]))
        enable(p)
        go(p, 'settings')
        p.route(SUBSCRIBE, lambda route:route.fulfill(status=503, json={'error':'unavailable'}), times=1)
        p.select_option(MODE, 'hide')
        p.wait_for_selector('#push-error')
        self.assertEqual(p.input_value(MODE), '')
        self.assertNotIn('скрыты', p.inner_text('#toast'))
        p.locator('[data-act=push-retry]').press('Enter')
        self.saved(p, True)
        # A committed change back to detailed text whose acknowledgement never arrived.
        lose_next_confirmation(p)
        p.select_option(MODE, 'show')
        p.wait_for_selector('#push-error')
        self.assertEqual(p.input_value(MODE), '')
        self.w.online(p, 'A', False)
        p.reload()
        p.wait_for_selector('#push-error')
        self.assertEqual(p.input_value(MODE), '')
        with p.expect_response('**/api/push/log') as info:
            self.w.exchange(p, 'A')
        self.assertFalse(info.value.json()['hideDetails'])
        self.saved(p, False)

    def test_old_or_unexpected_response_and_storage_error_do_not_promise_privacy(self):
        p = self.visit('A', journal(START[:10]))
        enable(p)
        go(p, 'settings')
        for body in [dict(ok=True), dict(ok=True, hour=10, hideDetails=False)]:
            p.route(SUBSCRIBE, lambda r:r.fulfill(json=body), times=1)
            with p.expect_response(SUBSCRIBE):
                p.select_option(MODE, 'hide')
            p.wait_for_selector('#push-error')
            self.assertEqual(p.input_value(MODE), '')
        p.locator('[data-act=push-retry]').press('Space')
        self.saved(p, True)
        fail_save(p)
        p.select_option(MODE, 'show')
        p.wait_for_selector('#push-error')
        self.assertEqual(p.input_value(MODE), '')
        resume(p)
        p.click('[data-act=push-retry]')
        self.saved(p, False)

    def test_confirm_on_next_sync_and_do_not_replay_rejected_choice_on_hour_change(self):
        p = self.visit('A', journal(START[:10]))
        enable(p)
        go(p, 'settings')
        lose_next_confirmation(p)
        p.select_option(MODE, 'hide')
        p.wait_for_selector('#push-error')
        self.assertEqual(p.input_value(MODE), '')
        with p.expect_response('**/api/push/log') as info:
            self.w.exchange(p, 'A')
        self.assertTrue(info.value.json()['hideDetails'])
        self.saved(p, True)
        self.assertIn('«Напоминание»', p.inner_text('#push-example'))
        self.assertNotIn('Если скрыть', p.inner_text('#push-example'))
        p.route(SUBSCRIBE, lambda route:route.fulfill(status=503, json={'error':'unavailable'}), times=1)
        p.select_option(MODE, 'show')
        p.wait_for_selector('#push-error')
        with p.expect_response(SUBSCRIBE) as info:
            p.select_option('#push-hour', '12')
        self.assertNotIn('hideDetails', info.value.request.post_data_json)
        self.saved(p, True, 12)

    def test_fast_choices_delayed_first_permission_and_last_hour_win(self):
        p = self.visit('A', journal(START[:10]), size=(1440, 900))
        enable(p)
        go(p, 'settings')
        # Hold the first permission result outside the shared session lock.
        delay_permission(p)
        p.select_option(MODE, 'hide')
        self.assertEqual(p.input_value(MODE), '')
        self.assertTrue(p.is_disabled('[data-act=push-off]'))
        with p.expect_response(SUBSCRIBE):
            p.select_option(MODE, 'show')
        self.saved(p, False)
        p.evaluate('releaseFirst()')
        self.saved(p, False)
        p.evaluate("""()=>{ const choose=(id,value)=>{
            const el=document.getElementById(id);
            el.value=value; el.dispatchEvent(new Event('change',{bubbles:true}));
          };
          choose('push-privacy','hide');
          choose('push-hour','14');
          choose('push-hour','13');
        }""")
        self.saved(p, True, 13)
        with p.expect_response('**/api/push/log') as info:
            go(p, 'notifications')
        self.assertEqual(info.value.json()['subscription']['hour'], 13)
        self.assertTrue(info.value.json()['hideDetails'])
