// Черновики принадлежат браузеру и конкретному журналу. Они никогда не
// сериализуются вместе с журналом, снимком для обмена или файлом экспорта.
const ROOT = 'hvostik:local:v1:';
export const localPrefix = scope => ROOT + encodeURIComponent(scope) + ':';
export const localKey = (scope, ...parts) => localPrefix(scope) + parts.map(encodeURIComponent).join(':');
export const journalScope = (db, meta) => db.demo ? 'demo' : meta?.journalId ? 'j-' + meta.journalId : 'solo';

export function readLocal(key, fallback = null) {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch { return fallback; }
}
export function writeLocal(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch { return false; }
}
export function clearLocal(scope) {
  const prefix = localPrefix(scope);
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith(prefix)) localStorage.removeItem(k);
    return true;
  } catch { return false; }
}
// Первое подключение собственного автономного журнала. При переходе
// в чужой журнал или из примера этот перенос вызывать нельзя.
export function bindLocal(scope) {
  const prefix = localPrefix('solo');
  try {
    const entries = Object.keys(localStorage).filter(k => k.startsWith(prefix))
      .map(k => [k,localPrefix(scope)+k.slice(prefix.length),localStorage.getItem(k)]);
    for (const [k,d,v] of entries) {
      if (localStorage.getItem(d) === null) localStorage.setItem(d,v);
      localStorage.removeItem(k);
    }
    return true;
  } catch { return false; }
}

const formFields = ['f-title','f-date','f-note','f-cost','f-kg','f-days','f-concl','f-meds',
  'f-next','f-rep-n','f-time','f-zone','f-clinic','f-slot-1','f-slot-2','f-slot-3','f-slot-4',
  'f-appetite','f-activity','f-condition','f-medicine','f-course-link','f-visit-link'];
const switches = ['rep','repUnit','repN','days','perDay','months','season','sFrom','sTo',
  'planned','explicitDate','slotMode','seriesChoice','followSeries','retainReminder','clinicId'];
export function collectAdd(form, sheet) {
  const values = {...sheet.values};
  for (const name of formFields) {
    const field = form.querySelector('#'+name);
    if (field) values[name] = field.value;
  }
  const opts = Object.fromEntries(switches.filter(k => sheet[k] !== undefined).map(k => [k, sheet[k]]));
  return {values,opts,base:sheet.base?.ts || 0,updated:Date.now()};
}
export function restoreAdd(sheet, draft) {
  if (!draft?.values || !draft.opts) return false;
  sheet.values = {};
  for (const k of formFields) if (typeof draft.values[k] === 'string') sheet.values[k] = draft.values[k];
  for (const k of switches) if (Object.hasOwn(draft.opts,k) && ['boolean','number','string'].includes(typeof draft.opts[k])) sheet[k] = draft.opts[k];
  return true;
}

export function problem(input, message, slot) {
  if (!input || !slot) return;
  if (!slot.id) slot.id = input.id+'-error';
  slot.setAttribute('role','alert');
  slot.textContent = message;
  slot.hidden = false;
  slot.dataset.for = input.id;
  const prev = input.form?.querySelector('[aria-invalid=true]');
  if (prev && prev !== input) clearProblem(prev);
  const target = input.closest('.field') || input.parentElement;
  if (slot.parentNode !== target) target.append(slot);
  const refs = new Set((input.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
  refs.add(slot.id);
  input.setAttribute('aria-describedby',[...refs].join(' '));
  input.setAttribute('aria-invalid','true');
  input.focus({preventScroll:true});
  target.scrollIntoView({block:'center'});
}
export function clearProblem(input) {
  if (!input?.id || !input.form) return;
  const slot = input.form.querySelector('.err[data-for]');
  if (slot?.dataset.for === input.id) {
    slot.hidden = true;
    delete slot.dataset.for;
    const refs = (input.getAttribute('aria-describedby') || '').split(' ').filter(k=>k && k !== slot.id);
    if (refs.length) input.setAttribute('aria-describedby',refs.join(' '));
    else input.removeAttribute('aria-describedby');
    input.removeAttribute('aria-invalid');
  }
}
