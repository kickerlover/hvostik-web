"""Only generated, in-memory images and documents, on intercepted origins."""
import base64
import datetime
import json
import unittest
from local_browser import SNAP,run,journal,go,data,queue,sync_pair


def seed():
    state=journal(datetime.date.today().isoformat())
    state['pets'].append({'id':'two','name':'Лиса','kind':'cat'})
    state['records']=[dict(id='visit',pet='one',type='visit',title='Тестовый приём',
                            date='2026-03-16',note='Короткая заметка',cost=73)]
    state['weights']=[]
    return state


def fake_image(p,fmt='png'):
    encoded=p.evaluate("""fmt=>{const c=document.createElement('canvas');c.width=600;c.height=460;
        const x=c.getContext('2d');x.fillStyle='#cee8a3';x.fillRect(0,0,c.width,c.height);
        x.fillStyle='#1f3d2f';x.fillRect(90,60,130,220);x.font='22px sans-serif';x.fillText('Образец',230,110);
        return c.toDataURL('image/'+fmt).split(',')[1]}""",fmt)
    return dict(name='private-file.'+fmt,mimeType='image/'+fmt,buffer=base64.b64decode(encoded))


def pdf(p,pages=2):
    tab=p.context.new_page()
    tab.set_content('<meta charset="utf-8">'+'<section style="break-after:page">Только локальный документ</section>'*pages)
    body=tab.pdf()
    tab.close()
    return dict(name='private-file.pdf',mimeType='application/pdf',buffer=body)


def archive(p,pet='one'):
    go(p,'pet/'+pet)
    p.click('[data-act=pv-tab][data-v=pass]')
    p.click('[data-act=archive]')
    p.wait_for_selector('#archive-list',state='attached')


def attach(p,file,link='visit',date='2026-03-20',category='Снимок'):
    p.click('[data-panel=add]')
    p.select_option('#file-type',category)
    p.select_option('#file-link',link)
    p.fill('#file-date',date)
    p.set_input_files('#archive-file',file)
    p.wait_for_selector('#file-confirm')
    p.check('#file-confirm')
    p.click('#file-form button[type=submit]')
    p.wait_for_selector('[data-panel=drop]')
    p.click('[data-panel=list]')
    p.wait_for_selector('#archive-list',state='attached')


def close(p):
    p.click('#sheet button[data-act=sheet-cancel]')
    p.wait_for_selector('#sheet .sheet',state='detached')


