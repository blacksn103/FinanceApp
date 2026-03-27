# FinanceApp Export API

Base URL: `https://your-domain.com` (the value of `NEXTAUTH_URL` in `.env`)

## Authentication

All export endpoints require a Bearer token in the `Authorization` header:

```
Authorization: Bearer <CRON_SECRET>
```

The token is the value of the `CRON_SECRET` environment variable set on the server.
You can find it in the `.env` file on your server.

Alternatively, requests with a valid user session (cookie auth from the browser) also work.

---

## Endpoints

### GET /api/export/budgets

Returns all active budgets. Use this to discover budget IDs.

**Example request:**

```bash
curl -H "Authorization: Bearer YOUR_TOKEN" \
  "https://your-domain.com/api/export/budgets"
```

**Response:**

```json
{
  "data": {
    "budgets": [
      {
        "id": "uuid-here",
        "name": "Alex Personal",
        "currency": "EUR"
      },
      {
        "id": "uuid-here",
        "name": "Innerly",
        "currency": "USD"
      }
    ]
  }
}
```

---

### GET /api/export/transactions

Returns transactions for a given budget and date range. Amounts are in decimal (not cents). Category names are included via join — no extra lookup needed. Each transaction includes both the native currency amount and the converted amount in the budget's default currency.

Excluded automatically: deleted transactions, split parents, merged transactions.

**Query parameters:**

| Parameter   | Required | Description                                      |
|-------------|----------|--------------------------------------------------|
| `budgetId`  | yes      | Budget UUID (get from `/api/export/budgets`)      |
| `year`      | no       | Shortcut: `2025` → returns Jan 1 – Dec 31, 2025  |
| `startDate` | no       | `YYYY-MM-DD`. Default: Jan 1 of current year      |
| `endDate`   | no       | `YYYY-MM-DD`. Default: today                      |

> If `year` is provided, it overrides `startDate` and `endDate`.

**Example requests:**

```bash
# All transactions for 2025
curl -H "Authorization: Bearer YOUR_TOKEN" \
  "https://your-domain.com/api/export/transactions?budgetId=UUID&year=2025"

# Custom date range
curl -H "Authorization: Bearer YOUR_TOKEN" \
  "https://your-domain.com/api/export/transactions?budgetId=UUID&startDate=2025-06-01&endDate=2025-06-30"
```

**Response:**

```json
{
  "data": {
    "transactions": [
      {
        "date": "2025-03-01",
        "payee": "Supermarket",
        "category": "Groceries",
        "category_group": "Everyday Expenses",
        "category_type": "expense",
        "amount": -45.50,
        "currency": "EUR",
        "amount_in_budget_currency": -49.14,
        "budget_currency": "USD",
        "memo": "weekly groceries",
        "project": "",
        "client": "",
        "account": "Gnosis Pay",
        "status": "cleared"
      }
    ],
    "count": 150,
    "budget_id": "uuid-here",
    "budget_currency": "USD",
    "start_date": "2025-01-01",
    "end_date": "2025-12-31"
  }
}
```

**Transaction fields:**

| Field            | Type   | Description                                       |
|------------------|--------|---------------------------------------------------|
| `date`           | string | `YYYY-MM-DD`                                      |
| `payee`          | string | Counterparty name                                 |
| `category`       | string | Category name (e.g. "Groceries")                  |
| `category_group` | string | Category group (e.g. "Everyday Expenses")         |
| `category_type`  | string | `"income"` or `"expense"`                         |
| `amount`         | number | Decimal. Negative = outflow, positive = inflow    |
| `currency`       | string | ISO 4217 (EUR, USD, SGD, etc.)                    |
| `amount_in_budget_currency` | number | Amount converted to budget's default currency using monthly exchange rate |
| `budget_currency` | string | Budget's default currency (e.g. "USD", "EUR")    |
| `memo`           | string | Transaction memo/note                             |
| `project`        | string | Project tag (if set)                              |
| `client`         | string | Client tag (if set)                               |
| `account`        | string | Account name (e.g. "Gnosis Pay", "Aspire USD")    |
| `status`         | string | `"pending"`, `"cleared"`, or `"reconciled"`       |

---

## Google Apps Script Example

```javascript
const BASE_URL = 'https://your-domain.com';
const TOKEN = 'YOUR_CRON_SECRET_HERE';

/**
 * Fetch list of budgets
 */
function fetchBudgets() {
  const url = BASE_URL + '/api/export/budgets';
  const response = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: { Authorization: 'Bearer ' + TOKEN },
    muteHttpExceptions: true
  });
  const data = JSON.parse(response.getContentText());
  return data.data.budgets;
}

/**
 * Fetch transactions for a budget and year
 */
function fetchTransactions(budgetId, year) {
  const url = BASE_URL + '/api/export/transactions?budgetId=' + budgetId + '&year=' + year;
  const response = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: { Authorization: 'Bearer ' + TOKEN },
    muteHttpExceptions: true
  });
  const data = JSON.parse(response.getContentText());
  return data.data.transactions;
}

/**
 * Main: load transactions into a sheet
 */
function loadTransactions() {
  var budgetId = 'YOUR_BUDGET_ID';
  var year = 2025;
  var transactions = fetchTransactions(budgetId, year);

  var sheet = SpreadsheetApp.getActive().getSheetByName('Data')
    || SpreadsheetApp.getActive().insertSheet('Data');
  sheet.clear();

  // Headers
  var headers = ['Date', 'Payee', 'Category', 'Category Group', 'Amount', 'Currency', 'Amount (Budget Currency)', 'Budget Currency', 'Memo', 'Account'];
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);

  // Data
  if (transactions.length > 0) {
    var rows = transactions.map(function(tx) {
      return [tx.date, tx.payee, tx.category, tx.category_group, tx.amount, tx.currency, tx.amount_in_budget_currency, tx.budget_currency, tx.memo, tx.account];
    });
    sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
  }

  Logger.log('Loaded ' + transactions.length + ' transactions');
}
```
