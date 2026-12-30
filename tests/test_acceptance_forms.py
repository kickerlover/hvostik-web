"""Явные границы для первого ввода, серий и локального изображения. Только вымышленные данные."""
import base64
import unittest
from local_browser import SNAP, add_weight, data, go, queue, run, sync_pair
from test_backup import download
from test_calendar import fake_time
from test_edit_events import seed, save, hist


def family_at(b, s, rows, moment='2026-12-29T11:00:00'):
    clock = fake_time(moment)
    a = s.visit(b,'A',rows,size=(320,568),init=clock)
    s.exchange(a,'A')
    go(a,'family')
    if a.locator('#setup-form').count():
        a.fill('#setup-name','Участник А')
        a.click('#setup-form button[type=submit]')
    other = s.visit(b,'B',size=(320,568),init=clock)
    s.join(a,other)
    return a,other


def dates(p):
    return p.evaluate("""async key=>{
      const {iso,upcomingAt}=await import('/calendar.js');
      const now=new Date(); now.setHours(12,0,0,0);
      return upcomingAt(JSON.parse(localStorage[key]).db,now).map(x=>iso(x.next));
    }""", SNAP)


class AcceptanceForms(unittest.TestCase):
    def test_h503_field_association_short_screen_and_decimal_dot(self):
        with run() as (b,s):
            p=s.visit(b,'A',size=(320,568))
            def check_hint(field):
                p.wait_for_selector(field+'[aria-invalid=true]')
                self.assertEqual(p.evaluate('document.activeElement.id'),field[1:])
                hint=p.get_attribute(field,'aria-describedby').split()[-1]
                self.assertTrue(p.locator('#'+hint).is_visible())
                self.assertTrue(p.evaluate("""ids=>ids.every(s=>{
                  const r=document.querySelector(s).getBoundingClientRect();
                  return r.top>=-1 && r.bottom<=innerHeight+1;
                })""",[field, '#'+hint]))
            go(p,'join')
            p.fill('#join-code','ABCDE-FGHJK')
            p.fill('#join-name','Участник')
            p.click('#join-form [type=submit]')
            check_hint('#join-code')
            self.assertEqual(p.input_value('#join-name'),'Участник')
            go(p,'pets/new')
            p.click('#pet-form [type=submit]')
            check_hint('#pf-name')
            p.fill('#pf-name','Тест')
            p.click('#pet-form [type=submit]')
            p.wait_for_selector('.pv-hero')
            add_weight(p,'7.15')
            p.wait_for_selector('#add-form',state='detached')
            self.assertEqual([x['kg'] for x in data(p)['weights']],[7.15])
            self.assertFalse(s.errors,s.errors)

    def test_h502_unconfirmed_notes_stay_local_while_profile_syncs(self):
        with run() as (b,s):
            a,q=s.family(b,seed())
            a.click('.fab')
            a.click('[data-act=sheet-type][data-v=visit]')
            a.fill('#f-concl','Оставить в моём черновике')
            a.fill('#f-meds','Только на устройстве')
            a.keyboard.press('Escape')
            a.wait_for_selector('#add-form',state='detached')
            add_weight(a)
            a.wait_for_selector('#add-form',state='detached')
            sync_pair(s,a,q)
            q.reload()
            s.exchange(q,'B')
            q.click('.fab')
            q.click('[data-act=sheet-type][data-v=visit]')
            self.assertFalse(q.input_value('#f-concl'))
            self.assertFalse(q.input_value('#f-meds'))
            go(a,'settings')
            payload=download(a)
            self.assertEqual(len(payload['weights']),2)
            for x in ['моём черновике','Только на устройстве']:
                for out in [payload,s.items(),data(q)]:
                    self.assertNotIn(x,str(out))
            a.reload()
            go(a)
            a.click('.fab')
            a.click('[data-act=sheet-type][data-v=visit]')
            self.assertEqual(a.input_value('#f-concl'),'Оставить в моём черновике')
            self.assertFalse(s.errors,s.errors)

    def test_h508_two_series_or_one_and_family_after_restart(self):
        for continuation in [False,True]:
            with self.subTest(continuation=continuation), run() as (b,s):
                d=seed()
                d.update(weights=[])
                d['records'][0].update(date='2026-12-01',months=1,repDays=0)
                a,q=family_at(b,s,d)
                def choose(day,prior):
                    a.click('.fab')
                    a.click('[data-act=sheet-type][data-v=groom]')
                    a.fill('#f-title','Подстричь когти')
                    a.fill('#f-date',day)
                    a.select_option('#f-series',prior)
                choose('2026-12-28','nails' if continuation else '')
                a.click('[data-act=sheet-months][data-v="1"]')
                save(a)
                expected=['2027-01-28'] if continuation else ['2027-01-01','2027-01-28']
                self.assertEqual(dates(a),expected)
                prior=next(x['id'] for x in data(a)['records'] if x['date']=='2026-12-28')
                choose('2026-12-29','')
                a.click('[data-act=sheet-rep][data-v=none]')
                save(a)
                sync_pair(s,a,q)
                self.assertEqual(dates(q),expected)
                choose('2026-12-29',prior)
                a.click('[data-act=sheet-rep][data-v=none]')
                a.click('[data-act=keep-series][data-v=stop]')
                save(a)
                sync_pair(s,a,q)
                for page,tag in [(a,'A'),(q,'B')]:
                    page.reload()
                    s.exchange(page,tag)
                    self.assertEqual(dates(page),expected[:-1])
                    self.assertEqual(queue(page),[])
                self.assertFalse(s.errors,s.errors)

    def test_h505_rotate_keyboard_crop_offline_and_same_crop_on_both(self):
        with run() as (b,s):
            a,q=s.family(b,seed(),size=(320,568))
            s.online(a,'A',False)
            go(a,'pet/one/edit')
            image=a.evaluate("""()=>{
              const c=document.createElement('canvas');c.width=300;c.height=900;
              const x=c.getContext('2d');
              x.fillStyle='red';x.fillRect(0,0,300,450);
              x.fillStyle='blue';x.fillRect(0,450,300,450);
              return c.toDataURL('image/png').split(',')[1];
            }""")
            a.set_input_files('#photo-file',{'name':'synthetic.png','mimeType':'image/png','buffer':base64.b64decode(image)})
            a.click('[data-crop=rotate]')
            a.locator('#crop-box').press('ArrowRight')
            a.locator('#crop-box').press('ArrowRight')
            self.assertEqual(a.locator('.crop-preview canvas').count(),2)
            a.click('[data-act=crop-ok]')
            a.click('#pet-form [type=submit]')
            a.wait_for_selector('#pet-form',state='detached')
            a.reload()
            a.wait_for_selector('.pv-hero')
            photo=data(a)['pets'][0]['photo']
            colors=a.evaluate("""async url=>{
              const i=new Image();i.src=url;await i.decode();
              const c=document.createElement('canvas');c.width=i.width;c.height=i.height;
              const g=c.getContext('2d');g.drawImage(i,0,0);
              const rgb=x=>g.getImageData(x,400,1,1).data;
              return [i.width,i.height,rgb(20)[2]>245,rgb(405)[2]>245,rgb(790)[0]>245];
            }""",photo)
            self.assertEqual(colors,[800,800,True,True,True])
            s.online(a,'A')
            sync_pair(s,a,q)
            for p in (a,q):
                self.assertTrue(data(p)['pets'][0]['photo']==photo)
                for path,loc in [('', '.pcard .cover'),('pet/one','.pv-hero .cover')]:
                    go(p,path)
                    p.wait_for_selector(loc)
                    self.assertTrue(p.locator(loc).evaluate("(e,s)=>e.style.backgroundImage.includes(s)",photo))
                    self.assertEqual(p.locator(loc).evaluate("e=>getComputedStyle(e).backgroundSize"),'cover')
            self.assertFalse(s.errors,s.errors)

    def test_h509_undo_after_peer_edit_is_refused_and_double_replay_is_safe(self):
        for peer_edit in (False,True):
            with self.subTest(peer_edit=peer_edit),run() as (b,s):
                d=seed()
                d['records'][0].update(date='2026-12-22',cost=520)
                d['weights']=[]
                a,q=family_at(b,s,d)
                s.online(a,'A',False)
                a.click('[data-act=done]')
                a.wait_for_selector('#toast button')
                self.assertEqual(dates(a),['2027-01-05'])
                row=next(x for x in data(a)['records'] if x.get('sourceId')=='nails')
                a.evaluate("window.oldUndo=document.querySelector('#toast button').cloneNode(true)")
                sync_pair(s,a,q)
                if peer_edit:
                    hist(q)
                    q.click('[data-act=edit-entry][data-id="'+row['id']+'"]')
                    q.fill('#f-cost','45')
                    save(q)
                    sync_pair(s,a,q)
                    a.evaluate("""()=>{document.body.appendChild(window.oldUndo);
                                     window.oldUndo.click();window.oldUndo.remove()}""")
                    self.assertEqual(dates(a),['2027-01-05'])
                    self.assertEqual(next(r for r in data(a)['records'] if r['id']==row['id'])['cost'],45)
                else:
                    hist(a)
                    s.online(a,'A',False)
                    a.click('.history-tools [data-act=undo-entry]')
                    self.assertEqual(dates(a),['2026-12-29'])
                    for _ in range(2):
                        s.drop.add('A')
                        s.exchange(a,'A',True)
                        self.assertNotIn('A',s.drop)
                        self.assertTrue(queue(a))
                    sync_pair(s,a,q)
                    for p in [a,q]:
                        p.reload()
                        p.wait_for_selector('#main > *',state='attached')
                        self.assertEqual(dates(p),['2026-12-29'])
                        completed=next(x for x in data(p)['records'] if x['id']==row['id'])
                        self.assertEqual(len(completed['ext']['corrections']),1)
                        self.assertEqual(p.evaluate("""async k=>{
                          const {isFact}=await import('/calendar.js');
                          return JSON.parse(localStorage[k]).db.records.filter(isFact).map(r=>r.id)
                        }""",SNAP),['nails'])
                self.assertFalse(s.errors,s.errors)

    def test_h512_two_visits_move_cancel_and_complete_after_lost_reply(self):
        with run() as (b,s):
            d=seed()
            d.update(records=[],weights=[])
            a,q=family_at(b,s,d)
            go(a,'pet/one')
            for time in ('10:00','16:00'):
                a.click('.fab')
                a.click('[data-act=sheet-type][data-v=visit]')
                a.click('[data-act=visit-mode][data-v=plan]')
                a.fill('#f-title','Консультация')
                a.fill('#f-date','2027-01-05')
                a.fill('#f-time',time)
                a.fill('#f-clinic','Клиника '+time)
                save(a)
            sync_pair(s,a,q)
            self.assertEqual(dates(q),['2027-01-05','2027-01-05'])
            plans={r['ext']['time']:r['id'] for r in data(q)['records'] if r.get('ext',{}).get('planned')}
            first,second=plans['10:00'],plans['16:00']
            go(q,'pet/one')
            q.click(f'[data-act=edit-entry][data-id="{first}"]')
            q.fill('#f-date','2027-01-06')
            save(q,True)
            sync_pair(s,a,q)
            self.assertEqual(dates(a),['2027-01-05','2027-01-06'])
            a.click('[data-act=pv-tab][data-v=pass]')
            self.assertNotIn('Консультация',a.inner_text('.pv-pass'))
            a.click('[data-act=pv-tab][data-v=todo]')
            for p in (a,q):
                p.evaluate("jump('2027-01-05T17:00:00')")
                p.reload()
                p.wait_for_selector('.pv-hero')
            a.click(f'[data-act=cancel-visit][data-id="{first}"]')
            a.click('[data-act=confirm-ok]')
            sync_pair(s,a,q)
            s.online(q,'B',False)
            q.click(f'[data-act=done][data-id="{second}"]')
            q.fill('#f-cost','457,95')
            q.fill('#f-concl','Осмотрено')
            q.fill('#f-next','2027-02-05')
            save(q)
            s.drop.add('B')
            s.exchange(q,'B',True)
            self.assertNotIn('B',s.drop)
            q.reload()
            sync_pair(s,a,q)
            for p in (a,q):
                self.assertEqual(dates(p),['2027-02-05'])
                self.assertEqual(p.evaluate("""async k=>{
                    const db=JSON.parse(localStorage[k]).db;
                    const {isFact}=await import('/calendar.js');
                    const {charges}=await import('/finance-data.js');
                    return [db.records.filter(isFact).map(r=>r.sourceId),charges(db,'2027-01-05').rows.map(r=>r.cents)];
                }""",SNAP),[[second],[45795]])
                self.assertFalse(queue(p))
            self.assertFalse(s.errors,s.errors)

    def test_h511_two_credits_and_undo_return_to_previous_name_and_time(self):
        from local_browser import journal, take
        for choice in ('same','different'):
            with self.subTest(choice=choice),run() as (b,s):
                day='2026-12-29'
                d=journal(day)
                d['weights']=[]
                a,q=family_at(b,s,d,day+'T08:15:00')
                sequence=[(a,'A'),(q,'B')]
                if choice=='different':
                    sequence.reverse()
                for p,tag in sequence:
                    s.online(p,tag,False)
                    go(p,'pet/one')
                    if tag=='B':
                        p.evaluate("jump('2026-12-29T08:18:00')")
                    take(p)
                    self.assertIn('ждёт отправки',p.inner_text('.course-log summary'))
                for p,tag in sequence:
                    s.exchange(p,tag,True)
                sync_pair(s,a,q,True)
                self.assertIn('08:15',a.inner_text('.review'))
                self.assertIn('08:18',a.inner_text('.review'))
                a.click('[data-act=review-'+choice+']')
                sync_pair(s,a,q)
                for p in (a,q):
                    p.reload()
                    p.wait_for_selector('.course-log summary')
                    self.assertEqual(data(p)['records'][0]['marks'][day],1 if choice=='same' else 2)
                    if choice=='same':
                        for name in ['Участник А','Участник Б']:
                            self.assertIn(name,p.inner_text('.course-log summary'))
                a.evaluate("jump('2026-12-29T09:00:00')")
                if choice=='same':
                    take(a)
                    self.assertIn('09:00',a.inner_text('.course-log summary'))
                self.assertEqual(data(a)['records'][0]['marks'][day],2)
                a.click('[data-act=untake]')
                sync_pair(s,a,q)
                for p in (a,q):
                    self.assertEqual(data(p)['records'][0]['marks'][day],1)
                    self.assertIn('Участник А',p.inner_text('.course-log summary'))
                    self.assertIn('08:1',p.inner_text('.course-log summary'))
                    p.click('.course-log summary')
                    self.assertIn('Отмена',p.inner_text('.course-log ul'))
                self.assertFalse(s.errors,s.errors)

    def test_h511_no_invented_midnight_in_legacy(self):
        from local_browser import journal
        with run() as (b,s):
            d=journal('2026-12-28')
            d['records'][0]['marks']={'2026-12-29':1}
            p=s.visit(b,'A',d,offline=True,init=fake_time('2026-12-29T11:00:00'))
            go(p,'pet/one')
            self.assertIn('Время не указано',p.inner_text('.course-log summary'))
            self.assertNotIn('00:00',p.inner_text('.course-log'))
            self.assertFalse(s.errors,s.errors)


    def test_h506_yesterday_today_two_courses_and_accessible_names(self):
        with run() as (b,s):
            d=seed()
            d['records']=[
                dict(id='one-groom',type='groom',title='Вчерашнее дело',pet='one',date='2026-12-21',repDays=7),
                dict(id='two-groom',type='groom',title='Дело сегодня',pet='one',date='2026-12-22',repDays=7),
                dict(id='a',type='course',pet='one',title='Курс А',days=4,perDay=2,date='2026-12-28',marks={'2026-12-29':2}),
                dict(id='b',type='course',pet='one',title='Курс Б',days=4,perDay=2,date='2026-12-28',marks={})]
            d['weights']=[]
            p=s.visit(b,'A',d,offline=True,size=(320,568),init=fake_time('2026-12-29T10:00:00'))
            self.assertEqual(p.get_attribute('.pcard [data-act=done]','data-id'),'one-groom')
            self.assertIn('Ещё 1 дело',p.inner_text('.pcard'))
            go(p,'pet/one')
            self.assertEqual(p.inner_text('.pv-flag'),'1 просрочено')
            self.assertEqual(p.locator('[data-act=done]').count(),2)
            go(p)
            p.click('[data-act=snooze]')
            self.assertIn('Дело сегодня — срок сегодня',p.inner_text('.pc-next'))
            p.click('[data-act=snooze]')
            self.assertIn('Осталось 2 приёма',p.inner_text('.pcard'))
            self.assertEqual(p.get_attribute('.take','data-id'),'b')
            self.assertIn('Курс Б',p.get_attribute('.take','aria-label'))
            for _ in range(2):p.click('.take')
            self.assertEqual(p.inner_text('.take'),'Всё принято')
            self.assertTrue(p.get_attribute('.take','aria-label').startswith('Всё принято'))
            self.assertTrue(p.is_disabled('.take'))
            go(p,'pet/one')
            p.click('[data-act=untake][data-id=b]')
            go(p)
            self.assertIn('Осталось 1 приём',p.inner_text('.pcard'))
            self.assertEqual(p.get_attribute('.take','data-id'),'b')
            self.assertFalse(s.errors,s.errors)

    def test_h507_510_weight_correction_graph_and_copy(self):
        with run() as (b,s):
            d=seed()
            d['weights']=[dict(id='first',kg=7.15,date='2026-12-29',pet='one'),dict(id='scale',kg=7.15,date='2026-12-30',pet='one')]
            a,q=family_at(b,s,d,'2026-12-30T11:00:00')
            hist(a)
            a.click('[data-act=pv-filter][data-v=weight]')
            a.click('[data-act=edit-entry][data-id=scale]')
            a.fill('#f-kg','7,25')
            save(a)
            sync_pair(s,a,q)
            for p,tag in [(a,'A'),(q,'B')]:
                p.reload()
                s.exchange(p,tag)
                go(p,'pet/one')
                p.click('[data-act=pv-tab][data-v=pass]')
                self.assertIn('+0,1 кг за 1 день',p.inner_text('.chart'))
                self.assertIn('7,25 кг',p.get_attribute('.chart svg','aria-label'))
                self.assertEqual(p.locator('.chart circle').count(),2)
                self.assertEqual([w['kg'] for w in data(p)['weights'] if w['id']=='scale'],[7.25])
            go(a,'settings')
            saved=download(a)
            self.assertEqual([w['kg'] for w in saved['weights'] if w['id']=='scale'],[7.25])
            self.assertEqual(len(saved['weights']),2)
            self.assertFalse(s.errors,s.errors)
