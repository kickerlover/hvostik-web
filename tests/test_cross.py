"""R04, R05, R11. Exchange limits, delayed OCR, reminder history and selective disclosure."""
import datetime
import json
import unittest
from local_browser import OLD, SNAP, run, go, data, queue
from test_archive import seed,fake_image
from test_calendar import fake_time

day='2026-12-29'
normal='\n'.join(['Дата визита: 28.12.2026','Причина обращения: Плановый осмотр',
    'Заключение: Сведения из образца','Назначения: Запись из образца',
    'Повторный визит: 18.01.2027'])
def slow():
    return fake_time(day+'T11:00:00')+"""
    window.Tesseract={createWorker:async()=>({recognize:async()=>{
          const result=await new Promise(ok=>window.answerScan=text=>ok({data:{text}}));
          window.finished=true;
          return result;
    }})}"""
def visit(p):
    p.click('.fab')
    p.click('[data-act=sheet-type][data-v=visit]')
    p.wait_for_selector('#f-concl')

def scan(p):
    p.set_input_files('#doc-file',fake_image(p))
    p.click('[data-act=doc-ocr]')
    p.wait_for_function('!!window.answerScan')

def answer(p,text=normal):
    p.evaluate('text=>answerScan(text)',text)
    p.wait_for_function('window.finished===true')
    p.evaluate('new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)))')

def fill(p):
    typed={'concl':'Заключение вручную','meds':'Текст вручную','date':'2026-12-26','next':'2027-01-15'}
    for field in ('date','concl','meds','next'):
        p.fill('#f-'+field,typed[field])
    return typed

class ScanAndNotice(unittest.TestCase):
    def test_incomplete_ocr_after_pet_switch_close_or_manual_input(self):
        for action in ('switch','close','stay'):
            with self.subTest(action=action),run() as (b,s):
                p=s.visit(b,'A',seed(),init=slow(),size=(320,568),offline=True)
                go(p,'pet/one')
                original=data(p)
                visit(p)
                scan(p)
                if action=='close':
                    p.keyboard.press('Escape')
                    p.wait_for_selector('#add-form',state='detached')
                    visit(p)
                if action!='stay':
                    p.click('[data-act=sheet-pet][data-v=two]')
                typed=fill(p)
                answer(p)
                self.assertEqual(p.get_attribute('[data-act=sheet-pet][aria-pressed=true]','data-v'),
                    'one' if action=='stay' else 'two')
                if action!='stay':
                    self.assertNotIn('Сведения из образца',p.inner_text('#add-form'))
                    self.assertFalse(p.locator('[data-act=scan-parts]').count())
                self.assertEqual({k:p.input_value('#f-'+k) for k in typed},typed)
                self.assertEqual(data(p),original)
                self.assertFalse(s.errors,s.errors)

    def test_five_fields_with_explicit_date_choice_only(self):
        with run() as (b,s):
            p=s.visit(b,'A',seed(),init=slow(),size=(320,568),offline=True)
            go(p,'pet/one')
            original=data(p)
            visit(p)
            scan(p)
            answer(p)
            self.assertEqual([p.input_value('#f-'+k) for k in ('title','date','concl','meds','next')],
                ['Плановый осмотр','2026-12-28','Сведения из образца','Запись из образца',''])
            choice='[data-act=use-scan-date]'
            self.assertTrue(p.is_visible(choice))
            self.assertIn('18 января 2027',p.inner_text(choice))
            p.fill('#f-next','2027-01-14')
            self.assertFalse(p.is_visible(choice))
            p.fill('#f-next','')
            p.click(choice)
            self.assertEqual(p.input_value('#f-next'),'2027-01-18')
            self.assertEqual(data(p),original)
            p.click('#add-form [type=submit]')
            p.wait_for_selector('#add-form',state='detached')
            p.reload()
            p.wait_for_selector('#main .pv-hero')
            visits=[r for r in data(p)['records'] if r['title']=='Плановый осмотр']
            self.assertEqual([(r['date'],r.get('nextDate')) for r in visits],[('2026-12-28','2027-01-18')])
            self.assertFalse(s.errors)

    def test_ambiguous_dates_cannot_be_applied_or_from_previous_sheet(self):
        with run() as (b,s):
            p=s.visit(b,'A',seed(),init=slow(),size=(320,568),offline=True)
            go(p,'pet/one')
            visit(p)
            scan(p)
            answer(p,normal+'\nДата осмотра: 20.12.2026\nПовторный визит: 20.01.2027')
            self.assertFalse(p.is_visible('[data-act=use-scan-date]'))
            self.assertFalse(p.input_value('#f-next'))
            self.assertEqual(p.input_value('#f-date'),day)
            self.assertNotIn('В документе есть повторная дата',p.inner_text('#add-form'))
            p.evaluate('delete window.answerScan;delete window.finished')
            scan(p)
            answer(p)
            p.wait_for_selector('[data-act=use-scan-date]')
            p.set_input_files('#doc-file',fake_image(p))
            p.click('[data-act=doc-cancel]')
            self.assertFalse(p.is_visible('[data-act=use-scan-date]'))
            self.assertFalse(p.is_visible('[data-act=scan-parts]'))
            self.assertFalse(p.input_value('#f-next'))
            self.assertFalse(s.errors)

    def test_six_saved_signals_for_equal_names_across_rename(self):
        with run() as (b,s):
            d=seed()
            for item in d['pets']:
                item['name']='Лиса'
            p=s.visit(b,'A',d,size=(320,568))
            s.exchange(p,'A')
            s.online(p,'A',False)
            stamp=datetime.date.today()-datetime.timedelta(days=1)
            p.evaluate("""([k,date])=>{
                const state=JSON.parse(localStorage[k]);
                state.meta.pushLog=[{day:date,sentAt:Date.now(),items:[
                    ...Array.from({length:6},(_,i)=>({petId:i%2?'two':'one',pet:'Лиса',text:'Задача '+(i+1)})),
                    {pet:'Лиса',text:'Старое сообщение'}
                ]}];
                localStorage[k]=JSON.stringify(state);
            }""",[SNAP,stamp.isoformat()])
            p.reload()
            for after in [False,True]:
                if after:
                    go(p,'pet/two/edit')
                    p.fill('#pf-name','Пломбир')
                    p.click('#pet-form button[type=submit]')
                    p.wait_for_selector('#pet-form',state='detached')
                    p.reload()
                for i in range(6):
                    ident='two' if i%2 else 'one'
                    go(p,'notifications')
                    p.wait_for_selector('.nlink')
                    old=p.locator('.nrow').filter(has_text='Старое сообщение')
                    self.assertIsNone(old.get_attribute('href'))
                    link=p.locator('.nlink').filter(has_text='Задача '+str(i+1))
                    self.assertEqual(link.get_attribute('href'),'#/pet/'+ident)
                    link.click()
                    p.wait_for_url('**/#/pet/'+ident)
                    p.wait_for_selector('.pv-hero')
                    self.assertEqual(p.inner_text('h1'),'Пломбир' if after and i%2 else 'Лиса')
            self.assertFalse(s.errors,s.errors)


