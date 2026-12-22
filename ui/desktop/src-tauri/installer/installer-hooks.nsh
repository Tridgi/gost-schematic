; Хук установщика GOST Schematic CAD (Tauri NSIS).
;
; Подключается до объявления страниц NSIS, поэтому эти определения заменяют
; стандартные заголовки и тексты MUI2 для страниц Welcome и Finish.
; Штатные тексты MUI2 не помещаются в панели шириной 195u при 100% DPI и
; обрезаются (см. STATE.md, logs\96-installer-welcome.png .. logs\100-installer-finish.png).
; Держите заголовки в одну-две строки, а основной текст — не длиннее трёх строк.
;
; Файл должен быть сохранён в UTF-8 с BOM: makensis иначе не читает кириллицу.
; Идентификаторы языков заданы числами (1049 — русский, 1033 — английский):
; макросы ${LANG_RUSSIAN}/${LANG_ENGLISH} на этом этапе ещё не определены.

LangString gscadWelcomeTitle 1049 "Установка GOST Schematic CAD"
LangString gscadWelcomeText 1049 "Мастер установит GOST Schematic CAD.$\r$\n$\r$\nЗакройте другие приложения перед началом."
LangString gscadFinishTitle 1049 "Установка завершена"
LangString gscadFinishText 1049 "Установка завершена. Нажмите «Готово»."

LangString gscadWelcomeTitle 1033 "GOST Schematic CAD Setup"
LangString gscadWelcomeText 1033 "Setup will install GOST Schematic CAD.$\r$\n$\r$\nClose other applications before starting Setup."
LangString gscadFinishTitle 1033 "Setup Complete"
LangString gscadFinishText 1033 "Setup is complete. Click Finish to exit."

!define MUI_WELCOMEPAGE_TITLE "$(gscadWelcomeTitle)"
!define MUI_WELCOMEPAGE_TEXT "$(gscadWelcomeText)"
!define MUI_FINISHPAGE_TITLE "$(gscadFinishTitle)"
!define MUI_FINISHPAGE_TEXT "$(gscadFinishText)"