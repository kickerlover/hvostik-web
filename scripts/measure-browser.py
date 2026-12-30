"""Measure only a generated local journal. No writes or requests to running installations."""
import argparse
import datetime as dt
import json
from pathlib import Path
import statistics
import sys

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'tests'))
import local_browser as fixture


def dataset():
    seed=fixture.journal('2026-12-29')
    seed['weights']=[]
    seed['records']=[]
    for i in range(4000):
        date=(dt.date(2026,12,29)-dt.timedelta(days=i)).isoformat()
        seed['records'].append(dict(id='row-'+str(i),type='visit' if i%2 else 'groom',pet='one',
            date=date,title='Уход '+str(i%16) if i%2==0 else 'Осмотр',created=4100-i,ts=4100-i,
            note='Единственное совпадение' if i==3999 else 'Визит в первой половине дня. Повтор пока не назначен.'))
    return seed


def measure(browser,worker,root):
    fixture.ASSETS=root/'public'
    p=worker.visit(browser,'bench',seed=dataset(),offline=True)
    fixture.go(p,'pet/one')
    p.wait_for_selector('.pv-tabs')
    p.emulate_media(reduced_motion='reduce')
    p.evaluate("""()=>{window.timeAction=async(action,waitForPictures=false)=>{
      await new Promise(resolve=>requestAnimationFrame(resolve));
      const start=performance.now();
      action();
      document.querySelector('#main').getBoundingClientRect();
      if(waitForPictures) {
        while(document.querySelectorAll('.file-thumb img').length<8) {
          if(performance.now()-start>6000) throw new Error('Восемь миниатюр не появились');
          await new Promise(r=>requestAnimationFrame(r));
        }
        await Promise.all([...document.querySelectorAll('.file-thumb img')].map(img=>img.decode()));
      }
      await new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
      return Math.round((performance.now()-start)*10)/10;
    }}""")
    times={'history':[],'tasks':[]}
    def action(value):
        return p.evaluate("""key=>timeAction(()=>document.querySelector('[data-act=pv-tab][data-v='+key+']').click())""",value)
    for i in range(11):
        history=action('hist')
        tasks=action('todo')
        if i:
            times['history'].append(history)
            times['tasks'].append(tasks)
    action('hist')
    if p.locator('#history-q').count():
        times.update(search=[],pictures=[])
        p.evaluate("""async()=>{
          const {storeFile}=await import('/file-store.js');
          const cv=document.createElement('canvas');
          cv.width=170;cv.height=130;
          cv.getContext('2d').fillRect(5,12,50,45);
          const jpeg=await new Promise(r=>cv.toBlob(r,'image/jpeg'));
          for(let i=0;i<32;i++) await storeFile('solo',{id:'pic-'+i,pet:'one',date:'2026-12-29',
            created:Date.now(),category:'Снимок',type:'jpeg',pages:1,linked:'row-'+i},jpeg,jpeg);
        }""")
        for i in range(11):
            a=p.evaluate("""()=>timeAction(()=>{
              const q=document.querySelector('#history-q');
              q.focus();q.value='единственное совпадение';
              q.dispatchEvent(new Event('input',{bubbles:true}));
            })""")
            assert p.locator('[data-entry=row-3999]').count()==1
            p.evaluate("""()=>document.querySelector('[data-act=reset-history]').click()""")
            m=p.evaluate("""()=>timeAction(()=>document.querySelector('[data-act=history-mode][data-v=photo]').click(),true)""")
            p.evaluate("""()=>document.querySelector('[data-act=history-mode][data-v=list]').click()""")
            if i:
                times['search'].append(a)
                times['pictures'].append(m)
    assert not worker.errors,worker.errors
    assert len(fixture.data(p)['records'])==4000
    p.context.close()
    return {k:dict(ms=t,median=round(statistics.median(t),1),below300=sum(1 for n in t if n<300)) for k,t in times.items()}


if __name__=='__main__':
    args=argparse.ArgumentParser()
    args.add_argument('--baseline',type=Path)
    opt=args.parse_args()
    with fixture.run() as (b,s):
        result={'engine':b.version,'rows':4000,'runs':10}
        if opt.baseline:
            result['before']=measure(b,s,opt.baseline.resolve())
        result['candidate']=measure(b,s,ROOT)
        print(json.dumps(result,ensure_ascii=False,indent=2))
