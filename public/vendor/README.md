# Локальные библиотеки и шрифты

Просмотр страниц использует PDF.js из pdfjs-dist 5.4.530, файлы legacy/build/pdf.min.mjs и legacy/build/pdf.worker.min.mjs под расширением .js. Условия в [Apache License 2.0](pdfjs/LICENSE).

Заголовки и числа интерфейса используют Unbounded Medium и Bold из @expo-google-fonts/unbounded 0.4.1. Исходные TTF сохранены без изменений вместе с [лицензией шрифта](unbounded/LICENSE_FONT) и [лицензией пакета](unbounded/LICENSE).

Для обычного текста и PDF используются Golos Text Regular, Medium и SemiBold из @expo-google-fonts/golos-text 0.4.2, исходные TTF без изменений. Условия в [лицензии шрифта](golos/LICENSE_FONT) и [лицензии пакета](golos/LICENSE).

Файлы взяты из локального кеша npm. При замене версий повторить проверки разбора повреждённых документов, кириллицы и открытия без сети. Обновить номер кеша оболочки.
