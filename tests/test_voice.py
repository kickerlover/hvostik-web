import unittest
from local_browser import run,go,data
from test_care import command,submit
from test_archive import seed
from test_edit_events import offset

phrase='Сегодня взвесил Рекса, двенадцать килограммов четыреста граммов'
fake="""window.started=0;window.stopped=0;
window.SpeechRecognition=class {
  static async available(opts){if(!opts.processLocally||opts.langs[0]!=='ru-RU') throw Error();return 'available';}
  get processLocally(){return this.l}
  set processLocally(v){this.l=v}
  start(){if(!this.l) throw Error();window.started++;window.mic=this}
  abort(){window.stopped++}
  stop(){this.onresult({results:[Object.assign([{transcript:'Сегодня взвесил Рекса 12,4 кг'}],{isFinal:true})]});this.onend();}
};"""

def enter(p):
    p.click('.fab')
    p.click('[data-act=phrase]')
    p.wait_for_selector('#phrase')

class Voice(unittest.TestCase):
    def test_phrase_ambiguous_names_and_confirm_once(self):
        with run() as (b,s):
            d=seed()
            for r in d['pets']: r['name']='Рекс'
            p=s.visit(b,'A',d,offline=True,size=(320,568))
            enter(p)
            p.fill('#phrase',phrase)
            submit(p)
            self.assertEqual(p.input_value('#voice-pet'),'')
            self.assertEqual(p.input_value('#voice-date'),offset())
            self.assertEqual(p.input_value('#voice-kg'),'12,4')
            self.assertEqual(len(data(p)['weights']),0)
            p.select_option('#voice-pet','two')
            p.eval_on_selector('#voice-review','f=>{f.requestSubmit();f.requestSubmit()}')
            p.wait_for_selector('#voice-review',state='detached')
            self.assertEqual([(r['pet'],r['kg']) for r in data(p)['weights']],[('two',12.4)])
            self.assertFalse(s.errors,s.errors)

    def test_local_mode_or_no_microphone_and_late_results_after_cancel(self):
        with run() as (b,s):
            d=seed()
            d['pets'][0]['name']='Рекс'
            p=s.visit(b,'A',d,offline=True,init=fake)
            enter(p)
            self.assertEqual(p.evaluate('window.started'),0)
            command(p,'listen')
            command(p,'cancel')
            p.evaluate('window.mic.stop()')
            self.assertEqual(p.evaluate('window.stopped'),1)
            self.assertFalse(p.locator('#voice-review').count())
            self.assertFalse(data(p)['weights'])
            enter(p)
            command(p,'listen')
            command(p,'stop')
            self.assertEqual(p.input_value('#voice-kg'),'12,4')
            self.assertEqual(p.input_value('#voice-pet'),'one')
            self.assertFalse(data(p)['weights'])
            command(p,'cancel')
            p.evaluate("window.SpeechRecognition.available=async()=>'downloadable'")
            enter(p)
            command(p,'listen')
            self.assertIn('вручную',p.inner_text('.panel-view'))
            self.assertEqual(p.evaluate('window.started'),2)
            self.assertFalse(s.errors,s.errors)


    def test_late_speech_after_revocation_and_denial(self):
        from local_browser import SNAP
        with run() as (b,s):
            d=seed()
            d['pets'][0]['name']='Рекс'
            a,q=s.family(b,d)
            q.evaluate('()=>{'+fake+'}')
            go(q)
            enter(q)
            command(q,'listen')
            q.evaluate("window.mic.onerror({error:'not-allowed'})")
            self.assertTrue(q.is_visible('#phrase'))
            self.assertIn('вручную',q.inner_text('.panel-view'))
            command(q,'listen')
            go(a,'family')
            a.click('[data-persist=family-rights] summary')
            a.click('[data-act=remove-participant]')
            a.click('[data-act=confirm-ok]')
            a.wait_for_selector('[data-act=kick]',state='detached')
            s.online(q,'B')
            q.wait_for_function('k=>!JSON.parse(localStorage[k])?.meta',arg=SNAP)
            q.evaluate('window.mic.stop()')
            self.assertEqual(q.evaluate('window.stopped'),2)
            self.assertFalse(q.locator('#voice-review,#phrase').count())
            self.assertFalse(data(q)['weights'])
            self.assertFalse(data(q)['pets'])
            self.assertFalse(s.errors,s.errors)

    def test_pending_language_check_when_backgrounded(self):
        with run() as (b,s):
            p=s.visit(b,'A',seed(),offline=True,init=fake)
            p.evaluate("()=>{window.SpeechRecognition.available=()=>new Promise(resolve=>{window.finishCheck=resolve;setTimeout(()=>resolve('unavailable'),2000)})}")
            enter(p)
            p.fill('#phrase','Оставить ручной ввод')
            command(p,'listen')
            p.evaluate("Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'));window.finishCheck('available')")
            p.evaluate("delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))")
            self.assertTrue(p.is_visible('#phrase'))
            self.assertEqual(p.input_value('#phrase'),'Оставить ручной ввод')
            self.assertEqual(p.evaluate('window.started'),0)
            self.assertFalse(s.errors,s.errors)
