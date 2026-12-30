// Независимые от браузера правила семейного журнала. Серверный номер версии
// относится к одному объекту. Часы телефона служат только для показа времени.
const idOK = id => typeof id === 'string' && /^[a-zA-Z0-9-]{1,64}$/.test(id);
const dayOK = s => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s)
  && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
const order = (a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function validEvents(events, course = true) {
  if (!Array.isArray(events) || events.length > 2500) return false;
  const ids = new Set();
  for (const e of events) {
    if (!e || !idOK(e.id) || ids.has(e.id) || !dayOK(e.day) || !Number.isSafeInteger(e.at)
        || e.at < 0 || e.at > 8640000000000000 || typeof e.by !== 'string' || e.by.length > 30
        || Object.keys(e).some(k => !['id', 'day', 'at', 'by', 'kind', 'slot', 'refs'].includes(k))) return false;
    ids.add(e.id);
    if (!course && e.kind !== 'done') return false;
    if (e.kind === 'take') {
      if (!course || !Number.isInteger(e.slot) || e.slot < 1 || e.slot > 2500 || Object.hasOwn(e,'refs')) return false;
    } else if (['undo', 'same', 'different'].includes(e.kind)) {
      if (!Array.isArray(e.refs) || e.refs.length < (e.kind === 'undo' ? 1 : 2)
          || e.refs.length > 2500 || !e.refs.every(idOK) || Object.hasOwn(e,'slot')) return false;
    } else if (course || e.kind !== 'done' || Object.hasOwn(e,'slot') || Object.hasOwn(e,'refs')) return false;
  }
  return true;
}

// Проверяем не только форму ссылок. Отмена и сверка относятся только
// к существующим отметкам одного дня и одного приёма в расписании.
export function validEventLinks(events) {
  const actions = new Map(events.map(e => [e.id, e]));
  return events.every(e => {
    if (!e.refs) return true;
    if (new Set(e.refs).size !== e.refs.length) return false;
    return e.refs.every((id, i) => {
      const ref = actions.get(id);
      if (!ref || ref.day !== e.day || ref === e) return false;
      if (e.kind === 'undo' || i < 2) return ref.kind === 'take' && ref.slot === actions.get(e.refs[0])?.slot;
      return ref.kind === 'same' || ref.kind === 'different';
    });
  });
}

// Разные идентификаторы могут означать как два взвешивания, так и
// двойной ручной ввод. Совпадение — повод спросить, но не удалять запись.
export function manualPair(rows) { return manualPairs(rows).next().value || null; }
export function* manualPairs(rows) {
  const match = new Map();
  for (const row of rows) {
    if ((row.ext?.care && (row.type!=='expense'||row.ext.care.voided)) || row.type==='observation' || !row.entryTag || row.sourceId || (row.type !== 'course' && row.events?.length)) continue;
    const key = JSON.stringify([row.pet, row.date, row.type, row.title, row.kg, row.note || '',
      row.months || 0, row.repDays || 0, row.season || '', row.cost || 0, row.concl || '',
      row.meds || '', row.nextDate || '', row.snooze || '', row.perDay, row.days, row.stopped || '',row.ext?.slots,row.ext?.time,row.ext?.zone,row.ext?.planned,row.ext?.clinic,row.ext?.knownCost,row.ext?.booking,row.ext?.care?.category,row.ext?.care?.linked]);
    if (!match.has(key)) match.set(key,[]);
    const prior = match.get(key);
    for (const other of prior) {
      if (row.entryTag === other.entryTag) continue;
      const [first, second] = row.id < other.id ? [row,other] : [other,row];
      if (!second.separateFrom?.includes(first.id)) {yield { first, second };break;}
    }
    prior.push(row);
  }
  return null;
}

// Два телефона с одной старой копией создают ОДНИ И ТЕ ЖЕ исходные отметки.
// При отмене они остаются в истории. Одинаковое время не означает один приём.
export function actionsFor(record) {
  if (record.events) return record.events;
  if (record.type !== 'course') return [];
  const events = [];
  for (const [day, count] of Object.entries(record.marks || {})) {
    for (let slot = 1; slot <= count; slot++) {
      events.push({ id: 'old-' + day + '-' + slot, day, at: 0, by: '', kind: 'take', slot });
    }
  }
  return events;
}

// В v1 сохранялось только количество приёмов за день. Большее число
// нельзя автоматически предпочесть меньшему: на телефоне была возможна
// отмена. Если у новой стороны уже есть события, сравниваем только общую
// старую часть истории. Новые отметки сверяются по обычным правилам.
export function legacyDifferences(legacy, remote) {
  const saved = legacy.marks, other = {};
  if (remote.events) {
    for (const e of remote.events) {
      if (e.kind === 'take' && e.id === 'old-' + e.day + '-' + e.slot) {
        other[e.day] = Math.max(other[e.day] || 0, e.slot);
      }
    }
  } else Object.assign(other, remote.marks);
  const differences = [];
  for (const day of new Set([...Object.keys(saved), ...Object.keys(other)])) {
    const local = saved[day] || 0, family = other[day] || 0;
    if (local === family || (!family && remote.events) || (!local && !legacy.changed)) continue;
    differences.push({ day, local, family });
  }
  return differences;
}

// Отмены остаются явными событиями. Даже запоздавшая копия с большим
// старым счётчиком не вернёт убранные отметки. Новые события сохраняются.
export function resolveLegacyCounts(mine, remote, decisions, by, makeId, at = Date.now()) {
  const events = uniqueActions(actionsFor(mine), actionsFor(remote));
  if (!events) return null;
  const undone = new Set(events.filter(e => e.kind === 'undo').flatMap(e => e.refs));
  for (const e of events.slice()) {
    if (e.kind !== 'take' || !Object.hasOwn(decisions, e.day) || e.slot <= decisions[e.day]
        || undone.has(e.id) || e.id !== 'old-' + e.day + '-' + e.slot) continue;
    events.push({ id: makeId(), day: e.day, at, by, kind: 'undo', refs: [e.id] });
  }
  if (!validEvents(events)) return null;
  const value = { ...mine, events: events.sort(order) };
  value.marks = courseState(value).marks;
  return value;
}

function uniqueActions(left, right) {
  const events = new Map();
  for (const e of [...left, ...right]) {
    const old = events.get(e.id);
    if (old && !equivalent(old, e)) return null;
    events.set(e.id, e);
  }
  return [...events.values()].sort(order);
}

// Два отдельно заведённых курса объединяются только по решению семьи.
// Ссылки отмен и авторы обеих историй остаются, совпадения решаются отдельно.
export function joinCourseHistory(first, second) {
  const events = uniqueActions(actionsFor(first), actionsFor(second));
  if (!events || !validEvents(events)) return null;
  const joined = { ...first, events };
  joined.marks = courseState(joined).marks;
  return joined;
}

// Отмена ссылается только на известные участнику отметки. Она не погашает
// чужой, ещё не полученный приём. Решение о совпадении относится к паре.
// При встречных решениях просим ещё одну сверку, не выбирая по часам.
export function dayState(events) {
  const undone = new Set(), superseded = new Set();
  const choices = events.filter(e => e.kind === 'same' || e.kind === 'different');
  for (const e of events) {
    if (e.kind === 'undo') for (const id of e.refs) undone.add(id);
  }
  for (const c of choices) for (const id of c.refs.slice(2)) superseded.add(id);
  const takes = events.filter(e => e.kind === 'take' && !undone.has(e.id)).sort(order);
  const pair = (a, b) => a < b ? a + ':' + b : b + ':' + a;
  const decisions = new Map();
  for (const e of choices) {
    if (superseded.has(e.id)) continue;
    const k = pair(e.refs[0], e.refs[1]);
    if (!decisions.has(k)) decisions.set(k, []);
    decisions.get(k).push(e);
  }
  const slots = new Map();
  for (const e of takes) {
    if (!slots.has(e.slot)) slots.set(e.slot, []);
    slots.get(e.slot).push(e);
  }
  const groups = [];
  let review = null;
  let count = 0;
  for (const entries of slots.values()) {
    const roots = new Map(entries.map(e => [e.id, e.id]));
    function root(id) {
      while (roots.get(id) !== id) id = roots.get(id);
      return id;
    }
    for (const ds of decisions.values()) {
      const [a, b] = ds[0].refs;
      if (roots.has(a) && roots.has(b) && ds.every(d => d.kind === 'same')) roots.set(root(b), root(a));
    }
    const grouped = new Map();
    for (const e of entries) {
      const r = root(e.id);
      if (!grouped.has(r)) grouped.set(r, []);
      grouped.get(r).push(e);
    }
    const parts = [...grouped.values()];
    groups.push(...parts);
    let unresolved = false;
    for (let i = 0; i < parts.length && !unresolved; i++) {
      for (let j = i + 1; j < parts.length; j++) {
        const ds = [];
        for (const a of parts[i]) for (const b of parts[j]) ds.push(...(decisions.get(pair(a.id, b.id)) || []));
        if (ds.length && ds.every(d => d.kind === 'different')) continue;
        const a = parts[i][0], b = parts[j][0];
        review ||= { day: a.day, a, b, refs: [a.id, b.id, ...ds.map(x => x.id)] };
        unresolved = true;
        break;
      }
    }
    // До решения показываем только бесспорную часть, на экране — просьбу сверить.
    count += unresolved ? 1 : parts.length;
  }
  groups.sort((a, b) => a[0].slot - b[0].slot || order(a[0], b[0]));
  return { groups, count, review };
}

export function courseState(record) {
  const days = new Map(), marks = {}, reviews = [];
  for (const e of actionsFor(record)) {
    if (!days.has(e.day)) days.set(e.day, []);
    days.get(e.day).push(e);
  }
  for (const [day, events] of days) {
    const s = dayState(events);
    if (s.count) marks[day] = s.count;
    if (s.review) reviews.push(s.review);
  }
  return { marks, reviews };
}

export function courseAction(record, kind, day, by, id, at = Date.now(), review) {
  const events = actionsFor(record);
  const state = dayState(events.filter(e => e.day === day));
  const next = { id, day, at, by, kind };
  if (kind === 'take') {
    if (state.review || state.count >= record.perDay || record.stopped) return false;
    next.slot = (state.groups.at(-1)?.[0].slot || 0) + 1;
  } else if (kind === 'undo') {
    if (state.review || !state.count) return false;
    next.refs = state.groups.at(-1).map(e => e.id);
  } else {
    if (!['same', 'different'].includes(kind) || !state.review
        || !review || !equivalent(review.refs, state.review.refs)) return false;
    next.refs = state.review.refs;
  }
  if (events.some(e => e.id === id)) return false;
  record.events = [...events, next].sort(order);
  record.marks = courseState(record).marks;
  return true;
}

// Сравнение без зависимости от порядка свойств в JSON. Время объекта
// исключаем лишь на верхнем уровне, время отметок — часть истории.
export function equivalent(a, b, ignoreTs = false) {
  if (a === b) return true;
  if (a == null || b == null || typeof a !== 'object' || typeof b !== 'object'
      || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (ignoreTs && k === 'ts') continue;
    if (!equivalent(a[k], b[k])) return false;
  }
  return true;
}

// Трёхстороннее сравнение. Для несовместимых правок или удаления нужна
// явная сверка. Поля разных вкладов (например, фото и кличка) объединяем.
export function reconcile(base, mine, remote) {
  if (equivalent(mine, remote, true)) return { value: remote };
  if (base !== undefined) {
    if (equivalent(base, mine, true)) return { value: remote };
    if (equivalent(base, remote, true)) return { value: mine };
  }
  if (!mine || !remote) return { conflict: true };
  const course = mine.type === 'course' && remote.type === 'course';
  const completion = mine.sourceId && mine.sourceId === remote.sourceId && mine.date === remote.date;
  const merged = { ...remote };
  const conflicts = [];
  for (const key of new Set([...Object.keys(mine), ...Object.keys(remote)])) {
    if (key === 'ts' || (course && ['events','marks'].includes(key))
        || (completion && ['events','by','created'].includes(key))) continue;
    if (equivalent(mine[key], remote[key])) continue;
    if (base && equivalent(mine[key], base[key])) continue;
    if (base && equivalent(remote[key], base[key])) merged[key] = mine[key];
    else conflicts.push(key);
  }
  if (course || completion) {
    const events = uniqueActions(actionsFor(mine), actionsFor(remote));
    if (!events) return { conflict: true };
    merged.events = events;
    if (course) merged.marks = courseState(merged).marks;
    else if (events.length) {
      merged.by = events[0].by;
      merged.created = events[0].at;
    }
  }
  if (conflicts.length) return { conflict: true, fields: conflicts, merged };
  return { value: merged };
}

// Два подтверждения одного и того же срока должны попасть под один ключ.
// Содержимое исходной записи и её заголовок меняться могут, идентификатор — нет.
export async function completionId(sourceId) {
  const bytes = new TextEncoder().encode('hvostik:done:' + sourceId);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return 'done-' + Array.from(digest.subarray(0, 20), n => n.toString(16).padStart(2, '0')).join('');
}


// Идентификатор планового приёма задают курс, день и позиция, а не время нажатия.
export function slotAction(record, kind, day, slot, by, id, at=Date.now()) {
  if (!['take','undo'].includes(kind) || record.stopped || !record.ext?.slots?.some(s=>s.day===day && s.position===slot)) return false;
  const events=actionsFor(record), info=dayState(events.filter(e=>e.day===day));
  const group=info.groups.find(g=>g[0].slot===slot);
  if (info.review || !!group!==(kind==='undo') || events.some(e=>e.id===id) || (kind==='take' && info.count>=record.perDay)) return false;
  const event={id,day,kind,by,at,...(kind==='take'?{slot}:{refs:group.map(e=>e.id)})};
  record.events=[...events,event].sort(order);
  record.marks=courseState(record).marks;
  return true;
}
