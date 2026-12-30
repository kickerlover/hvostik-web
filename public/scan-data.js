import {reviewReportLines,reportSection} from './scan-privacy.js';
import {fold} from './history.js';
import {isIso,isFact} from './calendar.js';

const anyDate=/(?<!\d)(?:\d{4}-\d{2}-\d{2}|\d{1,2}\s*[./,]\s*\d{1,2}\s*[./,]\s*(?:\d{4}|\d{2}))(?!\d)/g;
export function scanDay(s) {
  const values=s.match(anyDate)||[];
  if (values.length!==1) return '';
  const token=values[0].replace(/\s/g,'');
  if (isIso(token)) return token;
  const [day,month,y]=token.split(/[./,]/);
  if (!y||y.length!==4) return '';
  const result=[y,month.padStart(2,'0'),day.padStart(2,'0')].join('-');
  return isIso(result)?result:'';
}
const clean=s=>s.replace(/^\s*(?:\d+[.)]\s*|[|:—·•-]\s*)/,'').trim();
const uniqueN=(s,re)=>{
  const items=[...s.matchAll(re)];
  if(items.length!==1) return '';
  const [item]=items;
  const before=s.slice(0,item.index).trimEnd();
  // Пропускаем диапазоны, альтернативы, границы и интервалы. Дата,
  // отделённая запятой, может предшествовать точному значению.
  if(/(?:^|[\s,;])(?:в|через|или|либо|от|до|раз(?:а)?|каждые|каждый|интервал|более|менее|минимум|максимум|около|примерно)$/iu.test(before)
    || /(?:\d\s*[-–—/]|(?:^|\s)\d{1,3}\s*,|[<>≤≥±])$/u.test(before)) return '';
  const after=s.slice(item.index+item[0].length).trimStart();
  if(/^(?:или|либо|[-–—])\s*\d/iu.test(after)) return '';
  return String(Number(item[1]));
};
export function appointmentRows(lines) {
  const rows=[];
  let active=false;
  for(const raw of lines) {
    const section=reportSection(raw);
    if (section) active=section.key==='meds';
    else if (/^(?:дата|вес|температура|осмотр|при[её]м)\s*[:—-]/i.test(raw)) active=false;
    const source=clean(section?section.body:raw);
    if(!active||!source||/^(повторн|следующ|контрольн|явка)/i.test(source)) continue;
    const perDay=uniqueN(source,/(?:^|\s)(\d{1,2})\s*(?:раз(?:а)?|р\.?)\s*(?:в\s+|\/\s*)(?:день|сутки|дн\.?)(?![а-яё])/gi);
    const days=uniqueN(source,/(?:^|\s)(\d{1,3})\s*(?:дней|день|дня|дн\.)(?![а-яё])/gi);
    const start=source.matchAll(anyDate).next().value;
    const date=start&&/(?:^|[;,\s])(?:с|начало(?:\s+курса)?\s*[:—-]?)\s*$/iu.test(source.slice(0,start.index))?scanDay(source):'';
    // Дозы и интервалы из текста не пересчитываем. Предлагаем только
    // явно отделённое название. Неясная строка остаётся для проверки.
    const head=source.replace(/^(?:препарат|название)\s*[:—-]\s*/i,'').split(/\s*[;|,]\s*|\s+[-—]\s+|\s+(?=с\s+\d|\d)/i,1)[0].trim();
    const title=head.length<=80&&/\p{L}/u.test(head)?head:'';
    rows.push({source,title,days,perDay,date});
  }
  return rows;
}
export function passportRows(raw,petName='') {
  const {lines,excluded}=reviewReportLines(raw,{passport:true,petName});
  const rows=[];
  for(const line of lines) {
    if (/^(?:вакцинаци[ия]|прививки|наименование вакцины|отметки о прививках|дата вакцинации)(?:\s*[|:]?\s*)$/i.test(line)) continue;
    const date=scanDay(line),parts=clean(line.replace(anyDate,' ').replace(/\s+/g,' ')).split(/\s*[;|]\s*/).filter(Boolean);
    const text=parts.shift()||'';
    const title=clean(text.replace(/^(?:вакцина|прививка|название|наименование)\s*[:—-]/i,''));
    rows.push({source:line,date,title:title.length<=80&&/\p{L}{2}/u.test(title)?title:'',note:parts.join(' · ').slice(0,300)});
  }
  return {rows,excluded};
}
export function findExisting(rows,candidate) {
  return rows.find(r=>r.type===candidate.type&&r.pet===candidate.pet&&r.date===candidate.date&&
    !!r.ext?.planned===!!candidate.ext?.planned&&fold(r.title)===fold(candidate.title)&&!r.ext?.cancelled&&(isFact(r)||r.ext?.planned));
}
// Обычная форма и экран разбора не выбирают первую или последнюю дату
// из противоречивых строк. Сравниваем только явно подписанные даты.
export function reportDates(lines) {
  const next=lines.filter(s=>reportSection(s)?.key==='nextline').join('\n');
  const dateLine=lines.filter(s=>/^(?:дата(?:\s+(?:визита|осмотра|при[её]ма))?|визит|осмотр|при[её]м)(?:\s*[:—-]|\s+\d)/i.test(s)).join('\n');
  return {date:dateLine?scanDay(dateLine):'',follow:next?{date:scanDay(next),source:next}:null};
}
export function reportRows(text,report,manual={},petName='') {
  const {lines,excluded}=reviewReportLines(text,{petName});
  const {date,follow}=reportDates(lines);
  const detected={date,title:report.why||'',concl:report.concl||'',meds:report.meds||''};
  const touched=Object.keys(detected).filter(k=>manual[k]&&manual[k]!==detected[k]);
  const visit={...detected,...Object.fromEntries(touched.map(k=>[k,manual[k]]))};
  return {lines,excluded,visit,detected,touched,appointments:appointmentRows(lines),follow};
}
