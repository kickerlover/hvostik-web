"""Calendar, course controls and the family journal, using the offline browser fixture."""
import unittest

from local_browser import data, go, journal, run


class CalendarViews(unittest.TestCase):
    def setUp(self):
        stack = run()
        self.browser, self.worker = stack.__enter__()
        self.addCleanup(stack.__exit__, None, None, None)

    def open(self, records, size=(390, 844)):
        seed = journal('2027-07-14')
        seed.update(records=records, weights=[])
        page = self.worker.visit(self.browser, 'A', seed, offline=True, size=size,
            init="""const Now = Date; window.Date = class extends Now {
                constructor(...args){super(...(args.length ? args : [2027,6,14,12]))}
                static now(){return +new Now(2027,6,14,12)}
            }""")
        return page

    def tab(self, page, key):
        page.click(f'[data-act=pv-tab][data-v={key}]')
        self.assertEqual(page.evaluate('document.activeElement.dataset.v'), key)
        self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth'))

    def test_sixth_task_same_day_visits_and_year(self):
        visits = [dict(id=f'v{i}', pet='one', type='visit', title=f'Визит {i}', created=i,
            date='2027-07-13', nextDate=f'2027-07-{15+i}') for i in range(1, 7)]
        p = self.open(visits + [dict(id='season', pet='one', type='treatment', title='Обработка',
            date='2027-06-15', months=3, season='3-11')], (1440, 900))
        go(p, 'pet/one')
        self.assertEqual(p.locator('.pv-soon .nrow').count(), 7)
        self.assertIn('15 сентября', p.locator('.pv-soon').inner_text())
        self.tab(p, 'pass')
        self.assertIn('Визит 6', p.locator('.pv-pass').inner_text())
        self.tab(p, 'hist')
        self.assertEqual(p.locator('.pv-hist .title').first.inner_text(), 'Визит 6')
        self.tab(p, 'year')
        self.assertEqual(p.locator('.pv-grid .miss, .pv-grid .now, .pv-miss').count(), 0)
        self.assertIn('15 сентября', p.locator('.pv-year').inner_text())
        self.assertEqual(p.locator('.pv-grid .plan.done').count(), 6)
        self.tab(p, 'todo')
        p.click('.pv-soon [data-id=v6]')
        p.wait_for_selector('.pv-soon [data-id=v6]', state='detached')
        self.assertEqual(p.locator('.pv-soon .nrow').count(), 6)
        self.assertEqual([r.get('sourceId') for r in data(p)['records'] if r.get('sourceId')], ['v6'])
        self.tab(p, 'year')
        self.assertNotIn('21 июля', p.locator('.pv-year').inner_text())
        self.assertIn('20 июля', p.locator('.pv-year').inner_text())

    def test_course_input_cancel_repeat_stop_reload(self):
        p = self.open([], (390, 664))
        self.assertIn('Записей пока нет', p.locator('.pcard').inner_text())
        go(p, 'pet/one')
        p.click('.seg-body [data-act=add]')
        p.click('[data-act=sheet-type][data-v=course]')
        p.fill('#f-title', 'Первый курс')
        p.click('[data-act=sheet-perday][data-v="2"]')
        p.click('#add-form button[type=submit]')
        p.click('[data-act=take]')
        p.click('[data-act=untake]')
        self.assertIn('Сегодня 0 из 2', p.locator('.course-card').inner_text())
        p.click('[data-act=take]')
        self.assertIn('Сегодня 1 из 2', p.locator('.course-card').inner_text())
        p.click('[data-act=stop-course]')
        p.click('#sheet button[data-act=sheet-cancel]')
        p.wait_for_selector('#sheet [role=dialog]', state='detached')
        self.assertFalse(data(p)['records'][0]['stopped'])
        p.click('[data-act=stop-course]')
        p.click('#sheet [data-act=confirm-ok]')
        p.reload()
        self.assertIn('Повторов не запланировано', p.locator('.seg-body').inner_text())
        self.tab(p, 'hist')
        self.assertIn('приёмов отмечено: 1', p.locator('.pv-hist').inner_text())
        self.assertIn('закончен 14 июля', p.locator('.pv-hist').inner_text())
        self.tab(p, 'year')
        self.assertIn('Первый курс', p.locator('.pv-year').inner_text())
        self.assertEqual(p.locator('.pv-grid .plan, .pv-grid .now').count(), 0)

    def test_keyboard_stays_with_the_course_after_mark_and_undo(self):
        records = [dict(id=f'c{i}', pet='one', type='course', title=f'Курс {i}', created=i,
            date='2027-07-14', days=7, perDay=2, marks={}) for i in (1, 2)]
        p = self.open(records, (390, 664))

        def focused(action):
            self.assertEqual(p.evaluate('''() => {
                const el = document.activeElement;
                return [el.dataset.act, el.dataset.id, el.disabled];
            }'''), [action, 'c2', False])

        p.focus('[data-act=take][data-id=c2]')
        p.keyboard.press('Enter')
        focused('take')
        p.keyboard.press('Enter')
        self.assertEqual(p.evaluate('document.activeElement.getAttribute("href")'), '#/pet/one')
        self.assertEqual(p.locator('.pcard [data-act=take]').get_attribute('data-id'), 'c1')
        go(p, 'pet/one')
        p.focus('[data-act=untake][data-id=c2]')
        p.keyboard.press('Space')
        focused('untake')
        p.keyboard.press('Space')
        focused('take')
        p.keyboard.press('Enter')
        focused('take')
        p.keyboard.press('Tab')
        focused('untake')
        p.keyboard.press('Shift+Tab')
        p.keyboard.press('Enter')
        focused('untake')
        self.assertIn('Сегодня 2 из 2', p.locator('.course-card').last.inner_text())
        self.assertIn('Сегодня 0 из 2', p.locator('.course-card').first.inner_text())

    def test_multiple_courses_future_day(self):
        records = [dict(id=f'c{i}', pet='one', type='course', title=f'Курс {i}', created=i,
            date='2027-07-14', days=3, perDay=2, marks={}) for i in range(1, 4)]
        records[2].update(date='2027-07-19')
        p = self.open(records)
        self.assertIn('Осталось 4 приёма', p.locator('.pcard').inner_text())
        p.click('[data-act=take][data-id=c2]')
        p.click('[data-act=take][data-id=c2]')
        self.assertIn('Осталось 2 приёма', p.locator('.pcard').inner_text())
        self.assertEqual(p.locator('[data-act=take]').get_attribute('data-id'), 'c1')
        go(p, 'pet/one')
        self.assertEqual(p.locator('.course-card').count(), 3)
        self.assertEqual(p.locator('[data-act=take][data-id=c3]').count(), 0)
        self.assertIn('начнётся 19 июля', p.locator('.course-card').last.inner_text())
        self.tab(p, 'year')
        self.assertIn('19 июля', p.locator('.pv-year').inner_text())
        self.assertEqual(p.locator('.pv-grid .now').count(), 1)

    def test_year_boundary(self):
        p = self.open([dict(id='early', pet='one', type='visit', title='Старый визит',
            date='2023-02-01'), dict(id='recent', pet='one', type='visit', title='Проверка',
            date='2027-07-14', nextDate='2028-01-03'), dict(id='winter', pet='one',
            type='course', title='Зимний курс', date='2026-12-31', days=5,
            perDay=1, marks={'2027-01-02':1})])
        go(p, 'pet/one')
        self.tab(p, 'year')
        self.assertIn('2 января', p.locator('.pv-year').inner_text())
        p.click('[data-act=pv-year][data-v="2028"]')
        self.assertEqual(p.evaluate('document.activeElement.dataset.v'), '2028')
        self.assertIn('3 января 2028', p.locator('.pv-year').inner_text())
        p.click('[data-act=pv-year][data-v="2023"]')
        self.assertIn('Старый визит', p.locator('.pv-year').inner_text())
