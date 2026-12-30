// Чистый локальный прогон. Не переносим node_modules, .dev.vars, .wrangler,
// журналы запуска и данные пользователя. Временная копия остаётся для сверки.
import {spawnSync} from 'node:child_process';
import {cpSync, lstatSync, mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename,join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
if(!process.env.npm_execpath) throw new Error('Выполните npm run test:clean из папки проекта.');
const work=mkdtempSync(join(tmpdir(),'hvostik-check-'));
console.log('Чистая копия',work);
const skip=/^(?:\.|__pycache__$|node_modules$|build$|xcuserdata$)|\.(?:log|pyc|p12|pfx|mobileprovision|db|sqlite|bak)$/i;
for (const name of ['package.json','package-lock.json','wrangler.toml','public','src','scripts',
                   'migrations','tests','Прототипы','README.md','CONTEXT.md','DESIGN.md','PRODUCT.md']) {
  cpSync(join(root,name),join(work,name),{
    recursive:true,errorOnExist:true,force:false,
    filter:file=>!skip.test(basename(file))&&!lstatSync(file).isSymbolicLink()
  });
}
function run(args) {
  const cmd=spawnSync(process.execPath,[process.env.npm_execpath,...args],{
    cwd:work,stdio:'inherit',windowsHide:true,
    env:{...process.env,npm_config_offline:'true',npm_config_update_notifier:'false',npm_config_audit:'false',npm_config_fund:'false'}
  });
  if(cmd.error)throw cmd.error;
  if(cmd.status!==0)process.exit(cmd.status??1);
}
run(['ci','--offline','--ignore-scripts','--omit=dev']);
run(['run','test:all']);
