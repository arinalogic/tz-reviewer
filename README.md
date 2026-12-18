# TZ Reviewer

TZ Reviewer — приложение для проверки технических заданий.
Оно предоставляет веб-панель и HTTP API на FastAPI, хранит документы и отчёты в SQLite.
Для анализа используется совместимая с OpenAI API языковая модель, настроенная через переменные окружения.

**Цепочка:** веб-панель → API → SQLite → языковая модель (строгий JSON) → контроль качества → аудит.

## Быстрый запуск с Docker

1. Скопируйте `.env.example` в `.env` и укажите ключ API модели.
2. Из корня проекта выполните `docker compose up --build`.
3. Откройте веб-панель: <http://localhost:8000>, документацию API: <http://localhost:8000/docs>.

Compose сохраняет базу в `./data` на компьютере. Каталог для файла базы создаётся приложением автоматически.

### Запуск тестовых скриптов внутри Docker

Python на компьютере не нужен: скрипты используют только встроенные модули. Пока контейнер запущен, откройте второй терминал в папке проекта и выполняйте по одной строке:

```bash
docker compose exec app python scripts/load_specs.py
docker compose exec app python scripts/run_reviews.py
```

`exec` запускает команду внутри уже работающего контейнера `app`. Скрипты обращаются к `http://127.0.0.1:8000` внутри контейнера, где работает сервер. Они рассчитаны на пустую базу, так что для точного воспроизведения начните с чистой папки `data/`.

### Остановка и сброс

- Остановить: `Ctrl+C` в терминале с логами или `docker compose down` в другом терминале. База в `data/` сохраняется.
- Начать с пустой базы: остановите контейнер и удалите файл `data/tz_reviewer.db`.

## Локальный запуск без Docker

Из корня проекта создайте и активируйте виртуальное окружение, затем установите зависимости:

```bash
python -m venv .venv
# Linux/macOS:
source .venv/bin/activate
# Windows PowerShell:
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

Создайте `.env` по образцу `.env.example`, заполните ключ и запустите приложение:

```bash
python -m uvicorn app.main:app --reload
```

Панель доступна на <http://localhost:8000>, Swagger UI — на <http://localhost:8000/docs>.

## Переменные окружения

| Имя | Значение | Пример |
|---|---|---|
| `OPENAI_API_KEY` | Ключ API провайдера модели | `your_api_key_here` |
| `OPENAI_BASE_URL` | Базовый URL API; для прокси используйте URL из его документации | `https://api.openai.com/v1` |
| `OPENAI_MODEL` | Имя модели, доступной у провайдера | `gpt-6-luna` |
| `DB_PATH` | Путь к файлу SQLite; по умолчанию `data/tz_reviewer.db` | `data/tz_reviewer.db` |
| `BASE_URL` | Адрес сервера для `scripts/load_specs.py`; по умолчанию `http://127.0.0.1:8000` | `http://127.0.0.1:8000` |

`scripts/run_reviews.py` использует фиксированный адрес `http://127.0.0.1:8000`; он не читает `BASE_URL`.

## API

| Метод | Путь | Назначение | Возможные ошибки |
|---|---|---|---|
| `POST` | `/documents` | Создать документ; в ответе возвращается `document_id` | `422` — некорректный или пустой ввод |
| `POST` | `/documents/{id}/review` | Проверить сохранённый документ и записать отчёт | `404` — документ не найден; `502` — ошибка запроса к модели |
| `POST` | `/ai/review` | Проверить переданный текст без сохранения отчёта как проверки документа | `422` — некорректный или пустой ввод; `502` — ошибка запроса к модели |
| `GET` | `/documents` | Список документов | — |
| `GET` | `/reviews` | Список проверок | — |
| `GET` | `/reviews/{id}` | Подробности проверки | `404` — проверка не найдена |
| `GET` | `/reviews/{id}/export?format=json\|csv` | Скачать отчёт в JSON или CSV | `404` — проверка не найдена; `422` — неподдерживаемый формат |
| `GET` | `/audit_runs` | Последние записи аудита | `422` — неверный параметр `limit` |

Ошибки `422` также могут означать, что тело запроса не прошло проверку FastAPI/Pydantic.

## Примеры запросов

Примеры используют английский текст. Укажите `document_id` и `review_id` из ответов API. Текст в примере длиннее минимального порога проверки качества.

### Bash

