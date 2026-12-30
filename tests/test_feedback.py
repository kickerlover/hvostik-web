import unittest
from local_browser import run,go,data,fail_save,resume
from test_edit_events import seed,hist

class Feedback(unittest.TestCase):
    def test_one_save_and_undo_after_tab_switch_reduced_motion(self):
        with run() as (b,s):
            p=s.visit(b,'A',seed(),offline=True)
            p.emulate_media(reduced_motion='reduce')
            p.click('[data-act=done]')
            p.wait_for_selector('#toast [data-act=undo-entry]')
            self.assertEqual(len([r for r in data(p)['records'] if r.get('sourceId')]),1)
            self.assertIn('на устройстве',p.inner_text('.save-feedback'))
            self.assertEqual(p.evaluate("document.querySelector('.pcard').getAnimations({subtree:true}).length"),0)
            hist(p)
            p.click('.history-tools [data-act=undo-entry]')
            go(p)
            self.assertTrue(p.locator('[data-act=done]').is_visible())
            self.assertFalse(s.errors,s.errors)

    def test_no_confirmation_on_storage_failure_and_retry(self):
        with run() as (b,s):
            p=s.visit(b,'A',seed(),offline=True)
            fail_save(p)
            p.click('[data-act=done]')
            p.wait_for_selector('#toast:visible')
            self.assertIn('Не удалось',p.inner_text('#toast'))
            self.assertFalse(p.is_visible('.save-feedback'))
            self.assertTrue(p.is_enabled('[data-act=done]'))
            resume(p)
            p.locator('[data-act=done]').dblclick()
            p.wait_for_selector('#toast [data-act=undo-entry]')
            self.assertEqual(len(data(p)['records']),2)
            self.assertFalse(s.errors,s.errors)
