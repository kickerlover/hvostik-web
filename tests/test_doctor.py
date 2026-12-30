"""Содержимое PDF читаем повторно из загруженного файла, без сетевого доступа."""
import base64
import datetime
import json
import unittest

from local_browser import SNAP,run,go,data,add_weight,sync_pair
from test_archive import seed,archive,attach,fake_image,close


def date(n=0):
    return (datetime.date.today()+datetime.timedelta(days=n)).isoformat()


def journal():
    d=seed()
    d['pets'][0]['allergy']='Особенность из карточки'
    d['records'][0].update(date=date(-1),by='Подпись человека',cost=73924.7,
        concl=('Важная строка. '*72)+'Конец заключения\nАдрес\nЛИЧНАЯ СТРОКА\nПодпись: И. И.',
        meds='Назначение из записи')
    d['records']+=[
        dict(id='before',type='course',pet='one',title='Долгий курс',days=60,perDay=2,date=date(-32),marks={date():1}),
        dict(id='other',type='visit',pet='two',title='Вторая карточка',date=date(),concl='Закрыто для этого отчёта'),
        dict(id='outside',type='visit',pet='one',title='За пределами',date=date(-40))]
    d['weights']=[dict(id='weight'+str(i),pet='one',kg=5+i/100,date=date(-i//3)) for i in range(75)]
    return d


def doctor(a):
    go(a,'pet/one')
    a.click('[data-act=doctor]')
    a.wait_for_selector('#doctor-from')


def question(a,text):
    if not a.locator('details[data-questions]').evaluate('e=>e.open'):
        a.click('details[data-questions]>summary')
    a.fill('#new-question',text)
    a.click('#question-form button')


def pdf_text(a,download):
    file=base64.b64encode(download.path().read_bytes()).decode()
    return a.evaluate("""async input=>{
      const {pdfLib}=await import('/file-reader.js'),lib=await pdfLib();
      const task=lib.getDocument({data:Uint8Array.from(atob(input),c=>c.charCodeAt(0)),isEvalSupported:false});
      const doc=await task.promise;const pages=[];
      for(let i=1;i<=doc.numPages;i++){
        const pg=await doc.getPage(i),txt=(await pg.getTextContent()).items;
        pages.push({text:txt.map(t=>t.str).join(' '),
          clipped:txt.some(t=>t.transform[4]+t.width>590||t.transform[4]<0||t.transform[5]<20),
          images:(await pg.getOperatorList()).fnArray.filter(v=>v===lib.OPS.paintImageXObject).length});
      }
      await task.destroy();return pages;
    }""",arg=file)


class Doctor(unittest.TestCase):
    def test_questions_and_projection_offline(self):
        with run() as (b,s):
            a=s.visit(b,'A',journal(),offline=True,size=(320,658))
            doctor(a)
            question(a,'Вопрос А')
            question(a,'Вопрос Б')
            a.click('[data-panel=up]')
            self.assertIn('Вопрос Б',a.locator('.doctor-questions li').first.inner_text())
            a.locator('[data-question]').first.check()
            a.locator('[data-panel=drop]').last.click()
            a.click('[data-panel=range][data-v="7"]')
            for k in ['special','weight','visits']:
                a.uncheck('#section-'+k)
            a.click('[data-panel=show]')
            report=a.inner_text('.doctor-report')
            self.assertIn('Без связи',report)
            self.assertIn('Долгий курс',report)
            self.assertNotIn('Особенность',report)
            self.assertNotIn('Вопрос А',report)
            self.assertNotIn('Вопрос Б',report)
            self.assertEqual(len(data(a)['records']),4)
            self.assertFalse(a.locator('[data-panel=pdf]').count())
            a.reload()
            doctor(a)
            self.assertEqual(a.locator('[data-question]').count(),1)
            self.assertTrue(a.is_checked('[data-question]'))
            self.assertTrue(a.locator('.panel-view').evaluate('e=>e.scrollWidth<=e.clientWidth'))

    def test_pdf_text_images_and_isolation(self):
        with run() as (b,s):
            d=journal()
            fragment='Z9'*2+'Q'
            marker='-'.join([fragment]*4)
            d['records'][0]['concl']='Начало заключения\n'+marker+'\nОплата\n826035\nЗаключение: '+d['records'][0]['concl']
            d['records'][3]['ext']={'visitQuestions':['Давний вопрос']}
            a,q=s.family(b,d)
            archive(a)
            attach(a,fake_image(a))
            close(a)
            doctor(a)
            question(a,'Секретный вопрос')
            a.locator('details',has_text='Снимки для отчёта').locator('summary').click()
            a.check('[id^=report-file-]')
            a.click('[data-panel=preview]')
            a.check('#doctor-ok')
            with a.expect_download() as save:
                a.click('[data-panel=pdf]')
            s.online(a,'A',False)
            pages=pdf_text(a,save.value)
            self.assertGreaterEqual(len(pages),3)
            self.assertFalse(any(p['clipped'] for p in pages))
            self.assertTrue(all('К врачу' in p['text'] and 'Лиса' in p['text'] for p in pages))
            self.assertEqual(sum(p['images'] for p in pages),1)
            text=' '.join(p['text'] for p in pages)
            self.assertGreaterEqual(text.count('кг'),75)
            for word in ('Конец заключения','Долгий курс','Визиты','Особенность из карточки'):
                self.assertIn(word,text)
            for word in [marker,'Давний вопрос','826035','Вторая карточка','Закрыто для','73924','Подпись человека','Секретный вопрос','За пределами','ЛИЧНАЯ СТРОКА','private-file']:
                self.assertNotIn(word,text)
            self.assertNotIn('Секретный вопрос',json.dumps(s.items(),ensure_ascii=False))
            doctor(q)
            self.assertFalse(q.locator('[data-panel=preview]').count())
            self.assertEqual(q.locator('[data-question]').count(),0)

    def test_offline_owner_and_stale_preview_cannot_download(self):
        with run() as (b,s):
            a,q=s.family(b,journal())
            files=[]
            a.on('download',lambda f:files.append(f))
            doctor(a)
            a.click('[data-panel=preview]')
            a.check('#doctor-ok')
            s.online(a,'A',False)
            a.click('[data-panel=pdf]')
            a.wait_for_selector('#panel-error:not([hidden])')
            add_weight(q)
            s.exchange(q,'B')
            s.online(a,'A')
            a.click('[data-panel=pdf]')
            a.wait_for_selector('#doctor-from')
            self.assertEqual(len(files),0)
            self.assertFalse(a.locator('#doctor-ok').count())

    def test_explicit_share_and_download_are_independent_empty_period_and_cancel(self):
        with run() as (b,s):
            a,q=s.family(b,journal(),size=(320,568))
            downloads=[]
            a.on('download',lambda f:downloads.append(f))
            a.evaluate("""()=>{
              window.attempts=[];
              Object.defineProperties(navigator,{
                canShare:{value:data=>data.files?.[0]?.type==='application/pdf'},
                share:{value:async data=>{
                  const f=data.files[0];
                  window.attempts.push([Object.keys(data),f.name,f.type,await f.slice(0,5).text()]);
                  throw new DOMException('Имитирована отмена','AbortError');
                }}
              });
            }""")
            doctor(a)
            for k in ['special','weight','questions','courses']:
                a.uncheck('#section-'+k)
            a.fill('#doctor-from',date(-330))
            a.fill('#doctor-to',date(-320))
            a.click('[data-panel=preview]')
            self.assertIn('нет данных',a.inner_text('#panel-error'))
            a.click('[data-panel=range][data-v="30"]')
            a.check('#section-courses')
            a.click('[data-panel=preview]')
            self.assertEqual(a.locator('.doctor-report section').count(),2)
            self.assertIn('Долгий курс',a.inner_text('.doctor-report'))
            a.click('[data-panel=adjust]')
            self.assertFalse(a.evaluate('window.attempts'))
            self.assertFalse(downloads)
            a.click('[data-panel=preview]')
            a.click('[data-panel=share-pdf]',timeout=1800)
            self.assertFalse(a.evaluate('window.attempts'))
            self.assertFalse(downloads)
            a.check('#doctor-ok')
            a.click('[data-panel=share-pdf]')
            a.wait_for_function('window.attempts.length===1')
            self.assertFalse(downloads)
            self.assertIn('отмен',a.inner_text('#panel-status'))
            self.assertEqual(a.evaluate('window.attempts[0]'),[['files'],'hvostik-doctor-'+date()+'.pdf','application/pdf','%PDF-'])
            a.uncheck('#doctor-ok')
            a.check('#doctor-ok')
            with a.expect_download():
                a.click('[data-panel=pdf]')
            self.assertEqual(len(downloads),1)
            s.online(a,'A',False)
            a.click('[data-panel=share-pdf]')
            a.wait_for_selector('#panel-error:not([hidden])')
            self.assertEqual(a.evaluate('window.attempts.length'),1)
            self.assertFalse(s.errors,s.errors)

    def test_removed_in_other_tab_excludes_selected_photo_from_report(self):
        with run() as (b,s):
            a=s.visit(b,'A',journal(),offline=True)
            archive(a)
            attach(a,fake_image(a))
            close(a)
            doctor(a)
            a.locator('details',has_text='Снимки для отчёта').locator('summary').click()
            a.check('[id^=report-file-]')
            a.click('[data-panel=preview]')
            a.check('#doctor-ok')
            a.wait_for_selector('.report-figure img')
            other=a.context.new_page()
            other.add_init_script("Object.defineProperty(navigator,'onLine',{value:false,configurable:true})")
            other.set_default_timeout(5000)
            go(other)
            archive(other)
            other.locator('[data-panel=open]').first.click()
            other.click('[data-panel=drop]')
            other.click('[data-panel=delete]')
            other.wait_for_selector('#archive-list')
            a.wait_for_selector('#doctor-from',timeout=2000)
            self.assertEqual(a.locator('#doctor-ok,.report-figure,[id^=report-file-]').count(),0)
            a.click('[data-panel=preview]')
            self.assertFalse(a.is_checked('#doctor-ok'))
            self.assertFalse(a.locator('.report-figure').count())
            self.assertFalse(s.errors,s.errors)

    def test_owner_explicitly_moves_question_retains_private_one_after_transfer(self):
        with run() as (b,s):
            a,q=s.family(b,journal())
            def prepare(message):
                doctor(a)
                question(a,message)
                a.locator('details > summary',has_text='Перенести вопрос в общую запись').first.click()
                a.locator('[id^=question-link-]').first.select_option('visit')
            prepare('Обсудить динамику')
            self.assertNotIn('Обсудить динамику',str(s.items()))
            a.locator('[data-panel=publish]').first.click()
            a.wait_for_selector('[data-question]',state='detached')
            close(a)
            sync_pair(s,a,q)
            self.assertEqual(next(r for r in data(q)['records'] if r['id']=='visit')['ext']['visitQuestions'],['Обсудить динамику'])
            go(a,'family')
            a.click('[data-persist=family-rights] summary')
            a.click('[data-act=transfer]')
            a.click('[data-act=confirm-ok]')
            a.wait_for_selector('#sheet .sheet',state='detached')
            prepare('Остаться на исходном телефоне')
            s.exchange(q,'B')
            go(q,'family')
            q.click('[data-act=accept-owner]')
            q.click('[data-act=confirm-ok]')
            q.wait_for_selector('#sheet .key')
            a.locator('[data-panel=publish]').first.click()
            a.wait_for_function("key=>JSON.parse(localStorage[key]).meta.family.role==='family'",arg=SNAP,timeout=3200)
            self.assertFalse(a.locator('[data-panel=publish]').count())
            self.assertIn('Остаться на исходном телефоне',a.inner_text('.doctor-questions'))
            self.assertNotIn('Остаться на исходном телефоне',str(data(a)))
            self.assertNotIn('Остаться на исходном телефоне',str(s.items()))
            self.assertFalse(s.errors,s.errors)


    def test_month_only_selected_sections_and_after_removing_question_elsewhere(self):
        with run() as (b,s):
            d=journal()
            for item in d['pets']:item['name']='Одинаковая кличка'
            for i,(pet,day) in enumerate([('one',-29),('one',0),('one',-30),('two',0)]):
                d['records'].append(dict(type='observation',id='n'+str(i),pet=pet,date=date(day),title='Наблюдение',
                    note='Запись под номером '+str(i),ext={'observed':'08:15'}))
            p=s.visit(b,'A',d,offline=True,size=(320,568))
            doctor(p)
            p.click('[data-panel=range][data-v="30"]')
            for k in ['special','weight','visits','questions']: p.uncheck('#section-'+k)
            p.check('#section-observations')
            p.click('[data-panel=show]')
            view=p.inner_text('.doctor-report')
            self.assertEqual(p.locator('.doctor-report section').count(),2)
            self.assertIn('Долгий курс',view)
            for i in [0,1]: self.assertIn('Запись под номером '+str(i),view)
            for i in [2,3]: self.assertNotIn('Запись под номером '+str(i),view)
            self.assertNotIn('Особенность из карточки',view)
            self.assertNotIn('Вторая карточка',view)
            p.click('[data-panel=adjust]')
            question(p,'Личный черновик')
            p.check('#section-questions')
            p.click('[data-panel=show]')
            self.assertIn('Личный черновик',p.inner_text('.doctor-report'))
            other=p.context.new_page()
            other.add_init_script("Object.defineProperty(navigator,'onLine',{value:false,configurable:true})")
            other.set_default_timeout(5000)
            go(other)
            other.wait_for_selector('#main > *')
            doctor(other)
            other.click('[data-panel=drop]')
            p.wait_for_selector('#doctor-from')
            self.assertNotIn('Личный черновик',p.inner_text('.panel-view'))
            self.assertEqual(len(data(p)['records']),8)
            self.assertFalse(s.errors,s.errors)
