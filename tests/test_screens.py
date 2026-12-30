"""R10, H5-04. CSS pixels in Chromium. No OS keyboard or screen reader is simulated."""
import os
from pathlib import Path
import unittest
from local_browser import run,go,data,sync_pair,add_weight
from test_edit_events import seed,offset

SIZES=[(320,568),(375,812),(390,664),(390,844),(430,932),(720,900)]
SCALE=r"""()=>{for (const sheet of document.styleSheets){
      if(!sheet.href?.endsWith('/styles.css')) continue;
      function scale(container){
        for(const rule of container.cssRules) {
          if(rule.cssRules)scale(rule);
          if(!rule.style || !rule.style.fontSize || /inherit|var\(/.test(rule.style.fontSize))continue;
          if (/px|clamp/.test(rule.style.fontSize))rule.style.fontSize='calc(2 * '+rule.style.fontSize+')';
        }
      }
      scale(sheet);
    }
    const root = getComputedStyle(document.documentElement);
    const sizes=Array.from(root).filter(x=>x.startsWith('--fs-')).map(k=>[k,root.getPropertyValue(k)]);
    for (const [k,v] of sizes)document.documentElement.style.setProperty(k,'calc(2 * '+v+')');
}"""

def same():
    d=seed()
    d['weights']=[]
    d['records']=[]
    d['pets']=[]
    for i,ident in enumerate(('one','two','three')):
        d['pets'].append(dict(id=ident,name='Тоша' if i<2 else 'Кекс',color=i,kind='cat' if i else 'dog'))
        d['records'].append(dict(id='r'+str(i),pet=ident,type='groom',title='Когти',date=offset(-7-i),repDays=7))
    return d

def capture(p,name):
    if os.environ.get('HV_TEST_SHOTS'):
        p.screenshot(path=str(Path(os.environ['HV_TEST_SHOTS'])/(name+'.png')),animations='disabled')

