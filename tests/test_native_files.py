"""Static packaging checks only. These never imply successful native builds or delivery."""
import plistlib
import re
import unittest
from pathlib import Path
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[1] / 'Прототипы'

class NativeFiles(unittest.TestCase):
    def test_widgetkit_target_references_resources_and_private_group(self):
        ios = ROOT / 'iPhone'
        read = lambda name: plistlib.loads((ios / name).read_bytes())
        app = read('App.plist')
        widget = read('Widget.plist')
        group = read('Trial.entitlements')['com.apple.security.application-groups']
        self.assertIn(group[0], (ios/'Shared.swift').read_text('utf-8'))
        self.assertEqual(app['CFBundleURLTypes'][0]['CFBundleURLSchemes'], ['hvostik-trial'])
        self.assertEqual(widget['NSExtension']['NSExtensionPointIdentifier'], 'com.apple.widgetkit-extension')
        project = (ios/'Hvostik.xcodeproj/project.pbxproj').read_text('utf-8')
        keys = re.findall(r'^\s*([0-9A-F]{24}) = \{ isa = ', project, re.M)
        self.assertEqual(len(keys), len(set(keys)))
        self.assertEqual(set(keys), set(re.findall(r'\b[0-9A-F]{24}\b', project)))
        self.assertEqual(project.count('isa = PBXNativeTarget;'), 2)
        self.assertIn('Embed App Extensions', project)
        self.assertEqual(project.count('CODE_SIGN_ENTITLEMENTS = Trial.entitlements'), 4)
        for ref in re.findall(r'lastKnownFileType = [^;]+; path = "?(.*?)"?;', project):
            self.assertTrue((ios/ref).is_file(), ref)
        source = '\n'.join(path.read_text('utf-8') for path in ios.glob('*.swift'))
        self.assertIn('UNNotificationRequest(identifier:', source)
        self.assertIn('hvostik-trial://next',source)
        self.assertNotRegex(source, r'UNUserNotificationCenter|URLSession|requestAuthorization|https?://')
        self.assertIn('value.expiry, value: nil',source)

    def test_android_resources_and_no_permission(self):
        android = ROOT / 'Android/app/src/main'
        manifest = ElementTree.parse(android/'AndroidManifest.xml').getroot()
        self.assertFalse(manifest.findall('uses-permission'))
        self.assertEqual(manifest.find('application/receiver').get(
            '{http://schemas.android.com/apk/res/android}exported'), 'false')
        defined = set()
        texts = []
        for path in android.rglob('*.xml'):
            content = path.read_text('utf-8')
            texts.append(content)
            tree = ElementTree.fromstring(content)
            if path.parent.name == 'values':
                defined.update((item.tag, item.attrib['name']) for item in tree)
            else:
                defined.add((path.parent.name, path.stem))
            defined.update(('id', item) for item in re.findall(r'@\+id/(\w+)',content))
        java = '\n'.join(path.read_text('utf-8') for path in android.rglob('*.java'))
        refs = set(re.findall(r'@(\w+)/(\w+)', '\n'.join(texts)))
        refs.update(re.findall(r'\bR\.(\w+)\.(\w+)', java))
        self.assertEqual(refs - defined,set())
        self.assertIn('PendingIntent.FLAG_IMMUTABLE',java)
        self.assertIn('AppWidgetProvider',java)
        self.assertNotRegex(java,r'\bNotificationManager|\bjava.net\.|https?://')