class Limits(unittest.TestCase):
    def test_api_change_and_photo_limits_are_atomic(self):
        with run() as (b,s):
            p=s.visit(b,'A',seed())
            s.exchange(p,'A')
            initial=len(s.items())
            result=p.evaluate("""async key=>{
              const m=JSON.parse(localStorage[key]).meta;
              const canvas=document.createElement('canvas');
              canvas.width=800;canvas.height=800;
              const photo=canvas.toDataURL('image/jpeg');
              const headers={'content-type':'application/json','x-hvostik-client':'3','x-hvostik-device':m.deviceId};
              const change=(kind,data)=>({id:data.id,base:0,ts:1234,op:'add-'+data.id,kind,data});
              const photos=Array.from({length:3},(_,i)=>change('pet',{id:'pet'+i,name:'Питомец '+i,kind:'dog',photo,ts:1234}));
              const weights=Array.from({length:201},(_,i)=>change('weight',{id:'check'+i,pet:'one',date:'2026-12-29',kg:7,ts:1234}));
              const apply=async changes=>{
                const r=await fetch('/api/sync',{headers,method:'POST',
                     body:JSON.stringify({protocol:2,since:0,changes})});
                const a=await r.json();return [r.status,a.error||a.applied?.length];
              };
              return [await apply(weights),await apply(photos),await apply(weights.slice(0,200)),await apply(photos.slice(0,2))];
            }""",SNAP)
            self.assertEqual(result,[[413,'too_many_changes'],[413,'too_many_photos'],[200,200],[200,2]])
            items=s.items()
            self.assertEqual(len(items),initial+202)
            self.assertFalse(any(item['id'] in ['check200','pet2'] for item in items))
            s.exchange(p,'A')
            self.assertEqual(len(data(p)['weights']),200)
            self.assertEqual(sum(bool(x.get('photo')) for x in data(p)['pets']),2)
            self.assertFalse(s.errors)

    def test_app_splits_two_and_three_photos_and_200_or_201_rows(self):
        with run() as (b,s):
            for amount in (2,3):
                with self.subTest(amount=amount):
                    d=seed()
                    d['pets']=[dict(id='pet'+str(i),kind='dog',name='Питомец '+str(i)) for i in range(amount)]
                    d['records']=[]
                    d['weights']=[dict(id='w'+str(i),pet='pet0',date=day,kg=7) for i in range(198)]
                    init="""
                    const c=document.createElement('canvas');c.width=800;c.height=800;
                    const photo=c.toDataURL('image/jpeg');
                    const seedKey=KEY;
                    if(!localStorage[seedKey]){
                      const seed=ROWS;
                      for(const p of seed.pets) p.photo=photo;
                      localStorage[seedKey]=JSON.stringify(seed);
                    }
                    window.sent=[];
                    const send=window.fetch;
                    window.fetch=(...args)=>{
                      if(args[0]==='/api/sync'){
                        const changes=JSON.parse(args[1].body).changes;
                        if(changes?.length) sent.push([changes.length,changes.filter(x=>x.data?.photo).length]);
                      }
                      return send(...args);
                    };"""
                    p=s.visit(b,'Q'+str(amount),offline=True,
                              init=init.replace('KEY',json.dumps(OLD)).replace('ROWS',json.dumps(d)))
                    self.assertEqual(len(data(p)['weights']),198)
                    self.assertEqual(sum(bool(x.get('photo')) for x in data(p)['pets']),amount)
                    s.exchange(p,'Q'+str(amount))
                    sent=p.evaluate('sent')
                    self.assertEqual(sum(x[0] for x in sent),198+amount)
                    self.assertEqual(sum(x[1] for x in sent),amount)
                    self.assertTrue(all(n<=100 and k<=2 for n,k in sent))
                    self.assertEqual(queue(p),[])
                    self.assertFalse(s.errors)
                    p.context.close()

    def test_partial_read_on_second_device_last_space_then_full_and_retry(self):
        from test_backup import download
        with run() as (b,s):
            d=seed()
            d['pets']=d['pets'][:1]
            d['weights']=[dict(id='gw'+str(i),pet='one',date=day,kg=7) for i in range(4997)]
            # 1 pet + 1 visit + 4997 weights. Reach 4999 via the actual batch queue.
            a=s.visit(b,'A',d,offline=True)
            a.set_default_timeout(30000)
            s.online(a,'A')
            a.wait_for_function("""k=>{const m=JSON.parse(localStorage[k]).meta;
              return m?.cursor===4999&&!m.more&&!Object.keys(m.pending||{}).length}""",arg=SNAP,timeout=60000)
            go(a,'family')
            if a.locator('#setup-form').count():
                a.fill('#setup-name','Участник А')
                a.click('#setup-form button[type=submit]')
                a.wait_for_selector('#setup-form',state='detached')
            q=s.visit(b,'B',init="""const send=window.fetch;
            window.fetch=(...args)=>{
                if(!sessionStorage.release&&args[0]==='/api/sync'&&JSON.parse(args[1].body).since>0)
                    return Promise.resolve(new Response('{}',{status:503}));
                return send(...args);
            }""")
            q.set_default_timeout(20000)
            s.join(a,q,first_page_only=True,same_participant=True)
            q.reload()
            go(q,'settings')
            self.assertEqual(len(data(q)['weights']),998)
            self.assertTrue(q.is_disabled('[data-act=export]'))
            self.assertTrue(q.is_disabled('[data-act=import]'))

            def add_pet(page,name):
                go(page,'pets/new')
                page.fill('#pf-name',name)
                page.locator('[name=kind][value=cat]').evaluate('f=>f.click()')
                page.click('#pet-form button[type=submit]')
                page.wait_for_selector('#pet-form',state='detached')

            add_pet(a,'Последнее место')
            s.exchange(a,'A')
            self.assertEqual(len(s.items()),5000)
            q.evaluate('sessionStorage.release="1"')
            q.click('[data-act=sync-now]')
            q.wait_for_selector('[data-act=export]:enabled')
            saved=download(q)
            self.assertEqual([x['name'] for x in saved['pets']].count('Последнее место'),1)
            self.assertEqual(len({x['id'] for x in saved['weights']}),4997)
            add_pet(q,'После освобождения')
            q.wait_for_selector('[data-act=review-retry]')
            self.assertIn('нет места',q.inner_text('.review'))
            self.assertEqual(len(s.items()),5000)
            self.assertEqual(len(queue(q)),1)
            go(a,'pet/one/edit')
            a.fill('#pf-name','Новая кличка')
            a.click('#pet-form button[type=submit]')
            a.wait_for_selector('#pet-form',state='detached')
            s.exchange(a,'A')
            go(a,'pet/one')
            a.click('[data-act=pv-tab][data-v=hist]')
            a.locator('[data-act=del-weight]').first.click()
            a.click('#sheet [data-act=confirm-ok]')
            s.exchange(a,'A')
            self.assertEqual(len(s.items()),4999)
            q.click('[data-act=review-retry]')
            s.exchange(q,'B')
            s.exchange(a,'A')
            self.assertEqual(len(s.items()),5000)
            for page in [a,q]:
                journal=data(page)
                self.assertEqual(len(journal['weights']),4996)
                self.assertCountEqual([x['name'] for x in journal['pets']],['Новая кличка','Последнее место','После освобождения'])
                self.assertEqual(queue(page),[])
            self.assertFalse(s.errors,s.errors)


