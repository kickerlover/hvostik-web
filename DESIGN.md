---
name: Хвостик
description: Семейный журнал здоровья собак и кошек — фото питомцев на первом плане, крупные цифры сроков
colors:
  ground: "#F3F2EC"
  card: "#FFFFFF"
  ink: "#151515"
  muted: "#55544E"
  line: "#CFCDC2"
  divider: "#ECEAE3"
  lime: "#D7F25C"
  on-lime-sub: "#33331F"
  forest: "#1F3D2F"
  on-forest: "#F3F1E7"
  forest-sub: "#BFD3C6"
  danger: "#B3261E"
  photo-fallback: "#2B2A26"
  pet-peach: "#F6B27A"
  pet-blue: "#B9CFFF"
  pet-mint: "#B7E4C7"
  pet-pink: "#F5B8D0"
  pet-yellow: "#FFE08A"
typography:
  display:
    fontFamily: "Unbounded, Golos Text, system-ui, sans-serif"
    fontSize: "clamp(24px, 4.5vw + 8px, 32px)"
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: "-0.02em"
  display-big:
    fontFamily: "Unbounded, Golos Text, system-ui, sans-serif"
    fontSize: "clamp(30px, 6vw + 10px, 42px)"
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: "-0.02em"
  number-hot:
    fontFamily: "Unbounded, Golos Text, system-ui, sans-serif"
    fontSize: "clamp(72px, 16vw + 20px, 104px)"
    fontWeight: 700
    lineHeight: 0.85
    letterSpacing: "-0.04em"
  body:
    fontFamily: "Golos Text, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.4
  small:
    fontFamily: "Golos Text, system-ui, sans-serif"
    fontSize: "12.5px"
    fontWeight: 400
    lineHeight: 1.4
rounded:
  chip: "999px"
  field: "16px"
  card: "22px"
  photo-card: "28px"
  hero: "30px"
spacing:
  gap: "10px"
  stack: "14px"
  gutter: "clamp(14px, 4.5vw, 28px)"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.card}"
    rounded: "{rounded.chip}"
    height: "48px"
  button-light:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
    rounded: "{rounded.chip}"
  button-take:
    backgroundColor: "{colors.lime}"
    textColor: "{colors.ink}"
    rounded: "{rounded.chip}"
  pet-card:
    backgroundColor: "{colors.photo-fallback}"
    textColor: "{colors.card}"
    rounded: "{rounded.photo-card}"
    padding: "16px"
  days-plaque-hot:
    backgroundColor: "{colors.lime}"
    textColor: "{colors.ink}"
    rounded: "18px"
  passport:
    backgroundColor: "{colors.forest}"
    textColor: "{colors.on-forest}"
    rounded: "26px"
    padding: "16px"
  hot-card:
    backgroundColor: "{colors.lime}"
    textColor: "{colors.ink}"
    rounded: "26px"
    padding: "18px"
---

# Design System: Хвостик

## Overview

Светлый «домашний» журнал, где питомцы главнее дел. С 1.16.0 главный образ — фотография самого питомца: на главной каждая карточка — фото во всю площадь, на экране питомца — фото-шапка. Поверх фото на тёмном затемнении снизу — кличка, одно главное дело и кнопка. Сроки показываются крупными цифрами шрифтом Unbounded. Режим — Operate: человек открывает приложение на телефоне на полминуты, видит, что пора, и нажимает «Готово». Тёмной темы нет — решение владельца.

## Colors

### Primary
- **Салатовый `lime` #D7F25C** — «пора»: плашка просроченных дней, карточка просроченного дела, главная кнопка «+», отметка приёма лекарства. Это и цвет действия, и цвет внимания.

### Secondary
- **Лесной `forest` #1F3D2F** — паспорт питомца и «идёт лечение» (зелёная подложка карточки и плашка в шапке).

### Neutral
- Фон `ground` #F3F2EC, карточки `card` #FFFFFF, текст `ink` #151515, второстепенный текст `muted` #55544E, линии `line` и `divider`.
- Цвета питомцев (персиковый, голубой, мятный, розовый, жёлтый) — только для обложки без фото: фон и крупная полупрозрачная буква клички.

### Named Rules
- **Белый текст живёт только на затемнении.** Текст поверх фото всегда лежит на градиенте к тёмному снизу и с лёгкой тенью.
- **Один знак состояния.** Просрочено — салатовая плашка дней на фото и плашка «N просрочено» в шапке питомца; без надписей капсом.

## Typography

- **Unbounded 500/700** — заголовки и все цифры сроков (дни, вес, итоги). Не ставить 400/600.
- **Golos Text 400/500/600** — весь текст. Не ставить 700 (браузер рисует поддельный жирный).

### Hierarchy
Кличка на карточке 26px Unbounded; заголовок экрана `display`; цифра просрочки `number-hot`; основной текст 15px; подписи 12.5–13px.

## Layout

Сначала телефоны. Главная — три карточки-фото, каждая высотой около трети экрана, все три помещаются над нижним меню; карточки шире основной колонки на (gutter − 10px) с каждой стороны. Экран питомца — фото-шапка во всю ширину от верхнего края (на компьютере — скруглённая карточка), под ней переключатель вкладок «Дела / История / Год / Паспорт»; видна одна вкладка, каждая примерно на один экран.

## Elevation & Depth

Плоско. Тени только у того, что парит: нижнее меню и всплывающие сообщения (`--shadow-strong`). Глубина у фото — затемнение градиентом.

## Shapes

Скругления крупные и мягкие: кнопки и плашки — капсулы, поля 16px, белые карточки 22px, фото-карточки 28px, шапка питомца 30px снизу.

## Components

### Buttons
Капсулы высотой 42–52px: чёрная (главная), белая, салатовая «Отметить приём», полупрозрачная белая `btn-veil` поверх фото («Завтра»).

### Chips
Капсулы 40px; выбранная — чёрная заливка с белым текстом. Чёрных обводок у выбранного нет — только заливка или галочка.

### Cards / Containers
- **Карточка питомца (`pcard`)** — фото на всю площадь, плашка дней в правом верхнем углу, снизу кличка, дело, подпись и кнопки.
- **Просроченное дело (`hot`)** — салатовая карточка с огромной цифрой «N дней просрочено» и кнопками «Готово / Завтра».
- **Паспорт (`passport`)** — лесная карточка со строками «название — значение».

### Navigation
Телефон: чёрная капсула внизу (Главная, +, Семья, Настройки), прячется при прокрутке вниз. Компьютер: боковое меню.

### Фото-шапка питомца (`pv-hero`)
Фото, круглые полупрозрачные кнопки «Назад» и «Изменить» сверху, кличка `display-big`, строка «порода · возраст · вес» и плашка состояния снизу.

## Do's and Don'ts

### Do:
- Показывать каждый факт один раз.
- Класть текст на фото только поверх затемнения.
- Давать питомцу без фото его цвет и крупную букву, а не пустую серую плашку.

### Don't:
- Надписи мелким капсом над заголовками.
- Тёмную тему без решения владельца.
- Чёрные обводки у выбранного.
- Дублировать один срок в плитках, списках и ленте.
