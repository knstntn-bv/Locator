# Eventr — proof of concept

Веб-приложение для поиска событий на карте и управления ими через админку.
Стек: TypeScript + Vite, MapLibre GL JS + OpenFreeMap, Supabase PostgreSQL,
Auth, Storage и Edge Functions. Геокодирование — Geoapify.

## Развёртывание

1. Создать проект Supabase. Для новой БД выполнить `supabase/schema.sql`
   в SQL Editor. Для существующей БД применять только ещё не применённые
   миграции по порядку. Не запускать schema.sql поверх существующей структуры
   и не смешивать его с историей миграций. Текущая схема — по миграцию **027**.
   Предпосылки, заполнение данных и учёт истории: [База данных](docs/database.md).
2. В Supabase Auth включить Email/Password и регистрацию, настроить Site URL
   и Redirect URLs для локального и опубликованного приложения. Создать аккаунт
   через форму регистрации и назначить первого администратора:
   [Авторизация и профили](docs/auth-profiles.md#первый-администратор).
3. Развернуть `cleanup-event-images` через Dashboard → Edge Functions →
   Deploy a new function → Via Editor: имя `cleanup-event-images`, содержимое
   `supabase/functions/cleanup-event-images/index.ts`. Нажать Deploy function.
   Таймер и дополнительные секреты не нужны. Подробнее:
   [Storage и очистка](docs/integrations.md#изображения-supabase-storage).
4. Скопировать `.env.example` в `.env.local` и заполнить:

   ```dotenv
   VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY
   VITE_GEOAPIFY_API_KEY=YOUR_GEOAPIFY_API_KEY
   ```

   Geoapify необязателен: без ключа остаются ручной ввод и выбор координат
   на карте. Все VITE-переменные публичны; secret/service_role в них не помещать.
   Ключ Geoapify ограничить разрешёнными сайтами в кабинете сервиса.

## Локальный запуск

Нужен Node.js 24 LTS. В папке проекта:

```sh
npm ci
npm run dev
```

Открыть URL из вывода Vite; админка — `admin.html` по тому же адресу.
Порт может отличаться от 5173. После изменения `.env.local` перезапустить Vite.
В PowerShell при блокировке `npm.ps1` использовать `npm.cmd`.

```sh
npm test
npm run build
npm run preview
```

Без настроенного Supabase подложка карты работает, но события не загружаются.
Необязательные тестовые данные и их предпосылки: [База данных](docs/database.md#тестовые-данные).

## GitHub Pages

1. В Settings → Secrets and variables → Actions → Variables задать
   `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` и, при необходимости,
   `VITE_GEOAPIFY_API_KEY`.
2. В Settings → Pages → Build and deployment → Source выбрать GitHub Actions.
3. Отправить изменения в `main` или вручную запустить `.github/workflows/deploy.yml`.
   Если основная ветка другая, изменить workflow.
4. Добавить опубликованный URL в настройки Supabase Auth и ограничения Geoapify.

Workflow проверяет тесты, собирает и публикует только фронтенд. Миграции БД
и Edge Function разворачиваются отдельно. После изменения переменных нужна
новая сборка. Относительный base поддерживает публикацию в подпапке.

Документация проекта: [оглавление](docs/README.md).

## Поиск и подготовка событий

Все материалы поиска, источники, находки и JSON для загрузки собраны в [events-search/](events-search/README.md). Правила работы — [events-search/RULES.md](events-search/RULES.md).

При регистрации приложение передаёт `emailRedirectTo`: текущий origin, путь и query-параметры страницы, без fragment (`#...`), который может содержать данные авторизации. Поэтому ссылка возвращает на страницу регистрации с тем же портом локально и с сохранением подпапки на опубликованном сайте. В Supabase → Authentication → URL Configuration → Redirect URLs нужно разрешить соответствующие адреса (например, `http://localhost:5173/**` для разработки и адреса страниц опубликованного приложения). Если адрес не разрешён, Supabase может использовать Site URL вместо него. После изменения настроек запросить новое письмо.
