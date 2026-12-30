// Даты журнала — календарные числа в месте просмотра. Полдень не попадает
// в обычный ночной перевод часов. Разность считаем по числам, не по часам.
const pad = n => String(n).padStart(2, '0');
export const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseIso = s => {
  const [y, m, d] = String(s).split('-').map(Number);
  return new Date(y, m - 1, d, 12);
};
export const isIso = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && iso(parseIso(s)) === s;
export function addDays(d, n) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}
export function addMonths(d, n) {
  const last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0, 12).getDate();
  return new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), last), 12);
}
const dayNumber = d => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5;
export const diffDays = (a, b) => dayNumber(a) - dayNumber(b);

export function parseSeason(value) {
  const m = /^(\d{1,2})-(\d{1,2})$/.exec(typeof value === 'string' ? value : '');
  if (!m) return null;
  const from = Number(m[1]), to = Number(m[2]);
  return from >= 1 && from <= 12 && to >= 1 && to <= 12 && from !== to ? { from, to } : null;
}
export function inSeason(date, s) {
  const m = date.getMonth() + 1;
  return s.from <= s.to ? m >= s.from && m <= s.to : m >= s.from || m <= s.to;
}
// Внутри сезона — его начало, в перерыве — начало следующего сезона.
export function seasonStart(d, s) {
  const start = new Date(d.getFullYear(), s.from - 1, 1, 12);
  if (inSeason(d, s)) return start > d ? addMonths(start, -12) : start;
  return start < d ? addMonths(start, 12) : start;
}
export function dueDate(from, record, today) {
  let date = record.nextDate ? parseIso(record.nextDate)
    : record.repDays ? addDays(from, record.repDays) : addMonths(from, record.months);
  const s = parseSeason(record.season);
  if (s && !inSeason(date, s)) date = seasonStart(date, s);
  const moved = record.snooze && parseIso(record.snooze);
  const selected=moved && record.ext?.moves?.findLast(m=>!m.cancelledAt);
  if (moved && (moved > date || selected?.to===record.snooze && ['reschedule','opening'].includes(selected.choice))) date = moved;
  if (s && date < today) {
    const start = seasonStart(today, s);
    // Владелец мог явно выбрать один день за границей сезона.
    // Такое назначение сохраняется до открытия следующего сезона.
    const exception = moved && +date === +moved && !inSeason(date, s)
      && !inSeason(today, s) && +seasonStart(date, s) === +start;
    if (!exception && date < start) date = start;
  }
  return date;
}

export const newestFirst = (a, b) => b.date.localeCompare(a.date)
  || (b.created || 0) - (a.created || 0)
  // У старых записей и измерений часто нет времени. Как и прежде, в такой
  // группе сначала идут записи, затем вес. Внутри группы порядок общий.
  || Number(!!b.type) - Number(!!a.type)
  || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

export const seriesId = r => r.ext?.seriesId || 'legacy:' + r.title.toLowerCase();
export const seriesKey = r => [r.pet,r.type,r.type==='visit'||r.type==='course'?r.id:seriesId(r)].join('|');
export const liveDone = r => (r.events || []).filter(e=>e.kind === 'done'
  && !r.ext?.corrections?.some(c=>c.ref===e.id));
export const isUndone = r => !!r.sourceId && !!r.ext?.corrections?.length && !liveDone(r).length;
export const isFact = r => !r.ext?.planned && !r.ext?.booking && !isUndone(r) &&
  (!r.ext?.care || (!r.ext.care.voided && !r.ext.care.duplicateOf &&
    (r.type==='meal' || r.type==='expense' || (r.type==='walk' && !!r.ext.care.end))));
export function pendingRecords(db, { pet, type } = {}) {
  const pets = new Set(db.pets.map(p => p.id));
  const completed = new Set(db.records.filter(r=>!isUndone(r)).map(r => r.sourceId).filter(Boolean));
  const live = new Map(db.records.filter(r=>!isUndone(r)).map(r=>[r.id,r]));
  const latest = new Map();
  for (const r of db.records) {
    if (r.type === 'course' || r.ext?.care || !pets.has(r.pet) || isUndone(r) || r.ext?.cancelled) continue;
    if (r.ext?.previous) {
      const prior=live.get(r.ext.previous);
      if (prior?.ext?.continuedBy && prior.ext.continuedBy !== r.id) continue;
    }
    if ((pet && r.pet !== pet) || (type && r.type !== type)) continue;
    // У каждого осмотра может быть своё назначение, даже в один день.
    const key = seriesKey(r);
    const cur = latest.get(key);
    if (!cur || newestFirst(r, cur) < 0) latest.set(key, r);
  }
  return [...latest.values()].filter(r => !completed.has(r.id) && (r.months > 0 || r.repDays > 0 || r.nextDate));
}

export function upcomingAt(db, today, filter) {
  return pendingRecords(db, filter).map(r => {
    const last = parseIso(r.date), next = dueDate(last, r, today);
    const d = diffDays(next, today);
    const pct = Math.min(1, Math.max(0, diffDays(today, last) / Math.max(1, diffDays(next, last))));
    return { ...r, next, d, pct, moved: r.snooze === iso(next),
      status: d <= 0 ? 'hot' : d <= 14 ? 'soon' : 'later' };
  }).sort((a, b) => a.d - b.d || newestFirst(a, b));
}
