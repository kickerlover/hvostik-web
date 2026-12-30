// Список для сверки живёт только в открытой форме. В разбор полей передаём
// только lines, без автоматически отложенных строк и без исходного снимка.
const LABEL = /(?:^|[^\p{L}])(?:ветврач|подпись|владел[а-яё]*|хозя(?:ин|йк)[а-яё]*|клиент[а-яё]*|ф\.?\s?и\.?\s?о\.?|фамили[а-яё]*|адрес[а-яё]*|тел\.?|телефон[а-яё]*|e-?mail|(?:эл\.?\s?)?почт(?:а|ы|у|е)|паспорт[а-яё]*|снилс|(?:номер\s+)?д[оo]г[оo]в[оo]р[а-яё]*|дог\.)(?!\p{L})/iu;
// Заголовок может находиться отдельно от строки с ключом. У короткого
// кода без разделителей требуем цифру или верхний регистр, чтобы не
// скрывать произвольные слова из десяти строчных латинских букв.
const ACCESS_LABEL = /(?:ключ|код)\s+(?:восстановления|доступа|приглашения|входа|семьи|для\s+входа)|(?:^|\s)приглашение\s*[:—-]/iu;
const ACCESS_VALUE = /\b(?:[A-HJKMNP-Z2-9]{5}[-\s‑–—][A-HJKMNP-Z2-9]{5}|[A-HJKMNP-Z2-9]{20}|(?=[A-HJKMNP-Z]{0,9}\d)[A-HJKMNP-Z2-9]{10}|[A-Z0-9]{4}(?:-[A-Z0-9]{4}){3,4})\b/iu;
const ACCESS_UPPER = /\b[A-HJKMNP-Z]{10}\b/u;
const DOCTOR = /^(?:ветеринарный\s+)?врач\s*[:—-]/i;
const PHONE = /(?:\+?7|\b8)[\s(-]*\d{3}[\s)-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}/;
const NAME = /[А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+(?:вич|вна|ична|чна|ич)(?![а-яё])|[А-ЯЁ][а-яё]{2,}\s+[А-ЯЁ]\.\s?[А-ЯЁ]\.|[А-ЯЁ]\.\s?[А-ЯЁ]\.\s?[А-ЯЁ][а-яё]{2,}/;
// Фильтр и автозаполнение распознают одни и те же заголовки.
const SECTIONS = [
  ['concl', /^(заключение|диагноз|предварительный диагноз|клинический диагноз|выводы?)(?![а-яё])/i],
  ['meds', /^(назначени[яе]|рекомендаци[ия]|лечение|терапия|план лечения|лекарства)(?![а-яё])/i],
  ['why', /^(причина обращения|цель (визита|обращения|при[её]ма)|жалобы|повод обращения)(?![а-яё])/i],
  ['other', /^(анамнез|осмотр|клинический осмотр|результаты|данные осмотра|температура|вес)(?![а-яё])/i],
  ['nextline', /^(повторн|следующ|контрольн|явка)/i],
  ['stop', /^(врач|ветеринарный врач|ветврач|подпись|м\.?\s?п\.?)(?![а-яё])/i]
];

export function reportSection(line) {
  const plain = line.replace(/^[\d.)\s-]+/, '');
  for (const [key, pattern] of SECTIONS) {
    const match = pattern.exec(plain);
    if (!match) continue;
    const rest = plain.slice(match[0].length);
    // «Заключение по результатам приёма» — название документа, не раздел.
    if (key === 'nextline' || /^\s*([:.\-—]|$)/.test(rest)) {
      return { key, body: rest.replace(/^[\s:.\-—]+/, '') };
    }
  }
  return null;
}

function resumesVisit(line) {
  const section = reportSection(line);
  // В личном блоке одного начала «контрольн…» недостаточно. Так могут
  // начинаться адрес или номер договора. Нужна явная подпись визита.
  if (section?.key === 'nextline') {
    const plain = line.replace(/^[\d.)\s-]+/, '');
    return /^(?:(?:повторн|следующ|контрольн)[а-яё]*\s+(?:при[её]м|визит|осмотр|обследование|консультация|явка)|явка)(?=\s|[:.—-]|$)/i.test(plain);
  }
  if (section) return section.key !== 'stop';
  return /^(?:(?:вес|температура)\s+\d|дата(?:\s+(?:при[её]ма|осмотра|визита))?\s*[:—.-])/i.test(line);
}

export function reviewReportLines(raw,{passport=false,petName='',privateLabel=null}={}) {
  const lines = [], excluded = [];
  const normalized=s=>s.trim().replace(/\s+/g,' ').toLowerCase().replace(/ё/g,'е');
  let privateBlock = false, foreignPet=false;
  for (const original of raw.split(/\r\n?|\n/)) {
    const line = original.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    const label=/^(?:кличка(?:\s+(?:животного|питомца))?|животное|питомец|пациент)\s*[:—-]\s*(.*)$/iu.exec(line);
    if (petName && label) {
      foreignPet=normalized(petName)!==normalized(label[1]);
      excluded.push(line);
      continue;
    }
    if (foreignPet) {excluded.push(line);continue;}
    // Подпись и значение могут занимать несколько строк, в том числе
    // после «Договор N» и «Адрес проживания». До явного раздела визита
    // оставляем весь фрагмент для местной сверки.
    if (LABEL.test(line) || DOCTOR.test(line) || ACCESS_LABEL.test(line) || privateLabel?.test(line)) privateBlock = true;
    else if (privateBlock && (passport
      ? /^(?:вакцинаци[ия]|прививки|наименование вакцины|отметки о прививках|дата вакцинации)(?:\s*[:|]|$)/i.test(line)
      : resumesVisit(line))) privateBlock = false;
    if (privateBlock || ACCESS_VALUE.test(line) || ACCESS_UPPER.test(line) || line.includes('@') || PHONE.test(line) || NAME.test(line)) {
      // Не разделяем строку по предположительному концу имени или номера.
      // Если в ней есть и полезный текст, его можно перенести вручную.
      excluded.push(line);
    } else {
      lines.push(line);
    }
  }
  return { lines, excluded };
}
