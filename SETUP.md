# FinanceApp — Инструкция по развёртыванию

Персональное финансовое приложение с мульти-бюджетами, синхронизацией банков через Open Banking, автокатегоризацией и Telegram-ботом.

**Стек**: Next.js 14, Drizzle ORM, Neon PostgreSQL, NextAuth.js, Tailwind CSS.

---

## 1. Подготовка

### Что понадобится

- **Node.js 20+** (рекомендуется 22)
- **VPS** (любой, рекомендуется DigitalOcean / Hetzner, 2GB+ RAM)
- **Neon PostgreSQL** — бесплатная база данных на [neon.com](https://neon.com)
- **Домен** с SSL (Let's Encrypt через Nginx)
- **(Опционально)** [Enable Banking](https://enablebanking.com) аккаунт — для синхронизации банков (Revolut, Wise, Caixa и др.)
- **(Опционально)** Telegram бот через @BotFather — для уведомлений о новых транзакциях

### Клонирование репозитория

```bash
git clone <repository-url> FinanceApp
cd FinanceApp
npm install
```

---

## 2. База данных (Neon)

### Создание базы

1. Зарегистрируйся на [neon.com](https://neon.com)
2. Создай новый проект (регион — ближе к VPS)
3. Скопируй **connection string** — он будет `DATABASE_URL`

### Инициализация схемы

```bash
# Создай .env из шаблона
cp .env.example .env

# Вставь свой DATABASE_URL в .env
# DATABASE_URL=postgresql://user:password@ep-xxx.region.aws.neon.tech/neondb?sslmode=require

# Пуш схемы в базу
npx drizzle-kit push
```

Это создаст все таблицы: users, budgets, accounts, transactions, categories, sync_connections и другие.

### Начальные данные (seed)

Seed-скрипт (`scripts/seed.ts`) создаёт тестовых пользователей и аккаунты автора. **Для своего проекта лучше написать свой seed** или создать данные через UI.

Минимально нужно:
1. **Пользователь** (admin)
2. **Бюджет** с привязкой к пользователю
3. **Системные категории** для каждого бюджета

Вот SQL для создания минимального набора вручную:

```sql
-- 1. Создать пользователя (пароль: changeme123, bcrypt hash)
INSERT INTO users (id, name, email, password_hash, role)
VALUES (
  gen_random_uuid(),
  'Имя Фамилия',
  'your@email.com',
  '$2a$10$6KzDMO0YCjRPjMxlGLJ5.OQd5hoIj7PMIwVlE5MCkEJuTOfNyMLRu',  -- changeme123
  'admin'
);

-- 2. Создать бюджет
INSERT INTO budgets (id, name, default_currency)
VALUES (gen_random_uuid(), 'Мой бюджет', 'EUR');

-- 3. Привязать пользователя к бюджету
INSERT INTO budget_users (id, budget_id, user_id, role)
SELECT gen_random_uuid(), b.id, u.id, 'owner'
FROM budgets b, users u
WHERE b.name = 'Мой бюджет' AND u.email = 'your@email.com';

-- 4. Создать системные категории (обязательно для каждого бюджета!)
DO $$
DECLARE
  bid TEXT;
  gid TEXT;
BEGIN
  SELECT id INTO bid FROM budgets WHERE name = 'Мой бюджет';
  INSERT INTO category_groups (id, budget_id, name, type, sort_order)
  VALUES (gen_random_uuid(), bid, 'System', 'income', 999)
  RETURNING id INTO gid;

  INSERT INTO categories (id, group_id, budget_id, name, type, is_system, sort_order) VALUES
    (gen_random_uuid(), gid, bid, 'Starting Balance', 'income', true, 0),
    (gen_random_uuid(), gid, bid, 'Transfer Fee', 'expense', true, 1),
    (gen_random_uuid(), gid, bid, 'Currency Adjustment', 'income', true, 2);
END $$;

-- 5. Создать группы счетов
DO $$
DECLARE
  bid TEXT;
BEGIN
  SELECT id INTO bid FROM budgets WHERE name = 'Мой бюджет';
  INSERT INTO account_groups (id, budget_id, name, type, sort_order) VALUES
    (gen_random_uuid(), bid, 'Banks', 'banks', 0),
    (gen_random_uuid(), bid, 'Cash', 'cash', 1),
    (gen_random_uuid(), bid, 'Crypto', 'crypto', 2),
    (gen_random_uuid(), bid, 'Loans', 'loans', 3);
END $$;
```

**Категории расходов/доходов и счета** создаются через UI приложения. По умолчанию они пустые — настраиваются под себя.

---

## 3. Переменные окружения (.env)

### Обязательные

```bash
# База данных (Neon)
DATABASE_URL=postgresql://user:password@host/dbname?sslmode=require

# URL приложения
NEXTAUTH_URL=https://finance.yourdomain.com   # для прода
# NEXTAUTH_URL=http://localhost:3000           # для локальной разработки

# Секреты (сгенерировать: openssl rand -base64 32)
NEXTAUTH_SECRET=ваш-случайный-секрет
CRON_SECRET=ваш-другой-секрет
```

### Опциональные (синхронизация банков)

Добавляй только те провайдеры, которые используешь. Вот основные группы:

**Европейские банки** (Revolut, Wise, Caixa, Bunq и др.) — через [Enable Banking](https://enablebanking.com) (Open Banking / PSD2). Один провайдер для всех европейских банков, только чтение транзакций:

```bash
ENABLEBANKING_APP_ID=ваш-app-id
ENABLEBANKING_PRIVATE_KEY_PATH=/path/to/enablebanking-private.pem
```

**Российские банки** (Т-Банк, Сбер, Альфа и др.) — через [Zenmoney](https://zenmoney.ru) API. Zenmoney агрегирует данные из российских банков. Токен получается через [zerro.app](https://zerro.app) (OAuth):

```bash
ZENMONEY_TOKEN=ваш-zenmoney-токен
```

**Т-Банк Бизнес** — прямое API для юрлиц (отдельно от Zenmoney):

```bash
TBANK_TOKEN=ваш-токен-из-тбанк-бизнес
```

**US бизнес-банки** — Mercury:

```bash
MERCURY_LLC_API_KEY=ваш-ключ
```

**Крипто-кошельки** — Zerion (EVM DeFi), Tron (TRC-20), Gnosis Pay:

```bash
ZERION_API_KEY=ваш-ключ
TRON_API_KEY=ваш-ключ
GNOSISPAY_PRIVATE_KEY=0x-ваш-ключ
```

**Другие** — Airwallex, Aspire, YNAB. Подробности в `.env.example`.

### Опциональные (Telegram бот)

```bash
TELEGRAM_BOT_TOKEN=токен-от-botfather
TELEGRAM_CHAT_ID=ваш-chat-id
BUDGET_NAME=Мой бюджет
OPENAI_API_KEY=sk-...   # для LLM-матчинга категорий
```

---

## 4. Локальная разработка

```bash
npm run dev
# Открыть http://localhost:3000
# Логин: your@email.com / changeme123
```

---

## 5. Деплой на VPS

### Подготовка VPS

```bash
# На VPS:
sudo apt update && sudo apt install -y nodejs npm nginx certbot python3-certbot-nginx

# Создать пользователя (не root)
sudo adduser financeapp
sudo mkdir -p /home/financeapp/FinanceApp
sudo chown -R financeapp:financeapp /home/financeapp
```

### Настройка Nginx

```nginx
# /etc/nginx/sites-available/finance
server {
    server_name finance.yourdomain.com;

    location / {
        proxy_pass http://127.0.0.1:3100;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_cache_bypass $http_upgrade;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/finance /etc/nginx/sites-enabled/
sudo certbot --nginx -d finance.yourdomain.com
sudo nginx -t && sudo systemctl reload nginx
```

### Systemd сервис

```ini
# /etc/systemd/system/financeapp.service
[Unit]
Description=FinanceApp Next.js
After=network.target

[Service]
Type=simple
User=financeapp
WorkingDirectory=/home/financeapp/FinanceApp
ExecStart=/usr/bin/node .next/standalone/server.js
Restart=on-failure
RestartSec=5
Environment=NODE_ENV=production
Environment=PORT=3100
EnvironmentFile=/home/financeapp/FinanceApp/.env

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable financeapp
```

### Деплой скрипт

Отредактируй `deploy.sh` — замени SSH-алиасы и пути на свои:

```bash
VPS_USER="your-ssh-user"  # SSH алиас для обычного пользователя
VPS_ROOT="your-ssh-root"  # SSH алиас для root (для systemctl)
APP_DIR="/home/financeapp/FinanceApp"
```

Потом:

```bash
bash deploy.sh
```

**Важно**: после `npm run build` статические файлы копируются автоматически. Без этого CSS/JS вернут 404.

### .env на VPS

Создай `/home/financeapp/FinanceApp/.env` с продовыми значениями. Ключи Enable Banking храни **вне** директории деплоя (чтобы rsync не затирал):

```bash
# Положи ключ Enable Banking отдельно
cp enablebanking-private.pem /home/financeapp/enablebanking-private.pem
chmod 600 /home/financeapp/enablebanking-private.pem

# В .env:
ENABLEBANKING_PRIVATE_KEY_PATH=/home/financeapp/enablebanking-private.pem
```

---

## 6. Синхронизация банков (Enable Banking)

Enable Banking — это Open Banking агрегатор, работающий по PSD2. Поддерживает 3000+ европейских банков: Revolut, Wise, Caixa, Bunq и др.

**Доступ только для чтения** (только баланс и транзакции, не может делать переводы).

### Настройка

1. Зарегистрируйся на [enablebanking.com](https://enablebanking.com)
2. Сгенерируй RSA-ключи:
   ```bash
   openssl req -x509 -newkey rsa:4096 -keyout private.pem -out public.crt -days 365 -nodes -subj "/CN=FinanceApp"
   ```
3. Создай приложение в Control Panel (или через API):
   - Environment: PRODUCTION
   - Certificate: содержимое `public.crt`
   - Redirect URL: `https://finance.yourdomain.com/api/sync/enablebanking/callback`
   - Privacy URL и Terms URL: любые страницы на твоём домене
4. В **Linked accounts** привяжи свои банковские счета (это ограничение для restricted apps)
5. Добавь `ENABLEBANKING_APP_ID` и `ENABLEBANKING_PRIVATE_KEY_PATH` в `.env`

### Подключение счёта

1. В приложении: **Sync** → **Add Connection**
2. Provider: **Enable Banking**, выбери аккаунт, страну и банк
3. **Save**, затем **Connect Bank** — редирект в банк для подтверждения
4. После подтверждения — нажми **Sync** для первой синхронизации

Consent живёт до 90 дней, потом нужно повторить Connect Bank.

---

## 7. Cron-задачи

Для автоматической синхронизации настрой периодический вызов:

```bash
# Синхронизация всех аккаунтов (раз в день или каждые 4-6 часов)
curl -s -X POST http://127.0.0.1:3100/api/cron/sync-all \
  -H "Authorization: Bearer $CRON_SECRET"

# Обновление курсов валют (раз в месяц, 1-го числа)
curl -s -X POST http://127.0.0.1:3100/api/cron/monthly-fx \
  -H "Authorization: Bearer $CRON_SECRET"
```

Можно настроить через crontab, systemd timer, или внешний cron-сервис.

---

## 8. Telegram бот (опционально)

Бот отправляет уведомления о новых нераспознанных транзакциях и позволяет категоризовать их ответом в чат.

### Настройка

1. Создай бота через @BotFather, получи токен
2. Узнай свой chat_id (напиши боту, потом `https://api.telegram.org/bot<TOKEN>/getUpdates`)
3. Добавь переменные в `.env`
4. Собери и запусти:
   ```bash
   cd telegram-bot
   npm install
   npm run build
   ```
5. Создай systemd сервис (аналогично основному приложению, другой порт)

---

## 9. Работа с Claude Code

Этот проект разработан и поддерживается с помощью [Claude Code](https://claude.com/claude-code). При работе с проектом через Claude Code:

- Claude может читать код, запускать `npm run dev`, деплоить через `deploy.sh`
- Для работы с базой — Claude подключается по SSH к VPS и использует `psql`
- Новые sync-провайдеры добавляются по шаблону: клиент в `src/lib/sync/`, route в `src/app/api/sync/`, case в `sync-all`
- Миграции БД: добавить `.sql` в `drizzle/` и выполнить через `psql`

### Структура проекта

```
src/
├── app/
│   ├── (auth)/login/           # Страница логина
│   ├── (app)/                  # Основные страницы (dashboard, accounts, sync, reports...)
│   └── api/                    # API routes
│       ├── transactions/       # CRUD транзакций
│       ├── sync/               # Эндпоинты синхронизации (по провайдерам)
│       ├── cron/               # sync-all, monthly-fx
│       └── export/             # API экспорта транзакций
├── db/schema/                  # Drizzle ORM схема (14 таблиц)
├── lib/
│   ├── sync/                   # Клиенты и логика синхронизации
│   ├── mirror-transactions.ts  # Зеркалирование между бюджетами
│   ├── auto-categorize.ts      # Авто-категоризация по payee
│   └── exchange-rates.ts       # Курсы валют (ECB, ЦБ РФ, CoinGecko)
└── components/                 # UI компоненты (shadcn/ui)

telegram-bot/                   # Standalone Telegram бот
drizzle/                        # SQL миграции
scripts/                        # Seed и утилиты
deploy.sh                       # Скрипт деплоя
```

---

## 10. Частые проблемы

| Проблема | Решение |
|----------|---------|
| CSS/JS 404 на проде | `cp -r .next/static .next/standalone/.next/static` — делается автоматически в `npm run build` |
| `Unauthorized` при sync-all | Проверь `CRON_SECRET` в `.env` и в запросе |
| Enable Banking 403 "Application is not active" | Привяжи аккаунты в Control Panel (Linked accounts) |
| Enable Banking private key not found | Храни ключ **вне** директории деплоя, иначе rsync его затрёт |
| Транзакции не зеркалятся | Проверь, создан ли mirror link на странице Sync |
| Бот присылает дубли | Убедись, что sync-all вызывается один раз (не два параллельных запроса) |
