# FinanceApp — Detailed Implementation Plan

## Context

Finance tracking app (personal + business), similar to YNAB but without envelope budgeting. Multi-currency (Revolut-style), multiple budgets with role-based access, transfers between accounts and between budgets via loan accounts.

## Tech Stack

- **Framework**: Next.js 14 App Router + TypeScript
- **UI**: Tailwind CSS + shadcn/ui + Recharts (charts)
- **ORM**: Drizzle ORM + `@neondatabase/serverless`
- **DB**: NeonDB PostgreSQL — `postgresql://neondb_owner:REDACTED_DB_PASSWORD@ep-royal-cherry-aiquf8t6-pooler.c-4.us-east-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require`
- **Auth**: NextAuth.js v5 (credentials provider, JWT sessions, bcryptjs)
- **Deploy**: DigitalOcean VPS (REDACTED_IP) — systemd + Nginx + SSL (Let's Encrypt)

## Project Structure

```
FinanceApp/
├── .env.local                          # Local environment variables (git-ignored)
├── .env.example                        # Template
├── .gitignore
├── drizzle.config.ts                   # Drizzle Kit config
├── next.config.ts                      # output: 'standalone' for VPS deploy
├── package.json
├── tailwind.config.ts
├── tsconfig.json
├── postcss.config.mjs
│
├── drizzle/                            # Generated migration SQL files
│
├── scripts/
│   ├── seed.ts                         # Seed initial data
│   ├── fetch-exchange-rates.ts         # Cron: fetch rates from API
│   └── monthly-revaluation.ts          # Cron: currency adjustment transactions
│
└── src/
    ├── app/
    │   ├── layout.tsx                  # Root layout
    │   ├── page.tsx                    # Redirect to /dashboard
    │   │
    │   ├── (auth)/
    │   │   ├── login/page.tsx          # Login page
    │   │   └── layout.tsx              # Centered card layout
    │   │
    │   ├── (app)/                      # Protected routes
    │   │   ├── layout.tsx              # App shell: sidebar + topbar + budget selector
    │   │   ├── dashboard/page.tsx      # Net worth, recent txns, charts
    │   │   ├── accounts/
    │   │   │   ├── page.tsx            # Accounts list (grouped)
    │   │   │   └── [accountId]/page.tsx # Account transactions register
    │   │   ├── transactions/page.tsx   # All transactions (filterable)
    │   │   ├── transfers/page.tsx      # Transfer form
    │   │   ├── categories/page.tsx     # Category tree management
    │   │   ├── reports/page.tsx        # Charts: spending, trends, net worth
    │   │   └── settings/
    │   │       ├── page.tsx            # General settings
    │   │       ├── budgets/page.tsx    # Budget management (admin)
    │   │       ├── users/page.tsx      # User management (admin)
    │   │       └── rules/page.tsx      # Auto-categorization rules
    │   │
    │   └── api/
    │       ├── auth/[...nextauth]/route.ts
    │       ├── budgets/ + [budgetId]/
    │       ├── accounts/ + [accountId]/
    │       ├── transactions/ + [transactionId]/ + bulk/
    │       ├── transfers/ + [transferGroupId]/
    │       ├── categories/ + groups/ + [categoryId]/
    │       ├── exchange-rates/
    │       ├── cron/exchange-rates/ + revaluation/
    │       ├── reports/spending/ + income-expense/ + trends/ + net-worth/
    │       ├── rules/ + [ruleId]/
    │       └── export/
    │
    ├── auth.ts                         # NextAuth config
    ├── middleware.ts                    # Route protection
    │
    ├── db/
    │   ├── index.ts                    # Drizzle + Neon HTTP connection
    │   ├── schema/
    │   │   ├── index.ts                # Re-exports
    │   │   ├── users.ts
    │   │   ├── budgets.ts              # budgets + budget_users
    │   │   ├── accounts.ts             # account_groups + financial_accounts
    │   │   ├── categories.ts           # category_groups + categories
    │   │   ├── transactions.ts         # transactions
    │   │   ├── transfers.ts            # transfer_groups
    │   │   ├── loans.ts                # loan_account_links
    │   │   ├── exchange-rates.ts
    │   │   ├── rules.ts                # auto_categorization_rules
    │   │   ├── scheduled.ts            # scheduled_transactions (future)
    │   │   └── audit.ts                # audit_log
    │   └── relations.ts
    │
    ├── lib/
    │   ├── utils.ts                    # cn(), formatCurrency()
    │   ├── currency.ts                 # Conversion logic
    │   ├── exchange-rate-api.ts        # Fetch from frankfurter.app
    │   ├── validators.ts               # Zod schemas
    │   └── constants.ts                # Currency codes, account types
    │
    ├── hooks/
    │   ├── use-budget.ts               # Current budget context
    │   ├── use-accounts.ts
    │   └── use-transactions.ts
    │
    ├── components/
    │   ├── ui/                         # shadcn/ui components
    │   ├── layout/
    │   │   ├── sidebar.tsx
    │   │   ├── topbar.tsx
    │   │   └── budget-selector.tsx
    │   ├── accounts/
    │   │   ├── account-card.tsx        # Multi-currency sub-balances
    │   │   ├── account-group.tsx
    │   │   └── account-form.tsx
    │   ├── transactions/
    │   │   ├── transaction-table.tsx
    │   │   ├── transaction-form.tsx
    │   │   ├── transaction-row.tsx
    │   │   └── split-form.tsx
    │   ├── transfers/
    │   │   ├── within-budget-form.tsx
    │   │   └── cross-budget-form.tsx
    │   ├── categories/
    │   │   ├── category-tree.tsx
    │   │   └── category-form.tsx
    │   ├── reports/
    │   │   ├── spending-chart.tsx
    │   │   ├── trend-chart.tsx
    │   │   └── net-worth-chart.tsx
    │   └── shared/
    │       ├── currency-display.tsx     # Dual: original + budget currency
    │       ├── data-table.tsx
    │       └── empty-state.tsx
    │
    └── types/
        └── index.ts                    # Shared TypeScript types

```

---

## Database Schema

All amounts stored as **integers in cents** (1234 = $12.34). Balances are **computed from SUM(transactions)**, not stored.

### users
| Column | Type | Notes |
|--------|------|-------|
| id | text PK | UUID |
| name | text NOT NULL | |
| email | text NOT NULL UNIQUE | |
| password_hash | text NOT NULL | bcryptjs |
| role | enum (admin, user) | default: user |
| is_active | boolean | default: true |
| created_at | timestamptz | |
| updated_at | timestamptz | |

### budgets
| Column | Type | Notes |
|--------|------|-------|
| id | text PK | UUID |
| name | text NOT NULL | |
| default_currency | text NOT NULL | EUR, USD, etc. |
| description | text | |
| is_active | boolean | default: true |
| created_at | timestamptz | |
| updated_at | timestamptz | |

### budget_users
| Column | Type | Notes |
|--------|------|-------|
| id | text PK | UUID |
| budget_id | text FK → budgets | |
| user_id | text FK → users | |
| role | enum (owner, editor, viewer) | default: editor |
| created_at | timestamptz | |
Unique index: (budget_id, user_id)

### account_groups
| Column | Type | Notes |
|--------|------|-------|
| id | text PK | UUID |
| budget_id | text FK → budgets | |
| name | text NOT NULL | Cash, Banks, Crypto, Loans |
| type | enum (cash, banks, crypto, loans, other) | |
| sort_order | integer | default: 0 |
| created_at | timestamptz | |

### financial_accounts
| Column | Type | Notes |
|--------|------|-------|
| id | text PK | UUID |
| budget_id | text FK → budgets | |
| group_id | text FK → account_groups | |
| name | text NOT NULL | |
| is_loan_account | boolean | default: false |
| note | text | |
| is_archived | boolean | default: false |
| sort_order | integer | default: 0 |
| created_at | timestamptz | |
| updated_at | timestamptz | |
Indexes: budget_id, group_id

### loan_account_links
| Column | Type | Notes |
|--------|------|-------|
| id | text PK | UUID |
| budget_a_id | text FK → budgets | |
| account_a_id | text FK → financial_accounts | |
| budget_b_id | text FK → budgets | |
| account_b_id | text FK → financial_accounts | |
| is_active | boolean | default: true |
| created_at | timestamptz | |
| updated_at | timestamptz | |
Links paired loan accounts between budgets

### category_groups
| Column | Type | Notes |
|--------|------|-------|
| id | text PK | UUID |
| budget_id | text FK → budgets | |
| name | text NOT NULL | |
| type | enum (income, expense) | |
| sort_order | integer | default: 0 |
| created_at | timestamptz | |

### categories
| Column | Type | Notes |
|--------|------|-------|
| id | text PK | UUID |
| group_id | text FK → category_groups | |
| budget_id | text FK → budgets | |
| name | text NOT NULL | |
| type | enum (income, expense) | |
| is_system | boolean | default: false |
| sort_order | integer | default: 0 |
| created_at | timestamptz | |
System categories per budget: "Starting Balance", "Transfer Fee", "Currency Adjustment"

### transactions
| Column | Type | Notes |
|--------|------|-------|
| id | text PK | UUID |
| budget_id | text FK → budgets | |
| account_id | text FK → financial_accounts | |
| date | date NOT NULL | |
| payee | text | |
| memo | text | |
| amount | integer NOT NULL | cents, positive=inflow, negative=outflow |
| currency | text NOT NULL | EUR, USD, etc. |
| amount_in_budget_currency | integer | nullable, for foreign currency txns |
| exchange_rate_used | text | stored as string for precision |
| category_id | text FK → categories | nullable for transfers |
| status | enum (pending, cleared, reconciled) | default: pending |
| is_split_parent | boolean | default: false |
| split_parent_id | text FK → transactions | self-reference |
| transfer_group_id | text | links transfer transactions |
| project | text | optional tag |
| client | text | optional tag |
| is_deleted | boolean | default: false |
| deleted_at | timestamptz | |
| created_by | text | user id or import source |
| updated_by | text | |
| created_at | timestamptz | |
| updated_at | timestamptz | |
Indexes: account_id, budget_id, date, category_id, transfer_group_id, split_parent_id, payee, is_deleted

### transfer_groups
| Column | Type | Notes |
|--------|------|-------|
| id | text PK | UUID |
| type | enum (within_budget, cross_budget) | |
| loan_link_id | text FK → loan_account_links | for cross-budget |
| memo | text | |
| created_at | timestamptz | |

### exchange_rates
| Column | Type | Notes |
|--------|------|-------|
| id | text PK | UUID |
| month | text NOT NULL | YYYY-MM |
| base_currency | text | default: USD |
| target_currency | text NOT NULL | |
| rate | real NOT NULL | 1 target = X base |
| source | text | api / manual |
| created_at | timestamptz | |
| updated_at | timestamptz | |
Index: (month, target_currency)

### auto_categorization_rules
| Column | Type | Notes |
|--------|------|-------|
| id | text PK | UUID |
| budget_id | text FK → budgets | |
| payee_pattern | text NOT NULL | case-insensitive match |
| category_id | text FK → categories | |
| priority | integer | lower = higher priority |
| created_at | timestamptz | |

### scheduled_transactions (future — schema only)
| Column | Type | Notes |
|--------|------|-------|
| id | text PK | UUID |
| budget_id | text | |
| account_id | text | |
| payee, memo, amount, currency, category_id | | same as transactions |
| frequency | enum (daily, weekly, biweekly, monthly, quarterly, yearly) | |
| next_date | date | |
| end_date | date | nullable |
| is_active | boolean | |

### audit_log
| Column | Type | Notes |
|--------|------|-------|
| id | text PK | UUID |
| user_id | text | |
| action | enum (create, update, delete, archive, transfer, revaluation) | |
| entity_type | text | transaction, account, budget, etc. |
| entity_id | text | |
| changes | jsonb | { field: { old, new } } |
| metadata | jsonb | |
| created_at | timestamptz | |
Indexes: (entity_type, entity_id), user_id, created_at

---

## Key Design Decisions

### Multi-Currency Accounts (Revolut-Style)
- One account can hold transactions in different currencies
- Balance per currency = `SELECT currency, SUM(amount) FROM transactions WHERE account_id = X GROUP BY currency`
- Total in budget currency = sum of (sub-balance * exchange_rate) for each currency
- No `account_balances` table — computed from transactions

### Exchange Rates
- All rates stored as `1 [target_currency] = X USD` (USD as universal base)
- To convert EUR→GBP: `(amount_eur * rate_eur_to_usd) / rate_gbp_to_usd`
- Source API: frankfurter.app (free, ECB data, no key). Fallback for RUB: open.er-api.com
- Fetched monthly on the 1st, stored per month

### Transfers Within Budget
```
transfer_groups: { id: 'tg-1', type: 'within_budget' }

Txn 1: { account: A, amount: -5000, transferGroupId: 'tg-1' }  // outflow
Txn 2: { account: B, amount: +5000, transferGroupId: 'tg-1' }  // inflow
Txn 3: { account: A, amount: -250, category: 'Transfer Fee', transferGroupId: 'tg-1' }  // optional fee
```
Cross-currency: user specifies received amount, difference = implicit conversion loss

### Transfers Between Budgets (via Loan Accounts)
```
loan_account_links: {
  budgetA: 'alex-personal', accountA: '[loan] Mindly Apps',
  budgetB: 'mindly-apps',   accountB: '[loan] Alex Pisarevski'
}

transfer_groups: { id: 'tg-4', type: 'cross_budget', loanLinkId: 'link-1' }

Budget A:
  Txn 1: { account: 'Alex Revolut', amount: -100000, currency: 'EUR' }
  Txn 2: { account: '[loan] Mindly Apps', amount: +100000, currency: 'EUR' }

Budget B:
  Txn 3: { account: '[loan] Alex Pisarevski', amount: -108000, currency: 'USD' }
  Txn 4: { account: 'Aspire', amount: +108000, currency: 'USD' }

Optional: fee txns on either side
```
All created atomically in a single DB transaction.

### Split Transactions
- Parent: `is_split_parent = true`, `category_id = null`, has total amount
- Children: `split_parent_id = parent.id`, each with own category and amount
- Children amounts must sum to parent amount
- Balance queries use `WHERE split_parent_id IS NULL` to avoid double-counting

### Monthly Revaluation
1. For each account in each budget, compute foreign-currency sub-balances
2. For each sub-balance: value at old rate vs value at new rate → difference
3. Create "Currency Adjustment" transaction with the difference
4. Runs on 2nd of each month (after rates fetched on 1st)

---

## Seed Data

### Users
- admin@example.com | "Alex Pisarevski" | admin | password: "changeme123"
- user@example.com | "Al" | user | password: "changeme123"

### Budgets
- "Alex Personal" | EUR
- "Mindly Apps" | USD
- "Epic Web3" | USD
- "Vibecon" | USD

### Budget Access
- Alex (admin) → all 4 (owner)
- Al → Epic Web3 (editor)

### Accounts — Alex Personal
- Cash: Леша Cash
- Banks: Alex Revolut, Alex Wise
- Crypto: Zerion
- Loans: [loan] Mindly Apps, [loan] Epic Web3, [loan] Vibecon

### Accounts — Mindly Apps
- Banks: Aspire, Airwallex
- Crypto: Tron
- Loans: [loan] Alex Pisarevski

### Loan Links
- Alex Personal "[loan] Mindly Apps" ↔ Mindly Apps "[loan] Alex Pisarevski"

### Categories — Alex Personal
- Income: Леша зарплата, Реклама в канале
- Общие частые (expense): Супермаркеты, Дети допы и обучение
- Леша daily (expense): Леша одежда
- System: Starting Balance, Transfer Fee, Currency Adjustment

### Categories — Mindly Apps
- Income: B2C (Stripe)
- Direct Costs (expense): Refunds (Stripe), Merchanto
- OPEX (expense): HR
- System: Starting Balance, Transfer Fee, Currency Adjustment

---

## API Routes

| Method | Route | Description |
|--------|-------|-------------|
| GET/POST | `/api/auth/[...nextauth]` | NextAuth handlers |
| GET | `/api/budgets` | List user's budgets |
| POST | `/api/budgets` | Create budget (admin) |
| GET/PATCH/DELETE | `/api/budgets/[id]` | Budget CRUD |
| GET | `/api/accounts?budgetId=x` | List accounts with computed balances |
| POST | `/api/accounts` | Create account (+starting balance txn) |
| PATCH/DELETE | `/api/accounts/[id]` | Update / soft-archive |
| GET | `/api/transactions?accountId=&budgetId=&from=&to=&page=&limit=` | Paginated, filterable |
| POST | `/api/transactions` | Create (auto-categorize if rule matches) |
| PATCH/DELETE | `/api/transactions/[id]` | Update / soft-delete |
| POST | `/api/transactions/bulk` | Bulk import CSV |
| POST | `/api/transfers` | Create transfer (within or cross-budget) |
| GET/DELETE | `/api/transfers/[groupId]` | Get/delete transfer group |
| GET/POST | `/api/categories` | List / create categories |
| POST | `/api/categories/groups` | Create category group |
| PATCH/DELETE | `/api/categories/[id]` | Update / delete |
| GET | `/api/exchange-rates?month=YYYY-MM` | Get rates |
| POST | `/api/exchange-rates` | Manual rate override |
| POST | `/api/cron/exchange-rates` | Fetch from external API |
| POST | `/api/cron/revaluation` | Monthly revaluation |
| GET | `/api/reports/spending` | Spending by category |
| GET | `/api/reports/income-expense` | Income vs expense |
| GET | `/api/reports/trends` | Monthly trends |
| GET | `/api/reports/net-worth` | Net worth over time |
| GET/POST/PATCH/DELETE | `/api/rules` | Auto-categorization rules |
| GET | `/api/export?budgetId=x&format=csv` | CSV export |

All mutation endpoints write to audit_log. Authorization: check auth() → budget_users access. Admin bypasses.

---

## Deployment (DigitalOcean VPS)

### Setup
```bash
# Node.js 20 LTS
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.0/install.sh | bash
nvm install 20

# PM2 for process management
npm install -g pm2
```

### Build & Deploy
```bash
cd /opt/financeapp
npm ci
npm run build
pm2 start npm --name "financeapp" -- start
pm2 save && pm2 startup
```

### Systemd (alternative)
```ini
[Unit]
Description=FinanceApp Next.js
After=network.target

[Service]
Type=simple
User=www-data
WorkingDirectory=/opt/financeapp
ExecStart=/usr/bin/node /opt/financeapp/.next/standalone/server.js
Restart=on-failure
Environment=NODE_ENV=production
Environment=PORT=3000
EnvironmentFile=/opt/financeapp/.env.local

[Install]
WantedBy=multi-user.target
```

### Nginx
```nginx
server {
    listen 80;
    server_name finance.yourdomain.com;
    return 301 https://$server_name$request_uri;
}

server {
    listen 443 ssl http2;
    server_name finance.yourdomain.com;
    ssl_certificate /etc/letsencrypt/live/finance.yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/finance.yourdomain.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

### Cron
```cron
0 6 1 * * curl -s -X POST http://localhost:3000/api/cron/exchange-rates -H "Authorization: Bearer $CRON_SECRET"
0 6 2 * * curl -s -X POST http://localhost:3000/api/cron/revaluation -H "Authorization: Bearer $CRON_SECRET"
```

---

## Implementation Phases

### Phase 1: Foundation
1. Init Next.js + Tailwind + shadcn/ui
2. Drizzle schema + migrations + NeonDB
3. NextAuth (credentials, JWT)
4. Login page + middleware
5. Seed script

### Phase 2: Core CRUD
1. App shell (sidebar, budget selector)
2. Accounts pages + API (multi-currency balances)
3. Categories pages + API
4. Transactions table/form + API
5. Dashboard (summary cards + charts)

### Phase 3: Transfers & Multi-Currency
1. Within-budget transfers (UI + API)
2. Cross-budget transfers via loans (UI + API)
3. Currency display component (original + budget currency)
4. Exchange rate management
5. Starting balance on account creation
6. Split transactions

### Phase 4: Reports & Automation
1. Reports (spending, income/expense, trends, net worth)
2. Auto-categorization rules
3. Exchange rate fetching cron
4. Monthly revaluation cron
5. CSV export
6. Audit log

### Phase 5: Deploy & Polish
1. Error/loading/empty states
2. Transaction status management
3. Soft delete / archive
4. VPS deploy (systemd + nginx + ssl + cron)

---

## Dependencies

```json
{
  "dependencies": {
    "next": "^14.2",
    "react": "^18.3",
    "react-dom": "^18.3",
    "@neondatabase/serverless": "^0.10",
    "drizzle-orm": "^0.35",
    "next-auth": "^5.0.0-beta.25",
    "bcryptjs": "^2.4",
    "zod": "^3.23",
    "date-fns": "^3.6",
    "recharts": "^2.12",
    "class-variance-authority": "^0.7",
    "clsx": "^2.1",
    "tailwind-merge": "^2.3",
    "lucide-react": "^0.400",
    "@tanstack/react-table": "^8.17",
    "papaparse": "^5.4"
  },
  "devDependencies": {
    "@types/node": "^20.14",
    "@types/react": "^18.3",
    "@types/bcryptjs": "^2.4",
    "typescript": "^5.5",
    "drizzle-kit": "^0.25",
    "tailwindcss": "^3.4",
    "postcss": "^8.4",
    "autoprefixer": "^10.4",
    "tsx": "^4.19",
    "@types/papaparse": "^5.3"
  }
}
```
