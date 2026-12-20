# Продолжение разработки на Windows

Рабочая ветка редактора — `improve/editor-usability`. В ней лента, шесть тем,
100 черновых УГО, шрифты OpenGOST A/B и сервер редактирования MCP Skills.
Прежний прогон дал 45 успешных сценариев Playwright, 61 тест редактора,
6 тестов MCP, 2370 тестов Python и 139 интеграционных тестов.

## Запуск редактора

Нужны Git, Python 3.12 и Node.js 22.18 или новее. Из корня репозитория в PowerShell:

```powershell
git switch improve/editor-usability
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -e ".[dev,mcp]"
python -m pip install -r ui/editor/src/model/requirements-dev.txt
Set-Location ui/editor
npm ci
npm test
npm run dev
```

Команда `npm run portable` собирает автономный HTML. Настройка MCP описана
в [инструкции сервера редактора](../../ui/editor/agent/README.md).

## Приоритеты

1. Взять оформление Ambient из ветки [r75/dot-installer-fit](https://github.com/Tridgi/gost-schematic/tree/r75/dot-installer-fit/ui/desktop/src-tauri/installer).
   Сохранить оригинальные изображения, макет и сценарий визуальной проверки.
   Синяя пробная графика сохранена в истории рабочей ветки. Для выпуска
   ориентиром служит Ambient.
2. Свести изменения редактора и установщика в отдельной ветке. Проверить
   идентификатор приложения, обновление, кириллицу в путях и сохранность проектов.
3. Разобрать зависание после «Готово» в [прогоне Windows](https://github.com/Tridgi/gost-schematic/actions/runs/47127829973).
   Собрать Windows x64 через Tauri/NSIS и проверить реальную установку, выход
   мастера, первый запуск, сохранение, обновление и удаление. Проверить внешний вид
   на 100%, 125% и 150%. Публиковать проверенный установщик после этого прогона.
4. Уточнить статус УГО по источникам и проверить обмен проектами с агентом.
   Текущий обмен с редактором идёт через ProjectV2 JSON.
