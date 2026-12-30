"""Calendar boundaries exercised by actual clicks against local synthetic data."""
import datetime
import json
import unittest

from local_browser import SNAP, data, fail_save, go, journal, resume, run


# Keep Playwright timeouts running. The app sees a local wall clock that we
# can advance while its 45-second refresh timer has not fired.
def fake_time(local):
    return """
    const RealDate = window.Date;
    window.jump = value => {
      sessionStorage.mockTime = value;
      window.epoch = new RealDate(value).getTime() - performance.now();
    };
    jump(sessionStorage.mockTime || %s);
    window.Date = class extends RealDate {
      constructor(...args) { if (args.length) super(...args); else super(Date.now()); }
      static now() { return Math.floor(window.epoch + performance.now()); }
    };
    """ % json.dumps(local)


def record(ident='winter', **fields):
    return {**dict(id=ident, type='treatment', title='Защита', pet='one',
                   date='2027-01-28', months=1, season='11-2'), **fields}


class Calendar(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        stack = run()
        cls.browser, cls.worker = stack.__enter__()
        cls.addClassCleanup(stack.__exit__, None, None, None)

    def visit(self, rows, at='2027-02-28T12:00:00', online=False):
        seed = journal(at[:10])
        seed.update(records=rows, weights=[])
        p = self.worker.visit(self.browser, self._testMethodName, seed, offline=not online,
                              init=fake_time(at) if not online else None)
        self.addCleanup(p.context.close)
        return p

    def test_season_cancel_retry_and_choices_survive_reload(self):
        for choice, expected in [('tomorrow', '2027-03-01'), ('opening', '2027-11-01')]:
            with self.subTest(choice=choice):
                p = self.visit([record()])
                p.click('[data-act=snooze]')
                dialog = p.locator('[role=dialog]')
                self.assertIn('1 марта', dialog.inner_text())
                self.assertIn('1 ноября', dialog.inner_text())
                p.keyboard.press('Escape')
                dialog.wait_for(state='detached')
                self.assertIsNone(data(p)['records'][0]['snooze'])
                p.click('[data-act=snooze]')
                pick = f'[data-act=season-date][data-v={choice}]'
                fail_save(p)
                p.click(pick)
                self.assertIsNone(data(p)['records'][0]['snooze'])
                resume(p)
                p.click(pick)
                self.assertEqual(data(p)['records'][0]['snooze'], expected)
                p.evaluate("jump('2027-03-01T10:00:00')")
                p.reload()
                self.assertEqual(p.locator('[data-act=done]').count(), int(choice == 'tomorrow'))
                p.evaluate("jump('2027-11-01T10:00:00')")
                p.reload()
                self.assertIn('срок сегодня', p.locator('.pc-next').inner_text())
                self.assertNotIn('245', p.locator('.pc-days').inner_text())
                p.context.close()

    def test_open_season_no_choice_and_leap_day(self):
        p = self.visit([record(date='2028-01-31')], '2028-02-28T10:00:00')
        self.assertIn('29 фев', p.locator('.pc-next').inner_text())
        p.evaluate("jump('2028-02-29T13:00:00')")
        p.reload()
        p.click('[data-act=snooze]')
        self.assertIn('1 марта', p.locator('[role=dialog]').inner_text())
        p.keyboard.press('Escape')
        p.evaluate("jump('2028-10-31T12:00:00')")
        p.reload()
        self.assertIn('1 ноя', p.locator('.pc-next').inner_text())
        self.assertIsNone(data(p)['records'][0]['snooze'])

    def test_action_reads_date_at_click_before_next_tick(self):
        course = journal('2026-12-31')['records'][0]
        p = self.visit([course], '2026-12-31T23:59:55')
        p.evaluate("jump('2027-01-01T00:00:02')")
        p.click('[data-act=take]')
        self.assertEqual(data(p)['records'][0]['marks'], {'2027-01-01': 1})
        p.reload()
        self.assertIn('1 из 2', p.locator('.pcard').inner_text())
        for action in ['snooze','done']:
            p = self.visit([record(date='2026-12-24', season='', months=0, repDays=7)], '2026-12-31T23:59:55')
            p.evaluate("jump('2027-01-01T00:00:02')")
            p.click(f'[data-act={action}]')
            if action == 'done':
                p.wait_for_function("key=>JSON.parse(localStorage.getItem(key)).db.records.length===2", arg=SNAP)
                self.assertEqual(data(p)['records'][1]['date'], '2027-01-01')
                self.assertIn('8 янв', p.locator('.pc-next').inner_text())
            else:
                self.assertEqual(data(p)['records'][0]['snooze'], '2027-01-02')

    def test_visit_form_validation_and_independent_done(self):
        p = self.visit([], '2026-12-31T12:00:00')
        for title, repeat in [('Осмотр','2027-01-05'),('Анализы',''),('Проверка','2027-01-07')]:
            p.click('.fab')
            p.click('[data-act=sheet-type][data-v=visit]')
            p.fill('#f-title', title)
            submit = p.locator('#add-form button[type=submit]')
            if title == 'Осмотр':
                p.fill('#f-next', '2026-12-31')
                submit.click()
                self.assertEqual(data(p)['records'], [])
                self.assertIn('позже', p.locator('#sheet .err').inner_text())
            p.fill('#f-next', repeat)
            submit.click()
            p.wait_for_selector('#add-form',state='detached')
        go(p,'pet/one')
        self.assertEqual(p.locator('[data-act=done]').count(), 2)
        source = data(p)['records'][0]['id']
        p.click(f'[data-act=done][data-id="{source}"]')
        p.wait_for_function("key=>JSON.parse(localStorage.getItem(key)).db.records.length===4",arg=SNAP)
        p.reload()
        self.assertEqual(data(p)['records'][-1]['sourceId'], source)
        self.assertEqual(p.locator('[data-act=done]').count(), 1)
        self.assertIn('Проверка', p.locator('.pv-soon').inner_text())

    def test_invalid_interval_cancel_then_replace_snooze(self):
        p = self.visit([record(date='2026-12-24', months=0, repDays=7, season='')], '2026-12-31T12:00:00')
        p.click('[data-act=snooze]')
        go(p,'pet/one')
        for n in ('731', '10'):
            p.click('[data-act=pv-tab][data-v=hist]')
            p.click('[data-act=edit-rep]')
            p.click('[data-act=sheet-unit][data-v=d]')
            p.fill('#f-rep-n', n)
            p.click('#rep-form button[type=submit]')
            if n == '731':
                self.assertIn('730',p.locator('#sheet .err').inner_text())
                p.keyboard.press('Escape')
                p.reload()
                self.assertEqual(data(p)['records'][0]['snooze'], '2027-01-01')
        go(p)
        self.assertIsNone(data(p)['records'][0]['snooze'])
        self.assertIn('3 янв', p.locator('.pc-next').inner_text())

    def test_plan_warns_before_first_incomplete_day(self):
        date = datetime.date.today()
        rows = [dict(journal(date.isoformat())['records'][0], id=f'c{i}', days=120, title=f'Лекарство {i}')
                for i in range(4)]
        p = self.visit(rows, online=True)
        self.worker.exchange(p, self._testMethodName)
        p.wait_for_function('key=>!!JSON.parse(localStorage.getItem(key)).meta?.planSent', arg=SNAP)
        items = json.loads(p.evaluate('key=>JSON.parse(localStorage.getItem(key)).meta.planSent', SNAP))
        self.assertEqual(len(items), 400)
        self.assertEqual(items[-1]['day'], (date+datetime.timedelta(days=99)).isoformat())
        go(p,'notifications')
        self.assertIn('400', p.locator('#main').inner_text())
        self.assertIn(str((date+datetime.timedelta(days=100)).day),p.locator('#main .note').first.inner_text())


    def test_past_record_hint_toast_and_feed(self):
        p = self.visit([], '2027-07-04T10:00:00')
        p.click('.fab')
        p.click('[data-act=sheet-type][data-v=treatment]')
        p.fill('#f-title', 'Защита')
        p.fill('#f-date', '2027-01-28')
        p.click('[data-act=sheet-months][data-v="1"]')
        p.click('[data-act=sheet-season][data-v="1"]')
        p.select_option('#f-s-from', '11')
        p.select_option('#f-s-to', '2')
        self.assertIn('1 ноября',p.locator('#rep-hint').inner_text())
        p.click('#add-form button[type=submit]')
        self.assertIn('1 ноября',p.locator('#toast').inner_text())
        self.assertIn('1 ноя',p.locator('.pc-next').inner_text())
        self.assertEqual(data(p)['records'][0]['season'], '11-2')

    def test_pet_id_is_used_for_future_and_past_even_after_rename(self):
        now = datetime.date.today()
        seed = journal(now.isoformat())
        seed['pets'].append(dict(seed['pets'][0],id='two'))
        seed['records'][0]['pet'] = 'two'
        p = self.worker.visit(self.browser,'identity',seed)
        self.addCleanup(p.context.close)
        self.worker.exchange(p,'identity')
        go(p,'notifications')
        self.assertGreater(p.locator('.nlink').count(),0)
        self.assertEqual(set(p.locator('.nlink').evaluate_all('links=>links.map(x=>x.getAttribute("href"))')),{'#/pet/two'})
        go(p,'pet/two/edit')
        p.fill('#pf-name','Новое имя')
        p.click('#pet-form button[type=submit]')
        self.worker.exchange(p,'identity')
        self.worker.online(p,'identity',False)
        p.evaluate("""([key,day])=>{
            const state=JSON.parse(localStorage.getItem(key));
            state.meta.pushLog=[{day,sentAt:Date.now(),items:[
             {petId:'two',pet:'Лиса',text:'Отправлено второму'},
             {petId:'gone',pet:'Лиса',text:'Удалённый питомец'},
             {pet:'Лиса',text:'Без идентификатора'}]}];
            localStorage.setItem(key,JSON.stringify(state));
        }""",[SNAP,(now-datetime.timedelta(days=1)).isoformat()])
        p.reload()  # Read the stored push history, including legacy rows.
        go(p,'notifications')
        sent=p.locator('.nrow').filter(has_text='Отправлено второму')
        self.assertEqual(sent.get_attribute('href'),'#/pet/two')
        self.assertIn('Новое имя',sent.inner_text())
        for label in ('Удалённый питомец','Без идентификатора'):
            self.assertIsNone(p.locator('.nrow').filter(has_text=label).get_attribute('href'))
        sent.click()
        p.get_by_role('heading', name='Новое имя', exact=True).wait_for()
        self.assertTrue(p.url.endswith('#/pet/two'))
        self.assertEqual(p.locator('h1').inner_text(),'Новое имя')


    def test_future_course_form_limits_and_cancel_before_start(self):
        p = self.visit([], '2026-12-31T12:00:00')
        p.click('.fab')
        p.click('[data-act=sheet-type][data-v=course]')
        p.fill('#f-title', 'Будущий курс')
        submit = p.locator('#add-form button[type=submit]')
        for start, duration, error in [('2027-01-31','120','30'), ('2027-01-30','121','120')]:
            p.fill('#f-date',start)
            p.fill('#f-days',duration)
            submit.click()
            self.assertIn(error,p.locator('#sheet .err').inner_text())
            self.assertFalse(data(p)['records'])
        p.fill('#f-days','120')
        submit.click()
        self.assertIn('30 января',p.locator('.pc-next').inner_text())
        self.assertEqual(data(p)['records'][0]['days'],120)
        go(p,'pet/one')
        self.assertEqual(p.locator('[data-act=take]').count(),0)
        p.click('[data-act=stop-course]')
        p.keyboard.press('Escape')
        p.wait_for_selector('[role=dialog]',state='detached')
        self.assertFalse(data(p)['records'][0]['stopped'])
        p.click('[data-act=stop-course]')
        p.click('button[data-act=confirm-ok]')
        p.reload()
        self.assertFalse(p.locator('.course-card').count())
        p.click('[data-act=pv-tab][data-v=hist]')
        self.assertIn('отменён до начала',p.locator('.pv-hist').inner_text())
        p.evaluate("jump('2027-01-30T12:00:00')")
        p.reload()
        self.assertFalse(p.locator('[data-act=take]').count())

    def test_midnight_while_choosing_outside_season(self):
        p = self.visit([record()])
        p.click('[data-act=snooze]')
        p.evaluate("jump('2027-03-01T00:00:02')")
        p.click('[data-act=season-date][data-v=tomorrow]')
        self.assertIsNone(data(p)['records'][0]['snooze'])
        self.assertIn('1 ноя', p.locator('.pc-next').inner_text())




class Timezones(unittest.TestCase):
    def test_calendar_days_in_moscow_and_los_angeles(self):
        for first in ('east','west'):
            with self.subTest(first=first), run() as (browser, worker):
                seed = journal('2026-12-29')
                seed['weights'] = []
                seed['records'].append(record('newyear',type='visit',title='Визит',
                    date='2026-12-28',months=0,season='',nextDate='2027-01-01'))
                start = fake_time('2026-12-29T05:30:00Z')
                a = worker.visit(browser,'A',seed,init=start)
                worker.exchange(a,'A')
                b = worker.visit(browser,'B',init=start)
                worker.join(a,b)
                profiles = {'east':(a,'A','Europe/Moscow'), 'west':(b,'B','America/Los_Angeles')}
                sent = {'east':[], 'west':[]}
                for owner,(p,tag,zone) in profiles.items():
                    worker.online(p,tag,False)
                    p.context.new_cdp_session(p).send('Emulation.setTimezoneOverride',{'timezoneId':zone})
                    p.evaluate("jump('2027-01-01T05:30:00Z')")
                    p.on('request',lambda r,key=owner: sent[key].append(r.post_data_json['items'])
                         if r.url.endswith('/api/push/plan') else None)
                    p.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
                    go(p,'notifications')
                for owner in [first, 'west' if first=='east' else 'east']:
                    p,tag,_=profiles[owner]
                    worker.exchange(p,tag)
                    p.wait_for_function("""key=>{
                       const meta=JSON.parse(localStorage.getItem(key)).meta;
                       return JSON.parse(meta.planSent||'[]')[0]?.day==='2026-12-31'
                           && meta.planRevision===meta.cursor;
                    }""",arg=SNAP)
                    self.assertTrue(sent[owner])
                    items=sent[owner][-1]
                    self.assertEqual([x['day'] for x in items if 'Визит' in x['text']],
                                     ['2026-12-31','2027-01-01','2027-01-04','2027-01-08'])
                    self.assertTrue(all(x['petId']=='one' for x in items))
                self.assertEqual(sent['west'][-1],sent['east'][-1])
                self.assertEqual(worker.send({'cmd':'plan'}),sent['east'][-1])
                self.assertIn('Сегодня, 1 января',a.locator('.nday').first.inner_text())
                self.assertIn('Сегодня, 31 декабря',b.locator('.nday').first.inner_text())
                for p,tag,_ in profiles.values():
                    p.reload()
                    p.wait_for_selector('.nday')
                    # The cached view appears before the session check and sync.
                    worker.exchange(p,tag)
                self.assertIn('Сегодня, 1 января',a.locator('.nday').first.inner_text())
                self.assertIn('Сегодня, 31 декабря',b.locator('.nday').first.inner_text())


    def test_selected_season_day_in_the_saved_family_plan(self):
        for choice,expected in [('tomorrow','2027-03-01'),('opening','2027-11-01')]:
            with self.subTest(choice=choice), run() as (browser, worker):
                seed=journal('2027-02-28')
                seed.update(records=[record()], weights=[])
                p=worker.visit(browser,'A',seed,init=fake_time('2027-02-28T15:00:00Z'))
                worker.exchange(p,'A')
                p.context.new_cdp_session(p).send('Emulation.setTimezoneOverride',{'timezoneId':'UTC'})
                p.reload()
                worker.exchange(p,'A')
                p.click('[data-act=snooze]')
                p.click(f'[data-act=season-date][data-v={choice}]')
                worker.exchange(p,'A')

                def due():
                    p.wait_for_function("""key=>{const m=JSON.parse(localStorage.getItem(key)).meta;
                        return m.planRevision===m.cursor && !Object.keys(m.pending).length}""",arg=SNAP)
                    return [i['day'] for i in worker.send({'cmd':'plan'}) if i['text'].startswith('Сегодня')]

                self.assertEqual(due(),[expected])
                p.evaluate("jump('2027-03-01T15:00:00Z')")
                p.reload()
                worker.exchange(p,'A')
                self.assertEqual(due(),[expected])
                p.evaluate("jump('2027-11-01T15:00:00Z')")
                p.reload()
                worker.exchange(p,'A')
                p.wait_for_function("""key=>JSON.parse(JSON.parse(localStorage.getItem(key)).meta.planSent)
                    .some(i=>i.day==='2027-11-01')""",arg=SNAP)
                self.assertEqual(due(),['2027-11-01'])
                self.assertIn('срок сегодня',p.locator('.pc-next').inner_text())


    def test_limit_has_same_last_day_in_different_browser_languages(self):
        plans=[]
        for locale in ['ru-RU','en-US']:
            with self.subTest(locale=locale), run() as (browser, worker):
                seed=journal('2027-01-01')
                seed.update(weights=[],records=[
                    dict(seed['records'][0],id='c'+str(i),days=120,title=name)
                    for i,name in enumerate('ABCDАБ')])
                p=worker.visit(browser,'A',seed,init=fake_time('2026-12-29T05:30:00Z'),locale=locale)
                worker.exchange(p,'A')
                p.wait_for_function('key=>!!JSON.parse(localStorage.getItem(key)).meta?.planSent', arg=SNAP)
                plan=worker.send({'cmd':'plan'})
                self.assertEqual(len(plan),400)
                self.assertEqual(sum(it['day']==plan[-1]['day'] for it in plan),4)
                plans.append(plan)
        self.assertEqual(plans[0],plans[1])

    def test_old_server_cannot_confirm_plan_without_pet_ids(self):
        with run() as (browser,worker):
            seed=journal(datetime.date.today().isoformat())
            p=worker.visit(browser,'A',seed,init="""
              const originalFetch = window.fetch;
              window.oldServer = true;
              window.fetch = async (target,options) => {
                if (window.oldServer && String(target).endsWith('/api/push/plan')) {
                  const count = JSON.parse(options.body).items.length;
                  return Response.json({ok:true,count});
                }
                return originalFetch(target,options);
              };""")
            worker.exchange(p,'A')
            p.wait_for_selector('[data-sync-status][data-state=update]')
            self.assertFalse(p.evaluate("key=>!!JSON.parse(localStorage.getItem(key)).meta.planSent", SNAP))
            p.evaluate('window.oldServer=false')
            worker.exchange(p,'A')
            p.wait_for_function("""key=>{const m=JSON.parse(localStorage[key]).meta;
              return m.planRevision===m.cursor && !!m.planSent}""", arg=SNAP)
            stored=worker.send({'cmd':'plan'})
            self.assertTrue(stored)
            self.assertTrue(all(i['petId']=='one' for i in stored))