class Screens(unittest.TestCase):
    def no_spill(self,p):
        overflow=p.evaluate("""()=>[...document.querySelectorAll('button,.pc-sub,a,input,select,.field,.seg,.line,.row-btns,summary,h1,.card,.pc-actions,.chip,.label,.title,.pv-meta,.pc-name,.pc-next,.pc-days,.big')].filter(e=>e.clientWidth&&!e.closest('[inert]') &&
           (e.scrollWidth-e.clientWidth>3||(!e.closest('.spend-bars')&&
              (e.getBoundingClientRect().right>innerWidth+3||e.getBoundingClientRect().left < -3))))
           .map(e=>[e.id||e.dataset.act||e.className,e.textContent.trim().slice(0,12),e.clientWidth,e.scrollWidth]).slice(0,10)""")
        self.assertEqual(overflow,[],str(p.viewport_size)+' '+p.url)
        self.assertTrue(p.evaluate("document.documentElement.scrollWidth <= innerWidth"))

    def buttons(self,p):
        small=p.evaluate("""()=>[...document.querySelectorAll('.nav .tab,.fab,button,[role=button],a.round')]
            .filter(e=>!e.closest('[inert]')&&e.offsetWidth&&(e.offsetWidth<44||e.offsetHeight<44))
            .map(e=>[e.id||e.dataset.act||e.textContent.trim().slice(0,12),e.offsetWidth,e.offsetHeight]).slice(0,10)""")
        self.assertFalse(small,(p.viewport_size,small))

    def test_sizes_both_orientations_dialog_focus_and_card(self):
        with run() as (b,s):
            p=s.visit(b,'A',seed=same(),offline=True)
            p.emulate_media(reduced_motion='reduce')
            for size in SIZES:
                for w,h in (size,size[::-1]):
                    with self.subTest(w=w,h=h):
                        p.set_viewport_size(dict(width=w,height=h))
                        p.evaluate('window.scrollTo(0,0)')
                        self.no_spill(p)
                        self.buttons(p)
                        self.assertEqual(p.locator('.pcard').count(),3)
                        if (w,h)==(390,844):
                            self.assertLessEqual(p.locator('.pcard').last.bounding_box()['y']+
                                p.locator('.pcard').last.bounding_box()['height'],p.locator('.nav').bounding_box()['y'])
                        last=p.locator('.pcard [data-act=done]').last
                        self.assertIn('Кекс',last.get_attribute('aria-label'))
                        self.assertIn('Когти',last.get_attribute('aria-label'))
                        last.evaluate("e=>e.scrollIntoView({block:'center'})")
                        self.assertTrue(last.evaluate("""e=>{
                           const card=e.closest('.pcard'),badge=card.querySelector('.pc-days');
                           const a=card.getBoundingClientRect(),b=card.querySelector('.cover').getBoundingClientRect();
                           return card.scrollTop===0 && card.scrollLeft===0 && b.bottom>=a.bottom-1 &&
                             (!badge||badge.getBoundingClientRect().top>=a.top);
                        }"""),'Scrolling the page must not move the photo or badge inside its card')
                        self.assertTrue(last.evaluate("""e=>{const r=e.getBoundingClientRect();
                          return r.top>=0 && r.bottom<=innerHeight && [0.2,0.5,0.8].every(x=>
                          [4,r.height-4].every(y=>e.contains(document.elementFromPoint(r.left+x*r.width,r.top+y))))}"""))
                        p.evaluate("window.scrollTo(0,0)")
                        p.focus('.fab')
                        p.keyboard.press('Enter')
                        p.wait_for_selector('#add-form')
                        self.no_spill(p)
                        self.buttons(p)
                        self.assertTrue(p.evaluate("document.querySelector('.shell').inert"))
                        for key in ['Shift+Tab','Tab','Tab','Shift+Tab']:
                            p.keyboard.press(key)
                            self.assertTrue(p.evaluate("document.activeElement.closest('.sheet')!==null"))
                        p.keyboard.press('Escape')
                        p.wait_for_selector('.sheet',state='detached')
                        self.assertTrue(p.evaluate("document.activeElement.matches('.fab')"))
            self.assertFalse(s.errors)

    def test_three_button_points_each_apply_once(self):
        with run() as (b,s):
            for i,fraction in enumerate((0.2,0.5,0.8)):
                p=s.visit(b,str(i),same(),offline=True,size=(390,844))
                el=p.locator('.pcard [data-act=done]').nth(1)
                r=el.bounding_box()
                el.click(position={'x':r['width']*fraction,'y':r['height']/2})
                self.assertEqual([x.get('pet') for x in data(p)['records'] if x.get('sourceId')],['two'])
                p.context.close()

    def test_text_200_and_back_to_card(self):
        with run() as (b,s):
            p=s.visit(b,'A',offline=True,size=(320,568))
            p.emulate_media(reduced_motion='reduce')
            p.click('[data-act=demo]')
            p.wait_for_selector('.pcard')
            p.evaluate(SCALE)
            self.no_spill(p)
            p.click('.fab')
            self.no_spill(p)
            self.assertTrue(p.evaluate("""()=>document.querySelector('.phrase-entry').getBoundingClientRect().bottom
                <=document.querySelector('.who').getBoundingClientRect().top"""))
            p.keyboard.press('Escape')
            p.locator('.pc-name').last.click()
            p.wait_for_selector('.pv-hero')
            for tab in ['todo','year','pass','hist']:
                p.click('.pv-tabs [data-v='+tab+']')
                self.no_spill(p)
            capture(p,'history-large')
            p.click('.pv-hero-top a[href="#/"]')
            p.wait_for_selector('.pcard')
            self.assertTrue(p.locator('.pc-name').last.evaluate("e=>document.activeElement===e&&e.getBoundingClientRect().top>=0&&e.getBoundingClientRect().top<innerHeight-90"))
            go(p,'settings')
            self.no_spill(p)
            capture(p,'settings-large')
            self.assertFalse(s.errors)

    def test_caret_viewport_on_reload_from_family_and_keyboard_height(self):
        with run() as (b,s):
            a,q=s.family(b,same(),size=(320,568))
            a.emulate_media(reduced_motion='reduce')
            go(a,'pet/one')
            a.click('.pv-tabs [data-v=hist]')
            a.fill('#history-q','Когти')
            y=a.evaluate("""()=>{const el=document.querySelector('#history-q');el.scrollIntoView({block:'center'});el.setSelectionRange(1,4);return scrollY}""")
            add_weight(q,'7,15')
            sync_pair(s,a,q)
            self.assertEqual(a.evaluate('[document.activeElement.id,document.activeElement.selectionStart,document.activeElement.selectionEnd]'),['history-q',1,4])
            self.assertEqual(a.get_attribute('.pv-tabs [data-v=hist]','aria-pressed'),'true')
            self.assertLess(abs(a.evaluate('scrollY')-y),3)
            add_weight(a,'200',False)
            a.set_viewport_size(dict(width=320,height=306))
            a.click('#add-form [type=submit]')
            a.wait_for_selector('#f-kg-error')
            self.assertTrue(a.evaluate("""()=>['f-kg','f-kg-error'].every(id=>{
               const r=document.getElementById(id).getBoundingClientRect();
               return r.top>0 && r.bottom<innerHeight;
            })"""))
            capture(a,'keyboard-height')
            a.set_viewport_size(dict(width=568,height=320))
            self.assertEqual(a.input_value('#f-kg'),'200')
            self.no_spill(a)
            self.assertFalse(s.errors)


    def test_calendar_and_sheets_controls_size_and_select_indicator(self):
        from test_archive import close
        from test_finance import report
        with run() as (b,s):
            p=s.visit(b,'A',size=(390,844),offline=True)
            p.click('[data-act=demo]')
            p.wait_for_selector('.pcard')
            p.evaluate('document.fonts.ready')
            p.emulate_media(reduced_motion='reduce')
            pet=p.locator('.pc-name').first.get_attribute('href').split('/')[-1]
            def check(target):
                for w in [320,375,390,430]:
                    with self.subTest(w=w,target=target):
                        p.set_viewport_size(dict(width=w,height=568))
                        sizes=p.locator(target).evaluate("""el=>[...el.querySelectorAll('button,summary,select')].filter(e=>
                            e.offsetWidth>0&&(e.offsetWidth<44||e.offsetHeight<44)).map(e=>[e.dataset.act||e.textContent.slice(0,12),e.offsetWidth,e.offsetHeight]).slice(0,5)""")
                        self.assertEqual(sizes,[])
                        self.no_spill(p)
                        # The horizontal chart has its own scrollport. Each bar must be reachable in full.
                        visible=p.locator(target).evaluate("""root=>[...root.querySelectorAll('.spend-month')].every(e=>{
                            const group=e.parentElement;e.scrollIntoView({block:'center',inline:'center'});
                            const r=e.getBoundingClientRect(),g=group.getBoundingClientRect();
                            return r.left>=g.left-1&&r.right<=g.right+1&&g.left>=0&&g.right<=innerWidth&&
                              [r.left+2,r.right-2].every(x=>e.contains(document.elementFromPoint(x,r.top+r.height/2)));
                        })""")
                        self.assertTrue(visible)
                        if target=='.month-calendar':
                            self.assertEqual(p.is_visible('.month-grid'),w>=375)
                            self.assertTrue(p.locator('.month-picker').evaluate("""e=>{
                                const r=document.createRange();r.selectNodeContents(e.firstChild);
                                return r.getClientRects().length===1;
                            }"""))
            go(p,'pet/'+pet)
            p.click('[data-act=pv-tab][data-v=year]')
            p.click('[data-act=calendar-mode][data-v=month]')
            p.wait_for_selector('#calendar-picker')
            check('.month-calendar')
            p.click('[data-act=doctor]')
            p.wait_for_selector('#doctor-from')
            check('.panel-view')
            close(p)
            report(p)
            check('.panel-view')
            self.assertTrue(p.locator('#period-unit').evaluate("""e=>{
                const style=getComputedStyle(e);
                return style.appearance!=='none'||style.backgroundImage!=='none';
            }"""))
            self.assertFalse(s.errors)

    def test_calendar_and_date_ranges_at_double_text_size(self):
        from test_archive import close
        from test_finance import report
        with run() as (b,s):
            p=s.visit(b,'A',size=(390,844),offline=True)
            p.click('[data-act=demo]')
            p.wait_for_selector('.pcard')
            p.evaluate('document.fonts.ready')
            p.emulate_media(reduced_motion='reduce')
            p.evaluate(SCALE)
            pet=p.locator('.pc-name').first.get_attribute('href').split('/')[-1]
            go(p,'pet/'+pet)
            p.click('[data-act=pv-tab][data-v=hist]')
            p.click('#history-dates summary')
            def dates():
                for w in [320,375,390,430]:
                    with self.subTest(w=w):
                        p.set_viewport_size(dict(width=w,height=568))
                        sizes=p.evaluate("""()=>[...document.querySelectorAll('.field-row input[type=date]')].filter(e=>
                            !e.closest('[inert]')&&e.offsetWidth).map(e=>[e.id,e.offsetWidth])""")
                        self.assertEqual(len(sizes),2)
                        self.assertTrue(all(size>=252 for _,size in sizes),sizes)
                        self.no_spill(p)
            dates()
            p.click('[data-act=pv-tab][data-v=year]')
            p.click('[data-act=calendar-mode][data-v=month]')
            p.wait_for_selector('#calendar-picker')
            self.assertFalse(p.is_visible('.month-grid'))
            self.assertTrue(p.is_visible('.month-list summary'))
            p.click('[data-act=doctor]')
            p.wait_for_selector('#doctor-from')
            dates()
            close(p)
            report(p)
            for w in [320,390]:
                p.set_viewport_size(dict(width=w,height=568))
                self.assertTrue(p.locator('.panel-title h3').evaluate("""e=>{
                    const r=document.createRange();r.selectNodeContents(e);
                    return r.getClientRects().length===1;
                }"""))
                self.no_spill(p)
            self.assertFalse(s.errors)

    def test_stats_keep_words_and_figures_readable(self):
        with run() as (b,s):
            p=s.visit(b,'A',size=(320,568),offline=True)
            p.click('[data-act=demo]')
            p.wait_for_selector('.pcard')
            p.evaluate('document.fonts.ready')
            p.emulate_media(reduced_motion='reduce')
            pet=p.locator('.pc-name').first.get_attribute('href').split('/')[-1]
            for factor in [1,2]:
                if factor==2:
                    p.evaluate(SCALE)
                for page,block in [('settings','.big-stats'),('pet/'+pet,'.pv-sums')]:
                    go(p,page)
                    if page!='settings':
                        p.click('.pv-tabs [data-v=year]')
                    p.wait_for_selector(block)
                    for w in [320,375,390,430]:
                        with self.subTest(w=w,page=page,factor=factor):
                            p.set_viewport_size(dict(width=w,height=568))
                            self.no_spill(p)
                            broken=p.locator(block).evaluate(r"""el=>[...el.querySelectorAll('.small,.num')].flatMap(e=>{
                               const node=e.firstChild;
                               return [...node.textContent.matchAll(/\S+/gu)].filter(m=>{
                                 const r=document.createRange(); r.setStart(node,m.index);r.setEnd(node,m.index+m[0].length);
                                 return r.getClientRects().length>1;
                               }).map(m=>m[0]);
                            })""")
                            self.assertFalse(broken)
                    p.set_viewport_size(dict(width=320,height=568))
                    p.locator(block).evaluate("e=>e.scrollIntoView({block:'center'})")
                    capture(p,'numbers-'+block[1:]+'-'+str(factor))
            self.assertFalse(s.errors)

    def test_white_photo_and_five_colors_contrast(self):
        import base64
        sample=same()
        sample['pets']=[dict(id='p'+str(i),kind='dog',color=i%5,name='Тоша') for i in range(7)]
        sample['records']=[dict(id='k'+str(i),pet='p'+str(i),date=offset(-7),type='groom',
            repDays=7,title='Когти') for i in range(7)]
        with run() as (b,s):
            p=s.visit(b,'A',sample,size=(390,844),offline=True)
            p.emulate_media(reduced_motion='reduce')
            p.evaluate("""()=>{
              const covers=document.querySelectorAll('.pcard .cover');
              for(const [index,color] of [[0,'white'],[6,'black']]) {
                const x=covers[index];
                x.replaceChildren();x.className='cover';x.style.background=color;
              }
            }""")
            capture(p,'white-cover')
            self.assertEqual(p.locator('.pcard .cover.empty').count(),5)
            self.assertEqual(p.evaluate("new Set([...document.querySelectorAll('.pcard .cover.empty')].map(e=>getComputedStyle(e).backgroundColor)).size"),5)
            regions=p.evaluate("""()=>[...document.querySelectorAll('.pc-name,.pc-next,.pc-sub:not([hidden])')].flatMap(element=>{
               const r=document.createRange();r.selectNodeContents(element);
               return [...r.getClientRects()].map(rect=>[element.className,rect.x,rect.y+scrollY,rect.right,rect.bottom+scrollY])
            })""")
            self.assertGreaterEqual(len(regions),21)
            p.add_style_tag(content='.nav{visibility:hidden}.pc-name,.pc-next,.pc-sub {color:transparent!important;text-shadow:none!important;}')
            png=base64.b64encode(p.screenshot(full_page=True,animations='disabled')).decode()
            ratios=p.evaluate("""async([image,regions])=>{
              const img=new Image();img.src='data:image/png;base64,'+image;await img.decode();
              const cvs=document.createElement('canvas');
              cvs.width=img.width;cvs.height=img.height;
              const ctx=cvs.getContext('2d');ctx.drawImage(img,0,0);
              const pixels=ctx.getImageData(0,0,img.width,img.height).data;
              const srgb=v=>v/255<=0.04045?v/3294.6:Math.pow((v/255+0.055)/1.055,2.4);
              const out={};
              for (const [cls,x0,y0,x1,y1] of regions) {
                 out[cls]??=21;
                 for (let x=Math.ceil(x0);x<Math.floor(x1);x++)for (let y=Math.ceil(y0);y<Math.floor(y1);y++) {
                   const i=(y*img.width+x)*4;
                   const lum=.2126*srgb(pixels[i])+.7152*srgb(pixels[i+1])+.0722*srgb(pixels[i+2]);
                   out[cls]=Math.min(out[cls],1.05/(lum+.05));
                 }
              }
              return out;
            }""",[png,regions])
            for cls,ratio in ratios.items():
                self.assertGreaterEqual(ratio,3 if cls=='pc-name' else 4.5,(cls,ratio))
            if os.environ.get('HV_TEST_SHOTS'):
                print('minimum contrast',ratios)
