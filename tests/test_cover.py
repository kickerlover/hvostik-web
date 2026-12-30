import unittest
from local_browser import run,go,data,sync_pair
from test_archive import seed,fake_image

def edit(p):
    go(p,'pet/one/edit')
    p.wait_for_selector('#pet-form')
    p.click('#appearance summary')
    p.wait_for_selector('#cover-pair .demo-cover')

def submit(p):
    p.click('#pet-form [type=submit]')
    p.wait_for_selector('#pet-form',state='detached')

class Cover(unittest.TestCase):
    def test_letter_frame_original_unchanged_after_sync(self):
        with run() as (b,s):
            d=seed()
            a,q=s.family(b,d,size=(320,612))
            edit(a)
            a.set_input_files('#photo-file',fake_image(a))
            a.wait_for_selector('#crop-view')
            self.assertEqual(a.locator('.crop-preview canvas').count(),2)
            a.click('[data-crop=rotate]')
            a.click('[data-crop=reset]')
            a.locator('#crop-zoom').press('ArrowRight')
            a.click('[data-act=crop-ok]')
            self.assertFalse(data(a)['pets'][0].get('photo'))
            a.select_option('#cover-mode','frame')
            a.locator('[name=cover-zoom]').press('End')
            self.assertIn('scale(2.2)',a.locator('#cover-pair .cover').first.get_attribute('style'))
            self.assertTrue(a.evaluate('document.documentElement.scrollWidth<=innerWidth'))
            submit(a)
            sync_pair(s,a,q)
            go(q,'pet/one')
            self.assertIn('scale(2.2)',q.locator('.pv-hero .cover').get_attribute('style'))
            photo=data(q)['pets'][0]['photo']
            self.assertTrue(photo.startswith('data:image/jpeg;base64,'))
            self.assertEqual(q.evaluate("async s=>{const i=new Image();i.src=s;await i.decode();return [i.width,i.height]}",photo),[800,800])
            edit(q)
            q.select_option('#cover-mode','letter')
            for n in range(5):
                q.locator('input[name=color]').nth(n).check(force=True)
                self.assertEqual(q.locator('#cover-pair .cover.empty').count(),2)
            submit(q)
            sync_pair(s,a,q)
            go(a,'pet/one')
            self.assertTrue(a.locator('.pv-hero .cover.empty').is_visible())
            edit(a)
            a.click('[data-act=reset-cover]')
            submit(a)
            sync_pair(s,a,q)
            pet=data(q)['pets'][0]
            self.assertEqual(pet['photo'],photo)
            self.assertFalse(pet.get('ext',{}).get('cover'))
            self.assertEqual(len(data(q)['records']),1)
            self.assertFalse(s.errors,s.errors)


    def test_choose_cover_after_two_offline_edits(self):
        for reverse in [False,True]:
            with self.subTest(reverse=reverse),run() as (b,s):
                d=seed()
                d['pets'][0]['color']=4
                a,q=s.family(b,d,size=(320,612))
                devices=[(a,'A'),(q,'B')]
                for i,(p,tag) in enumerate(devices):
                    s.online(p,tag,False)
                    edit(p)
                    p.select_option('#cover-mode','letter')
                    p.locator('input[name=color]').nth(i).check(force=True)
                    submit(p)
                if reverse: devices.reverse()
                for p,tag in devices:
                    s.exchange(p,tag,True)
                p=devices[-1][0]
                go(p,'family')
                p.wait_for_selector('[data-act=review-local]')
                self.assertEqual(p.locator('.review-cover').count(),2)
                self.assertIn('Персиковый',p.inner_text('.review'))
                self.assertIn('Голубой',p.inner_text('.review'))
                self.assertNotIn('Цвет — нет',p.inner_text('.review'))
                p.click('[data-act=review-local]' if reverse else '[data-act=review-remote]')
                sync_pair(s,a,q)
                a.reload()
                q.reload()
                sync_pair(s,a,q)
                for page,_ in devices:
                    pet=next(t for t in data(page)['pets'] if t['id']=='one')
                    self.assertEqual(pet['color'],0)
                    self.assertEqual(pet['ext']['cover']['mode'],'letter')
                self.assertFalse(s.errors,s.errors)
