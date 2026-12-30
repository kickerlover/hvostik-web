import unittest

from local_browser import run,go,data,day,sync_pair
from test_edit_events import hist,save
from test_archive import seed


class Medicine(unittest.TestCase):
    def test_two_observations_and_unset_fields(self):
        with run() as (b,s):
            d=seed()
            a,q=s.family(b,d,size=(320,612))
            for p,tag,hour in [(a,'A','07:10'),(q,'B','18:30')]:
                s.online(p,tag,False)
                go(p,'pet/one')
                p.click('.fab')
                p.click('[data-act=sheet-type][data-v=observation]')
                p.fill('#f-time',hour)
                p.click('#add-form button[type=submit]')
                self.assertEqual(p.get_attribute('#f-note','aria-invalid'),'true')
                p.select_option('#f-activity','Выше обычной')
                save(p)
            sync_pair(s,a,q)
            for p in (a,q):
                rows=[r for r in data(p)['records'] if r['type']=='observation']
                self.assertEqual(sorted(r['ext']['observed'] for r in rows),['07:10','18:30'])
                self.assertEqual(len(set(r['by'] for r in rows)),2)
                for r in rows:
                    self.assertFalse(r['repDays'])
                    self.assertNotIn('appetite',r['ext'])
                    self.assertNotIn('condition',r['ext'])
                hist(p)
                p.click('[data-act=pv-filter][data-v=observation]')
                self.assertEqual(p.locator('.history-entry').count(),2)
                self.assertIn('07:10',p.inner_text('.pv-hist'))
            a.locator('[data-act=edit-entry]').first.click()
            a.fill('#f-note','После прогулки')
            save(a)
            sync_pair(s,a,q)
            edited=[r for r in data(q)['records'] if r.get('note')=='После прогулки'][0]
            self.assertNotIn('appetite',edited['ext'])
            self.assertEqual(edited['ext']['activity'],'Выше обычной')

    def test_history_does_not_count_assignments_or_undone(self):
        d=seed()
        d['records'][0].update(meds='Препарат из текста',ext={'medicine':'Только запись'})
        for i in [1,2]:
            date=f'2026-0{i}-12'
            d['records'].append(dict(id='rx'+str(i),type='course',pet='one',title='Витамин',days=7,perDay=2,
             date=date,marks={date:1},ext={'visitId':'visit'}))
        d['records'].append(dict(id='outside',type='course',pet='two',title='Чужой курс',days=7,perDay=2,
             date='2026-04-04',marks={}))
        with run() as (b,s):
            a=s.visit(b,'A',d,offline=True)
            hist(a)
            a.click('[data-act=medicines]')
            self.assertEqual(a.locator('#drug-name option').count(),2)
            self.assertNotIn('Чужой курс',a.inner_text('#sheet'))
            self.assertIn('Отмечено приёмов · 0',a.inner_text('#sheet'))
            a.select_option('#drug-name',label='Витамин')
            self.assertIn('Отмечено приёмов · 2',a.inner_text('#sheet'))
            self.assertEqual(a.get_by_role('button',name='К исходному визиту').count(),2)
            self.assertEqual(a.get_by_role('button',name='К записи курса').count(),2)

    def test_reload_count_on_other_phone_undo_and_individual_sources(self):
        from test_edit_events import offset
        from local_browser import take
        with run() as (b,s):
            d=seed()
            d['records'][0].update(meds='Назначение',date=offset(-45),ext={'medicine':'Иное имя'})
            d['records'] += [
                dict(id='before',type='course',pet='one',title='Тот же',date=offset(-40),perDay=2,days=2,
                     marks={offset(-40):1},ext={'visitId':'visit'}),
                dict(id='now',type='course',pet='one',title='Тот же',date=offset(),perDay=2,days=3,marks={}),
                dict(id='absent',type='course',pet='two',title='Только второй',date=offset(),perDay=1,days=4,marks={})]
            a,q=s.family(b,d,size=(320,568))
            def group(p):
                hist(p)
                p.click('[data-act=medicines]')
                p.select_option('#drug-name',label='Тот же')
                self.assertNotIn('Только второй',p.inner_text('#sheet'))
            group(a)
            self.assertIn('Отмечено приёмов · 1',a.inner_text('#sheet'))
            go(q,'pet/one')
            s.online(q,'B',False)
            take(q)
            sync_pair(s,a,q)
            self.assertIn('Отмечено приёмов · 2',a.inner_text('#sheet'))
            s.online(q,'B',False)
            q.click('[data-act=untake]')
            sync_pair(s,a,q)
            self.assertIn('Отмечено приёмов · 1',a.inner_text('#sheet'))
            q.reload()
            group(q)
            for p,source in [(a,'before'),(q,'now')]:
                self.assertIn('Отмечено приёмов · 1',p.inner_text('#sheet'))
                self.assertEqual(p.get_by_role('button',name='К записи курса').count(),2)
                p.click('[data-panel=goto][data-v='+source+']')
                p.wait_for_selector('.history-entry[data-entry='+source+']')
                self.assertEqual(p.evaluate('document.activeElement.closest("[data-entry]")?.dataset.entry'),source)
            self.assertFalse(s.errors,s.errors)
