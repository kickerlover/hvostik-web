// Локальная однофайловая проба. Использует установленный esbuild или его путь первым параметром.
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';

const root=fileURLToPath(new URL('../',import.meta.url));
const dir=join(root,'Прототипы','Телефон');
const bin=process.argv[2]||'esbuild';
const data=path=>readFileSync(join(root,'public',path)).toString('base64');
const bundle=execFileSync(bin,[join(dir,'screen.mjs'),'--bundle','--target=es2022','--minify','--format=iife','--charset=utf8'],{encoding:'utf8',windowsHide:true});
const html=readFileSync(join(dir,'index.template.html'),'utf8')
  .replace('%%FONT%%',data('vendor/golos/Golos-Regular.ttf')).replace('%%LOGO%%',data('icon.svg'))
  .replace('%%PHOTO%%',data('demo/rex.jpg')).replace('%%BUNDLE%%',()=>bundle.replace(/<\/script/gi,'<\\/script'));
if (/%%[A-Z]+%%/.test(html)) throw new Error('В прототипе осталась метка.');
writeFileSync(join(dir,'Хвостик.html'),html);
