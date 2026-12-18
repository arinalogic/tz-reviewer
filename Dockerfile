# Используем компактный образ Python 3.11.
FROM python:3.11-slim

# Задаём рабочую папку приложения.
WORKDIR /app

# Копируем список зависимостей отдельно для кеширования сборки.
COPY requirements.txt .

# Устанавливаем зависимости Python без кеша пакетов.
RUN pip install --no-cache-dir -r requirements.txt

# Копируем приложение, скрипты и тестовые данные.
COPY app/ ./app/

# Копируем скрипты проекта.
COPY scripts/ ./scripts/

# Копируем примеры технических заданий.
COPY tests_data/ ./tests_data/

# Открываем порт веб-сервера.
EXPOSE 8000

# Запускаем Uvicorn без режима авто-перезагрузки.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
