<h1 align="center">CodeMap</h1>

<p align="center">
  <b>Локальное веб-приложение для изучения Python-репозиториев на GitHub</b><br>
  Курсовой проект по фундаментальной информатике
</p>

<p align="center">
  <a href="#о-проекте">О проекте</a> · <a href="#возможности">Возможности</a> · <a href="#запуск">Запуск</a>
</p>

<p align="center">
  <img src="docs/screenshot.jpg" alt="Интерфейс CodeMap с деревом файлов, исходным кодом и картой проекта" width="100%">
</p>

## О проекте

CodeMap помогает разобраться в незнакомом Python-репозитории, когда непонятно, с какого файла начать. Вставьте ссылку на проект и задайте вопрос вроде "Где проверяются входные данные?". Ответ можно сверить с исходником по ссылкам на строки конкретного коммита. Карта объясняет назначение частей проекта, а граф показывает, какие модули импортируют друг друга.

## Возможности

- Фоновый импорт публичных репозиториев GitHub и повторное открытие сохранённых снимков.
- Просмотр кода с подсветкой и поиск по словам или по смыслу.
- Вопросы по коду с историей ответов и ссылками на строки конкретного коммита.
- ИИ-карта проекта и путеводитель с точками входа и порядком чтения.
- Граф внутренних импортов Python, построенный по синтаксическому дереву.

## Запуск

Нужны Git и Python 3.12. Для вопросов и ИИ-карты установите и запустите [Ollama](https://ollama.com/download).

**macOS**

```bash
git clone https://github.com/xxkliff/codemap.git
cd codemap
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
ollama pull qwen3:4b
CODEMAP_OLLAMA_MODEL=qwen3:4b python -m uvicorn codemap.app:app --host 127.0.0.1 --port 8000
```

**Windows (PowerShell)**

```powershell
git clone https://github.com/xxkliff/codemap.git
cd codemap
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
ollama pull qwen3:4b
$env:CODEMAP_OLLAMA_MODEL = 'qwen3:4b'
.\.venv\Scripts\python.exe -m uvicorn codemap.app:app --host 127.0.0.1 --port 8000
```

Откройте [127.0.0.1:8000](http://127.0.0.1:8000/) и вставьте ссылку на публичный Python-репозиторий. За один импорт можно загрузить до 200 файлов и 2 МБ текста.

Для поиска по смыслу настройте локальную модель Ollama через `CODEMAP_EMBEDDING_MODEL`. Установка модели и результаты проверки описаны в [оценке поиска](eval/README.md).

В проекте используются Python, FastAPI, Jinja2, React, SQLite и Ollama. Сборка React включена в репозиторий. После правок компонентов её можно обновить командами `npm ci --prefix frontend` и `npm run build --prefix frontend`.
