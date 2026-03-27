# FinanceApp

Open-source personal finance app with multi-budget support, bank sync, auto-categorization, and a Telegram bot.

Built entirely with [Claude Code](https://claude.ai/claude-code) (vibe-coded).

## What it does

- **Multi-budget** — separate budgets for personal finances and business projects, each with its own accounts, categories, and base currency
- **Multi-currency** — EUR, USD, RUB, GBP, SGD, crypto (BTC, ETH, USDT...). Exchange rates pulled automatically from ECB + CBR + CoinGecko
- **11 bank & crypto sync connectors**: European banks via Enable Banking (Open Banking / PSD2), Russian banks via Zenmoney, plus dedicated connectors for Wise, Mercury, Aspire, Airwallex, YNAB, and crypto wallets via Zerion API, Tron API, Gnosis Pay. Easy to add new connectors
- **Transfers between accounts and budgets** — cross-currency, with fees, with automatic mirroring between budgets
- **Auto-categorization** — remembers categories by payee; new synced transactions get categorized automatically
- **Telegram bot** — notifies about uncategorized transactions; categorize them right in the chat by replying
- **Reports**: P&L, Cashflow, Balance Sheet, Transfer Fees, Currency Adjustments

And more:

- **Export API** — for Google Sheets and other external tools
- **CSV import** — bulk upload transactions from a file
- **Scheduled transactions** — recurring transactions
- **Bulk operations** — select multiple transactions (shift-click), mass categorize, delete, approve
- **Multi-user** — multiple users with different roles (owner / editor / viewer) per budget

## Screenshots

<!-- TODO: add screenshots -->

## Tech stack

- **Framework**: Next.js 14 (App Router, standalone output)
- **Database**: PostgreSQL (Neon recommended)
- **ORM**: Drizzle ORM
- **UI**: shadcn/ui + Tailwind CSS
- **Auth**: NextAuth.js v5 (credentials)
- **Bot**: grammy (Telegram) + OpenAI (category matching)

## Quick start

```bash
git clone https://github.com/alexpihq/FinanceApp.git
cd FinanceApp
cp .env.example .env
# Edit .env — set DATABASE_URL, NEXTAUTH_SECRET, NEXTAUTH_URL
npm install
npx drizzle-kit push
npm run dev
```

See [SETUP.md](SETUP.md) for full deployment guide (VPS, Nginx, systemd, bank sync, Telegram bot).

## Project structure

```
src/
├── app/
│   ├── (auth)/login/           # Login page
│   ├── (app)/                  # Main pages (dashboard, accounts, sync, reports...)
│   └── api/                    # API routes
│       ├── transactions/       # Transaction CRUD
│       ├── sync/               # Sync endpoints (per provider)
│       ├── cron/               # sync-all, monthly-fx
│       └── export/             # Transaction export API
├── db/schema/                  # Drizzle ORM schema
├── lib/
│   ├── sync/                   # Sync clients and logic
│   ├── mirror-transactions.ts  # Cross-budget mirroring
│   ├── auto-categorize.ts      # Auto-categorization by payee
│   └── exchange-rates.ts       # Exchange rates (ECB, CBR, CoinGecko)
└── components/                 # UI components (shadcn/ui)

telegram-bot/                   # Standalone Telegram bot
drizzle/                        # SQL migrations
scripts/                        # Seed and utilities
```

## Adding a new sync provider

1. Create client in `src/lib/sync/your-provider-client.ts`
2. Create sync logic in `src/lib/sync/your-provider-sync.ts`
3. Add API route in `src/app/api/sync/your-provider/route.ts`
4. Add case in `src/app/api/cron/sync-all/route.ts`
5. Add enum value: `ALTER TYPE sync_provider ADD VALUE IF NOT EXISTS 'your_provider'`
6. Add UI in `src/app/(app)/sync/page.tsx`

## Contributing

Pull requests are welcome. For major changes, please open an issue first.

1. Fork the repo
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## License

[MIT](LICENSE)
