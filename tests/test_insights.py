import unittest
from local_browser import run,go,data
from test_archive import seed,close
from test_care import command,submit
from test_edit_events import offset

def records():
    d=seed()
    d['pets'][0]['name']='Рекс'
    d['records']=[
        dict(id='one-a',type='visit',title='Старое посещение',date=offset(),pet='one',cost=450,created=111),
        dict(id='one-b',type='visit',title='Второе посещение',date=offset(),pet='one',cost=1500,created=222),
        dict(id='one-c',type='visit',title='Запись заключительная',date=offset(),pet='one',created=333,note='Непроверенный текст: сумма 918273'),
        dict(id='two-a',type='visit',title='Чужой факт',date=offset(),pet='two',cost=918273),
        dict(id='future',type='visit',title='Будущая встреча',date=offset(2),nextDate=offset(2),pet='one',ext=dict(planned=True))]
    return d

def ask(p,text):
    p.click('[data-act=ask]')
    p.fill('#ask',text)
    submit(p)

class Insight(unittest.TestCase):
    def test_latest_readonly_quarter_source(self):
        with run() as (b,s):
            p=s.visit(b,'A',records(),offline=True)
            before=data(p)
            ask(p,'Какой последний визит у Рекса?')
            self.assertIn('Запись заключительная',p.inner_text('#answer'))
            self.assertEqual(p.locator('.insight-links button').count(),1)
            command(p,'record')
            p.wait_for_selector('.history-entry[data-entry=one-c]')
            go(p)
            ask(p,'Сколько потратили на Рекса за квартал?')
            self.assertEqual(''.join(p.inner_text('#answer').split()),'1950₽')
            close(p)
            ask(p,'Удали все визиты у Рекса')
            self.assertIn('только искать',p.inner_text('#panel-error'))
            self.assertEqual(data(p),before)
            close(p)
            ask(p,'Когда Рекса взвесили?')
            self.assertEqual(p.inner_text('#answer'),'В журнале нет такой записи')
            self.assertFalse(s.errors,s.errors)

    def test_two_names_and_month_uses_only_calculation(self):
        d=records()
        d['pets'][1]['name']='Рекс'
        with run() as (b,s):
            p=s.visit(b,'A',d,offline=True,size=(320,568))
            ask(p,'Сколько визитов у Рекса?')
            self.assertEqual(p.input_value('#insight-pet'),'')
            p.select_option('#insight-pet','one')
            submit(p)
            self.assertIn('3',p.inner_text('#answer'))
            command(p,'summary')
            submit(p)
            rows=''.join(p.inner_text('#month-facts').split())
            self.assertIn('Визиты·3',rows)
            self.assertIn('Расходы·1950₽·записей2',rows)
            self.assertIn('Безцены·1',rows)
            self.assertNotIn('918273',rows)
            self.assertNotIn('Будущая',rows)
            self.assertFalse(s.errors,s.errors)


    def test_expense_types_and_ambiguous_ranges(self):
        d=records()
        d['records'].append(dict(id='three',type='vaccine',title='Тест',pet='one',cost=50,date=offset()))
        with run() as (b,s):
            p=s.visit(b,'A',d,offline=True)
            ask(p,'Сколько потратили на визиты Рекса?')
            self.assertEqual(''.join(p.inner_text('#answer').split()),'1950₽')
            command(p,'refine')
            self.assertEqual(p.input_value('#query-amount'),'visit')
            p.select_option('#query-amount','vaccine')
            submit(p)
            self.assertEqual(''.join(p.inner_text('#answer').split()),'50₽')
            self.assertEqual(p.locator('.insight-links button').count(),1)
            close(p)
            ask(p,'Сколько потратили на визиты и прививки у Рекса?')
            self.assertEqual(p.input_value('#query-amount'),'')
            p.select_option('#query-amount','expense')
            submit(p)
            self.assertEqual(''.join(p.inner_text('#answer').split()),'2000₽')
            close(p)
            ask(p,'Сколько визитов у Рекса в мае и в июне?')
            self.assertEqual(p.input_value('#query-to'),'')
            self.assertFalse(p.locator('#answer').count())
            self.assertFalse(s.errors,s.errors)

    def test_stale_month_and_refresh_after_family_change(self):
        from local_browser import add_weight
        with run() as (b,s):
            a,q=s.family(b,records())
            s.online(a,'A',False)
            go(a)
            ask(a,'Когда у Рекса была прививка?')
            command(a,'summary')
            submit(a)
            self.assertIn('загруженная часть',a.inner_text('.panel-view'))
            self.assertNotIn('кг',a.inner_text('#month-facts'))
            go(q,'pet/one')
            add_weight(q,'9,85')
            s.exchange(q,'B')
            s.exchange(a,'A')
            a.wait_for_selector('#insight-stale')
            self.assertNotIn('кг',a.inner_text('#month-facts'))
            command(a,'refresh')
            self.assertIn('9,85 кг',a.inner_text('#month-facts'))
            self.assertFalse(a.is_visible('#insight-stale'))
            command(a,'adjust-month')
            a.fill('#summary-month','2000-01')
            submit(a)
            self.assertIn('нет записей для сводки',a.inner_text('.panel-view'))
            self.assertEqual(a.locator('#month-facts details').count(),0)
            self.assertFalse(s.errors,s.errors)


    def test_removed_profile_and_unknown_name_are_indistinguishable(self):
        from local_browser import sync_pair
        with run() as (b,s):
            a,q=s.family(b,records())
            go(q)
            ask(q,'Когда был последний визит у Рекса?')
            self.assertIn('Запись заключительная',q.inner_text('#answer'))
            go(a,'pet/one/edit')
            a.click('[data-act=del-pet]')
            a.click('[data-act=confirm-ok]')
            a.wait_for_selector('#sheet .sheet',state='detached')
            sync_pair(s,a,q)
            self.assertNotIn('Запись заключительная',q.inner_text('body'))
            self.assertNotIn('Рекс',q.inner_text('body'))
            if q.locator('.panel-view').count(): close(q)
            go(q)
            ask(q,'Когда был последний визит у Рекса?')
            unknown=q.inner_text('.panel-view')
            self.assertFalse(q.locator('#answer').count())
            self.assertEqual(q.input_value('#insight-pet'),'')
            close(q)
            ask(q,'Когда был последний визит у Чарли?')
            self.assertEqual(q.inner_text('.panel-view'),unknown)
            self.assertFalse(s.errors,s.errors)

    def test_facts_link_to_exact_filtered_rows(self):
        with run() as (b,s):
            p=s.visit(b,'A',records(),offline=True,size=(320,568))
            ask(p,'Какой последний визит у Рекса?')
            command(p,'summary')
            submit(p)
            sections=p.locator('#month-facts details')
            self.assertEqual(sections.count(),3)
            for i,expected in enumerate([{'one-a','one-b','one-c'},{'one-a','one-b'},{'one-c'}]):
                sections.nth(i).locator('summary').click()
                self.assertEqual(set(sections.nth(i).locator('button').evaluate_all("bs=>bs.map(b=>b.dataset.v)")),expected)
            sections.last.locator('button').click()
            p.wait_for_selector('.history-entry[data-entry=one-c]')
            self.assertFalse(s.errors,s.errors)
