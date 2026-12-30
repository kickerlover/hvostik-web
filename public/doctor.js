import {localKey,readLocal,writeLocal} from './drafts.js';
import {iso,isIso,parseIso,addDays,isFact,newestFirst} from './calendar.js';
import {esc,field,checked,select,option,dateLabel,button} from './panel.js';
import {doctorView,doctorSections} from './doctor-data.js';
import {makePdf} from './pdf-writer.js';
import {listFiles,getFile} from './file-store.js';
import {picture,drawCrop,canvasBlob} from './file-reader.js';

const dateField=(from,to)=>`<div class="field-row">${field('doctor-from','С',from,'date')}${field('doctor-to','По',to,'date')}</div>`;
function content(view) {
  return `<article class="doctor-report"><header><b>${esc(view.name)}</b><p>${esc(view.period)} · ${esc(view.date)}</p>
    ${view.notes.map(note=>`<p class="small">${esc(note)}</p>`).join('')}</header>
    ${view.sections.map(s=>`<section class="stack"><div><h4 class="title">${esc(s.title)}</h4><span class="small">Данные на ${esc(s.asOf)}</span></div>
        ${s.rows.map(r=>`<p class="para pre">${esc(r)}</p>`).join('')}</section>`).join('')}</article>`;
}
const shareSupported=file=>{
  try {
    return typeof navigator.share==='function' && typeof navigator.canShare==='function' &&
      navigator.canShare({files:[file || new File(['%PDF-'],'report.pdf',{type:'application/pdf'})]});
  } catch {return false;}
};
const shareable=p=>p.owner() && (!p.meta()||p.meta().family?.role==='owner');
const incomplete=p=>!!(p.waiting() || p.meta()?.more || p.db().repairs?.length || p.meta()?.restoring || p.meta()?.missing?.length);
export async function showDoctor(p) {
  const {scope,pet}=p;
  const name=()=>p.db().pets.find(x=>x.id===pet)?.name;
  const key=localKey(scope,'questions',pet);
  const questionsOnDevice=()=>{
    const list=readLocal(key,[]);
    return Array.isArray(list)?list.filter(q=>q&&typeof q.id==='string'&&typeof q.text==='string'):[];
  };
  const state={from:iso(addDays(parseIso(p.today()),-29)),to:p.today(),
    sections:['weight','special','visits','courses','questions'],
    questions:questionsOnDevice(),
    photos:[],includeQuestions:[],pdf:false};
  let revision,shown,files=[],questionText='',snapshot,pictures=[];
  try {files=(await listFiles(scope,pet)).filter(r=>r.type==='jpeg');} catch{}
  const capture=()=>{
    if (!p.el('doctor-from')) return;
    state.from=p.val('doctor-from');state.to=p.val('doctor-to');
    state.sections=Object.keys(doctorSections).filter(k=>p.el('section-'+k).checked);
    state.photos=files.filter(r=>p.el('report-file-'+r.id)?.checked);
    state.includeQuestions=state.questions.filter(q=>!q.done&&p.el('include-'+q.id)?.checked).map(q=>q.id);
    questionText=p.val('new-question');
  };
  const saveQuestions=list=>{
    if (!writeLocal(key,list)) {p.error('Не удалось сохранить вопросы. Проверьте свободное место.');return false;}
    state.questions=list;return true;
  };
  let allowed=shareable(p);
  const setup=(keep=false)=>{
    if (!p.active()) return;
    p.revoke();pictures=[];shown=null;
    const visits=p.db().records.filter(r=>r.pet===pet&&r.type==='visit'&&!r.ext?.cancelled).sort(newestFirst);
    const canShare=allowed=shareable(p);
    const questions=state.questions.map((q,i)=>`<li class="stack">
      ${checked('question-'+q.id,q.text,q.done,`data-question="${esc(q.id)}"`)}
      <div class="inline-tools">
        ${i?button('up','Выше',q.id,'link'):''}${i+1<state.questions.length?button('down','Ниже',q.id,'link'):''}
        ${button('drop','Удалить',q.id,'link')}
      </div>
      ${!q.done&&canShare?checked('include-'+q.id,'Включить в PDF',state.includeQuestions.includes(q.id)):''}
      ${canShare&&visits.length?`<details><summary>Перенести вопрос в общую запись</summary>
      <p class="para small">Вопрос станет виден семье и войдёт в копию журнала. Для переноса нужна связь с семейным журналом. После подтверждения вопрос исчезнет из личного списка.</p>
      ${select('question-link-'+q.id,'Визит',option('','Выберите визит','')+visits.map(v=>option(v.id,dateLabel(v.date)+' · '+v.title,'')).join(''))}
      ${button('publish','Перенести в выбранный визит',q.id,'link')}</details>`:''}
      </li>`).join('');
    p.show('К врачу',`<strong>${esc(name())}</strong>
      ${dateField(state.from,state.to)}
      <div class="inline-tools">${button('range','За 7 дней','7','link')}${button('range','За 30 дней','30','link')}${button('range','За 90 дней','90','link')}</div>
      <fieldset class="field"><legend>Что показать</legend>
        ${Object.entries(doctorSections).map(([id,label])=>checked('section-'+id,label,state.sections.includes(id))).join('')}
      </fieldset>
      <details class="file-adjust" data-questions ${state.questions.length||keep?'open':''}><summary>Вопросы врачу · ${state.questions.filter(q=>!q.done).length}</summary>
       <p class="small">Только на этом устройстве. Отметьте обсуждённые вопросы, чтобы убрать их из показа.</p>
       <ol class="doctor-questions">${questions}</ol>
       <form id="question-form" class="stack">${field('new-question','Новый вопрос',questionText,'text','maxlength="300" autocomplete="off"')}
        <button type="submit" class="btn-light outline">Добавить вопрос</button>
       </form>
      </details>
      ${canShare&&files.length?`<details class="file-adjust"><summary>Снимки для отчёта · ${state.photos.length}</summary>
        <p class="small">Войдут только отмеченные кадры. Проверьте видимые надписи на каждом снимке.</p>
        ${files.map(r=>checked('report-file-'+r.id,r.category+' · '+dateLabel(r.date),state.photos.some(x=>x.id===r.id))).join('')}</details>`:''}
      <button class="btn-dark" data-panel="show">Показать врачу</button>
      ${canShare?button('preview','Проверить перед PDF'):'<p class="small">Скачать PDF может владелец после проверки доступа.</p>'}`,keep);
  };
  p.onJournal=()=>{
    if (allowed===shareable(p)) return;
    capture();
    state.photos=[];state.includeQuestions=[];
    setup(true);
    p.say('Права изменились. Проверьте доступные действия.');
  };
  // Соседняя вкладка может убрать выбранный снимок или личный вопрос
  // после предварительного просмотра. Сбросить и сам кадр, и согласие.
  p.onFileRemoved=id=>{
    if (!files.some(f=>f.id===id)) return;
    capture();
    files=files.filter(f=>f.id!==id);
    const selected=state.photos.some(f=>f.id===id);
    state.photos=state.photos.filter(f=>f.id!==id);
    if (!selected&&!p.el('doctor-from')) return;
    setup(true);
    p.say('Снимок удалён с устройства. Проверьте оставшийся состав.');
  };
  window.addEventListener('storage',e=>{
    if (e.key!==key || !p.active()) return;
    capture();
    state.questions=questionsOnDevice();
    state.includeQuestions=[];
    setup(true);
    p.say('Вопросы изменены в другой вкладке. Проверьте список.');
  },{signal:p.signal});
  const view=()=>doctorView(p.db(),pet,state,p.today(),{received:p.meta()?.lastReceived,partial:incomplete(p),offline:!navigator.onLine});
  const ready=async()=>{
    capture();
    if (!isIso(state.from)||!isIso(state.to)||state.from>state.to) {p.error('Проверьте начало и конец периода.','doctor-from');return false;}
    if (!state.sections.length&&(!state.pdf||!state.photos.length)) {p.error('Выберите хотя бы один раздел.');return false;}
    revision=p.meta()?.cursor;shown=view();pictures=[];
    if (!shown?.sections.length&&(!state.pdf||!state.photos.length)) {p.error('В выбранном периоде нет данных. Измените период или разделы.');return false;}
    snapshot=JSON.stringify(shown.sections);
    if (!state.pdf) return true;
    const version=p.version;
    for(const r of state.photos) {
      const file=await getFile(scope,pet,r.id);
      if (!p.active(version)) return false;
      if (!file) {p.error('Снимок удалён. Снимите его отметку.');return false;}
      const image=await picture(file);
      try {
        const canvas=drawCrop(image,document.createElement('canvas'),{},1600);
        const blob=await canvasBlob(canvas);
        if (!p.active(version)) return false;
        pictures.push({blob,width:canvas.width,height:canvas.height,caption:r.category+' · '+dateLabel(r.date),id:r.id});
      } finally {image.close?.();}
    }
    return true;
  };
  const preview=async pdf=>{
    state.pdf=pdf;
    p.revoke();
    if (!await ready() || !p.active()) return;
    if (pdf&&!shareable(p)) return setup();
    p.show(pdf?'Проверить отчёт':'Показ врачу',`${content(shown)}
      ${pictures.map(m=>`<figure class="report-figure"><img src="${p.url(m.blob)}" alt="${esc(m.caption)}"><figcaption>${esc(m.caption)}</figcaption></figure>`).join('')}
      ${pdf?`<p class="small">Цены, подписи участников и исходные файлы исключены. Проверьте текст и снимки вручную. Скачанная копия останется доступна после отзыва прав.</p>
        ${checked('doctor-ok','Проверил текст, снимки и личные данные')}
        ${button('pdf','Скачать PDF','','btn-dark')}
        ${shareSupported()?button('share-pdf','Поделиться PDF через меню телефона'):''}`:''}
      ${button('adjust','Изменить выбор')}`);
  };
  const authorized=async version=>{
    const current=()=>p.active(version) && shareable(p) && p.meta()?.cursor===revision &&
      JSON.stringify(view()?.sections)===snapshot && (!p.meta()||(!incomplete(p)&&navigator.onLine));
    if (current()) {
      try {
        for(const m of pictures) if (!await getFile(scope,pet,m.id)) throw new Error('removed');
        const result=p.meta()?await p.api('POST','/api/report-check',{revision,pet}):{allowed:true,revision,pet};
        if (result.allowed && result.revision===revision && result.pet===pet && current()) return true;
      } catch (e) {
        if (p.active(version) && ['owner_required','stale_report'].includes(e.code)) await p.sync();
      }
    }
    if (p.active(version)) {
      if (p.meta()&&(!navigator.onLine||incomplete(p))) {
        p.say('');
        p.error('Для PDF дождитесь обмена и проверки прав. Пока доступен просмотр на устройстве.');
      } else {
        setup();
        p.error('Состав или доступ могли измениться. Проверьте актуальные записи и заново подтвердите просмотр.');
      }
    }
    return false;
  };
  let generating=false;
  p.action=async (action,id)=>{
    if (action==='show'||action==='preview') {await preview(action==='preview');return;}
    if (action==='adjust') {setup();return;}
    if (action==='pdf'||action==='share-pdf') {
      if (generating) return;
      const checked=()=>p.el('doctor-ok')?.checked;
      if (!checked()) return p.error('Сначала подтвердите проверку.','doctor-ok');
      const version=p.version;
      generating=true;
      p.el('panel-error').hidden=true;
      try {
        p.say('Проверяем права и готовим PDF на устройстве…');
        if (!await authorized(version)) return;
        let file;
        try {file=await makePdf(shown,pictures);}
        catch {
          if (p.active(version)) {
            p.say('');
            p.error('Не удалось собрать PDF. Выбор сохранён, повторите после проверки свободного места.');
          }
          return;
        }
        if (!await authorized(version)) return;
        if (!checked()) return p.say('Подтверждение снято. Повторите проверку перед выгрузкой.');
        const filename='hvostik-doctor-'+p.today()+'.pdf';
        if (action==='share-pdf') {
          const pdf=new File([file],filename,{type:'application/pdf'});
          if (!shareSupported(pdf)) return p.say('Меню недоступно. Можно скачать PDF на устройство.');
          try {
            await navigator.share({files:[pdf]});
            if (p.active(version)) p.say('Меню передачи закрыто. Проверьте результат в выбранном приложении.');
          } catch (error) {
            if (p.active(version)) p.say(error.name==='AbortError'?'Передача отменена.':'Не удалось открыть меню. Можно скачать PDF и открыть его на устройстве.');
          }
          return;
        }
        const link=document.createElement('a');
        link.href=p.url(file);
        link.download=filename;
        link.click();
        p.say('Файл подготовлен для скачивания. Отправки не было.');
      } finally {generating=false;}
      return;
    }
    capture();
    if (action==='range') {
      state.from=iso(addDays(parseIso(p.today()),1-Number(id)));state.to=p.today();setup(true);return;
    }
    const next=structuredClone(state.questions),i=next.findIndex(q=>q.id===id);
    if (i<0) return;
    if (action==='drop') next.splice(i,1);
    else if (action==='up'||action==='down') {
      const j=i+(action==='up'?-1:1);
      if (!next[j]) return;
      [next[i],next[j]]=[next[j],next[i]];
    } else if (action==='publish') {
      if (!shareable(p)) return p.error('Передать вопрос может владелец.');
      const link=p.val('question-link-'+id);
      const base=p.db().records.find(r=>r.id===link&&r.pet===pet&&r.type==='visit');
      if (!base) return p.error('Выберите доступный визит.','question-link-'+id);
      const version=p.version, revision=p.meta()?.cursor, text=next[i].text;
      if (p.meta()) {
        if (!navigator.onLine || incomplete(p)) return p.error('Дождитесь обмена. Вопрос пока только на устройстве.');
        try {
          const check=await p.api('POST','/api/report-check',{revision,pet});
          if (!p.active(version)) return;
          if (!check.allowed || check.revision!==revision || check.pet!==pet ||
              p.meta()?.cursor!==revision || !shareable(p)) throw new Error('changed');
        } catch {
          await p.sync();
          if (p.active(version)) p.error('Проверьте доступ и обновите список визитов. Вопрос остался в личном списке.');
          return;
        }
      }
      if (!questionsOnDevice().some(q=>q.id===id&&q.text===text))
        return p.error('Вопрос изменился на устройстве. Проверьте список.');
      if (!base.ext?.visitQuestions?.includes(text)) {
        const row=structuredClone(base);
        row.ext ||= {};
        (row.ext.visitQuestions||=[]).push(text);
        if (!p.commit([{base,row}])) return p.error('Не удалось сохранить вопрос в визите. Он остался в личном списке.');
        if (p.meta()) {
          await p.sync();
          if (!p.active(version)) return;
          const received=p.db().records.find(r=>r.id===link&&r.pet===pet)?.ext?.visitQuestions;
          if (p.meta()?.pending?.['record:'+link] || !received?.includes(text)) {
            p.error('Вопрос в очереди. До подтверждения оставили его и в личном списке. Проверьте визит после обмена.');
            return;
          }
        }
      }
      next.splice(i,1);
    } else return;
    if (saveQuestions(next)) setup(true);
  };
  p.change=el=>{
    if (!el.dataset.question) return;
    capture();
    if (saveQuestions(state.questions.map(q=>q.id===el.dataset.question?{...q,done:el.checked}:q))) setup(true);
  };
  p.submit=()=>{
    capture();
    if (!questionText) return p.error('Напишите вопрос для врача.','new-question');
    const next=[...state.questions,{id:p.uid(),text:questionText,done:false}];
    if (saveQuestions(next)) {questionText='';setup(true);p.el('new-question').focus();}
  };
  setup();
}
