"""Экспорт и восстановление всех расширений на синтетических данных."""
from copy import deepcopy
from datetime import datetime, timezone
import json
import unittest
from local_browser import SNAP, data, go, run, queue, sync_pair
from test_backup import CONFIRM, choose, dismiss, download, rows


def sample():
    day='2026-03-16'
    after='2026-03-17'
    stamp=int(datetime(2026,3,16,8,15,tzinfo=timezone.utc).timestamp()*1000)
    edition=dict(edited=stamp,editor='Тест',revision=2)
    pets=[dict(id='one',name='Рекс',kind='dog',birth='2024-02-29',ext=dict(edition,leap='02-28',
            feeding=True,walks=True,cover=dict(mode='frame',x=12,y=40,zoom=140))),
          dict(id='two',name='Рекс',kind='cat',ext=dict(cover=dict(mode='letter'))),
          dict(id='three',name='Лиса',kind='cat')]
    records=[]
    def record(id,t,x,**kw):
        row=dict(id=id,pet='one',type=t,title='Образец '+id,date=day,by='Автор',created=stamp,ext=x)
        row.update(kw)
        records.append(row)
    def care(t,**c):
        record(t,t,dict(care=c))
    record('visit','visit',dict(edition,clinic='Проверочная',medicine='Название А',visitQuestions=['Вопрос из визита']),
           concl='Проверенный текст',meds='Текст',cost=321.05)
    record('follow','visit',dict(planned=True,followOf='visit',time='08:15',zone='UTC',instant=stamp+86400000),
           nextDate=after,date=after)
    record('care','groom',dict(seriesId='family-series',moves=[dict(id='mv',at=stamp,by='Автор',day=day,
           original=day,prior=None,choice='tomorrow',**{'from':day,'to':after})]),repDays=7,snooze=after)
    record('book','groom',dict(booking=True),nextDate=day)
    record('vacc','vaccine',dict(seriesId='vacc',knownCost=True))
    record('first','treatment',dict(seriesId='chain',continuedBy='second'),months=1)
    record('second','treatment',dict(seriesId='chain',previous='first'),months=1)
    record('undone','groom',dict(seriesId='family-series',corrections=[dict(id='undo',ref='ev',at=stamp+1,by='Автор')]),
           sourceId='care',events=[dict(id='ev',kind='done',day=day,at=stamp,by='Автор')])
    record('course','course',dict(zone='UTC',medicine='Название А',visitId='visit',
           slots=[dict(day=day,time='08:15',zone='UTC',position=1,at=stamp)]),days=1,perDay=1,marks={day:1},
           events=[dict(id='dose',day=day,kind='take',slot=1,by='Автор',at=stamp+54)])
    record('observation','observation',dict(observed='11:25',appetite='Как обычно',activity='Как обычно',
           condition='Без изменений',courseId='course'),note='Текст')
    care('stock',unit='г',initial=888888,threshold=10000,expires=after,shared=True)
    care('stockOp',stockId='stock',unit='г',amount=300,method='use')
    care('mealPlan',time='13:00')
    care('meal',time='13:15',plan='mealPlan',unit='г',amount=40000,stockId='stock',authors=['Автор','Второй'])
    care('walk',start=stamp,end=stamp+1200000,tz='UTC',endedBy='Второй')
    care('trip',pets=['one','two'],end=after,manual=[dict(id='line',name='Миска',packed=True,done=False)],
         packed=['care'],done=[],snapshot='[]')
    record('expense','expense',dict(care=dict(category='Уход',linked='care')),cost=150.15)
    care('template',source='care',months=1,days=0,season='3-6')
    return dict(version=1,demo=False,pets=pets,records=records,weights=[dict(id='kg',pet='one',date=day,kg=7.15,by='Автор',
                ext=dict(edition,entered=stamp-60000))])


def without_timestamps(db):
    return {key:[{k:v for k,v in x.items() if k!='ts'} for x in values] for key,values in rows(db).items()}


class Roundtrip(unittest.TestCase):
    def test_all_new_fields_survive_backup_restart_and_family(self):
        with run() as (b,s):
            d=sample()
            p=s.visit(b,'Local',d,offline=True)
            self.assertEqual(len(data(p)['records']),len(d['records']))
            go(p,'settings')
            saved=download(p)
            for key,values in rows(d).items():
                for before,after in zip(values,rows(saved)[key]):
                    for field,value in before.items():
                        self.assertEqual(value,after.get(field),(key,before['id'],field))
            a=s.visit(b,'A',offline=True)
            go(a,'settings')
            bad=deepcopy(saved)
            bad['records'][0]['ext']['privateFile']='file:///test'
            bad['records'][9]['ext']['observed']='25:83'
            self.assertIn('повреждены поля (2)',choose(a,bad))
            dismiss(a)
            self.assertFalse((data(a) or {}).get('records'))
            self.assertIn('Пропусков нет',choose(a,saved))
            a.click(CONFIRM)
            a.wait_for_selector('#sheet .sheet',state='detached')
            a.reload()
            self.assertEqual(without_timestamps(saved),without_timestamps(data(a)))
            s.exchange(a,'A')
            go(a,'family')
            if a.locator('#setup-form').count():
                a.fill('#setup-name','Участник А')
                a.click('#setup-form button[type=submit]')
                a.wait_for_selector('#setup-form',state='detached')
            q=s.visit(b,'B')
            s.join(a,q)
            q.reload()
            sync_pair(s,a,q)
            self.assertEqual(rows(data(a)),rows(data(q)))
            self.assertEqual(queue(a)+queue(q),[])
            self.assertEqual(len(s.items()),sum(len(r) for r in rows(saved).values()))
            go(a,'settings')
            second=download(a)
            self.assertEqual(without_timestamps(saved),without_timestamps(second))
            self.assertNotIn('privateFile',json.dumps(s.items()))
            self.assertFalse(s.errors,s.errors)
