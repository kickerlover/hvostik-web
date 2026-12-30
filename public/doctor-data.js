import {dateLabel} from './panel.js';
import {addDays,parseIso,iso,isFact,newestFirst} from './calendar.js';
import {byMeasurement,hundredths} from './history.js';
import {reviewReportLines} from './scan-privacy.js';
import {observationText} from './medicine.js';

export const doctorSections={
  weight:'Вес и изменения',special:'Особенности и аллергии',visits:'Визиты и назначения',
  courses:'Курсы',questions:'Вопросы',observations:'Наблюдения',care:'Прививки и обработки'
};
const priceHeader=/(?:^|[^\p{L}])(?:итого|сумм[ауы]|(?:к\s+)?оплат[ауые]|стоимость|цена|расходы)(?!\p{L})/iu;
const restricted=/(?:₽|\d\s*(?:руб\.?|рублей|рубля|рубль|р\.)(?!\p{L}))/iu;
export function safeLines(value) {
  const {lines}=reviewReportLines(String(value||''),{privateLabel:priceHeader});
  return lines.filter(part=>!restricted.test(part)).join('\n');
}
const formatKg=v=>Number(v).toLocaleString('ru-RU',{maximumFractionDigits:2})+' кг';
const line=(...parts)=>parts.filter(Boolean).join(' · ');
export function doctorView(db,pet,state,today,status={}) {
  const {from,to,sections:selected}=state;
  const profile=db.pets.find(x=>x.id===pet);
  if (!profile) return null;
  let hidden=false;
  const clean=value=>{
    const clean=safeLines(value);
    if (value && clean.replace(/\s+/gu,' ').trim()!==String(value).replace(/\s+/gu,' ').trim()) hidden=true;
    return clean;
  };
  const sections=[];
  const within=r=>r.date>=from&&r.date<=to;
  const records=db.records.filter(r=>r.pet===pet&&isFact(r)).sort(newestFirst);
  const recent=records.filter(within);
  const push=(id,rows,asOf)=>{
    if (!selected.includes(id)) return;
    if (rows.length) sections.push({id,title:doctorSections[id],rows,asOf:dateLabel(asOf||today)});
  };
  if (selected.includes('weight')) {
    const weights=db.weights.filter(r=>r.pet===pet&&within(r)).sort(byMeasurement);
    const start=weights[0],end=weights.at(-1),rows=[];
    if (end) {
      if (weights.length>1) {
        const delta=(hundredths(end.kg)-hundredths(start.kg))/100;
        rows.push('Изменение с '+dateLabel(start.date)+' по '+dateLabel(end.date)+' · '+(delta>0?'+':'')+formatKg(delta));
      }
      for(const row of weights.reverse()) rows.push(line(dateLabel(row.date),formatKg(row.kg)));
    }
    push('weight',rows,end?.date);
  }
  if (selected.includes('special')) {
    const row=clean(profile.allergy);
    push('special',row?[row]:[],profile.ts?iso(new Date(profile.ts)):today);
  }
  if (selected.includes('visits')) {
    const visits=recent.filter(r=>r.type==='visit');
    push('visits',visits.map(r=>[line(dateLabel(r.date),clean(r.title)),clean(r.concl),clean(r.meds)].filter(Boolean).join('\n')),visits[0]?.date);
  }
  if (selected.includes('courses')) {
    const rows=[];
    for(const c of records.filter(r=>r.type==='course')) {
      const expected=iso(addDays(parseIso(c.date),c.days-1));
      const end=c.stopped&&c.stopped<expected?c.stopped:expected;
      const active=!c.stopped&&c.date<=today&&end>=today;
      if (c.date>end || !active&&(c.date>to || end<from)) continue;
      const marks=Object.entries(c.marks||{}).filter(([date])=>date>=from&&date<=to&&date<=today);
      rows.push(line(clean(c.title),dateLabel(c.date)+' — '+dateLabel(end),active?'Идёт сейчас':c.stopped?'Завершён досрочно':c.date>today?'План':'Завершён',
        'Назначено в день '+c.perDay,'Отмечено за период '+marks.reduce((s,[,v])=>s+v,0),clean(c.note)));
    }
    push('courses',rows,today);
  }
  if (selected.includes('observations')) {
    const observations=recent.filter(r=>r.type==='observation').sort((a,b)=>b.date.localeCompare(a.date)||b.ext.observed.localeCompare(a.ext.observed));
    push('observations',observations.map(r=>line(dateLabel(r.date),clean(observationText(r)))),observations[0]?.date);
  }
  if (selected.includes('care')) {
    const care=recent.filter(r=>['vaccine','treatment'].includes(r.type));
    push('care',care.map(r=>line(dateLabel(r.date),clean(r.title),clean(r.note))),care[0]?.date);
  }
  if (selected.includes('questions')) {
    const list=state.questions.filter(q=>!q.done&&(!state.pdf||state.includeQuestions?.includes(q.id)));
    const publicRows=db.records.filter(r=>r.pet===pet&&within(r)&&r.type==='visit'&&!r.ext?.cancelled).flatMap(r=>r.ext?.visitQuestions||[]);
    push('questions',[...list.map(x=>clean(x.text)),...publicRows.map(clean)].filter(Boolean),today);
  }
  const name=clean(profile.name)||'Питомец';
  const notes=[status.received?'Последний обмен '+new Date(status.received).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'}):'По данным на устройстве'];
  if (status.partial) notes.push('История неполная. Часть записей ожидает обмена с семьёй.');
  if (status.offline) notes.push('Без связи. Данные могли измениться на другом устройстве.');
  if (hidden) notes.push('Некоторые строки исключены при проверке личных данных. Проверьте оставшийся текст.');
  return {name,period:dateLabel(from)+' — '+dateLabel(to),date:'Подготовлено '+dateLabel(today),sections,notes};
}
