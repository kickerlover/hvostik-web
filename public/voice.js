import {parseVoice,voiceTypes} from './language.js';
import {esc,field,button,select,option,dateLabel} from './panel.js';
import {isIso} from './calendar.js';

const notice=s=>`<p class="small">${esc(s)}</p>`;
const unsupported='Распознавание на устройстве недоступно. Запишите фразу вручную, микрофон не нужен.';
const speech=()=>window.SpeechRecognition||window.webkitSpeechRecognition;
export function openVoice(p) {
  let checking=false,recognition=null,text='',locked=false,timer;
  const end=()=>{
    checking=false;clearTimeout(timer);
    const r=recognition;
    recognition=null;
    try{r?.abort();}catch{}
  };
  p.cleanup=end;
  const interrupt=()=>{
    if(checking||recognition) {end();entry('Запись прервана, микрофон выключен.');}
  };
  document.addEventListener('visibilitychange',()=>{if(document.hidden) interrupt();},{signal:p.signal});
  window.addEventListener('pagehide',interrupt,{signal:p.signal});
  function entry(reason='') {
    const Speech=speech(),maybe=Speech&&typeof Speech.available==='function'&&'processLocally' in Speech.prototype;
    const message=reason||(!maybe?unsupported:'Микрофон включится только после проверки локального режима. Аудио не сохраняется.');
    p.show('Запись по фразе',`${notice(message)}
      ${maybe?button('listen','Начать запись'):''}
      <form class="stack" id="phrase-form">
        <div class="field"><label for="phrase">Фраза</label>
        <textarea id="phrase" rows="3" maxlength="400" placeholder="Сегодня взвесил Рекса, двенадцать килограммов четыреста граммов">${esc(text)}</textarea></div>
        <button type="submit" class="btn-dark">Разобрать фразу</button>
      </form>${button('cancel','Отмена','','link')}`);
  }
  async function listen() {
    text=p.val('phrase');
    const Speech=speech();
    const version=p.show('Проверяем микрофон',notice('Проверяем наличие русского языка на устройстве.')+button('cancel','Отмена'));
    checking=true;
    let r;
    timer=setTimeout(()=>{if(p.active(version)&&checking) {end();entry(unsupported);}},8000);
    try {
      const mode=await Speech.available({langs:['ru-RU'],processLocally:true});
      if(!p.active(version)) return;
      if(document.hidden) return interrupt();
      checking=false;clearTimeout(timer);
      if(mode!=='available') return entry(unsupported);
      r=new Speech();
      if (!('processLocally' in r)) return entry(unsupported);
      r.processLocally=true;
      if (r.processLocally!==true) return entry(unsupported);
      r.lang='ru-RU';r.continuous=false;r.interimResults=false;r.maxAlternatives=1;
      recognition=r;
      const active=()=>p.active()&&recognition===r;
      let phrase='';
      r.onresult=e=>{
        if (!active()) return;
        for (let j=e.resultIndex||0;j<e.results.length;j++) if (e.results[j].isFinal) phrase+=e.results[j][0].transcript+' ';
      };
      r.onerror=()=>{if (active()) {end();entry('Не получилось распознать речь. Введите текст вручную.');}};
      r.onend=()=>{
        if(!active()) return;
        clearTimeout(timer);recognition=null;
        if(!phrase.trim()) return entry('Не удалось разобрать фразу. Можно ввести текст вручную.');
        text=[text,phrase.trim()].filter(Boolean).join(' ').slice(0,400);
        review();
      };
      p.show('Слушаю',`<p role="status">Идёт запись. Назовите питомца, день и что сделали.</p>
        ${button('stop','Остановить','','btn-dark')}${button('cancel','Отмена')}`);
      timer=setTimeout(()=>{if(active()){end();entry('Запись прервана. Попробуйте снова или введите текст.');}},30000);
      r.start();
    } catch {if(p.active(version)||(r&&recognition===r)) {end();entry(unsupported);}}
  }
  function review() {
    const pets=p.db().pets, result=parseVoice(text,pets,p.today());
    const selectPet=select('voice-pet','Кто',option('','Выберите питомца',result.pet)+pets.map((pet,i)=>
      option(pet.id,[pet.name,pet.breed||pet.kind==='cat'&&'Кошка'||'Собака','№ '+(i+1)].filter(Boolean).join(' · '),result.pet)).join(''));
    p.show('Проверьте черновик',`<blockquote class="source-text">${esc(text)}</blockquote>
      ${result.ambiguous?notice('Подходят несколько питомцев. Уточните, кого записать.'):''}
      <form class="stack" id="voice-review" novalidate>
        ${selectPet}
        ${select('voice-type','Что записать',option('','Выберите тип',result.type)+Object.entries(voiceTypes).map(([v,l])=>option(v,l,result.type)).join(''))}
        ${field('voice-date','Дата факта',result.day,'date',`max="${p.today()}"`)}
        <div id="voice-weight" ${result.type==='weight'?'':'hidden'}>${field('voice-kg','Вес, кг',result.kg,'text','inputmode="decimal"')}</div>
        <div id="voice-record" ${result.type==='weight'?'hidden':''}>${field('voice-title','Название','','text','maxlength="80"')}</div>
        ${notice('Сохранится один факт без напоминания. Текст фразы и аудио в журнал не попадут.')}
        <button type="submit" class="btn-dark">Сохранить</button>
      </form>${button('revise','Изменить фразу')}${button('cancel','Отмена','','link')}`);
  }
  p.action=(name)=>{
    if (name==='cancel') {end();p.close();}
    if (name==='revise') entry();
    if (name==='listen') return listen();
    if (name==='stop'&&recognition) {
      try {recognition.stop();p.say('Запись остановлена');}
      catch {end();entry('Остановили запись. Попробуйте ввести текст вручную.');}
    }
  };
  p.change=el=>{
    if(el.id!=='voice-type') return;
    p.el('voice-weight').hidden=el.value!=='weight';p.el('voice-record').hidden=el.value==='weight';
  };
  p.submit=f=>{
    if (f.id==='phrase-form') {
      text=p.val('phrase');
      if(!text) return p.error('Напишите, что нужно записать.','phrase');
      review();return;
    }
    if(locked) return;
    const pet=p.val('voice-pet'),date=p.val('voice-date'),type=p.val('voice-type'),id=p.uid(),title=p.val('voice-title');
    if (!p.db().pets.some(t=>t.id===pet)) return p.error('Выберите питомца.','voice-pet');
    if (!Object.hasOwn(voiceTypes,type)) return p.error('Уточните тип записи.','voice-type');
    if (!isIso(date)||date>p.today()) return p.error('Уточните дату. Для факта нужна сегодняшняя или прошедшая дата.','voice-date');
    const weight=type==='weight',raw=p.val('voice-kg').replace(',','.'),kg=Number(raw);
    if (weight&&(!/^\d+(?:\.\d{1,2})?$/.test(raw)||kg<=0||kg>=200)) return p.error('Введите вес в килограммах до сотых, например 12,4.','voice-kg');
    if (!weight&&!title) return p.error('Добавьте короткое название.','voice-title');
    const row=weight?{id,pet,date,kg}:{id,pet,date,type,title,...(type==='visit'?{}:{ext:{seriesId:id}})};
    locked=true;
    if (!p.commit([{kind:weight?'weight':'record',row}])) {locked=false;return p.error('Запись не сохранена. Проверьте свободное место и данные.');}
    p.close();p.toast('Записано за '+dateLabel(date)+(p.waiting()?' · ждёт обмена':''));
  };
  entry();
}
