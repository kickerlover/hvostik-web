// Хвостик: журнал здоровья для собак и кошек.
// Снимок журнала содержит данные и все неподтверждённые операции.
import { slotAction, actionsFor, dayState, completionId, courseAction, courseState, equivalent, joinCourseHistory, legacyDifferences, manualPair, resolveLegacyCounts, validEventLinks, validEvents } from './journal.js';

import { addDays, addMonths, diffDays, dueDate, inSeason, isIso, iso, newestFirst, parseIso, parseSeason, upcomingAt } from './calendar.js';
import { notificationHistory, deliveryRows, latestNotification } from './notification-history.js';
import { reportSection, reviewReportLines } from './scan-privacy.js';

import { bindLocal, clearLocal as clearTextLocal, clearProblem, collectAdd, journalScope, localKey, problem, readLocal, restoreAdd, writeLocal } from './drafts.js';

import { byMeasurement, fold, lookupHistory, measurements } from './history.js';

import { backupDetails, editedDetails, validDetails, validZone } from './details.js';
import { isFact, isUndone, liveDone, seriesId, seriesKey } from './calendar.js';
import { compareChanges, choiceFor } from './review.js';

let updateNote = '';
function showUpdateNote(message) {
  updateNote=message;
  const status=document.getElementById('update-status');
  if (status) status.textContent=message;
}
function canRestart() {
  return !waiting() && !meta?.claimQueue?.length && !storageBlocked && !meta?.more &&
    !meta?.restoring && !connecting && syncStatus!=='review' && !document.querySelector('[data-unsaved]');
}
function askWorker(worker,type) {
  return new Promise((resolve,reject)=>{
    const channel=new MessageChannel();
    const timer=setTimeout(()=>{channel.port1.close();reject(new Error('update_timeout'));},5000);
    channel.port1.onmessage=event=>{
      clearTimeout(timer);
      channel.port1.close();
      resolve(event.data?.ok===true);
    };
    worker.postMessage({type},[channel.port2]);
  });
}
function watchInstall(worker) {
  if (!worker) return;
  const check=()=>{
    if (worker.state==='installed' && navigator.serviceWorker.controller)
      showUpdateNote('Обновление готово. Проверьте очередь перед перезапуском.');
    if (worker.state==='redundant')
      showUpdateNote('Загрузка прервалась. Проверьте связь и свободное место, затем повторите проверку.');
    if (['installed','redundant','activated'].includes(worker.state)) worker.removeEventListener('statechange',check);
  };
  worker.addEventListener('statechange',check);
  check();
}
async function checkUpdate(button) {
  if (!navigator.onLine || !navigator.serviceWorker?.getRegistration) return showUpdateNote('Для проверки нужна связь. Сохранённая версия продолжает работать.');
  button.disabled=true;
  const anotherTab='В другой вкладке открыт Хвостик. Закончите ввод там и закройте её перед обновлением.';
  try {
    const reg=await navigator.serviceWorker.getRegistration();
    if (!reg) return showUpdateNote('Не удалось подготовить копию для работы без сети. Проверьте свободное место и повторите загрузку.');
    if(!reg.waiting) await reg.update();
    if (reg.installing) return showUpdateNote('Загружаем файлы. Проверьте ещё раз через минуту.');
    if (!reg.waiting) return showUpdateNote('Новых файлов нет.');
    if (!canRestart()) return showUpdateNote('Обновление готово. Завершите сверку и отправку записей перед перезапуском.');
    if (!await askWorker(reg.waiting,'can-activate')) return showUpdateNote(anotherTab);
    if (sheet || !button.isConnected) return;
    openConfirm({title:'Обновить Хвостик?',text:'Сохранённые записи и черновики останутся на этом устройстве.',ok:'Перезапустить',onOk:async()=>{
      const dialog=sheet;
      const resume=msg=>{if(sheet===dialog) closeSheet();showUpdateNote(msg);};
      const activate=()=>{
        // A restart is never triggered from the other tab.
        if (sheet===dialog && canRestart()) location.reload();
        else resume('Новая версия готова. Завершите ввод перед перезапуском.');
      };
      try {
        if (refreshSnapshot() || !canRestart() || !reg.waiting) return resume('Журнал изменился. Проверьте очередь перед перезапуском.');
        dialog.busy=true;
        navigator.serviceWorker.addEventListener('controllerchange',activate,{once:true});
        if (!await askWorker(reg.waiting,'activate')) {
          navigator.serviceWorker.removeEventListener('controllerchange',activate);
          resume(anotherTab);
        }
      } catch {
        navigator.serviceWorker.removeEventListener('controllerchange',activate);
        resume('Не удалось переключить версию. Проверьте обновления ещё раз.');
      }
    }});
  } catch { showUpdateNote('Связь прервалась. Продолжайте в сохранённой версии.'); }
  finally {button.disabled=false;}
}

import { openClinics,clinicField,linkedClinic,attachClinic,selectClinic,clinicLink } from './clinics.js';
import { quickSettings,openQuick,quickSnapshot,quickPage,choice as quickChoice,FRESH_FOR } from './quick.js';
import { openAlbum } from './album.js';
import { anniversary,birthdayNear } from './birthday.js';
import { face,frameFields,frameValue,refreshFrame,resetFrame } from './cover.js';
import { openScanImport } from './scan-import.js';
import { reportDates } from './scan-data.js';
import { openInsights } from './insights.js';
import { openVoice } from './voice.js';
import { monthView } from './month.js';
import { openFinance } from './finance.js';
import { charges, summary as expenseSummary, rub, price } from './finance-data.js';
import { openTrips } from './trips.js';
import { openTemplates,openMove } from './groom.js';
import { openCare, shopping, careShortcut } from './care.js';
import { careText, retainFamilyCare } from './care-data.js';
import { careTypes } from './care-schema.js';
import { showDoctor } from './doctor.js';
import { medicineFields, observationFields, observationText, openMedicines } from './medicine.js';
import { openArchive, resetThumbs, fillPhotos } from './archive.js';
import { makePanel } from './panel.js';
import { bindFiles, purgeFiles, listFiles, finishPurges, watchRemoved } from './file-store.js';
import { timeLog, courseTiming, dailyTiming, timedControls, visitTiming, scheduleLabel, askTime, wallChoices } from './timing.js';
import { arrangeSlots, resolveWall, wall, moments, describeSlot } from './clock.js';
import { helperPanel, grantsList, grantEditor, dateTime } from './helper-view.js';
import { accessActions, activityButton, claimView, feedItems, manages, memberTools, roleName } from './family-ui.js';
const STORE_KEY = 'hvostik:data:v1';
const SYNC_KEY = 'hvostik:sync:v1';
const SNAPSHOT = 'hvostik:journal:v2';
const THEME_KEY = 'hvostik:theme';
const APP_VERSION = '1.26.0';

// ---------- Даты ----------
const pad = n => String(n).padStart(2, '0');
const todayDate = () => { const d = new Date(); d.setHours(12, 0, 0, 0); return d; };
let T = todayDate();
let dayKey = iso(T);
function refreshToday() {
  const now = todayDate();
  const day = iso(now);
  if (+now === +T && dayKey === day) return false;
  if (pv.year === Number(dayKey.slice(0, 4))) pv.year = now.getFullYear();
  T = now;
  dayKey = day;
  return true;
}

const MON = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const MON1 = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const MONF = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const WD = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'];
const WDS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const fmt = d => `${d.getDate()} ${MON[d.getMonth()]}`;
const fmtWd = d => `${WDS[d.getDay()]}, ${fmtFull(d)}`;
const fmtFull = d => `${d.getDate()} ${MONF[d.getMonth()]}${d.getFullYear() !== T.getFullYear() ? ' ' + d.getFullYear() : ''}`;

// ---------- Слова ----------
const plural = (n, a, b, c) => { n = Math.abs(n) % 100; const n1 = n % 10; if (n > 10 && n < 20) return c; if (n1 > 1 && n1 < 5) return b; if (n1 === 1) return a; return c; };
const dayWord = n => plural(n, 'день', 'дня', 'дней');
const petsWord = n => `${n} ${plural(n, 'питомец', 'питомца', 'питомцев')}`;
const kg = v => v.toFixed(2).replace(/(\.\d)0$/, '$1').replace('.', ',');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const every = m => m === 1 ? 'раз в месяц' : m === 12 ? 'раз в год' : `раз в ${m} ${plural(m, 'месяц', 'месяца', 'месяцев')}`;
const age = (birth,p={birth}) => {
  if (!birth) return '';
  const b = parseIso(birth);
  let m = (T.getFullYear() - b.getFullYear()) * 12 + T.getMonth() - b.getMonth();
  const leap=birth.endsWith('-02-29')&&anniversary(p,T.getFullYear())===dayKey;
  if (!leap&&T.getDate()<b.getDate()) m--;
  if (m < 0) return '';
  const y = Math.floor(m / 12), mm = m % 12;
  return [y ? `${y} ${plural(y, 'год', 'года', 'лет')}` : '', mm ? `${mm} мес` : ''].filter(Boolean).join(' ') || 'меньше месяца';
};
const KIND = { dog: 'Собака', cat: 'Кошка', other: 'Питомец' };
// Виды записей. Срок по умолчанию — только стартовое значение в форме, хозяин выбирает его сам.
const TYPES = {
  ...careTypes,
  observation: {tab:'Наблюдения',one:'Наблюдение',acc:'наблюдение',months:0,notePh:'Что заметили'},
  treatment: { tab: 'Обработки', one: 'Обработка', acc: 'обработку', ask: 'От чего обработка', ph: 'Например, клещи и блохи', err: 'Напишите, от чего обработка.', months: 3, suggest: ['Клещи и блохи', 'Глисты', 'Блохи'] },
  vaccine: { tab: 'Прививки', one: 'Прививка', acc: 'прививку', ask: 'Какая прививка', ph: 'Например, бешенство', err: 'Напишите, какая это прививка.', months: 12, suggest: ['Комплексная прививка', 'Бешенство'] },
  visit: { tab: 'Врач', one: 'Врач', acc: 'визит к врачу', ask: 'Зачем ходили к врачу', ph: 'Например, осмотр', err: 'Напишите, зачем ходили к врачу.', months: 0, suggest: ['Осмотр', 'Анализы', 'Лечение'], notePh: 'Например, клиника' },
  groom: { tab: 'Уход', one: 'Уход', acc: 'уход', ask: 'Что сделали', ph: 'Например, стрижка когтей', err: 'Напишите, что сделали.', months: 1, suggest: ['Стрижка когтей', 'Груминг', 'Чистка зубов', 'Чистка ушей'] },
  course: { tab: 'Лекарства', one: 'Лекарства', acc: 'курс лекарств', ask: 'Какое лекарство', ph: 'Например, Отипакс', err: 'Напишите название лекарства.', months: 0, suggest: [], noteLabel: 'Как давать', notePh: 'Например, 3 капли в правое ухо' }
};
// Как повторяется дело: «раз в 3 месяца» или «повторный приём»
// Интервал напоминания: в месяцах (months) или в днях (repDays — для «своего» интервала в днях и неделях)
const everyDays = d => d % 7 === 0 ? (d === 7 ? 'раз в неделю' : `раз в ${d / 7} ${plural(d / 7, 'неделю', 'недели', 'недель')}`) : d === 1 ? 'каждый день' : `раз в ${d} ${plural(d, 'день', 'дня', 'дней')}`;
// Сезон: напоминать только в эти месяцы, например с марта по ноябрь (строка «3-11»; пусто — круглый год).
// Сезон может переходить через Новый год: «11-2» — с ноября по февраль.
const MONN = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const seasonText = v => { const s = parseSeason(v); return s ? `с ${MONF[s.from - 1]} по ${MONN[s.to - 1]}` : ''; };
const nextDue = (from, r) => dueDate(from, r, T);
const everyRec = r => [r.repDays ? everyDays(r.repDays) : r.months ? every(r.months) : '', r.repDays || r.months ? seasonText(r.season) : ''].filter(Boolean).join(', ');
const hasRep = r => r.months > 0 || r.repDays > 0;
const REP_MAX = { d: 730, w: 104, m: 36 };
// Как повторяется дело: «раз в 3 месяца», «раз в 2 недели» или «повторный приём»
const repeatText = r => (hasRep(r) ? everyRec(r) : r.nextDate ? 'повторный приём' : '');
const money = v => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(v) + ' ₽';
const STERILE = { yes: 'да', no: 'нет' };

// Пастельный цвет питомца и его насыщенная пара для точек на графиках
const PET_COLORS = [
  { bg: '#F6B27A', strong: '#E07A2C', name: 'Персиковый' },
  { bg: '#B9CFFF', strong: '#4F7BDB', name: 'Голубой' },
  { bg: '#B7E4C7', strong: '#2F8F5B', name: 'Мятный' },
  { bg: '#F5B8D0', strong: '#C9497E', name: 'Розовый' },
  { bg: '#FFE08A', strong: '#B8860B', name: 'Жёлтый' }
];
const petColor = p => PET_COLORS[p.color] || PET_COLORS[0];

// ---------- Данные в браузере ----------
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const emptyData = () => ({ version: 1, demo: false, pets: [], records: [], weights: [] });
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const okId = v => typeof v === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(v);
const okTs = v => (Number.isFinite(v) ? v : 0);
// Фото питомца: маленький квадратный JPEG прямо в записи (data:-ссылка), чтобы храниться и синхронизироваться вместе с ней
const PHOTO_MAX = 240000; // с 1.16.1: фото 800×800 для карточек во всю ширину (раньше 320×320 и 70 000 — на новых карточках было мыльно)
const okPhoto = v => typeof v === 'string' && v.length <= PHOTO_MAX && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(v);

// Курс лекарств: сколько дней, сколько раз в день, отметки приёма по дням, досрочное окончание
const cleanCourse = r => {
  const days = Number.isInteger(r.days) && r.days >= 1 && r.days <= 120 ? r.days : 7;
  const perDay = Number.isInteger(r.perDay) && r.perDay >= 1 && r.perDay <= 6 ? r.perDay : 1;
  const marks = {};
  if (r.marks && typeof r.marks === 'object') for (const [k, n] of Object.entries(r.marks).slice(0, 150)) if (isIso(k) && Number.isInteger(n) && n > 0) marks[k] = Math.min(n, perDay);
  const course = { days, perDay, marks, stopped: isIso(r.stopped) ? r.stopped : '' };
  if (r.events && validEvents(r.events)) {
    course.events = r.events;
    course.marks = courseState(course).marks;
  }
  return course;
};
// Чистка одной записи: из браузера, файла копии или с сервера. Битая запись → null.
function entryFields(row) {
  return {
    ...(row.ext ? {ext:row.ext}:{}),
    ...(okId(row.entryTag) ? {entryTag:row.entryTag} : {}),
    ...(Array.isArray(row.separateFrom) && row.separateFrom.length <= 64 && row.separateFrom.every(okId)
      ? {separateFrom:row.separateFrom} : {})
  };
}
const CLEAN = {
  pet: p => (p && validDetails('pet',p) && okId(p.id) && str(p.name, 40) ? {
    ...(p.ext ? {ext:p.ext}:{}), id: p.id, name: str(p.name, 40), kind: KIND[p.kind] ? p.kind : 'other', breed: str(p.breed, 60),
    birth: isIso(p.birth) ? p.birth : '', color: Number.isInteger(p.color) && PET_COLORS[p.color] ? p.color : 0, photo: okPhoto(p.photo) ? p.photo : '',
    chip: str(p.chip, 40), sterile: STERILE[p.sterile] ? p.sterile : '', allergy: str(p.allergy, 200), ts: okTs(p.ts)
  } : null),
  record: r => (r && validDetails('record',r) && okId(r.id) && okId(r.pet) && Object.hasOwn(TYPES, r.type) && str(r.title, 80) && isIso(r.date)
    && (r.events === undefined || validEvents(r.events, r.type === 'course'))
    && (r.sourceId === undefined || okId(r.sourceId)) ? {
    id: r.id, pet: r.pet, type: r.type, title: str(r.title, 80), date: r.date, ...entryFields(r),
    months: Number.isInteger(r.months) && r.months >= 0 && r.months <= 36 ? r.months : 0,
    repDays: Number.isInteger(r.repDays) && r.repDays >= 1 && r.repDays <= 730 ? r.repDays : 0,
    note: str(r.note, 300), concl: str(r.concl, 1500), meds: str(r.meds, 1500), nextDate: isIso(r.nextDate) ? r.nextDate : '', season: parseSeason(r.season) ? r.season : '', cost: Number.isFinite(r.cost) && r.cost > 0 && r.cost <= 1e7 ? Math.round(r.cost * 100) / 100 : 0, by: str(r.by, 30), snooze: isIso(r.snooze) ? r.snooze : null, created: okTs(r.created), ts: okTs(r.ts),
    ...(r.sourceId ? { sourceId: r.sourceId } : {}),
    ...(r.type === 'course' ? cleanCourse(r) : r.events ? { events: r.events } : {})
  } : null),
  weight: w => (w && validDetails('weight',w) && okId(w.id) && okId(w.pet) && isIso(w.date) && Number.isFinite(w.kg) && w.kg > 0 && w.kg < 200 ? { id: w.id, pet: w.pet, date: w.date, kg: w.kg, ts: okTs(w.ts), ...entryFields(w), ...(w.by ? {by:str(w.by,30)} : {}) } : null)
};
const LIST = { pet: 'pets', record: 'records', weight: 'weights' };

function normalize(d) {
  if (!d || typeof d !== 'object' || !Array.isArray(d.pets)) throw new Error('not hvostik data');
  const pets = d.pets.map(CLEAN.pet).filter(Boolean);
  const ids = new Set(pets.map(p => p.id));
  const records = (Array.isArray(d.records) ? d.records : []).map(CLEAN.record).filter(r => r && ids.has(r.pet));
  const weights = (Array.isArray(d.weights) ? d.weights : []).map(CLEAN.weight).filter(w => w && ids.has(w.pet));
  return { version: 1, demo: d.demo === true, pets, records, weights };
}

const sessionKey = m => m ? m.deviceId || m.journalId || m.token || 'legacy-closed' : null;
let db = emptyData(), meta = null, storedSession = null;
let feedback=null,feedbackTimer;
let recoveryOnce = null, sessionUnavailable = false;
let storedRaw = null, committed = null, storageBlocked = '', connecting = null;
const dataFor = (data, kind, id) => data[LIST[kind]].find(e => e.id === id) || null;
const objectKey = (kind, id) => kind + ':' + id;
const newPending = (ts, deleted, base, previous) => ({ op: uid(), ts, deleted, base, previous });
const waiting = () => Object.keys(meta?.pending || {}).length;

function adopt(s, raw) {
  // Две независимые копии нужны, чтобы отменять любые, в том числе вложенные,
  // изменения в памяти при отказе setItem. Форма и значения полей живут отдельно.
  storedRaw = raw;
  committed = s;
  ({ db, meta, connecting = null } = structuredClone(s));
  storedSession = sessionKey(meta);
}
function decode(raw, checkRows = true) {
  const s = JSON.parse(raw);
  if (s?.format !== 2 || s.db?.version !== 1 || typeof s.db.demo !== 'boolean'
      || !Object.values(LIST).every(k => Array.isArray(s.db[k]))
      || (s.meta !== null && (!s.meta?.pending || typeof s.meta.pending !== 'object'
        || Array.isArray(s.meta.pending) || !s.meta.versions || !sessionKey(s.meta) || s.db.demo
        || !Array.isArray(s.meta.members) || !Number.isSafeInteger(s.meta.cursor) || s.meta.cursor < 0))) {
    throw new Error('invalid_snapshot');
  }
  // Неполные данные другой вкладки или повреждённый снимок нельзя
  // принимать за новый пустой журнал. Исходная строка остаётся целой.
  if (checkRows) {
    for (const [kind,list] of Object.entries(LIST)) {
      const ids = new Set();
      for (const row of s.db[list]) {
        if (!CLEAN[kind](row) || ids.has(row.id) || (row.events && !validEventLinks(row.events))) {
          throw new Error('invalid_snapshot');
        }
        ids.add(row.id);
      }
    }
    for (const [k,p] of Object.entries(s.meta?.pending || {})) {
      const [kind,id] = k.split(':');
      if (!Object.hasOwn(LIST, kind) || !okId(id) || k !== objectKey(kind,id)
          || !okId(p?.op) || typeof p.deleted !== 'boolean'
          || !Number.isSafeInteger(p.base) || p.base < 0) throw new Error('invalid_snapshot');
    }
    if (s.db.repairs && (!Array.isArray(s.db.repairs)
        || s.db.repairs.some(r => !r?.row || !Object.hasOwn(LIST, r.kind)))) throw new Error('invalid_snapshot');
  }
  return s;
}
function loadMeta() {
  const raw = localStorage.getItem(SNAPSHOT);
  return raw === storedRaw ? committed?.meta : raw === null ? null : decode(raw).meta;
}
function refreshSnapshot() {
  const raw = localStorage.getItem(SNAPSHOT);
  if (raw === storedRaw) return false;
  adopt(raw === null ? { format: 2, db: emptyData(), meta: null } : decode(raw), raw);
  return true;
}
function initialMeta(m) {
  return { cursor: 0, pending: {}, members: [], name: '', setupDone: true, ...m, versions: {} };
}
function readLegacy() {
  const raw = localStorage.getItem(STORE_KEY);
  const old = JSON.parse(localStorage.getItem(SYNC_KEY) || 'null');
  if (old && !sessionKey(old)) throw new Error('invalid_session');
  if (old) delete old.recoveryKey;
  const src = raw ? JSON.parse(raw) : emptyData();
  if (!Array.isArray(src?.pets) || (src.demo && old)) throw new Error('invalid_journal');
  const data = emptyData();
  data.demo = src.demo === true;
  const m = old ? initialMeta({ ...old, cursor: 0, pending: {}, upgrading: true }) : null;
  const repairs = [];
  for (const [kind, list] of Object.entries(LIST)) {
    const ids = new Set();
    if (src[list] != null && !Array.isArray(src[list])) throw new Error('invalid_list');
    for (const row of src[list] || []) {
      if (!okId(row?.id) || ids.has(row.id)) throw new Error('invalid_id');
      ids.add(row.id);
      const k = objectKey(kind, row.id);
      const clean = CLEAN[kind](row);
      if (!clean || (row.nextDate && !isIso(row.nextDate)) || (row.birth && !isIso(row.birth))) {
        repairs.push({ kind, row });
        continue;
      }
      data[list].push(clean);
      // В v1 две записи localStorage могли разойтись. Сверяем каждую строку,
      // включая отсутствие её в прежней очереди. Сначала читаем весь журнал.
      if (m) {
        const pending = newPending(clean.ts, false, 0, undefined);
        pending.legacy = kind === 'record' && clean.type === 'course' && !clean.events
          ? { marks: { ...clean.marks }, changed: !!old.pending?.[k] } : true;
        m.pending[k] = pending;
      }
    }
  }
  if (m) for (const [k,p] of Object.entries(old.pending || {})) {
    const [kind, id] = k.split(':');
    if (!Object.hasOwn(LIST, kind) || !okId(id)) throw new Error('invalid_queue');
    if (p.deleted && !m.pending[k]) m.pending[k] = { ...newPending(p.ts, true, 0, undefined), legacy: true };
    // После частичного отказа v1 элемент очереди мог не иметь данных.
    // Это не команда удаления. Получаем серверную версию и явно сообщаем об отсутствии.
    else if (!m.pending[k] && !repairs.some(r => r.kind === kind && r.row.id === id)) {
      (m.missing ||= []).push(k);
    }
  }
  if (repairs.length) data.repairs = repairs;
  return { format: 2, db: data, meta: m };
}
function discardLegacy() {
  localStorage.removeItem(STORE_KEY);
  localStorage.removeItem(SYNC_KEY);
}
function initStorage() {
  try {
    const raw = localStorage.getItem(SNAPSHOT);
    const s = raw !== null ? decode(raw) : readLegacy();
    adopt(s, raw);
    if (raw === null && (localStorage.getItem(STORE_KEY) || localStorage.getItem(SYNC_KEY))) {
      // Не трогаем v1 до успешной записи и повторного чтения всего снимка.
      storageBlocked = 'migrate';
      const next = JSON.stringify(s);
      localStorage.setItem(SNAPSHOT, next);
      if (localStorage.getItem(SNAPSHOT) !== next) throw new Error('not_saved');
      storedRaw = next;
      // Удаляем только целиком перенесённую пару, а не содержимое старой
      // вкладки, которое могло появиться уже после перехода на v2.
      discardLegacy();
    }
    storageBlocked = '';
  } catch {
    storageBlocked ||= 'read';
  }
}

// Ошибка записи должна оставаться рядом с кнопкой повтора, даже когда
// клавиатура заняла почти весь экран. Поля и их значения не пересоздаём.
function saveError(message) {
  clearFeedback();
  const err = document.querySelector('#add-form [data-save-error]');
  if (!err) { toast(message); return; }
  document.getElementById('toast').hidden = true;
  err.textContent = message;
  err.hidden = false;
  err.scrollIntoView({ block: 'nearest' });
}

// Только один атомарный setItem для данных, очереди, позиций чтения и подтверждений.
// Ошибка сериализации, квоты или устаревшая вкладка не может запланировать отправку.
function persist() {
  if (storageBlocked) {
    if (committed) adopt(committed, storedRaw);
    saveError('Журнал недоступен для записи. Освободите место и откройте его снова.');
    return false;
  }
  try {
    if (refreshSnapshot()) {
      saveError('Журнал изменён в другой вкладке. Сверьте данные и повторите действие.');
      return false;
    }
    if (db.demo && meta) throw new Error('demo_in_family');
    const raw = JSON.stringify({ format: 2, db, meta, connecting });
    const next = decode(raw, false);
    if (raw !== storedRaw) localStorage.setItem(SNAPSHOT, raw);
    storedRaw = raw;
    committed = next;
    storedSession = sessionKey(meta);
    return true;
  } catch {
    if (committed) adopt(committed, storedRaw);
    saveError('Не удалось сохранить на устройстве. Проверьте свободное место и повторите действие.');
    return false;
  }
}
function persistOrThrow() {
  if (!persist()) throw new Error('not_saved');
}
function save() {
  // Другая вкладка уже подтверждает выход или смену семьи. Сохранение
  // между отправкой запроса и его ответом стало бы потерянной записью.
  if (committed?.meta?.leaving || committed?.connecting?.kind === 'join') {
    adopt(committed, storedRaw);
    saveError('Проверяем подключение к семье. Дождитесь ответа и повторите действие.');
    scheduleSync();
    return false;
  }
  if (!persist()) return false;
  setSync(navigator.onLine === false ? 'offline' : 'idle');
  scheduleSync();
  return true;
}
function queueChange(kind, id, ts, deleted) {
  if (!meta) return;
  const k = objectKey(kind, id), old = meta.pending[k];
  const previous = old ? old.previous : dataFor(committed.db, kind, id);
  const p = newPending(ts, deleted, old?.base ?? meta.versions[k] ?? 0, previous);
  // Сервер мог принять предыдущую версию, но не успеть ответить. Помним
  // её номер и при следующем обмене не считаем собственную правку чужой.
  if (old?.op) p.earlier = [...(old.earlier || []), old.op].slice(-256);
  if (old?.conflict) p.conflict = old.conflict;
  if (old?.legacy) p.legacy = old.legacy;
  // До следующей записи проверим, принял ли сервер предыдущий вариант.
  // Храним не всю цепочку правок, а только первую ещё не проверенную:
  // следующая версия не отправляется до получения квитанции предыдущей.
  if (old?.prior) p.prior = old.prior;
  else if (old && !old.legacy && !old.submitted && !old.conflict && !old.error) {
    const row = dataFor(committed.db, kind, id);
    p.prior = { op: old.op, value: row ? CLEAN[kind](row) : null };
  }
  if (old?.restoring || meta.restoring) p.restoring = true;
  if (old?.submitted) p.afterRestore = dataFor(committed.db, kind, id);
  else if (old && Object.hasOwn(old,'afterRestore')) p.afterRestore = old.afterRestore;
  meta.pending[k] = p;
}
function touch(kind, ent) {
  ent.ts = Date.now();
  queueChange(kind, ent.id, ent.ts, false);
}
function tombstone(kind, id) {
  queueChange(kind, id, Date.now(), true);
}
const myName = () => (meta && meta.name) || '';
// Локальная метка ввода в пределах журнала, не ключ устройства.
const entryOrigin = () => meta ? { entryTag: (meta.entryTag ||= uid()) } : {};

// Фото для примера — открытые снимки из общих коллекций (подпись авторов — DEMO_CREDITS).
// В пример они попадают уменьшенными, как обычное фото питомца; без сети пример откроется с буквами.
const DEMO_PHOTOS = { rex: '/demo/rex.jpg', mura: '/demo/murka.jpg', bub: '/demo/bublik.jpg' };
const DEMO_CREDITS = 'Фото в примере: <a href="https://www.rawpixel.com/image/3297024/free-photo-image-dog-portrait" target="_blank" rel="noopener">rawpixel</a> (CC0), <a href="https://commons.wikimedia.org/w/index.php?curid=9392166" target="_blank" rel="noopener">Paterples</a> (CC BY-SA 3.0), <a href="https://commons.wikimedia.org/w/index.php?curid=2134661" target="_blank" rel="noopener">Raven Underwood</a> (CC BY 2.0).';
async function loadDemoPhotos() {
  const out = {};
  await Promise.all(Object.entries(DEMO_PHOTOS).map(async ([k, url]) => {
    try {
      const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      out[k] = makePhoto(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side);
    } catch (e) { /* без фото пример тоже работает */ }
  }));
  return out;
}

// Пример с Рексом и Муркой, даты считаются от сегодняшнего дня. На сервер не отправляется.
function demoData(photos = {}) {
  const d = emptyData();
  d.demo = true;
  const rex = { id: uid(), name: 'Рекс', kind: 'dog', breed: 'Бигль', birth: iso(addMonths(T, -53)), color: 0, photo: photos.rex || '', chip: '643094100212345', sterile: 'no', allergy: 'Курица в корме', ts: 0 };
  const mura = { id: uid(), name: 'Мурка', kind: 'cat', breed: 'Британская', birth: iso(addMonths(T, -74)), color: 1, photo: photos.mura || '', sterile: 'yes', ts: 0 };
  d.pets.push(rex, mura);
  const rec = (pet, type, title, date, months, note = '', cost = 0) => d.records.push({ id: uid(), pet: pet.id, type, title, date: iso(date), months, note, cost, by: '', snooze: null, created: Date.now(), ts: 0 });
  rec(rex, 'vaccine', 'Комплексная прививка', addDays(addMonths(T, -12), 12), 12, '', 1800);
  rec(rex, 'vaccine', 'Бешенство', addDays(addMonths(T, -12), 40), 12);
  rec(rex, 'treatment', 'Клещи и блохи', addDays(T, -64), 1, 'Капли на холку');
  rec(rex, 'treatment', 'Клещи и блохи', addDays(T, -34), 1, 'Капли на холку', 650);
  rec(rex, 'visit', 'Осмотр', addDays(T, -120), 0, 'Всё хорошо, зубы в порядке', 1500);
  rec(rex, 'groom', 'Стрижка когтей', addDays(T, -25), 1, '', 400);
  rec(rex, 'treatment', 'Глисты', addDays(T, -80), 3, 'Таблетка');
  rec(mura, 'vaccine', 'Комплексная прививка', addDays(addMonths(T, -12), 75), 12);
  rec(mura, 'treatment', 'Глисты', addDays(T, -150), 6, 'Таблетка');
  rec(mura, 'treatment', 'Блохи', addDays(T, -82), 3, 'Капли на холку', 550);
  rec(mura, 'groom', 'Чистка ушей', addDays(T, -40), 2);
  const bub = { id: uid(), name: 'Бублик', kind: 'dog', breed: 'Такса', birth: iso(addMonths(T, -14)), color: 2, photo: photos.bub || '', ts: 0 };
  d.pets.push(bub);
  rec(bub, 'vaccine', 'Комплексная прививка', addDays(addMonths(T, -12), 12), 12, '', 1700);
  d.records.push({ id: uid(), pet: bub.id, type: 'visit', title: 'Чешет ухо', date: iso(addDays(T, -3)), months: 0, note: '', cost: 1500, concl: 'Наружный отит правого уха.', meds: 'Отипакс по 3 капли в правое ухо 2 раза в день, 7 дней.', nextDate: iso(addDays(T, 10)), by: '', snooze: null, created: Date.now(), ts: 0 });
  d.records.push({ id: uid(), pet: bub.id, type: 'course', title: 'Отипакс', date: iso(addDays(T, -3)), months: 0, note: '3 капли в правое ухо', cost: 0, days: 7, perDay: 2, marks: { [iso(addDays(T, -3))]: 2, [iso(addDays(T, -2))]: 2, [iso(addDays(T, -1))]: 2, [iso(T)]: 1 }, stopped: '', by: '', snooze: null, created: Date.now(), ts: 0 });
  [7.1, 7.4, 7.6, 7.8].forEach((v, i, a) => d.weights.push({ id: uid(), pet: bub.id, date: iso(addDays(addMonths(T, -(a.length - 1 - i)), -5)), kg: v, ts: 0 }));
  [11.2, 11.5, 11.4, 11.8, 12.1, 12.0, 12.4, 12.6].forEach((v, i, a) => d.weights.push({ id: uid(), pet: rex.id, date: iso(addDays(addMonths(T, -(a.length - 1 - i)), -3)), kg: v, ts: 0 }));
  [4.6, 4.7, 4.9, 5.0, 5.2, 5.1, 5.3].forEach((v, i, a) => d.weights.push({ id: uid(), pet: mura.id, date: iso(addDays(addMonths(T, -(a.length - 1 - i)), -9)), kg: v, ts: 0 }));
  return d;
}

// ---------- Сервер ----------
async function request(method, path, body, { legacyToken, expectedDevice } = {}) {
  const headers = { 'content-type': 'application/json', 'x-hvostik-client':'3' };
  if (legacyToken) headers.authorization = 'Bearer ' + legacyToken;
  if (expectedDevice) headers['x-hvostik-device'] = expectedDevice;
  const controller = new AbortController();
  // Срок включает и чтение тела. Зависший ответ не должен навсегда занять блокировку.
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(Object.assign(new Error('timeout'), { status: 0 }));
    }, 15000);
  });
  const send = async () => {
    const res = await fetch(path, { method, headers, signal: controller.signal, credentials: 'same-origin',
      cache: 'no-store', body: body ? JSON.stringify(body) : undefined });
    let data;
    try { data = await res.json(); } catch { data = null; }
    if (!res.ok) {
      throw Object.assign(new Error(data?.error || 'http'), { status: res.status, code: data?.error, index: data?.index });
    }
    if (!data || typeof data !== 'object') throw new Error('incomplete');
    return data;
  };
  try { return await Promise.race([send(), timeout]); }
  catch (e) {
    if (e.status !== undefined || e.message === 'incomplete') throw e;
    throw Object.assign(new Error('offline'), { status: 0 });
  } finally { clearTimeout(timer); }
}

// Cookie общая для вкладок. Запросы и переходы между журналами используют одну блокировку.
let sessionQueue = Promise.resolve();
function withSession(action) {
  const run = () => navigator.locks ? navigator.locks.request(SYNC_KEY, action) : action();
  const next = sessionQueue.then(run);
  sessionQueue = next.catch(() => {});
  return next;
}

function checkSessionKey(expected) {
  if (sessionKey(meta) !== expected || sessionKey(loadMeta()) !== expected) {
    throw Object.assign(new Error('session_changed'), { status: 409, code: 'session_changed' });
  }
}

function handleSessionError(err) {
  if (!meta || (err.status !== 401 && err.code !== 'session_changed')) return;
  if (err.code === 'session_revoked') {
    revoked();
    render();
  } else {
    sessionUnavailable = true;
    if (sheet?.resumed) closeSheet();
    setSync('expired');
    safeRender();
  }
}

async function api(method, path, body) {
  const expected = sessionKey(meta);
  return withSession(async () => {
    checkSessionKey(expected);
    try {
      let expectedDevice;
      if (path !== '/api/push/key') {
        if (!meta) throw Object.assign(new Error('session_required'), { status: 401, code: 'session_required' });
        expectedDevice = await verifySession();
      }
      const result = await request(method, path, body, { expectedDevice });
      checkSessionKey(expected);
      return result;
    } catch (err) {
      checkSessionKey(expected);
      handleSessionError(err);
      throw err;
    }
  });
}

function defaultDeviceName() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Mac/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Компьютер';
  return 'Устройство';
}

function journalMeta(r) {
  return initialMeta({journalId:r.journalId,deviceId:r.deviceId,name:r.name || defaultDeviceName(),
    family:{role:r.role,participantId:r.participantId,rightsRev:r.rightsRev,proposed:r.proposed||null}});
}

async function exchangeSession() {
  if (meta && meta.token) {
    const saved = loadMeta();
    // Пока вкладка ждала блокировку, другая вкладка могла уже обменять тот же ключ.
    if (saved && sessionKey(saved) === storedSession && saved.journalId && !saved.token) {
      delete meta.token;
      meta.journalId = saved.journalId;
      return;
    }
    let exchanged;
    try {
      exchanged = await request('POST', '/api/session/exchange', null, { legacyToken: meta.token });
    } catch (err) {
      if (err.code === 'legacy_closed') {
        delete meta.token;
        meta.legacyClosed = true;
        persist();
        handleSessionError(err);
      }
      throw err;
    }
    if (!exchanged.ok || !exchanged.journalId) throw new Error('invalid_session');
    delete meta.token;
    meta.journalId = exchanged.journalId;
    meta.deviceId = exchanged.deviceId;
    persistOrThrow();
  }
}

async function verifySession() {
  await exchangeSession();
  if (meta.legacyClosed) throw Object.assign(new Error('legacy_closed'), { status: 401, code: 'legacy_closed' });
  const expectedDevice = meta.deviceId;
  const session = await request('GET', '/api/session', null, { expectedDevice });
  if (!expectedDevice || session.journalId !== meta.journalId || session.deviceId !== expectedDevice) {
    throw Object.assign(new Error('session_required'), { status: 401, code: 'session_required' });
  }
  sessionUnavailable = false;
  return expectedDevice;
}

function connectStart(kind) {
  // Никаких кодов приглашения или восстановления на диске. Метка позволяет
  // узнать именно этот запрос, если браузер успел принять cookie до обрыва.
  connecting = { kind, id: uid() };
  persistOrThrow();
  return connecting.id;
}
function connectFinish(result) {
  if (!connecting || !okId(result?.deviceId) || !okId(result?.journalId)) throw new Error('incomplete');
  const next = journalMeta(result), own = connecting.kind === 'create', wasDemo = !!db.demo;
  recoveryOnce = null;
  if (connecting.kind === 'create') {
    if (db.demo || !db.pets.length || meta) throw new Error('session_changed');
    next.setupDone = false;
    recoveryOnce = result.recoveryKey || null;
    for (const [kind,list] of Object.entries(LIST)) for (const e of db[list]) {
      if (!e.ts) e.ts = Date.now();
      next.pending[objectKey(kind, e.id)] = newPending(e.ts, false, 0, null);
    }
  } else if (meta && meta.journalId === result.journalId) {
    for (const key of ['cursor','versions','pending','upgrading','previousData','keepPrevious','deleteFiles','restoring','restoreReceipt','missing','removedPets','entryTag','more','coursePair','claimQueue']) {
      if (Object.hasOwn(meta, key)) next[key] = meta[key];
    }
  } else {
    if (waiting() || db.repairs?.length || (!meta && !db.demo && db.pets.length)) throw new Error('local_pending');
    db = emptyData();
  }
  connecting = null;
  meta = next;
  sessionUnavailable = false;
  persistOrThrow();
  if (own) {
    bindLocal(scope());
    bindFiles(scope()).catch(()=>toast('Локальные документы не перенеслись. Проверьте архив на этом устройстве.'));
  }
  if (wasDemo) clearLocal('demo');
}
async function recoverConnection() {
  const { id: requestId, kind } = connecting;
  let current;
  try { current = await request('GET','/api/session'); }
  catch (e) { if (e.status !== 401) throw e; }
  if (connecting?.id !== requestId) throw new Error('session_changed');
  if (current?.connectionId === requestId) {
    connectFinish(current);
    if (kind === 'join' && currentRoute().name === 'join') {
      location.replace('#/');
      toast('Подключение подтверждено. Загружаем общий журнал.');
    }
    return true;
  }
  connecting = null;
  persistOrThrow();
  if (kind === 'join' && currentRoute().name === 'join') {
    formError('join-err', 'Подключение не подтверждено. Если код уже использован, попросите новое приглашение.');
  }
  return false;
}

async function ensureJournal() {
  if (storageBlocked) return false;
  if (connecting && await recoverConnection()) return true;
  if (db.demo) return false;
  if (meta) {
    await verifySession();
    // Вкладка могла закрыться во время выхода. Снимаем блокировку ввода,
    // только если сервер подтвердил, что сеанс всё ещё действителен.
    if (meta.leaving) {
      delete meta.leaving;
      persistOrThrow();
    }
    return true;
  }
  let session;
  try {
    session = await request('GET', '/api/session');
  } catch (err) {
    if (!['session_required', 'session_revoked', 'session_expired'].includes(err.code)) throw err;
  }
  if (session) {
    if (db.demo || db.repairs?.length) return false;
    if (db.pets.length) {
      // Не отправляем неподтверждённый локальный журнал другому владельцу.
      setSync('unlinked');
      return false;
    }
    meta = journalMeta(session);
    persistOrThrow();
  } else {
    if (db.demo || !db.pets.length) return false;
    const connectionId = connectStart('create');
    const r = await request('POST', '/api/journal', { name: defaultDeviceName(), connectionId });
    if (connecting?.id !== connectionId) return false;
    connectFinish(r);
  }
  sessionUnavailable = false;
  return true;
}

// Состояние синхронизации: idle | syncing | ok | offline | error | expired
const syncEncoder = new TextEncoder();
let syncStatus = 'idle', syncing = false, syncAgain = false, syncTimer = null;
let retryCount = 0, batchLimit = 100;
function setSync(s) {
  syncStatus = s;
  refreshFeedback();
  showLogStatus();
  document.querySelectorAll('[data-sync-status]').forEach(el => {
    el.textContent = syncText();
    el.dataset.state = syncStatus;
    el.hidden = !syncProblem();
  });
}
function syncText() {
  if (storageBlocked) return 'Журнал не перезаписан';
  if (meta?.leaving) return 'Проверяем отключение устройства';
  if (syncStatus === 'unlinked') return 'Проверьте подключение к семье';
  if (sessionUnavailable) return 'Подключитесь к журналу снова';
  if (meta?.more) return 'Журнал загружен частично';
  if (syncStatus === 'offline') return waiting() || (!meta && db.pets.length) ? 'На устройстве · ждёт отправки' : 'Нет связи';
  if (syncStatus === 'update') return 'Нужно обновить приложение и сервер';
  if (syncStatus === 'error') return waiting() ? 'Ждёт отправки · повторим' : 'Нет ответа · повторим';
  if (syncStatus === 'review') return 'Нужна сверка';
  if (waiting()) return 'Ждёт отправки';
  if (syncStatus === 'syncing') return 'Получаем изменения…';
  return 'Сохранено';
}
function scheduleSync(delay = 600) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(sync, delay);
}
function retrySync() {
  const ms = Math.min(60000, 1500 * (2 ** Math.min(retryCount++, 6)));
  scheduleSync(ms);
}

function buildBatches(all = false) {
  let changes = [];
  const batches = [changes];
  if (meta.upgrading) return batches;
  let bytes = 0, photos = 0;
  // Сначала освобождаем место и удаляем дочерние записи. Родителей создаём первыми.
  const rank = ([k,p]) => p.deleted ? (k.startsWith('pet:') ? 1 : 0) : (k.startsWith('pet:') ? 2 : 3);
  const entries = Object.entries(meta.pending).filter(([,p]) => !p.conflict && !p.error);
  entries.sort((a,b) => rank(a) - rank(b));
  const indices = {};
  for (const [k,p] of entries) {
    const [kind, id] = k.split(':');
    const change = { kind, id, ts: p.ts, base: p.base, op: p.op };
    if (p.deleted) change.deleted = true;
    else {
      const byId = indices[kind] ||= new Map(db[LIST[kind]].map(r => [r.id, r]));
      const ent = byId.get(id);
      // Отсутствие объекта НИКОГДА не подменяем удалением.
      if (!ent || ent.ts !== p.ts || !CLEAN[kind](ent)) {
        p.error = 'invalid_local';
        continue;
      }
      // Отсутствие связи не блокирует ввод. Новая правка не должна менять
      // тело запроса, который уже подготовлен под другим номером.
      change.data = structuredClone(ent);
    }
    const size = syncEncoder.encode(JSON.stringify(change)).byteLength;
    const photo = kind === 'pet' && change.data?.photo;
    if (changes.length && (changes.length >= batchLimit || bytes + size > 700000 || (photo && photos >= 2))) {
      if (!all) break;
      changes = [];
      batches.push(changes);
      photos = 0;
      bytes = 0;
    }
    if (photo) photos++;
    bytes += size;
    changes.push(change);
  }
  return batches;
}

// Получаем все более свежие версии перед заменой. При обрыве между частями
// семейный журнал не меняется. Если пропал последний ответ, обычное чтение
// подтвердит уже записанные операции, не устанавливая старую копию заново.
async function sendRestoration(expected) {
  const batches = buildBatches(true);
  const count = batches.reduce((n, batch) => n + batch.length, 0);
  if (!count || count !== waiting()) { persistOrThrow(); return false; }
  const since = meta.cursor, id = uid();
  // Фиксируем до первой отправки. Если ответ на последнюю часть потерян,
  // проверим квитанцию даже после того, как другой участник изменит строку.
  meta.restoreReceipt = batches[0][0].op;
  for (const p of Object.values(meta.pending)) {
    p.submitted = true;
    delete p.afterRestore;
  }
  persistOrThrow();
  let start = 0;
  for (const changes of batches) {
    checkSessionKey(expected);
    let response;
    try {
      response = await api('POST', '/api/sync', {
        protocol: 2, since, changes, restore: { id, start, count }
      });
    } catch (e) {
      if ([400,413].includes(e.status)) {
        const c = changes[e.index ?? 0];
        const p = c && meta?.pending[objectKey(c.kind,c.id)];
        if (p?.op === c?.op && p) {
          p.error = e.code || 'bad_change';
          persistOrThrow();
          return false;
        }
      }
      throw e;
    }
    start += changes.length;
    if (response.protocol !== 2 || response.staged !== start || response.restored !== (start === count)) {
      throw new Error('incomplete');
    }
  }
  return true;
}

function putEntity(kind, id, value) {
  const list = db[LIST[kind]], i = list.findIndex(x => x.id === id);
  if (!value) {
    if (i < 0) return false;
    if (kind === 'pet' && meta) (meta.removedPets ||= {})[id] = list[i];
    list.splice(i, 1);
  } else if (i < 0) list.push(value);
  else if (equivalent(list[i],value)) return false;
  else list[i] = value;
  return true;
}

function applyRemote(it, sent, applied, restored) {
  const { kind, id, rev } = it;
  if (!Object.hasOwn(LIST, kind) || !okId(id) || !Number.isSafeInteger(rev) || rev < 1
      || !Number.isSafeInteger(it.ts) || typeof it.deleted !== 'boolean') throw new Error('incomplete');
  const remote = it.deleted ? null : CLEAN[kind]({ ...it.data, id, ts: it.ts });
  if (!it.deleted && (!remote || (it.data.id !== undefined && it.data.id !== id)
      || (remote.events && (!validEventLinks(remote.events)
        || (remote.type === 'course' && !equivalent(remote.marks, it.data.marks)))))) {
    throw new Error('unreadable_item');
  }
  const k = objectKey(kind, id), p = meta.pending[k];
  const known = meta.versions[k] || 0;
  const accepted = sent && (applied.has(sent.op) || it.op === sent.op);
  if (p && ((accepted && p.op === sent.op) || (p.submitted && restored) || it.op === p.op)) delete meta.pending[k];
  if (known >= rev) return false;
  meta.versions[k] = rev;
  if (meta.missing?.includes(k)) meta.missing = meta.missing.filter(key => key !== k);
  if (!meta.pending[k]) return putEntity(kind, id, remote);
  // Ответ на предыдущую правку может прийти уже после следующей. Сохраняем
  // именно новую очередь, теперь относительно подтверждённой версии.
  const mine = p.deleted ? null : dataFor(db, kind, id);
  if (!mine && !p.deleted) {
    p.conflict = { remote };
    return true;
  }
  const ownPrior = p.earlier?.includes(it.op);
  let base = accepted ? (sent.deleted ? null : CLEAN[kind](sent.data)) : ownPrior ? remote : p.previous;
  if (restored && Object.hasOwn(p, 'afterRestore')) base = p.afterRestore;
  if (!accepted && !ownPrior && p.earlier?.length && equivalent(mine, base, true)) {
    // Намеренный возврат к прежнему значению тоже является правкой.
    base = undefined;
  }
  if (!accepted && !ownPrior && p.legacy?.marks && mine?.type === 'course' && remote?.type === 'course') {
    const days = legacyDifferences(p.legacy, remote);
    if (days.length) {
      p.conflict = { remote, days, decisions: {} };
      delete p.error;
      return true;
    }
  }
  const result = compareChanges(kind,base, mine ? CLEAN[kind](mine) : null, remote);
  if (result.conflict) {
    p.conflict = { remote, fields: result.fields };
    delete p.error;
    return true;
  }
  if (equivalent(result.value, remote, true)) {
    delete meta.pending[k];
    return putEntity(kind, id, remote) || !!p.conflict;
  }
  const value = result.value;
  if (value) value.ts = p.ts;
  meta.pending[k] = newPending(p.ts, !value, rev, remote);
  if (p.restoring) meta.pending[k].restoring = true;
  if (p.earlier?.length) meta.pending[k].earlier = p.earlier;
  return putEntity(kind, id, value) || !!p.conflict;
}

// Дожидаемся подтверждения удаления питомца. Отклонённая операция
// оставляет локальные документы связанными с прежней карточкой.
function finishPetDeletes() {
  if (meta.more || !meta.deleteFiles) return;
  for (const id of Object.keys(meta.deleteFiles)) {
    if (meta.pending[objectKey('pet',id)]) continue;
    if (!petById(id)) purgeFiles(scope(),id).catch(purgeWarning);
    delete meta.deleteFiles[id];
  }
  if (!Object.keys(meta.deleteFiles).length) delete meta.deleteFiles;
}
function restrictOwnerTasks(confirmedDenied=false) {
  if (!confirmedDenied && manages(meta)) return;
  const questions=new Map(db.records.filter(r=>r.ext?.visitQuestions?.length)
    .map(r=>[objectKey('record',r.id),r.ext.visitQuestions]));
  for (const [k,p] of Object.entries(meta.pending)) {
    if ((meta.restoring && p.restoring) || (p.deleted && k.startsWith('pet:')) ||
        (questions.has(k) && !equivalent(questions.get(k),p.previous?.ext?.visitQuestions))) p.error='owner_required';
  }
}
function receiveRights(rights) {
  if (!meta || !rights || equivalent(meta.family,rights)) return false;
  const lost=manages(meta)&&rights.role==='family';
  meta.family=rights;
  restrictOwnerTasks();
  if (lost) {
    recoveryOnce=null;
    meta.setupDone=true;
    if (sheet && ['recovery','invite','confirm','helper'].includes(sheet.kind)) closeSheet();
    toast('Права владельца переданы. Доступ к управлению закрыт.');
  }
  return true;
}

function applyPage(res, changes, since, receipt, checkOps) {
  if (receipt !== meta.restoreReceipt || (receipt && typeof res.restoreCommitted !== 'boolean')) {
    throw new Error('incomplete');
  }
  if (res.protocol !== 2) throw new Error('update_required');
  if (!Number.isSafeInteger(res.cursor) || res.cursor < since || typeof res.more !== 'boolean'
      || (res.more && res.cursor <= since) || !Array.isArray(res.items) || !Array.isArray(res.applied)
      || !Array.isArray(res.members) || !res.me || res.me.id !== meta.deviceId) throw new Error('incomplete');
  // В начале идут строки страницы, затем — ответы для отдельных операций
  // за её пределами. Ответы не должны сдвинуть курсор через пропущенную строку.
  const length = res.pageCount;
  if (!Number.isInteger(length) || length < 0 || length > 1000 || length > res.items.length
      || (length ? res.items[length - 1]?.rev !== res.cursor : res.cursor !== since || res.more)) {
    throw new Error('incomplete');
  }
  if (checkOps) {
    const requested = new Set(checkOps);
    if (!Array.isArray(res.checked) || res.checked.some(op => !requested.has(op))) throw new Error('incomplete');
    const accepted = new Set(res.checked);
    for (const p of Object.values(meta.pending)) {
      if (!p.prior || !requested.has(p.prior.op)) continue;
      if (accepted.has(p.prior.op)) p.previous = p.prior.value;
      delete p.prior;
    }
  }
  const sent = new Map(changes.map(c => [objectKey(c.kind,c.id), c]));
  const applied = new Set(res.applied), seen = new Set();
  if (applied.size !== res.applied.length || res.applied.some(op => !changes.some(c => c.op === op))) {
    throw new Error('incomplete');
  }
  let changed = false;
  for (const [i,it] of res.items.entries()) {
    const k = objectKey(it.kind, it.id);
    if (seen.has(k) || (i < length ? it.rev <= (i ? res.items[i - 1].rev : since) : !sent.has(k))) {
      throw new Error('incomplete');
    }
    seen.add(k);
    if (applyRemote(it, sent.get(k), applied, receipt && res.restoreCommitted)) changed = true;
    sent.delete(k);
  }
  // Неполный ответ не подтверждает пакет, даже если сеть вернула HTTP 200.
  if (sent.size) throw new Error('incomplete');
  meta.cursor = Math.max(meta.cursor, res.cursor);
  if (!res.more) meta.lastReceived=Date.now();
  // Последняя страница может состоять из уже известных строк. В этом
  // случае тоже возвращаем доступ к полной копии и действиям с журналом.
  if (!!meta.more !== res.more) changed = true;
  meta.more = res.more;
  if (!equivalent(meta.members, res.members)) changed = true;
  if (receiveRights(res.family)) changed=true;
  restrictOwnerTasks();
  meta.members = res.members;
  meta.name = res.me.name;
  if (!res.more) {
    delete meta.upgrading;
    if (receipt) delete meta.restoreReceipt;
    if (meta.restoring && !waiting()) {
      delete meta.restoring;
      if (!meta.keepPrevious) delete meta.previousData;
      changed = true;
    }
    if (meta.removedPets) for (const id of Object.keys(meta.removedPets)) {
      if (petById(id) || ![...db.records,...db.weights].some(r => r.pet === id)) delete meta.removedPets[id];
    }
  }
  return changed;
}

async function sync() {
  if (storageBlocked || (db.demo && !connecting)) return;
  if (syncing) { syncAgain = true; return; }
  clearTimeout(syncTimer);
  if (navigator.onLine === false) { setSync('offline'); return; }
  syncing = true;
  let changed = false;
  const before = sessionKey(meta);
  let expected = before;
  try {
    const ready = await withSession(async () => {
      checkSessionKey(before);
      const ready = await ensureJournal();
      expected = sessionKey(meta);
      return ready;
    });
    if (!ready) return;
    checkSessionKey(expected);
    changed = before !== expected;
    setSync('syncing');
    for (let round = 0; round < 50; round++) {
      if (refreshSnapshot()) changed = true;
      checkSessionKey(expected);
      const prior = Object.values(meta.pending).filter(p => p.prior).map(p => p.prior.op);
      const checkOps = prior.length ? prior.slice(0, 10000) : undefined;
      const since=meta.cursor, batches=meta.restoring || checkOps ? [[]] : buildBatches();
      let changes=batches[0], courseMerge;
      if (meta.coursePair && !meta.restoring && !checkOps) {
        const pair=batches.flat().filter(c=>c.kind==='record' && meta.coursePair.includes(c.id));
        if (pair.length===2) { changes=pair; courseMerge=true; }
        else if (!meta.coursePair.some(id=>meta.pending[objectKey('record',id)])) delete meta.coursePair;
        else changes=changes.filter(c=>c.kind!=='record'||!meta.coursePair.includes(c.id));
      }
      const receipt = meta.restoreReceipt;
      let res;
      try {
        res = await api('POST', '/api/sync', { protocol: 2, since, changes, restoreReceipt: receipt, checkOps, courseMerge });
      } catch (e) {
        checkSessionKey(expected);
        if (changes.length > 1 && e.status === 413 && ['echo_too_big', 'too_big', 'journal_full'].includes(e.code)) {
          batchLimit = Math.ceil(changes.length / 2);
          continue;
        }
        // Не позволяем одной ошибочной строке задержать все остальные.
        const bad = changes[e.index ?? (changes.length === 1 ? 0 : -1)];
        if (bad && [400,409,413].includes(e.status) && ['item_too_big','bad_change','invalid_photo',
            'journal_full','op_conflict','missing_item','invalid_local','bad_photo','too_big'].includes(e.code)) {
          const pending = meta.pending[objectKey(bad.kind,bad.id)];
          if (pending?.op === bad.op) {
            pending.error = e.code;
            persistOrThrow();
            changed = true;
          }
          continue;
        }
        throw e;
      }
      checkSessionKey(expected);
      if (refreshSnapshot()) changed = true;
      try {
        if (applyPage(res, changes, since, receipt, checkOps)) changed = true;
        if (courseMerge) delete meta.coursePair;
        persistOrThrow();
      } catch (e) {
        // Никогда не подтверждаем страницу только в памяти.
        adopt(committed, storedRaw);
        throw e;
      }
      if (meta.deleteFiles && !res.more) {finishPetDeletes();persistOrThrow();}
      if (Object.values(meta.pending).some(p => p.prior)) continue;
      if (!res.more && meta.restoring && waiting()) {
        if (Object.values(meta.pending).some(p => p.error || p.conflict) || !await sendRestoration(expected)) {
          changed = true;
          setSync('review');
          return;
        }
        continue;
      }
      if (!res.more && !Object.values(meta.pending).some(p => !p.error && !p.conflict)) {
        retryCount = 0;
        batchLimit = 100;
        if (meta.claimQueue?.length && !waiting()) {
          await flushClaims(expected);
          changed=true;
        }
        const needsReview = waiting() || db.repairs?.length || meta.missing?.length || firstReview();
        setSync(needsReview ? 'review' : 'ok');
        if (!waiting()) uploadPlan();
        fetchLog(currentRoute().name === 'notifications');
        return;
      }
    }
    // Новых порций больше, чем помещается в одну сессию. Уступаем интерфейсу.
    scheduleSync(350);
  } catch (e) {
    if (sessionKey(meta) === expected) {
      if (e.status === 401 || e.code === 'session_changed') handleSessionError(e);
      else if (e.code==='owner_required') {
        const rights=await api('GET','/api/family').catch(()=>({role:'family'}));
        if (!meta || sessionKey(meta)!==expected) return;
        receiveRights(rights);
        restrictOwnerTasks(true);
        if (meta.restoreReceipt) syncAgain=true;
        recoveryOnce=null; persist(); changed=true; setSync('review');
        toast('Для этой операции нужны права владельца. Изменения остались на устройстве.');
      }
      else if (e.code === 'update_required' || e.message === 'update_required') setSync('update');
      else {
        setSync(e.message === 'offline' ? 'offline' : 'error');
        retrySync();
      }
    }
  } finally {
    syncing = false;
    if (changed) safeRender();
    if (syncAgain) { syncAgain = false; scheduleSync(100); }
  }
}

// Устройство отключили или журнал удалили: локальные записи стираются, у остальных они остаются
function revoked() {
  clearJournal();
  toast('Это устройство отключили от семейного журнала. У остальных участников записи остались.');
}

function purgeWarning() {
  toast('Не удалось полностью удалить локальный архив. Закройте другие вкладки и откройте журнал заново для повторной попытки.');
}
function clearLocal(key) {
  const cleared=clearTextLocal(key);
  purgeFiles(key).catch(purgeWarning);
  return cleared;
}
function clearJournal() {
  clearLocal(scope());
  Object.assign(pv,{pet:null,q:'',from:'',to:'',dates:false});
  photoDraft = { key: '', value: '' };
  meta = null;
  db = emptyData();
  recoveryOnce = null;
  sessionUnavailable = false;
  // Запись маленького пустого снимка может быть заблокирована политикой
  // браузера. При отзыве удаляем только данные отключённого сеанса.
  connecting = null;
  const owner = storedSession;
  if (!persist() && storedSession === owner) {
    try {
      if (sessionKey(loadMeta()) === owner) {
        discardLegacy();
        localStorage.removeItem(SNAPSHOT);
      }
    } catch { storageBlocked = 'read'; }
    adopt({ format: 2, db: emptyData(), meta: null }, null);
  }
  closeSheet();
  location.hash = '#/';
}

async function joinJournal(code, name, expected) {
  return withSession(async () => {
    checkSessionKey(expected);
    // Утерянный ответ мог уже установить cookie. Не затираем метку первой попытки.
    if (connecting?.kind === 'join' && await recoverConnection()) return {};
    if ((!meta && !db.demo && db.pets.length) || db.repairs?.length) {
      throw Object.assign(new Error('local_pending'), { code: 'local_pending' });
    }
    const onlyJournal = waiting() ? meta.journalId : undefined;
    const connectionId = connectStart('join');
    let joined;
    try {
      joined = await request('POST', '/api/join', { code, name, connectionId, onlyJournal });
      if (connecting?.id !== connectionId || (onlyJournal && joined.journalId !== onlyJournal)) throw new Error('session_changed');
      connectFinish(joined);
    } catch (e) {
      if (e.status >= 400 && e.status < 500) {
        connecting = null;
        persistOrThrow();
        if (onlyJournal && e.code === 'bad_code') e.code = 'local_pending';
      } else scheduleSync();
      throw e;
    }
    closeSheet();
    return joined;
  });
}

async function disconnectJournal(method, path, original) {
  const expected = sessionKey(original.meta);
  await withSession(async () => {
    refreshSnapshot();
    checkSessionKey(expected);
    const guard = () => {
      refreshSnapshot();
      checkSessionKey(expected);
      if (connecting || (method === 'POST' && (waiting() || db.repairs?.length || meta.restoring))) {
        throw new Error('local_pending');
      }
      if (!equivalent(db, original.db) || !equivalent(meta.pending, original.meta.pending)) {
        throw new Error('changed_journal');
      }
    };
    try {
      guard();
      const expectedDevice = await verifySession();
      guard();
      // Устройство может открыть несколько вкладок. Помечаем выход в общем
      // снимке до запроса. При отказе записи сам запрос не отправляется.
      meta.leaving = true;
      persistOrThrow();
      const body = method === 'DELETE' ? { revision: original.meta.cursor } : null;
      const result = await request(method, path, body, { expectedDevice });
      if (!result.ok) throw new Error('incomplete');
    } catch (err) {
      checkSessionKey(expected);
      handleSessionError(err);
      if (meta?.leaving) scheduleSync(150);
      throw err;
    }
    clearJournal();
  });
}

// ---------- Напоминания (Web Push) ----------
// Сроки считает приложение: после каждой синхронизации отправляет на сервер план «какого числа о чём напомнить».
// Сервер раз в час проверяет, у кого наступил выбранный час, и присылает уведомление о делах на сегодня.
// На iPhone уведомления работают, только если Хвостик открыт с экрана «Домой» (iOS 16.4 и новее).
const INSTALL_KEY = 'hvostik:install-seen';
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = /Android/.test(navigator.userAgent);
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
let installPrompt = null; // Android Chrome: системное окно «Установить приложение»
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; });

const pushOn = () => !!meta?.push && !db.demo && pushSupported() && Notification.permission === 'granted'
  && (!isIOS || isStandalone());
const remindWord = () => pushOn() ? 'Следующий срок —' : 'Покажем на главной';

// Для всех устройств один горизонт, независимо от того, кто последним
// прислал план. В UTC−12 вчерашняя дата ещё может быть сегодняшней.
function sharedPlan() {
  const oldest = parseIso(new Date(Date.now() - 12 * 3600000).toISOString().slice(0, 10));
  const first = iso(oldest), out = [];
  const add = (day, pet, text, courseId) => {
    if (day >= first) out.push({ day, petId: pet.id, pet: pet.name, text,...(courseId?{courseId}:{}) });
  };
  for (const u of upcomingAt(db, oldest)) {
    const p = petById(u.pet), last = parseIso(u.date);
    const what = u.type === 'visit' ? `повторный приём у врача (${u.title})` : u.title;
    const dates = [u.next];
    if (parseSeason(u.season)) {
      // На границе сезона в разных поясах ещё нужны оба срока.
      const eastern = dueDate(last, u, addDays(oldest, 2));
      if (+eastern !== +u.next) dates.push(eastern);
    }
    for (const date of dates) {
      for (const [offset, prefix] of [[-1, 'Завтра'], [0, 'Сегодня'], [3, 'Просрочено на 3 дня'], [7, 'Просрочено на неделю']]) {
        const d = addDays(date, offset);
        if (offset > 0 && +dueDate(last, u, d) !== +date) continue;
        add(iso(d), p, `${prefix}: ${what}`);
      }
    }
  }
  for (const c of db.records) {
    if (c.type !== 'course' || c.stopped) continue;
    const p = petById(c.pet);
    if (!p) continue;
    const reviews = new Set(c.events ? courseState(c).reviews.map(r => r.day) : []);
    const start = parseIso(c.date);
    for (let i = Math.max(0, diffDays(oldest, start)); i < c.days; i++) {
      const day = iso(addDays(start, i)), taken = c.marks?.[day] || 0;
      if (reviews.has(day)) add(day, p, `${c.title} — сверьте отметки`);
      else if (taken < c.perDay) add(day, p, `${c.title}, ${timesText(c.perDay)}`,c.ext?.slots?c.id:undefined);
    }
  }
  // На границе 400 пунктов язык телефона не должен менять состав плана.
  const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  out.sort((a, b) => compare(a.day, b.day) || compare(a.petId, b.petId) || compare(a.text, b.text));
  return { items: out.slice(0, 400), incompleteFrom: out[400]?.day };
}

// Просмотр ограничен местными сутками, общий план хранит также дни других поясов.
function pushPlan(plan = sharedPlan()) {
  const today = iso(T);
  return plan.items.filter(it => it.day >= today);
}
let planBusy = false, planAgain = false;
async function uploadPlan(force) {
  if (!meta || db.demo || meta.more || meta.upgrading || meta.restoring || meta.leaving || waiting()
      || db.repairs?.length || meta.missing?.length) return;
  if (planBusy) { planAgain = true; return; }
  const expected = sessionKey(meta), revision = meta.cursor;
  const { items } = sharedPlan(), body = JSON.stringify(items);
  // Между двумя одинаковыми местными планами другой телефон мог
  // отправить свою версию. Повтор безопасен и подтверждает новую ревизию.
  if (!force && revision === meta.planRevision && body === meta.planSent) return;
  planBusy = true;
  try {
    const res = await api('POST', '/api/push/plan', { items, revision });
    checkSessionKey(expected);
    // Старый обработчик возвращал только число пунктов и терял petId.
    // Не запоминаем такой ответ как успешное обновление нового расписания.
    if (res.revision !== revision) { setSync('update'); return; }
    if (res.count === items.length && revision === meta.cursor) {
      const updated = meta.planSent !== body || meta.planRevision !== revision;
      meta.planSent = body;
      meta.planRevision = revision;
      if (persist() && updated && currentRoute().name === 'notifications') safeRender();
    }
  } catch (e) {
    if (e.code === 'stale_plan' && sessionKey(meta) === expected) scheduleSync();
  } finally {
    planBusy = false;
    if (planAgain) { planAgain = false; uploadPlan(true); }
  }
}

// При открытии истории сверяем её с сервером. В фоне проверяем раз в 10 минут.
let logBusy = false, logUnavailable = false, pushChange = 0;
// Черновик до нажатия «Включить» или для повтора после ошибки. Другой журнал его не наследует.
let pushEdit = null;
const pushDraft = () => pushEdit?.owner === sessionKey(meta) ? pushEdit : null;

function readPushSettings({ subscription, hideDetails, timedEnabled,birthdayEnabled }) {
  // В старой истории нет поля subscription. Пропуск поля не означает отзыв.
  if (subscription !== null && (!Number.isInteger(subscription?.hour) || subscription.hour < 0
      || subscription.hour > 23)) return false;
  if (typeof hideDetails !== 'boolean' && !(subscription === null && hideDetails === undefined)) return false;
  const clockSet=typeof timedEnabled==='boolean' && (meta.timedEnabled!==timedEnabled||meta.timedUnconfirmed);
  const bdaySet=typeof birthdayEnabled==='boolean' && (meta.birthdayEnabled!==birthdayEnabled||meta.birthdayUnconfirmed);
  const updated = clockSet || bdaySet || meta.push?.hour !== subscription?.hour || !!meta.hideDetails !== !!hideDetails || meta.pushUnconfirmed;
  if (!updated) return false;
  if (subscription) meta.push = { hour: subscription.hour };
  else delete meta.push;
  if (bdaySet) {meta.birthdayEnabled=!!subscription&&birthdayEnabled;delete meta.birthdayUnconfirmed;}
  if (clockSet) {meta.timedEnabled=!!subscription&&timedEnabled;delete meta.timedUnconfirmed;}
  meta.hideDetails = hideDetails === true;
  delete meta.pushUnconfirmed;
  return true;
}

const staleLog = () => logUnavailable || !navigator.onLine || syncStatus === 'offline' || syncStatus === 'error';
function showLogStatus() {
  const el = document.getElementById('log-status');
  if (!el) return;
  el.hidden = !logBusy && !staleLog();
  el.textContent = logBusy ? 'Обновляем историю…' : staleLog()
    ? 'Не удалось обновить историю. Проверьте связь и откройте уведомления снова.' : '';
}
async function fetchLog(force) {
  if (!meta || logBusy || (!force && !meta.pushUnconfirmed && Date.now() - (meta.logAt || 0) < 600e3)) return;
  const expected = sessionKey(meta), change = pushChange;
  logBusy = true;
  showLogStatus();
  try {
    const r = await api('GET', '/api/push/log');
    checkSessionKey(expected);
    const history = notificationHistory(r);
    const timedChanged=Array.isArray(r.timed) && JSON.stringify(meta.timed)!==JSON.stringify(r.timed);
    if (timedChanged) {meta.timed=r.timed;meta.timedLimited=r.timedLimited===true;}
    const changed = timedChanged || JSON.stringify(meta.pushLog || []) !== JSON.stringify(history.pushLog)
      || (meta.pushHistory ? JSON.stringify(meta.pushHistory) !== JSON.stringify(history.pushHistory)
        : history.pushHistory.rows.length > 0 || history.pushHistory.limited);
    Object.assign(meta, history);
    const edit = pushDraft();
    const settings = change === pushChange && !edit?.saving && readPushSettings(r);
    const recovered = logUnavailable;
    logUnavailable = false;
    meta.logAt = Date.now();
    if (persist() && (changed || settings || recovered)) {
      if (settings && edit?.error && meta.push?.hour === edit.hour
          && (edit.hideDetails === undefined || edit.hideDetails === meta.hideDetails)) pushEdit = null;
      safeRender();
    }
  } catch (e) {
    if (sessionKey(meta) === expected && !logUnavailable) {
      logUnavailable = true;
      if (currentRoute().name === 'notifications') safeRender();
    }
  } finally { logBusy = false; showLogStatus(); }
}
const lastLogAt = () => latestNotification(meta);
const hasNewLog = () => !!meta && lastLogAt() > (meta.logSeen || 0);

const b64uBytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
async function enablePush(hour, hideDetails) {
  const expected = sessionKey(meta), change = ++pushChange;
  const edit = pushEdit = { owner: expected, hour, hideDetails, saving: true };
  // Разрешение спрашиваем первым делом: iPhone показывает окно, только пока идёт нажатие на кнопку
  try {
    const permission = Notification.requestPermission();
    document.getElementById('toast').hidden = true;
    render();
    const perm = await permission;
    if (change !== pushChange) return;
    checkSessionKey(expected);
    if (perm !== 'granted') {
      edit.saving = false;
      safeRender();
      toast(perm === 'denied' ? 'Уведомления запрещены. Их можно разрешить в настройках телефона.' : 'Уведомления не включены');
      return;
    }
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const { key } = await api('GET', '/api/push/key');
      if (change !== pushChange) return;
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uBytes(key) });
    }
    checkSessionKey(expected);
    if (change !== pushChange) return;
    // При обрыве после записи прежний режим уже не подтверждён даже после перезапуска.
    meta.pushUnconfirmed = true;
    persistOrThrow();
    const r = await api('POST', '/api/push/subscribe', { ...sub.toJSON(), hour, hideDetails,
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone });
    checkSessionKey(expected);
    if (change !== pushChange) return;
    if (r.ok !== true || r.hour !== hour || typeof r.hideDetails !== 'boolean'
        || (hideDetails !== undefined && hideDetails !== r.hideDetails)) throw new Error('incomplete');
    meta.push = { hour };
    meta.hideDetails = r.hideDetails;
    delete meta.pushUnconfirmed;
    persistOrThrow();
    pushEdit = null;
    pushChange++;
    uploadPlan(true);
    safeRender();
    toast(`Напоминания на этом устройстве с ${hour}:00. ${r.hideDetails ? 'Кличка и дело скрыты.' : 'Кличка и дело видны.'}`);
  } catch (e) {
    if (change !== pushChange || sessionKey(meta) !== expected) return;
    edit.saving = false;
    edit.error = e.code === 'subscription_conflict'
      ? 'Подписка связана с прежним устройством. Отключите его в разделе «Семья» прежнего журнала и включите напоминания снова.'
      : 'Не удалось подтвердить настройки. Кличка и дело могут быть видны. Проверьте связь и повторите выбор.';
    if (currentRoute().name === 'settings') safeRender();
    toast('Не удалось подтвердить настройки напоминаний на этом устройстве.');
  }
}
async function chooseTimed(field) {
  const birth=field.id==='birthday-push',key=birth?'birthdayEnabled':'timedEnabled',pending=birth?'birthdayUnconfirmed':'timedUnconfirmed';
  if (!meta || !pushOn()) return;
  const expected=sessionKey(meta), enabled=field.checked, change=++pushChange;
  field.disabled=true;
  const current=()=>sessionKey(meta)===expected && pushChange===change;
  try {
    meta[pending]=true;
    persistOrThrow();
    const result=await api('POST',birth?'/api/push/birthday':'/api/push/timed',{enabled});
    if (!current()) return;
    if (result.enabled!==enabled) throw new Error('incomplete');
    meta[key]=enabled;
    delete meta[pending];
    persistOrThrow();
    pushChange++;
    toast(birth?(enabled?'Дни рождения включены на этом устройстве':'Дни рождения выключены'):
      enabled?'Сигналы по времени включены на этом устройстве':'Оставили ежедневную сводку');
    safeRender();
  } catch {
    if (!current()) return;
    field.checked=!!meta[key];
    field.disabled=false;
    toast('Проверяем настройку уведомлений. При отсутствии связи откройте уведомления позже.');
    fetchLog(true);
    safeRender();
  } finally {field.disabled=false;}
}
async function disablePush() {
  const expected = sessionKey(meta), change = ++pushChange;
  try {
    await api('POST', '/api/push/unsubscribe');
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    checkSessionKey(expected);
    if (change !== pushChange) return;
    if (sub) await sub.unsubscribe();
    checkSessionKey(expected);
    if (change !== pushChange) return;
    delete meta.push;
    delete meta.timedEnabled;
    delete meta.birthdayEnabled;delete meta.birthdayUnconfirmed;
    delete meta.timedUnconfirmed;
    persistOrThrow();
    pushChange++;
    pushEdit = null;
  } catch (e) {
    if (change !== pushChange || sessionKey(meta) !== expected) return;
    toast(e.status === 0 ? 'Нет связи с сервером. Попробуйте, когда появится интернет.' : 'Не получилось выключить напоминания.');
    return;
  }
  safeRender(); toast('Напоминания выключены');
}

// Первый заход с телефона в браузере: сразу предлагаем добавить на экран «Домой»
function offerInstall() {
  if (isStandalone() || !(isIOS || isAndroid) || window.top !== window) return;
  let seen = false;
  try { seen = localStorage.getItem(INSTALL_KEY) === '1'; } catch (e) { /* покажем */ }
  if (seen) return;
  sheet = { kind: 'install' };
  renderSheet();
}
function installSheet() {
  const share = '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>';
  const addIco = '<svg class="ico-inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8v8M8 12h8"/></svg>';
  const steps = isIOS
    ? [`В Safari нажмите «Поделиться» ${share}. Кнопка может быть в меню страницы`, `Прокрутите список и выберите «На экран „Домой“» ${addIco}`, 'Включите «Открыть как веб-приложение», если есть такой выбор. Нажмите «Добавить» и откройте Хвостик с экрана «Домой»']
    : ['Откройте меню ⋮ в Chrome', 'Выберите «Установить и создать ярлык» → «Установить». В некоторых версиях пункт называется «Установить приложение» или «Добавить на главный экран»', 'Откройте Хвостик с главного экрана'];
  const why = isIOS
    ? 'Чтобы включить напоминания на iPhone, сначала откройте Хвостик с экрана «Домой». Разрешение можно дать позже.'
    : 'Так Хвостик откроется как обычное приложение и сможет присылать уведомления о прививках, обработках и лекарствах.';
  const role = meta?.family?.role;
  let hint = 'Удобнее установить Хвостик до первой записи. Если откроется пустой журнал, вернитесь к исходному устройству и проверьте доступ в разделе «Семья».';
  if (!db.demo && (db.pets.length || meta)) {
    const next = {
      owner:'В исходном журнале откройте «Семья» → «Подключить своё устройство». Код даёт права владельца. Введите его только на своём устройстве.',
      family:'Попросите владельца в разделе «Семья» выбрать вас и нажать «Подключить ещё одно устройство». Введите полученный код.',
      legacy:'У семьи ещё равные права. Получите одноразовый код в разделе «Семья» исходного журнала. Этот код даст полный доступ.'
    }[role];
    hint = 'Если с экрана «Домой» открылся пустой журнал, не добавляйте питомцев повторно. ' +
      (next || 'В исходном журнале проверьте связь, дождитесь сохранения записей и откройте раздел «Семья».') +
      ' Вложения и личные заметки останутся в исходном браузере.';
  }
  const moved = `<p class="para small">${hint}</p>`;
  return `<div class="scrim" data-act="install-ok"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sh-title">
    <div class="grip"></div><h3 id="sh-title">${isIOS ? 'Добавьте Хвостик на экран «Домой»' : 'Установите Хвостик на телефон'}</h3>
    <p class="para">${why}</p>
    <ol class="steps">${steps.map(s => `<li><span>${s}</span></li>`).join('')}</ol>
    ${isStandalone() ? '' : moved}
    <div class="actions">${installPrompt ? '<button type="button" class="btn-light" data-act="install-ok">Позже</button><button type="button" class="btn-primary" data-act="install-native">Установить</button>' : '<button type="button" class="btn-primary" data-act="install-ok">Понятно</button>'}</div>
  </div></div>`;
}

// Карточка «Напоминания» в настройках
function pushCard() {
  const head = '<span class="title">Напоминания</span>';
  const hours = h => Array.from({ length: 24 }, (_, i) => `<option value="${i}" ${i === h ? 'selected' : ''}>${i}:00</option>`).join('');
  if (!meta || db.demo) return `<section class="card pad stack">${head}<p class="para small">${noPushJournal()}</p></section>`;
  if (isIOS && !isStandalone()) return `<section class="card pad stack">${head}
    <p class="para small">На iPhone уведомления приходят, только если Хвостик добавлен на экран «Домой» и открыт оттуда.</p>
    <div class="row-btns"><button class="btn-dark" data-act="install-help">Как добавить</button></div></section>`;
  if (!pushSupported()) return `<section class="card pad stack">${head}<p class="para small">Этот браузер не умеет присылать уведомления. На iPhone нужна iOS 16.4 или новее.</p></section>`;
  if (Notification.permission === 'denied') return `<section class="card pad stack">${head}
    <p class="para small">${deniedPushHelp()}</p></section>`;
  const on = pushOn();
  const edit = pushDraft();
  const h = edit?.hour ?? meta.push?.hour ?? 10;
  const hide = edit?.hideDetails ?? meta.hideDetails;
  const error = edit?.error || (!edit?.saving && meta.pushUnconfirmed && (on || edit?.hideDetails === undefined)
    ? 'Настройки не подтверждены. Кличка и дело могут быть видны. Проверьте связь и выберите текст снова.' : '');
  const status = edit?.saving ? 'Сохраняем…' : error ? 'Не подтверждено' : '';
  const example = on && hide && !status
    ? 'Заголовок — «Напоминание», текст — «Подробности в приложении».'
    : 'Если скрыть детали, придёт «Напоминание. Подробности в приложении».';
  const busy = edit?.saving ? 'disabled' : '';
  return `<section class="card pad stack push-settings">${head}
    <p class="para small">${on ? 'Включены на этом устройстве.' : 'В плане есть напоминания накануне срока и в сам день. Если дело не отмечено, оно появится снова через 3 дня и через неделю. Во время курса лекарств — каждый день.'}</p>
    <div class="field"><label for="push-hour">Время напоминаний</label><select id="push-hour" aria-describedby="push-explain" ${on ? '' : busy}>${hours(h)}</select>
      <span class="small" id="push-explain">Проверяем дела в выбранный час и два следующих, до конца суток. При временном отказе возможны ещё две попытки.</span></div>
    <div class="field"><label for="push-privacy">Текст на этом устройстве</label>
      <select id="push-privacy" aria-describedby="push-example${error ? ' push-error' : ''}" ${on ? '' : busy}>
        ${status ? `<option value="" disabled selected>${status}</option>` : ''}
        <option value="show" ${!status && !hide ? 'selected' : ''}>Кличка и дело</option>
        <option value="hide" ${!status && hide ? 'selected' : ''}>Без клички и дела</option>
      </select>
      <span class="small" id="push-example">${example} В журнале останутся кличка и дело.</span>
      ${error ? `<p class="para small" id="push-error" role="alert">${error}</p>` : ''}
      ${edit?.error && on ? `<button class="btn-dark" data-act="push-retry">Повторить${edit.hideDetails === undefined ? ' выбор времени' : edit.hideDetails ? ' без подробностей' : ' с подробностями'}</button>` : ''}
    </div>
    ${on?`<div class="stack"><label class="check-line"><input id="birthday-push" type="checkbox" ${meta.birthdayEnabled?'checked':''} ${busy}>Дни рождения в сводке на этом устройстве</label>
      <span class="small">${meta.birthdayUnconfirmed?'Выбор пока не подтверждён.':'В день рождения, в выбранное время. В скрытом режиме клички не будет.'}</span>
      <label class="check-line"><input id="timed-push" type="checkbox" ${meta.timedEnabled?'checked':''} ${busy}>Сигнал к каждому приёму по времени</label>
      <span class="small" role="status">${meta.timedUnconfirmed?'Настройка не подтверждена. Проверьте подключение и откройте уведомления.':'Отдельно от сводки. Точное время показа зависит от связи и устройства. Без обмена возможен сигнал по старому расписанию.'}</span></div>`:''}
    <div class="row-btns">${on
      ? `<button class="btn-light outline" data-act="push-test" ${busy}>Отправить пробное</button><button class="btn-light outline" data-act="push-off" ${busy}>Выключить</button>`
      : `<button class="btn-dark" data-act="push-on" aria-disabled="${!!busy}">${busy ? 'Включаем…' : 'Включить напоминания'}</button>`}</div>
  </section>`;
}

// Перерисовать, только если человек сейчас ничего не заполняет
function safeRender() {
  const r = currentRoute();
  if (['pet-new', 'pet-edit', 'join'].includes(r.name)) return;
  const a = document.activeElement;
  if (r.name === 'family' && !sessionUnavailable && meta && !storageBlocked) {
    // Не пересоздаём поле во время набора, в том числе при работе экранной клавиатуры.
    const list = document.getElementById('family-members');
    const fields = main.querySelectorAll('#rename, #setup-name');
    if (list && list.dataset.rights===String(meta.family?.rightsRev) && list.dataset.role===String(meta.family?.role) && (sheet || list.contains(a) || [...fields].some(f => f === a || f.value !== f.defaultValue))) {
      const current = list.contains(a) ? a : sheetOpener;
      const trackKick = current && list.contains(current);
      list.innerHTML = familyMembers();
      if (trackKick) {
        const target = [...list.querySelectorAll('[data-act=kick]')].find(b => b.dataset.id === current.dataset.id)
          || main.querySelector('[data-act=invite]');
        if (sheet) sheetOpener = target;
        else target?.focus({ preventScroll: true });
      }
      return;
    }
  }
  if (a && main.contains(a) && a.matches('input, textarea') && !a.closest('.history-find')) return;
  // Не теряем кнопку возврата и положение на длинном экране, если ответ
  // пришёл во время чтения или пока открыта форма.
  const source=sheet?sheetOpener:a;
  const active=source && main.contains(source) && source.matches('button, a[href], summary');
  const top=active&&source.getBoundingClientRect().top;
  const kind=active&&source.dataset.act;
  const group=active&&source.closest('[data-entry]')?.dataset.entry;
  render();
  if (active && !source.isConnected && (kind || source.href)) {
    const target=[...main.querySelectorAll('button:not(:disabled),a[href]')].find(button=>
      (button.dataset.act || '')===(kind || '') && button.dataset.id===source.dataset.id &&
      button.dataset.v===source.dataset.v && button.href===source.href &&
      button.dataset.pet===source.dataset.pet && button.closest('[data-entry]')?.dataset.entry===group);
    if (!target) return;
    if (sheet) sheetOpener=target;
    else {
      target.focus({preventScroll:true});
      if (top>=0 && top<innerHeight) window.scrollBy(0,target.getBoundingClientRect().top-top);
    }
  }
}

// ---------- Расчёт сроков ----------
const petById = id => db.pets.find(p => p.id === id);
const petWeights = id => db.weights.filter(w => w.pet === id).sort(byMeasurement);

const upcoming = filter => upcomingAt(db, T, filter);

// ---------- Мелкие части интерфейса ----------
// Кружок питомца: фото, а если его нет — первая буква клички на цвете питомца
const avatar = (p, size) => okPhoto(p.photo)
  ? `<span class="avatar photo" style="background-image:url(${p.photo});width:${size}px;height:${size}px" aria-hidden="true"></span>`
  : `<span class="avatar" style="background:${petColor(p).bg};width:${size}px;height:${size}px;font-size:${Math.round(size * 0.45)}px" aria-hidden="true">${esc((p.name || '?')[0].toUpperCase())}</span>`;
// Обложка питомца на карточке и в шапке: фото во всю площадь, а без фото — цвет питомца с крупной буквой клички
const cover=p=>face(p,okPhoto,petColor(p));
const personAvatar = (name, size, mine) => `<span class="avatar" style="background:${mine ? 'var(--lime)' : 'var(--divider)'};width:${size}px;height:${size}px;font-size:${Math.round(size * 0.38)}px" aria-hidden="true">${esc((name || '?')[0].toUpperCase())}</span>`;
// Срок крупной цифрой: «12 дн.», просрочка со знаком минус
const numHtml = (d, cls = '') => `<span class="num ${cls}">${d < 0 ? '−' + -d : d}<small> дн.</small></span>`;
const ICONS = {
  bell: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/></svg>',
  check: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  back: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  edit: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20l4-1 11-11-3-3L5 16z"/></svg>',
  trash: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
  vaccine: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 3l3 3M16 5l3 3M14 7l-8 8-2 5 5-2 8-8z"/></svg>',
  treatment: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 3c3 4 5 7 5 10a5 5 0 0 1-10 0c0-3 2-6 5-10z"/></svg>',
  weight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="5" width="18" height="15" rx="3"/><path d="M8 11a4 4 0 0 1 8 0M12 11l2-2"/></svg>',
  chev: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
  camera: '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>'
};
// Надпись о сохранении видна только при проблеме (нет связи, сервер не ответил): когда всё сохранено, она не нужна — решение владельца
const syncProblem = () => meta?.leaving || meta?.more || waiting() || ['offline','error','expired','review','update','unlinked'].includes(syncStatus);
const syncLine = () => ((meta || (!db.demo && db.pets.length)) ? `<span class="sync" data-sync-status role="status" data-state="${syncStatus}" ${syncProblem() ? '' : 'hidden'}>${esc(syncText())}</span>` : '');

// На одном экране решаем один спорный случай. Ничего не складываем
// автоматически, не просим подтверждать совпадение при обычном вводе.
function firstReview() {
  if (storageBlocked) return { type: 'blocked' };
  const pending = Object.entries(meta?.pending || {});
  const denied=pending.filter(([,p])=>p.error==='owner_required');
  if (denied.length) {
    const keys=denied.map(([k,p])=>[k,p.op]);
    return {type:'owner',keys,cursor:meta.cursor,canRetry:manages(meta),pending:!!(meta.more||meta.restoreReceipt)};
  }
  for (const [k,p] of pending) {
    if (!p.conflict) continue;
    const [kind, id] = k.split(':');
    return { type: 'conflict', k, p, kind, id, mine: dataFor(db, kind, id) };
  }
  for (const c of db.records) {
    if (c.type !== 'course' || !c.events) continue;
    const review = courseState(c).reviews[0];
    if (review) return { type: 'course', c, review };
  }
  if (meta && !meta.upgrading && !meta.more) {
    const pair = manualPair(db.weights) || manualPair(db.records);
    if (pair) return { type: 'manual', ...pair, kind: pair.first.type ? 'record' : 'weight' };
  }
  if (db.repairs?.length) {
    const entry = db.repairs[0];
    const dateKey = entry.kind === 'pet' ? 'birth' : (!isIso(entry.row.date) ? 'date' : 'nextDate');
    return { type: 'repair', entry, dateKey };
  }
  for (const [k,p] of pending) {
    if (!p.error) continue;
    const [kind,id] = k.split(':');
    return { type: 'error', k, p, kind, id, mine: dataFor(db,kind,id) };
  }
  if (meta?.missing?.length && !meta.upgrading) return { type: 'missing' };
  if (!syncing && !meta?.upgrading && !meta?.more) {
    const ids = new Set(db.pets.map(p => p.id));
    const child = [...db.records, ...db.weights].find(r => !ids.has(r.pet));
    if (child) return { type: 'orphan', id: child.pet, child };
  }
  return null;
}
function differingFields(a,b) {
  if (!a || !b) return undefined;
  return [...new Set([...Object.keys(a),...Object.keys(b)])].filter(k=>!equivalent(a[k],b[k]));
}

function reviewLabel(data, fields) {
  if (!data) return 'Удалено';
  const pet = data.pet && petById(data.pet);
  const title = data.name || data.title || (data.kg && String(data.kg).replace('.', ',') + ' кг');
  const details = { name: 'Кличка', breed: 'Порода', birth: 'Дата рождения', allergy: 'Аллергия',
    kind: 'Вид', chip: 'Чип', sterile: 'Стерилизация', months: 'Повтор в месяцах',
    repDays: 'Повтор в днях', snooze: 'Перенос', stopped: 'Завершение', season: 'Сезон',
    nextDate: 'Следующая дата', note: 'Заметка', meds: 'Назначения', concl: 'Заключение',
    cost: 'Стоимость', days: 'Дни', perDay: 'Раз в день' };
  const label = [pet?.name, title, data.date, data.by].filter(Boolean).join(' · ');
  const info = (fields || Object.keys(details)).filter(k => details[k] && (fields || data[k]))
    .map(k => esc(details[k] + ' — ' + (k==='cost'?(data.cost?money(data.cost):data.ext?.knownCost?'бесплатно':'не указана'):(data[k] || 'нет'))));
  if (fields?.includes('ext')) {
    if (data.ext?.care) info.push(esc(careText(data)));
    if (data.ext?.medicine) info.push(esc(data.ext.medicine));
    if (data.ext?.clinic && !data.ext?.time) info.push(esc(data.ext.clinic));
    if (data.ext?.slots?.length) info.push(esc(scheduleLabel(data,data.ext.slots.at(-1).day)));
    if (data.type==='observation') info.push(esc([data.ext?.observed,data.ext?.appetite,data.ext?.activity,data.ext?.condition].filter(Boolean).join(' · ')));
    if (!data.cost && data.ext?.knownCost && !fields.includes('cost')) info.push('Бесплатно');
  }
  if (data.type==='course' && fields?.some(k=>['events','marks'].includes(k))) {
    const events=actionsFor(data).filter(e=>e.kind==='take');
    info.push('Отметок в истории · '+events.length);
    for(const e of events.slice(-3)) info.push(esc(e.day)+' · '+actionLabel(e));
  }
  if (data.ext?.edited) info.push('Правка · '+actionLabel({at:data.ext.edited,by:data.ext.editor})+' · '+fmtFull(new Date(data.ext.edited)));
  if (data.ext?.moves?.length) info.push('Перенос · '+esc(data.snooze || 'отменён')+' · '+actionLabel(data.ext.moves.at(-1)));
  if (data.ext?.time) info.push(esc([data.ext.time,data.ext.zone,data.ext.clinic].filter(Boolean).join(' · ')));
  if (data.name && fields?.some(k=>['color','ext','photo'].includes(k))) {
    info.push(`<span class="review-cover" aria-label="Обложка">${cover(data)}</span>`+
      esc(petColor(data).name+' · '+(data.ext?.cover?.mode==='frame'?'Свой кадр':data.ext?.cover?.mode==='letter'?'Буква':'По фото')));
  }
  if (fields?.includes('photo')) info.push(okPhoto(data.photo)
    ? '<img alt="Фото для сравнения" class="review-photo" src="' + data.photo + '">' : 'Без фото');
  return [esc(label), ...info].join('<br>');
}
function actionLabel(e) {
  const d = e.at && new Date(e.at);
  return esc((e.by || 'Участник семьи') + (d ? ' · ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) : ' · из старой записи'));
}
function backupNotice(id) {
  return `<p class="para small backup-notice" id="${id}"><strong>Копия без пароля.</strong> В файл могут попасть фото, номер чипа, сведения о здоровье, вес, заметки, расходы и подписи участников. Храните файл в защищённом месте. Отключение устройства не удалит скачанную копию.</p>`;
}

let displayedReview;
function reviewCard() {
  const item = firstReview();
  displayedReview = item ? structuredClone(item) : null;
  if (!item) return '';
  let download = '';
  const btn = (act, text) => {
    if (act === 'export') download = backupNotice('review-copy-note');
    return `<button class="btn-light outline" type="button" data-act="review-${act}"${act === 'export' ? ' aria-describedby="review-copy-note"' : ''}>${text}</button>`;
  };
  let title, text, controls = '';
  if (item.type === 'blocked') {
    title = 'Не удалось открыть журнал для записи';
    text = 'Данные на устройстве не перезаписаны. Проверьте свободное место и разрешение браузера хранить данные. Не очищайте данные сайта.';
    controls = btn('reload', 'Открыть заново');
    if (storageBlocked === 'migrate') {
      text = 'Исходная копия осталась на устройстве. Освободите место и откройте журнал снова. Не очищайте данные сайта.';
      if (db.pets.length && !db.demo) controls += btn('export', 'Скачать копию');
    }
  } else if (item.type === 'owner') {
    title='Для этого изменения нужны права владельца';
    const labels=item.keys.map(([k])=>{
      const [kind,id]=k.split(':'), entry=meta.pending[k];
      const row=dataFor(db,kind,id)||entry.previous||{};
      return esc([row.name||row.title||(kind==='weight'?'Вес':'Запись'),row.date].filter(Boolean).join(' · '));
    });
    text=`Семья не получила эти изменения. На этом устройстве их осталось ${labels.length}.
      <details><summary>Посмотреть список</summary>${labels.join('<br>')}</details>`;
    controls=item.pending?btn('recheck','Проверить отправку'):
      btn('family-state','Взять версию семьи')+(item.canRetry?btn('retry-owner','Отправить с правами владельца'):'');
  } else if (item.type === 'course') {
    const { c, review: r } = item;
    title = 'Это один приём или два?';
    text = esc([petById(c.pet)?.name, c.title, fmtFull(parseIso(r.day))].filter(Boolean).join(' · '))
      + '<br>' + actionLabel(r.a) + '<br>' + actionLabel(r.b)
      + '<br>Обе отметки сохранены. Сверьте их с близкими.';
    controls = btn('same','Один приём') + btn('different','Два разных');
  } else if (item.type === 'manual') {
    const course = item.first.type === 'course';
    title = course ? 'Это один курс или два?' : 'Две похожие записи';
    text = reviewLabel(item.first, []) + '<br>' + esc(item.second.by || 'Другой участник')
      + (course ? ' тоже добавил такой курс. При объединении сохраним все отметки. Совпадающие приёмы можно будет сверить.'
        : ' тоже сохранил такую запись. Если это одно событие, оставьте первую запись.');
    controls = course ? btn('one', 'Объединить курсы') + btn('both', 'Это два курса')
      : btn('one', 'Оставить одну') + btn('both', 'Это две записи');
  } else if (item.type === 'conflict' && item.p.conflict.days) {
    const { day, local, family } = item.p.conflict.days[0];
    title = 'Сколько приёмов было до обновления?';
    text = esc([petById(item.mine.pet)?.name, item.mine.title, fmtFull(parseIso(day))].filter(Boolean).join(' · '))
      + '<br>В старых журналах разные отметки. Новые приёмы сохраним отдельно.';
    controls = btn('local', 'Здесь — ' + local + ' из ' + item.mine.perDay)
      + btn('remote', 'В семье — ' + family + ' из ' + item.p.conflict.remote.perDay);
  } else if (item.type === 'conflict') {
    const { remote } = item.p.conflict;
    const fields=differingFields(item.mine,remote);
    title = 'Какую версию оставить?';
    text = item.mine && remote ? 'Одну запись изменили на двух устройствах. Совместимые правки сохранятся вместе. Выберите, чья версия важнее при расхождении.' :
      'На одном из устройств запись удалили. Чтобы вернуть её, выберите сохранённую версию.';
    text += '<br><b>На этом устройстве</b><br>' + reviewLabel(item.mine, fields)
      + '<br><b>В семье</b><br>' + reviewLabel(remote, fields);
    const {kind,p,mine}=item;
    const review=compareChanges(kind,p.previous,mine,remote);
    const via=here=>choiceFor(kind,p.previous,mine,remote,review,here);
    const left=via(true),right=via(false);
    if (review.protectedBy) {
      const row=review.protectedBy==='mine'?mine:remote;
      const days=[...new Set(actionsFor(row).filter(e=>e.kind==='take').map(e=>e.day))].sort();
      title='У курса уже есть отметки';
      text+='<br>Сохраним отметки и расписание, по которому отметили приём '+esc(days[0]||row.date)+
        '. Начало курса останется '+esc(row.date)+'. Для другого начала завершите курс и создайте следующий.';
    }
    if (left.whole||right.whole) {
      text+='<br>Даты и параметры двух вариантов не сочетаются. Выберите целую версию. Отметки останутся в истории.';
    }
    if (review.protectedBy && equivalent(left.value,right.value,true) && !left.invalid) {
      controls=btn('confirm-history','Сохранить отметки и расписание');
    } else controls=(left.invalid?'':btn('local','С этого устройства'))+(right.invalid?'':btn('remote','Из семьи'));
  } else if (item.type === 'repair') {
    const { row } = item.entry;
    title = 'Проверьте старую запись';
    text = reviewLabel(row, []) + '<br>Сохранили исходные данные на устройстве. Для отправки нужно исправить запись.';
    const { dateKey } = item;
    if (!isIso(row[dateKey]) && (row[dateKey] || dateKey === 'date')) {
      text += '<label for="repair-day">' + ({ birth:'Дата рождения', date:'Дата записи', nextDate:'Следующая дата' })[dateKey] +
        ' вместо «' + esc(row[dateKey] || 'нет даты') + '»</label><input id="repair-day" type="date">';
      controls = btn('fix','Сохранить дату');
    }
    controls += btn('export','Скачать копию');
  } else if (item.type === 'orphan') {
    title = 'У записи нет карточки';
    text = reviewLabel(item.child, []) + '<br>Питомца удалили, пока устройство было без связи. Его записи остаются в журнале.';
    if (meta?.removedPets?.[item.id]) controls = btn('recover-pet','Вернуть карточку');
    if (db.pets.length) {
      text += '<label for="link-pet">Перенести эту запись к питомцу</label><select id="link-pet"><option value="">Выберите питомца</option>'
        + db.pets.map(p => '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>').join('') + '</select>';
      controls += btn('link','Перенести запись');
    }
    controls += btn('export','Скачать копию');
  } else if (item.type === 'missing') {
    title = 'В старой очереди нет данных записи';
    text = 'В журнале и на сервере её не нашли. Ничего не удалили. Проверьте копию на другом устройстве.';
    controls = btn('ack','Понятно');
  } else {
    title = 'Запись ждёт отправки';
    text = reviewLabel(item.mine, []) + (item.p.error === 'journal_full'
      ? '<br>В семейном журнале нет места. Освободите место и повторите отправку.'
      : '<br>Семья ещё не видит изменения. Запись сохранена здесь. Проверьте её и попробуйте снова.');
    controls = btn('retry','Повторить отправку') + btn('export','Скачать копию');
  }
  return '<section class="review card pad stack" aria-labelledby="review-title"><h2 class="title" id="review-title">'
    + title + '</h2><div class="para small">' + text + '</div>' + download + '<div class="row-btns">' + controls + '</div></section>';
}

function resolveReview(action) {
  if (action === 'export') { exportData(); return; }
  if (action === 'reload') { location.reload(); return; }
  const item = firstReview();
  if (!item || !displayedReview || !equivalent(item, displayedReview)) {
    render(); toast('Данные изменились. Сверьте их ещё раз.'); return;
  }
  if (item.type === 'owner') {
    if (action==='recheck' || item.pending) {sync();return;}
    const retry=action==='retry-owner' && item.canRetry;
    if (!retry && action!=='family-state') return;
    openConfirm({
      title:retry?'Повторить отправку?':'Взять версию семьи?',
      text:retry?'Сервер заново проверит права перед записью.':
        `Изменения из списка (${item.keys.length}) будут отменены на этом устройстве. Вернутся последние полученные данные семьи. Другие изменения останутся.`,
      ok:retry?'Отправить':'Взять версию семьи',
      onOk:()=>{
        if (syncing || !equivalent(firstReview(),item)) return staleConfirmation();
        for (const [k] of item.keys) {
          const [kind,id]=k.split(':'),pending=meta.pending[k];
          if (retry) delete pending.error;
          else {
            const value=pending.conflict?pending.conflict.remote:pending.previous;
            putEntity(kind,id,value);
            delete meta.pending[k];
            if (kind==='pet' && meta.deleteFiles) delete meta.deleteFiles[id];
          }
        }
        if (!retry && meta.restoring && !Object.values(meta.pending).some(p=>p.restoring)) {
          delete meta.restoring;delete meta.previousData;delete meta.keepPrevious;
        }
        if (!save()) return;
        closeSheet();render();
        toast(retry?'Повторяем отправку':'Вернули последнюю версию семьи');
      }
    });
    return;
  }
  if (item.type === 'course') {
    const { c, review } = item;
    if (!courseAction(c, action, review.day, myName(), uid(), Date.now(), review)) return;
    touch('record', c);
  } else if (item.type === 'manual') {
    const { first, second, kind } = item;
    if (action === 'one') {
      if (first.type === 'course') {
        const merged = joinCourseHistory(first, second);
        if (!merged || syncEncoder.encode(JSON.stringify(merged)).byteLength > 480000) {
          toast('Объединить истории не получилось. Оба курса остались в журнале.');
          return;
        }
        // Сохранение общей истории и удаление второй карточки курса —
        // одна операция. Ни на одном этапе не теряем чужие приёмы.
        meta.coursePair = [first.id,second.id];
        putEntity(kind, first.id, merged);
        touch(kind, merged);
      }
      putEntity(kind, second.id, null);
      tombstone(kind, second.id);
    } else {
      if (second.separateFrom?.length >= 64) { toast('Слишком много совпадений. Проверьте историю.'); return; }
      second.separateFrom = [...(second.separateFrom || []), first.id];
      touch(kind, second);
    }
  } else if (item.type === 'conflict' && item.p.conflict.days) {
    const { p, kind, id, mine } = item, { remote, days, decisions } = p.conflict;
    const { day, local, family } = days[0];
    const chosen = { ...decisions, [day]: action === 'local' ? local : family };
    if (days.length > 1) {
      p.conflict = { remote, days: days.slice(1), decisions: chosen };
    } else {
      const both = resolveLegacyCounts(mine, remote, chosen, myName(), uid);
      if (!both) { toast('Не удалось объединить отметки. Скачайте копию для проверки.'); return; }
      const result = compareChanges(kind,p.previous, both, remote);
      delete p.legacy;
      if (result.conflict) {
        putEntity(kind, id, both);
        p.conflict = { remote, fields: result.fields };
      } else {
        const value = result.value;
        delete meta.pending[item.k];
        putEntity(kind, id, value);
        if (!equivalent(value, remote, true)) {
          touch(kind, value);
          meta.pending[item.k].previous = remote;
        }
      }
    }
  } else if (item.type === 'conflict') {
    const { k, id, kind, p, mine } = item, { remote } = p.conflict;
    const result=compareChanges(kind,p.previous,mine,remote);
    const choice=choiceFor(kind,p.previous,mine,remote,result,action==='local');
    const {value}=choice;
    if (choice.invalid || value&&!CLEAN[kind](value)) {
      toast('Выбранная версия недоступна. Обновите журнал и проверьте вторую версию.');
      return;
    }
    delete meta.pending[k];
    putEntity(kind, id, value);
    if (!equivalent(value, remote, true)) {
      if (value) touch(kind, value); else tombstone(kind, id);
      meta.pending[k].previous = remote;
    }
  } else if (item.type === 'repair') {
    const { kind, row } = item.entry, date = document.getElementById('repair-day')?.value;
    if (!isIso(date)) { toast('Выберите существующую дату.'); return; }
    const value = CLEAN[kind]({ ...row, [item.dateKey]: date });
    if (!value) { toast('Есть другие ошибки. Скачайте копию для проверки.'); return; }
    db.repairs.shift();
    if (!db.repairs.length) delete db.repairs;
    const remote = dataFor(db, kind, value.id);
    putEntity(kind, value.id, value);
    touch(kind, value);
    if (meta && remote && !equivalent(remote, value, true)) {
      const pending = meta.pending[objectKey(kind, value.id)];
      delete pending.previous;
      pending.conflict = { remote };
    }
  } else if (item.type === 'orphan') {
    if (action === 'recover-pet') {
      const pet = meta.removedPets[item.id];
      putEntity('pet', item.id, pet);
      delete meta.removedPets[item.id];
      touch('pet', pet);
    } else {
      const to = document.getElementById('link-pet')?.value;
      if (!petById(to)) { toast('Выберите питомца.'); return; }
      item.child.pet = to;
      touch(item.child.type ? 'record' : 'weight', item.child);
    }
  } else if (item.type === 'missing') delete meta.missing;
  else if (item.type === 'error') delete item.p.error;
  else return;
  if (!save()) return;
  setSync(navigator.onLine === false ? 'offline' : 'idle');
  render();
  toast(action === 'retry' ? 'Повторяем отправку' : 'Сохранили на устройстве');
}

const deltaText = ({change,days,last}) => {
  const amount = (change > 0 ? '+' : change < 0 ? '−' : '') + kg(Math.abs(change)) + ' кг';
  return amount + (days ? ` за ${days} ${dayWord(days)}` : ` за день, ${fmtFull(parseIso(last.date))}`);
};

// Просроченное дело: салатовая карточка, сколько дней просрочено — огромной цифрой
function planTools(u) {
  if (!u.ext?.planned) return `<button type="button" class="link move-when" data-act="move-when" data-id="${u.id}">На другую дату</button>`;
  return `<div class="plan-actions inline-tools">
    <button class="link" data-act="edit-entry" data-type="visit" data-id="${u.id}">Перенести визит</button>
    <button class="link" data-act="cancel-visit" data-id="${u.id}">Отменить визит</button>${clinicLink(scope(),u)}
  </div>`;
}
const meetingText = u => visitTiming(u,localZone());
function hotCard(u, showPet) {
  const p = petById(u.pet), n = -u.d;
  const sub = [meetingText(u),u.note, u.ext?.planned?'':repeatText(u), u.moved ? 'перенесено' : ''].filter(Boolean).join(', ');
  return `<div class="hot">
    ${showPet ? `<div class="hot-top"><span class="hot-pet">${avatar(p, 24)}${esc(p.name)}</span></div>` : ''}
    <div class="hot-num">${n === 0 ? '<span>Срок сегодня</span>' : `<b>${n}</b><span>${dayWord(n)} просрочено</span>`}</div>
    <div class="grow" style="gap:1px"><span class="title">${esc(u.title)}</span>${sub ? `<span class="sub">${esc(sub)}</span>` : ''}</div>
    <div class="hot-actions"><button class="btn-dark" data-act="done" data-id="${u.id}" aria-label="Готово · ${esc(p.name)} · ${esc(u.title)}">${u.ext?.planned?'Визит состоялся':'Готово'}</button><button class="btn-light" data-act="snooze" data-id="${u.id}" aria-label="Завтра · ${esc(p.name)} · ${esc(u.title)}">Завтра</button></div>
    ${planTools(u)}${moveLog(u,u)}${undoControl(u)}${claimView(meta,u,esc)}
  </div>`;
}
// Ближайшее дело: строка с крупной цифрой дней
// brief — для карточки на главной: только дата, без «раз в N месяцев»
function itemRow(u, showPet, brief) {
  const p = petById(u.pet);
  const sub = showPet ? `${p.name} · ${fmtWd(u.next)}` : brief ? fmtWd(u.next) : [fmtWd(u.next), u.ext?.planned?meetingText(u):repeatText(u)].filter(Boolean).join(' · ');
  return `<div class="nrow">
    ${numHtml(u.d)}
    <span class="grow" style="gap:1px"><span class="title">${esc(u.title)}</span><span class="small">${esc(sub)}</span></span>
    <button class="btn-check" data-act="done" data-id="${u.id}" aria-label="${u.ext?.planned?'Визит состоялся':'Отметить'} · ${esc(p.name)} · ${esc(u.title)}" title="Отметить сделанным">${ICONS.check}</button>
  </div>${!brief ? planTools(u)+moveLog(u,u)+undoControl(u)+claimView(meta,u,esc):''}`;
}

// Карточка после создания журнала: как подписывать и ключ восстановления
function setupCard() {
  if (!meta || meta.setupDone) return '';
  const nameVal = meta.name === defaultDeviceName() ? '' : meta.name;
  return `<form class="card pad stack" id="setup-form" novalidate>
    <span class="title">Ваши записи сохраняются на сервере</span>
    <p class="para small">Теперь журнал можно открыть на другом устройстве и вести вместе с семьёй — раздел «Семья».</p>
    <div class="field"><label for="setup-name">Как вас подписывать в журнале</label><input id="setup-name" type="text" maxlength="30" autocomplete="given-name" placeholder="Например, Даня" value="${esc(nameVal)}"></div>
    ${recoveryOnce ? `<div class="field"><span class="lbl">Ключ восстановления</span>
      <code class="key">${esc(recoveryOnce)}</code>
      <p class="para small">Сохраните его, например в заметках. Если потеряете телефон, по этому ключу журнал откроется на новом устройстве. Без ключа и без второго подключённого устройства доступ к записям пропадёт.</p>
      <div class="row-btns"><button type="button" class="btn-light outline" data-act="copy" data-v="${esc(recoveryOnce)}">Скопировать ключ</button></div></div>` : ''}
    <button class="btn-primary" type="submit">Готово</button>
  </form>`;
}

// ---------- Экраны ----------
const state = { segAnim: false };

function viewWelcome() {
  return `<div class="welcome-art" aria-hidden="true"><img src="${DEMO_PHOTOS.rex}" alt=""><img src="${DEMO_PHOTOS.mura}" alt=""><img src="${DEMO_PHOTOS.bub}" alt=""></div>
    <header class="top"><h1 class="h1">Журнал питомца</h1></header>
    <p class="para welcome-lead">Хвостик помнит, когда пора делать прививку или обработку от клещей и глистов, и показывает, как меняется вес питомца.</p>
    <p class="para small">Первую запись можно сделать без интернета. Когда появится связь, Хвостик создаст общий журнал. Пригласить семью можно позже.</p>
    <div class="welcome-btns"><a class="btn-dark" href="#/pets/new">Добавить питомца</a>${meta ? '' : '<button class="btn-light" data-act="demo">Посмотреть на примере</button>'}</div>
    ${meta ? '' : '<a class="small link welcome-join" href="#/join">У меня есть приглашение от семьи</a>'}
    <p class="note">${DEMO_CREDITS}</p>`;
}

// ---------- Курс лекарств ----------
// Запись вида «course»: лекарство (title), начало (date), сколько дней (days), сколько раз в день (perDay),
// как давать (note), отметки приёма по дням (marks: { '2026-10-18': 2 }), досрочное окончание (stopped).
const timesText = n => `${n} ${plural(n, 'раз', 'раза', 'раз')} в день`;
function courseInfo(c) {
  const start = parseIso(c.date), end = addDays(start, c.days - 1);
  const timing=dailyTiming(c,dayKey);
  const dayNo = diffDays(parseIso(timing.day), start) + 1;
  const stopped = !!c.stopped;
  const active = !stopped && dayNo >= 1 && dayNo <= c.days;
  const future = !stopped && dayNo < 1;
  const today = (c.marks || {})[timing.day] || 0;
  const fullDays = Object.values(c.marks || {}).filter(n => n >= c.perDay).length;
  return { ...timing, start, end, dayNo, active, future, finished: !active && !future, today, fullDays, pct: Math.min(1, Math.max(0, dayNo / c.days)) };
}

// ---------- Главная: все питомцы на одном экране ----------
// Карточка — фото питомца во всю карточку (с 1.16.0, макет Г1). Состояние: просрочено — салатовая плашка дней и «Готово / Завтра»,
// идёт лечение — зелёная подложка и «Отметить приём», всё вовремя — белая плашка. Без фото — цвет питомца и крупная буква.
function petCard(p) {
  const { list, courses, future, status, hasEntries } = petState(p);
  const next = list[0], hot = list.filter(u => u.status === 'hot');
  const c = courses[0], ci = c && courseInfo(c);
  const left = courses.reduce((sum, r) => sum + Math.max(0, r.perDay - courseInfo(r).today), 0);
  const rest = left ? `Осталось ${left} ${plural(left, 'приём', 'приёма', 'приёмов')} сегодня` : '';
  const w = petWeights(p.id).at(-1);
  const metaLine = [p.breed || KIND[p.kind], age(p.birth,p), w ? kg(w.kg) + ' кг' : ''].filter(Boolean).join(' · ');
  const later = list.find(u => u.d > 0);
  let line, sub, actions = '', badge = '';
  if (status === 'hot') {
    const u = hot[0];
    line = `${u.title} — ${u.d < 0 ? 'пора сделать' : 'срок сегодня'}`;
    sub = [hot.length > 1 ? `Ещё ${hot.length - 1} ${plural(hot.length - 1, 'дело', 'дела', 'дел')}` : '', rest].filter(Boolean).join(' · ')
      || (later ? `Потом: ${later.title.toLowerCase()}, ${fmtWd(later.next)}` : metaLine);
    actions = `<button class="btn-light" data-act="done" data-id="${u.id}" aria-label="${u.ext?.planned?'Визит состоялся':'Готово'} · ${esc(p.name)} · ${esc(u.title)}">${u.ext?.planned?'Визит состоялся':'Готово'}</button><button class="btn-veil" data-act="snooze" data-id="${u.id}" aria-label="Завтра · ${esc(p.name)} · ${esc(u.title)}">Завтра</button>`;
    badge = `<b>${daysNum(u.d)}</b><span>дн.</span>`;
  } else if (status === 'treat') {
    const all = ci.today >= c.perDay;
    line = ci.next ? c.title+' · '+describeSlot(ci.next,localZone()) : `${c.title}, ${timesText(c.perDay)}`;
    sub = [`сегодня ${ci.today} из ${c.perDay}`, courses.length > 1 && rest ? rest : next ? `${next.type === 'visit' ? 'приём у врача' : next.title.toLowerCase()} ${fmtWd(next.next)}` : ''].filter(Boolean).join(' · ');
    if (ci.review) sub = 'Сверьте отметки выше';
    const button = ci.review ? 'Нужна сверка' : all ? 'Всё принято' : ci.next?'Отметить '+ci.next.time:'Отметить приём';
    actions = `<button class="take" data-act="take" data-id="${c.id}" data-position="${ci.next?.position||''}" data-day="${ci.day}" ${all || ci.review ? 'disabled' : ''} aria-label="${button}: ${esc(c.title)} · ${esc(p.name)}">${button}</button>`;
    badge = `<b>${ci.dayNo}/${c.days}</b><span>курс</span>`;
  } else {
    const start = future.length ? parseIso(future[0].date) : null;
    const courseFirst = start && (!next || start <= next.next);
    const days = courseFirst ? diffDays(start, T) : next?.d;
    line = courseFirst ? `${future[0].title} — начало курса ${fmtWd(start)}`
      : next ? `${next.title} — ${fmtWd(next.next)}`
      : hasEntries ? 'Повторов не запланировано' : 'Записей пока нет — добавьте первую';
    sub = metaLine;
    if (days != null) badge = `<b>${daysNum(days)}</b><span>дн.</span>`;
  }
  return `<article class="pcard s-${status}" data-feedback-pet="${p.id}">
    ${cover(p)}
    ${badge ? `<div class="pc-days">${badge}</div>` : ''}
    <div class="pc-body">
      <a class="pc-name" href="#/pet/${p.id}">${esc(p.name)}</a>
      <span class="pc-next">${esc(line)}</span>
      <span class="pc-sub" ${sub?'':'hidden'}>${esc(sub)}</span><span class="pc-sub save-feedback" hidden aria-hidden="true"></span>
      ${actions ? `<div class="pc-actions">${actions}</div>` : ''}
    </div>
  </article>`;
}

function viewFeed() {
  if (!db.pets.length) return viewWelcome();
  return `${db.demo ? `<div class="demo-strip"><span>Пример на устройстве</span><button class="link" data-act="clear-demo">Убрать пример</button></div>` : ""}
    <header class="head feed-head"><div class="top"><span class="eyebrow">${WD[T.getDay()]}, ${fmtFull(T)}</span><h1 class="h1">Мои питомцы</h1>${syncLine()}</div>
      <a class="round bell" href="#/notifications" aria-label="${hasNewLog() ? 'Уведомления, есть новые' : 'Уведомления'}">${ICONS.bell}${hasNewLog() ? '<span class="dot" aria-hidden="true"></span>' : ''}</a></header>
    ${setupCard()}
    <div class="pet-list">${db.pets.map(p=>petCard(p)+careShortcut(db,p,dayKey)).join("")}</div>
    ${quickChoice(scope()).enabled?'<a class="btn-wide" href="#/next">Ближайшее дело</a>':''}
    <button class="btn-wide" data-act="ask">Спросить у журнала</button>
    <a class="add-more" href="#/pets/new"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Новый питомец</a>
    ${db.demo ? `<p class="note">${DEMO_CREDITS}</p>` : ''}`;
}

// В «Делах» будущий курс можно закончить, но отмечать приём можно только в дни курса.
function courseTimeline(c, day = dayKey) {
  const events = actionsFor(c).filter(e=>e.day === day);
  if (!events.length) return '';
  const { groups, review } = dayState(events);
  const eventTime = e => e.at ? 'в ' + new Date(e.at).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'}) : '· Время не указано';
  const author = e => esc(e.by || 'Участник семьи');
  const label = {take:'Отметка',undo:'Отмена',same:'Один приём',different:'Разные приёмы'};
  const latest = groups.at(-1), mark = latest?.at(-1);
  const unsent = !db.demo && (!meta || meta.pending?.[objectKey('record',c.id)]);
  return `<details class="course-log" data-persist="course-${c.id}"><summary>${review ? 'Отметки на сверке' : mark ?
    `Отметка ${eventTime(mark)} · ${[...new Set(latest.map(author))].join(', ')}` : 'Отметки отменены'}${unsent ? ' · ждёт отправки' : ''}</summary>
    <p class="small">Время ввода отметки может отличаться от времени приёма.</p>
    <ul>${events.map(e=>`<li>${label[e.kind]} ${eventTime(e)} · ${author(e)}</li>`).join('')}</ul></details>`;
}
function courseCard(c) {
  const ci = courseInfo(c), all = ci.today >= c.perDay;
  const days = Array.from({ length: c.days }, (_, i) => {
    const d = iso(addDays(ci.start, i)), n = (c.marks || {})[d] || 0;
    const cls = n >= c.perDay ? 'full' : n > 0 ? 'part' : d < ci.day ? 'miss' : d === ci.day ? 'today' : '';
    return `<span class="cday ${cls}" title="${fmtFull(parseIso(d))}: ${n} из ${c.perDay}"></span>`;
  }).join('');
  return `<div class="card pad stack course-card" role="group" aria-label="Курс ${esc(c.title)}">
    <div class="meta"><span class="title" style="font-size:17px">${esc(c.title)}</span><span class="pill">${ci.future ? 'начнётся ' + fmtFull(ci.start) : `день ${ci.dayNo} из ${c.days}`}</span></div>
    <span class="small">${esc([timesText(c.perDay), ci.future?scheduleLabel(c,c.date):'', c.note, `${fmt(ci.start)} — ${fmt(ci.end)}`].filter(Boolean).join(' · '))}</span>
    <div class="cdays" role="img" aria-label="Отмечено полностью ${ci.fullDays} из ${c.days} дней">${days}</div>
    ${ci.review ? '<span class="small">Сверьте сегодняшние отметки вверху страницы.</span>' : ci.active && ci.slots.length ? timedControls(c,ci,localZone(),esc) : ci.active ? `<div class="row-btns" style="align-items:center"><span class="small">Сегодня ${ci.today} из ${c.perDay}</span>
      <button class="btn-dark" data-act="take" data-id="${c.id}" aria-label="${all ? 'Всё принято':'Отметить приём'} · ${esc(petById(c.pet).name)} · ${esc(c.title)}" ${all ? 'disabled' : ''}>${all ? 'Всё принято' : 'Отметить приём'}</button>
      ${ci.today ? `<button class="btn-light outline" data-act="untake" data-id="${c.id}">Отменить отметку</button>` : ''}</div>` : ''}
    ${courseTimeline(c,ci.day)}${ci.active&&!all?claimView(meta,c,esc,ci.day):''}
    <button class="btn-light outline" style="align-self:flex-start" data-act="stop-course" data-id="${c.id}">${ci.future ? 'Отменить курс' : 'Закончить курс'}</button>
  </div>`;
}

// Строка истории; у визита с заключением — раскрывающийся блок с полным текстом
function histRow(r, pending) {
  const next = pending ? (pending.moved ? 'перенесено на ' : r.type === 'visit' ? 'повторный приём ' : 'следующий срок ') + fmtFull(pending.next)
    : r.nextDate ? 'повторный приём отмечен' : '';
  const meta = r.type==='observation' ? [observationText(r),r.by].filter(Boolean).join(' · ') : r.type === 'course'
    ? [timesText(r.perDay), r.note, `${r.days} дн.`, `приёмов отмечено: ${Object.values(r.marks).reduce((a, b) => a + b, 0)}`,
      r.stopped ? (r.stopped < r.date ? 'отменён до начала ' : 'закончен ') + fmtFull(parseIso(r.stopped)) : r.date > dayKey ? 'курс ещё не начался' : ''].filter(Boolean).join(' · ')
    : [r.note, r.type==='observation'?'':price(r), hasRep(r) ? everyRec(r) : !r.nextDate ? 'без напоминания' : '', next, r.by ? 'отметил(а) ' + r.by : ''].filter(Boolean).join(' · ');
  const head = `<span class="grow" style="gap:0"><span class="title">${esc(r.title)}</span><span class="small">${esc(meta)}</span></span><span class="row-btns" style="align-items:center;flex-wrap:nowrap"><span class="small">${fmtFull(parseIso(r.date))}</span>${canEditRep(r) ? `<button class="btn-icon plain" data-act="edit-rep" data-id="${r.id}" aria-label="Изменить напоминание: ${esc(r.title)}" title="Изменить напоминание">${ICONS.bell}</button>` : ''}<button class="btn-icon plain" data-act="del-record" data-id="${r.id}" aria-label="Удалить запись ${esc(r.title)} от ${fmtFull(parseIso(r.date))}">${ICONS.trash}</button></span>`;
  if (!r.concl && !r.meds) return `<div class="line">${head}</div>`;
  const hint = `<span class="pill" style="align-self:flex-start;margin-top:4px">Заключение — нажмите, чтобы открыть</span>`;
  return `<details class="line hist-more"><summary>${head.replace('</span></span><span class="row-btns"', `</span>${hint}</span><span class="row-btns"`)}</summary>
    ${r.concl ? `<div class="doc"><span class="lbl">Заключение</span><p class="para pre">${esc(r.concl)}</p></div>` : ''}
    ${r.meds ? `<div class="doc"><span class="lbl">Назначения</span><p class="para pre">${esc(r.meds)}</p></div>` : ''}</details>`;
}

// Расходы на питомца за год
const yearCosts = (pet,y=T.getFullYear())=>expenseSummary(charges(db,dayKey),{pet,from:y+'-01-01',to:y+'-12-31'});
const yearSpent = (pet,y) => yearCosts(pet,y).cents/100;

function weightChart(ws,p,limit=12) {
  const stats = measurements(ws,limit), {values:shown,first,last,x} = stats;
  if (shown.length < 2) {
    return `<div class="card chart"><span class="title">Вес</span><span class="small">${first ? `${kg(first.kg)} кг, ${fmtFull(parseIso(first.date))}. Для графика нужно ещё одно взвешивание.` : 'Вес ещё не записан.'}</span>
      <button class="btn-light" data-act="add" data-type="weight" data-pet="${p.id}">Записать вес</button></div>`;
  }
  const W=316, H=110, vals=shown.map(w=>w.kg), lo=Math.min(...vals), hi=Math.max(...vals), span=Math.max(hi-lo,0.02);
  const pts=shown.map((w,i)=>[10+x[i]*(W-22),12+(.5-(w.kg-(lo+hi)/2)/span)*(H-24)]);
  const line=pts.map(q=>q.map(n=>n.toFixed(2)).join(',')).join(' ');
  const caption=deltaText(stats);
  return `<div class="card chart">
    <div class="meta"><span class="title">Вес</span><span class="pill">${caption}</span></div>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Вес от ${kg(first.kg)} до ${kg(last.kg)} кг. ${caption}">
      <polyline points="${line}" fill="none" stroke="var(--ink)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
      ${pts.map(([a,b],i)=>`<circle cx="${a}" cy="${b}" r="${i===pts.length-1 ? 7 : 3.5}" fill="var(--${i===pts.length-1 ? 'lime':'card'})" stroke="var(--ink)" stroke-width="2"><title>${fmtFull(parseIso(shown[i].date))} · ${kg(shown[i].kg)} кг</title></circle>`).join('')}
    </svg>
    <div class="meta small"><span>${fmtFull(parseIso(first.date))}</span><span>${fmtFull(parseIso(last.date))}</span></div>
    <details><summary>Измерения на графике · ${shown.length}</summary><ol>${shown.map(w=>`<li>${fmtFull(parseIso(w.date))} · ${kg(w.kg)} кг</li>`).join('')}</ol></details>
  </div>`;
}

// ---------- Экран питомца ----------
// С 1.16.0 (макеты Г2–Г5): шапка с фото и четыре вкладки — «Дела», «История», «Год», «Паспорт».
// Видна одна вкладка, каждая примерно на экран; каждый факт показан в одном месте.
// Состояние экрана — вкладка, год, фильтр и длина истории; сбрасывается при переходе к другому питомцу.
const pv = { q:'',from:'',to:'',pet: null, tab: 'todo', year: 0, filter: 'all', limit: 8 };
const PV_TABS = [['todo', 'Дела'], ['hist', 'История'], ['year', 'Год'], ['pass', 'Паспорт']];
const petState = p => {
  const list = upcoming({ pet: p.id });
  const records = db.records.filter(r => r.pet === p.id && isFact(r));
  const active = [], future = [];
  for (const r of records) {
    if (r.type !== 'course' || r.stopped) continue;
    const info = courseInfo(r);
    if (info.future) future.push(r);
    if (info.active) active.push({ course: r, next:info.next?.at || Infinity, order: info.review ? 1 : info.today >= r.perDay ? 2 : 0 });
  }
  // На главной кнопка относится к конкретному курсу с доступным приёмом.
  const courses = active.sort((a, b) => a.order - b.order || a.next-b.next || newestFirst(a.course, b.course)).map(x => x.course);
  future.sort((a, b) => a.date.localeCompare(b.date) || newestFirst(a, b));
  const hasEntries = records.length > 0 || db.weights.some(w => w.pet === p.id);
  return { list, courses, future, hasEntries, status: list.some(u => u.status === 'hot') ? 'hot' : courses.length ? 'treat' : 'ok' };
};
const daysNum = d => (d < 0 ? '−' + -d : String(d));

// У одного дела в месяце могут быть и отметки, и новый срок. Даты под сеткой
// дублируют смысл цвета текстом. Соседние дни курса объединяем в диапазон.
function dateRanges(days) {
  const ranges = [];
  for (const day of [...days].sort()) {
    const d = parseIso(day), last = ranges.at(-1);
    if (last && diffDays(d, last.end) === 1) last.end = d;
    else ranges.push({ start: d, end: d });
  }
  return ranges.map(({ start, end }) => start === end ? fmtFull(start) : `${fmtFull(start)} – ${fmtFull(end)}`).join(', ');
}
function yearRow(r) {
  const cells = Array.from({ length: 12 }, () => []);
  const labels = [];
  for (const [kind, label] of [['done', 'Отмечено'], ['now', 'Срок наступил'], ['plan', 'Впереди']]) {
    const days = r[kind];
    if (!days.size) continue;
    labels.push(`${label}: ${dateRanges(days)}`);
    for (const month of new Set([...days].map(day => Number(day.slice(5, 7)) - 1))) cells[month].push(kind);
  }
  if (r.note) labels.push(r.note);
  return `<div class="pv-grid"><span class="pv-rt">${esc(r.title)}</span>${cells.map(kinds => `<i class="${kinds.join(' ')}" aria-hidden="true"></i>`).join('')}
    <span class="small pv-dates">${esc(labels.join(' · '))}</span></div>`;
}

function calendarFor(p,list) {
  const month=pv.calendar==='month';
  if(!isIso(pv.day)) pv.day=dayKey;
  return `<div class="seg calendar-switch" role="group" aria-label="Вид календаря">
    <button type="button" data-act="calendar-mode" data-v="year" aria-pressed="${!month}">Год</button>
    <button type="button" data-act="calendar-mode" data-v="month" aria-pressed="${month}">Месяц</button>
    </div>${month?monthView(db,p.id,pv.day,dayKey,meta):petYear(p,pv.year,list)}`;
}
function petYear(p, year, list) {
  const yearsWith = new Set([T.getFullYear()]);
  const rows = new Map(), pending = new Map(list.map(u => [u.id, u]));
  let hasDue = false, nRec = 0, nW = 0;
  function add(key, title, day, kind, note = '') {
    const y = Number(day.slice(0, 4));
    yearsWith.add(y);
    if (y !== year) return;
    if (!rows.has(key)) rows.set(key, { title, done: new Set(), now: new Set(), plan: new Set() });
    const row = rows.get(key);
    if (kind) row[kind].add(day);
    if (kind === 'now') hasDue = true;
    if (note) row.note = note;
  }
  for (const r of db.records) {
    if (r.pet!==p.id) continue;
    if (!isFact(r)) {
      const plan=pending.get(r.id);
      if(plan) add(seriesKey(r),r.title,iso(plan.next),plan.d<=0?'now':'plan');
      continue;
    }
    if (r.date.startsWith(year + '-')) nRec++;
    if (r.type === 'course') {
      const key = 'course|' + r.id, start = parseIso(r.date);
      const note = r.stopped ? (r.stopped < r.date ? 'Отменён до начала ' : 'Закончен ') + fmtFull(parseIso(r.stopped))
        : r.date < dayKey ? 'Начало курса ' + fmtFull(start) : '';
      // Само назначение не подтверждает приём лекарства.
      add(key, r.title, r.date, null, note);
      for (let i = 0; i < r.days; i++) {
        const day = iso(addDays(start, i)), taken = r.marks[day] || 0;
        if (taken) add(key, r.title, day, 'done');
        if (!r.stopped && day >= dayKey && taken < r.perDay) add(key, r.title, day, day === dayKey ? 'now' : 'plan');
      }
      continue;
    }
    const key = seriesKey(r);
    const title = r.type === 'visit' ? 'Врач · ' + r.title : r.title;
    add(key, title, r.date, 'done');
    const u = pending.get(r.id);
    if (u) add(key, title, iso(u.next), u.d <= 0 ? 'now' : 'plan');
  }
  for (const w of petWeights(p.id)) {
    if (w.date.startsWith(year + '-')) nW++;
    add('weight', 'Вес', w.date, 'done');
  }
  const years = [...yearsWith].sort((a, b) => a - b);
  const cur = year === T.getFullYear() ? T.getMonth() : -1;
  const spent = yearSpent(p.id, year);
  return `${years.length > 1 ? `<div class="seg pv-years" role="group" aria-label="Год">${years.map(y => `<button type="button" data-act="pv-year" data-v="${y}" aria-pressed="${y === year}">${y}</button>`).join('')}</div>` : ''}
    <div class="card pad pv-year">
      ${rows.size ? `<div class="pv-grid pv-mon"><span></span>${MON1.map((m, i) => `<span class="${i === cur ? 'cur' : ''}">${m[0]}</span>`).join('')}</div>
      ${[...rows.values()].map(yearRow).join('')}
      <div class="pv-legend"><span><i class="done"></i>отмечено</span>${hasDue ? '<span><i class="now"></i>срок наступил</span>' : ''}<span><i class="plan"></i>впереди</span></div>`
      : `<span class="small">В ${year} году записей нет.</span>`}
    </div>
    <div class="pv-sums">
      <div class="stat"><span class="num">${nRec}</span><span class="small">${plural(nRec, 'запись', 'записи', 'записей')} за год</span></div>
      <div class="stat"><span class="num">${nW}</span><span class="small">${plural(nW, 'взвешивание', 'взвешивания', 'взвешиваний')}</span></div>
      <a class="stat" href="#/settings"><span class="num">${spent ? money(spent) : '—'}</span><span class="small">${spent ? 'расходы' : 'цена не указана'}</span></a>
    </div>`;
}

// Вкладка «Паспорт»: зелёная карточка и вес
function petPassport(p, ws) {
  const visits = db.records.filter(r => r.pet === p.id && r.type === 'visit' && isFact(r)).sort(newestFirst);
  const v = visits[0];
  const rows = [['Чип', p.chip], ['Дата рождения', p.birth ? `${parseIso(p.birth).getDate()} ${MONF[parseIso(p.birth).getMonth()]} ${p.birth.slice(0, 4)}` : ''], ['Стерилизация', STERILE[p.sterile]], ['Особенности и аллергии', p.allergy],
    ['Последний врач', v ? `${fmtFull(parseIso(v.date))}, ${v.title}` : '']];
  const empty = rows.slice(0, 4).filter(r => !r[1]).length;
  return `<a class="passport pv-pass" href="#/pet/${p.id}/edit">
    ${rows.map(([k, val]) => `<div class="pv-pline"><span class="psub">${k}</span><span class="${val ? 'title' : 'psub'}">${val ? esc(val) : 'не указано'}</span></div>`).join('')}
    ${empty ? '<span class="psub">Нажмите, чтобы дополнить</span>' : ''}</a>
    <button class="btn-wide" data-act="archive" data-pet="${p.id}">Документы на устройстве</button>
    <details class="card pad scan-choices"><summary>Разобрать документ</summary>
      <div class="stack"><button class="btn-wide" data-act="scan-batch" data-pet="${p.id}">Заключение и назначения</button>
      <button class="btn-wide" data-act="scan-passport" data-pet="${p.id}">Прививки из ветпаспорта</button></div></details>
    <button class="btn-wide" data-act="album" data-pet="${p.id}">Фотоальбом года</button>
    <button class="btn-wide" data-act="summary" data-pet="${p.id}">Сводка за месяц</button>
    ${!p.birth?`<a class="btn-wide" href="#/pet/${p.id}/edit">Указать дату рождения</a>`:''}
    ${weightChart(ws, p)}
    <button class="btn-wide" data-act="care" data-pet="${p.id}" data-v="weight">Вес за период</button>
    <button class="btn-wide" data-act="add" data-type="weight" data-pet="${p.id}">Записать вес</button>`;
}

// Вкладка «Дела»: просроченное крупно, ближайшие сроки, текущие курсы, день рождения
function firstSteps(p,st) {
  if (!readLocal(localKey(scope(),'intro',p.id))) return '';
  return `<section class="card pad stack intro" aria-label="Первые шаги">
    <span class="title">${st.hasEntries ? 'Как напоминать о делах' : 'Первая запись'}</span>
    <p class="para small">${st.hasEntries ? 'Проверьте время и вид уведомлений на этом телефоне.' : 'Укажите дату последнего дела. Повтор и сезон можно выбрать перед сохранением.'}</p>
    <span class="small">${!meta ? 'На устройстве · ждёт подключения' : esc(syncText())}</span>
    <div class="inline-tools">${!st.hasEntries ? `<button type="button" class="btn-dark" data-act="add" data-pet="${p.id}">Добавить запись</button>` : '<a class="btn-dark" href="#/settings">Проверить напоминания</a>'}
    <button class="link" data-act="intro-end" data-id="${p.id}">Пропустить</button></div></section>`;
}
function petTodo(p, st) {
  const hot = st.list.filter(u => u.status === 'hot'), soon = st.list.filter(u => u.status !== 'hot');
  const bd = birthdayNear(p,dayKey);
  const intro = firstSteps(p,st);
  return `${intro}${intro && meta && !meta.setupDone ? setupCard() : ''}${hot.map(u => hotCard(u, false)).join('')}
    ${st.courses.map(courseCard).join('')}
    ${soon.length ? `<div class="card nums pv-soon">${soon.map(u => itemRow(u, false)).join('')}</div>` : ''}
    ${st.future.map(courseCard).join('')}
    ${shopping(db,p.id)}${careShortcut(db,p,dayKey)}
    ${!intro && !st.list.length && !st.courses.length && !st.future.length ? `<div class="card list"><div class="empty">${st.hasEntries ? 'Повторов не запланировано. Записи можно посмотреть в «Истории».' : 'Записей пока нет. Добавьте первую и укажите, когда напомнить.'}</div></div>` : ''}
    ${bd && readLocal(localKey(scope(),'birthday',p.id))!==iso(bd.date)+'|'+p.birth ? `<div class="pv-bday"><span class="pv-bday-n">${bd.years}</span><span class="grow" style="gap:0"><span class="title">${bd.days === 0 ? `Сегодня день рождения — ${bd.years} ${plural(bd.years, 'год', 'года', 'лет')}!` : `Через ${bd.days} ${dayWord(bd.days)} исполнится ${bd.years} ${plural(bd.years, 'год', 'года', 'лет')}`}</span><span class="small">День рождения ${fmtFull(bd.date)}</span>${bd.days===0?`<button class="link" data-act="birthday-hide" data-id="${p.id}">Скрыть до следующего года</button>`:''}</span></div>` : ''}
    ${!intro || st.hasEntries ? `<button class="btn-wide" data-act="add" data-pet="${p.id}">Добавить запись</button>` : ''}`;
}

// Вкладка «История»: все записи и взвешивания по месяцам, фильтр по разделу; удалить и изменить напоминание — здесь
function petHistory(p, ws, list) {
  const pending = new Map(list.map(u => [u.id, u]));
  const f = pv.filter;
  const has = {...Object.fromEntries(Object.keys(TYPES).map(t=>[t,0])),weight:ws.length};
  db.records.forEach(r => { if (r.pet === p.id && isFact(r)) has[r.type]++; });
  const chips = [['all', 'Всё'], ...Object.entries(TYPES).map(([k, t]) => [k, t.tab]), ['weight', 'Вес']].filter(([k]) => k === 'all' || has[k] || k === f);
  const weightRow = w => `<div class="line"><span class="grow" style="gap:0"><span class="title">Вес ${kg(w.kg)} кг</span></span><span class="row-btns" style="align-items:center;flex-wrap:nowrap"><span class="small">${fmtFull(parseIso(w.date))}</span><button class="btn-icon plain" data-act="del-weight" data-id="${w.id}" aria-label="Удалить взвешивание ${kg(w.kg)} кг">${ICONS.trash}</button></span></div>`;
  const {result:items,snippets} = lookupHistory([...db.records.filter(isFact),...ws],p.id,pv);
  items.sort((a,b)=>a.kg && b.kg ? byMeasurement(b,a) : newestFirst(a,b));
  const filtered = !!(pv.q || pv.from || pv.to);
  const shown = items.slice(0, pv.limit);
  let lastMonth = '';
  const rows = shown.map(e => {
    const d = parseIso(e.date), m = `${MONN[d.getMonth()][0].toUpperCase()}${MONN[d.getMonth()].slice(1)} ${d.getFullYear()}`;
    const head = m !== lastMonth ? `<span class="pv-fm">${m}</span>` : '';
    lastMonth = m;
    const snippet = snippets.get(e);
    const area=careTypes[e.type]?.area;
    if(area) return head+`<div class="history-entry" data-entry="${e.id}">
      <div class="line"><span class="grow"><strong>${esc(e.title)}</strong><span class="small">${esc(careText(e))}</span></span>
      <span class="small">${fmtFull(d)}</span></div>
      <div class="inline-tools history-tools"><button class="link" data-act="care" data-pet="${e.pet}" data-v="${area}" data-id="${e.id}">Открыть запись</button></div>
      ${pv.photos?`<div class="history-pictures" data-photos="${e.id}"></div>`:''}</div>`;
    return head + `<div class="history-entry" data-entry="${e.id}">
      ${e.type ? histRow(e, pending.get(e.id)) : weightRow(e)}
      <div class="inline-tools history-tools"><button type="button" class="link" data-act="edit-entry" data-id="${e.id}" data-type="${e.type || 'weight'}" aria-label="Изменить ${esc(e.title || 'вес')} от ${fmtFull(d)}">Изменить</button>
      ${undoControl(e)}${e.ext?.edited ? `<span class="small">Правка ${e.ext.revision} · ${actionLabel({by:e.ext.editor,at:e.ext.edited})} · ${fmtFull(new Date(e.ext.edited))}</span>` : ''}</div>
      ${pv.photos && e.type?`<div class="history-pictures" data-photos="${e.id}"></div>`:''}
      ${clinicLink(scope(),e)}${e.ext?.visitQuestions?.length?`<details class="moves"><summary>Вопросы врачу</summary><ul>${e.ext.visitQuestions.map(q=>`<li>${esc(q)}</li>`).join('')}</ul></details>`:''}
      ${e.type==='visit' || e.type==='observation'?`<button type="button" class="link attach-file" data-act="archive" data-pet="${p.id}" data-linked="${e.id}">Добавить документ</button>`:''}
      ${e.type ? moveLog(e,pending.get(e.id)):''}
      ${snippet ? `<p class="small match">${esc(snippet)}</p>` : ''}
    </div>`;
  }).join('');
  const addBtn = f === 'weight' ? `<button class="btn-wide" data-act="add" data-type="weight" data-pet="${p.id}">Записать вес</button>`
    : careTypes[f]?`<button class="btn-wide" data-act="care" data-v="${careTypes[f].area}" data-pet="${p.id}">${careTypes[f].tab}</button>`
    : TYPES[f] ? `<button class="btn-wide" data-act="add" data-type="${f}" data-pet="${p.id}">Добавить ${TYPES[f].acc}</button>`
    : `<button class="btn-wide" data-act="add" data-pet="${p.id}">Добавить запись</button>`;
  return `<div class="chips pv-chips">${chips.map(([k, l]) => `<button type="button" class="chip${f === k ? ' on' : ''}" data-act="pv-filter" data-v="${k}" aria-pressed="${f === k}">${l}</button>`).join('')}</div>
    ${has.course||has.visit ? `<button type="button" class="btn-wide" data-act="medicines" data-pet="${p.id}">История препаратов</button>`:''}
    <div class="seg hist-switch" role="group" aria-label="Вид истории">
      <button type="button" data-act="history-mode" data-v="list" aria-pressed="${!pv.photos}">Список</button>
      <button type="button" data-act="history-mode" data-v="photo" aria-pressed="${!!pv.photos}">С фото</button>
    </div>
    <div class="history-find">
      <label class="sr" for="history-q">Поиск по истории питомца</label><input id="history-q" type="search" maxlength="160" placeholder="Поиск по истории" value="${esc(pv.q)}" autocomplete="off">
      <details ${pv.from || pv.to || pv.dates ? 'open' : ''} id="history-dates"><summary>Период</summary><div class="field-row">
        <label class="field">С<input type="date" id="history-from" value="${esc(pv.from)}"></label><label class="field">По<input type="date" id="history-to" value="${esc(pv.to)}"></label>
      </div></details>
      <div class="inline-tools small"><span role="status">${pv.from && pv.to && pv.from > pv.to ? 'Начало должно быть не позднее конца периода.' : 'Найдено ' + items.length}${meta?.more ? ' · только в загруженных записях' : ''}</span>
      ${filtered || f!=='all' ? '<button class="link" data-act="reset-history">Сбросить фильтр</button>' : ''}</div>
    </div>
    ${f === 'weight' && !pv.q ? weightChart(items, p) : ''}
    ${shown.length ? `<div class="card list pv-hist">${rows}</div>` : `<div class="card list"><div class="empty">${filtered ? 'Совпадений нет. Измените запрос или сбросьте фильтр.' : 'Записей пока нет.'}</div></div>`}
    <div class="pv-more">${items.length > shown.length ? `<button class="btn-wide" data-act="pv-more">Раньше: ещё ${items.length - shown.length}</button>` : ''}${addBtn}</div>`;
}

function viewPet(id) {
  const p = petById(id);
  if (!p) return viewMissing();
  if (pv.pet !== id) Object.assign(pv, {calendar:'year',day:dayKey,photos:false, q:'',from:'',to:'',pet: id, tab: 'todo', year: T.getFullYear(), filter: 'all', limit: 8 });
  const ws = petWeights(p.id), st = petState(p);
  const overdue = st.list.filter(u => u.d < 0).length;
  const lastW = ws.at(-1);
  const metaLine = [p.breed || KIND[p.kind], age(p.birth,p), lastW ? kg(lastW.kg) + ' кг' : ''].filter(Boolean).join(' · ');
  const flag = overdue ? `<span class="pv-flag">${overdue} просрочено</span>` : st.list[0]?.d === 0 ? '<span class="pv-flag">Срок сегодня</span>' : st.courses.length ? '<span class="pv-flag treat">Идёт лечение</span>' : '';
  const body = pv.tab === 'hist' ? petHistory(p, ws, st.list) : pv.tab === 'year' ? calendarFor(p,st.list) : pv.tab === 'pass' ? petPassport(p, ws) : petTodo(p, st);
  const segAnim = state.segAnim; state.segAnim = false; // вкладка проявляется только сразу после переключения
  return `<header class="pv-hero">${cover(p)}
      <div class="pv-hero-top"><a class="round veil" href="#/" aria-label="Назад на главную">${ICONS.back}</a><a class="round veil" href="#/pet/${p.id}/edit" aria-label="Изменить данные питомца">${ICONS.edit}</a></div>
      <div class="pv-hero-text"><div class="top"><h1 class="h1 big">${esc(p.name)}</h1><span class="pv-meta">${esc(metaLine)}</span></div>${flag}</div>
    </header>
    <div class="seg pv-tabs" role="group" aria-label="Разделы питомца">${PV_TABS.map(([k, l]) => `<button type="button" data-act="pv-tab" data-v="${k}" aria-pressed="${pv.tab === k}">${l}</button>`).join('')}</div>
    <div class="seg-body${segAnim ? ' in-fade' : ''}" data-feedback-pet="${p.id}"><span class="small save-feedback" hidden aria-hidden="true"></span>${body}</div>
    <div class="row-btns pet-tools"><button class="btn-light outline" data-act="doctor" data-pet="${p.id}">К врачу</button>
      <button class="btn-light outline" data-act="care" data-pet="${p.id}">Ежедневные дела</button></div>
    ${activityButton(meta,p.id)}
    <p class="note">Сроки указываете вы, по совету врача или инструкции препарата. Хвостик напоминает, но не заменяет ветеринара.</p>`;
}

let petFormBase = null;
function viewPetForm(id) {
  petFormBase = id ? structuredClone(petById(id)) : null;
  const p = id ? petById(id) : null;
  if (id && !p) return viewMissing();
  const identity = localKey(scope(),'profile',id || 'new');
  const draft = !sessionUnavailable && readLocal(identity);
  const stale = draft && draft.base !== (p?.ts || 0);
  const temp = draft?.temp || id || uid();
  const v = { ...(p || { name: '', kind: 'dog', breed: '', birth: '', color: db.pets.length % PET_COLORS.length, photo: '', chip: '', sterile: '', allergy: '' }) };
  if (draft && !stale) {
    for (const k of ['name','breed','birth','chip','allergy','sterile','kind']) if (typeof draft.values?.[k] === 'string') v[k] = draft.values[k];
    if (PET_COLORS[draft.values?.color]) v.color = Number(draft.values.color);
  }
  if (photoDraft.key !== location.hash) photoDraft = { key: location.hash, value: v.photo || '' };
  const sterOpt = (k, label) => `<label class="opt"><input type="radio" name="sterile" value="${k}" ${(v.sterile || '') === k ? 'checked' : ''}><span>${label}</span></label>`;
  const kindOpt = (k, label) => `<label class="opt"><input type="radio" name="kind" value="${k}" ${v.kind === k ? 'checked' : ''}><span>${label}</span></label>`;
  return `<div class="head"><a class="round" href="${p ? '#/pet/' + p.id : '#/'}" aria-label="Назад">${ICONS.back}</a></div>
    <h1 class="h1">${p ? 'Изменить данные' : 'Новый питомец'}</h1>
    ${!p && db.demo ? '<div class="banner"><span>Сейчас открыт пример. Когда вы добавите своего питомца, пример уберётся.</span></div>' : ''}
    <form class="form" id="pet-form" data-id="${p ? p.id : ''}" data-draft="${esc(identity)}" data-temp="${esc(temp)}" novalidate>
      ${draftNotice(!!draft,stale)}
      <div class="field" role="group" aria-label="Фото, по желанию"><div class="photo-pick" id="pf-photo">${photoField(v)}</div><span class="small" role="status" id="photo-hint"></span></div>
      <div class="field"><label for="pf-name">Кличка</label><input id="pf-name" name="name" type="text" maxlength="40" autocomplete="off" value="${esc(v.name)}" required></div>
      <div class="field" role="group" aria-label="Кто это"><span class="lbl" aria-hidden="true">Кто это</span><div class="chips">${kindOpt('dog', 'Собака')}${kindOpt('cat', 'Кошка')}${kindOpt('other', 'Другой')}</div></div>
      <div class="field-row">
        <div class="field"><label for="pf-breed">Порода, если знаете</label><input id="pf-breed" name="breed" type="text" maxlength="60" autocomplete="off" value="${esc(v.breed)}"></div>
        <div class="field"><label for="pf-birth">Дата рождения, можно примерно</label><input id="pf-birth" name="birth" type="date" max="${iso(T)}" value="${esc(v.birth)}"></div>
      </div>
      <div class="field" id="leap-choice" ${v.birth?.endsWith('-02-29')?'':'hidden'}><label for="pf-leap">В невисокосный год поздравлять</label>
        <select name="leap" id="pf-leap"><option value="02-28">28 февраля</option>
        <option value="03-01" ${((!stale&&draft?.values.leap)||v.ext?.leap)==='03-01'?'selected':''}>1 марта</option></select></div>
      <div class="field" role="group" aria-label="Стерилизован или кастрирован"><span class="lbl" aria-hidden="true">Стерилизация или кастрация</span><div class="chips">${sterOpt('yes', 'Да')}${sterOpt('no', 'Нет')}${sterOpt('', 'Не указано')}</div></div>
      <div class="field-row">
        <div class="field"><label for="pf-chip">Номер чипа</label><input id="pf-chip" name="chip" type="text" inputmode="numeric" maxlength="40" autocomplete="off" value="${esc(v.chip)}"></div>
        <div class="field"><label for="pf-allergy">Особенности и аллергии</label><input id="pf-allergy" name="allergy" type="text" maxlength="200" autocomplete="off" placeholder="Например, не ест курицу" value="${esc(v.allergy)}"></div>
      </div>
      <div class="field" role="group" aria-label="Цвет в приложении"><span class="lbl" aria-hidden="true">Цвет в приложении</span><div class="chips">${PET_COLORS.map((c, i) => `<label class="opt swatch" title="${c.name}"><input type="radio" name="color" value="${i}" ${v.color === i ? 'checked' : ''} aria-label="${c.name}"><span style="background-color:${c.bg}"></span></label>`).join('')}</div></div>
      ${frameFields(v,!stale&&draft?.values)}
      <p class="err" id="pf-err" hidden></p>
      <button class="btn-primary" type="submit">${p ? 'Сохранить' : 'Добавить питомца'}</button>
      <a class="link later" href="${p ? '#/pet/' + p.id : '#/'}">Оставить на потом</a>
    </form>
    ${p ? `<button class="btn-danger" data-act="del-pet" data-id="${p.id}">Удалить ${esc(p.name)} и все записи</button>` : ''}`;
}

// Выбранное, но ещё не сохранённое фото в форме питомца
let photoDraft = { key: '', value: '' };
function photoField(v) {
  const has = okPhoto(photoDraft.value);
  if (!has) return `<button type="button" class="photo-cover empty" data-act="pick-photo"><span class="photo-cam">${ICONS.camera}</span><span class="title">Добавить фото</span><span class="small">Оно станет обложкой карточки</span></button>`;
  return `<button type="button" class="photo-cover" data-act="pick-photo" aria-label="Заменить фото">${cover({ ...v, ext:{}, photo: photoDraft.value })}</button>
    <div class="row-btns"><button type="button" class="btn-light outline" data-act="pick-photo">Заменить</button><button type="button" class="btn-light outline" data-act="remove-photo">Убрать</button></div>`;
}
function refreshPhotoField() {
  const box = document.getElementById('pf-photo');
  if (box) box.innerHTML = photoField({});
}

// Снимок публикуется вместе с остальными полями только после сохранения анкеты.
function setPhoto(key, value) {
  if (key !== location.hash || !document.getElementById('pet-form')) return;
  photoDraft = { key,value };
  refreshPhotoField();
  refreshFrame(document.getElementById('pet-form'),value,cover);
  document.querySelector('#pf-photo [data-act=pick-photo]')?.focus({preventScroll:true});
  document.getElementById('photo-hint').textContent = 'Чтобы применить изменение, сохраните карточку.';
}
function inspectCover() {
  const hint = document.getElementById('photo-hint');
  if (!hint || !okPhoto(photoDraft.value)) return;
  const image = new Image();
  image.onload = () => {
    if (hint.isConnected && Math.min(image.naturalWidth,image.naturalHeight)<500)
      hint.textContent = 'У обложки небольшое разрешение. Можно оставить её или выбрать исходное фото ещё раз.';
  };
  image.src = photoDraft.value;
}

// Открыть снимок и уменьшить до рабочего размера (у фото с телефона бывает 48 Мп — это тяжело для памяти)
async function loadPhotoSource(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
    const w = img.naturalWidth, h = img.naturalHeight;
    if (!w || !h) throw new Error('empty image');
    const k = Math.min(1, 1200 / Math.min(w, h), 4096 / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, c.width, c.height); // прозрачный фон PNG станет белым, а не чёрным
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Сжать выбранный квадрат до 800×800, JPEG. Получается около 100–170 КБ: на карточке шириной в экран iPhone фото остаётся чётким.
function makePhoto(src, sx, sy, side) {
  const size = 800;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  canvas.getContext('2d').drawImage(src, sx, sy, side, side, 0, 0, size, size);
  let q = 0.85, out = canvas.toDataURL('image/jpeg', q);
  while (out.length > PHOTO_MAX - 2000 && q > 0.4) { q -= 0.08; out = canvas.toDataURL('image/jpeg', q); }
  if (!okPhoto(out)) throw new Error('photo too big');
  return out;
}

const photoInput = document.getElementById('photo-file');
photoInput.addEventListener('change', async () => {
  const file = photoInput.files && photoInput.files[0];
  photoInput.value = '';
  if (!file) return;
  const key = location.hash, form = document.getElementById('pet-form'), task = uid();
  if (!form) return;
  form.dataset.photoJob = task;
  try {
    const src = await loadPhotoSource(file);
    if (key === location.hash && form.isConnected && form.dataset.photoJob === task && !sheet) openCrop(src, key);
  } catch (e) {
    if (!form.isConnected || form.dataset.photoJob !== task) return;
    toast('Не получилось открыть это фото. Попробуйте другое, например в формате JPG или PNG.');
  }
});

// ---------- Сканирование заключения ----------
// Распознавание идёт прямо в браузере (Tesseract, файлы в /ocr). Программа и русский словарь (~7 МБ)
// скачиваются при первом скане, дальше работают и без интернета. Фото никуда не отправляется.
let ocrWorker = null, ocrProgress = null;
async function getOcr() {
  if (!window.Tesseract) {
    await new Promise((ok, bad) => { const sc = document.createElement('script'); sc.src = '/ocr/tesseract.min.js'; sc.onload = ok; sc.onerror = bad; document.head.appendChild(sc); });
  }
  if (!ocrWorker) {
    ocrWorker = await window.Tesseract.createWorker('rus', 1, {
      workerPath: '/ocr/worker.min.js', corePath: '/ocr', langPath: '/ocr', workerBlobURL: false,
      logger: m => ocrProgress && ocrProgress(m)
    });
  }
  return ocrWorker;
}
// Снимок документа: уменьшаем до 2400 точек по большей стороне — так быстрее, а буквы ещё читаются
async function loadDocImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
    const k = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Разделы заключения и даты определяем только по строкам без признаков личных данных.
// Обрывки символов вместо текста: мало букв или слишком коротко
// (край листа и рамки бланка превращаются в строки вроде «ооОЛЛЛОо» — в них всего 2–3 разные буквы)
const junk = l => {
  const letters = l.match(/[а-яёa-z0-9]/gi) || [];
  return letters.length < 4 || letters.length / l.length < 0.55 || new Set(letters.join('').toLowerCase()).size < 4;
};
function parseReport(raw,petName='') {
  const { lines, excluded } = reviewReportLines(raw,{petName});
  const kept = lines.filter(line => !junk(line));
  const out = { concl: [], meds: [], why: [] };
  const {date,follow}=reportDates(kept);
  const visitDate=date && parseIso(date)<=T ? date : '';
  const next=follow?.date && parseIso(follow.date)>T &&
    /^(?:(?:повторн|следующ|контрольн)[а-яё]*\s+(?:при[её]м|визит|осмотр|консультация|явка)|явка)(?=\s|[:.—-]|$)/i.test(follow.source)?follow.date:'';
  let cur = null;

  for (const line of kept) {
    const section = reportSection(line);
    if (section) cur = section.key;
    const body = section ? section.body : line;
    if (cur && out[cur] && body) out[cur].push(body);
  }
  const text = kept.join('\n');
  return { concl: out.concl.join('\n'), meds: out.meds.join('\n'), why: out.why.join(' ').slice(0, 80), visitDate, next, text, partsText:lines.join('\n'), excluded };
}

// Шаги скана: выбрать фото → выделить рамкой заключение (можно повернуть) → «Распознать выделенное».
// Рамка нужна, чтобы распознавать только нужную часть листа: так меньше ошибок и в текст не попадает шапка с данными владельца.
const docInput = document.getElementById('doc-file');
docInput.addEventListener('change', async () => {
  const file = docInput.files && docInput.files[0];
  docInput.value = '';
  if (!file || !sheet || sheet.kind !== 'add' || sheet.type !== 'visit') return;
  const draft = sheet, task = (sheet.scanJob = uid());
  try {
    const src = await loadDocImage(file);
    if (sheet !== draft || sheet.scanJob !== task) return;
    sheet.doc = { src, rect: { x: 0.04, y: 0.04, w: 0.92, h: 0.92 } };
    sheet.scanText = '';
    sheet.partsText = '';
    sheet.suggestedNext = '';
    sheet.excluded = [];
    sheet.scanMsg = '';
    renderSheet();
  } catch (e) {
    toast('Не получилось открыть это фото. Попробуйте другое.');
  }
});

// Повернуть снимок на четверть оборота по часовой стрелке
function rotateDoc() {
  const s = sheet.doc.src, c = document.createElement('canvas');
  c.width = s.height; c.height = s.width;
  const ctx = c.getContext('2d');
  ctx.translate(c.width, 0); ctx.rotate(Math.PI / 2); ctx.drawImage(s, 0, 0);
  sheet.doc = { src: c, rect: { x: 0.04, y: 0.04, w: 0.92, h: 0.92 } };
  renderSheet();
}

// Рамка выделения: тянуть за углы — менять размер, за середину — двигать
let lastDrag = 0;
function initDocCrop() {
  const box = document.getElementById('doc-crop'), cv = document.getElementById('doc-view'), sel = document.getElementById('doc-sel');
  if (!box || !cv || !sel || !sheet || !sheet.doc) return;
  const { src } = sheet.doc;
  const k = Math.min(1, 1000 / Math.max(src.width, src.height));
  cv.width = Math.round(src.width * k); cv.height = Math.round(src.height * k);
  cv.getContext('2d').drawImage(src, 0, 0, cv.width, cv.height);
  const place = () => { const r = sheet.doc.rect; Object.assign(sel.style, { left: r.x * 100 + '%', top: r.y * 100 + '%', width: r.w * 100 + '%', height: r.h * 100 + '%' }); };
  place();
  let drag = null;
  sel.tabIndex=0;
  sel.setAttribute('aria-label','Рамка распознавания. Стрелки перемещают, Shift со стрелками меняет размер.');
  sel.addEventListener('keydown',e=>{
    if(!sheet?.doc||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const r=sheet.doc.rect,dir=['ArrowLeft','ArrowUp'].includes(e.key)?-.02:.02;
    const axis=['ArrowLeft','ArrowRight'].includes(e.key)?'x':'y',size=axis==='x'?'w':'h';
    if(e.shiftKey) r[size]=Math.min(1-r[axis],Math.max(.08,r[size]+dir));
    else r[axis]=Math.min(1-r[size],Math.max(0,r[axis]+dir));
    place();
  });
  box.addEventListener('pointerdown', e => {
    if (!sheet || !sheet.doc) return;
    const h = e.target.dataset && e.target.dataset.h;
    if (!h && e.target !== sel) return;
    e.preventDefault();
    box.setPointerCapture(e.pointerId);
    drag = { h: h || 'move', x: e.clientX, y: e.clientY, r: { ...sheet.doc.rect } };
  });
  box.addEventListener('pointermove', e => {
    if (!drag || !sheet || !sheet.doc) return;
    const b = box.getBoundingClientRect();
    const dx = (e.clientX - drag.x) / b.width, dy = (e.clientY - drag.y) / b.height, MIN = 0.08;
    let { x, y, w, h } = drag.r;
    if (drag.h === 'move') { x = Math.min(1 - w, Math.max(0, x + dx)); y = Math.min(1 - h, Math.max(0, y + dy)); }
    else {
      if (drag.h.includes('w')) { const nx = Math.min(x + w - MIN, Math.max(0, x + dx)); w += x - nx; x = nx; }
      if (drag.h.includes('e')) w = Math.min(1 - x, Math.max(MIN, w + dx));
      if (drag.h.includes('n')) { const ny = Math.min(y + h - MIN, Math.max(0, y + dy)); h += y - ny; y = ny; }
      if (drag.h.includes('s')) h = Math.min(1 - y, Math.max(MIN, h + dy));
    }
    sheet.doc.rect = { x, y, w, h };
    place();
  });
  const up = () => { if (drag) lastDrag = Date.now(); drag = null; };
  box.addEventListener('pointerup', up);
  box.addEventListener('pointercancel', up);
}

// Подготовка снимка: выделенная часть, серый цвет, без теней и неровного света, мелкий текст крупнее
function prepareDoc() {
  const { src, rect } = sheet.doc;
  const sx = Math.round(rect.x * src.width), sy = Math.round(rect.y * src.height);
  const sw = Math.max(1, Math.round(rect.w * src.width)), sh = Math.max(1, Math.round(rect.h * src.height));
  const k = Math.min(3, Math.max(1, 1800 / sw), 4000 / Math.max(sw, sh));
  const c = document.createElement('canvas');
  c.width = Math.round(sw * k); c.height = Math.round(sh * k);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
  // Фон листа: сильно уменьшенная и снова растянутая копия — буквы в ней растворяются, остаются тени и свет
  const bgc = document.createElement('canvas');
  bgc.width = Math.max(1, Math.round(c.width / 28)); bgc.height = Math.max(1, Math.round(c.height / 28));
  const bctx = bgc.getContext('2d');
  bctx.imageSmoothingQuality = 'high';
  bctx.drawImage(c, 0, 0, bgc.width, bgc.height);
  const big = document.createElement('canvas');
  big.width = c.width; big.height = c.height;
  const gctx = big.getContext('2d');
  gctx.imageSmoothingQuality = 'high';
  gctx.drawImage(bgc, 0, 0, c.width, c.height);
  const img = ctx.getImageData(0, 0, c.width, c.height), bg = gctx.getImageData(0, 0, c.width, c.height).data, d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const b = 0.299 * bg[i] + 0.587 * bg[i + 1] + 0.114 * bg[i + 2];
    const v = Math.min(255, (g / Math.max(b, 1)) * 255); // делим на фон — тень исчезает
    const out = Math.max(0, Math.min(255, 255 - (255 - v) * 1.8)); // текст темнее, фон белее
    d[i] = d[i + 1] = d[i + 2] = out;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

async function runDocOcr() {
  if (!sheet || !sheet.doc || sheet.scanning) return;
  const draft = sheet, task = (sheet.scanJob = uid());
  const current = () => sheet === draft && sheet.scanJob === task;
  const original = Object.fromEntries(['f-concl','f-meds','f-next','f-date'].map(id => [id, document.getElementById(id)?.value]));
  const status = msg => { if (!current()) return; sheet.scanMsg = msg; const el = document.getElementById('scan-status'); if (el) el.textContent = msg; };
  let img;
  try { img = prepareDoc(); } catch (e) { toast('Не получилось обработать фото. Попробуйте выделить часть поменьше.'); return; }
  sheet.doc = null; sheet.scanning = true; renderSheet();
  status('Готовим распознавание… При первом скане скачивается около 7 МБ, потом работает без интернета.');
  try {
    ocrProgress = m => { if (m.status === 'recognizing text') status(`Распознаём текст… ${Math.round(m.progress * 100)}%`); };
    const ocr = await getOcr();
    if (!current()) return;
    const { data } = await ocr.recognize(img);
    if (!current()) return;
    ocrProgress = null;
    const r = parseReport(data.text || '',petById(sheet.pet)?.name);
    sheet.scanning = false;
    sheet.excluded = r.excluded;
    sheet.requireResume = true;
    if (sheet.dirty) saveDraft();
    if (!r.text.trim()) {
      sheet.scanText = '';
      sheet.scanMsg = r.excluded.length ? 'Отложили все строки для проверки. Перенесите нужный текст в поля вручную.' : 'Текст не нашёлся. Снимите ближе, ровно и при хорошем свете, а рамкой выделите только заключение.';
      renderSheet(); return;
    }
    // Скан дополняет черновик. Для заполненных полей оставляем новый текст рядом.
    let keptDraft = false;
    const set = (id, v) => {
      const el = document.getElementById(id);
      if (!el || !v || el.value === v) return;
      const defaultDate = id === 'f-date' && el.value === iso(T) && !sheet.explicitDate;
      if (el.value !== original[id] || (el.value.trim() && !defaultDate)) {
        keptDraft = true;
        return;
      }
      el.value = v;
    };
    set('f-concl', r.concl.slice(0, 1500));
    set('f-meds', r.meds.slice(0, 1500));
    // Повтор создаёт расписание, его нужно выбрать отдельно.
    sheet.suggestedNext=r.next;
    set('f-date', r.visitDate);
    const t = document.getElementById('f-title');
    if (t && !t.value.trim() && (r.why || r.concl || r.meds)) t.value = r.why || 'Приём у врача';
    const found = r.concl || r.meds;
    sheet.scanText = r.text;
    sheet.partsText = r.partsText;
    sheet.scanOpen = keptDraft || !found;
    sheet.scanMsg = (keptDraft ? 'Ваш ввод сохранён. Сверьте его с текстом ниже и перенесите нужные фрагменты в поля.'
      : found ? 'Проверьте поля перед сохранением. Распознавание может ошибаться.' : 'Не нашли диагноз или назначения. Скопируйте нужный текст в поля ниже.')
      + (r.excluded.length ? ' Строки с возможными личными данными отложены.' : '');
    if (found || sheet.dirty) saveDraft();
    renderSheet();
  } catch (e) {
    if (!current()) return;
    ocrProgress = null;
    sheet.scanning = false;
    sheet.scanMsg = navigator.onLine === false && !ocrWorker ? 'Для первого скана нужен интернет: скачивается программа распознавания.' : 'Не получилось распознать. Попробуйте другое фото.';
    renderSheet();
  }
}

// ---------- Выбор области фото ----------
// Видимый квадрат задаётся центром (cx, cy) и приближением zoom в координатах уменьшенного снимка
const CROP_MAX_ZOOM = 4;
const cropSide = s => Math.min(s.src.width, s.src.height) / s.zoom;
function cropClamp(s) {
  s.zoom = Math.min(CROP_MAX_ZOOM, Math.max(1, s.zoom));
  const half = cropSide(s) / 2;
  s.cx = Math.min(s.src.width - half, Math.max(half, s.cx));
  s.cy = Math.min(s.src.height - half, Math.max(half, s.cy));
}
function openCrop(src, key) {
  sheet = { kind: 'crop', src, key, zoom: 1, cx: src.width / 2, cy: src.height / 2 };
  renderSheet();
  const box = document.getElementById('crop-box'), range = document.getElementById('crop-zoom');
  const pts = new Map();
  let last = null; // прошлое положение: середина между пальцами и расстояние между ними
  const now = () => {
    const p = [...pts.values()];
    const x = p.reduce((a, q) => a + q.x, 0) / p.length, y = p.reduce((a, q) => a + q.y, 0) / p.length;
    return { x, y, d: p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0, n: p.length };
  };
  const move = (dx, dy, k) => {
    const s = sheet;
    if (!s || s.kind !== 'crop') return;
    const perPx = cropSide(s) / box.clientWidth; // сколько точек снимка в одном пикселе экрана
    s.cx -= dx * perPx; s.cy -= dy * perPx;
    if (k) s.zoom *= k;
    cropClamp(s);
    range.value = s.zoom;
    drawCrop();
  };
  const steps = {ArrowLeft:[-14,0],ArrowRight:[14,0],ArrowUp:[0,-14],ArrowDown:[0,14]};
  function adjust(key) {
    if (sheet?.kind !== 'crop') return;
    if (steps[key]) return move(...steps[key],0);
    if (key === 'rotate') {
      const was = sheet.src, turned = document.createElement('canvas');
      turned.width = was.height; turned.height = was.width;
      const ctx = turned.getContext('2d');
      ctx.translate(turned.width,0); ctx.rotate(Math.PI/2); ctx.drawImage(was,0,0);
      sheet.src = turned;
      [sheet.cx,sheet.cy] = [turned.width-sheet.cy,sheet.cx];
    } else if (key === 'reset') Object.assign(sheet,{src,zoom:1,cx:src.width/2,cy:src.height/2});
    move(0,0,0);
  }
  box.tabIndex = 0;
  box.addEventListener('keydown',e=>{
    if (steps[e.key]) { e.preventDefault(); adjust(e.key); }
    if (['+','-','='].includes(e.key)) { e.preventDefault(); move(0,0,e.key==='-'?0.9:1.1); }
  });
  for (const b of sheetHost.querySelectorAll('[data-crop]')) b.addEventListener('click',()=>adjust(b.dataset.crop));
  box.addEventListener('pointerdown', e => {
    box.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    last = now();
  });
  box.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const c = now();
    if (last && last.n === c.n) move(c.x - last.x, c.y - last.y, c.n > 1 && last.d ? c.d / last.d : 0);
    last = c;
  });
  const up = e => { pts.delete(e.pointerId); last = pts.size ? now() : null; };
  box.addEventListener('pointerup', up);
  box.addEventListener('pointercancel', up);
  box.addEventListener('wheel', e => { e.preventDefault(); move(0, 0, Math.exp(-e.deltaY / 400)); }, { passive: false });
  range.addEventListener('input', () => { if (sheet && sheet.kind === 'crop') { sheet.zoom = Number(range.value); cropClamp(sheet); drawCrop(); } });
  drawCrop();
}
function drawCrop() {
  const cv = document.getElementById('crop-view'), s = sheet;
  if (!cv || !s || s.kind !== 'crop') return;
  const px = Math.max(1, Math.round(cv.clientWidth * (window.devicePixelRatio || 1)));
  if (cv.width !== px) cv.width = cv.height = px;
  const side = cropSide(s);
  cv.getContext('2d').drawImage(s.src, s.cx - side / 2, s.cy - side / 2, side, side, 0, 0, px, px);
  for (const out of sheetHost.querySelectorAll('.crop-preview canvas')) {
    const h = px * out.height / out.width;
    out.getContext('2d').drawImage(cv,0,(px-h)*0.3,px,h,0,0,out.width,out.height);
  }
}
function applyCrop() {
  const s = sheet;
  if (!s || s.kind !== 'crop') return;
  const side = cropSide(s);
  let out;
  try { out = makePhoto(s.src, s.cx - side / 2, s.cy - side / 2, side); } catch (e) {
    toast('Не получилось сохранить это фото. Попробуйте другое.');
    return;
  }
  closeSheet();
  setPhoto(s.key, out);
}

function seenText(m) {
  if (m.me) return 'это устройство';
  const ago = Date.now() - m.lastSeen;
  if (ago < 5 * 60e3) return 'недавно в сети';
  const d = new Date(m.lastSeen); d.setHours(12, 0, 0, 0);
  const days = diffDays(T, d);
  return days === 0 ? 'заходил(а) сегодня' : days === 1 ? 'заходил(а) вчера' : 'заходил(а) ' + fmtFull(d);
}

async function familyChange(action,extra={}) {
  const expected=sessionKey(meta);
  try {
    const result=await api('POST','/api/family/'+action,{rightsRev:meta.family.rightsRev,...extra});
    checkSessionKey(expected);
    const rights=await api('GET','/api/family');
    checkSessionKey(expected);
    receiveRights(rights);
    persistOrThrow();
    closeSheet();
    if (result.recoveryKey) {
      sheet={kind:'recovery',key:result.recoveryKey};
      renderSheet();
    } else toast('Права обновлены');
    safeRender();
    sync();
  } catch(e) {
    if (e.status===401) return;
    if (sheet?.kind==='confirm') closeSheet();
    toast(e.code==='bad_code'?'Проверьте ключ восстановления.':'Проверяем права. Если ключ не появился, владелец может выпустить новый.');
    sync();
  }
}
function queueClaim(id,day,release) {
  if (!meta || meta.claimQueue?.some(c=>c.id===id&&c.day===day)) return;
  (meta.claimQueue ||= []).push({id,day,release,op:uid()});
  if (!persist()) return;
  render();
  if (navigator.onLine) sync(); else toast('Заявка на устройстве. После подключения проверим, кто взял дело.');
}
async function flushClaims(expected) {
  while (meta?.claimQueue?.length) {
    const c=meta.claimQueue[0], row=dataFor(db,'record',c.id);
    const available=row && (c.day ? courseInfo(row).active && courseInfo(row).day===c.day : upcoming({pet:row.pet}).some(r=>r.id===c.id));
    const result=available || c.release ? await api('POST','/api/family/claim',c) : null;
    checkSessionKey(expected);
    if (meta.claimQueue?.[0]?.op!==c.op) return;
    meta.claimQueue.shift();
    if (!result) toast('Срок уже закрыт. Договорённость не изменилась.');
    else if (result.holder && result.holder.participantId!==meta.family.participantId) toast('Дело уже взял другой участник — '+result.holder.name);
    else toast(result.holder?'Вы взяли дело':'Дело свободно');
    persistOrThrow();
  }
  const state=await api('GET','/api/family');
  checkSessionKey(expected); receiveRights(state); persistOrThrow();
}
async function openFeed(pet='',more=false) {
  const expected=sessionKey(meta), cache=localKey(scope(),'feed',pet);
  const old=more?sheet.rows:[];
  let payload=readLocal(cache,{items:[],at:0,more:false}), offline=!navigator.onLine;
  const opening=sheet;
  if (!offline) {
    try {
      const result=await api('POST','/api/family/feed',{pet,before:old.at(-1)?.seq});
      checkSessionKey(expected);
      if (sheet!==opening) return;
      payload={items:old.concat(result.items),at:Date.now(),more:result.more};
      writeLocal(cache,{...payload,items:payload.items.slice(0,200)});
    } catch {offline=true;}
  }
  if (sessionKey(meta)!==expected || sessionUnavailable || sheet!==opening) return;
  sheet={kind:'feed',rows:payload.items,pet,at:payload.at,more:payload.more,offline};
  renderSheet();
}
function renderFeed() {
  const {rows,pet,offline,at,more}=sheet;
  sheetHost.innerHTML=`<div class="scrim" data-act="sheet-cancel"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sh-title">
    <div class="grip"></div><h3 id="sh-title">${pet?esc(petById(pet)?.name||'Питомец'):'Изменения в семье'}</h3>
    ${offline?`<p class="small">Нет связи. ${at?'Данные на '+new Date(at).toLocaleString('ru-RU'):'Сохранённых событий нет.'}</p>`:''}
    ${!pet && rows[0] && rows[0].seq>meta.family.read ? `<button type="button" class="btn-dark" data-act="read-feed" ${offline?'disabled':''}>Прочитано</button>`:''}
    ${feedItems(rows,meta,db,esc)}
    ${more && !offline?'<button class="btn-light" data-act="more-feed">Раньше</button>':''}
    <button class="btn-light outline" data-act="sheet-cancel">Закрыть</button></div></div>`;
}
function goEntry(pet,id,kind) {
  closeSheet();
  if (!petById(pet)) {toast('Карточка недоступна'); return;}
  const detail=kind==='record' && dataFor(db,'record',id)?.ext;
  const plan=detail?.planned || detail?.booking;
  Object.assign(pv,{pet,tab:kind==='pet'||plan?'todo':'hist',filter:'all',q:'',from:'',to:'',limit:5000,year:T.getFullYear()});
  const focus=()=>{
    render();
    const entry=[...main.querySelectorAll('[data-entry]')].find(e=>e.dataset.entry===id) ||
      [...main.querySelectorAll('[data-id]')].find(e=>e.dataset.id===id);
    entry?.scrollIntoView({block:'center'});
    if (entry) {entry.tabIndex=-1; entry.focus({preventScroll:true});}
  };
  if (currentRoute().name==='pet' && currentRoute().id===pet) focus();
  else {
    window.addEventListener('hashchange',focus,{once:true});
    location.hash='#/pet/'+pet;
  }
}

function familyMembers() {
  const people = meta.members.length ? meta.members : [{ id: meta.deviceId, name: meta.name, me: true, lastSeen: Date.now() }];
  return `<div class="fam-hero">${db.pets.slice(0, 3).map(cover).join('')}<div class="fam-hero-text"><span class="num">${people.length}</span><span class="grow" style="gap:2px"><span class="title">${plural(people.length, 'устройство', 'устройства', 'устройств')} в журнале</span><span class="fam-sub">${roleName(meta.family?.role)}</span></span></div></div>
    <section class="card list" aria-label="Подключённые устройства">
      ${people.map(m => `<div class="line"><span class="pet-name">${personAvatar(m.name, 40, m.me)}<span class="grow" style="gap:0"><span class="title">${esc(m.name)}${m.me ? ' (вы)' : ''}</span><span class="small">${esc(roleName(m.role || meta.family?.role))} · ${seenText(m)}</span></span></span>${m.me || !manages(meta) ? '' : `<button class="btn-light outline" data-act="kick" data-id="${esc(m.id)}" data-name="${esc(m.name)}" aria-label="Отключить устройство ${esc(m.name)}">Отключить</button>`}</div>`).join('')}
    </section>`;
}

function editableGrants() {return meta?.family?.role==='owner' && !sessionUnavailable;}
function initialGrant() {
  const zone=Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  return {name:'',pet:db.pets[0]?.id,zone,tasks:[],instruction:'',start:wall(Date.now(),zone),end:wall(Date.now()+86400000,zone)};
}
function availableGrants(pet) {
  return [
    ...upcoming({pet}).filter(r=>r.type!=='visit' && !r.ext?.planned && !r.ext?.continuedBy)
      .map(r=>({id:r.id,title:r.title,when:fmtFull(r.next)})),
    ...db.records.filter(r=>r.pet===pet && r.type==='course' && !courseInfo(r).finished)
      .map(r=>({id:r.id,title:r.title,when:'Курс до '+fmtFull(courseInfo(r).end)}))
  ];
}
function renderGrants(s) {
  const title={list:'Временный доступ',edit:'Дела помощника',preview:'Что увидит помощник',sent:'Приглашение готово'}[s.view];
  let view;
  if (!editableGrants()) view='<p class="para">Проверить доступ может владелец.</p>';
  else if (s.view==='list') view=grantsList(s.rows,db.pets);
  else if (s.view==='edit') view=grantEditor(s,db.pets,availableGrants(s.fields.pet));
  else if (s.view==='preview') view=`${helperPanel(s.preview,true)}
    <p class="small">Состояние на момент просмотра. Помощник сможет отметить эти дела онлайн в выбранное время.</p>
    <div class="err" role="alert" id="grant-error" hidden></div>
    <button class="btn-dark" data-act="helper-issue">Создать приглашение</button>
    <button class="btn-light outline" data-act="helper-edit">Изменить</button>`;
  else if (s.view==='sent') {
    const link=location.origin+'/helper.html#'+s.result.code;
    view=`<p class="para">Передайте эту ссылку лично. Войти можно один раз до ${dateTime(s.result.expires,s.fields.zone)} · ${esc(s.fields.zone)}. После закрытия ссылка исчезнет.</p>
      <p class="key" dir="ltr">${esc(link)}</p><button class="btn-dark" data-act="copy" data-v="${esc(link)}">Скопировать ссылку</button>`;
  }
  sheetHost.innerHTML=`<div class="scrim" data-act="sheet-cancel"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sh-title">
    <div class="grip"></div><h3 id="sh-title">${title}</h3>
    ${view}<button class="btn-light outline" data-act="sheet-cancel">Закрыть</button></div></div>`;
}
async function loadGrants() {
  if (!editableGrants()) return;
  const before=sheet;
  try {
    const {grants}=await api('GET','/api/helpers');
    if (!editableGrants()||sheet!==before) return;
    sheet={kind:'helper',view:'list',rows:grants};renderSheet();
  } catch {toast('Не удалось проверить доступ. Проверьте подключение и повторите.');}
}
function readGrant(form) {
  const data=new FormData(form);
  return {...Object.fromEntries(data),tasks:data.getAll('tasks')};
}
async function saveGrant(form) {
  const s=sheet;
  if (!editableGrants() || s?.kind!=='helper' || s.busy) return;
  const fail=text=>{formError('grant-error',text);document.getElementById('grant-error')?.scrollIntoView({block:'nearest'});};
  if (form) s.fields=readGrant(form);
  const {start,end,tasks,zone,name,pet,instruction}=s.fields;
  if (!name.trim()) return fail('Укажите имя помощника.');
  if (!validZone(zone)) return fail('Укажите часовой пояс региона, например Europe/Moscow.');
  const from=moments(start.slice(0,10),start.slice(11),zone),to=moments(end.slice(0,10),end.slice(11),zone);
  if (from.length!==1 || to.length!==1) return fail('На эти часы приходится перевод времени. Выберите однозначное местное время.');
  if (from[0]>=to[0] || to[0]<=Date.now()) return fail('Проверьте даты. Окончание должно быть в будущем после начала доступа.');
  if (from[0]>=Date.now()+7*86400000) return fail('Создайте приглашение, когда до начала останется меньше семи дней.');
  if (!tasks.length || tasks.length>40) return fail('Выберите от одного до 40 дел.');
  if (waiting()) return fail('Сначала дождитесь сохранения изменений в семье.');
  const body={name:name.trim(),pet,tasks,starts:from[0],ends:to[0],zone,instruction};
  s.busy=true;
  const submit=sheetHost.querySelector('button.btn-dark');
  if (submit) submit.disabled=true;
  try {
    const result=await api('POST','/api/helpers',{...body,preview:!!form});
    if (sheet!==s || !editableGrants()) return;
    if (form) {s.preview=result;s.view='preview';}
    else {s.result=result;s.view='sent';}
    renderSheet();
  } catch(e) {
    if (sheet===s) fail(e.code==='tasks_changed'?'Список дел изменился. Проверьте записи в семье.':form?'Связь прервалась. Проверьте данные и повторите.':'Создание не подтверждено. Проверьте список приглашений перед повтором.');
  } finally {s.busy=false;if (submit) submit.disabled=false;}
}

function viewFamily() {
  if (sessionUnavailable) return `<h1 class="h1">Семья</h1>
    <div class="card pad stack"><span class="title">Подключитесь к журналу снова</span>
      <p class="para small">Записи остались на этом устройстве. ${waiting() ? 'Есть неотправленные изменения. Чтобы передать их семье, вернитесь в тот же журнал. ' : ''}Введите ключ восстановления или попросите участника журнала пригласить вас.</p>
      <div class="row-btns"><a class="btn-dark" href="#/join">Ввести код</a><a class="btn-light outline" href="#/settings">Настройки и копия</a></div>
    </div>`;
  if (!meta) {
    const waiting = !db.demo && db.pets.length;
    return `<h1 class="h1">Семья</h1>
      <div class="card pad stack">
        ${waiting
          ? '<span class="title">Подключаемся к серверу</span><p class="para small">Записи сохранены на этом устройстве и попадут в ваш журнал, как только появится связь.</p><div class="row-btns"><button class="btn-dark" data-act="sync-now">Попробовать сейчас</button></div>'
          : '<span class="title">Вести журнал вместе</span><p class="para small">Когда вы добавите своего питомца, Хвостик заведёт для вас журнал. Здесь можно будет пригласить близкого человека вести общие записи.</p>'}
      </div>
      <div class="card pad stack"><span class="title">Вас пригласили?</span><p class="para small">Откройте ссылку из приглашения или введите код.</p><div class="row-btns"><a class="btn-light outline" href="#/join">Ввести код</a></div></div>`;
  }
  return `<header class="head"><div class="top"><h1 class="h1">Семья</h1>${syncLine()}</div></header>
    ${setupCard()}
    <div id="family-members" data-rights="${meta.family?.rightsRev}" data-role="${meta.family?.role}" aria-live="polite">${familyMembers()}</div>
    ${activityButton(meta)}
    ${memberTools(meta,esc)}
    ${editableGrants()?`<section class="card pad stack"><span class="title">Помощник на время</span>
      <p class="para small">Выберите одного питомца и дела. Помощник увидит их только в указанные часы при подключении к интернету.</p>
      <button class="btn-light outline" data-act="helpers">Временный доступ</button></section>`:''}
    ${manages(meta) ? `<section class="card pad stack">
      <span class="title">${meta.family?.role==='legacy'?'Прежний доступ':'Пригласить в семью'}</span>
      <p class="para" id="invite-rights">${meta.family?.role==='legacy' ? 'Права пока равные. Участник сможет менять записи, скачать копию, заменить и удалить журнал, отключать устройства и менять ключ восстановления.' : 'Участник сможет читать и менять общие записи. Только владелец может скачать копию, заменить журнал или удалить питомца, отключать устройства и менять ключ.'}</p>
      <div class="row-btns"><button class="btn-dark" data-act="invite" aria-describedby="invite-rights">Пригласить</button></div>
    </section>`:''}
    <form class="card pad stack" id="rename-form" novalidate>
      <div class="field"><label for="rename">Как вас подписывать</label><input id="rename" type="text" maxlength="30" value="${esc(meta.name)}" autocomplete="given-name"></div>
      <div class="row-btns"><button class="btn-light outline" type="submit">Сохранить имя</button></div>
    </form>
    ${manages(meta) ? `<section class="card pad stack">
      <span class="title">Ключ восстановления</span>
      <p class="para small">Ключ показывается при создании журнала и при выпуске нового ключа. Если сохранённый ключ потерялся, сделайте новый: старый перестанет работать.</p>
      <div class="row-btns"><button class="btn-light outline" data-act="rotate">Сделать новый ключ</button></div>
    </section>`:''}
    <div class="row-btns"><a class="btn-light outline" href="#/join">Перейти в другой журнал</a></div>
    <button class="btn-danger" data-act="leave">Отключить это устройство</button>`;
}

function viewJoin(code) {
  const ownPets = db.demo ? 0 : db.pets.length;
  return `<div class="head"><a class="round" href="#/family" aria-label="Назад">${ICONS.back}</a></div>
    <h1 class="h1">Семейный журнал</h1>
    <form class="card pad form" id="join-form" novalidate>
      <p class="para">Подключитесь к журналу по приглашению — и вы будете видеть тех же питомцев и общие отметки. Ключ восстановления тоже подходит.</p>
      <div class="field"><label for="join-code">Код приглашения или ключ восстановления</label><input id="join-code" type="text" maxlength="40" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCDE-FGHJK" value="${esc(code || '')}"></div>
      <div class="field"><label for="join-name">Как вас подписывать</label><input id="join-name" type="text" maxlength="30" autocomplete="given-name" placeholder="Например, Аня" value="${esc(meta && meta.name !== defaultDeviceName() ? meta.name : '')}"></div>
      ${ownPets || meta ? `<p class="para small" style="color:var(--danger)">При переходе в другой журнал текущие записи на этом устройстве заменятся записями из приглашения. ${manages(meta)&&!sessionUnavailable?'Если они нужны, сначала <a href="#/settings">скачайте копию в настройках</a>.':'Убедитесь, что изменения дошли до семьи. Полную копию может скачать владелец.'} Локальные файлы и черновики в другой журнал не перейдут.${meta?.family?.role==='owner'?' Для возврата владельца сохраните действующий ключ.':''}</p>` : ''}
      <p class="err" id="join-err" hidden></p>
      <button class="btn-primary" type="submit">Подключиться</button>
    </form>`;
}

// Расходы за текущий год: всего, по питомцам и по видам записей
function spendCard() {
  const y=T.getFullYear(), report=yearCosts(null,y);
  const rows=(list,name)=>list.map(r=>`<div class="line"><span>${esc(name(r.key))}</span><span class="title">${rub(r.cents)}</span></div>`).join('');
  return `<section class="card pad stack"><span class="title">Расходы в ${y}</span>
    ${report.rows.length?`<span class="num">${rub(report.cents)}</span>
      <p class="small">По известным суммам · без цены ${report.missing} · бесплатно ${report.free}${report.issues.length?' · проверьте совпадения':''}</p>
      <div>${rows(report.byPet,id=>petById(id)?.name)}</div><div>${rows(report.byType,k=>TYPES[k]?.tab)}</div>`:
      '<p class="para small">Пока расходов нет. Можно указать цену в записи или добавить отдельную покупку.</p>'}
    ${db.pets.length?'<button class="btn-wide" data-act="care" data-v="expense">Расходы за период</button>':''}</section>`;
}
function viewSettings() {
  const stat = (n, a, b, c) => `<span><span class="num">${n}</span><span class="small">${plural(n, a, b, c)}</span></span>`;
  const where = meta
    ? 'Хранится в вашем семейном журнале на сервере и на этом устройстве. Копия в файл — на всякий случай.'
    : 'Пока хранится только в этом браузере. Если очистить данные браузера, записи пропадут.';
  return `<h1 class="h1">Настройки</h1>
    <section class="card pad stack">
      <span class="title">В журнале</span>
      <div class="big-stats">${stat(db.pets.length, 'питомец', 'питомца', 'питомцев')}${stat(db.records.filter(isFact).length, 'запись', 'записи', 'записей')}${stat(db.weights.length, 'взвешивание', 'взвешивания', 'взвешиваний')}</div>
      <p class="para small">${meta?.more ? 'Ещё не все записи загружены. Дождитесь окончания загрузки, чтобы скачать или заменить журнал.' : where}</p>
      ${meta?.more ? '<button class="btn-light outline" data-act="sync-now">Продолжить загрузку</button>' : ''}
      <div class="copy-options stack">
        ${meta?.previousData && manages(meta) ? `<p class="para small">${meta.restoring?'Семья ещё не получила все изменения. Пока доступны обе версии журнала.':'Прежняя версия сохранена до скачивания. Скачайте её перед следующей заменой.'}</p>` : ''}
        ${backupNotice('settings-copy-note')}
        <p class="small para">Документы, личные вопросы и подборки остаются на устройстве. Сохраните нужные файлы отдельно из «Паспорта».${meta?' Для скачивания семейной копии нужна связь, чтобы проверить права.':''}</p>
        <div class="row-btns">
          <button class="btn-dark" data-act="export" aria-describedby="settings-copy-note" ${db.pets.length && !meta?.more ? '' : 'disabled style="opacity:.5"'}>Скачать копию</button>
          ${meta?.previousData ? '<button class="btn-light outline" data-act="export-previous" aria-describedby="settings-copy-note">Скачать копию до замены</button>' : ''}
          <button class="btn-light outline" data-act="inspect" aria-describedby="settings-copy-note">Проверить файл</button>
          <button class="btn-light outline" data-act="import" ${meta?.more ? 'disabled' : ''}>${db.pets.length&&!db.demo?'Заменить журнал':'Загрузить из файла'}</button>
        </div>
      </div>
    </section>
    ${pushCard()}
    ${db.pets.length?quickSettings(scope()):''}
    ${spendCard()}
    ${isStandalone() ? '' : `<section class="passport">
      <span class="title">Установить на телефон</span>
      <p class="para psub">На iPhone откройте сайт в Safari, нажмите «Поделиться» и выберите «На экран „Домой“». На Android откройте меню Chrome и выберите установку приложения. Журнал можно открывать без интернета. Для напоминаний нужна связь.</p>
      ${isIOS || isAndroid ? '<div class="row-btns"><button class="btn-primary" data-act="install-help">Как установить</button></div>' : ''}
    </section>`}
    <button class="btn-danger" data-act="wipe" ${db.pets.length || meta ? '' : 'disabled style="opacity:.5"'}>${meta ? 'Удалить журнал у всех' : 'Удалить все данные'}</button>
    <div class="stack"><button type="button" class="btn-light outline" data-act="check-update">Проверить обновления</button>
    <p class="small" role="status" id="update-status">${esc(updateNote)}</p></div>
    <p class="note">Хвостик ${APP_VERSION}. Напоминает о сроках, но не заменяет ветеринара.</p>`;
}

// ---------- Журнал уведомлений ----------
function noPushJournal() {
  if (db.demo) return 'В примере уведомления не отправляются. Добавьте своего питомца и включите напоминания в настройках.';
  return db.pets.length ? 'Пока журнал хранится только здесь. Подключитесь к интернету, чтобы настроить напоминания.'
    : 'Добавьте своего питомца и включите напоминания в настройках.';
}
function deniedPushHelp() {
  return 'Уведомления для Хвостика запрещены. ' + (isIOS
    ? 'На iPhone откройте «Настройки» → «Уведомления» → «Хвостик» и разрешите уведомления.'
    : 'Разрешите их для этого сайта в настройках браузера или телефона.');
}
function pushOffNotice() {
  const install = isIOS && !isStandalone();
  const denied = pushSupported() && Notification.permission === 'denied';
  const help = install ? 'На iPhone добавьте Хвостик на экран «Домой» и откройте оттуда.'
    : !pushSupported() ? 'Этот браузер не поддерживает уведомления. На iPhone нужна iOS 16.4 или новее.'
    : denied ? deniedPushHelp() : 'На этом устройстве напоминания выключены. Сроки остаются в делах.';
  return `<div class="card pad stack"><p class="para">${help}</p>
    ${install ? '<div class="row-btns"><button class="btn-dark" data-act="install-help">Как добавить</button></div>'
      : pushSupported() && !denied ? '<div class="row-btns"><a class="btn-dark" href="#/settings">В настройки</a></div>' : ''}</div>`;
}
function dayLabel(day) {
  const d = parseIso(day), n = diffDays(d, T);
  const rel = n === 0 ? 'Сегодня' : n === 1 ? 'Завтра' : n === -1 ? 'Вчера' : '';
  return rel ? `${rel}, ${fmtFull(d)}` : `${WD[d.getDay()]}, ${fmtFull(d)}`;
}
function logRows(items) {
  return items.map(it => {
    // Без petId кличка после переименования может принадлежать другому питомцу.
    const p = it.petId && petById(it.petId);
    const inner = `${p ? avatar(p, 36) : ''}<span class="grow"><span class="title">${esc(p ? p.name : it.pet)}</span><span class="small">${esc(it.text)}</span></span>`;
    return p ? `<a class="nrow nlink" href="#/pet/${p.id}">${inner}</a>` : `<div class="nrow">${inner}</div>`;
  }).join('');
}
// В карточке попытки остаётся прежний список. При повторе сервер возьмёт
// текущий план, включая новые дела и исключая выполненные.
function retryPlanChanged(row, plan) {
  const items = plan.items.filter(i => i.day === row.day);
  return items.length !== row.items.length || items.some((it, i) => {
    const old = row.items[i];
    return it.petId !== old.petId || it.pet !== old.pet || it.text !== old.text;
  });
}
function retryHelp(row, plan) {
  // У другого участника известны только настройки на момент последней попытки.
  if (row.me && !pushOn()) return 'Напоминания выключены на этом устройстве.';
  if (row.tz !== Intl.DateTimeFormat().resolvedOptions().timeZone || !row.me)
    return 'Повтор зависит от настроек этого устройства.';
  const end = Math.min(23, meta.push.hour + 2);
  if (row.day !== dayKey || new Date().getHours() > end || row.lastAttemptHour >= end || row.attempts >= 3)
    return 'Время для повтора прошло.';
  if (!plan.items.some(i => i.day === row.day)) return 'В плане на сегодня дел больше нет.';
  if (staleLog() || waiting() || meta.planRevision !== meta.cursor || meta.planSent !== JSON.stringify(plan.items))
    return 'Для повтора нужен актуальный план. Проверьте связь и откройте журнал снова.';
  if (retryPlanChanged(row, plan)) return `План изменился. До ${end}:59 возможна отправка по новому списку.`;
  return `Возможен повтор до ${end}:59, если дела останутся в плане.`;
}
function deliveryTime(row) {
  try {
    return new Intl.DateTimeFormat('ru-RU', { timeZone: row.tz, hour: '2-digit', minute: '2-digit' }).format(row.lastAttemptAt);
  } catch {
    // У старого браузера может не быть часового пояса второго участника.
    // Сервер сохранил местный час. Минуты в поясе просмотра могут отличаться.
    const h = row.lastAttemptHour;
    return Number.isInteger(h) && h >= 0 && h < 24 ? `с ${h}:00 до ${h}:59` : 'время неизвестно';
  }
}
function deliveryCard(row, plan) {
  const [title, detail] = row.status === 'retryable' ? ['Временный отказ', retryHelp(row, plan)]
    : row.status === 'accepted' ? ['Служба приняла уведомление', 'Показ на устройстве подтвердить нельзя.']
    : row.status === 'expired' ? ['Подписка истекла', row.me && !pushOn() ? 'Включите напоминания заново в настройках.' : 'Служба отклонила отправку по прежней подписке.']
    : row.status === 'failed' ? ['Служба не приняла уведомление', 'На этот день повторов больше нет.']
    : ['Нет подтверждения', 'Результат неизвестен. Без ответа службы автоматического повтора в этот день нет.'];
  const device = row.me ? 'Это устройство' : 'Другое устройство';
  const name = row.deviceName ? ` · ${esc(row.deviceName)}` : '';
  const fresh = row.lastAttemptAt > (meta.logSeen || 0);
  // Дата и час принадлежат получателю, а не просматривающему историю.
  const day = fmtFull(parseIso(row.day));
  const time = deliveryTime(row);
  const local = row.tz === Intl.DateTimeFormat().resolvedOptions().timeZone ? '' : ' по местному времени';
  return `<section class="card list nlog" data-delivery="${row.status}" data-mine="${!!row.me}">
    <div class="nday">${device}${name}${fresh ? '<span class="new">новое</span>' : ''}</div>
    <div class="small">${day}, ${time}${local} · Попытка ${Number(row.attempts)}</div>
    <h2 class="title">${title}</h2><p class="para small">${detail}</p>
    ${logRows(row.items)}</section>`;
}
function viewNotifications() {
  const back = `<div class="head"><a class="round" href="#/" aria-label="Назад на главную">${ICONS.back}</a></div><h1 class="h1">Уведомления</h1>`;
  if (!meta || db.demo) return `${back}<div class="card pad"><p class="para">${noPushJournal()}</p></div>`;
  const plan = sharedPlan(), on = pushOn();
  const rows = deliveryRows(meta), legacy = meta.pushLog || [];
  const own = rows.find(r => r.me && r.day === dayKey);
  const current = rows.filter(r => r.day === dayKey || iso(new Date(r.lastAttemptAt)) === dayKey)
    .sort((a, b) => Number(b.me) - Number(a.me));
  const past = rows.filter(r => !current.includes(r));
  const week = iso(addDays(T, 7));
  const revised = own?.status === 'retryable' && retryPlanChanged(own, plan);
  const soon = pushPlan(plan).filter(i => i.day <= week && (i.day !== dayKey || !own || revised));
  const planned = [...new Set(soon.map(i => i.day))].map(day => {
    const time = on && (day !== dayKey || new Date().getHours() < meta.push.hour) ? ` · с ${meta.push.hour}:00` : '';
    return `<section class="card list nlog"><div class="nday">${dayLabel(day)}${time}</div>${logRows(soon.filter(i => i.day === day))}</section>`;
  });
  const pending = on && !own && soon.some(i => i.day === dayKey);
  const end = on && Math.min(meta.push.hour + 2, 23);
  const today = new Date().getHours() > end ? 'Время отправки на сегодня прошло.'
    : `Проверяем дела с ${meta.push?.hour}:00 до ${end}:59.`;
  return `${back}
    ${on ? '' : pushOffNotice()}
    <p class="small para" role="status" id="log-status" hidden></p>
    ${pending ? `<div class="card pad"><div class="title">Это устройство · план на сегодня</div><p class="para small">Попытки в истории нет. ${today}</p></div>` : ''}
    ${timeLog(meta,db,on,esc,localZone(),!!waiting()||staleLog())}
    ${current.map(r => deliveryCard(r, plan)).join('')}
    <h2 class="h2">План на неделю</h2>
    ${plan.incompleteFrom ? `<p class="note">В расписание помещается 400 напоминаний. С ${fmtFull(parseIso(plan.incompleteFrom))} попали не все. ${plan.incompleteFrom > dayKey ? 'Откройте журнал до этой даты, чтобы обновить расписание.' : 'Сверьте дела в журнале сегодня.'} <button type="button" class="link" data-act="renew-plan">Обновить расписание</button></p>` : ''}
    ${planned.join('') || '<div class="card pad"><p class="para small">Других напоминаний на ближайшую неделю нет.</p></div>'}
    ${past.length || legacy.length || !current.length ? '<h2 class="h2">История за 90 дней</h2>' : ''}
    ${meta.pushHistory?.limited ? '<p class="note">Показана только часть истории.</p>' : ''}
    ${past.map(r => deliveryCard(r, plan)).join('')}
    ${legacy.map(l => `<section class="card list nlog"><div class="nday">${dayLabel(l.day)} · Устройство неизвестно</div>
      <p class="para small">Из прежней истории семьи. Данных о получателе нет.</p>${logRows(l.items || [])}</section>`).join('')}
    ${!rows.length && !legacy.length ? '<p class="small para">В истории пока нет попыток отправки.</p>' : ''}`;
}

const viewMissing = () => `<h1 class="h1">Такой страницы нет</h1><div class="card pad stack"><span class="small">Возможно, питомца удалили.</span><div class="row-btns"><a class="btn-dark" href="#/">На главную</a></div></div>`;

// ---------- Маршруты ----------
let quickCheck=null,quickTimer;
function resetQuick() {
  quickCheck=null;
  clearTimeout(quickTimer);
}
function closeQuick() {
  resetQuick();
  if (currentRoute().name==='quick') render();
}
for (const name of ['pagehide','offline']) window.addEventListener(name,closeQuick);
document.addEventListener('visibilitychange',()=>{if(document.hidden)closeQuick();});
window.addEventListener('storage',e=>{if(!e.key||e.key.endsWith(':nearest')) closeQuick();});
function visibleQuick(force=false) {
  const {enabled,pet,detailed}=quickChoice(scope());
  if (!quickCheck||!enabled||quickCheck.scope!==scope()||quickCheck.pet!==pet||quickCheck.detail!==detailed||
      quickCheck.session!==sessionKey(meta)||quickCheck.day!==dayKey||document.hidden||sessionUnavailable||
      (!db.demo&&(!navigator.onLine||!meta||meta.more||!meta.lastReceived||Date.now()-meta.lastReceived>=FRESH_FOR||
        ['error','offline','unlinked','review','update'].includes(syncStatus)))) return null;
  return quickSnapshot({db,pet,day:dayKey,verifiedAt:quickCheck.at,detailed:force||detailed,valid:true});
}
async function checkQuick(button) {
  const {enabled,pet,detailed}=quickChoice(scope());
  if(!enabled) return;
  const session=sessionKey(meta),start=scope(),again=visibleQuick();
  const active=()=>currentRoute().name==='quick'&&sessionKey(meta)===session&&scope()===start&&!document.hidden;
  button.disabled=true;
  try {
    if(!db.demo) {
      if(!meta||!navigator.onLine) throw new Error();
      await withSession(async()=>{ checkSessionKey(session);await verifySession(); });
      if(!meta.lastReceived||Date.now()-meta.lastReceived>=FRESH_FOR) await sync();
      if(!active()||!meta) return;
    }
    refreshToday();
    if(!active()) return;
    quickCheck={scope:start,day:dayKey,pet,detail:detailed,session,at:Date.now()};
    clearTimeout(quickTimer);
    quickTimer=setTimeout(closeQuick,Math.min(FRESH_FOR,midnightIn()));
    const next=visibleQuick(true);
    if(!next||next.neutral) throw new Error();
    if(!next.pet) {toast('Ближайших дел нет');return;}
    if(!detailed||again?.pet===next.pet&&again.record===next.record) {
      Object.assign(pv,{tab:'todo',pet:next.pet,calendar:'year',year:T.getFullYear(),day:dayKey,filter:'all',limit:8,q:'',from:'',to:'',photos:false});
      location.hash='#/pet/'+next.pet;
    } else render();
  } catch(e) {
    if(!active()) return;
    resetQuick();
    if(e.status===401||e.code==='session_changed') handleSessionError(e);
    render();toast('Не удалось проверить доступ. Откройте Хвостик при наличии связи.');
  } finally {button.disabled=false;}
}
function midnightIn() {
  const next=new Date();next.setHours(24,0,0,0);
  return Math.max(1,next.getTime()-Date.now());
}
// Нажатие старого сигнала не подтверждает текущий доступ. Никаких данных
// из локального журнала (включая счётчик дел) до ответа о действующей сессии.
let noticeCheck=null;
function noticePage(r) {
  const opening=noticeCheck;
  if (!opening || opening.hash!==location.hash) {
    const next=noticeCheck={hash:location.hash,session:sessionKey(meta),id:r.id};
    queueMicrotask(()=>verifyNotice(next));
  }
  const problem=noticeCheck.problem;
  return `<h1 class="h1">Хвостик</h1><section id="notice-view" class="card pad stack">
    <p role="status">${esc(problem||'Проверяем доступ к журналу…')}</p>
    ${problem?'<button type="button" class="btn-dark" data-act="notice-check">Проверить ещё раз</button>':''}
    ${problem&&(!meta||db.demo||sessionUnavailable)?'<a href="#/family" class="link">Подключиться к журналу</a>':''}</section>`;
}
async function verifyNotice(opening) {
  const active=()=>noticeCheck===opening && location.hash===opening.hash;
  if (!active()) return;
  const fail=text=>{ if(active()){opening.problem=text;render();} };
  if (!meta || db.demo || meta.leaving || storageBlocked) return fail('На этом устройстве нет доступа к журналу.');
  if (!navigator.onLine) return fail('Чтобы открыть напоминание, подключитесь к интернету.');
  try {
    await withSession(async()=>{
      checkSessionKey(opening.session);
      await verifySession();
      checkSessionKey(opening.session);
    });
    if (!active()) return;
    if (opening.id) {
      Object.assign(pv,{tab:'todo',pet:opening.id,calendar:'year',year:T.getFullYear(),day:dayKey,filter:'all',limit:8,q:'',from:'',to:'',photos:false});
    }
    location.replace(opening.id?'#/pet/'+opening.id:'#/');
    sync();
  } catch(e) {
    if (!active()) return;
    if (e.status===401 || e.code==='session_changed') handleSessionError(e);
    fail(sessionUnavailable?'Подключитесь к журналу заново.':'Нет подтверждения доступа. Проверьте связь и попробуйте ещё раз.');
  }
}
function currentRoute() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (!parts.length) return { name: 'feed' };
  if (parts[0] === 'pets' && parts[1] === 'new') return { name: 'pet-new' };
  if (parts[0] === 'pets') return { name: 'feed' }; // старый адрес раздела «Питомцы» ведёт на главную
  if (parts[0] === 'pet' && parts[1] && parts[2] === 'edit') return { name: 'pet-edit', id: parts[1] };
  if (parts[0] === 'pet' && parts[1]) return { name: 'pet', id: parts[1] };
  if (parts[0] === 'notifications') return { name: 'notifications' };
  if (parts[0] === 'family') return { name: 'family', tab: 'family' };
  if (parts[0] === 'join') return { name: 'join', code: decodeURIComponent(parts[1] || ''), tab: 'family' };
  if (parts[0]==='next') return {name:'quick'};
  if (parts[0]==='notice') return {name:'notice',id:parts.length===2&&/^[a-zA-Z0-9-]{1,64}$/.test(parts[1])?parts[1]:''};
  if (parts[0] === 'settings') return { name: 'settings', tab: 'settings' };
  return { name: 'missing' };
}

const main = document.getElementById('main');
let lastRouteKey = '', lastDepth = 0;

// Нижнее меню уезжает, когда листают вниз, и возвращается, когда листают вверх (выбор владельца).
// Всегда видно в самом верху страницы, после перехода на другой экран и при фокусе с клавиатуры.
// На странице без прокрутки — жест пальцем вверх/вниз или колёсико мыши.
const navEl = document.querySelector('.nav');
const navAway = on => navEl.classList.toggle('away', on);
let navY = window.scrollY, navTick = false, navHold = 0; // navHold: до этого времени не прятать (инерция прокрутки после перехода)
// На коротких страницах (главная с тремя карточками) прокручивать нечего или почти нечего — там меню прячет жест или колёсико.
// Прокрутка меньше 120 точек тоже считается короткой: иначе «верх» и «низ» страницы совпадают и меню не уходит никогда.
const pageFits = () => document.documentElement.scrollHeight - window.innerHeight < 120;
window.addEventListener('scroll', () => {
  if (navTick || pageFits()) return; // «пружинка» iOS на короткой странице не должна возвращать меню
  navTick = true;
  requestAnimationFrame(() => {
    navTick = false;
    // «пружинка» iPhone у краёв страницы не считается прокруткой
    const max = document.documentElement.scrollHeight - window.innerHeight;
    const y = Math.min(Math.max(window.scrollY, 0), max), dy = y - navY;
    if (y < 10 || dy < -8) navAway(false);
    else if (dy > 8 && Date.now() > navHold) navAway(true);
    if (Math.abs(dy) > 8 || y < 10) navY = y;
  });
}, { passive: true });
let touch0 = null;
document.addEventListener('touchstart', e => {
  const t = e.touches[0];
  touch0 = e.touches.length === 1 && !e.target.closest('#sheet, input, textarea, select') ? { x: t.clientX, y: t.clientY } : null;
}, { passive: true });
document.addEventListener('touchmove', e => {
  if (!touch0 || !pageFits()) return;
  const t = e.touches[0], dx = t.clientX - touch0.x, dy = t.clientY - touch0.y;
  if (Math.abs(dy) < 24 || Math.abs(dy) < Math.abs(dx)) return; // короткое касание или жест вбок
  navAway(dy < 0); // палец вверх — спрятать, вниз — показать
  touch0 = null;
}, { passive: true });
window.addEventListener('wheel', e => {
  if (!pageFits() || Math.abs(e.deltaY) < 4 || e.target.closest('#sheet')) return;
  navAway(e.deltaY > 0);
}, { passive: true });
navEl.addEventListener('focusin', () => navAway(false));

// Глубина экрана: вглубь (к питомцу) — въезжает справа, назад — слева, между разделами — проявляется
const DEPTH = { feed: 0, family: 0, settings: 0, missing: 0, join: 1, notifications: 1, pet: 1, 'pet-new': 1, 'pet-edit': 2 };
function render() {
  refreshToday();
  if (sheet?.kind==='panel' && !sheet.active()) closeSheet();
  else if (sheet?.kind==='panel') sheet.onJournal?.();
  const r = currentRoute();
  navEl.hidden=r.name==='notice';
  if (r.name==='notice') {
    resetThumbs();
    main.innerHTML=noticePage(r);
    main.classList.add('narrow');
    document.title='Хвостик';
    const old=document.getElementById('toast');
    if (old) old.hidden=true;
    lastRouteKey=location.hash;
    return;
  }
  noticeCheck=null;
  const html = r.name === 'feed' ? viewFeed()
    : r.name === 'pet' ? viewPet(r.id)
    : r.name === 'pet-new' ? viewPetForm(null)
    : r.name === 'pet-edit' ? viewPetForm(r.id)
    : r.name === 'family' ? viewFamily()
    : r.name === 'join' ? viewJoin(r.code)
    : r.name === 'quick' ? quickPage(visibleQuick(),quickChoice(scope()).enabled)
    : r.name === 'settings' ? viewSettings()
    : r.name === 'notifications' ? viewNotifications()
    : viewMissing();
  // Не отвлекаем от незавершённой формы, сверку показываем на ближайшем экране журнала.
  const editable = ['pet-new', 'pet-edit', 'join'].includes(r.name);
  const status = r.name!=='quick' && !editable && !html.includes('data-sync-status') ? syncLine() : '';
  const previous = document.activeElement;
  const keepPush = location.hash === lastRouteKey && main.contains(previous)
    && previous?.matches(':is(#push-hour, #push-privacy, #timed-push, #birthday-push, [data-act^="push-"], .bell, a.nlink, a[href="#/settings"]):focus-visible');
  const keepDose = location.hash === lastRouteKey
    && previous?.matches('button:is([data-act=take], [data-act=untake]):focus-visible');
  const focused = location.hash === lastRouteKey && previous?.closest('.history-find');
  const caret = focused && previous.selectionStart, savedY = window.scrollY;
  const expanded = new Set([...main.querySelectorAll('details[data-persist][open]')].map(e=>e.dataset.persist));
  resetThumbs();
  main.innerHTML = (editable||r.name==='quick' ? '' : reviewCard()) + status + (storageBlocked ? '' : html);
  const profile=main.querySelector('#pet-form');
  profile?.querySelector('#appearance')?.addEventListener('toggle',()=>refreshFrame(profile,photoDraft.value,cover));
  const pictures=main.querySelector('.pv-hist');
  if (pictures && pv.photos) fillPhotos(pictures,scope(),pv.pet).catch(()=>{
    if (pictures.isConnected) pictures.insertAdjacentHTML('beforebegin','<p class="small">Снимки на этом устройстве недоступны</p>');
  });
  for (const e of main.querySelectorAll('details[data-persist]')) if (expanded.has(e.dataset.persist)) e.open = true;
  if (focused) {
    const el = document.getElementById(previous.id);
    el?.focus({preventScroll:true});
    if (el && typeof caret === 'number') el.setSelectionRange(caret,previous.selectionEnd);
    window.scrollTo(0,savedY);
  }
  if (!manages(meta)) {
    for (const node of main.querySelectorAll('[data-act]')) if (accessActions.has(node.dataset.act)) {
      if (['export','import'].includes(node.dataset.act)) {node.disabled=true;node.title='Доступно владельцу';}
      else node.remove();
    }
    const note=document.getElementById('settings-copy-note');
    if (note) note.insertAdjacentHTML('beforebegin','<p class="small">Скачивание и замена доступны только владельцу. Вы можете проверить файл на устройстве.</p>');
  }
  if (editable) inspectCover();
  refreshFeedback();
  if (r.name === 'notifications') showLogStatus();
  if (keepPush) {
    // Уведомления перерисовываются и после фонового ответа. Сохраняем выбранное дело или настройку.
    const target = previous.tagName === 'A'
      ? [...main.querySelectorAll('a')].find(a => a.href === previous.href
        && a.closest('.nlog')?.dataset.mine === previous.closest('.nlog')?.dataset.mine)
      : previous.tagName === 'SELECT' ? document.getElementById(previous.id)
      : previous.dataset.act === 'push-retry' ? document.getElementById('push-privacy')
      : main.querySelector(`[data-act="${previous.dataset.act}"]`) || main.querySelector('[data-act=push-on], [data-act=push-test]');
    target?.focus({ preventScroll: true });
  }
  if (keepDose) {
    // После отметки, отмены и фоновой синхронизации остаёмся на том же курсе.
    // На главной кнопка может перейти к другому курсу. Тогда выбираем имя питомца.
    const buttons = Array.from(main.querySelectorAll('button:is([data-act=take], [data-act=untake]):enabled'))
      .filter(b => b.dataset.id === previous.dataset.id);
    const link = previous.closest('.pcard')?.querySelector('.pc-name');
    const target = buttons.find(b => b.dataset.act === previous.dataset.act) || buttons[0]
      || (link && Array.from(main.querySelectorAll('.pc-name')).find(a => a.href === link.href));
    target?.focus();
  }
  // Открыли журнал уведомлений — новые становятся просмотренными (метка «новое» видна до следующего захода)
  if (r.name === 'notifications' && meta && lastLogAt() > (meta.logSeen || 0)) { meta.logSeen = lastLogAt(); persist(); }
  main.classList.toggle('narrow', ['feed', 'pet', 'pet-new', 'pet-edit', 'settings', 'family', 'join', 'notifications'].includes(r.name));
  const tab = r.tab || 'feed';
  document.querySelectorAll('.nav [data-route]').forEach(a => {
    if (a.dataset.route === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  const key = location.hash;
  if (key !== lastRouteKey) {
    const d = DEPTH[r.name] ?? 0;
    main.classList.remove('in-fwd', 'in-back', 'in-fade');
    main.style.minHeight = ''; // запас высоты от переключения разделов нужен только на одном экране
    if (lastRouteKey) { void main.offsetWidth; main.classList.add(d > lastDepth ? 'in-fwd' : d < lastDepth ? 'in-back' : 'in-fade'); }
    window.scrollTo(0, 0); lastRouteKey = key; lastDepth = d;
    navAway(false); navY = 0; navHold = Date.now() + 500;
  }
  const overdue = r.name!=='quick' && db.pets.length ? upcoming().filter(u => u.status === 'hot').length : 0;
  document.title = overdue ? `(${overdue}) Хвостик` : 'Хвостик';
}
// Несохранённое фото не должно «всплывать» при следующем открытии формы
window.addEventListener('hashchange', () => {
  resetQuick();
  const fromPet=lastRouteKey.match(/^#\/pet\/([^/]+)$/)?.[1];
  const fromLog = lastRouteKey === '#/notifications';
  const fromSettings = lastRouteKey === '#/settings';
  if (fromSettings && !pushDraft()?.saving) pushEdit = null;
  closeSheet(); photoDraft = { key: '', value: '' }; render(); main.focus({ preventScroll: true });
  if (fromPet && currentRoute().name==='feed') {
    const card=[...main.querySelectorAll('.pcard')].find(c=>c.dataset.feedbackPet===fromPet);
    if (card) {
      card.querySelector('.pc-name')?.focus({preventScroll:true});
      const box=card.getBoundingClientRect();
      if (box.top<0 || box.bottom>Math.min(innerHeight-12,navEl.getBoundingClientRect().top || innerHeight))
        card.scrollIntoView({block:box.height>innerHeight-100?'start':'center'});
    }
  }
  if (fromLog && currentRoute().name === 'feed') main.querySelector('.bell')?.focus({ preventScroll: true });
  if (fromLog && currentRoute().name === 'settings') document.getElementById('push-hour')?.focus();
  if (currentRoute().name === 'notifications') {
    if (fromSettings) main.querySelector('a[href="#/settings"]')?.focus({ preventScroll: true });
    fetchLog(true);
  }
  if (currentRoute().name === 'settings' && meta?.pushUnconfirmed) fetchLog(true);
});

// ---------- Уведомление внизу ----------
// Один текст для диктора в toast. Статус на самой карточке отражает
// запись на этом устройстве и последующее подтверждение обмена.
function clearFeedback() {
  clearTimeout(feedbackTimer);
  feedback=null;
  document.querySelectorAll('.save-feedback').forEach(el=>{
    el.hidden=true;el.textContent='';
  });
}
function refreshFeedback() {
  if(!feedback) return;
  const {key,pet,record,kind}=feedback;
  if(scope()!==key || !db.records.some(r=>r.id===record&&r.pet===pet)||sessionUnavailable) return clearFeedback();
  const item=meta?.pending?.[objectKey('record',record)];
  const transfer=!meta?'Сохранено на устройстве':item?.conflict||syncStatus==='review'?'Нужна сверка':
    item?(syncStatus==='error'?'Не отправлено, повторим':'Ждёт отправки'):meta.more?'Проверяем обмен':'Получено семьёй';
  for(const node of main.querySelectorAll('[data-feedback-pet]')) {
    if(node.dataset.feedbackPet!==pet) continue;
    const label=node.querySelector('.save-feedback');
    if(!label) continue;
    // Состояние отправки не должно скрывать остаток приёмов или следующее дело.
    label.textContent=kind+' · '+transfer;label.hidden=false;
    if(!feedback.painted) {
      feedback.painted=true;
      const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches||navigator.hardwareConcurrency<=2||navigator.deviceMemory<=2;
      if(!reduced&&node.animate) node.animate([{opacity:.8},{opacity:1}],{duration:190,easing:'ease-out'});
    }
  }
}
function markFeedback(row,kind) {
  clearFeedback();
  feedback={key:scope(),pet:row.pet,record:row.id,kind};
  feedbackTimer=setTimeout(clearFeedback,7000);
}
let toastTimer;
function toast(msg,undo) {
  const el = document.getElementById('toast');
  el.textContent = msg; el.hidden = false;
  if (undo) {
    const b=document.createElement('button');
    b.type='button';
    Object.assign(b.dataset,{act:'undo-entry',id:undo.row,v:undo.action});
    b.textContent='Отменить';
    el.append(b);
  }
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, undo?10000:3600);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Скопировано');
  } catch (e) {
    toast('Не получилось скопировать. Выделите текст и скопируйте вручную.');
  }
}

// ---------- Нижний лист: новая запись, приглашение, подтверждения ----------
const sheetHost = document.getElementById('sheet');
let sheet = null, sheetOpener = null;

// Сохраняет связанные операции одного действия в одном снимке, используя
// ту же очередь и те же проверки, что и обычная запись.
function commitEntries(changes) {
  const values=[], ids=new Set(),stamp=Date.now();
  for (const {kind='record',base,row} of changes) {
    const current=dataFor(db,kind,row.id),key=objectKey(kind,row.id);
    if (!LIST[kind] || ids.has(key) || (base?!equivalent(base,current):current) || (kind!=='pet'&&!petById(row.pet))) return false;
    ids.add(key);
    const edited=base?{...row,ext:editedDetails(row,myName(),stamp)}:{...row,...entryOrigin(),
      ...(kind==='record'?{created:stamp,by:myName()}:kind==='weight'&&myName()?{by:myName()}:{}),ts:stamp};
    const clean=CLEAN[kind](edited);
    if (!clean || Object.entries(edited).some(([k,v])=>!equivalent(v,clean[k]))) return false;
    values.push({kind,row:clean,base});
  }
  for(const {kind,row,base} of values) {
    const target=db[LIST[kind]];
    if (base) target[target.findIndex(r=>r.id===row.id)]=row;else target.push(row);
    touch(kind,row);
  }
  if (!save()) return false;
  safeRender();
  return true;
}

function showCare(area,pet,id) {
  if (area==='expense'||area==='weight') return startPanel(pet,openFinance,{id,area,chart:weightChart});
  if (area==='clinics') return startPanel(pet,openClinics,{id});
  if (area==='trips') return startPanel(pet,openTrips,{id,open:showCare});
  if (area==='templates') return startPanel(pet,openTemplates,{use(ref,t) {
    closeSheet();
    const x=t.ext.care, s=blankSheet('groom',pet);
    Object.assign(s,repeatOptions({months:x.months,repDays:x.days,season:x.season}),{
      followSeries:ref.id,seriesChoice:String(ref.ts||0),values:{'f-title':t.title,'f-date':dayKey,'f-cost':''}});
    startDraft(s);
  }});
  startPanel(pet,openCare,{area,id,open:showCare});
}

function startPanel(pet,open,options={}) {
  if (pet&&!petById(pet)) {toast('Карточка недоступна');return;}
  if (sheet) closeSheet();
  const key=scope();
  const panel=makePanel({
    host:sheetHost,scope:key,pet,uid,options,meta:()=>meta,db:()=>db,today:()=>dayKey,waiting,person:myName,
    current:()=>sheet===panel&&scope()===key&&(!pet||!!petById(pet)),
    redraw:renderSheet,refresh:safeRender,goEntry,
    close:closeSheet,toast,sync,api,edit:openEdit,commit:commitEntries,
    add(type,id=pet) {closeSheet();openAdd(type,id);},
    owner:()=>manages(meta)&&!sessionUnavailable,
    start:(open,options,other=pet)=>startPanel(other,open,options)
  });
  sheet=panel;
  panel.show(petById(pet)?.name||'Хвостик','<span role="status" class="small">Открываем…</span>');
  panel.run(()=>open(panel));
}

function closeSheet() {
  sheet?.dispose?.();
  const opener = sheetOpener;
  sheetOpener = null;
  document.querySelector('.shell').inert = false;
  sheet = null;
  sheetHost.innerHTML = '';
  if (opener?.isConnected) opener.focus({ preventScroll: true });
}
// Плавно уехать вниз и закрыться
function closeSheetAnimated() {
  const sh = sheetHost.querySelector('.sheet'), scrim = sheetHost.firstElementChild;
  if (!sh || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { closeSheet(); return; }
  sh.style.transition = 'transform 0.24s cubic-bezier(0.3, 0, 0.8, 0.15)';
  sh.style.transform = 'translateY(105%)';
  if (scrim) { scrim.style.transition = 'background-color 0.24s ease'; scrim.style.backgroundColor = 'rgba(21, 21, 21, 0)'; }
  const was = sheet;
  setTimeout(() => { if (sheet === was) closeSheet(); }, 240);
}
// Смахнуть окно вниз: тянем, когда содержимое прокручено до верха; отпустили ниже 110 точек или резко — закрываем
function enableSheetSwipe(sh) {
  let y0 = null, dy = 0, t0 = 0, drag = false;
  const scrim = sheetHost.firstElementChild;
  sh.addEventListener('touchstart', e => {
    if (e.touches.length !== 1 || e.target.closest('.crop-box, .doc-crop, textarea, input[type=range]')) { y0 = null; return; }
    y0 = e.touches[0].clientY; t0 = Date.now(); dy = 0; drag = false;
  }, { passive: true });
  sh.addEventListener('touchmove', e => {
    if (y0 === null) return;
    const d = e.touches[0].clientY - y0;
    if (!drag) {
      if (d > 8 && sh.scrollTop <= 0) { drag = true; sh.style.transition = 'none'; }
      else if (Math.abs(d) > 8) { y0 = null; return; }
      else return;
    }
    e.preventDefault();
    dy = Math.max(0, d);
    sh.style.transform = `translateY(${dy}px)`;
    if (scrim) scrim.style.backgroundColor = `rgba(21, 21, 21, ${Math.max(0, 0.5 - dy / 900)})`;
  }, { passive: false });
  const end = () => {
    if (!drag) { y0 = null; return; }
    drag = false; y0 = null;
    if (dy > 110 || (dy > 40 && dy / Math.max(1, Date.now() - t0) > 0.6)) { lastDrag = Date.now(); closeSheetAnimated(); return; }
    sh.style.transition = 'transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1)';
    sh.style.transform = '';
    if (scrim) scrim.style.backgroundColor = '';
  };
  sh.addEventListener('touchend', end);
  sh.addEventListener('touchcancel', end);
}

function scope() { return journalScope(db, meta); }
function draftKey(s) { return localKey(scope(),'add',s.pet,s.planned?'planned':s.type,s.base?.id || s.visitPlan?.id || 'new'); }
function draftNotice(active, stale = false) {
  return `<div class="draft-note" ${active ? '' : 'hidden'}>
    <span>${stale ? 'Исходная запись изменилась. Сравните с сохранённой версией.' : 'На этом устройстве остался черновик.'}</span>
    <div><button type="button" class="link" data-act="draft-resume">Продолжить</button>
    <button type="button" class="link" data-act="draft-drop">Удалить черновик</button></div></div>
    <p class="draft-error" aria-live="assertive" data-draft-error hidden>Черновик не сохранился. Освободите место или скопируйте текст перед выходом.</p>`;
}
function draftResult(f, ok) {
  if (!f) return;
  const alarm = f.querySelector('[data-draft-error]');
  if (alarm) {
    alarm.hidden = ok;
    if (!ok) {
      f.querySelector('.actions, button[type=submit]')?.before(alarm);
      if (!f.dataset.warned) toast('На устройстве нет места для черновика. Скопируйте текст перед выходом.');
      f.dataset.warned = '1';
    }
  }
  f.toggleAttribute('data-unsaved',!ok);
  const later = f.querySelector('[data-act=sheet-cancel]');
  if (later && f.id === 'add-form') later.textContent = ok ? 'Оставить на потом' : 'Закрыть';
}
function saveDraft() {
  const f = document.getElementById('add-form');
  if (!f || sheet?.kind !== 'add' || sessionUnavailable || !petById(sheet.pet) || sheet.committed) return;
  if (sheet.staleDraft) return;
  const draft = collectAdd(f,sheet);
  if (sheet.requireResume) draft.requireResume = true;
  sheet.values = draft.values;
  sheet.dirty = true;
  const ok = writeLocal(draftKey(sheet), draft);
  draftResult(f,ok);
  sheet.failedDraft = !ok;
  return ok;
}
function saveProfileDraft(f) {
  if (sessionUnavailable || !f?.isConnected || f.dataset.saved) return;
  const values = Object.fromEntries(new FormData(f).entries());
  draftResult(f,writeLocal(f.dataset.draft,{values, temp:f.dataset.temp, base:petFormBase?.ts || 0}));
}
function blankSheet(t, pet) {
  return { kind:'add', type:t, pet, months:TYPES[t]?.months ?? 3, rep:TYPES[t] && !TYPES[t].months ? 'none' : 'm',
    repUnit:'w', repN:2, season:false, sFrom:3, sTo:11, days:7, perDay:2, error:'' };
}
function startDraft(s, transfer = null) {
  const draft = !sessionUnavailable && (transfer || readLocal(draftKey(s)));
  if (draft && (draft.requireResume || draft.base !== (s.base?.ts || 0))) s.staleDraft = draft;
  else if (restoreAdd(s,draft)) s.resumed = s.dirty = true;
  sheet = s;
  sheet.fresh = true;
  renderSheet();
  if (transfer) saveDraft();
}
function openAdd(type, pet) {
  if (!db.pets.length) { toast('Сначала добавьте питомца'); location.hash = '#/pets/new'; return; }
  const r = currentRoute();
  const t = type || (r.name === 'pet' && pv.pet === r.id && TYPES[pv.filter] && !TYPES[pv.filter].area ? pv.filter : 'treatment');
  startDraft(blankSheet(t, pet || (r.name === 'pet' && petById(r.id) ? r.id : db.pets[0].id)));
}
function rejectField(id, message) {
  const field = document.getElementById(id);
  const slot = sheetHost.querySelector('[data-save-error],.err:not([data-draft-error])');
  if (field && slot) problem(field,message,slot);
  else { sheet.error = message; renderSheet(); }
}
function finishDraft() {
  sheet.committed = true;
  writeLocal(draftKey(sheet),null);
  if (sheet.transferFrom) writeLocal(sheet.transferFrom,null);
}

function staleConfirmation() {
  closeSheet();
  render();
  toast('Запись уже изменилась. Проверьте её и попробуйте снова.');
}

function rememberUndo(row, action, kind, message) {
  const ref = {row:row.id, pet:row.pet, action:action.id, kind, ts:row.ts};
  writeLocal(localKey(scope(),'undo',row.pet),ref);
  markFeedback(row,kind==='done'?'Готово':'Срок изменён');
  toast(petById(row.pet).name+' · '+message,ref);
}
function availableUndo(row) {
  const ref=readLocal(localKey(scope(),'undo',row.pet));
  return ref?.row===row.id && row.ts===ref.ts ? ref : null;
}
function undoControl(row) {
  const ref=availableUndo(row);
  return ref ? `<button type="button" class="link" data-act="undo-entry" data-id="${row.id}" data-v="${ref.action}">Отменить ${ref.kind==='done'?'выполнение':'перенос'}</button>` : '';
}
function undoEntry(id, refId) {
  const row=dataFor(db,'record',id);
  const ref = row && availableUndo(row);
  const stale=()=>toast('Дело уже изменилось. Сверьте последнюю отметку с семьёй.');
  if (!ref || ref.action!==refId || meta?.pending?.[objectKey('record',id)]?.conflict) return stale();
  const x = row.ext ||= {};
  const at=Date.now();
  if (ref.kind==='done') {
    const active=liveDone(row);
    if (!active.some(a=>a.id===refId) || !db.records.some(r=>r.id===row.sourceId)
        || db.records.some(r=>r.sourceId===row.id&&!isUndone(r))) return stale();
    if (active.length>1) return toast('Выполнение подтвердили и другие. Сверьте отметки, дело осталось закрытым.');
    (x.corrections ||= []).push({id:uid(),ref:refId,at,by:myName()});
  } else {
    const move=x.moves?.findLast(m=>!m.cancelledAt);
    if (!move || move.id!==refId || !upcoming({pet:row.pet}).some(r=>r.id===id)) return stale();
    Object.assign(move,{cancelledAt:at,cancelledBy:myName()});
    row.snooze=move.prior || null;
    if (x.planned && move.priorDate) {
      row.date=row.nextDate=move.priorDate;
      if (move.priorInstant) Object.assign(x,{instant:move.priorInstant,time:move.priorTime,zone:move.priorZone});
      else {delete x.time;delete x.zone;delete x.instant;}
    }
  }
  touch('record',row);
  if (!save()) return;
  clearFeedback();
  writeLocal(localKey(scope(),'undo',row.pet),null);
  const next=upcoming({pet:row.pet}).find(r=>r.id===(row.sourceId && ref.kind==='done'?row.sourceId:id))?.next;
  render();
  toast(next?'Отменили. Срок — '+fmtFull(next):'Отменили. Проверьте обновлённые дела.');
}
function moveLog(r, pending) {
  const moves=r.ext?.moves||[];
  const active=moves.filter(m=>!m.cancelledAt);
  const corrections=db.records.filter(c=>c.sourceId===r.id).flatMap(c=>c.ext?.corrections||[]);
  if (!moves.length && !corrections.length && !r.snooze) return '';
  const current=pending?.next || null;
  return `<details class="moves" data-persist="moves-${r.id}"><summary>Переносы · ${active.length}${corrections.length?' и отмены':''}</summary>
    <p>${moves.length ? 'Исходный срок — '+fmtFull(parseIso(moves[0].original))+'. ' : 'История до обновления неизвестна. '}
    ${current?'Текущий срок — '+fmtFull(current):'Дело закрыто'}</p>
    <ul>${moves.map(m=>`<li>${fmtFull(parseIso(m.from))} → ${fmtFull(parseIso(m.to))} · ${esc(m.by || 'Участник семьи')} · ${m.choice==='opening'?'начало сезона':m.choice==='reschedule'?'выбор даты':'завтра'}${m.cancelledAt?' · отменено '+fmtFull(new Date(m.cancelledAt)):''}</li>`).join('')}
    ${corrections.map(c=>`<li>Выполнение отменено · ${actionLabel(c)} · ${fmtFull(new Date(c.at))}</li>`).join('')}</ul></details>`;
}
function postponedInfo(r, date, choice) {
  const before=dueDate(parseIso(r.date),r,T);
  const original=dueDate(parseIso(r.date),{...r,snooze:null},T);
  return {id:uid(),at:Date.now(),by:myName(),from:iso(before),to:iso(date),day:dayKey,
    original:r.ext?.moves?.[0]?.original || iso(original),prior:r.snooze||null,choice};
}
function postpone(record, date, choice) {
  const move=postponedInfo(record,date,choice || (sheet?.kind==='season' && +date===+sheet.opening?'opening':'tomorrow'));
  const moves=record.ext?.moves||[];
  if (moves.length>=500) return toast('Слишком много переносов. Измените расписание дела.');
  if (record.ext?.planned) {
    move.priorDate=record.date;
    const {instant,time,zone}=record.ext;
    if (time) {
      const planned=resolveWall(iso(date),time,zone);
      if (planned.problem) {
        openEdit('visit',record.id);
        const field=document.getElementById('f-date');
        if (field) {field.value=iso(date);formNotice('В этот день меняются часы. Проверьте время и подтвердите перенос.');}
        return;
      }
      Object.assign(move,{priorInstant:instant||moments(record.snooze||record.date,time,zone)[0],priorTime:time,priorZone:zone});
      record.ext.instant=planned.at;
    }
  }
  record.ext={...record.ext,moves:[...moves,move]};
  record.snooze = iso(date);
  touch('record', record);
  if (save()) {
    if (sheet?.kind === 'season') closeSheet();
    rememberUndo(record,move,'move',`перенесли на ${fmtFull(date)}`);
  }
  render();
}

function openConfirm({ title, text, ok, onOk }) {
  sheet = { kind: 'confirm', title, text, ok, onOk, originalJournal: committed, busy: false };
  renderSheet();
}

function renderSheet() {
  const first = !sheetHost.firstElementChild;
  const previous = document.activeElement;
  if (first) sheetOpener = previous;
  document.querySelector('.shell').inert = true;
  // окно перерисовывается при каждом нажатии внутри — запоминаем прокрутку, чтобы оно не прыгало наверх
  const old = sheetHost.querySelector('.sheet'), top = old ? old.scrollTop : 0;
  renderSheetBody();
  const sh = sheetHost.querySelector('.sheet');
  if (!sh) return;
  if (!first && !sheet.fresh) sh.scrollTop = top;
  if (sheet.kind === 'add' && sheet.dirty) draftResult(sh,!sheet.failedDraft);
  delete sheet.fresh;
  sh.tabIndex = -1;
  if (first || old?.contains(previous)) {
    const field = !first && previous.id ? document.getElementById(previous.id) : null;
    const pressed = !first && previous.dataset?.act && Array.from(sh.querySelectorAll('button[data-act]'))
      .find(button => button.dataset.act === previous.dataset.act && button.dataset.v === previous.dataset.v);
    const target = field && sh.contains(field) ? field : pressed || sh;
    target.focus({preventScroll:true});
  }
  if (first) sheetHost.firstElementChild.classList.add('enter'); // анимация только при открытии, не при каждом нажатии внутри
  enableSheetSwipe(sh);
}
function renderSheetBody() {
  if (!sheet) { sheetHost.innerHTML = ''; return; }
  if (sheet.kind==='panel') return sheet.mount();
  if (sheet.kind === 'helper') return renderGrants(sheet);
  if (sheet.kind === 'feed') return renderFeed();
  if (sheet.kind === 'inspect') {
    const {info, rows,selected} = sheet;
    const r=rows[selected];
    const fields = r && [r.date,r.title,r.kg && kg(r.kg)+' кг',r.note,r.ext?.clinic,r.concl,r.meds,r.by,
      r.cost ? money(r.cost) : ''].filter(Boolean).map(v=>`<p class="para pre">${esc(v)}</p>`).join('');
    sheetHost.innerHTML=`<div class="scrim" data-act="sheet-cancel"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sh-title">
      <div class="grip"></div><h3 id="sh-title">Проверка файла</h3>
      <p class="para pre" id="inspect-details">${esc(info)}</p>
      ${r?`<div class="field"><label for="inspect-row">Посмотреть запись</label><select id="inspect-row">${rows.map((entry,i)=>`<option value="${i}" ${i===selected?'selected':''}>${esc([entry.name,entry.date,entry.title || 'Вес'].join(' · '))}</option>`).join('')}</select></div>
        <div class="stack" id="inspect-preview">${fields}</div>`:''}
      <p class="small">Только просмотр на этом устройстве. Текущий журнал не изменился.</p>
      <button type="button" class="btn-dark" data-act="sheet-cancel">Закрыть</button>
    </div></div>`;
    return;
  }
  if (sheet.kind === 'season') {
    const { original, tomorrow, opening } = sheet;
    sheetHost.innerHTML = `<div class="scrim" data-act="sheet-cancel"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sh-title" aria-describedby="season-help">
      <div class="grip"></div><h3 id="sh-title">Когда напомнить?</h3>
      <p class="para" id="season-help">${esc(original.title)}. Завтра уже вне сезона. Можно сделать исключение или подождать до следующего сезона.</p>
      <div class="stack">
        <button class="btn-dark" data-act="season-date" data-v="tomorrow">Завтра, ${fmtFull(tomorrow)}</button>
        <button class="btn-light outline" data-act="season-date" data-v="opening">В начале сезона, ${fmtFull(opening)}</button>
        <button class="btn-light" data-act="sheet-cancel">Отмена</button>
      </div>
    </div></div>`;
    return;
  }
  if (sheet.kind === 'rep') {
    const r = db.records.find(x => x.id === sheet.id), p = r && petById(r.pet);
    if (!r || !p) { closeSheet(); return; }
    const el = document.getElementById('f-rep-n');
    const repN = el ? el.value : String(sheet.repN || 2);
    sheetHost.innerHTML = `<div class="scrim" data-act="sheet-cancel"><form class="sheet" id="rep-form" role="dialog" aria-modal="true" aria-labelledby="sh-title" novalidate>
      <div class="grip"></div>
      <h3 id="sh-title">Изменить напоминание</h3>
      <p class="para small">${esc(p.name)} · ${esc(r.title)}${r.note ? ' · ' + esc(r.note) : ''} · последний раз ${fmtFull(parseIso(r.date))}</p>
      ${repField(repN, repHint(parseIso(r.date), repN))}
      ${sheet.error ? `<p class="err" role="alert">${esc(sheet.error)}</p>` : ''}
      <div class="actions"><button type="button" class="btn-light" data-act="sheet-cancel">Отмена</button><button type="submit" class="btn-primary">Сохранить</button></div>
    </form></div>`;
    return;
  }
  if (sheet.kind === 'confirm') {
    sheetHost.innerHTML = `<div class="scrim" data-act="sheet-cancel"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sh-title">
      <div class="grip"></div><h3 id="sh-title">${esc(sheet.title)}</h3><p class="para">${esc(sheet.text)}</p>
      <div class="actions"><button type="button" class="btn-light" data-act="sheet-cancel">Отмена</button><button type="button" class="btn-primary" style="background:var(--danger);color:#fff" data-act="confirm-ok" ${sheet.busy ? 'disabled' : ''}>${sheet.busy ? 'Минутку…' : esc(sheet.ok)}</button></div>
    </div></div>`;
    return;
  }
  if (sheet.kind === 'crop') {
    // У подложки нет data-act: палец, съехавший с фото, не должен закрывать окно
    sheetHost.innerHTML = `<div class="scrim"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sh-title">
      <div class="grip"></div><h3 id="sh-title">Выберите область</h3>
      <p class="small" id="crop-how">Сдвигайте фото пальцем или стрелками. Масштаб меняется ползунком или клавишами + и −.</p>
      <div class="crop-box" id="crop-box" role="group" aria-label="Сдвиг фото" aria-describedby="crop-how"><canvas id="crop-view" role="img" aria-label="Выбранная часть фото"></canvas></div>
      <div class="crop-preview"><canvas width="360" height="180" role="img" aria-label="На главной"></canvas><canvas width="360" height="230" role="img" aria-label="В карточке"></canvas></div>
      <div class="inline-tools crop-directions">${[['ArrowLeft','Влево','←'],['ArrowUp','Вверх','↑'],['ArrowDown','Вниз','↓'],['ArrowRight','Вправо','→']].map(([key,title,icon])=>`<button type="button" class="round" data-crop="${key}" aria-label="${title}">${icon}</button>`).join('')}</div>
      <div class="inline-tools"><button type="button" class="link" data-crop="rotate">Повернуть</button><button type="button" class="link" data-crop="reset">Сбросить</button></div>
      <label class="crop-zoom"><span aria-hidden="true">−</span><input type="range" id="crop-zoom" min="1" max="${CROP_MAX_ZOOM}" step="0.01" value="${sheet.zoom}" aria-label="Приближение"><span aria-hidden="true">+</span></label>
      <div class="actions"><button type="button" class="btn-light" data-act="sheet-cancel">Отмена</button><button type="button" class="btn-primary" data-act="crop-ok">Готово</button></div>
    </div></div>`;
    return;
  }
  if (sheet.kind === 'install') { sheetHost.innerHTML = installSheet(); return; }
  if (sheet.kind === 'recovery') {
    sheetHost.innerHTML = `<div class="scrim" data-act="sheet-cancel"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sh-title">
      <div class="grip"></div><h3 id="sh-title">Новый ключ восстановления</h3>
      <p class="para small">Сохраните ключ в надёжном месте. После закрытия окна он больше не будет показан.</p>
      <code class="key">${esc(sheet.key)}</code>
      <div class="actions"><button type="button" class="btn-light" data-act="copy" data-v="${esc(sheet.key)}">Скопировать</button><button type="button" class="btn-primary" data-act="sheet-cancel">Готово</button></div>
    </div></div>`;
    return;
  }
  if (sheet.kind === 'invite') {
    const link = `${location.origin}/#/join/${sheet.code}`;
    sheetHost.innerHTML = `<div class="scrim" data-act="sheet-cancel"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sh-title">
      <div class="grip"></div><h3 id="sh-title">Приглашение готово</h3>
      <p class="para">${sheet.own?'Только для вашего устройства. Код даёт ваши права. Не передавайте его другим.':
        sheet.linked?'Ещё одно устройство участника «'+esc(sheet.linked)+'». На нём будут те же права, общий список взятых дел и прочитанных изменений. Передайте ссылку только этому человеку.':
        'Получатель откроет ссылку и укажет, как подписывать его отметки в общем журнале.'}</p>
      <code class="key" style="font-size:13px">${esc(link)}</code>
      <p class="para small">Или код: <b>${esc(sheet.code)}</b>. Приглашение одноразовое и действует до ${fmtFull(new Date(sheet.expiresAt))}.</p>
      <div class="actions">${navigator.share ? '<button type="button" class="btn-light" data-act="share-invite">Поделиться</button>' : '<button type="button" class="btn-light" data-act="sheet-cancel">Закрыть</button>'}<button type="button" class="btn-primary" data-act="copy" data-v="${esc(link)}">Скопировать ссылку</button></div>
    </div></div>`;
    return;
  }
  // Скрытые при смене типа поля остаются в черновике до закрытия формы.
  const prev = id => {
    const el = !sheet.fresh && document.getElementById(id);
    return el ? el.value : sheet.values?.[id] ?? null;
  };
  const title = prev('f-title') ?? '', date = prev('f-date') ?? iso(T), note = prev('f-note') ?? '', w = prev('f-kg') ?? '', cost = prev('f-cost') ?? '', daysV = prev('f-days') ?? String(sheet.days || 7), concl = prev('f-concl') ?? '', meds = prev('f-meds') ?? '', nextD = prev('f-next') ?? '';
  const isV = sheet.type === 'visit', isC = sheet.type === 'course', isObs=sheet.type==='observation';
  const ty = TYPES[sheet.type];
  const isW = sheet.type === 'weight';
  const tile = (v, label) => `<button type="button" data-act="sheet-type" data-v="${v}" aria-pressed="${sheet.type === v}">${label}</button>`;
  const remindBase = isIso(date) ? parseIso(date) : T;
  const repN = prev('f-rep-n') ?? String(sheet.repN || 2);
  const remind = repHint(remindBase, repN);
  sheetHost.innerHTML = `<div class="scrim" data-act="sheet-cancel"><form class="sheet" id="add-form" role="dialog" aria-modal="true" aria-labelledby="sh-title" novalidate>
    <div class="grip"></div>
    <h3 id="sh-title">${sheet.base?'Изменить запись':sheet.visitPlan?'Визит состоялся':'Новая запись'}</h3>
    ${!sheet.base&&!sheet.visitPlan&&!sheet.planned?'<button type="button" class="link phrase-entry" data-act="phrase">Сказать или написать фразу</button>':''}
    ${sheet.base || sheet.visitPlan ? `<p class="small">${esc(petById(sheet.pet)?.name || 'У питомца нет карточки')} · ${isW?'Вес':ty.one}. Для другого питомца или типа создайте отдельную запись.</p>` : ''}
    ${draftNotice(sheet.resumed || sheet.staleDraft, !!sheet.staleDraft && sheet.staleDraft.base !== (sheet.base?.ts || 0))}
    ${sheet.staleDraft ? '<p class="small">Черновик скрыт до подтверждения. Выберите «Продолжить» или «Удалить черновик».</p>' : ''}
    ${isV && !sheet.base && !sheet.visitPlan ? `<div class="seg" role="group" aria-label="Визит"><button type="button" data-act="visit-mode" data-v="plan" aria-pressed="${!!sheet.planned}">Запланировать</button><button type="button" data-act="visit-mode" data-v="fact" aria-pressed="${!sheet.planned}">Уже сходили</button></div>` : ''}
    ${isV && !sheet.planned ? `<div class="scan">${sheet.doc ? `
      <span class="title">Выделите заключение</span>
      <span class="small">Потяните рамку за углы, чтобы в неё попали только заключение и назначения — без шапки бланка с данными владельца.</span>
      <div class="doc-crop" id="doc-crop"><canvas id="doc-view" role="img" aria-label="Фото документа"></canvas><div class="doc-sel" id="doc-sel"><i data-h="nw"></i><i data-h="ne"></i><i data-h="sw"></i><i data-h="se"></i></div></div>
      <div class="row-btns"><button type="button" class="btn-light outline" data-act="doc-rotate">Повернуть</button><button type="button" class="btn-light outline" data-act="doc-cancel">Отмена</button><button type="button" class="btn-dark" data-act="doc-ocr">Распознать выделенное</button></div>` : `
      <button type="button" class="btn-dark" data-act="scan-doc" ${sheet.scanning ? 'disabled' : ''}>${ICONS.camera}${sheet.scanning ? 'Распознаём…' : 'Сканировать заключение'}</button>
      <span class="beta">В разработке: функция тестируется, обязательно проверяйте распознанный текст</span>
      <span class="small" id="scan-status" role="status">${esc(sheet.scanMsg || 'Положите распечатку на ровный стол и снимайте сверху при хорошем свете. Фото не сохраняется и не покидает телефон.')}</span>
      ${sheet.excluded?.length ? `<details class="scan-text" id="scan-excluded">
        <summary>Отложено для проверки · ${sheet.excluded.length}</summary>
        <p class="para small">Эти строки видны только здесь. Если среди них есть часть заключения, перенесите её в поле ниже без личных данных.</p>
        <ul>${sheet.excluded.map(line => `<li>${esc(line)}</li>`).join('')}</ul>
      </details>` : ''}
      ${sheet.scanText && !sheet.base && !sheet.visitPlan ? '<button type="button" class="btn-light outline" data-act="scan-parts">Выбрать визит, курсы и повтор</button>':''}
      ${sheet.suggestedNext?`<span class="small">В документе есть повторная дата ${fmtFull(parseIso(sheet.suggestedNext))}. Сверьте её с оригиналом. Дата, которую вы ввели, останется в форме.</span>
        <button type="button" class="btn-light outline" data-act="use-scan-date" ${nextD?'hidden':''}>Подставить дату повтора · ${fmtFull(parseIso(sheet.suggestedNext))}</button>`:''}
      ${sheet.scanText ? `<details class="scan-text" ${sheet.scanOpen ? 'open' : ''}><summary>${sheet.excluded?.length ? 'Текст без отложенных строк' : 'Распознанный текст'}</summary><textarea rows="8" readonly aria-label="Распознанный текст">${esc(sheet.scanText)}</textarea></details>` : ''}`}</div>` : ''}
    <div class="field" ${sheet.base || sheet.visitPlan ? 'hidden':''} role="group" aria-label="Кто"><span class="lbl" aria-hidden="true">Кто</span><div class="who">${db.pets.map(p => `<button type="button" data-act="sheet-pet" data-v="${p.id}" aria-pressed="${sheet.pet === p.id}">${avatar(p, 36)}<span>${esc(p.name)}</span></button>`).join('')}</div></div>
    <div class="field" ${sheet.base || sheet.visitPlan ? 'hidden':''} role="group" aria-label="Что"><span class="lbl" aria-hidden="true">Что</span><div class="typepick">${Object.entries(TYPES).filter(([,t])=>!t.area).map(([k, t]) => tile(k, t.one)).join('')}${tile('weight', 'Вес')}</div></div>
    ${isW ? `<div class="field"><label for="f-kg">Сколько весит, кг</label><input id="f-kg" type="text" inputmode="decimal" placeholder="Например, 12,4" value="${esc(w)}" autocomplete="off"></div>`
      : isObs ? observationFields(sheet,prev,db) : `<div class="field"><label for="f-title">${sheet.planned?'Цель визита':ty.ask}</label><input id="f-title" type="text" maxlength="80" autocomplete="off" placeholder="${ty.ph}" value="${esc(title)}">
         <div class="chips">${ty.suggest.map(s => `<button type="button" class="chip ghost" data-act="suggest" data-v="${esc(s)}">${esc(s)}</button>`).join('')}</div></div>`}
    ${seriesOptions(title)}
    <div class="field"><label for="f-date">${isC ? 'Начало курса' : sheet.planned?'Дата визита':'Когда'}</label><input id="f-date" type="date" value="${esc(date)}" ${sheet.planned ? `min="${iso(T)}"` : `max="${iso(isC ? addDays(T, 30) : T)}"`}></div>
    ${isV ? clinicField(scope(),sheet.clinicId,prev('f-clinic')||'') : ''}
    ${sheet.planned ? `<div class="field"><label for="f-time">Время, по желанию</label><input id="f-time" type="time" value="${esc(prev('f-time')||'')}"></div>
      <div class="field"><label for="f-zone">Часовой пояс клиники</label><input id="f-zone" type="text" value="${esc(prev('f-zone') || localZone())}" maxlength="64" placeholder="Europe/Moscow">
      <span class="small">Время видно в карточке. Напоминание входит в дневную сводку. ${!navigator.onLine || waiting() ? 'Пока нет подтверждения, может прийти прежнее напоминание.' : ''}</span></div>` : ''}
    ${isC ? `<div class="field"><label for="f-days">Сколько дней</label><input id="f-days" type="number" inputmode="numeric" min="1" max="120" value="${esc(daysV)}">
      <div class="chips">${[3, 5, 7, 10, 14].map(n => `<button type="button" class="chip ghost" data-act="sheet-days" data-v="${n}">${n} ${plural(n, 'день', 'дня', 'дней')}</button>`).join('')}</div></div>
    <div class="field" role="group" aria-label="Сколько раз в день"><span class="lbl" aria-hidden="true">Сколько раз в день</span><div class="mpick">${[1, 2, 3, 4].map(n => `<button type="button" data-act="sheet-perday" data-v="${n}" aria-pressed="${sheet.perDay === n}" aria-label="${timesText(n)}">${n}</button>`).join('')}</div><span class="small">Отмечайте каждый приём на главной — будет видно, сколько осталось.</span></div>${courseTiming(sheet,prev,localZone(),esc)}` : ''}
    ${isV && !sheet.planned ? `<div class="field"><label for="f-concl">Заключение врача</label><textarea id="f-concl" rows="4" maxlength="1500" placeholder="Диагноз, выводы врача">${esc(concl)}</textarea></div>
    <div class="field"><label for="f-meds">Назначения и лекарства</label><textarea id="f-meds" rows="4" maxlength="1500" placeholder="Что, сколько и сколько дней давать">${esc(meds)}</textarea></div>
    <div class="field"><label for="f-next">Повторный приём, если назначен</label><input id="f-next" type="date" min="${iso(addDays(T, 1))}" value="${esc(nextD)}"><span class="small">В этот день приём появится в делах.</span></div>` : ''}
    ${medicineFields(sheet,prev,db)}
    ${isW || isV || isC || isObs ? '' : repField(repN, remind)}
    ${isW ? '' : `<div class="field"><label for="f-note">${ty.noteLabel || 'Заметка'}</label><input id="f-note" type="text" maxlength="300" autocomplete="off" placeholder="${ty.notePh || 'Препарат, клиника'}" value="${esc(note)}"></div>
    <div class="field" ${sheet.planned||isObs?'hidden':''}><label for="f-cost">Сколько стоило, ₽ — по желанию</label><input id="f-cost" type="text" inputmode="decimal" maxlength="12" autocomplete="off" placeholder="Например, 1500" value="${esc(cost)}"></div>`}
    <div class="edit-preview" hidden tabindex="-1" role="status"></div>
    <p class="err" role="alert" data-save-error ${sheet.error ? '' : 'hidden'}>${esc(sheet.error)}</p>
    <div class="actions"><button type="button" class="btn-light" data-act="sheet-cancel">Отмена</button><button type="submit" class="btn-primary">Сохранить</button></div>
  </form></div>`;
  if (sheet.staleDraft) {
    for (const e of sheetHost.querySelectorAll('input,textarea,select,button')) {
      if (!e.closest('.draft-note,.typepick,.who') && e.dataset.act !== 'sheet-cancel') e.disabled = true;
    }
  }
  if (sheet.doc) initDocCrop();
}

// Выбор «Напомнить снова через»: готовые месяцы, своё число, «не надо» и сезон (окно новой записи и «Изменить напоминание»)
function repField(repN, remind) {
  return `<div class="field" role="group" aria-label="Напомнить снова"><span class="lbl" aria-hidden="true">Напомнить снова через</span>
      <div class="rpick">${[[1, '1', 'месяц'], [3, '3', 'месяца'], [6, '6', 'месяцев'], [12, '1', 'год']].map(([m, n, u]) => `<button type="button" data-act="sheet-months" data-v="${m}" aria-pressed="${sheet.rep === 'm' && sheet.months === m}" aria-label="Через ${n} ${u}"><b>${n}</b><small>${u}</small></button>`).join('')}<button type="button" class="word" data-act="sheet-rep" data-v="custom" aria-pressed="${sheet.rep === 'custom'}">Своё</button><button type="button" class="word" data-act="sheet-rep" data-v="none" aria-pressed="${sheet.rep === 'none'}">Не надо</button></div>
      ${sheet.rep === 'custom' ? `<div class="rep-custom"><label class="sr" for="f-rep-n">Через сколько</label><input id="f-rep-n" type="number" inputmode="numeric" min="1" max="${REP_MAX[sheet.repUnit]}" value="${esc(repN)}"><div class="seg">${[['d', 'дней'], ['w', 'недель'], ['m', 'месяцев']].map(([u, l]) => `<button type="button" data-act="sheet-unit" data-v="${u}" aria-pressed="${sheet.repUnit === u}">${l}</button>`).join('')}</div></div>` : ''}
      ${sheet.rep === 'none' ? '' : `<div class="seg season-pick" role="group" aria-label="Когда напоминать"><button type="button" data-act="sheet-season" data-v="" aria-pressed="${!sheet.season}">Круглый год</button><button type="button" data-act="sheet-season" data-v="1" aria-pressed="${!!sheet.season}">Только в сезон</button></div>
      ${sheet.season ? `<div class="season-months"><label>с <select id="f-s-from" aria-label="Сезон начинается">${MONF.map((m, i) => `<option value="${i + 1}" ${sheet.sFrom === i + 1 ? 'selected' : ''}>${m}</option>`).join('')}</select></label><label>по <select id="f-s-to" aria-label="Сезон заканчивается">${MONN.map((m, i) => `<option value="${i + 1}" ${sheet.sTo === i + 1 ? 'selected' : ''}>${m}</option>`).join('')}</select></label></div>` : ''}`}
      <span class="small" id="rep-hint">${remind}</span></div>`;
}

// Интервал из окна записи: готовый вариант в месяцах, своё число дней/недель/месяцев или без напоминания
function sheetRep(nRaw) {
  if (sheet.rep === 'none') return { months: 0, repDays: 0, season: '' };
  const season = sheet.season ? `${sheet.sFrom}-${sheet.sTo}` : '';
  if (sheet.rep === 'custom') {
    const n = Number(nRaw);
    if (!(Number.isInteger(n) && n >= 1 && n <= REP_MAX[sheet.repUnit])) return null;
    return sheet.repUnit === 'm' ? { months: n, repDays: 0, season } : { months: 0, repDays: sheet.repUnit === 'w' ? n * 7 : n, season };
  }
  return { months: sheet.months, repDays: 0, season };
}
function repHint(base, nRaw) {
  const rp = sheetRep(nRaw);
  if (!rp) return `Напишите число от 1 до ${REP_MAX[sheet.repUnit]}.`;
  return hasRep(rp) ? `${remindWord()} ${fmtFull(nextDue(base, rp))} (${everyRec(rp)}). Срок подскажет ветеринар или инструкция.` : 'Без напоминания.';
}
// Подсказка меняется сразу, пока вводишь число или дату
function updateRepHint() {
  const h = document.getElementById('rep-hint');
  if (!h || !sheet || (sheet.kind !== 'add' && sheet.kind !== 'rep')) return;
  const d = document.getElementById('f-date'), n = document.getElementById('f-rep-n');
  if (n) sheet.repN = n.value;
  const rec = sheet.kind === 'rep' && db.records.find(x => x.id === sheet.id);
  h.textContent = repHint(rec ? parseIso(rec.date) : d && isIso(d.value) ? parseIso(d.value) : T, n ? n.value : sheet.repN);
}

// Напоминание считается от последней записи дела — менять его можно только у неё
const REP_TYPES = ['treatment', 'vaccine', 'groom'];
const isLatestRec = r => !db.records.some(x => x.pet === r.pet && x.type === r.type
  && !isUndone(x) && seriesKey(x) === seriesKey(r) && (x.sourceId === r.id || newestFirst(x, r) < 0));
const canEditRep = r => !r.ext?.booking && REP_TYPES.includes(r.type) && isLatestRec(r);
function openRepEdit(id) {
  const r = db.records.find(x => x.id === id);
  if (!r) return;
  const season = parseSeason(r.season);
  const st = { kind: 'rep', id, original: structuredClone(r), rep: 'none', months: 1, repUnit: 'w', repN: 2, season: !!season, sFrom: season ? season.from : 3, sTo: season ? season.to : 11, error: '' };
  if (r.repDays) Object.assign(st, { rep: 'custom', repUnit: r.repDays % 7 ? 'd' : 'w', repN: r.repDays % 7 ? r.repDays : r.repDays / 7 });
  else if (r.months && [1, 3, 6, 12].includes(r.months)) Object.assign(st, { rep: 'm', months: r.months });
  else if (r.months) Object.assign(st, { rep: 'custom', repUnit: 'm', repN: r.months });
  sheet = st;
  renderSheet();
}
function saveRep() {
  const r = db.records.find(x => x.id === sheet.id);
  if (!r || !canEditRep(r) || !equivalent(sheet.original, r)) { staleConfirmation(); return; }
  const el = document.getElementById('f-rep-n');
  const rp = sheetRep(el ? el.value : sheet.repN);
  if (!rp) { return rejectField('f-rep-n',`Через сколько напомнить: число от 1 до ${REP_MAX[sheet.repUnit]}.`); }
  if (sheet.rep !== 'none' && sheet.season && sheet.sFrom === sheet.sTo) { return rejectField('f-s-to','Сезон: месяцы «с» и «по» должны быть разными.'); }
  r.months = rp.months; r.repDays = rp.repDays; r.season = rp.season || '';
  r.snooze = null; // перенос «Завтра» относился к старому сроку
  touch('record', r);
  if (!save()) return;
  closeSheet(); render();
  if (!hasRep(r)) { toast('Напоминание выключено'); return; }
  const next = nextDue(parseIso(r.date), r);
  toast(next <= T ? `Сохранено. Срок уже наступил (${fmtFull(next)}) — дело на главной` : `Сохранено. ${remindWord()} ${fmtFull(next)}`);
}

function newRecord(fields) {
  const r = { id: uid(), snooze: null, by: myName(), created: Date.now(), note: '', ...fields };
  db.records.push(r);
  touch('record', r);
  return r;
}

function repeatOptions(r) {
  const season = parseSeason(r.season);
  const opts = {rep:'none',season:!!season,sFrom:season?.from || 3,sTo:season?.to || 11};
  if (r.repDays) Object.assign(opts,{rep:'custom',repUnit:r.repDays%7?'d':'w',repN:r.repDays%7?r.repDays:r.repDays/7});
  else if (r.months && [1,3,6,12].includes(r.months)) Object.assign(opts,{rep:'m',months:r.months});
  else if (r.months) Object.assign(opts,{rep:'custom',repUnit:'m',repN:r.months});
  return opts;
}
function fillEntry(r) {
  const type = r.type || 'weight', s = blankSheet(type,r.pet);
  const x = r.ext || {};
  if(type==='visit') s.clinicId=linkedClinic(scope(),r.id)?.id || '';
  Object.assign(s,repeatOptions(r),{base:structuredClone(r),days:r.days||7,perDay:r.perDay||2,planned:!!x.planned});
  s.values = {'f-date':r.date,'f-title':r.title || '','f-note':r.note || '', 'f-concl':r.concl || '',
    'f-meds':r.meds || '','f-next':x.planned ? '' : r.nextDate || '', 'f-kg':r.kg ? kg(r.kg) : '',
    'f-cost':r.cost || x.knownCost ? String(r.cost || 0).replace('.',',') : '', 'f-days':String(s.days),
    'f-appetite':x.appetite||'', 'f-activity':x.activity||'', 'f-condition':x.condition||'',
    'f-visit-link':x.visitId||'', 'f-course-link':x.courseId||'', 'f-medicine':x.medicine||'',
    'f-clinic':x.clinic || '', 'f-time':x.time || x.observed || '', 'f-zone':x.zone || localZone()};
  if (x.slots?.length) {
    s.slotMode=x.slots.at(-1).day===iso(addDays(parseIso(r.date),r.days-1));
    for (const slot of x.slots.slice(-r.perDay)) s.values['f-slot-'+slot.position]=slot.time;
  }
  return s;
}
function openEdit(type, id) {
  const row = dataFor(db,type==='weight'?'weight':'record',id);
  if (!row || isUndone(row)) { toast('Запись уже удалена или отменена.'); return; }
  startDraft(fillEntry(row));
}
const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
function startVisit(r) {
  const s = blankSheet('visit',r.pet);
  s.visitPlan=structuredClone(r);
  s.clinicId=linkedClinic(scope(),r.id)?.id || '';
  s.values={'f-title':r.title,'f-date':dayKey,'f-clinic':r.ext?.clinic || '','f-note':r.note || ''};
  startDraft(s);
}
function seriesCandidates(s) {
  const all=db.records.filter(r=>r.type===s.type && r.pet===s.pet && !isUndone(r)).sort(newestFirst);
  const recent=new Map();
  for (const r of all) if (!recent.has(seriesKey(r))) recent.set(seriesKey(r),r);
  const due = upcoming({pet:s.pet,type:s.type});
  return [...new Set([s.followSeries,...due.map(u=>u.id),...[...recent.values()].slice(0,6).map(r=>r.id)])]
    .map(id=>all.find(r=>r.id===id)).filter(r=>r && !r.ext?.booking);
}
function seriesOptions(title) {
  if (!REP_TYPES.includes(sheet.type) || sheet.base) return '';
  const choices = seriesCandidates(sheet);
  if (!choices.length) return '';
  const chosen = choices.find(r=>r.id===sheet.followSeries);
  const opts = choices.sort((a,b)=>Number(fold(b.title)===fold(title))-Number(fold(a.title)===fold(title)));
  return `<div class="field series-pick">
    <label for="f-series">Продолжить дело</label>
    <select id="f-series"><option value="">Новое дело</option>${opts.map(r=>`<option value="${r.id}" ${r===chosen?'selected':''}>${esc(r.title)} · ${fmtFull(parseIso(r.date))}${hasRep(r)?' · '+fmtFull(dueDate(parseIso(r.date),r,T)):''}</option>`).join('')}</select>
    <span class="small" id="series-hint">${chosen ? 'При сохранении эта запись продолжит выбранную серию.' : 'Сроки других дел сохранятся. Для продолжения выберите прошлую запись.'}</span>
    ${chosen && hasRep(chosen) && sheet.rep==='none' ? `<div class="stack" role="group" aria-label="Прежний повтор">
      <span class="small">Сейчас напоминание на ${fmtFull(dueDate(parseIso(chosen.date),chosen,T))}. Как поступить?</span>
      ${[['keep','Оставить прежний срок'],['stop','Отключить повтор']].map(([v,l])=>`<button type="button" class="btn-light outline" data-act="keep-series" data-v="${v}" aria-pressed="${sheet.retainReminder===v}">${l}</button>`).join('')}</div>` : ''}
  </div>`;
}
function selectSeries(id) {
  const r = seriesCandidates(sheet).find(r=>r.id===id);
  sheet.followSeries = r?.id || '';
  sheet.seriesChoice = r ? String(r.ts||0) : '';
  sheet.retainReminder = '';
  if (r) {
    Object.assign(sheet,repeatOptions(r));
    const input = document.getElementById('f-title');
    if (!input.value.trim()) input.value = r.title;
    const field = document.getElementById('f-rep-n');
    if (field) field.value = sheet.repN;
    if (sheet.values) delete sheet.values['f-rep-n'];
  }
  renderSheet();
  saveDraft();
}
function editPreview(before, after) {
  const lines = r => {
    const due = hasRep(r) || r.nextDate ? fmtFull(dueDate(parseIso(r.date),r,T)) : 'нет';
    const value = r.kg ? kg(r.kg)+' кг' : r.title;
    return [value, fmtFull(parseIso(r.date)), r.type==='course' ? `${r.days} дн. · ${timesText(r.perDay)}` : r.type ? 'Срок — '+due : '',
      r.cost ? money(r.cost) : '', visitTiming(r,localZone()), r.type==='course'?scheduleLabel(r,iso(addDays(parseIso(r.date),r.days-1))):''].filter(Boolean).join(' · ');
  };
  return `<strong>Проверьте изменение</strong><p>Было — ${esc(lines(before))}</p><p>Станет — ${esc(lines(after))}</p>`;
}
function previewNeeded(old,row) {
  if (!old || !row.type) return false;
  return ['title','date','months','repDays','season','nextDate','days','perDay'].some(k=>(old[k]||'')!==(row[k]||'')) || row.ext?.time!==old.ext?.time || row.ext?.zone!==old.ext?.zone || !equivalent(old.ext?.slots,row.ext?.slots);
}
function confirmEdit(old,row,changed) {
  const f=document.getElementById('add-form'), preview=f.querySelector('.edit-preview');
  const hash=JSON.stringify([old.ts,row.title,row.date,row.note,row.cost,row.months,row.repDays,row.season,row.days,row.perDay,row.nextDate,row.ext?.time,row.ext?.zone,row.ext?.slots,row.ext?.instant,row.kg,row.meds,row.concl,row.ext?.clinic,row.ext?.medicine,row.ext?.observed,row.ext?.condition,row.ext?.appetite,row.ext?.activity]);
  if (sheet.approved===hash && !preview.hidden) return true;
  preview.innerHTML = (changed ? '<b>Запись изменили на другом устройстве. Верхний вариант уже в журнале. Чтобы оставить его, закройте форму.</b>' : '') + editPreview(old,row)
    + (row.type==='course' && sheet.applies && !equivalent(old.ext?.slots,row.ext?.slots)?`<p>Расписание изменится с ${fmtFull(parseIso(sheet.applies))}. Ранее сделанные отметки сохранятся.</p>`:'');
  if (changed) {
    const fields=differingFields(old,row);
    preview.innerHTML+='<p><b>Версия семьи</b><br>'+reviewLabel(old,fields)+'</p><p><b>Ваш вариант</b><br>'+reviewLabel(row,fields)+'</p>';
  }
  preview.hidden=false;
  sheet.approved=hash;
  const btn=f.querySelector('button[type=submit]');
  btn.textContent=changed?'Применить мою правку':'Подтвердить';
  preview.focus({preventScroll:true});
  preview.scrollIntoView({block:'center'});
  return false;
}
function safeNumber(text, max) {
  const raw=text.replace(/\s/g,'').replace(',','.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) return NaN;
  const n=Number(raw);
  return n>=0 && n<=max?n:NaN;
}

function formNotice(message) {
  sheet.error = message;
  const slot = sheetHost.querySelector('[data-save-error]');
  if (!slot) return toast(message);
  slot.textContent = message;
  slot.hidden = false;
  slot.scrollIntoView({block:'center'});
}

function askClockChoice(issue) {
  askTime(sheet,issue,sheetHost.querySelector('.edit-preview'),esc);
  delete sheet.approved;
  return false;
}
function prepareSchedule(old,x,date,days,val) {
  if (!old?.ext?.slots && !sheet.slotMode) return true;
  const zone=val('zone') || (!sheet.slotMode?old.ext.zone:'');
  if (!validZone(zone)) {rejectField('f-zone','Укажите часовой пояс региона, например Europe/Moscow.');return false;}
  const times=[];
  if (sheet.slotMode) {
    if (sheet.perDay>4) {formNotice('В этом курсе больше четырёх приёмов. Оставьте режим по количеству.');return false;}
    for (let i=1;i<=sheet.perDay;i++) {
      const t=val('slot-'+i);
      if (!t || times.includes(t)) {
        rejectField('f-slot-'+i,t?'Выберите разное время для каждого приёма.':'Укажите время этого приёма.');
        return false;
      }
      times.push(t);
    }
  }
  const original=old?.ext?.slots;
  if (original && old.date<=wall(Date.now(),old.ext.zone).slice(0,10)
    && (old.perDay!==sheet.perDay || zone!==old.ext.zone || old.date!==date)) {
    formNotice('У начатого курса сохраните начало, часовой пояс и число приёмов. Для нового режима завершите курс и создайте следующий.');
    return false;
  }
  const plan=arrangeSlots(old,date,days,times,zone,wallChoices(old,zone,sheet));
  if (['fold','gap'].includes(plan.problem)) return askClockChoice(plan);
  if (plan.problem) {
    formNotice(plan.problem==='locked'?'Нет будущих дней для правки. Сохраните прежнее расписание.':'Часы совпали после перевода времени. Выберите другое время.');
    return false;
  }
  if (plan.slots.length) {x.slots=plan.slots;x.zone=zone;}
  else {delete x.slots;delete x.zone;}
  sheet.applies=plan.applies;
  return true;
}

function saveAdd() {
  if (sheet.staleDraft || sheet.busy || sheet.committed) return;
  const f=document.getElementById('add-form');
  const val = id=>f.querySelector('#f-'+id)?.value.trim() || '';
  const {type,base,planned,visitPlan} = sheet;
  const isW=type==='weight', isV=type==='visit', isC=type==='course', isObs=type==='observation', kind=isW?'weight':'record';
  const date=val('date'), p=petById(sheet.pet);
  if (!p) {
    sheet.error='Карточку питомца удалили на другом устройстве. Текст остался в форме. Скопируйте его'
      + (db.pets.length ? ' или выберите другого питомца.' : ' перед закрытием.');
    renderSheet();
    sheetHost.querySelector('.err')?.scrollIntoView({block:'center'});
    return;
  }
  const old=base && dataFor(db,kind,base.id);
  if (base && (!old || isUndone(old) || old.pet!==base.pet || old.type!==base.type))
    return formNotice('Запись удалили или отменили. Скопируйте нужные поля. Автоматически вернуть её нельзя.');
  if (visitPlan && (!equivalent(visitPlan,dataFor(db,'record',visitPlan.id)) || !upcoming({pet:p.id}).some(x=>x.id===visitPlan.id)))
    return formNotice('План изменили или уже закрыли. Проверьте дела, прежде чем добавлять результат.');
  if (!isIso(date)) return rejectField('f-date','Укажите дату. Например, '+fmtFull(T)+'.');
  if (planned && date<dayKey && date!==base?.date) return rejectField('f-date','Укажите сегодня или более позднюю дату.');
  if (!planned && (isC ? parseIso(date)>addDays(T,30) : date>dayKey)) return rejectField('f-date',isC?'Курс можно начать не позже чем через 30 дней.':'Дата не может быть в будущем.');
  const at = Date.now(), changed = old && !equivalent(old,base);
  const x = old ? editedDetails(old,myName(),at) : {};
  const identity = old || {id:sheet.preparedId || uid(),pet:p.id,...entryOrigin(),ts:at};
  let candidate, prior;
  if (isW) {
    const value=safeNumber(val('kg'),199.99);
    if (!(value>=0.01)) return rejectField('f-kg','Напишите вес в килограммах от 0,01 до 199,99. Например, 7,15.');
    candidate={...identity,date,kg:value,...(old?{ext:x}:myName()?{by:myName()}:{})};
  } else {
    const concl=isV&&!planned?val('concl'):'', meds=isV&&!planned?val('meds'):'';
    if (isObs) {
      if (!val('time')) return rejectField('f-time','Укажите время наблюдения.');
      x.observed=val('time');
      for(const field of ['appetite','activity','condition']) {
        if (val(field)) x[field]=val(field);else delete x[field];
      }
      if (!val('note') && !x.appetite && !x.activity && !x.condition) return rejectField('f-note','Добавьте заметку или выберите один показатель.');
      if (val('course-link')) x.courseId=val('course-link');else delete x.courseId;
    }
    if ((isV&&!planned)||isC) {
      if (val('medicine')) x.medicine=val('medicine');else delete x.medicine;
      if (isC && val('visit-link')) x.visitId=val('visit-link');else delete x.visitId;
    }
    const title=isObs?'Наблюдение':val('title') || (concl||meds?'Приём у врача':'');
    if (!title) return rejectField('f-title',TYPES[type].err);
    const nextDate=planned?date:isV?val('next'):'';
    if (isV && !planned && nextDate && (!isIso(nextDate) || (nextDate<=dayKey && base?.nextDate!==nextDate)))
      return rejectField('f-next','Дата повторного приёма должна быть позже сегодняшней.');
    const days=isC?Number(val('days')):0;
    if (isC && !(Number.isInteger(days)&&days>=1&&days<=120)) return rejectField('f-days','Сколько дней длится курс: от 1 до 120.');
    if (isC && old && actionsFor(old).length && (old.perDay!==sheet.perDay || old.days!==days || old.date!==date))
      return formNotice('В курсе уже есть отметки. Оставьте начало, число дней и приёмов или завершите курс и создайте следующий.');
    const rp = isV||isC||isObs ? {months:0,repDays:0,season:''} : sheetRep(val('rep-n') || (sheet.rep==='custom'?'':sheet.repN));
    if (!rp) return rejectField('f-rep-n',`Укажите целое число от 1 до ${REP_MAX[sheet.repUnit]}. Например, 2.`);
    if (sheet.rep!=='none' && sheet.season && sheet.sFrom===sheet.sTo) return rejectField('f-s-to','Месяцы начала и конца сезона должны отличаться.');
    const costRaw = planned||isObs ? '' : val('cost').replace(/(?:₽|р\.?)$/i,'').trim();
    const cost = costRaw ? safeNumber(costRaw,9999999.99) : 0;
    if (!Number.isFinite(cost) || (!planned && !isObs && !costRaw && val('cost'))) return rejectField('f-cost','Напишите сумму числом, например 1500 или 1500,50.');
    if (costRaw && !cost) x.knownCost=true;
    else delete x.knownCost;
    if (REP_TYPES.includes(type)) {
      if (base) x.seriesId=seriesId(old);
      else if (sheet.followSeries) {
        prior=seriesCandidates(sheet).find(r=>r.id===sheet.followSeries);
        if (!prior || String(prior.ts||0)!==sheet.seriesChoice || !isLatestRec(prior))
          return formNotice('Выбранное дело изменилось. Выберите его заново и проверьте срок.');
        if (date<prior.date) return rejectField('f-date','Дата продолжения не может быть раньше выбранной записи. Для отдельного факта выберите «Новое дело».');
        if (hasRep(prior) && !hasRep(rp)) {
          if (!['keep','stop'].includes(sheet.retainReminder)) return rejectField('f-series','Выберите, оставить прежний срок или отключить повтор.');
          if (sheet.retainReminder==='keep') prior=null;
        }
      }
      if (!base) {
        x.seriesId=prior?seriesId(prior):identity.id;
        if (prior) x.previous=prior.id;
      }
    }
    if (isC && !prepareSchedule(old,x,date,days,val)) return;
    if (isV) {
      if (val('clinic')) x.clinic=val('clinic'); else delete x.clinic;
      if (planned) {
        x.planned=true;
        if (val('time')) {
          if (!validZone(val('zone'))) return rejectField('f-zone','Укажите часовой пояс. Например, Europe/Moscow.');
          const zone=val('zone'), tm=val('time'), target=old?.snooze && old.date===date?old.snooze:date;
          const slot=resolveWall(target,tm,zone,wallChoices(old,zone,sheet)[target+'T'+tm]);
          if (slot.problem) return askClockChoice(slot);
          x.time=slot.time; x.zone=zone; x.instant=slot.at;
        } else {delete x.time; delete x.zone; delete x.instant;}
      }
    }
    const changedSchedule=old && (old.date!==date || (old.nextDate||'')!==nextDate || ['months','repDays','season'].some(k=>(old[k]||'')!==(rp[k]||'')));
    if (changedSchedule && planned && old && old.date!==date) {
      const move=postponedInfo(old,parseIso(date),'reschedule');
      x.moves=[...(x.moves||[]),{...move,priorDate:old.date,...(old.ext?.instant?{priorInstant:old.ext.instant,priorTime:old.ext.time,priorZone:old.ext.zone}:{})}];
    } else if (changedSchedule && x.moves) x.moves=x.moves.map(m=>m.cancelledAt?m:{...m,cancelledAt:at,cancelledBy:myName()});
    const note=val('note');
    candidate={by:myName(),created:at,...identity,type,title,date,...rp,note,cost,snooze:changedSchedule?null:old?.snooze||null,
      ...(isV?{concl,meds,nextDate}:{}),...(isC?{days,perDay:sheet.perDay,marks:old?.marks||{},stopped:old?.stopped||''}:{}),
      ...(Object.keys(x).length?{ext:x}:{}),
      ...(visitPlan?{sourceId:visitPlan.id,events:[{kind:'done',id:uid(),by:myName(),day:date,at}]}:{})};
  }
  if (!validDetails(kind,candidate) || !CLEAN[kind](candidate)) return formNotice('Проверьте параметры записи и повторите сохранение.');
  if (old && (changed || previewNeeded(old,candidate)) && !confirmEdit(old,candidate,changed)) return;
  if (visitPlan && !sheet.preparedId) {
    const active=sheet;
    active.busy=true;
    const button=f.querySelector('[type=submit]');
    button.disabled=true;
    completionId(visitPlan.id).then(id=>{
      if (sheet!==active) return;
      active.preparedId=id;
      active.busy=false;
      button.disabled=false;
      saveAdd();
    }).catch(()=>{if(sheet===active){button.disabled=false; active.busy=false; formNotice('Не удалось подготовить запись. Повторите ещё раз.');}});
    return;
  }
  if (!old && dataFor(db,kind,candidate.id)) return formNotice('Результат уже существует. Проверьте историю.');
  if (prior) {
    prior.ext={...prior.ext,seriesId:seriesId(prior),continuedBy:candidate.id};
    touch('record',prior);
  }
  if (old) Object.assign(old,candidate);
  else db[LIST[kind]].push(candidate);
  touch(kind,old || candidate);
  if (!save()) return;
  const localOK=!isV || attachClinic(scope(),candidate.id,sheet.clinicId);
  const move=planned && base && base.date!==candidate.date && candidate.ext?.moves?.at(-1);
  finishDraft();
  const due = !isW && upcoming({pet:p.id,type}).find(u=>u.id===candidate.id)?.next;
  let msg=old?'Изменения сохранены':isW?`${p.name}: записали ${kg(candidate.kg)} кг`:
    isC?'Курс записан. Отметки доступны в «Делах».':planned?'Визит запланирован':visitPlan?'Визит записан':'Записали без напоминания';
  if (due) msg=(old?'Изменили. ':planned?'Визит запланирован. ':'Записали. ')+remindWord()+' '+fmtFull(due);
  closeSheet(); render();
  if (!localOK) return toast('Визит сохранён. Локальная связь с клиникой не записалась.');
  if (move) rememberUndo(old||candidate,move,'move',`перенесли на ${fmtFull(parseIso(date))}`);
  else toast(msg);
}

// ---------- Резервная копия ----------
// Не сериализуем снимок хранилища. Даже в исходных строках из repairs
// оставляем только поля журнала, без настроек, очереди и данных доступа.
const backupFields = new Set(('app exported version demo pets records weights repairs kind row id ts name breed birth color photo chip sterile allergy '
  + 'pet type title date months repDays note concl meds nextDate season cost by snooze created sourceId '
  + 'days perDay marks stopped events day at slot refs kg entryTag separateFrom').split(' '));
let checkingCopy=false;
async function exportData(source = db) {
  if (!manages(meta)) return toast('Полная копия доступна только владельцу.');
  if (checkingCopy) return;
  const previous=!!meta && source===meta.previousData;
  if (meta) {
    const expected=sessionKey(meta);
    try {
      checkingCopy=true;
      // Копия до замены останется доступна и при одновременном завершении обмена.
      if (previous && !meta.keepPrevious) {
        meta.keepPrevious=true;
        if (!persist()) return;
      }
      if (!navigator.onLine || sessionUnavailable) throw new Error('offline');
      const rights=await api('GET','/api/family');
      checkSessionKey(expected);
      if (!rights || !['owner','legacy','family'].includes(rights.role)) throw new Error('rights');
      if (receiveRights(rights)) {persist();safeRender();}
      if (!manages(meta) || rights.role==='family') return toast('Полная копия доступна только владельцу.');
      if (source!==(previous?meta.previousData:db)) return toast('Журнал изменился. Проверьте его и повторите скачивание.');
    } catch {
      if (sessionKey(meta)===expected) toast('Для проверки прав нужна связь с семейным журналом. Подключитесь и повторите скачивание.');
      return;
    } finally {checkingCopy=false;}
  }
  // Копию можно попросить и из карточки сверки. Не выдаём незавершённое
  // чтение за полный архив. Прежняя копия перед заменой хранится отдельно.
  if (source === db && meta?.more) {
    toast('Журнал загружен частично. Дождитесь всех записей и скачайте копию снова.');
    return;
  }
  const { version, demo, pets, records, weights, repairs } = source;
  const copy = { app: 'hvostik', exported: new Date().toISOString(), version, demo, pets, records, weights, repairs };
  const approved = new WeakSet();
  const json = JSON.stringify(copy, function (k, v) {
    if (k === 'ext') {
      if (!backupDetails(this)) return;
      approved.add(v);
    }
    if (approved.has(this)) {
      if (v && typeof v === 'object') approved.add(v);
      return v;
    }
    if (k === 'ext') return v;
    if (!k || Array.isArray(this) || backupFields.has(k) || isIso(k)) return v;
  }, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `hvostik-${source === db ? '' : 'before-'}${iso(T)}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  if (previous && meta) {
    delete meta.keepPrevious;
    if (!meta.restoring) delete meta.previousData;
    persist();
    safeRender();
  }
  toast(repairs?.length ? 'В файле есть записи для проверки. Исправьте их в журнале и скачайте копию ещё раз.'
    : 'Сохраните файл копии в надёжном месте.');
}

function backupSummary(data) {
  const r = data.records.length, w = data.weights.length;
  return `${petsWord(data.pets.length)}, ${r} ${plural(r, 'запись', 'записи', 'записей')}, ${w} ${plural(w, 'взвешивание', 'взвешивания', 'взвешиваний')}`;
}

async function validBackupPhoto(photo) {
  try {
    const raw = atob(photo.split(',')[1]);
    if (!raw.startsWith('\xff\xd8') || !raw.endsWith('\xff\xd9') || btoa(raw) !== photo.split(',')[1]) return false;
    const img = new Image();
    img.src = photo;
    await img.decode();
    return img.naturalWidth > 0 && img.naturalWidth <= 800 && img.naturalWidth === img.naturalHeight;
  } catch { return false; }
}

// normalize исторически пропускает строки и подставляет значения по умолчанию.
// При замене журнала требуем, чтобы каждое поле исходника сохранилось.
async function inspectBackup(raw) {
  if (raw?.demo === true) return { error: 'Это пример Хвостика. Выберите копию своего журнала.' };
  if (raw?.version !== 1 || raw.demo !== false || (raw.app !== undefined && raw.app !== 'hvostik')
      || !Object.values(LIST).every(k => Array.isArray(raw[k]))) {
    return { error: 'Нужен файл копии Хвостика из настроек.' };
  }
  const summary = 'В файле ' + backupSummary(raw) + '.';
  if (raw.repairs !== undefined) return { error: summary + ' В исходном журнале остались записи для проверки. Исправьте их и скачайте копию снова.' };
  if (raw.pets.length + raw.records.length + raw.weights.length > 5000) return { error: summary + ' Это больше лимита семейного журнала в 5 000 строк.' };
  const data = normalize(raw);
  const pets = new Set(data.pets.map(p => p.id));
  const records = new Map(data.records.map(r => [r.id, r]));
  const sources = new Set(), problems = new Map();
  let bad = 0;
  for (const [kind, list] of Object.entries(LIST)) {
    const seen = new Set();
    const cleaned = new Map(data[list].map(r => [r.id, r]));
    for (const row of raw[list]) {
      const clean = cleaned.get(row?.id);
      let reason;
      if (!okId(row?.id)) reason = 'нет верного идентификатора';
      else if (seen.has(row.id)) reason = 'повторяется идентификатор';
      else if (kind !== 'pet' && !pets.has(row.pet)) reason = 'нет карточки питомца';
      else if (kind !== 'pet' && !isIso(row.date)) reason = row.date ? 'несуществующая дата' : 'нет даты';
      else if (['birth', 'nextDate', 'stopped', 'snooze'].some(k => row[k] && !isIso(row[k]))) reason = 'несуществующая дата';
      else if (kind === 'weight' && !clean) reason = 'вес должен быть больше 0 и меньше 200 кг';
      else if (!clean || Object.keys(row).some(k => !Object.hasOwn(clean, k) || !equivalent(row[k], clean[k]))) reason = 'повреждены поля';
      else if (kind === 'pet' && (typeof clean.kind !== 'string' || !Object.hasOwn(KIND, clean.kind)
          || typeof clean.sterile !== 'string' || (clean.sterile && !Object.hasOwn(STERILE, clean.sterile)))) reason = 'неверные данные питомца';
      else if (clean.photo && !(await validBackupPhoto(clean.photo))) reason = 'повреждено фото';
      else if (kind === 'record' && typeof clean.type !== 'string') reason = 'неверный тип записи';
      else if (kind === 'record' && (!Number.isSafeInteger(clean.created) || clean.created < 0 || clean.created > 8640000000000000)) reason = 'неверное время записи';
      // Тот же предел для сериализованной записи, что и у cleanChange.
      else if ((clean.events || clean.ext?.slots || clean.ext?.moves) && syncEncoder.encode(JSON.stringify({ ...clean, ts: Date.now() })).length > 480000) reason = 'слишком большая история отметок';
      else if (clean.events && !validEventLinks(clean.events)) reason = 'нарушены связи отметок';
      else if (clean.sourceId) {
        // Исходную запись можно удалить отдельно от отметки «Готово».
        const origin = records.get(clean.sourceId);
        if (sources.has(clean.sourceId) || origin === clean
            || (origin && (origin.pet !== clean.pet || origin.type !== clean.type))) reason = 'нарушена связь с исходной записью';
        sources.add(clean.sourceId);
      }
      seen.add(row?.id);
      if (!reason) continue;
      const label = { pet: 'Питомец', record: 'Запись', weight: 'Взвешивание' }[kind] + ' — ' + reason;
      problems.set(label, (problems.get(label) || 0) + 1);
      bad++;
    }
  }
  if (bad) {
    const details = [...problems].map(([label, count]) => `${label} (${count}).`).join('\n');
    return { error: `${summary}\nПришлось бы пропустить ${bad} ${plural(bad, 'строку', 'строки', 'строк')}.\n${details}\nВыберите исправленную копию.` };
  }
  if (!data.pets.length) return { error: 'В файле нет питомцев. Выберите другую копию.' };
  return { data, summary };
}

function restoreBlocker() {
  if (!manages(meta)) return 'Заменить журнал может только владелец.';
  if (storageBlocked) return 'Журнал недоступен для записи. Освободите место и откройте его снова.';
  if (meta?.previousData) return meta.restoring?'Предыдущая замена ещё не завершена. Дождитесь отправки изменений семье.':'Сначала скачайте сохранённую копию до предыдущей замены.';
  if (meta?.restoring) return 'Дождитесь отправки предыдущих изменений семье.';
  if (connecting || sessionUnavailable || syncStatus === 'unlinked') return 'Сначала подключитесь к семейному журналу.';
  if (meta?.more) return 'Журнал загружен не полностью. Дождитесь обновления и выберите файл снова.';
  if (syncStatus === 'update') return 'Перед заменой нужно обновить приложение и сервер.';
  if (meta?.upgrading || meta?.more || meta?.missing?.length || firstReview()) return 'Сначала завершите сверку в журнале.';
  if (waiting()) return 'В журнале есть неотправленные изменения. Дождитесь отправки и выберите файл снова.';
  return '';
}

// Старый журнал, новый журнал и все операции замены фиксируются одним save.
// Идентичные строки не получают новых номеров операций при повторе.
function replaceAll(data) {
  const write = [], remove = [];
  for (const [kind, list] of Object.entries(LIST)) {
    const old = new Map(db[list].map(e => [e.id, e]));
    for (const row of data[list]) {
      const previous = old.get(row.id);
      if (!db.demo && previous && equivalent(CLEAN[kind](previous), row, true)) row.ts = previous.ts;
      else write.push([kind, row]);
      old.delete(row.id);
    }
    if (!db.demo) for (const id of old.keys()) remove.push([kind, id]);
  }
  if (!write.length && !remove.length) return 'same';
  if (meta) {
    meta.previousData = db;
    meta.restoring = true;
  }
  db = data;
  for (const [kind, id] of remove) tombstone(kind, id);
  for (const [kind, row] of write) touch(kind, row);
  return save() ? 'saved' : 'failed';
}

function backupDialog(title, text, ok, onOk) {
  document.getElementById('toast').hidden = true;
  openConfirm({ title, text, ok, onOk });
  const dialog = sheetHost.querySelector('.sheet'), cancel = dialog.querySelector('button');
  const confirm = dialog.querySelector('[data-act=confirm-ok]');
  dialog.scrollTop = 0;
  dialog.querySelector('.para').id = 'backup-details';
  dialog.querySelector('.para').style.whiteSpace = 'pre-line';
  dialog.setAttribute('aria-describedby', 'backup-details');
  if (ok && db.pets.length && !db.demo && !meta?.more) {
    const backup=document.createElement('button');
    backup.type='button'; backup.dataset.act='backup-current';backup.className='link';
    backup.textContent='Скачать текущий журнал перед заменой';
    dialog.querySelector('.actions').before(backup);
  }
  if (!ok) {
    confirm.remove();
    cancel.textContent = 'Закрыть';
    cancel.parentElement.style.display = 'flex';
  } else if (!meta && (!db.pets.length || db.demo)) confirm.removeAttribute('style');
  // Первым фокус получает безопасное действие. После свайпа, Escape и
  // обычной отмены возвращаемся к кнопке даже при перерисовке настроек.
  cancel.focus({ preventScroll: true });
  dialog.addEventListener('keydown', e => {
    if (e.key !== 'Tab' || dialog.querySelector('[data-act=backup-current]')) return;
    e.preventDefault();
    if (ok && !confirm.disabled && document.activeElement === cancel) confirm.focus();
    else cancel.focus();
  });
  const observer = new MutationObserver(() => {
    if (dialog.isConnected) return;
    observer.disconnect();
    if (!sheet) main.querySelector('[data-act=import]')?.focus({ preventScroll: true });
  });
  observer.observe(sheetHost, { childList: true });
  return dialog;
}

const rejectBackup = text => backupDialog('Журнал не изменён', text);
// Старая вкладка может получить новый модуль до смены HTML.
function fileInput(id,accept) {
  const found=document.getElementById(id);
  if (found) return found;
  const input=document.createElement('input');
  Object.assign(input,{id,type:'file',accept,hidden:true});
  document.body.append(input);
  return input;
}
const inspectInput=fileInput('inspect-file','application/json,.json');
inspectInput.addEventListener('change',async()=>{
  const file=inspectInput.files?.[0], read=++backupRead, owner=sessionKey(meta);
  inspectInput.value='';
  if (!file) return;
  let info='', rows=[];
  try {
    if (file.size>32*1024*1024) throw new RangeError();
    const raw=JSON.parse(await file.text());
    const {error,data}=await inspectBackup(raw);
    if (error) info=error;
    else {
      const petNames=new Map(data.pets.map(p=>[p.id,p.name]));
      rows=[...data.records,...data.weights].sort(newestFirst).map(r=>({...r,name:petNames.get(r.pet)}));
      const exported = !raw.exported || !Number.isFinite(Date.parse(raw.exported))?'не указана':new Date(raw.exported).toLocaleString('ru-RU');
      info=['Формат '+raw.version+' · дата выгрузки '+exported,backupSummary(data),
        'Последняя дата — '+(rows.length?fmtFull(parseIso(rows[0].date)):'нет записей'),
        'Фотографии карточек — '+data.pets.filter(p=>p.photo).length,
        'Локальные документы в копию журнала не входят.','Ошибок структуры не найдено.'].join('\n');
    }
  } catch(e) { info=e instanceof RangeError?'Файл больше 32 МБ.':'Не удалось прочитать файл. Выберите копию в формате JSON.'; }
  if (read!==backupRead || sheet || currentRoute().name!=='settings' || owner!==sessionKey(meta)) return;
  sheet={kind:'inspect',info,rows,selected:0}; renderSheet();
});
const importInput = document.getElementById('import-file');
let backupRead = 0;
window.addEventListener('hashchange', () => { backupRead++; });
importInput.addEventListener('change', () => {
  const requestId = ++backupRead;
  const file = importInput.files && importInput.files[0];
  importInput.value = '';
  if (!file) return;
  const current = () => requestId === backupRead && currentRoute().name === 'settings' && !sheet;
  const before = committed;
  const changed = () => !before || sessionKey(meta) !== sessionKey(before.meta)
    || !equivalent(meta?.versions, before.meta?.versions) || !equivalent(db, before.db);
  const stale = 'Журнал изменился. Проверьте записи и выберите файл снова.';
  const reader = new FileReader();
  reader.onload = async () => {
    let result;
    try { result = await inspectBackup(JSON.parse(String(reader.result))); }
    catch { result = { error: 'Не удалось прочитать копию Хвостика. Выберите другой файл.' }; }
    if (!current()) return;
    const blocker = result.error || restoreBlocker() || (changed() && stale);
    if (blocker) { rejectBackup(blocker); return; }
    const { data, summary } = result;
    const replacing = !!meta || (!db.demo && db.pets.length > 0);
    const details = [summary + ' Пропусков нет.'];
    if (replacing) details.push('Сейчас в журнале ' + backupSummary(db) + '. Перед заменой сохраните его копию.');
    if (replacing) {
      try {
        const local=await listFiles(scope());
        if (local.length) {
          const missing=local.filter(f=>!data.pets.some(p=>p.id===f.pet) || (f.linked&&!data.records.some(r=>r.id===f.linked&&r.pet===f.pet)));
          details.push(`В архиве на этом устройстве файлов — ${local.length}. Могут потерять связь с записями — ${missing.length}. Перед заменой сохраните нужные файлы отдельно из «Паспорта».`);
        }
      } catch {details.push('Не удалось проверить локальный архив. До замены сохраните нужные документы отдельно.');}
    }
    details.push(meta ? 'После отправки копия заменит журнал на всех устройствах семьи. Записи, которых нет в файле, удалятся.'
      : replacing ? 'Копия заменит журнал на этом устройстве. Записи, которых нет в файле, удалятся.'
      : db.demo ? 'Вместо примера откроется ваш журнал.' : 'На этом устройстве появится журнал из файла.');
    const dialog = backupDialog(replacing ? 'Заменить журнал?' : 'Загрузить копию?', details.join('\n\n'),
      replacing ? 'Заменить' : 'Загрузить', async () => {
        const active = sheet;
        const button = dialog.querySelector('[data-act=confirm-ok]');
        active.busy = true;
        dialog.querySelector('[data-act=sheet-cancel]').focus({ preventScroll: true });
        button.disabled = true;
        button.textContent = 'Проверяем…';
        // Получаем изменения семьи за время подтверждения. При потере связи
        // остаются локальная копия, версии и идемпотентная очередь.
        if (meta && navigator.onLine && !changed() && !restoreBlocker()) await sync();
        if (active !== sheet || requestId !== backupRead || dialog.style.transform) return;
        const error = restoreBlocker() || (changed() && stale) || (syncing && 'Журнал обновляется. После обновления выберите файл снова.');
        if (error) { rejectBackup(error); return; }
        const status = replaceAll(data);
        if (status === 'failed') {
          const message = document.getElementById('toast').textContent;
          rejectBackup(message || 'Не удалось сохранить копию. Проверьте свободное место и повторите загрузку.');
          render();
          return;
        }
        closeSheet();
        if (status === 'same') { toast('Журнал уже совпадает с копией.'); return; }
        setSync(navigator.onLine ? 'idle' : 'offline');
        render();
        if (meta?.previousData) main.querySelector('.copy-options')?.scrollIntoView({ block: 'nearest' });
        toast(meta ? 'Копия сохранена на устройстве. Ждёт отправки семье.' : 'Загрузили копию на устройство.');
      });
  };
  reader.onerror = () => { if (current()) rejectBackup('Не удалось прочитать файл. Выберите его снова.'); };
  toast('Проверяем копию…');
  reader.readAsText(file);
});

// ---------- Действия ----------
async function busyConfirm(fn) {
  sheet.busy = true; renderSheet();
  try { await fn(); } catch (e) {
    if (e.message === 'changed_journal') {
      closeSheet(); render();
      toast('Журнал изменился. Сверьте записи и подтвердите действие заново.');
      scheduleSync();
      return;
    }
    if (e.message === 'local_pending') {
      closeSheet(); render();
      toast('Есть неотправленные изменения. Дождитесь их сохранения в семье.');
      scheduleSync();
      return;
    }
    if (sheet) { sheet.busy = false; renderSheet(); }
    if (e.message !== 'not_saved' && e.code !== 'session_revoked') {
      toast(e.status === 0 ? 'Нет связи с сервером. Попробуйте, когда появится интернет.' : 'Не получилось. Попробуйте ещё раз.');
    }
  }
}

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  if (el.classList.contains('scrim') && (e.target !== el || Date.now() - lastDrag < 500)) return;
  if (refreshToday()) queueMicrotask(safeRender);
  const act = el.dataset.act, v = el.dataset.v;
  if (accessActions.has(act) && !manages(meta)) { toast('Это действие доступно только владельцу.'); return; }
  if (act.startsWith('review-')) { resolveReview(act.slice(7)); return; }
  switch (act) {
    case 'add': openAdd(el.dataset.type, el.dataset.pet); break;
    case 'calendar-mode':
    case 'calendar-step':
    case 'calendar-day': {
      if(act==='calendar-mode') {
        pv.calendar=v;
        if(v==='month'&&pv.year!==Number(pv.day.slice(0,4))) pv.day=pv.year+'-01-01';
      } else if (act==='calendar-step') {
        const d=addMonths(parseIso(pv.day),v==='prev'?-1:1);
        if (v!=='today'&&!isIso(iso(d))) break;
        pv.day=v==='today'?dayKey:iso(d);
      } else if (isIso(v)) pv.day=v;
      pv.year=Number(pv.day.slice(0,4));render();
      if (act==='calendar-day') {
        const h=main.querySelector('#calendar-events h4');
        h?.focus({preventScroll:true});h?.scrollIntoView({block:'center'});
      } else main.querySelector(`[data-act="${act}"][data-v="${v}"]`)?.focus({preventScroll:true});
      break;
    }
    case 'calendar-open': {
      const {id,type}=el.dataset,r=dataFor(db,type,id);
      if (!r||r.pet!==pv.pet) {toast('Запись изменилась. Откройте календарь заново.');break;}
      if ((r.ext?.planned||r.ext?.booking)&&!upcoming({pet:r.pet}).some(u=>u.id===r.id)) {
        const fact=db.records.find(x=>x.sourceId===r.id&&isFact(x));
        startPanel(r.pet,p=>{p.show(r.title,`<p>${r.ext.cancelled?'Отменено':'Назначение закрыто'} · ${fmtFull(parseIso(r.snooze||r.date))}</p>
          ${moveLog(r)}${fact?'<button class="btn-dark" data-panel="fact">Открыть результат</button>':''}`);
          p.action=()=>{if (fact) goEntry(fact.pet,fact.id,'record');};});
      } else goEntry(pv.pet,id,type);
      break;
    }
    case 'pv-tab': {
      // вкладка экрана питомца: если её заголовок уехал вверх, возвращаемся к вкладкам, а не в самый верх
      pv.tab = v; pv.limit = 8; state.segAnim = true;
      render();
      const tabs = document.querySelector('.pv-tabs');
      if (tabs && tabs.getBoundingClientRect().top < 0) tabs.scrollIntoView({ block: 'start' });
      const b = document.querySelector(`[data-act="pv-tab"][data-v="${v}"]`);
      if (b) b.focus({ preventScroll: true });
      break;
    }
    case 'history-mode': {
      const shown=[...main.querySelectorAll('.history-entry')].find(x=>x.getBoundingClientRect().bottom>=70);
      const top=shown?.getBoundingClientRect().top;
      pv.photos=v==='photo';render();
      if (shown) {
        const after=[...main.querySelectorAll('.history-entry')].find(x=>x.dataset.entry===shown.dataset.entry);
        if (after) window.scrollBy(0,after.getBoundingClientRect().top-top);
      }
      main.querySelector(`[data-act="history-mode"][data-v="${v}"]`)?.focus({preventScroll:true});
      break;
    }
    case 'care':showCare(v,el.dataset.pet,el.dataset.id);break;
    case 'doctor':startPanel(el.dataset.pet,showDoctor);break;
    case 'medicines':startPanel(el.dataset.pet,openMedicines);break;
    case 'archive': startPanel(el.dataset.pet,openArchive,{id:el.dataset.id,linked:el.dataset.linked});break;
    case 'intro-end': writeLocal(localKey(scope(),'intro',el.dataset.id),null); render(); break;
    case 'reset-history': Object.assign(pv,{q:'',from:'',to:'',dates:false,filter:'all',limit:8}); render(); document.getElementById('history-q')?.focus(); break;
    case 'pv-year': case 'pv-filter': case 'pv-more': {
      // страница остаётся на месте
      const y = window.scrollY;
      if (act === 'pv-year') pv.year = Number(v);
      else if (act === 'pv-filter') { pv.filter = v; pv.limit = 8; }
      else pv.limit += 20;
      render();
      window.scrollTo(0, y);
      if (act !== 'pv-more') document.querySelector(`[data-act="${act}"][aria-pressed="true"]`)?.focus({ preventScroll: true });
      break;
    }
    case 'undo-entry': undoEntry(el.dataset.id,v); break;
    case 'cancel-visit': {
      const row = dataFor(db,'record',el.dataset.id);
      if (!row?.ext?.planned || row.ext.cancelled) break;
      const before=structuredClone(row);
      openConfirm({title:'Отменить визит?',text:row.title+' · '+fmtFull(parseIso(row.date))+'. Посещение и расход не появятся.',ok:'Отменить визит',onOk:()=>{
        const current=dataFor(db,'record',before.id);
        if (!equivalent(before,current)||!upcoming({pet:before.pet}).some(u=>u.id===before.id)) return staleConfirmation();
        current.ext={...editedDetails(current,myName()),cancelled:true};
        touch('record',current);
        if (save()) {closeSheet();render();toast('План отменён.');}
      }});
      break;
    }
    case 'done': {
      const r = dataFor(db, 'record', el.dataset.id);
      if (!r || e.detail>1 || el.disabled || !upcoming({ pet: r.pet }).some(u => u.id === r.id)) break;
      if (r.ext?.planned) { startVisit(r); break; }
      el.disabled = true;
      const day = iso(T), session = sessionKey(meta), source = structuredClone(r);
      completionId(r.id).then(id => {
        const previous = db.records.find(x=>x.id===id);
        if (sessionKey(meta) !== session || !equivalent(source, dataFor(db,'record',r.id)) || !petById(r.pet)
            || db.records.some(x => (x.id === id || x.sourceId === r.id) && !isUndone(x))) {
          toast('Проверьте журнал. Дело уже изменилось.'); return;
        }
        const at = Date.now(), event = {kind:'done',id:uid(),by:myName(),day,at};
        const ext=REP_TYPES.includes(r.type)?{seriesId:seriesId(r)}:{};
        if (previous?.ext?.corrections) ext.corrections=previous.ext.corrections;
        const row = { id, sourceId:r.id, pet:r.pet, type:r.type, title:r.title, date:day, months:r.months,
          repDays:r.repDays||0, season:r.season||'', note:r.note, created:at, by:myName(),snooze:null,
          ...(Object.keys(ext).length?{ext}:{}),events:[...(previous?.events||[]),event] };
        if (previous) { Object.assign(previous,row); touch('record',previous); }
        else newRecord(row);
        const saved=dataFor(db,'record',id);
        if (save()) rememberUndo(saved,event,'done',`выполнено ${fmtFull(parseIso(day))}${hasRep(r) ? `. Следующий раз ${fmtFull(nextDue(parseIso(day), r))}` : ''}`);
      }).catch(() => { adopt(committed,storedRaw); toast('Не удалось отметить. Повторите действие.'); })
        .finally(() => { el.disabled = false; render(); });
      break;
    }
    case 'move-when': {
      const row=dataFor(db,'record',el.dataset.id);
      if (!row || row.ext?.planned || !upcoming({pet:row.pet}).some(u=>u.id===row.id)) break;
      startPanel(row.pet,openMove,{record:structuredClone(row),save(original,day,choice) {
        const current=dataFor(db,'record',row.id);
        if (!equivalent(current,original) || !upcoming({pet:row.pet}).some(u=>u.id===row.id)) return staleConfirmation();
        closeSheet();postpone(current,parseIso(day),choice);
      }});
      break;
    }
    case 'snooze': {
      const r = dataFor(db, 'record', el.dataset.id);
      if (!r || e.detail>1 || !upcoming({ pet: r.pet }).some(u => u.id === r.id && u.d <= 0)) break;
      const tomorrow = addDays(T, 1), season = parseSeason(r.season);
      if (season && inSeason(T, season) && !inSeason(tomorrow, season)) {
        const opening = dueDate(parseIso(r.date), { ...r, snooze: null }, tomorrow);
        sheet = { kind: 'season', original: structuredClone(r), today: iso(T), tomorrow, opening };
        renderSheet();
      } else {
        postpone(r, tomorrow);
      }
      break;
    }
    case 'season-date': {
      if (sheet?.kind !== 'season' || !['opening', 'tomorrow'].includes(v)) break;
      const r = dataFor(db, 'record', sheet.original.id);
      if (sheet.today !== iso(T) || !r || !equivalent(sheet.original, r)
          || !upcoming({ pet: r.pet }).some(u => u.id === r.id && u.d <= 0)) {
        staleConfirmation(); break;
      }
      postpone(r, sheet[v]);
      break;
    }
    case 'edit-entry': e.preventDefault(); openEdit(el.dataset.type,el.dataset.id); break;
    case 'visit-mode': {
      if (sheet?.type!=='visit' || sheet.base || sheet.visitPlan || sheet.planned === (v==='plan')) break;
      if (sheet.dirty && saveDraft()===false) break;
      startDraft({...blankSheet('visit',sheet.pet),planned:v==='plan'}); break;
    }
    case 'keep-series': sheet.retainReminder = v; renderSheet(); saveDraft(); break;
    case 'edit-rep': e.preventDefault(); openRepEdit(el.dataset.id); break;
    case 'del-record': {
      const r = db.records.find(x => x.id === el.dataset.id);
      if (!r) break;
      openConfirm({ title: 'Удалить запись?', text: `${r.title}, ${fmtFull(parseIso(r.date))}. Это действие не отменить.`, ok: 'Удалить', onOk: () => {
        if (!equivalent(dataFor(db,'record',r.id), r)) { staleConfirmation(); return; }
        db.records = db.records.filter(x => x.id !== r.id);
        tombstone('record', r.id);
        if (!save()) return;
        closeSheet(); render(); toast('Запись удалена');
      } });
      break;
    }
    case 'del-weight': {
      const w = db.weights.find(x => x.id === el.dataset.id);
      if (!w) break;
      openConfirm({ title: 'Удалить взвешивание?', text: `${kg(w.kg)} кг, ${fmtFull(parseIso(w.date))}.`, ok: 'Удалить', onOk: () => {
        if (!equivalent(dataFor(db,'weight',w.id), w)) { staleConfirmation(); return; }
        db.weights = db.weights.filter(x => x.id !== w.id);
        tombstone('weight', w.id);
        if (!save()) return;
        closeSheet(); render(); toast('Взвешивание удалено');
      } });
      break;
    }
    case 'del-pet': {
      if (meta?.more) { toast('Сначала дождитесь загрузки всех записей питомца.'); break; }
      const p = petById(el.dataset.id);
      if (!p) break;
      const linked = () => ({entries:[...db.records,...db.weights].filter(x=>x.pet===p.id),keep:retainFamilyCare(db,p.id)});
      const original=structuredClone(linked()),keep=new Map(original.keep.map(r=>[r.id,r]));
      const n=original.entries.filter(r=>!r.type||!keep.has(r.id)).length;
      const retained=keep.size?' Общие запасы, их движения и поездки других питомцев сохранятся.':
        original.entries.some(r=>r.type==='stock'&&r.ext.care.shared)?' Вместе с последним питомцем исчезнут общие запасы.':'';
      openConfirm({ title: `Удалить ${p.name}?`, text: `Вместе с питомцем удалятся его записи (${n})${meta ? ' — у всех участников семьи' : ''}.${retained} Локальные документы питомца на этом устройстве тоже удалятся. Это действие не отменить.`, ok: 'Удалить', onOk: () => {
        if (meta?.more || !equivalent(p, petById(p.id)) || !equivalent(original, linked())) { staleConfirmation(); return; }
        for (const [id,row] of keep) {
          const updated=CLEAN.record({...row,ext:editedDetails(row,myName())});
          if (!updated) {closeSheet();toast('Не удалось перенести общие дела. Питомец сохранён.');return;}
          keep.set(id,updated);
        }
        // Карточку и любое число её записей удаляем одной транзакцией.
        // При обрыве остальная семья видит прежнюю карточку целиком.
        if (meta && (n||keep.size)) meta.restoring = true;
        if (meta) (meta.deleteFiles||={})[p.id]=true;
        tombstone('pet', p.id);
        if (keep.size) db.records=db.records.map(row=>{
          const retained=keep.get(row.id);
          if (!retained) return row;
          touch('record',retained);
          return retained;
        });
        db.records.filter(r => r.pet === p.id).forEach(r => tombstone('record', r.id));
        db.weights.filter(w => w.pet === p.id).forEach(w => tombstone('weight', w.id));
        db.pets = db.pets.filter(x => x.id !== p.id);
        db.records = db.records.filter(r => r.pet !== p.id);
        db.weights = db.weights.filter(w => w.pet !== p.id);
        if (!save()) return;
        if (!meta) purgeFiles(scope(),p.id).catch(purgeWarning);
        closeSheet(); location.hash = '#/'; toast(`${p.name} удалён из журнала`);
      } });
      break;
    }
    case 'demo': loadDemoPhotos().then(ph => {
      if (db.pets.length || meta || db.repairs || currentRoute().name !== 'feed') return;
      db = demoData(ph);
      if (!persist()) return;
      render();
      window.scrollTo(0,0);
      navY=0;navHold=Date.now()+500;navAway(false);
      main.focus({preventScroll:true});
    }); break;
    case 'clear-demo': openConfirm({ title: 'Убрать пример?', text: 'Рекс, Мурка, Бублик и все их записи удалятся.', ok: 'Убрать', onOk: () => { if (!db.demo) return; db = emptyData(); if (!persist()) return; clearLocal('demo'); closeSheet(); render(); } }); break;
    case 'pick-photo': photoInput.click(); break;
    case 'remove-photo': setPhoto(location.hash, ''); break;
    case 'crop-ok': applyCrop(); break;
    case 'quick-settings':startPanel(null,openQuick);break;
    case 'quick-go':checkQuick(el);break;
    case 'notice-check':noticeCheck=null;render();break;
    case 'album':startPanel(el.dataset.pet,openAlbum,{color:id=>petColor(petById(id)).bg});break;
    case 'birthday-hide': {
      const pet=petById(el.dataset.id);
      if (pet&&birthdayNear(pet,dayKey)?.days===0) {
        if (writeLocal(localKey(scope(),'birthday',pet.id),dayKey+'|'+pet.birth)) {render();toast('Поздравим снова через год');}
        else toast('Не удалось запомнить настройку на устройстве.');
      }
      break;
    }
    case 'reset-cover': {
      const f=el.form;
      resetFrame(f,petFormBase?.color??db.pets.length%PET_COLORS.length,photoDraft.value,cover);
      saveProfileDraft(f);break;
    }
    case 'scan-batch':case 'scan-parts':case 'scan-passport': {
      let text='',manual,pet=el.dataset.pet,onVisit;
      if(act==='scan-parts') {
        if(sheet?.kind!=='add'||sheet.type!=='visit'||!sheet.scanText||saveDraft()===false) break;
        text=sheet.partsText||sheet.scanText;pet=sheet.pet;
        const values=sheet.values||{};
        manual={title:values['f-title'],concl:values['f-concl'],meds:values['f-meds'],
          date:values['f-date']!==dayKey||sheet.explicitDate?values['f-date']:'',
          clinic:values['f-clinic'],note:values['f-note'],cost:values['f-cost'],medicine:values['f-medicine'],next:values['f-next']};
        const key=draftKey(sheet),draft=readLocal(key),clinic=sheet.clinicId;
        onVisit=(id,name)=>{
          if (clinic && name===manual.clinic && !attachClinic(scope(),id,clinic)) toast('Запись сохранена. Проверьте связь с клиникой.');
          if (draft && equivalent(readLocal(key),draft)) return writeLocal(key,null);
          return true;
        };
      }
      startPanel(pet,openScanImport,{passport:act==='scan-passport',text,manual,onVisit,
        parse:parseReport,load:loadDocImage,crop:prepareDoc,init:initDocCrop,rotate:rotateDoc,read:getOcr});
      break;
    }
    case 'ask':case 'summary':startPanel(el.dataset.pet,openInsights,{month:act==='summary'});break;
    case 'phrase':
      if (sheet?.kind==='add'&&(!sheet.dirty||saveDraft()!==false)) startPanel(null,openVoice);
      break;
    case 'scan-doc': docInput.click(); break;
    case 'doc-rotate': rotateDoc(); break;
    case 'doc-cancel': sheet.doc = null; renderSheet(); break;
    case 'doc-ocr': runDocOcr(); break;
    case 'use-scan-date': {
      const field=el.form?.querySelector('#f-next');
      if(!field||field.value||sheet?.type!=='visit'||!sheet.scanText||!isIso(sheet.suggestedNext)) break;
      if(sheet.suggestedNext<=iso(new Date())) {toast('Срок уже наступил. Выберите новую дату в форме.');break;}
      field.value=sheet.suggestedNext;
      field.dispatchEvent(new Event('input',{bubbles:true}));
      field.focus({preventScroll:true});
      field.scrollIntoView({block:'center'});
      break;
    }
    case 'backup-current':
    case 'export': exportData(); break;
    case 'export-previous': if (meta?.previousData) exportData(meta.previousData); break;
    case 'check-update': checkUpdate(el); break;
    case 'inspect': document.getElementById('inspect-file').click(); break;
    case 'import': importInput.click(); break;
    case 'wipe':
      if (meta?.more) { toast('Сначала дождитесь загрузки всех записей журнала.'); break; }
      if (meta) {
        openConfirm({ title: 'Удалить журнал у всех?', text: 'Все питомцы и записи удалятся с сервера и со всех устройств семьи, а устройства отключатся. Если нужна копия, сначала скачайте её.', ok: 'Удалить журнал', onOk: () => busyConfirm(async () => {
          await disconnectJournal('DELETE', '/api/journal', sheet.originalJournal);
          render(); toast('Журнал удалён');
        }) });
      } else {
        openConfirm({ title: 'Удалить все данные?', text: 'Все питомцы и записи удалятся из этого браузера. Если нужна копия, сначала скачайте её.', ok: 'Удалить всё', onOk: () => { if (meta || connecting || !equivalent(db, sheet.originalJournal.db)) { staleConfirmation(); return; } db = emptyData(); if (!persist()) return; clearLocal('solo'); closeSheet(); location.hash = '#/'; render(); toast('Все данные удалены'); } });
      }
      break;
    case 'transfer':
    case 'remove-participant':
    case 'accept-owner': {
      const id=el.dataset.id || null;
      const member=meta.members.find(m=>m.participantId===id);
      const name=member?.name || 'Участник';
      const [action,title,info,ok]=act==='transfer' ? ['transfer',id?'Предложить владение?':'Отозвать предложение?',id?name+' сможет подтвердить переход. До этого права сохранятся.':'Владельцем останетесь вы.',id?'Предложить':'Отозвать']
        :act==='remove-participant'?['remove','Исключить участника?',name+' потеряет доступ на всех устройствах. Записи в семье сохранятся.','Исключить']
        :['accept','Стать владельцем?','Прежний владелец станет участником семьи. Старый ключ, приглашения и доступ помощников будут закрыты. Сохраните новый ключ.','Принять права'];
      openConfirm({title,text:info,ok,onOk:()=>busyConfirm(()=>familyChange(action,{participantId:id,confirm:true}))});break;
    }
    case 'activity': openFeed(el.dataset.pet); break;
    case 'more-feed': openFeed(sheet.pet,true); break;
    case 'go-entry': goEntry(el.dataset.pet,el.dataset.id,el.dataset.kind);break;
    case 'read-feed': {
      if (sheet?.kind!=='feed' || !sheet.rows.length) break;
      const current=sheet, through=sheet.rows[0].seq, expected=sessionKey(meta);
      api('POST','/api/family/read',{through}).then(()=>{
        checkSessionKey(expected);
        if (sheet===current) closeSheet();
        return sync();
      }).catch(()=>toast('Не удалось подтвердить прочтение. Повторите при подключении.'));
      break;
    }
    case 'claim': queueClaim(el.dataset.id,v,el.dataset.drop==='1'); break;
    case 'invite-self':
    case 'invite-member':
    case 'invite': {
      if (el.hasAttribute('aria-busy')) break;
      const member=act==='invite-member'?meta.members.find(m=>m.participantId===el.dataset.id && m.role==='family'):null;
      if (act==='invite-member'&&!member) {toast('Состав семьи изменился. Обновите список устройств.');break;}
      const rightsRev=meta.family?.rightsRev;
      const request=member?{participantId:member.participantId,rightsRev}:{sameParticipant:act==='invite-self'};
      el.setAttribute('aria-busy', 'true');
      const expected = sessionKey(meta);
      api('POST', '/api/invites',request).then(r => {
        checkSessionKey(expected);
        if (currentRoute().name !== 'family' || sheet || !manages(meta) || meta.family?.rightsRev!==rightsRev) return;
        sheet = { kind:'invite', code:r.code, expiresAt:r.expiresAt, own:act==='invite-self', linked:member?.name };
        renderSheet();
      })
        .catch(err => toast(err.status === 0 ? 'Нет связи с сервером. Приглашение можно сделать, когда появится интернет.' : err.code === 'too_many_invites' ? 'Слишком много неиспользованных приглашений. Подождите, пока они истекут.' : err.code==='rights_changed'?'Состав семьи изменился. Проверьте устройства и попробуйте ещё раз.':'Не получилось сделать приглашение.'))
        .finally(() => el.removeAttribute('aria-busy'));
      break;
    }
    case 'helpers': loadGrants();break;
    case 'helper-create': if (editableGrants()) {sheet={kind:'helper',view:'edit',fields:initialGrant()};renderSheet();}break;
    case 'helper-edit': if (sheet?.kind==='helper' && !sheet.busy) {sheet.view='edit';renderSheet();}break;
    case 'helper-issue': if (sheet?.view==='preview') saveGrant();break;
    case 'helper-revoke': {
      const id=el.dataset.id;
      openConfirm({title:'Закрыть доступ помощнику?',text:'Ссылка и вход перестанут работать. Сделанные отметки сохранятся.',ok:'Закрыть доступ',
        onOk:()=>busyConfirm(async()=>{await api('DELETE','/api/helpers',{id}); closeSheet(); toast('Доступ закрыт');loadGrants();})});
      break;
    }
    case 'share-invite': navigator.share({ title: 'Хвостик', text: 'Присоединяйся к журналу наших питомцев в Хвостике', url: `${location.origin}/#/join/${sheet.code}` }).catch(() => {}); break;
    case 'copy': copyText(v); break;
    case 'kick': openConfirm({ title: `Отключить «${el.dataset.name}»?`, text: 'Доступ и приглашения устройства перестанут действовать. Без связи журнал останется виден до следующего подключения. Тогда приложение удалит копию и неотправленные изменения. Семья сохранит полученные записи. Скачанные файлы останутся. Если участник знает ключ восстановления, смените его.', ok: 'Отключить', onOk: () => busyConfirm(async () => {
      const dialog = sheet, id = el.dataset.id;
      const expected = sessionKey(meta);
      let r;
      try {
        r = await api('DELETE', '/api/devices/' + id);
      } catch (e) {
        // Запрос мог выполниться, а ответ потеряться. Проверяем точное устройство,
        // не удаляем повторно и не делаем выводов по имени или локальному списку.
        if (e.status !== 0 && e.message !== 'incomplete' && e.code !== 'no_device' && !(e.status >= 500)) throw e;
        checkSessionKey(expected);
        r = await api('GET', '/api/members');
      }
      checkSessionKey(expected);
      if (!Array.isArray(r.members) || !r.members.some(m => m.id === meta.deviceId && m.me)
          || r.members.some(m => m.id === id)) throw new Error('unconfirmed');
      meta.members = r.members;
      persistOrThrow();
      if (sheet === dialog) closeSheet();
      safeRender();
      if (!sheet) main.querySelector('[data-act=invite]')?.focus({ preventScroll: true });
      toast('Устройство отключено');
    }) }); break;
    case 'leave':
      if (waiting() || meta?.claimQueue?.length || db.repairs?.length) { toast('Есть неотправленные изменения. Дождитесь их сохранения в семье.'); break; }
      openConfirm({ title: 'Отключить это устройство?', text: 'Записи останутся в журнале у остальных участников. Здесь удалятся записи, локальные файлы, вопросы и черновики. Сохраните нужные документы отдельно. '+
        (meta?.family?.role==='owner'?'Владение останется за вами. Если это ваш последний телефон, для возврата нужен действующий ключ. Сохраните его или сначала передайте права другому участнику.':
          meta?.family?.role==='family'?'Для возврата попросите у владельца новое приглашение.':'Вернуться можно по новому приглашению или ключу восстановления.'), ok: 'Отключить', onOk: () => busyConfirm(async () => {
      await disconnectJournal('POST', '/api/leave', sheet.originalJournal);
      render(); toast('Устройство отключено от журнала');
    }) }); break;
    case 'rotate': openConfirm({ title: 'Сделать новый ключ?', text: 'Старый ключ восстановления перестанет работать — у всех, кто его сохранил. Подключённые устройства это не затронет.', ok: 'Сделать новый', onOk: () => busyConfirm(async () => {
      const expected = sessionKey(meta);
      const r = await api('POST', '/api/recovery');
      checkSessionKey(expected);
      recoveryOnce = null;
      sheet = { kind: 'recovery', key: r.recoveryKey };
      render();
      renderSheet();
    }) }); break;
    case 'sync-now': sync(); toast('Пробуем подключиться…'); break;
    case 'install-help': sheet = { kind: 'install' }; renderSheet(); break;
    case 'install-ok':
      try { localStorage.setItem(INSTALL_KEY, '1'); } catch (err) { /* покажем ещё раз — не страшно */ }
      closeSheetAnimated(); break;
    case 'install-native':
      try { localStorage.setItem(INSTALL_KEY, '1'); } catch (err) { /* не страшно */ }
      closeSheet();
      if (installPrompt) { installPrompt.prompt(); installPrompt = null; }
      break;
    case 'push-on':
    case 'push-retry':
      if (!pushDraft()?.saving) enablePush(Number(document.getElementById('push-hour').value), pushDraft()?.hideDetails);
      break;
    case 'renew-plan': sync().then(()=>uploadPlan(true));break;
    case 'push-off': disablePush(); break;
    case 'push-test': {
      const expected = sessionKey(meta), change = pushChange;
      api('POST', '/api/push/test').then(() => {
        if (change === pushChange && expected === sessionKey(meta)) toast('Служба приняла пробное уведомление. Проверьте это устройство.');
      })
        .catch(err => {
          if (change !== pushChange || expected !== sessionKey(meta)) return;
          if (err.code === 'no_subscription' || err.code === 'subscription_gone') { delete meta.push; pushChange++; persist(); render(); toast('Подписка устарела. Включите напоминания ещё раз.'); }
          else toast(err.status === 0 ? 'Нет связи с сервером. Результат неизвестен.' : 'Не удалось подтвердить отправку. Попробуйте позже.');
        });
      break;
    }
    case 'sheet-cancel': closeSheetAnimated(); break;
    case 'confirm-ok': if (sheet && sheet.onOk && !sheet.busy) sheet.onOk(); break;
    case 'draft-resume': {
      const f = el.closest('form');
      if (f.id === 'add-form' && sheet.staleDraft) {
        const d = sheet.staleDraft;
        delete sheet.staleDraft;
        sheet.requireResume = d.requireResume;
        restoreAdd(sheet, d);
        sheet.fresh = sheet.resumed = true;
        renderSheet();
      }
      if (f.id === 'pet-form') {
        const d = readLocal(f.dataset.draft);
        if (d?.values && d.base !== (petFormBase?.ts || 0)) {
          for (const k of Object.keys(d.values)) if (f.elements.namedItem(k)) f.elements.namedItem(k).value = d.values[k];
          saveProfileDraft(f);
        }
      }
      const form = document.getElementById(f.id);
      form.querySelector('.draft-note').hidden = true;
      form.querySelector('#pf-name,#f-title,#f-kg')?.focus();
      break;
    }
    case 'draft-drop': {
      const f = el.closest('form');
      if (f.id === 'pet-form') {
        writeLocal(f.dataset.draft,null);
        photoDraft.key = '';
        render();
      } else {
        writeLocal(draftKey(sheet),null);
        if (sheet.base) openEdit(sheet.type, sheet.base.id);
        else startDraft(blankSheet(sheet.type,sheet.pet));
      }
      break;
    }
    case 'sheet-pet': case 'sheet-type': {
      if (!sheet || sheet.kind !== 'add' || sheet.base || sheet.visitPlan) break;
      const t = act === 'sheet-pet' ? sheet.type : v, pet = act === 'sheet-pet' ? v : sheet.pet;
      if (sheet.type === t && sheet.pet === pet) break;
      if (sheet.dirty && saveDraft() === false) break;
      // После удаления карточки оставляем возможность явного переноса ручного ввода.
      const transfer = !petById(sheet.pet) && act === 'sheet-pet' && !sheet.scanning && !sheet.scanText
        ? collectAdd(document.getElementById('add-form'),sheet) : null;
      const next = blankSheet(t, pet);
      if (transfer) next.transferFrom = draftKey(sheet);
      delete sheet.scanJob;
      startDraft(next,transfer);
      break;
    }
    case 'sheet-months': sheet.months = Number(v); sheet.rep = 'm'; renderSheet(); break;
    case 'sheet-rep': sheet.rep = v; renderSheet(); if (v === 'custom') { const n = document.getElementById('f-rep-n'); if (n) n.focus(); } break;
    case 'sheet-unit': sheet.repUnit = v; renderSheet(); break;
    case 'sheet-season': sheet.season = !!v; renderSheet(); break;
    case 'time-choice': {
      if (sheet?.kind!=='add' || !sheet.question) break;
      const {key,zone}=sheet.question;
      (sheet.selections ||= Object.create(null))[zone] ||= Object.create(null);
      sheet.selections[zone][key]=v;
      delete sheet.question;
      sheetHost.querySelector('.edit-preview').hidden=true;
      saveAdd();
      break;
    }
    case 'slot-mode': case 'sheet-perday':
      sheet.values=collectAdd(document.getElementById('add-form'),sheet).values;
      if (act==='slot-mode') sheet.slotMode=v==='timed';else sheet.perDay=Number(v);
      renderSheet();
      break;
    case 'sheet-days': document.getElementById('f-days').value = v; break;
    case 'take': case 'untake': {
      const c = db.records.find(x => x.id === el.dataset.id && x.type === 'course');
      if (!c) break;
      const ci=courseInfo(c), k=ci.day, n=(c.marks || {})[k] || 0;
      if (e.detail>1 || !ci.active) break;
      // Без часов кнопка всегда означает сегодняшний день. Явное время
      // или отмену прежней отметки не переносим между днями.
      if (el.dataset.day && k!==el.dataset.day && (act==='untake'||ci.slots.length||el.dataset.position)) {
        render();toast('День изменился. Проверьте расписание перед отметкой.');break;
      }
      const kind=act==='take'?'take':'undo', position=Number(el.dataset.position);
      if (ci.slots.length ? !slotAction(c,kind,k,position,myName(),uid()) : !courseAction(c,kind,k,myName(),uid())) break;
      touch('record', c);
      if (save()) {
        markFeedback(c,act==='take'?'Приём отмечен':'Отметка снята');
        toast(act === 'take' ? `${petById(c.pet).name}: отметили приём, сегодня ${n + 1} из ${c.perDay}` : 'Отметку убрали');
      }
      render(); break;
    }
    case 'stop-course': {
      const c = db.records.find(x => x.id === el.dataset.id && x.type === 'course');
      if (!c) break;
      const original = structuredClone(c);
      const future = courseInfo(c).future;
      openConfirm({ title: future ? 'Отменить курс до начала?' : 'Закончить курс?',
        text: `${c.title}. Курс исчезнет из «Дел». Запись и отметки останутся в «Истории».`,
        ok: future ? 'Отменить курс' : 'Закончить', onOk: () => {
        const current = dataFor(db, 'record', c.id);
        if (!current || !equivalent(current, original) || courseInfo(current).future !== future) {
          staleConfirmation(); return;
        }
        current.stopped = iso(T); touch('record', current);
        if (!save()) return;
        closeSheet(); render(); toast(future ? 'Курс отменён' : 'Курс закончен');
      } });
      break;
    }
    case 'suggest': document.getElementById('f-title').value = v; break;
  }
  if (['sheet-months','sheet-rep','sheet-season','sheet-unit','sheet-days','sheet-perday','suggest'].includes(act)) saveDraft();
});

function formError(id, text) { const el = document.getElementById(id); if (el) { el.textContent = text; el.hidden = false; } }

document.addEventListener('submit', async e => {
  if (refreshToday()) queueMicrotask(safeRender);
  const f = e.target;
  if (f.id==='grant-form') {e.preventDefault();await saveGrant(f);return;}
  if (f.id === 'add-form') {
    e.preventDefault();
    const lengthError = Array.from(f.querySelectorAll('input[maxlength],textarea[maxlength]'))
      .find(el => el.value.length > el.maxLength);
    if (lengthError) {
      const field = lengthError.labels?.[0]?.textContent || 'Поле';
      rejectField(lengthError.id,field + ' — до ' + lengthError.maxLength + ' знаков. Сократите текст.');
      return;
    }
    if (f.isConnected && sheet?.kind === 'add' && !sheet.committed) saveAdd();
    return;
  }
  if (f.id === 'rep-form') { e.preventDefault(); saveRep(); return; }

  if (f.id === 'pet-form') {
    e.preventDefault();
    if (f.dataset.saved) return;
    const id = f.dataset.id;
    const name = f.elements.name.value.trim();
    if (!name) { problem(f.elements.name, 'Напишите кличку. Например, Лиса.', document.getElementById('pf-err')); return; }
    const birth = f.elements.birth.value;
    if (birth && (!isIso(birth) || parseIso(birth) > T)) { problem(f.elements.birth, 'Дата рождения не может быть в будущем. Укажите дату до сегодняшнего дня включительно.',document.getElementById('pf-err')); return; }
    const data = { name: name.slice(0, 40), kind: f.elements.kind.value || 'dog', breed: f.elements.breed.value.trim().slice(0, 60), birth: birth || '', color: Number(f.elements.color.value) || 0, photo: photoDraft.key === location.hash && okPhoto(photoDraft.value) ? photoDraft.value : '',
      sterile: STERILE[f.elements.sterile.value] ? f.elements.sterile.value : '', chip: f.elements.chip.value.trim().slice(0, 40), allergy: f.elements.allergy.value.trim().slice(0, 200) };
    const x={...petFormBase?.ext},frame=frameValue(f);
    if(frame) x.cover=frame;else delete x.cover;
    if(birth.endsWith('-02-29')) x.leap=f.elements.leap.value;else delete x.leap;
    if(Object.keys(x).length||petFormBase?.ext) data.ext=x;
    const replacingDemo = !id && db.demo;
    if (replacingDemo) db = emptyData(); // свой питомец заменяет пример
    let pet;
    if (id) {
      pet = petById(id);
      if (!pet || !equivalent(pet, petFormBase)) {
        formError('pf-err','Карточка изменилась на другом устройстве. Проверьте свежую версию перед правкой.');
        return;
      }
      Object.assign(pet, data);
    }
    else {
      const proposed = f.dataset.temp;
      pet = {id:okId(proposed) && !petById(proposed) ? proposed : uid(), ...data};
      db.pets.push(pet);
    }
    touch('pet', pet);
    if (!save()) return;
    f.dataset.saved = 'true';
    writeLocal(f.dataset.draft,null);
    if (replacingDemo) clearLocal('demo');
    if (!id && db.pets.length === 1) writeLocal(localKey(scope(),'intro',pet.id),true);
    photoDraft = { key: '', value: '' };
    if (id) toast('Сохранили');
    location.hash = '#/pet/' + pet.id;
    return;
  }

  if (f.id==='activate-form') {
    e.preventDefault();
    const key=f.querySelector('#owner-code').value;
    f.querySelector('#owner-code').value='';
    if (meta.family?.role==='legacy') await familyChange('activate',{key,confirm:f.querySelector('#owner-confirm').checked});
    return;
  }
  if (f.id === 'setup-form') {
    e.preventDefault();
    const name = document.getElementById('setup-name').value.trim();
    const expected = sessionKey(meta);
    try {
      if (name && name !== meta.name) {
        const r = await api('POST', '/api/me', { name });
        checkSessionKey(expected);
        meta.name = r.name; meta.members = r.members;
      }
    } catch (err) {
      toast(err.status === 0 ? 'Нет связи. Имя можно поменять позже в разделе «Семья».' : 'Не получилось сохранить имя.');
    }
    if (meta && sessionKey(meta) === expected && sessionKey(loadMeta()) === expected) {
      recoveryOnce = null;
      meta.setupDone = true; if (!persist()) return; render();
    }
    return;
  }

  if (f.id === 'rename-form') {
    e.preventDefault();
    const name = document.getElementById('rename').value.trim();
    if (!name) { toast('Напишите имя'); return; }
    const expected = sessionKey(meta);
    try {
      const r = await api('POST', '/api/me', { name });
      checkSessionKey(expected);
      meta.name = r.name; meta.members = r.members; persistOrThrow(); render(); toast('Имя сохранено');
    } catch (err) {
      toast(err.status === 0 ? 'Нет связи с сервером.' : 'Не получилось сохранить имя.');
    }
    return;
  }

  if (f.id === 'join-form') {
    e.preventDefault();
    const code = document.getElementById('join-code').value.trim();
    const name = document.getElementById('join-name').value.trim();
    if (!code) { problem(f.querySelector('#join-code'),'Вставьте код из приглашения. Например, ABCDE-FGHJK.',f.querySelector('.err')); return; }
    if (!name) { problem(f.querySelector('#join-name'),'Напишите, как вас подписывать. Например, Аня.',f.querySelector('.err')); return; }
    const btn = f.querySelector('button[type="submit"]');
    if (btn.disabled) return;
    btn.disabled = true; btn.textContent = 'Подключаемся…';
    const expected = sessionKey(meta);
    try {
      const r = await joinJournal(code, name, expected);
      location.replace('#/');
      toast(r.viaRecovery ? 'Журнал восстановлен. Загружаем записи…' : 'Готово! Загружаем общий журнал…');
      sync();
    } catch (err) {
      btn.disabled = false; btn.textContent = 'Подключиться';
      if (err.code === 'bad_code') return problem(f.querySelector('#join-code'),'Код не подошёл. Сверьте его с приглашением. Одноразовый код действует 7 дней.',f.querySelector('.err'));
      formError('join-err', err.code === 'local_pending' ? 'На устройстве есть неотправленные изменения. Проверьте код от этого же журнала или дождитесь отправки перед переходом в другой.'
        : err.code === 'slow_down' ? 'Слишком много попыток. Попробуйте через час.'
        : err.status === 0 ? 'Нет связи с сервером. Проверьте интернет.' : 'Не получилось подключиться. Попробуйте ещё раз.');
    }
  }
});
document.addEventListener('change', e => {
  if (e.target.id==='calendar-picker' && isIso(e.target.value)) {
    pv.day=e.target.value;pv.year=Number(pv.day.slice(0,4));render();
    document.getElementById('calendar-picker')?.focus({preventScroll:true});return;
  }
  if (e.target.id==='pf-birth') document.getElementById('leap-choice').hidden=!e.target.value.endsWith('-02-29');
  if (e.target.id==='timed-push'||e.target.id==='birthday-push') {chooseTimed(e.target);return;}
  if (e.target.id==='g-pet' && sheet?.kind==='helper') {sheet.fields=readGrant(e.target.form);sheet.fields.tasks=[];renderSheet();return;}
  if (e.target.id==='inspect-row' && sheet?.kind==='inspect') {
    sheet.selected=Number(e.target.value);
    renderSheet();
    return;
  }
  if (e.target.id==='f-branch' && sheet?.kind==='add') {
    const branch=selectClinic(scope(),e.target.value);
    sheet.clinicId=branch?.id||'';
    const name=document.getElementById('f-clinic');
    if(branch&&name) name.value=branch.name;
    saveDraft();return;
  }
  if (e.target.id === 'f-series' && sheet?.kind==='add') { selectSeries(e.target.value); return; }
  if (e.target.id === 'f-date' && sheet && sheet.kind === 'add') {
    sheet.explicitDate=true;
    renderSheet();
  }
  if ((e.target.id === 'f-s-from' || e.target.id === 'f-s-to') && sheet && (sheet.kind === 'add' || sheet.kind === 'rep')) { sheet[e.target.id === 'f-s-from' ? 'sFrom' : 'sTo'] = Number(e.target.value); updateRepHint(); }
  if (e.target.form?.id === 'add-form' && e.target.tagName === 'SELECT') saveDraft();
  if (e.target.form?.id === 'pet-form') {
    saveProfileDraft(e.target.form);
    if (['name','color','cover-mode','cover-x','cover-y','cover-zoom'].includes(e.target.name)) refreshFrame(e.target.form,photoDraft.value,cover);
  }
  // До включения выбор остаётся в форме. Изменение часа само по себе не перезаписывает
  // серверный режим, а при двух быстрых правках сохраняет ещё не подтверждённый выбор.
  if (e.target.id === 'push-hour' || e.target.id === 'push-privacy') {
    const hour = Number(document.getElementById('push-hour').value);
    const edit = pushDraft();
    const hideDetails = e.target.id === 'push-privacy' ? e.target.value === 'hide'
      : edit?.error && pushOn() ? undefined : edit?.hideDetails;
    if (pushOn()) enablePush(hour, hideDetails);
    else {
      pushEdit = { owner: sessionKey(meta), hour, hideDetails };
      if (document.getElementById('push-error')) render();
    }
  }
});
// Сообщение об ошибке в форме прячется, как только человек начал исправлять
document.addEventListener('input', e => {
  if (e.target.closest('.history-find') && !e.isComposing) {
    const key = e.target.id.slice('history-'.length);
    if (!['q','from','to'].includes(key)) return;
    pv[key] = e.target.value;
    pv.dates = document.getElementById('history-dates')?.open;
    pv.limit = 8;
    render();
    return;
  }
  clearProblem(e.target);
  const err = e.target.form?.querySelector('.err');
  if (err && !err.dataset.for) err.hidden = true;
  if (e.target.form?.id === 'add-form') {
    sheet.error = '';
    sheet.approved = null;
    if(e.target.id==='f-next') {
      const choice=e.target.form.querySelector('[data-act=use-scan-date]');
      if(choice) choice.hidden=!!e.target.value;
    }
    if(e.target.id==='f-clinic'&&sheet.clinicId) {
      sheet.clinicId='';
      const branch=document.getElementById('f-branch');
      if(branch) branch.value='';
    }
    const hint = document.getElementById('series-hint');
    if (hint && e.target.id==='f-title' && !sheet.followSeries) {
      const match = seriesCandidates(sheet).find(r=>fold(r.title)===fold(e.target.value));
      hint.textContent = match ? 'Есть похожее дело от '+fmtFull(parseIso(match.date))+'. Выберите его, чтобы продолжить серию.' : 'Сроки других дел сохранятся.';
    }
    saveDraft();
  }
  if (e.target.form?.id === 'pet-form') {
    saveProfileDraft(e.target.form);
    if (['name','color','cover-mode','cover-x','cover-y','cover-zoom'].includes(e.target.name)) refreshFrame(e.target.form,photoDraft.value,cover);
  }
  if (e.target.id === 'f-rep-n' || e.target.id === 'f-date') updateRepHint();
});
document.addEventListener('keydown', e => {
  if (!sheet || e.defaultPrevented) return;
  if (e.key === 'Escape') { e.preventDefault(); closeSheetAnimated(); return; }
  if (e.key !== 'Tab') return;
  const controls = Array.from(sheetHost.querySelectorAll('button, a[href], input, textarea, select, [tabindex]'))
    .filter(el => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length);
  if (!controls.length) { e.preventDefault(); return; }
  const pos = controls.indexOf(document.activeElement);
  if (pos === -1 || (e.shiftKey ? pos === 0 : pos === controls.length - 1)) {
    e.preventDefault();
    (e.shiftKey ? controls.at(-1) : controls[0]).focus();
  }
});

// Если вкладка была открыта через полночь, пересчитываем «сегодня»; при возвращении — забираем изменения семьи
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (refreshToday()) safeRender();
  sync();
});
window.addEventListener('online', () => sync());
window.addEventListener('offline', () => setSync('offline'));
// Раз в 45 секунд: забрать изменения семьи и, если наступила полночь, пересчитать «сегодня» (не трогая открытую форму)
setInterval(() => {
  if (document.visibilityState !== 'visible') return;
  if (refreshToday()) safeRender();
  if (meta) sync();
}, 45000);
// Изменения из другой вкладки
window.addEventListener('storage', e => {
  if (e.key !== SNAPSHOT && e.key !== null) return;
  withSession(() => {
    const old = storedSession;
    if (!refreshSnapshot()) return;
    const switched = old !== storedSession;
    if (switched || meta?.setupDone) recoveryOnce = null;
    if (switched) {
      sessionUnavailable = false;
      setSync('idle');
      closeSheet();
      if (currentRoute().name!=='notice') location.hash = '#/';
      else noticeCheck=null;
      render();
      scheduleSync();
    } else {
      safeRender();
    }
  });
});

// ---------- Запуск ----------
initStorage();
watchRemoved(id=>{
  const panel=sheet;
  if(panel?.onFileRemoved && panel.active()) panel.run(()=>panel.onFileRemoved(id));
  if (pv.photos && main.querySelector('.pv-hist')) safeRender();
});
finishPurges().catch(purgeWarning);
try { localStorage.removeItem(THEME_KEY); } catch (e) { /* не страшно */ }
render();
document.getElementById('boot-tip')?.remove();
offerInstall();
if (currentRoute().name!=='notice') sync();
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('/sw.js').then(reg=>{
    if (reg.waiting) showUpdateNote('Есть обновление. Проверьте очередь перед перезапуском.');
    watchInstall(reg.installing);
    reg.addEventListener('updatefound',()=>watchInstall(reg.installing));
  }).catch(()=>showUpdateNote('Не удалось обновить файлы для работы без связи.'));
}