```bash
curl -X POST http://localhost:8000/documents \
  -H 'Content-Type: application/json' \
  -d '{"title":"Example service","text":"Build a web service for tracking household tasks. Users can create a task with a title and due date, mark it complete, and view open tasks in a list. The service should preserve task data between visits and show a clear message when a task is saved."}'

# Подставьте document_id из ответа предыдущего запроса.
curl -X POST http://localhost:8000/documents/1/review

curl -X POST http://localhost:8000/ai/review \
  -H 'Content-Type: application/json' \
  -d '{"text":"Build a web service for tracking household tasks. Users can create a task with a title and due date, mark it complete, and view open tasks in a list. The service should preserve task data between visits and show a clear message when a task is saved."}'

# Подставьте review_id из ответа проверки документа.
curl -o review.csv 'http://localhost:8000/reviews/1/export?format=csv'
```

### PowerShell

Windows PowerShell 5.1 теряет двойные кавычки внутри JSON, когда передаёт строку в `curl.exe`, и сервер отвечает ошибкой `422 json_invalid`. Поэтому JSON сначала записывается в файл (одинарные кавычки передают текст как есть), а `curl.exe` отправляет этот файл. Файлы `doc.json` и `ai.json` создаются в текущей папке, после проверки их можно удалить.

Используйте именно `curl.exe`: в Windows PowerShell имя `curl` может быть псевдонимом другой команды. Примеры написаны на английском; для текста на русском удобнее Swagger UI (`/docs`) или веб-панель.

```powershell
Set-Content -Path doc.json -Encoding ascii -Value '{"title":"Example service","text":"Build a web service for tracking household tasks. Users can create a task with a title and due date, mark it complete, and view open tasks in a list. The service should preserve task data between visits and show a clear message when a task is saved."}'
curl.exe -X POST "http://localhost:8000/documents" -H "Content-Type: application/json" --data-binary "@doc.json"

# Подставьте document_id из ответа предыдущего запроса.
curl.exe -X POST "http://localhost:8000/documents/1/review"

Set-Content -Path ai.json -Encoding ascii -Value '{"text":"Build a web service for tracking household tasks. Users can create a task with a title and due date, mark it complete, and view open tasks in a list. The service should preserve task data between visits and show a clear message when a task is saved."}'
curl.exe -X POST "http://localhost:8000/ai/review" -H "Content-Type: application/json" --data-binary "@ai.json"

# Подставьте review_id из ответа проверки документа.
curl.exe -o review.csv "http://localhost:8000/reviews/1/export?format=csv"
```

## База данных и аудит

По умолчанию база находится в `data/tz_reviewer.db`. Приложение создаёт родительский каталог и таблицы при запуске. В Docker каталог `data/` подключён как постоянный том.

Просматривайте документы и проверки в веб-панели, записи аудита — во вкладке **«Аудит»**. Аудит также доступен через `GET /audit_runs` и Swagger UI (`/docs`).

## Повторная проверка тестовых документов

Файл [`tests_data/README.md`](tests_data/README.md) описывает все 10 примеров. Чтобы получить номера документов, соответствующие номерам строк, загрузите примеры в пустую базу командой `python scripts/load_specs.py`. Скрипт отправляет все строки `specs.jsonl` на `POST /documents`; адрес берётся из `BASE_URL` или по умолчанию равен `http://127.0.0.1:8000`.

Затем запустите `python scripts/run_reviews.py`. Скрипт не принимает аргументы для выбора тестов: он проверяет документы с ID **1–10** по фиксированному адресу `http://127.0.0.1:8000`, получает сохранённые отчёты и выводит сводку. В пустой базе тесты 7 и 8 должны получить причину `TOO_VAGUE_INPUT`, тесты 9 и 10 — `CONTRADICTORY_INPUT`. При повторном запуске на уже заполненной базе эти ID могут указывать не на тестовые документы.

## Тестовые данные и ограничения

В [`tests_data/README.md`](tests_data/README.md) приведены состав, ожидаемые результаты и сведения о прогонах набора `specs.jsonl`.

Результат зависит от ответа модели: количество рисков, вопросов и критериев, а иногда и уровень confidence может отличаться между запусками на 1–2. В отчётах для противоречивого текста критерии приёмки могут повторять сами противоречия.

Секреты храните только в локальном `.env`: этот файл исключён из Docker-контекста и не должен попадать в систему контроля версий. Не публикуйте его и не добавляйте реальные ключи в `.env.example`.
