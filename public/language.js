// Словарь ограничен поиском и вводом фактов. Текст никогда не исполняется.
import {addDays,parseIso,iso,isIso} from './calendar.js';
import {fold} from './history.js';

const units=['ноль','один','два','три','четыре','пять','шесть','семь','восемь','девять','десять','одиннадцать','двенадцать',
  'тринадцать','четырнадцать','пятнадцать','шестнадцать','семнадцать','восемнадцать','девятнадцать'];
const tens=['','','двадцать','тридцать','сорок','пятьдесят','шестьдесят','семьдесят','восемьдесят','девяносто'];
const hundreds=['','сто','двести','триста','четыреста','пятьсот','шестьсот','семьсот','восемьсот','девятьсот'];
const dictionary=new Map([['одна',1],['две',2],...units.map((w,i)=>[w,i]),
  ...tens.map((w,i)=>[w,i*10]),...hundreds.map((w,i)=>[w,i*100])]);
const words=text=>fold(text).replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const forms=name=>{
  const n=words(name);
  if (!n) return [];
  const stem=n.slice(0,-1);
  if (n.endsWith('а')) return [n,...['у','ы','и','е','ой'].map(k=>stem+k)];
  if (n.endsWith('я')) return [n,...['ю','и','е','ей'].map(k=>stem+k)];
  if (/[йь]$/.test(n)) return [n,...['я','ю','ем','е'].map(k=>stem+k)];
  return [n,n+'а',n+'у',n+'е',n+'ом'];
};
export function namedPets(text,pets) {
  const subject=' '+words(text)+' ';
  return pets.filter(p=>forms(p.name).some(n=>subject.includes(' '+n+' ')));
}
export function explicitDates(text) {
  const parts=fold(text).match(/\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{4}/g)||[];
  return parts.map(part=>{
    if (isIso(part)) return part;
    const [day,month,y]=part.split(/[./]/);
    const v=y+'-'+month?.padStart(2,'0')+'-'+day.padStart(2,'0');
    return isIso(v)?v:null;
  });
}
function factDay(text,today) {
  const dates=explicitDates(text);
  const relative=words(text).split(' ').filter(w=>['сегодня','вчера','позавчера'].includes(w));
  if (dates.length+relative.length!==1) return '';
  if (dates.length) return dates[0]&&dates[0]<=today?dates[0]:'';
  return iso(addDays(parseIso(today),-['сегодня','вчера','позавчера'].indexOf(relative[0])));
}
function numeral(list,index) {
  if (index<=0) return null;
  const last=list[index-1];
  if (/^\d+(?:[,.]\d+)?$/.test(last)) return Number(last.replace(',','.'));
  let number=0,place=0;
  for(let i=index-1;i>=0&&dictionary.has(list[i]);i--) {
    const n=dictionary.get(list[i]);
    if (place&&n<place) return null;
    number+=n;place=n>=100?1000:n>=10?100:10;
  }
  return place?number:null;
}
export function weightValue(text) {
  const tokens=fold(text).match(/[а-я]+|\d+(?:[,.]\d+)?/g)||[];
  let kg=null,g=null;
  for (let i=0;i<tokens.length;i++) {
    const unit=tokens[i],kilo=/^(кг|кило|килограмм(?:а|ов)?)$/.test(unit);
    if(!kilo&&!/^(г|гр|грамм(?:а|ов)?)$/.test(unit)) continue;
    const n=numeral(tokens,i);
    if(n===null||(kilo?kg!==null:g!==null)) return '';
    if (kilo) kg=n;else g=n;
  }
  if (kg!==null&&g!==null&&(!Number.isInteger(kg)||g>=1000)) return '';
  const value=(kg||0)+(g||0)/1000;
  return value>0&&value<200&&Math.abs(value*100-Math.round(100*value))<1e-8?String(Math.round(value*100)/100).replace('.',','):'';
}
export const voiceTypes={weight:'Вес',visit:'Визит к врачу',vaccine:'Прививка',treatment:'Обработка',groom:'Уход'};
export function eventKinds(text) {
  const t=words(text);
  const kinds=Object.entries({weight:/(^| )(взвес|взвеш|вес|кг |килограмм)/,visit:/(врач|ветеринар|прием|визит|клиник)/,
    vaccine:/(привив|вакцин)/,treatment:/(обработ|клещ|глист)/,groom:/(уход|груминг|стриж|подстриг|когт)/})
    .filter(([,re])=>re.test(t));
  return kinds.map(([kind])=>kind);
}
export function eventKind(text) {
  const kinds=eventKinds(text);
  return kinds.length===1?kinds[0]:'';
}
export function parseVoice(text,pets,today) {
  const matches=namedPets(text,pets),kg=weightValue(text);
  const type=eventKind(text)||'';
  return {pet:matches.length===1?matches[0].id:'',ambiguous:matches.length>1,day:factDay(text,today),kg,type};
}
