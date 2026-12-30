import { diffDays, parseIso } from './calendar.js';

export const fold = value => String(value ?? '').normalize('NFC').toLowerCase().replace(/ё/g,'е').trim().replace(/\s+/g,' ');
export const byMeasurement = (a,b) => a.date.localeCompare(b.date)
  || (a.ext?.entered || a.created || a.ts || 0) - (b.ext?.entered || b.created || b.ts || 0)
  || a.id.localeCompare(b.id,'en');
export const hundredths = value => Math.round((Number(value) + Number.EPSILON) * 100);
export function measurements(source,limit = 12) {
  const values = source.filter(w=>Number.isFinite(w.kg) && w.kg > 0).sort(byMeasurement).slice(-limit);
  if (!values.length) return {values};
  const first = values[0], last = values.at(-1), start = parseIso(first.date);
  const days = diffDays(parseIso(last.date), start);
  const change = (hundredths(last.kg)-hundredths(first.kg))/100;
  const x = values.map((w,i) => days ? diffDays(parseIso(w.date),start)/days : values.length > 1 ? i/(values.length-1) : 0.5);
  return {values,first,last,days,change,x};
}
export function lookupHistory(items,pet,{filter='all',q='',from='',to=''}={}) {
  const query = fold(q);
  const result = [], snippets = new Map();
  for (const r of items) {
    if (r.pet!==pet || (filter!=='all' && filter!==(r.type || 'weight')) || (from && r.date < from) || (to && r.date > to)) continue;
    if (query) {
      const fields=[r.title,r.note,r.concl,r.meds,r.ext?.clinic,r.ext?.medicine,r.ext?.appetite,r.ext?.condition,r.ext?.activity,r.ext?.observed,r.kg && 'Вес '+String(r.kg).replace('.',',')+' кг'];
      const part=fields.find(value=>value && fold(value).includes(query));
      if (!part) continue;
      const clean=part.trim().replace(/\s+/g,' '), i=fold(clean).indexOf(query);
      snippets.set(r, (i>26?'…':'') + clean.slice(Math.max(0,i-26),i+query.length+52)+(i+query.length+52<clean.length?'…':''));
    }
    result.push(r);
  }
  return {result,snippets};
}