class DocumentFlow(unittest.TestCase):
    def test_selective_export_month_and_both_signals_exclude_deferred_lines(self):
        from test_notifications import Notifications,device,enable
        from test_push_privacy import PushPrivacy
        from test_backup import download
        from test_insights import ask
        from test_care import command,submit
        from test_archive import close
        from test_doctor import doctor,pdf_text
        private=['Договор №','УЧЕБНЫЙ-825943','Адрес проживания','Улица Тестовая','Дом-семь',
                 'Телефон','8 000 000 00 00']
        text='\n'.join(['Дата визита: 07.01.2027','Причина обращения: Плановый осмотр',
                      'Заключение: Сведения из образца',*private,'Назначения: Запись из образца'])
        def redacted(payload):
            body=json.dumps(payload,ensure_ascii=False).lower()
            for word in private:
                self.assertNotIn(word.lower(),body)
        with run() as (b,s):
            fixtures=Notifications()
            fixtures.browser=b
            fixtures.worker=s
            fixtures.pages={}
            a,q=fixtures.boot()
            go(a,'pet/one')
            a.evaluate("window.Tesseract={createWorker:async()=>({recognize:async()=>({data:{text:"+json.dumps(text)+"}})})}")
            visit(a)
            a.set_input_files('#doc-file',fake_image(a))
            a.click('[data-act=doc-ocr]')
            a.wait_for_selector('#scan-excluded summary')
            self.assertEqual(a.locator('#scan-excluded li').all_text_contents(),private)
            self.assertEqual(a.input_value('#f-concl'),'Сведения из образца')
            self.assertEqual(a.input_value('#f-meds'),'Запись из образца')
            s.online(a,'A',False)
            a.click('#add-form button[type=submit]')
            a.wait_for_selector('#add-form',state='detached')
            self.assertEqual(len(queue(a)),1)
            redacted(a.evaluate("k=>localStorage[k]",SNAP))
            s.exchange(a,'A')
            s.exchange(q,'B')
            self.assertEqual(len(data(q)['records']),2)
            redacted(data(q));redacted(s.items())
            go(a,'settings')
            redacted(download(a))
            go(a)
            ask(a,'Какой последний визит у Лисы?')
            redacted(a.inner_text('.panel-view'))
            command(a,'summary')
            submit(a)
            a.wait_for_selector('#month-facts')
            redacted(a.locator('#month-facts').text_content())
            self.assertIn('Плановый осмотр',a.locator('#month-facts').text_content())
            close(a)
            doctor(a)
            a.click('[data-panel=preview]')
            a.check('#doctor-ok')
            redacted(a.locator('.panel-view').text_content())
            with a.expect_download() as save:
                a.click('[data-panel=pdf]')
            pages=pdf_text(a,save.value)
            redacted(pages)
            self.assertIn('Сведения из образца',' '.join(page['text'] for page in pages))
            if a.locator('.panel-view').count():
                close(a)
            enable(a)
            enable(q)
            go(q,'settings')
            q.select_option('#push-privacy','hide')
            PushPrivacy().saved(q,True)
            s.exchange(a,'A');s.exchange(q,'B')
            attempts=s.send(dict(cmd='tick',at='2027-01-08T10:00:00Z',responses={}))['attempts']
            self.assertEqual(len(attempts),2)
            redacted(attempts);redacted(s.send(dict(cmd='plan')))
            messages={row['device']:row['message'] for row in attempts}
            self.assertIn('Лиса',str(messages[device(a)]))
            self.assertEqual(messages[device(q)],dict(title='Напоминание',body='Подробности в приложении.',tag='hvostik-2027-01-08'))
            self.assertFalse(s.errors,s.errors)