class Archive(unittest.TestCase):
    def test_pictures_and_comparison_on_same_pet(self):
        with run() as (b,s):
            a=s.visit(b,'A',seed(),offline=True,size=(320,568))
            archive(a)
            for i,typ in enumerate(['png','jpeg','png']):
                attach(a,fake_image(a,typ),date=f'2026-03-2{i}')
            a.reload()
            archive(a)
            self.assertEqual(a.locator('.file-row').count(),3)
            for i in [0,1]:
                a.locator('[data-compare]').nth(i).check()
            a.click('[data-panel=compare]')
            a.wait_for_selector('#crop-1')
            self.assertEqual(a.input_value('#photo-date-0'),'2026-03-22')
            for size in [(320,568),(844,390)]:
                a.set_viewport_size(dict(width=size[0],height=size[1]))
                self.assertTrue(a.locator('.panel-view').evaluate('e=>e.scrollWidth<=e.clientWidth'))
            a.fill('#photo-date-0','2026-03-23')
            a.click('[data-panel=swap]')
            self.assertEqual(a.input_value('#photo-date-1'),'2026-03-23')
            a.click('[data-panel=reset-both]')
            self.assertEqual(a.input_value('#photo-date-1'),'2026-03-22')
            close(a)
            a.click('[data-act=pv-tab][data-v=hist]')
            a.fill('#history-q','приём')
            a.click('[data-act=history-mode][data-v=photo]')
            a.wait_for_function("document.querySelectorAll('.file-thumb').length===3")
            self.assertEqual(a.locator('.history-entry').count(),1)
            a.locator('.file-thumb').first.click()
            a.click('[data-panel=drop]')
            a.click('[data-panel=delete]')
            a.wait_for_selector('.file-row')
            self.assertEqual(a.locator('.file-row').count(),2)
            close(a)
            self.assertEqual(a.input_value('#history-q'),'приём')
            self.assertEqual(len(data(a)['records']),1)
            self.assertEqual(data(a)['records'][0]['cost'],73)
            archive(a,'two')
            self.assertEqual(a.locator('.file-row').count(),0)

    def test_pdf_and_text_never_in_sync_or_backup(self):
        with run() as (b,s):
            a,q=s.family(b,seed())
            archive(a)
            original=pdf(a)
            await_count=len(queue(a))
            attach(a,original)
            a.click('[data-panel=text]')
            a.fill('#file-text','Локальная строка 708')
            a.check('#file-confirm')
            a.click('#file-form button[type=submit]')
            a.wait_for_selector('[data-panel=drop]')
            close(a)
            self.assertEqual(len(queue(a)),await_count)
            sync_pair(s,a,q)
            archive(q)
            self.assertFalse(q.locator('.file-row').count())
            self.assertNotIn('private-file',json.dumps(s.items(),ensure_ascii=False))
            self.assertNotIn('Локальная строка',json.dumps(s.items(),ensure_ascii=False))
            go(a,'settings')
            with a.expect_download() as save:
                a.click('[data-act=export]')
            copied=save.value.path().read_text('utf-8')
            for name in ['private-file','Локальная строка','application/pdf','Только локальный документ']:
                self.assertNotIn(name,copied)
            s.online(a,'A',False)
            a.reload()
            archive(a)
            a.locator('.file-row',has_text='PDF').click()
            a.wait_for_selector('.page-preview img')
            self.assertEqual(a.locator('.page-preview img').count(),2)

    def test_revoke_closes_document_and_purges_index_body_thumb(self):
        for interrupt in [False, True]:
            with self.subTest(interrupt=interrupt), run() as (b,s):
                a,q=s.family(b,seed())
                archive(q)
                attach(q,fake_image(q))
                q.click('.file-row')
                q.wait_for_selector('[data-panel=drop]')
                counts="""() => new Promise((ok,fail)=>{
                  const request=indexedDB.open('hvostik-files-v1');
                  request.onsuccess=()=>{
                    const db=request.result;
                    const tx=db.transaction(['index','body','thumb'],'readonly');
                    const rows=['index','body','thumb'].map(name=>tx.objectStore(name).count());
                    tx.oncomplete=()=>{db.close();ok(rows.map(x=>x.result));};
                    tx.onabort=fail;
                  };
                })"""
                self.assertEqual(q.evaluate(counts),[1,1,1])
                s.online(q,'B',False)
                if interrupt:
                    q.evaluate("""()=>{const del=IDBCursor.prototype.delete;
                        IDBCursor.prototype.delete=function(){
                          IDBCursor.prototype.delete=del;
                          throw new DOMException('test','AbortError');
                        };}""")
                go(a,'family')
                a.click('[data-act=kick]')
                a.click('[data-act=confirm-ok]')
                a.wait_for_selector('[data-act=kick]', state='detached')
                s.online(q,'B')
                q.wait_for_function('k=>!JSON.parse(localStorage[k]).meta',arg=SNAP)
                q.wait_for_selector('#sheet .sheet',state='detached')
                self.assertFalse(q.locator('.page-preview img').count())
                if interrupt:
                    q.wait_for_function("() => document.querySelector('#toast').innerText.includes('архив')",timeout=3000)
                    self.assertEqual(q.evaluate(counts),[1,1,1])
                    q.reload()
                q.wait_for_function("async () => (await (" + counts + ")()).every(x=>x===0)")
                self.assertEqual(q.evaluate(counts),[0,0,0])
                self.assertFalse(s.errors,s.errors)

    def test_limits_and_rollback(self):
        with run() as (b,s):
            a=s.visit(b,'A',seed(),offline=True)
            archive(a)
            a.click('[data-panel=add]')
            for content in [b'%PDF-1.6\ninvalid\n%%EOF',b'not an image',b'x'*10000001]:
                a.set_input_files('#archive-file',dict(name='x.pdf',mimeType='application/pdf',buffer=content))
                a.wait_for_selector('#panel-error:not([hidden])')
                self.assertFalse(a.locator('#file-confirm').count())
            a.set_input_files('#archive-file',pdf(a,21))
            a.wait_for_function("document.getElementById('panel-error').innerText.includes('20')")
            a.set_input_files('#archive-file',fake_image(a))
            a.wait_for_selector('#file-confirm')
            a.check('#file-confirm')
            a.evaluate("""()=>{const add=IDBObjectStore.prototype.add;
              IDBObjectStore.prototype.add=function(...args){
                if (this.name==='body'){IDBObjectStore.prototype.add=add;throw new DOMException('test','QuotaExceededError');}
                return add.call(this,...args);
              }}""")
            a.click('#file-form button[type=submit]')
            a.wait_for_selector('#panel-error:not([hidden])')
            self.assertEqual(a.evaluate("async()=> (await (await import('/file-store.js')).listFiles('solo')).length"),0)
            a.click('#file-form button[type=submit]')
            a.wait_for_selector('[data-panel=drop]')
            self.assertEqual(a.evaluate("async()=> (await (await import('/file-store.js')).listFiles('solo')).length"),1)

    def test_return_to_photo_25_keeps_month_and_position_on_mode_switch(self):
        d=seed()
        for i in range(32):
            date=(datetime.date(2026,3,14)-datetime.timedelta(days=2*i)).isoformat()
            d['records'].append(dict(id='row-'+str(i),pet='one',type='visit',title='Тестовый приём '+str(i),date=date))
        with run() as (b,s):
            a=s.visit(b,'A',d,offline=True,size=(390,844))
            archive(a)
            for record in ['visit','row-23']:
                attach(a,fake_image(a),link=record)
            close(a)
            a.click('[data-act=pv-tab][data-v=hist]')
            a.fill('#history-q','Тестовый')
            a.click('[data-act=history-mode][data-v=photo]')
            a.click('[data-act=pv-more]')
            item=a.locator('.history-entry').nth(24)
            self.assertEqual(item.get_attribute('data-entry'),'row-23')
            item.locator('.file-thumb').click()
            a.wait_for_selector('[data-panel=drop]')
            close(a)
            top=lambda: item.bounding_box()['y']
            before=top()
            self.assertTrue(-100<before<690,before)
            for m in ['list','photo']:
                a.click('[data-act=history-mode][data-v='+m+']')
                if m=='photo':
                    item.locator('.file-thumb').wait_for()
                self.assertEqual(a.input_value('#history-q'),'Тестовый')
                self.assertEqual(item.get_attribute('data-entry'),'row-23')
                self.assertAlmostEqual(top(),before,delta=4)
            self.assertEqual(len(data(a)['records']),33)


    def test_removed_in_other_tab_clears_comparison_album_and_thumbnails(self):
        from test_album import album
        with run() as (b,s):
            a=s.visit(b,'A',seed(),offline=True,size=(320,568))
            archive(a)
            for i in [1,2,3]:
                attach(a,fake_image(a),date=f'2026-03-1{i}')
            a.locator('[data-compare]').first.check()
            a.locator('[data-compare]').nth(1).check()
            a.click('[data-panel=compare]')
            a.wait_for_selector('#crop-1')
            def tab():
                q=a.context.new_page()
                q.set_default_timeout(4500)
                q.add_init_script("Object.defineProperty(navigator,'onLine',{value:false,configurable:true})")
                q.on('pageerror',lambda e:s.errors.append(str(e)))
                go(q)
                return q
            other=tab()
            album(other)
            for item in other.locator('.album-photo').all(): item.check()
            other.click('#album-choose [type=submit]')
            other.locator('.album-panel input').first.fill('Подпись сохранённой страницы')
            history=tab()
            go(history,'pet/one')
            history.click('[data-act=pv-tab][data-v=hist]')
            history.click('[data-act=history-mode][data-v=photo]')
            history.wait_for_function("document.querySelectorAll('.file-thumb').length===3")
            q=tab()
            archive(q)
            q.locator('[data-panel=open]').first.click()
            q.click('[data-panel=drop]')
            q.click('[data-panel=delete]')
            q.wait_for_selector('#archive-list')
            a.wait_for_selector('#archive-list')
            self.assertFalse(a.locator('#crop-1').count())
            self.assertEqual(a.locator('.file-row').count(),2)
            history.wait_for_function("document.querySelectorAll('.file-thumb').length===2")
            other.wait_for_function("document.querySelectorAll('.album-panel').length===2")
            self.assertEqual(other.locator('.album-panel input').first.input_value(),'Подпись сохранённой страницы')
            self.assertTrue(data(q)['records'])
            self.assertFalse(s.errors,s.errors)


    def test_twenty_page_boundary_text_and_metadata_removed(self):
        with run() as (b,s):
            a=s.visit(b,'A',seed(),offline=True)
            archive(a)
            a.click('[data-panel=add]')
            file=pdf(a,20)
            # Допускаемые комментарии в PDF не меняют указатели первой части файла.
            header,tail=file['buffer'].rsplit(b'%%EOF',1)
            extra=10000000-len(file['buffer'])
            file['buffer']=header+b'%'+b'x'*(extra-2)+b'\n%%EOF'+tail
            self.assertEqual(len(file['buffer']),10000000)
            a.set_input_files('#archive-file',file)
            a.wait_for_selector('#file-confirm',timeout=20000)
            self.assertEqual(a.locator('.page-preview figure').count(),20)
            a.click('[data-panel=text-only]')
            self.assertEqual(a.input_value('#file-text').count('локальный документ'),20)
            a.click('[data-panel=list]')
            self.assertFalse(a.locator('.file-row').count())
            image=fake_image(a,'jpeg')
            payload=b'Exif\x00\x00SYNTHETIC_GPS_MARKER'
            image['buffer']=image['buffer'][:2]+b'\xff\xe1'+(len(payload)+2).to_bytes(2,'big')+payload+image['buffer'][2:]
            attach(a,image)
            result=a.evaluate("""async()=>{
              const {listFiles,getFile}=await import('/file-store.js');
              const rows=await listFiles('solo');
              const blobs=await Promise.all([false,true].map(small=>getFile('solo','one',rows[0].id,small)));
              const text=await Promise.all(blobs.map(b=>b.text()));
              return [rows.length,blobs.every(b=>b.type==='image/jpeg'),text.some(s=>s.includes('SYNTHETIC_GPS_MARKER'))];
            }""")
            self.assertEqual(result,[1,True,False])
            self.assertFalse(s.errors,s.errors)


    def test_two_passport_pages_plus_linked_test_report(self):
        with run() as (b,s):
            a,q=s.family(b,seed(),size=(320,568))
            archive(a)
            for i,typ in enumerate(['jpeg','png']):
                attach(a,fake_image(a,typ),date=f'2026-03-2{i}',category='Паспорт')
            attach(a,pdf(a),date='2026-03-22',category='Результат анализа')
            self.assertEqual(len(queue(a)),0)
            sync_pair(s,a,q)
            archive(q)
            self.assertEqual(q.locator('.file-row').count(),0)
            s.online(a,'A',False)
            a.reload()
            archive(a)
            self.assertEqual(a.locator('.file-row',has_text='Паспорт').count(),2)
            a.locator('.file-row',has_text='Результат анализа').click()
            a.wait_for_selector('.page-preview img')
            self.assertEqual(a.locator('.page-preview img').count(),2)
            a.click('[data-panel=linked]')
            a.wait_for_selector('[data-entry=visit]')
            self.assertIn('Тестовый приём',a.inner_text('[data-entry=visit]'))
            self.assertEqual(len(data(a)['records']),1)
            self.assertFalse(s.errors,s.errors)
